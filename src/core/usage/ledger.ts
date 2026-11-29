/**
 * 用量采集：**把每次请求记下来**，按账号落盘，进程重启后继续累计。
 *
 * 三条设计约束（都是踩过的坑）：
 * 1. **不能阻塞请求**。记录是旁路：`record()` 只做内存追加与异步落盘，adapter 的
 *    流式输出不等它。
 * 2. **失败也要记**。成功率的分母是「尝试过的请求」；只记成功会让成功率永远是 100%。
 * 3. **落盘要能自愈**。文件损坏/半截写入时丢弃坏行、保留好行，绝不让统计把插件带崩。
 *
 * 存储形态：JSON Lines，一天一个文件（`usage-YYYY-MM-DD.jsonl`）。读取时**按文件名
 * 预筛**——选「今日」只读今天那一个文件，不必把 120 天全扫一遍。
 * @module dsh-llm-account/src/core/usage-ledger
 */
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { RequestOutcome, UsageRecord } from "./stats";

/** 一天一条文件（`usage-2026-10-19.jsonl`），避免单文件无限增长。 */
function fileNameOf(at: number): string {
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `usage-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.jsonl`;
}

/**
 * 从文件名取出它覆盖的那一天起点（本地时区，与 {@link fileNameOf} 一致）。
 * @param name - 文件名。
 * @returns 当天零点（epoch 毫秒）；名字不合规时为 `undefined`。
 */
function dayOfFile(name: string): number | undefined {
  const match = /^usage-(\d{4})-(\d{2})-(\d{2})\.jsonl$/u.exec(name);
  if (match === null) return undefined;
  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), 0, 0, 0, 0);
  return Number.isNaN(date.getTime()) ? undefined : date.getTime();
}

/** 保留多少天的历史文件（超出不读、也不删 —— 删除是用户的决定）。 */
export const USAGE_RETENTION_DAYS = 120;

/** 一次待记录请求的入参（缺字段按 0 处理，见 `countsOf`）。 */
export interface RecordInput {
  vendor: string;
  account: string;
  at?: number;
  outcome: RequestOutcome;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  model?: string;
  failureKind?: string;
}

/** 读台账时的范围（都可选；省略即全部保留期）。 */
export interface ReadRange {
  /** 只要这个时刻之后（含）的记录。 */
  since?: number | undefined;
  /** 只要这个时刻之前（含）的记录。 */
  until?: number | undefined;
}

/** 台账句柄。 */
export interface UsageLedger {
  /** 记一条（异步落盘；返回的 promise 不需要 await，await 只用于测试）。 */
  record(input: RecordInput): Promise<void>;
  /**
   * 读记录（按时间升序）。
   *
   * @param range - 时间范围；给了 `since` 就会跳过更早的**文件**（不是读进来再过滤）。
   */
  read(range?: ReadRange): Promise<UsageRecord[]>;
  /** 清空台账（用户显式操作；文件保留为空文件而不是删除）。 */
  clear(): Promise<void>;
  /**
   * 内部计数（性能审计用）。
   *
   * `fileReads` 是真正**读盘**的次数，不含缓存命中 —— 测试用它钉住「文件没变就不重读」，
   * 比计时稳定（CI 上的毫秒数不可信，而这个计数是确定的因果）。
   * @returns 计数快照。
   */
  stats(): { fileReads: number; cacheHits: number };
}

/**
 * 把一行文本解析成记录。
 * @param line - 一行 JSONL。
 * @returns 记录，或 `undefined`（空行/坏行）。
 */
function parseLine(line: string): UsageRecord | undefined {
  const text = line.trim();
  if (text === "") return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  const row = raw as Record<string, unknown>;
  const numberOr0 = (value: unknown): number =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
  const at = numberOr0(row["at"]);
  const vendor = typeof row["vendor"] === "string" ? row["vendor"] : "";
  // 没有时间戳或厂商的行无从归属，当坏行丢弃。
  if (at === 0 || vendor === "") return undefined;
  const outcome: RequestOutcome = row["outcome"] === "success" ? "success" : "failure";
  const record: UsageRecord = {
    vendor,
    account: typeof row["account"] === "string" ? row["account"] : "",
    at,
    outcome,
    inputTokens: numberOr0(row["inputTokens"]),
    outputTokens: numberOr0(row["outputTokens"]),
    cacheReadTokens: numberOr0(row["cacheReadTokens"]),
    cacheWriteTokens: numberOr0(row["cacheWriteTokens"]),
    model: typeof row["model"] === "string" ? row["model"] : "",
  };
  const failureKind = row["failureKind"];
  if (typeof failureKind === "string" && failureKind !== "") record.failureKind = failureKind;
  return record;
}

/**
 * 一个日文件的解析缓存。
 *
 * 为什么需要：设置页的 `usageTick` 每 30 秒触发一次报表，每次都把保留期内的日文件
 * 整份读盘 + 逐行 `JSON.parse`，而**大多数时候文件一个字节都没变**。实测本机
 * 3458 条记录 ≈ 3.3ms/次 —— 页面开着一天约 9.5 秒纯 CPU，全花在重复解析同一份数据上。
 *
 * 失效判据用 `mtimeMs + size` 而不是「写的时候主动清」：台账是三条 provider 行共用的，
 * 宿主也可能重启，本进程的缓存必须能识别**别处**写入的变化。`stat` 比读整个文件便宜得多。
 */
interface FileCacheEntry {
  /** 文件修改时间（毫秒）。 */
  mtimeMs: number;
  /** 文件字节数。 */
  size: number;
  /** 该文件解析出来的记录（已按 range 之外的时间过滤好）。 */
  records: UsageRecord[];
}

/**
 * 读台账里的记录。
 *
 * 两级筛选：
 * 1. 先按**文件名**筛掉不可能有命中的日期（「切到今日」从 120 个文件降到 1 个）；
 * 2. 再按文件 `mtime + size` 判断要不要真的读盘解析（没变就用缓存）。
 * @param directory - 存放目录。
 * @param now - 时钟（测试注入）。
 * @param range - 时间范围。
 * @param cache - 跨调用保留的解析缓存（按文件名索引）。
 * @param counters - 读盘/命中计数（测试与审计用）。
 * @returns 记录（按时间升序）。
 */
async function readRecords(
  directory: string,
  now: () => number,
  range: ReadRange = {},
  cache: Map<string, FileCacheEntry> = new Map(),
  counters: { fileReads: number; cacheHits: number } = { fileReads: 0, cacheHits: 0 },
): Promise<UsageRecord[]> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return [];
  }
  const retentionCutoff = now() - USAGE_RETENTION_DAYS * 86_400_000;
  const since = range.since === undefined ? retentionCutoff : Math.max(range.since, retentionCutoff);
  const until = range.until;
  const dayStartOf = (at: number): number => {
    const date = new Date(at);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  };
  const firstDay = dayStartOf(since);
  const lastDay = until === undefined ? undefined : dayStartOf(until);
  const retainedFiles = names
    .filter((name) => dayOfFile(name) !== undefined)
    .sort()
    .slice(-USAGE_RETENTION_DAYS);
  // 淘汰超出保留窗口或已不存在的旧日文件缓存，避免长跑进程内存只增不减。
  const retainedSet = new Set(retainedFiles);
  for (const key of cache.keys()) {
    if (!retainedSet.has(key)) cache.delete(key);
  }
  const files = retainedFiles.filter((name) => {
    const day = dayOfFile(name)!;
    // 该文件覆盖 [day, day+1)；与 [firstDay, lastDay+1) 有交集才读。
    if (day < firstDay) return false;
    if (lastDay !== undefined && day > lastDay) return false;
    return true;
  });
  const records: UsageRecord[] = [];
  const READ_CONCURRENCY = 8;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(READ_CONCURRENCY, files.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      const name = files[index];
      if (name === undefined) return;
      const file = join(directory, name);
      // 先 stat 再决定要不要读：`stat` 只读元数据，比读整个文件便宜得多。
      let stamp: { mtimeMs: number; size: number };
      try {
        const info = await stat(file);
        stamp = { mtimeMs: info.mtimeMs, size: info.size };
      } catch {
        // 文件刚被删掉（并发清理）：跳过，不放进缓存。
        cache.delete(name);
        continue;
      }
      const cached = cache.get(name);
      if (cached !== undefined && cached.mtimeMs === stamp.mtimeMs && cached.size === stamp.size) {
        counters.cacheHits += 1;
        for (const record of cached.records) {
          // 缓存里存的是**该文件全量**记录，range 过滤仍要按本次调用做
          // （否则一次 `since=X` 的读会把结果污染给下一次 `since=Y` 的读）。
          if (record.at < since) continue;
          if (until !== undefined && record.at > until) continue;
          records.push(record);
        }
        continue;
      }
      let text: string;
      try {
        counters.fileReads += 1;
        text = await readFile(file, "utf8");
      } catch {
        cache.delete(name);
        continue;
      }
      const parsed: UsageRecord[] = [];
      for (const line of text.split("\n")) {
        const record = parseLine(line);
        if (record === undefined) continue;
        parsed.push(record);
      }
      // 缓存**未按 range 过滤**的全量结果，过滤留给每次调用 —— 见上面那段注释。
      cache.set(name, { ...stamp, records: parsed });
      for (const record of parsed) {
        if (record.at < since) continue;
        if (until !== undefined && record.at > until) continue;
        records.push(record);
      }
    }
  });
  await Promise.all(workers);
  records.sort((left, right) => left.at - right.at);
  return records;
}

/**
 * 造一个台账。
 *
 * @param directory - 存放目录（宿主侧一个插件私有目录）。
 * @param now - 时钟注入（测试用）。
 * @returns 台账句柄。
 */
export function createUsageLedger(directory: string, now: () => number = Date.now): UsageLedger {
  /** 写队列：保证同一进程内追加是有序的（否则 JSONL 会交错成坏行）。 */
  let writeChain: Promise<void> = Promise.resolve();
  let ready: Promise<void> | undefined;
  /**
   * 解析缓存（按文件名）。句柄级而不是模块级：不同目录/不同注入时钟的实例互不干扰，
   * 测试也不会互相污染。
   */
  const cache = new Map<string, FileCacheEntry>();
  /** 读盘 / 缓存命中计数（`stats()` 暴露给测试与审计）。 */
  const counters = { fileReads: 0, cacheHits: 0 };

  /**
   * 台账目录与文件的权限位（2026-11-12 审查 A10）。
   *
   * ## 为什么需要显式权位
   *
   * 台账里有 vendor、账号 ref、模型、token 数与时间戳 —— 不含 prompt、不含密钥，
   * 但它仍然是**用量行为画像**。旧代码只写 `mkdir(dir, { recursive: true })` 与
   * `appendFile(path, line, "utf8")`，权限完全取决于进程 umask：在 umask 022 的机器上
   * 目录会是 0755（同机其他用户可读）、文件 0644。
   *
   * 显式设成 0700 / 0600 让「只有本用户能读」成为**代码里的契约**，而不是运气。
   *
   * ## 为什么在 Windows 上无害
   *
   * Windows 没有 POSIX 权限位；`mode` 会被 Node 忽略（目录仍走继承的 ACL）。
   * 那一侧的隔离由系统 ACL 负责 —— 但传它不会报错，也不需要平台分支。
   */
  const ensureDirectory = async (): Promise<void> => {
    try {
      // `mode` 只在**创建**时生效；已存在的目录不会被改权限（那是用户的目录，不该我们动）。
      ready ??= mkdir(directory, { recursive: true, mode: 0o700 }).then(() => undefined);
      await ready;
    } catch (error) {
      // 瞬时失败不能把拒绝的 Promise 永久缓存；下一次 record/read 必须重新尝试建目录。
      ready = undefined;
      throw error;
    }
  };

  const pathOf = (at: number): string => join(directory, fileNameOf(at));

  return {
    async record(input: RecordInput): Promise<void> {
      const at = input.at ?? now();
      const record: UsageRecord = {
        vendor: input.vendor,
        account: input.account,
        at,
        outcome: input.outcome,
        inputTokens: input.inputTokens ?? 0,
        outputTokens: input.outputTokens ?? 0,
        cacheReadTokens: input.cacheReadTokens ?? 0,
        cacheWriteTokens: input.cacheWriteTokens ?? 0,
        model: input.model ?? "",
        ...(input.failureKind === undefined ? {} : { failureKind: input.failureKind }),
      };
      const line = `${JSON.stringify(record)}\n`;
      // 串行化：每次落盘都排在上一次之后，且单次失败不影响后续写入。
      writeChain = writeChain
        .then(async () => {
          await ensureDirectory();
          // `mode` 同样只在**创建**时生效；已存在的日文件保持原权限（不改用户已有的文件）。
          await appendFile(pathOf(at), line, { encoding: "utf8", mode: 0o600 });
        })
        .catch((error: unknown) => {
          console.warn("[dsh-llm-account] could not append the usage ledger:", error);
        });
      await writeChain;
    },

    async read(range?: ReadRange): Promise<UsageRecord[]> {
      await ensureDirectory().catch(() => undefined);
      return readRecords(directory, now, range ?? {}, cache, counters);
    },

    stats(): { fileReads: number; cacheHits: number } {
      return { fileReads: counters.fileReads, cacheHits: counters.cacheHits };
    },

    async clear(): Promise<void> {
      // 清**整段保留期**，不是只清今天：`readRecords` 会读每一个日文件，只清今天的会让
      // 前几天的历史在重读后原样回来 —— 用户确认的是「清空全部」，界面却显示部分成功
      // 且部分数据丢失（2026-10-20 审计）。
      //
      // 仍然**保留文件本身、只清空内容**：删文件这类破坏性操作更大，且与并发写更容易撞上。
      const clearing = writeChain.then(async () => {
        try {
          await ensureDirectory();
          let names: string[];
          try {
            names = await readdir(directory);
          } catch (error) {
            // 目录不存在就是空台账；权限/瞬时 I/O 故障必须让调用方看到失败，不能假报清空成功。
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
            throw error;
          }
          const files = names.filter((name) => dayOfFile(name) !== undefined);
          // 保留期内的每一个日文件都清空（`slice` 与读路径同一口径，避免读得到却清不掉）。
          const targets = files.sort().slice(-USAGE_RETENTION_DAYS);
          for (const name of targets) {
            await writeFile(join(directory, name), "", { encoding: "utf8", mode: 0o600 });
          }
          // 目录里一个日文件都没有（新装机器）时也写一个空的今天文件：让「清空」可被观察到，
          // 与以前的行为一致。
          if (targets.length === 0) await writeFile(pathOf(now()), "", { encoding: "utf8", mode: 0o600 });
        } finally {
          // 即使只清掉一部分文件就失败，旧缓存也不能继续显示清空前的记录。
          cache.clear();
        }
      });
      // 队列始终保留 resolved 的兜底，避免 clear 的失败毒化后续 record；但本次 clear
      // 仍向调用方 reject，界面才能如实显示「清空失败」而不是假成功。
      writeChain = clearing.catch((error: unknown) => {
        console.warn("[dsh-llm-account] could not clear the usage ledger:", error);
      });
      await clearing;
    },
  };
}

/** 台账文件的目录名（相对插件私有目录）。 */
export const USAGE_DIR_NAME = "usage";
