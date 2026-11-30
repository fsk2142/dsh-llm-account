/**
 * 客户端**接缝层**：所有「猜出来的宿主调用形状」都收在这里（计划 Review Focus 5）。
 *
 * 与 T1 的 `shell.ts` 的分工：`shell.ts` 负责「把一个页面注册进插槽 / 注册文案」这类**注册原语**，
 * 本文件负责**远程面与订阅**——`ctx.remote.$mount`、`remote.<namespace>.<method>`、
 * `remote.settings.describe/mutate`、`remote.$on("credentials/reference-updated")`、
 * `layout.selectPanel`。1c 真机实测后只改这两层。
 *
 * 逐条证据（本机已装的插件产物）：
 * - 挂载 + 取命名空间：`@mars-sea/dsh-commandcode-provider/lib/client.js:8900-8939`
 *   （`ctx.remote.$mount({package, descriptors})` → 成功后 `ctx.inject(["remote.<ns>"], …)`
 *   → `remoteCtx.remote.<ns>`，并带 `cancelled` 竞态旗标与 `ctx.effect` 清理）；
 * - 凭据订阅：同文件 `8882-8894`（`remote.$on("credentials/reference-updated", …)` 返回退订函数）
 *   与 `439-440`（调用前先 `typeof context.remote.$on === "function"` 判定）；
 * - 设置面：同文件 `8864-8870`（`ctx.inject(["remote.settings"], settingsCtx => settingsCtx.remote.settings)`）。
 *
 * **验证状态（2026-10-24 更正）**：这里原本写着「全部未验证」—— 那已经过时。下文
 * 各节记录了 21 处**桌面端实测**（`0.2.1-rc.1` / `0.2.1-rc.2` / `0.2.1-rc.3`）。
 *
 * 仍然保留**未知形状的防御式读取**（形状不可信时按缺省处理）：宿主的返回形状在
 * minor 版本间变过。但「这些接口存在、且调用方式如此」这件事已经用真机确认。
 * @module dsh-llm-account/src/client/seams
 */
import { createElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { AccountsPanel } from "./accounts-panel";
import { RenderBoundary } from "./boundary";
import { dictionaryOf } from "./copy";
import { CSS_CLASS } from "./css";
import { Dashboard } from "./dashboard";
import { closeLoginWindow, openLoginWindow, pointLoginWindowAt, type LoginWindowHandle } from "./login-window";
import { SidebarCard } from "./sidebar-card";
import {
  closeAction,
  createPageState,
  draftsAfterChange,
  FEATURE_TAB_NS,
  noteCredentialChange,
  noteSaveResult,
  openAction,
  selectTab,
  setActionField,
  setField,
  setPendingSave,
  sidebarAccountKeysOf,
  sidebarSelectionConfigured as selectionConfiguredIn,
  sidebarCurrentTarget,
  sidebarTargetsOf,
  sidebarVendorOf,
  sidebarScopeOf,
  specOf,
  toggleExpanded,
  type AccountAction,
  type PageState,
  type VendorSnapshot,
} from "./page-state";
import type { LoginView } from "./account-card";
import { redactDiagnostic } from "../core/diagnostic-text";
import {
  modelAvailableIn,
  modelQuotaOf as modelQuotaOf_,
  planModelsOf,
  quotaTableOf,
} from "../core/model-quota-table";
import { PageShell } from "./page";
import { readableQuotaOf } from "./quota-readability";
import { ReadingCache } from "./reading-cache";
import { savesImmediately, type VendorEntry } from "./registry";
import { USAGE_NAMESPACE, USAGE_PACKAGE, usageDescriptors, type AccountView, type AccountUsageStatus, type CatalogModelsResult, type UsageLastUsedView, type UsageNamespace, type UsageReportView, type UsageWindowView, type VendorUsageStatus } from "./usage-contract";
import { checkForUpdate, PLUGIN_VERSION, pollUpdate, startUpdate, type UpdateState } from "./update-check";
import { showDriftNotice } from "./drift-notice";
import { AccountUsageBlock } from "./usage-card";

/**
 * 把账号 ref 翻成可读名（用量卡片显示用）。
 *
 * 找不到就原样返回 ref —— 台账里可能留着已经被删掉的账号，显示 ref 比显示空白有用。
 * @param accounts - 该厂商当前的账号表。
 * @param ref - 台账里的账号 ref。
 * @returns 可读标签。
 */
function accountLabelOf(accounts: readonly AccountUsageStatus[], ref: string): string {
  return accounts.find((account) => account.ref === ref)?.label ?? ref;
}

/** 一个「设置命名空间」在客户端看到的面（`remote.settings`）。 */
export interface RemoteSettings {
  /** 返回命名空间视图；宿主实际返回 `{ writable, hasDocument, namespaces }`（见下）。 */
  describe(): Promise<unknown>;
  mutate(ns: string, ops: readonly { op: "set"; path: readonly string[]; value: unknown }[], revision?: number): Promise<unknown>;
}

/** 宿主 `ctx.remote` 的最小形状（只认本包用到的成员）。 */
export interface RemoteService {
  settings?: RemoteSettings;
  $on?: (event: string, listener: (...args: unknown[]) => void) => () => void;
  $mount?: (contribution: { package: string; descriptors: readonly unknown[] }) => Promise<() => void>;
  /** 已经挂载好的命名空间对象（`remote["llm-account"]`）。 */
  [namespace: string]: unknown;
}

/** 客户端上下文里本模块用到的部分。 */
export interface ClientSeamContext {
  remote?: unknown;
  inject?(names: readonly string[], callback: (scoped: ClientSeamContext) => unknown): unknown;
  effect?(callback: () => (() => void) | void, label?: string): unknown;
  /** cordis 的服务读取（旧插件用 `ctx.get("layout")` 拿面板服务）。 */
  get?(name: string): unknown;
  /** 插槽服务（`sidebar.footer.action` 等插槽由它注册）。 */
  slots?: unknown;
  /** 中栏面板（仪表盘）的宿主入口，T9 使用。 */
  layout?: { selectPanel?(panel: string | null): unknown };
}

/**
 * 取 `ctx.remote`；形状不认识时返回 `undefined`（调用方一律按「远程不可用」降级）。
 *
 * **永不抛错**：宿主上下文是活对象，`ctx.remote` 可能是个 getter，在服务未就绪、插件被
 * 卸载或实现变更时直接抛。这个函数被渲染路径与 effect 大量调用，任何一次抛出都会变成
 * 「页面空白」或未处理异常，而它的语义本来就是「拿不到就降级」。
 * @param ctx - 客户端上下文。
 * @returns 远程服务面，或 `undefined`。
 */
export function remoteOf(ctx: ClientSeamContext): RemoteService | undefined {
  try {
    const remote = ctx?.remote;
    if (typeof remote !== "object" || remote === null) return undefined;
    return remote as RemoteService;
  } catch {
    return undefined;
  }
}

/**
 * 厂商发现的结果：**快照 + 失败诊断**。
 *
 * 诊断不是调试脚手架，而是一个设置页该有的诚实：发现不到厂商时，用户（和排障的人）
 * 需要知道是「远程面缺席」「`describe()` 抛错」「返回形状不认识」还是「命名空间对不上」。
 * 之前每条失败路径都返回空数组且丢掉原因，页面只显示一句「没有可显示的厂商」——
 * 同一个症状对应四种完全不同的病因，排查只能靠猜。
 */
export interface VendorDiscovery {
  /** 命中的厂商快照（页面身份用 `ns`，写路径用 `row`）。 */
  snapshots: VendorSnapshot[];
  /** 发现失败的原因；`undefined` 表示成功。 */
  problem?: DiscoveryProblem;
}

/** 发现失败的分类，附带足以定位的细节。 */
export type DiscoveryProblem =
  | { kind: "remote-absent"; detail: string }
  | { kind: "describe-failed"; detail: string }
  | { kind: "unknown-shape"; detail: string }
  | { kind: "no-match"; detail: string };

/**
 * 读已注册厂商的设置快照（页面「发现厂商」的依据，Ruling 2）。
 *
 * 只保留注册表里声明过的命名空间：宿主上可能还有别的插件命名空间，页面不该把它们当厂商。
 *
 * **返回形状（2026-10-17 在桌面端 0.2.1-rc.2 实测）**：`remote.settings.describe()` 返回的是
 * **一个对象**，命名空间数组包在 `namespaces` 里——不是裸数组：
 *
 * ```js
 * // 宿主 SettingsController.describe()（app.asar @21028751）
 * describe() {
 *   return {
 *     writable: settings.writable,
 *     hasDocument: true,
 *     namespaces: settings.describe({ redactSecrets: true }).map(namespaceView),
 *   };
 * }
 * // namespaceView()（app.asar @21024548）：身份是 ns，不是 id
 * { ns, autoGenerate, schema, value, base?, user?, applies, secrets, revision }
 * ```
 *
 * 之前把返回值当数组遍历，于是永远遍历不到元素 → 页面显示「没有可显示的厂商」。
 * 这里两种形状都认（对象包 `namespaces` / 裸数组），不认识则按「读不到」降级并**报告原因**。
 *
 * @param ctx - 客户端上下文。
 * @param entries - 注册表里的厂商声明。
 * @returns 快照与失败诊断（读不到时快照为空数组、problem 有值）。
 */
export async function discoverVendors(ctx: ClientSeamContext, entries: readonly VendorEntry[]): Promise<VendorDiscovery> {
  /*
   * **属性访问本身也要兜住**（2026-11-12 真机报障）。
   *
   * `remoteOf(ctx)?.settings` 的可选链只挡 `remote` 为空，**挡不住 get 陷阱抛错**：
   * 宿主的 `ctx.remote` 是 cordis 服务代理，读一个**没注入过**的成员会直接抛
   * `cannot get property "remote.settings" without inject`。
   *
   * 这里是设置页的厂商发现路径 —— 抛出去就等于「设置页打不开」。
   */
  let settings: RemoteSettings | undefined;
  try {
    const remote = remoteOf(ctx);
    const candidate = remote === undefined ? undefined : (remote as { settings?: unknown }).settings;
    settings = typeof candidate === "object" && candidate !== null ? (candidate as RemoteSettings) : undefined;
  } catch {
    settings = undefined;
  }
  if (settings === undefined || typeof settings.describe !== "function") {
    return {
      snapshots: [],
      problem: {
        kind: "remote-absent",
        detail: `ctx.remote${settings === undefined ? "" : ".settings"} is unavailable; injected services: ${describeInject(ctx)}`,
      },
    };
  }
  let described: unknown;
  try {
    described = await settings.describe();
  } catch (error) {
    // 只有装配故障会走到这里（宿主契约：宿主侧失败走 ok:false 分支，不 reject）。
    return {
      snapshots: [],
      problem: { kind: "describe-failed", detail: errorMessageOf(error) },
    };
  }
  const unwrapped = unwrapRemote(described);
  if (!unwrapped.ok) {
    return { snapshots: [], problem: { kind: "describe-failed", detail: unwrapped.error } };
  }
  const rows = namespaceRowsOf(unwrapped.value);
  if (rows === undefined) {
    return {
      snapshots: [],
      problem: { kind: "unknown-shape", detail: `describe() returned ${describeShape(unwrapped.value)}` },
    };
  }
  // 宿主按 profile 行 id 建索引，旧宿主用命名空间，而 opencode 的**行 id 与核心命名空间不同**
  // （`opencode-go` vs `llm-opencode-go`）—— 所以按注册表声明的候选行名匹配，命中后一律用 `ns`
  // 作为页面身份（标签页与草稿都以 `ns` 为键），同时把**命中的行名**带进快照：写路径必须用
  // 行名（宿主设置服务按条目 id 寻址），用 `ns` 会让 opencode 的保存落在一个不存在的条目上。
  const byRow = new Map<string, VendorEntry>();
  for (const entry of entries) {
    // 功能页**不参与发现**：它的 `rowIds` 指向承载行（`llm-commandcode`），登记进来会
    // 把那一行认成功能页，厂商快照就丢了（实测：tab 变成「功能页 + opencode」）。
    // 功能页的快照由 `createPageState` 按承载行借用（见那里的注释）。
    if (entry.ns === FEATURE_TAB_NS) continue;
    for (const rowId of entry.rowIds) byRow.set(rowId, entry);
    byRow.set(entry.ns, entry);
  }
  const snapshots: VendorSnapshot[] = [];
  for (const row of rows) {
    // **形状不可信**（2026-10-20 复审发现）：宿主的 `describe()` 数组里混进一个 `null`
    // 或非对象时，直接读 `row.ns` 会抛 TypeError；而下面某些调用点没有 `.catch` ——
    // 一个坏元素就能让设置页永远拿不到快照（症状：面板空白且没有任何提示）。
    // 与 `completeReading` / `parseCredentialStatus` 同一条纪律：先验形状，再读字段。
    if (typeof row !== "object" || row === null) continue;
    const rowName = [row.ns, row.id].find((candidate): candidate is string => typeof candidate === "string");
    if (rowName === undefined) continue;
    const entry = byRow.get(rowName);
    if (entry === undefined) continue;
    const value = typeof row.value === "object" && row.value !== null ? (row.value as Record<string, unknown>) : {};
    snapshots.push({ ns: entry.ns, row: rowName, value, revision: typeof row.revision === "number" ? row.revision : 0 });
  }
  if (snapshots.length === 0) {
    const seen = rows
      .map((row) =>
        typeof row === "object" && row !== null
          ? [row.ns, row.id].find((candidate): candidate is string => typeof candidate === "string")
          : undefined,
      )
      .filter((name): name is string => name !== undefined);
    const wanted = entries.flatMap((entry) => [entry.ns, ...entry.rowIds]);
    return {
      snapshots,
      problem: {
        kind: "no-match",
        detail: `host namespaces: ${seen.length ? seen.join(", ") : "(none)"} | this package looks for: ${wanted.join(", ")}`,
      },
    };
  }
  return { snapshots };
}

/**
 * 读已注册厂商的设置快照（页面「发现厂商」的依据，Ruling 2）。
 *
 * 只要快照的薄封装；需要失败原因时用 {@link discoverVendors}。
 * @param ctx - 客户端上下文。
 * @param entries - 注册表里的厂商声明。
 * @returns 快照；读不到时为空数组。
 */
export async function describeVendorSnapshots(ctx: ClientSeamContext, entries: readonly VendorEntry[]): Promise<VendorSnapshot[]> {
  return (await discoverVendors(ctx, entries)).snapshots;
}

/**
 * 拆开宿主远程调用的信封。
 *
 * 宿主契约（app.asar @17916049，`dsh-client-runtime` 的文档字符串）：**每一次一元调用都
 * resolve 成 `RemoteResult<T>`**，即 `{ ok: true, value }` 或 `{ ok: false, error }`，
 * **并且不会因为宿主侧失败而 reject**——离线载波与调用方中断都被折进 error 分支
 * （`gateway/cancelled`）。只有装配层面的故障（arity 不对、方法未挂载、贡献被撤回、
 * 缺 Context adapter）才会 reject。
 *
 * 实测（2026-10-17 桌面端 0.2.1-rc.1）：`remote.settings.describe()` 返回
 * `{ ok: true, value: { writable, hasDocument, namespaces } }`——**不是**裸载荷。
 * 之前把返回值直接当载荷，于是「命名空间列表」读成了信封本身。
 *
 * 未包信封的裸载荷也认（`ok` 缺席时整体当作载荷），这样本地替身与其它宿主形状都能用。
 * @param result - 远程调用的原始返回值。
 * @returns 成功时带载荷，失败时带可读原因（`error` 是活的 `RemoteError`，能取到 code）。
 */
function unwrapRemote(result: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (typeof result !== "object" || result === null || !("ok" in result)) {
    return { ok: true, value: result };
  }
  const envelope = result as { ok?: unknown; value?: unknown; error?: unknown };
  if (envelope.ok === true) return { ok: true, value: envelope.value };
  if (envelope.ok === false) return { ok: false, error: describeRemoteError(envelope.error) };
  // `ok` 存在但既非 true 也非 false：不是信封，按裸载荷处理。
  return { ok: true, value: result };
}

function errorMessageOf(error: unknown): string {
  return redactDiagnostic(error instanceof Error ? error.message : String(error));
}

/** 把宿主的 `RemoteError` 压成一行可读文本（`code` 与 message 都带，排查要靠 code）。 */
function describeRemoteError(error: unknown): string {
  if (typeof error === "string") return errorMessageOf(error);
  if (typeof error === "object" && error !== null) {
    const record = error as { code?: unknown; message?: unknown; name?: unknown };
    const code = typeof record.code === "string" ? record.code : undefined;
    const message = typeof record.message === "string" ? record.message : JSON.stringify(error);
    return errorMessageOf(code === undefined ? message : `${code}: ${message}`);
  }
  return errorMessageOf(error);
}

/** 宿主返回值的形状摘要（诊断用，不含任何值）。 */
function describeShape(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `an array of ${value.length}`;
  if (typeof value !== "object") return typeof value;
  return `an object with keys [${Object.keys(value as Record<string, unknown>).join(", ")}]`;
}

/** 本包在客户端读到的服务（诊断用：说明哪些接缝到位了）。 */
function describeInject(ctx: ClientSeamContext): string {
  // 走 `remoteOf`：它是唯一允许碰 `ctx.remote` 的地方（那里永不抛错）。
  // 这个函数只用于「为什么读不到」的诊断串，绝不能成为新的故障点。
  const remote = remoteOf(ctx);
  if (remote === undefined) return "no ctx.remote at all";
  return `ctx.remote keys [${Object.keys(remote as Record<string, unknown>).join(", ")}]`;
}

/** One namespace view as the host reports it: `ns` is the identity, `id` is the legacy field name. */
type NamespaceRow = { ns?: string; id?: string; value?: unknown; revision?: number };

/**
 * Pull the namespace list out of whatever `describe()` returned.
 *
 * @param described - the raw remote return value.
 * @returns the rows, or `undefined` when the shape is not recognised.
 */
function namespaceRowsOf(described: unknown): NamespaceRow[] | undefined {
  if (Array.isArray(described)) return described as NamespaceRow[];
  if (typeof described !== "object" || described === null) return undefined;
  const namespaces = (described as { namespaces?: unknown }).namespaces;
  return Array.isArray(namespaces) ? (namespaces as NamespaceRow[]) : undefined;
}

/**
 * 订阅凭据变更推送。
 *
 * 与旧插件同样的防御：`$on` 缺席时返回一个什么都不做的退订函数，而不是抛错 —— 凭据徽标不刷新
 * 是降级，整个页面挂掉不是。
 * @param ctx - 客户端上下文。
 * @param listener - 收到推送时调用（本包用它 +1 凭据计数）。
 * @returns 退订函数。
 */
export function subscribeCredentials(ctx: ClientSeamContext, listener: () => void): () => void {
  const remote = remoteOf(ctx);
  if (remote?.$on === undefined || typeof remote.$on !== "function") return () => undefined;
  // `$on` 由宿主实现，可能因为事件通道未就绪而抛；订阅失败只意味着「不会自动刷新」，
  // 不该把整页带走 —— 所以这里降级成空订阅，而不是让异常传进 effect。
  try {
    const off = remote.$on("credentials/reference-updated", () => listener());
    return typeof off === "function" ? off : () => undefined;
  } catch (error) {
    console.warn("[dsh-llm-account] could not subscribe to credential updates:", error);
    return () => undefined;
  }
}

/**
 * 打开中栏面板（仪表盘，T9）。
 *
 * 两种形状都认：旧插件用的是 `ctx.get("layout")?.selectPanel(id)`
 * （`@mars-sea/dsh-commandcode-provider/lib/client.js:9122`），而 1a 的假设文档里写的是
 * `ctx.layout.selectPanel`。先试服务读取，再回落到属性访问。
 * @param ctx - 客户端上下文。
 * @param panel - 面板标识；`null` 表示关闭面板。
 * @returns 是否真的打开了（宿主没有这个接缝时为 `false`，调用方可据此降级）。
 */
export function selectPanel(ctx: ClientSeamContext, panel: string | null): boolean {
  const fromService = typeof ctx.get === "function" ? ctx.get("layout") : undefined;
  const layout = (fromService ?? ctx.layout) as { selectPanel?: (value: string | null) => unknown } | undefined;
  if (layout === undefined || typeof layout.selectPanel !== "function") return false;
  layout.selectPanel(panel);
  return true;
}

/**
 * 宿主是否真的能选面板（{@link selectPanel} 的「只探不发」版本）。
 *
 * 界面据此决定**要不要渲染**依赖 `selectPanel` 的入口（如仪表盘的「转到设置」）：渲染一个
 * 点了没反应的按钮，比不渲染更糟 —— 与「远程面没挂上就不渲染刷新按钮」同一条纪律。
 * @param ctx - 客户端上下文。
 * @returns 解析得出 `selectPanel` 存在时为 `true`。
 */
export function canSelectPanel(ctx: ClientSeamContext): boolean {
  const fromService = typeof ctx.get === "function" ? ctx.get("layout") : undefined;
  const layout = (fromService ?? ctx.layout) as { selectPanel?: (value: string | null) => unknown } | undefined;
  return layout !== undefined && typeof layout.selectPanel === "function";
}

/**
 * 远程读口统一拆信封。
 *
 * 宿主契约：每一次一元远程调用都 resolve 成 `RemoteResult<T>`（`{ ok: true, value }` 或
 * `{ ok: false, error }`），**宿主侧失败不 reject**（app.asar @17916049）。
 *
 * 这不是 `settings.describe()` 一处的问题——usage 远程面上的每一个读口（status /
 * accounts / switches / login / 额度）同样返回信封。实测（桌面端 0.2.1-rc.2）：
 * `namespace.status(vendor)` 给出的是信封，于是
 *   - `status.capabilities` 为 undefined → 页面渲染期抛错 → 整段设置页变空白；
 *   - `status.failures` 为 undefined → 侧边栏额度读口在 `.length` 上抛错 →
 *     状态从未更新，界面停在初始空态，显示「正在读取账号信息」——**谎报**。
 * 两个症状都源于同一个「把信封当载荷」。
 * @param result - 远程调用的原始返回值（通常是一个 Promise）。
 * @returns 载荷；调用失败或形状不认识时为 `undefined`（调用方一律按「远程不可用」降级）。
 */
/**
 * 调一次远程读口，把**同步**抛错也折成被拒绝的 promise。
 *
 * 为什么需要：`remoteValueDetailed` 只等 promise，如果命名空间方法在返回 promise 之前就抛
 * （宿主代理未装、方法被撤下），异常会从调用点直接冒出去 —— 在登录按钮的点击处理器里
 * 就是「页面报错、界面毫无变化」，在 1s 的轮询定时器里就是未捕获异常。两条路都必须能落地。
 * @param call - 真正的远程调用（可能返回 `undefined`：远程面还没挂上）。
 * @returns 可供 {@link remoteValueDetailed} 消费的 promise；`undefined` 表示远程面缺席。
 */
function callRemote(call: () => Promise<unknown> | undefined): Promise<unknown> | undefined {
  try {
    return call();
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

async function remoteValue<T>(result: Promise<unknown> | unknown): Promise<T | undefined> {
  const detailed = await remoteValueDetailed<T>(result);
  return detailed.ok ? detailed.value : undefined;
}

/**
 * {@link remoteValue} 的带原因版本：失败时把宿主给的原文一起带出来。
 *
 * 为什么需要它：`remoteValue` 把失败压成 `undefined`，而界面只能说「账号数据暂不可用」——
 * 一句对四种不同病因（远程面没挂上 / 读口未装配 / 调用报错 / 形状不认识）都成立的空话。
 * 把原因一路带到卡片上，空态才能自证；这也是本地实测里唯一起作用的办法。
 * @param result - 远程调用的原始返回值。
 * @returns 成功时带载荷；失败时 `ok: false` 且 `problem` 是宿主原文（可读一行）。
 */
async function remoteValueDetailed<T>(
  result: Promise<unknown> | unknown,
): Promise<{ ok: true; value: T | undefined } | { ok: false; problem: string }> {
  let raw: unknown;
  try {
    raw = await result;
  } catch (error: unknown) {
    // 只有装配层面的故障会走到这里（读口调用本身不该 reject），但仍要给出原因而不是空话。
    return { ok: false, problem: errorMessageOf(error) };
  }
  const unwrapped = unwrapRemote(raw);
  return unwrapped.ok ? { ok: true, value: unwrapped.value as T | undefined } : { ok: false, problem: unwrapped.error };
}

/** 带原因的状态读口：命名空间缺席也要给出原因（那是最常见的一种）。 */
export async function readStatusDetail(
  namespace: UsageNamespace | undefined,
  vendor: string,
): Promise<{ status: VendorUsageStatus | undefined; problem: string | undefined }> {
  if (namespace === undefined) {
    return { status: undefined, problem: `the ${USAGE_NAMESPACE} remote namespace is not mounted` };
  }
  if (typeof namespace.status !== "function") {
    return { status: undefined, problem: `the ${USAGE_NAMESPACE} remote namespace has no status()` };
  }
  const detailed = await remoteValueDetailed<VendorUsageStatus>(namespace.status(vendor));
  return detailed.ok ? { status: detailed.value, problem: undefined } : { status: undefined, problem: detailed.problem };
}

/**
 * 读一个厂商的状态（生效账号、逐账号额度与拒绝）。
 * @param namespace - 已挂载的远程命名空间。
 * @param vendor - 厂商 id。
 * @returns 状态；命名空间缺席、调用失败或形状不认识时为 `undefined`。
 */
export async function readStatus(namespace: UsageNamespace | undefined, vendor: string): Promise<VendorUsageStatus | undefined> {
  if (namespace === undefined || typeof namespace.status !== "function") return undefined;
  return remoteValue<VendorUsageStatus>(namespace.status(vendor));
}

/**
 * 读一个厂商的账号行。
 * @param namespace - 已挂载的远程命名空间。
 * @param vendor - 厂商 id。
 * @returns 账号行；命名空间缺席或读取失败时为 `undefined`。
 */
export async function readAccounts(namespace: UsageNamespace | undefined, vendor: string): Promise<AccountView[] | undefined> {
  if (namespace === undefined || typeof namespace.accounts !== "function") return undefined;
  return remoteValue<AccountView[]>(namespace.accounts(vendor));
}

/**
 * 读一个厂商的**未过滤**模型目录（设置页勾选列表）。
 *
 * 失败不抛：页面要显示可读原因与「重试」，而不是把「读不到」渲染成「没有模型」。
 * @param namespace - 已挂载的远程命名空间。
 * @param vendor - 厂商 id。
 * @returns 目录与失败项。
 */
export async function readModels(namespace: UsageNamespace | undefined, vendor: string): Promise<CatalogModelsResult> {
  if (namespace === undefined || typeof namespace.models !== "function") {
    return { models: [], failures: [`the ${USAGE_NAMESPACE} remote namespace has no models()`] };
  }
  const detailed = await remoteValueDetailed<CatalogModelsResult>(namespace.models(vendor));
  if (detailed.ok && detailed.value !== undefined) return detailed.value;
  return {
    models: [],
    failures: [detailed.ok ? `${USAGE_NAMESPACE}/models returned no value` : detailed.problem],
  };
}

/**
 * 读磁盘上**当前安装**的版本（宿主侧的 `package.json.version`）。
 *
 * 用途：插件刚更新完时，给「请刷新页面」的提示填上真实的新版本号。
 * 读不到就返回 `undefined` —— 提示照弹（核心信息是「该刷新了」），只是不显示版本。
 * @param namespace - 已挂载的远程命名空间。
 * @returns 版本字符串，或 `undefined`。
 */
export async function readInstalledVersion(namespace: UsageNamespace | undefined): Promise<string | undefined> {
  if (namespace === undefined || typeof namespace.installedVersion !== "function") return undefined;
  try {
    const detailed = await remoteValueDetailed<string>(namespace.installedVersion());
    if (!detailed.ok) return undefined;
    const value = detailed.value;
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** 挂载远程面后的观察窗口。 */
export interface UsageRemoteHandle {
  /** 当前可用的命名空间；`undefined` 表示还没挂上或已卸下。 */
  namespace(): UsageNamespace | undefined;
  /** 挂载失败的可读原因（供界面提示）。 */
  error(): string | undefined;
  /** 是否已卸下（所在作用域清理或主动 `dispose` 之后为 `true`；共享面据此重挂）。 */
  disposed(): boolean;
  /** 主动卸下（容器卸载时也会自动卸下）。 */
  dispose(): void;
}

/**
 * 挂载客户端侧的远程面，并在它出现后取到命名空间对象。
 *
 * 形状逐字对齐旧插件（`lib/client.js:8911-8939`）：`$mount` 是异步的，成功后**再**注入
 * `remote.<namespace>`；用 `cancelled` 旗标处理「还没挂上就卸载」的竞态；全部经 `ctx.effect`
 * 登记释放。
 * @param ctx - 客户端上下文。
 * @param onChange - 命名空间可用性变化时调用（成功与失败都会调用）。
 * @returns 观察窗口；宿主没有 `$mount` 时返回一个「不可用」的句柄。
 */
export function mountUsageRemote(ctx: ClientSeamContext, onChange?: (namespace: UsageNamespace | undefined, error?: string) => void): UsageRemoteHandle {
  const remote = remoteOf(ctx);
  let namespace: UsageNamespace | undefined;
  let failure: string | undefined;
  let cancelled = false;
  let gone = false;
  let unmount: (() => void) | undefined;

  const notify = (): void => onChange?.(namespace, failure);

  const release = (): void => {
    cancelled = true;
    namespace = undefined;
    unmount?.();
  };

  const start = (): void => {
    /*
     * **读 `$mount` 也要兜住**（2026-11-12 真机报障）。
     *
     * `remote?.$mount` 的可选链挡不住 get 陷阱：宿主的 `ctx.remote` 是 cordis 服务代理，
     * 读一个**没注入过**的成员会直接抛。这里读的是 `$mount` 本身 —— 同样会抛。
     *
     * 抛出去时这条链路是从渲染路径过来的，表现就是整块子树崩。降级成「没有 $mount」，
     * 与真正的宿主不提供 `$mount` 同一种处理（那个分支本来就有可读的失败原因）。
     */
    let mount: ((contribution: { package: string; descriptors: readonly unknown[] }) => Promise<() => void>) | undefined;
    try {
      const candidate = remote === undefined ? undefined : (remote as { $mount?: unknown }).$mount;
      mount = typeof candidate === "function"
        ? (candidate as (contribution: { package: string; descriptors: readonly unknown[] }) => Promise<() => void>)
        : undefined;
    } catch {
      mount = undefined;
    }
    if (mount === undefined) {
      failure = `the host remote service has no usable $mount(); the ${USAGE_NAMESPACE} remote cannot be used`;
      notify();
      return;
    }
    void mount
      .call(remote, { package: USAGE_PACKAGE, descriptors: usageDescriptors() })
      .then(
        (dispose) => {
          if (cancelled) {
            dispose();
            return;
          }
          unmount = dispose;
          // 挂载成功后才注入命名空间：它是 Gateway 在这一步之后才提供的。
          const inject = ctx.inject;
          if (typeof inject !== "function") {
            failure = `this host context has no inject(); the ${USAGE_NAMESPACE} namespace cannot be read`;
            notify();
            return;
          }
          inject([`remote.${USAGE_NAMESPACE}`], (scoped: ClientSeamContext) => {
            namespace = remoteOf(scoped)?.[USAGE_NAMESPACE] as UsageNamespace | undefined;
            notify();
          });
        },
        (error: unknown) => {
          failure = errorMessageOf(error);
          notify();
        },
      );
  };

  if (typeof ctx.effect === "function") {
    ctx.effect(
      () => {
        start();
        return () => {
          gone = true;
          release();
        };
      },
      "dsh-llm-account: usage remote",
    );
  } else {
    start();
  }

  return {
    namespace: () => namespace,
    error: () => failure,
    disposed: () => gone,
    dispose: () => {
      gone = true;
      release();
    },
  };
}

/**
 * 一次账户操作的结果：成功，或宿主给的可读原因。
 *
 * 为什么不能直接返回远程 promise：宿主的一元调用**永远 resolve**（失败也 resolve 成
 * `{ ok: false, error }`，见 `unwrapRemote` 的注释），所以 `promise.then(onOk, onError)` 的
 * 失败分支**永远不会跑** —— 被拒绝的新增/改名/换密钥会被当成成功：编辑器关闭、修订号 +1、
 * 一句错误都不显示（2026-10-20 审计）。
 */
export type AccountActionResult = { ok: true; value: unknown } | { ok: false; problem: string };

/**
 * 等一次账户写调用落地并拆开宿主信封。
 *
 * 宿主侧拒绝是 resolve 的 `{ ok: false, error }`，只有装配故障会 reject；两种失败都必须
 * 归进同一个结果，调用方才能统一做到「失败不刷新、失败有提示」。
 */
async function accountMutationResult(pending: Promise<unknown>): Promise<AccountActionResult> {
  try {
    const unwrapped = unwrapRemote(await pending);
    return unwrapped.ok ? { ok: true, value: unwrapped.value } : { ok: false, problem: unwrapped.error };
  } catch (error) {
    return { ok: false, problem: errorMessageOf(error) };
  }
}

/**
 * 派发一次账户操作。
 *
 * 名称与密钥都在**边界上 trim**：用户粘贴的密钥常带换行/尾随空格，名称常带无意空格，
 * 原样提交会把它们写进宿主（标签页显示、凭据槽内容）。
 * @param usage - 已挂载的远程命名空间；还没挂上时为 `undefined`。
 * @param vendor - 厂商 id。
 * @param action - `page-state.ts` 里的操作草稿。
 * @returns 已**拆信封**的结果；不可用或输入不合法时为 `undefined`（调用方据此不关草稿）。
 */
export function dispatchAccountAction(
  usage: UsageNamespace | undefined,
  vendor: string,
  action: AccountAction,
): Promise<AccountActionResult> | undefined {
  if (usage === undefined) return undefined;

  switch (action.kind) {
    case "add": {
      // 空名称不提交（宿主会拒绝，但我们先不发这次调用）。
      const label = action.label.trim();
      if (label === "") return undefined;
      const key = action.key.trim();
      // 空密钥只建条目：`key` 字段整个不传，而不是传空串（那会被当成「要写空密钥」）。
      return accountMutationResult(usage.addAccount(vendor, key === "" ? { label } : { label, key }));
    }
    case "rename": {
      if (action.ref === undefined || action.ref === null) return undefined;
      const label = action.label.trim();
      if (label === "") return undefined;
      return accountMutationResult(usage.renameAccount(vendor, action.ref, label));
    }
    case "key": {
      // 空密钥不提交：那等于把账号的密钥清掉，用户不会想用这个方式做。
      if (action.ref === undefined || action.ref === null) return undefined;
      const key = action.key.trim();
      if (key === "") return undefined;
      return accountMutationResult(usage.replaceKey(vendor, action.ref, key));
    }
    case "restoreName": {
      /**
       * 一键恢复默认名。
       *
       * 与「改名」的区别：不打开表单、不需要用户再确认一次 —— 恢复成默认名是个**确定
       * 且可逆**的操作（默认名就在账号条目里），多一步确认只是麻烦。
       *
       * 走 `restoreAccountName` 而不是客户端算好默认名再调 `renameAccount`：默认名的
       * 唯一真相在宿主侧，客户端读到的副本可能已经过期（另一个窗口刚改过名）。
       */
      if (action.ref === undefined || action.ref === null) return undefined;
      if (typeof usage.restoreAccountName !== "function") return undefined;
      return accountMutationResult(usage.restoreAccountName(vendor, action.ref));
    }
    case "select": {
      /**
       * 切换到此账户（2026-10-22 补上）。
       *
       * 这个分支以前**完全不存在** —— `capabilities.pin` 声明支持、宿主也有
       * `selectAccount`，但客户端的动作类型里没有 `select`，于是账户卡上那个
       * 「切换到此账户」菜单项发不出任何调用。用户选不了账号，侧边栏只能回退到
       * `accounts[0]`（报障原话：「侧边栏没跟随我选定的账号」）。
       *
       * `ref === null` 表示回到自动轮换，这是宿主契约里明确的语义，所以**不能**把
       * `null` 当成「没选」而提前 return —— 那会让「取消固定」这个操作失效。
       */
      if (action.ref === undefined) return undefined;
      return accountMutationResult(usage.selectAccount(vendor, action.ref));
    }
  }
}

/** 页面容器的参数。 */
export interface ConnectedPageOptions {
  entries: readonly VendorEntry[];
  ctx: ClientSeamContext;
  /** 取词函数；缺省按 `zh` 的本地字典（宿主 locale 绑定由 `shell.ts` 负责）。 */
  t?: (key: string) => string;
}


/**
 * 登录轮询间隔（毫秒）。
 *
 * 原来是 **1000ms**。对一个「用户正在浏览器里手动授权」的流程来说太密 ——
 * 10 分钟的窗口内会打 600 次远程调用，而且失败判定按「连续 3 次」算，
 * 于是**3 秒**读不到状态就把等待面板打掉（2026-11-02 真机报障
 * 「登录界面很快消失来不及授权」）。
 *
 * 3 秒改成 3 秒一次：轮询密度降到 1/3，失败判定窗口从 3 秒延长到 9 秒 ——
 * 仍然能及时发现成功，但网络抖一下、宿主忙一下都不再打掉面板。
 */
export const LOGIN_POLL_MS = 3_000;

/**
 * 登录轮询连续失败多少次才判成「读不到」。
 *
 * 一次远程调用失败（宿主忙、页面刚挂载）不该把等待面板打掉 —— 那会让授权链接莫名消失，
 * 而用户可能正在浏览器里操作。
 *
 * **不能太敏感**：授权是用户手动操作，服务端给的窗口是 600 秒。原来按「3 次 × 1 秒」
 * 算只有 3 秒，真机上表现为「面板一闪就没」。现在与 {@link LOGIN_POLL_MS} 一起放宽到
 * **6 次 × 3 秒 = 18 秒**：足够扛住短暂抖动，也不至于让面板挂到过期还不收。
 */
export const LOGIN_POLL_MAX_MISSES = 6;

/**
 * 等待授权的默认期限（毫秒），只在宿主**没有**报 `expiresAt` 时兜底。
 *
 * 为什么需要：不登录时宿主状态会一直停在 `waiting`，界面若只等「状态变终态」，
 * 授权链接就会一直挂着（实际情况：必须手动点取消）。Command Code 的真实窗口是 120 秒
 * （`LOGIN_TIMEOUT_MS`），这里用同一档兜底；宿主报了自己的期限时以宿主为准。
 */
export const LOGIN_WAITING_TTL_MS = 120_000;

/**
 * 是否继续轮询登录状态：只有 `waiting` 才需要（其余状态是终态或还没开始）。
 *
 * 单独成函数是为了能被单测：容器里的定时器本身不参与单测（Ruling 22），但「什么时候该继续
 * 问」是会出错的地方，而且它关系到「不做无谓的后台请求」这条要求。
 * @param login - 当前登录状态。
 * @returns 是否继续轮询。
 */
export function shouldPollLogin(login: LoginView | undefined): boolean {
  return login?.state === "waiting";
}

/**
 * 登录状态读不出来时的落点。
 *
 * 必须是**非 waiting** 状态：读失败却写成 `waiting` 会让轮询永不停（每 1s 一次
 * 注定失败的远程调用）。`idle` 让卡片回到「未开始」，与「没登录过」一致。
 */
const LOGIN_UNKNOWN: LoginView = { state: "idle" };

/**
 * 读用量报表时传的窗口。
 *
 * 账号下面的数字是**该账号自己的账期**聚合（`AccountUsage.period`），与这个窗口无关 ——
 * 窗口只影响报表里那份总账（界面已经不显示它了）。仍旧传一个合法的值，是因为宿主的
 * 边界校验要求它在白名单里；`all` 最省事：不受时间影响，重读时不会因为跨天而变。
 */
const USAGE_REPORT_WINDOW: UsageWindowView = "all";

/**
 * 把远程读回来的载荷整理成**一定能安全渲染**的报表。
 *
 * 两道保险，缺一不可：
 * 1. 载荷可能不是对象（宿主 resolve 成 `undefined` / `null`）：给一份空报表，别把
 *    `undefined` 塞进 `usageReport` —— 渲染层每个账号都要 `usageReport.accounts.find(...)`，
 *    一次 `.find of undefined` 就是整页崩（2026-10-19 真实报障）。
 * 2. `accounts` 不是数组时同样归零：边界校验器（`usage-contract`）在**远程描述符**那一侧会
 *    挡掉坏形状并抛错，但那条路径只在宿主真的走 typert 网关时生效；客户端本地替身、
 *    旧宿主、以及「信封里包着一个半成品」的情况都得在这里兜住。
 * @param value - 远程调用解包后的载荷。
 * @returns 可安全渲染的报表；没有数据时为 `undefined`（不画用量块）。
 */
function reportOf(value: UsageReportView | undefined): UsageReportView | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const accounts = Array.isArray(value.accounts) ? value.accounts : [];
  const total = typeof value.total === "object" && value.total !== null ? value.total : undefined;
  if (total === undefined || typeof total.bucket !== "object" || total.bucket === null) {
    // 总账缺失：账号明细仍然可用（界面上只用得到 `accounts`），补一个空总账。
    return {
      accounts,
      ...(value.lastUsed === undefined ? {} : { lastUsed: value.lastUsed }),
      ...(value.failuresByKind === undefined ? {} : { failuresByKind: value.failuresByKind }),
      ...(value.failuresByAccount === undefined ? {} : { failuresByAccount: value.failuresByAccount }),
      total: {
        window: USAGE_REPORT_WINDOW,
        bucket: {
          period: USAGE_REPORT_WINDOW,
          since: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          requests: 0,
          ok: 0,
          failed: 0,
        },
        byVendor: [],
      },
    };
  }
  return {
    accounts,
    total: {
      window: total.window ?? USAGE_REPORT_WINDOW,
      bucket: total.bucket,
      byVendor: Array.isArray(total.byVendor) ? total.byVendor : [],
      ...(typeof total.lastAt === "number" && Number.isFinite(total.lastAt) ? { lastAt: total.lastAt } : {}),
    },
    // **必须原样带上**：这个函数会重建对象，漏掉一个字段就等于把它抹掉。
    // 曾经漏了 lastUsed —— 客户端永远拿不到「最近一次请求的账号」，侧边栏因此
    // 一直显示清单第一个（commandcode），opendesign 永远出不来（2026-10-19 报障）。
    ...(value.lastUsed === undefined ? {} : { lastUsed: value.lastUsed }),
    ...(value.failuresByKind === undefined ? {} : { failuresByKind: value.failuresByKind }),
    ...(value.failuresByAccount === undefined ? {} : { failuresByAccount: value.failuresByAccount }),
  };
}

/**
 * 下载所需的最小 DOM 形状。
 *
 * 为什么不引 `lib: ["DOM"]`：本项目的 `tsconfig` 刻意只有 ES2023（内核层不该拿到 `document`
 * 这类浏览器全局），为一个下载辅助函数打开 DOM 类型会让整个 `src/` 都能误用它们。这里只声明
 * 真正用到的那几个成员，形状由浏览器提供。
 */
interface DownloadDocument {
  body: { appendChild(node: unknown): void };
  createElement(tag: string): {
    href: string;
    download: string;
    style: { display: string };
    click(): void;
    remove(): void;
  };
}

/**
 * 把 CSV 文本变成一次浏览器下载。
 *
 * 为什么用 Blob + `a[download]` 而不是让宿主写文件：浏览器侧本来就有下载能力，写盘会把
 * 「文件存在哪、要不要覆盖」变成两个新问题；而这段代码跑在页面里，下载目录由浏览器决定。
 *
 * 三处必须记得收尾（否则会漏内存或留下隐藏节点）：`createObjectURL` 要 `revoke`、
 * 临时 `<a>` 要摘掉。`document` 缺席时（纯单测环境）**静默跳过** —— 这不是失败路径，
 * 导出本身已经成功了。
 * @param csv - CSV 文本。
 * @param fileName - 文件名（缺省带日期，便于多次导出区分）。
 */
export function downloadCsv(csv: string, fileName?: string): void {
  const doc = (globalThis as { document?: DownloadDocument }).document;
  if (doc === undefined || typeof URL.createObjectURL !== "function") return;
  const stamp = new Date();
  const day = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, "0")}-${String(stamp.getDate()).padStart(2, "0")}`;
  // BOM：Excel 打开 UTF-8 CSV 时没有它会按本地代码页解，中文账号名会变乱码。
  const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = fileName ?? `dsh-usage-${day}.csv`;
  anchor.style.display = "none";
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 立刻 revoke 会让部分浏览器取消下载；放到下一轮事件循环。
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** 造**容器组件**：持有页面状态、订阅宿主推送与共享远程面、把回调接上，然后渲染 `PageShell`。
 *
 * 这是本层唯一使用 Hook 的地方，刻意做得极薄：所有判定都在 `page-state.ts` / `dispatchAccountAction`
 * / `shouldPollLogin` 里（纯函数、完整单测），这里只负责「状态放哪、什么时候重新读」。
 * 因此它**不参与单测**（测试用的 React 替身会把 Hook 调用判为失败）—— 自觉的取舍，1c 的真机
 * 渲染是它的验证。
 *
 * 远程面是**插件级共享**的（`ensureUsageRemote`）：本容器只订阅它的可用性，不持有它的生命周期 ——
 * 设置页关掉不该把侧边栏卡片与中栏面板的数据源一起带走（旧插件把 usage remote 挂在 apply 期，
 * 本机产物可读）。
 * @param options - 见 {@link ConnectedPageOptions}。
 * @returns 一个 React 函数组件。
 */
export function createConnectedPage(options: ConnectedPageOptions): () => ReactElement {
  const component = createConnectedPageBody(options);
  // 两层兜底，缺一不可：
  //
  // 1. `renderWithBoundary` 接住**容器自己**求值时的同步异常（Hook 初始化、组装
  //    `PageShell` 的入参）。这是同步的，一层 try/catch 就够。
  // 2. `RenderBoundary` 接住**子组件**渲染/副作用里的异常。React 在 try/catch 之外才逐个
  //    渲染子组件，所以第 1 层拦不住它们 —— 那正是「刷新用量统计时整个设置页消失」的形状：
  //    最近的上层边界接住，没有就整棵根树卸载。
  return () =>
    createElement(
      RenderBoundary,
      {
        title: "LLM 账号",
        // 文案刻意说「其余设置不受影响」：那是这层边界存在的全部意义。
        note: "这一块渲染失败了，其它设置不受影响。可以点「重试」，或把下面的信息反馈给插件作者。",
        retryLabel: "重试",
      },
      renderWithBoundary(component),
    );
}

/**
 * 同步渲染兜底：容器自身抛错时返回可读面板，而不是让异常穿到宿主。
 * @param component - 容器本体。
 * @returns 页面树或错误面板。
 */
function renderWithBoundary(component: () => ReactElement): ReactElement {
  try {
    return component();
  } catch (error) {
    console.error("[dsh-llm-account] the settings page crashed while rendering:", error);
    return renderBoundaryPanel(error);
  }
}

/**
 * 渲染失败时的可读面板（与 `PageShell` 的兜底同形）。
 *
 * 设置条目在、点进去空白，是「渲染期抛错」的典型症状 —— React 丢弃整棵子树，控制台
 * 之外没有任何线索。把异常原文印在页面上，用户能直接把它贴回来。
 * @param error - 捕获到的异常。
 * @returns 错误面板元素。
 */
function renderBoundaryPanel(error: unknown): ReactElement {
  const detail = redactDiagnostic(error instanceof Error ? (error.stack ?? error.message) : String(error));
  return createElement(
    "div",
    { "data-page": "llm-account", "data-render-error": "true", className: CSS_CLASS.root },
    createElement("h1", null, "LLM 账号"),
    createElement("p", { className: CSS_CLASS.intro }, "页面渲染失败，请把下面这段信息反馈给插件作者。"),
    createElement("pre", { className: CSS_CLASS.diagnostic }, `render failed: ${detail}`),
  );
}

/** 容器本体（Hook + 组装）；由 {@link createConnectedPage} 包进错误边界。 */
function createConnectedPageBody(options: ConnectedPageOptions): () => ReactElement {
  const { ctx } = options;
  // **在入口处把功能页摘掉**：下面的容器全是「按厂商做什么」的逻辑（读状态、读目录、
  // 账号表、登录轮询、侧边栏、仪表盘）。功能页不是厂商，让它进这些循环会多打一堆注定
  // 失败的请求（实测：状态读取会多出一次 `features`）。
  //
  // 只有建页面状态（`createPageState`）需要完整列表 —— 它靠 entries 里的功能页条目渲染
  // 那张选项卡（见 `shell.ts` 的 VENDORS）。
  const entries = options.entries.filter((entry) => entry.ns !== FEATURE_TAB_NS);
  const allEntries = options.entries;
  const t = options.t ?? dictionaryOf("zh");

  return function ConnectedPage(): ReactElement {
    const [state, setState] = useState<PageState>(() => createPageState(allEntries, []));
    const [usage, setUsage] = useState<UsageNamespace | undefined>(undefined);
    /** usage 远程面**挂载**失败的原因（`undefined` = 没失败或在挂载中）。 */
    const [usageProblem, setUsageProblem] = useState<string | undefined>(undefined);
    /** 逐厂商的状态读口失败原因（读口在、但调用失败）。 */
    const [statusProblems, setStatusProblems] = useState<Record<string, string | undefined>>({});
    const [logins, setLogins] = useState<Record<string, LoginView | undefined>>({});
    /** 正在启动网页登录的厂商（远程调用还没回来）：按钮禁用 + 「正在启动…」。 */
    const [loginStarting, setLoginStarting] = useState<Record<string, boolean | undefined>>({});
    /**
     * 网页登录**调用没能发出去**的原因（宿主原文），按厂商。
     *
     * 与 `logins[vendor].reason` 分工：那里是登录流程给的稳定原因键；这里是远程面没挂上、
     * 宿主装配报错这类「流程根本没跑起来」的原文。以前这类失败被 `void … .then(…)`
     * 静默吞掉 —— 点了「网页登录」什么都不发生（本机报障的第二种现象）。
     */
    const [loginErrors, setLoginErrors] = useState<Record<string, string | undefined>>({});
    /**
     * 已收起的等待面板（按厂商）。
     *
     * 两种进入方式：用户**关掉了弹出的授权窗口**（他已不打算继续），或期限到了。
     * 收起只是不渲染，**不取消**宿主流程 —— 关闭那一刻他可能刚批准，取消会把成功误杀；
     * 轮询继续到终态，成功后账号照常刷新。
     */
    const [loginDismissed, setLoginDismissed] = useState<Record<string, boolean | undefined>>({});
    const [statuses, setStatuses] = useState<Record<string, VendorUsageStatus | undefined>>({});
    /** 首次状态读取是否仍在进行（区分加载中/读失败）。 */
    const [statusLoading, setStatusLoading] = useState<Record<string, boolean>>(() =>
      Object.fromEntries(entries.map((entry) => [entry.providerId, true])),
    );
    /** 每个厂商的未过滤目录（`models()` 的结果）；还没读到时缺省。 */
    const [modelCatalogs, setModelCatalogs] = useState<Record<string, CatalogModelsResult | undefined>>({});
    /** 目录读取中（按厂商）。 */
    const [modelCatalogLoading, setModelCatalogLoading] = useState<Record<string, boolean | undefined>>({});
    /** 正在保存的命名空间（卡片级保存按钮的即时反馈）。 */
    const [savingNs, setSavingNs] = useState<string | undefined>(undefined);
    /** 每个厂商的账户操作计数：只有真正变化的那一家需要重读状态与目录。 */
    const [accountRevisions, setAccountRevisions] = useState<Record<string, number>>({});
    const bumpAccountRevision = (vendor: string): void => {
      setAccountRevisions((current) => ({ ...current, [vendor]: (current[vendor] ?? 0) + 1 }));
    };
    /** 导出进行中（按钮禁用，避免连点导出两份）。 */
    const [exportBusy, setExportBusy] = useState(false);
    /** 上一次导出失败的原因（人话）；成功即清掉。 */
    const [exportError, setExportError] = useState<string | undefined>(undefined);
    /** 清空台账：进行中、二次确认是否展开、失败原因。 */
    const [clearBusy, setClearBusy] = useState(false);
    const [clearConfirming, setClearConfirming] = useState(false);
    const [clearError, setClearError] = useState<string | undefined>(undefined);
    /**
     * 上一次账户操作没提交出去的原因（人话）。
     *
     * 只在「容器知道为什么没发出去」时设置：空名称/空密钥（`dispatchAccountAction` 的规矩）、
     * 远程面还没挂上、以及远程调用真的 reject（以前是**静默丢失**的 —— `void pending.then(…)`
     * 没有失败分支）。用户一改字段或取消就清掉。
     */
    const [actionError, setActionError] = useState<string | undefined>(undefined);
    /** 切换 / 移除 / 排序 / 模型分配这类没有草稿的直接写失败，按厂商显示。 */
    const [mutationErrors, setMutationErrors] = useState<Record<string, string | undefined>>({});
    const clearMutationError = (vendor: string): void => {
      setMutationErrors((current) => (current[vendor] === undefined ? current : { ...current, [vendor]: undefined }));
    };
    const noteMutationError = (vendor: string, problem: string): void => {
      const error = redactDiagnostic(problem);
      setMutationErrors((current) => ({ ...current, [vendor]: error }));
    };
    /**
     * 直接账户写：只有解包成功才刷新目标厂商。
     *
     * `pending === undefined` 表示调用根本没发出去（远程面/方法缺席）；它不同于旧宿主
     * 成功时 resolve 的裸 `undefined`，后者会走进 `accountMutationResult` 并正常刷新。
     */
    const runAccountMutation = (vendor: string, pending: Promise<unknown> | undefined): void => {
      clearMutationError(vendor);
      if (pending === undefined) {
        noteMutationError(vendor, t("account.serviceNotReady"));
        return;
      }
      void accountMutationResult(pending).then((result) => {
        if (!result.ok) {
          noteMutationError(vendor, result.problem);
          return;
        }
        bumpAccountRevision(vendor);
      });
    };
    /**
     * 挂载后的**第一次**状态读取是否已经发生：只有那一次允许吃模块级缓存。
     * 修订号变化（凭据 / 账号操作）意味着数据真的变了，必须现读（见 `STATUS_READING_TTL_MS`）。
     */
    const initialStatusRead = useRef(false);
    /** 状态刷新 scope 的上一轮快照：全局变化刷全部，厂商修订号变化只刷那一家。 */
    const statusRefreshScope = useRef<{
      usage: unknown;
      credentialRevision: number;
      accountRevisions: Readonly<Record<string, number>>;
    } | undefined>(undefined);
    /** 本轮登录为授权页开的占位窗口（用户手势里同步打开，见 `login-window.ts`）。 */
    const loginPopup = useRef<LoginWindowHandle | undefined>(undefined);
    /** 登录轮询连续失败次数（按厂商）：单次抖动不该把等待面板打掉，连续失败才判成读不到。 */
    const loginPollMisses = useRef<Record<string, number>>({});
    /** 每家的等待期限（epoch 毫秒）：宿主报了 `expiresAt` 就用它，否则按首次观察 + 默认 TTL。 */
    const loginDeadlines = useRef<Record<string, number | undefined>>({});
    /**
     * 这一家的这次等待是否**已经收尾**（超时/取消/终态）。
     *
     * 为什么需要：定时器是每秒一拍，`advanceTimers` 或慢网络下会有**多拍同时在途**；
     * 第一拍判定超时后，后面几拍迟到的 `waiting` 响应会把面板又装回去（实测：到期后面板
     * 闪回来）。收尾之后一律不再采纳 `waiting`。
     */
    const loginClosed = useRef<Record<string, boolean | undefined>>({});
    /** 登录尝试代际（按厂商）：取消或重登后递增，防止迟到轮询/启动响应串台。 */
    const loginAttemptSeq = useRef<Record<string, number>>({});

    /** 采纳一次发现结果：页面状态与侧边栏开关存储（同一来源、两个消费者）。 */
    const adopt = (discovery: VendorDiscovery): void => {
      const { snapshots, problem } = discovery;
      // 读不到时**不**用空快照清空页面（宿主设置服务缺席不该抹掉已有状态），
      // 但要把失败原因记进状态：空态据此自证，而不是只说一句「没有可显示的厂商」。
      if (snapshots.length === 0) {
        if (problem !== undefined) {
          setState((current) => createPageState(allEntries, snapshots, current, problem));
        }
        return;
      }
      // 写入队列读修订号用这份同步镜像（`state` 在异步回调里是旧闭包，见 `saveRow`）。
      latestSnapshots.current = Object.fromEntries(snapshots.map((snapshot) => [snapshot.ns, snapshot]));
      // 功能页的虚拟条目：`discoverVendors` **不产出它**（它不是厂商），它的快照是由
      // `createPageState` 按承载行（`rowIds[0]`）借出来的。这里补一份进镜像，否则
      // `saveRow(FEATURE_TAB_NS)` 会判定「这一行还没读到」并直接返回 —— 症状正是
      // 「密钥加了删不掉、改了不落盘」（2026-10-20 报障）。
      //
      // 必须查 `allEntries`：本容器里的 `entries` 是**已剔除功能页**的列表（见函数开头），
      // 用它永远找不到功能页条目。
      const carrier = allEntries.find((entry) => entry.ns === FEATURE_TAB_NS)?.rowIds[0];
      const carrierRow = carrier === undefined ? undefined : latestSnapshots.current[carrier];
      if (carrierRow !== undefined) {
        latestSnapshots.current[FEATURE_TAB_NS] = {
          ns: FEATURE_TAB_NS,
          // 写回**承载行**（不是虚拟 ns）：宿主按条目 id 寻址。
          row: carrierRow.row,
          value: { ...carrierRow.value },
          revision: carrierRow.revision,
        };
      }
      noteSidebarSnapshots(entries, snapshots);
      setState((current) => createPageState(allEntries, snapshots, current, problem));
    };

    /**
     * 设置写入的**串行队列**（每次写入完成前，下一次排队等它）。
     *
     * 为什么必须有：宿主用修订号做并发围栏（`mutate(row, ops, expectedRevision)`），而每次成功
     * 写入都会把修订号 +1。用户快速拨两个开关（或点两次「填入」）时，第二次调用若拿着**渲染时**
     * 那份快照的修订号，就会撞上自己前一次写入刚产生的新修订号 —— 表现是「刚改的又被改回去」
     * 或界面上冒出一条莫名其妙的冲突错误。排队保证：任何时刻只有一次写入在途，且它用的永远是
     * **最近一次**读到的修订号。
     */
    const writeQueue = useRef<Promise<void>>(Promise.resolve());
    /**
     * 每次读取/写入后的最新快照（同步可读）。
     *
     * `state` 是渲染时的闭包变量，异步回调里读到的永远是**那一刻**的值。写入排队后必须要拿到
     * 「轮到我的时候」的修订号与行名，所以另存一份同步镜像，由 `adopt` 与写入结果共同维护。
     */
    const latestSnapshots = useRef<Record<string, VendorSnapshot>>({});
    /** 正在保存的行（同一个 ns 不并发发两份写）。 */
    const savingRowInFlight = useRef<Set<string>>(new Set());
    /**
     * 「在途期间又被要求写一次」的行（2026-10-20 独立审查发现 1）。
     *
     * 修的是这个缺陷：旧实现在在途时**提前返回**在途的 promise 而**不排队**，注释却写着
     * 「把这一轮排到它后面」—— 于是同一行的第二次写入既没落盘、也没有任何提示。
     * 可达路径：搜索密钥的删除按钮没有 busy 守卫，一次往返内点两个删除，第二个就被静默吞掉
     * （搜索功能已于 2026-11-14 整体移除，这里只剩通用的草稿/落盘纪律）。
     *
     * 现在：在途时只做标记，由在途那轮**收尾时再排一轮**，那一轮会现读最新草稿 ——
     * 两次点击的效果都能落盘。
     */
    const saveRowPending = useRef<Set<string>>(new Set());
    /**
     * 最新草稿的**同步镜像**（按 ns）。`state` 在异步回调/排队回调里是旧闭包，见 `saveRow`。
     * 由渲染期（每次渲染都写）与 `setField` 的结果共同维护。
     */
    const latestDrafts = useRef<Record<string, Record<string, unknown>>>({});

    /**
     * 每个账号**最新的模型选择**（同步镜像，2026-11-01 修 C04）。
     *
     * 为什么需要：`setAccountModels` 是异步远程写，且落地后还要等 `statuses` 重读
     * 才反映到 `modelRules`。用户在这两个窗口里连点第二个模型时，若勾选回调读渲染
     * 快照，就会基于旧集合算出「只有第二个」，把第一个抹掉。
     *
     * 键是账号 ref —— 它在三家之间唯一（各厂商自己生成），不带 vendor 前缀也不会串。
     */
    const latestAccountModels = useRef(new Map<string, readonly string[]>());
    /** 宿主已确认的模型集合：最新一次乐观写失败时回滚到它，而不是回滚到另一个失败意图。 */
    const confirmedAccountModels = useRef(new Map<string, readonly string[]>());
    /** 每个账号的写意图代数：只有仍是最新意图失败时，才允许回滚乐观镜像。 */
    const modelIntentVersions = useRef(new Map<string, number>());

    /** 状态读数是服务端确认值；用它维护回滚基线，不被在途的乐观选择覆盖。 */
    const rememberConfirmedAccountModels = (reading: VendorUsageStatus): void => {
      for (const account of reading.accounts) {
        if (typeof account !== "object" || account === null) continue;
        const models = reading.modelRules?.find((rule) => rule.account === account.ref)?.models ?? [];
        confirmedAccountModels.current.set(account.ref, [...models]);
      }
    };

    /**
     * **按账号**串行化模型写入（2026-11-02 修 C04 最终持久化）。
     *
     * ## 为什么光有镜像不够
     *
     * 上一版加了 `latestAccountModels` 镜像，**发送内容**正确了：
     *
     * ```
     * 第一次：[m1]
     * 第二次：[m1,m2]
     * ```
     *
     * 但两次都是 `void usage.setAccountModels(...)` —— **并发 RPC**。远程可以按任意
     * 顺序完成；报告用允许的异步顺序让第二次先落盘、第一次后落盘，最终持久化变成
     * `[m1]`。镜像只保证「我看到的最新」，不保证「服务端最后留下的是哪个」。
     *
     * ## 队列语义
     *
     * - 键是账号 ref（三家之间唯一），不同账号互不排队；
     * - 同一账号的写**串行**：后一个意图等前一个完成再提交；
     * - **失败不能卡死队尾**：每个任务都挂 `.catch()`，失败只影响那一次。
     *
     * 为什么不做「只保留最新集合」的合并：那会让中间那次写入完全跳过，而服务端
     * 是按整表替换 —— 跳过中间态没问题，但实现上「串行 + 每次取最新」更简单，
     * 也不会因为合并逻辑写错而丢字段。
     */
    const modelWriteQueues = useRef(new Map<string, Promise<void>>());

    /**
     * 把**某一家**的全部草稿写入设置文档（卡片底部的保存按钮）。
     *
     * 串行队列 + 每次现取修订号（见 {@link writeQueue}）：
     * 1. 排队期间用户又改了别的字段 —— 轮到执行时重新读一次草稿，写进去的是**最新**那一份；
     * 2. 修订号在轮到执行时才取，所以连续两次保存不会撞上自己上一次写入产生的修订号。
     *
     * 失败不静默：原因进 `saveErrors`，页面在**对应卡片里**显示。
     * 成功与失败都重读设置文档：成功是为了拿到新修订号，失败更是必须 —— 用户再点一次保存时，
     * 若基线还停在旧修订号，那次重试会撞上同一个冲突，看起来像「怎么存都存不上」。
     * @param ns - 设置命名空间（页面身份，也是错误归属的键）。
     * @returns 这次写入的完成信号（调用方通常不 await）。
     */
    const saveRow = (ns: string): Promise<void> => {
      // 已经有一轮写在途：**记下待写**，等那轮收尾时再排一轮（不是提前返回）。
      // 提前返回会让「一次往返内的第二次修改」静默丢失 —— 见 `saveRowPending` 的注释。
      if (savingRowInFlight.current.has(ns)) {
        saveRowPending.current.add(ns);
        return writeQueue.current;
      }
      const snapshot = latestSnapshots.current[ns];
      if (snapshot === undefined) {
        // 这一行还没读到：没有修订号可做并发围栏。不发注定失败的请求，但要让用户知道它没存上
        // （静默失败会让人以为改成功了）。
        setState((current) => noteSaveResult(current, ns, "this namespace has not been read yet"));
        return Promise.resolve();
      }
      savingRowInFlight.current.add(ns);
      setSavingNs(ns);
      /**
       * **标记「有保存在途」**（2026-11-01 修 C02 第二处）。
       *
       * 重读（`createPageState`）会按新基线清「已等于基线」的草稿；在途期间读回的
       * 基线可能是旧值，等于草稿**不代表**草稿已提交。这个标记让重读保留草稿，
       * 直到这次保存真的完成。
       */
      setState((current) => setPendingSave(current, ns, true));
      writeQueue.current = writeQueue.current
        .then(async () => {
          // 轮到我了：**现读**草稿与修订号（排队期间可能都变了）。
          const fields = draftFieldsOf(ns);
          if (fields.length === 0) return; // 已经存上或改回原值：没有可写的
          const latest = latestSnapshots.current[ns] ?? snapshot;
          const error = await saveSettings(ctx, latest.row ?? ns, fields, latest.revision);
          // 失败时记下**是哪几个字段**没存上：页面靠它把错误印在对应的卡里（只印一处）。
          setState((current) => noteSaveResult(current, ns, error, fields.map((field) => field.key)));
          /**
           * **先清在途标记，再重读** —— 否则那次重读仍会看到「在途」而保留已经提交的草稿。
           * 失败也清：这一次保存结束了，重读拿到的是服务端真实值，该按它清草稿。
           */
          setState((current) => setPendingSave(current, ns, false));
          // 重读：失败也要（见方法注释）。重读结果经 `adopt` 同步进 `latestSnapshots`。
          adopt(await discoverVendors(ctx, entries));
        })
        .catch((error: unknown) => {
          // 装配层故障（宿主抛错）：同样不能静默 —— 用户点了保存，界面上必须有个交代。
          setState((current) =>
            noteSaveResult(current, ns, errorMessageOf(error)),
          );
        })
        .then(() => {
          savingRowInFlight.current.delete(ns);
          // 只有当没有别的行在途时才熄灯：否则会把后一行的「保存中…」提前抹掉。
          if (savingRowInFlight.current.size === 0) setSavingNs(undefined);
          // 在途期间又被要求写过：现在补一轮。那一轮会**现读最新草稿**，所以两次点击的
          // 效果都在（这正是「一次往返内连点两个删除」能正确落盘的原因）。
          if (saveRowPending.current.delete(ns)) void saveRow(ns);
        });
      return writeQueue.current;
    };

    /**
     * 某一家当前的草稿字段（**同步**，从最新的页面状态取）。
     *
     * 不能读渲染闭包里的 `state`：`saveRow` 是排队的，轮到它时闭包已经过期了。
     * @param ns - 设置命名空间。
     * @returns 待写的字段；没有草稿时为空数组。
     */
    const draftFieldsOf = (ns: string): { key: string; value: unknown }[] =>
      Object.entries(latestDrafts.current[ns] ?? {}).map(([key, value]) => ({ key, value }));


    // 草稿镜像每次渲染同步一次（纯赋值，不引入 Hook，所以不影响 Hook 顺序）。
    // 排队中的 `saveRow` 读的就是这一份 —— 它比任何渲染闭包都新。
    latestDrafts.current = state.drafts as Record<string, Record<string, unknown>>;

    useEffect(() => {
      let alive = true;
      const guarded = (discovery: VendorDiscovery): void => {
        if (alive) adopt(discovery);
      };
      void discoverVendors(ctx, entries)
        .then(guarded)
        .catch((error: unknown) => {
          console.warn("[dsh-llm-account] could not read the vendor snapshots:", error);
        });
      // 订阅类调用也要各自兜住：effect 里抛出的是**未处理异常**（try/catch 在渲染期之外
      // 接不到），一处失败会让整页看起来「没有数据」，而混在 React 的清理链里极难定位。
      let off: () => void = () => undefined;
      try {
        off = subscribeCredentials(ctx, () => setState((current) => noteCredentialChange(current)));
      } catch (error) {
        console.warn("[dsh-llm-account] could not subscribe to credential updates:", error);
      }
      // 远程面在挂载完成后才可用；挂载前卡片按「数据不可用」显示。
      // 只订阅、不 dispose：它的生命周期属于插件，不属于这个页面。
      let offUsage: () => void = () => undefined;
      try {
        offUsage = onUsageReady(ctx, (namespace, problem) => {
          if (!alive) return;
          setUsage(namespace);
          setUsageProblem(problem);
        });
      } catch (error) {
        console.warn("[dsh-llm-account] could not watch the usage remote:", error);
      }
      return () => {
        alive = false;
        off();
        offUsage();
      };
    }, []);

    // 读状态与设置快照：远程面挂上时、凭据变更时、账户操作成功后各读一次。
    // **不做常驻轮询**：规格 §8.1 第 6 条要的是「关闭即静默」，只有登录等待期才需要定时问（见下）。
    useEffect(() => {
      let alive = true;
      const previous = statusRefreshScope.current;
      const globalChanged =
        previous === undefined ||
        previous.usage !== usage ||
        previous.credentialRevision !== state.credentialRevision;
      const targets = globalChanged
        ? entries
        : entries.filter(
            (entry) =>
              (previous?.accountRevisions[entry.providerId] ?? 0) !==
              (accountRevisions[entry.providerId] ?? 0),
          );
      statusRefreshScope.current = {
        usage,
        credentialRevision: state.credentialRevision,
        accountRevisions,
      };
      if (targets.length === 0) return;
      // 账户操作会改设置文档，所以仍重读快照；用户的未保存草稿由
      // `createPageState(…, previous)` 保留。真正昂贵的逐账号额度只读 targets。
      //
      // **必须带 catch**（2026-10-20 独立审查附录）：`discoverVendors` 内部已经全防御，
      // 但它仍可能因为装配层故障 reject；不接住就是一条未处理拒绝（控制台刺眼、且在
      // 某些宿主里会中断后续渲染队列）。设置页此刻不需要额外提示 —— 空态由
      // `state.problems` 表达，这里只负责不让 promise 逃走。
      void discoverVendors(ctx, entries)
        .then((discovery) => {
          if (alive) adopt(discovery);
        })
        .catch((error: unknown) => {
          console.warn(
            "[dsh-llm-account] could not read the vendor snapshots:",
            errorMessageOf(error),
          );
        });
      if (usage !== undefined) {
        // 「打开设置就重新获取一次」的对策（问题：授权后每次打开都要重取吗？）：
        // 挂载后的第一次读取先看模块级缓存 —— TTL 内直接采纳上一次的读数（含设置页面板版本
        // 与侧边栏写回的那份），一次网络调用都不发。修订号变化时**绕过**缓存：那意味着
        // 账号/凭据真的变了（缓存会随这次现读被覆盖）。
        const useCache = !initialStatusRead.current;
        initialStatusRead.current = true;
        for (const entry of targets) {
          const cached = useCache ? statusReadings.get(entry.providerId) : undefined;
          if (cached !== undefined) {
            rememberConfirmedAccountModels(cached);
            setStatuses((current) => ({ ...current, [entry.providerId]: cached }));
            setStatusProblems((current) => ({ ...current, [entry.providerId]: undefined }));
            setStatusLoading((current) => ({ ...current, [entry.providerId]: false }));
            continue;
          }
          // 用带原因的读口：状态读不出来时把宿主原文存起来，卡片据此自证，
          // 而不是只显示一句对任何病因都成立的「账号数据暂不可用」。
          void readStatusDetail(usage, entry.providerId).then(({ status, problem }) => {
            if (!alive) return;
            if (status !== undefined) {
              const reading = noteStatusReading(entry.providerId, status);
              rememberConfirmedAccountModels(reading);
              setStatuses((current) => ({ ...current, [entry.providerId]: reading }));
            }
            setStatusProblems((current) => ({ ...current, [entry.providerId]: problem }));
            setStatusLoading((current) => ({ ...current, [entry.providerId]: false }));
          });
        }
      }
      return () => {
        alive = false;
      };
    }, [usage, state.credentialRevision, accountRevisions]);

    // 远程面本身挂载失败：结束加载态，让面板显示「暂不可用 + 原因」，而不是一直转圈。
    useEffect(() => {
      if (usageProblem === undefined) return;
      setStatusLoading(Object.fromEntries(entries.map((entry) => [entry.providerId, false])));
    }, [usageProblem]);

    // 页面卸载时关掉还没导航的占位窗口：授权网址还没回来用户就走了，别留一个空白页。
    useEffect(
      () => () => {
        closeLoginWindow(loginPopup.current);
        loginPopup.current = undefined;
      },
      [],
    );

    // 登录轮询：只在等待授权时跑（规格 §8.1 第 6 条的「关闭即静默」精神 —— 没有等待就不问）。
    const waitingVendors = entries.map((entry) => entry.providerId).filter((vendor) => shouldPollLogin(logins[vendor]));
    useEffect(() => {
      if (usage === undefined || waitingVendors.length === 0) return;
      let active = true;
      let lastPollAt = 0;
      const inFlight = new Set<string>();
      const sameLogin = (left: LoginView | undefined, right: LoginView): boolean =>
        left !== undefined &&
        left.state === right.state &&
        left.authUrl === right.authUrl &&
        left.userCode === right.userCode &&
        left.expiresAt === right.expiresAt &&
        left.reason === right.reason &&
        left.detail === right.detail;
      const pollOnce = (fromResume = false): void => {
        if (!active) return;
        const now = Date.now();
        if (fromResume && now - lastPollAt < 1_000) return;
        let dispatched = false;
        for (const vendor of waitingVendors) {
          if (inFlight.has(vendor) || loginClosed.current[vendor] === true) continue;
          const seq = loginAttemptSeq.current[vendor] ?? 0;
          dispatched = true;
          inFlight.add(vendor);
          void remoteValueDetailed<LoginView>(callRemote(() => usage.loginStatus(vendor)))
            .then((detail) => {
              // effect 已拆除、局面已收尾或已开启新一轮登录：迟到的响应一律丢掉。
              if (!active || loginClosed.current[vendor] === true || (loginAttemptSeq.current[vendor] ?? 0) !== seq) return;
              if (!detail.ok || detail.value === undefined) {
                // 单次失败不该把等待面板打掉（那会让授权链接莫名消失）；连续失败才判成读不到，
                // 并把原因落到提示里 —— 否则面板会挂到过期，用户以为「链接永远在」。
                const misses = (loginPollMisses.current[vendor] ?? 0) + 1;
                loginPollMisses.current[vendor] = misses;
                if (misses >= LOGIN_POLL_MAX_MISSES) {
                  setLogins((current) => ({ ...current, [vendor]: { state: "failed", reason: "network" } }));
                  setLoginErrors((current) => ({
                    ...current,
                    [vendor]: detail.ok ? t("account.loginFailed") : detail.problem,
                  }));
                }
                return;
              }
              loginPollMisses.current[vendor] = 0;
              const status = detail.value;
              if (status.state === "waiting") {
                // 期限：宿主报了 `expiresAt` 就用它；没报（旧宿主/其它厂商）就按首次观察 + 默认 TTL。
                // **不登录时状态会一直停在 `waiting`**，所以到期必须由界面自己收尾 ——
                // 否则授权链接会一直挂着，只能手点取消（实际情况）。
                const deadline = status.expiresAt ?? loginDeadlines.current[vendor] ?? Date.now() + LOGIN_WAITING_TTL_MS;
                loginDeadlines.current[vendor] = deadline;
                if (Date.now() >= deadline) {
                  loginClosed.current[vendor] = true;
                  setLogins((current) => ({ ...current, [vendor]: { state: "failed", reason: "timeout" } }));
                  setLoginErrors((current) => ({ ...current, [vendor]: undefined }));
                  setLoginDismissed((current) => (current[vendor] === undefined ? current : { ...current, [vendor]: false }));
                  loginDeadlines.current[vendor] = undefined;
                  return;
                }
                // 用户把弹出的授权窗口关了 = 他不打算继续：收起面板（**不**取消宿主流程 ——
                // 关闭那一刻他可能刚批准，取消会把成功误杀；流程自己会超时，轮询到终态即止）。
                if (loginPopup.current?.closed === true) {
                  setLoginDismissed((current) => (current[vendor] === true ? current : { ...current, [vendor]: true }));
                }
                setLogins((current) => (sameLogin(current[vendor], status) ? current : { ...current, [vendor]: status }));
                return;
              }
              // 终态：清理期限与「已收起」，让失败原因/成功都能正常显示。
              loginClosed.current[vendor] = true;
              loginDeadlines.current[vendor] = undefined;
              setLoginDismissed((current) => (current[vendor] === undefined ? current : { ...current, [vendor]: false }));
              setLogins((current) => ({ ...current, [vendor]: status }));
              // 登录成功后账号表多了一条/换了密钥：重读一次，别让面板停在旧列表上。
              if (status.state === "success") bumpAccountRevision(vendor);
            })
            .finally(() => {
              inFlight.delete(vendor);
            });
        }
        if (dispatched) lastPollAt = now;
      };
      const timer = setInterval(() => pollOnce(false), LOGIN_POLL_MS);
      const dom = domDocument();
      const win = (globalThis as { window?: { addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void } }).window;
      const onResume = (): void => {
        if (dom?.visibilityState === "hidden") return;
        pollOnce(true);
      };
      if (typeof dom?.addEventListener === "function") dom.addEventListener("visibilitychange", onResume);
      if (typeof win?.addEventListener === "function") win.addEventListener("focus", onResume);
      return () => {
        active = false;
        clearInterval(timer);
        if (typeof dom?.removeEventListener === "function") dom.removeEventListener("visibilitychange", onResume);
        if (typeof win?.removeEventListener === "function") win.removeEventListener("focus", onResume);
      };
    }, [usage, waitingVendors.join(",")]);

    // 侧边栏卡片与中栏面板的注册在 apply 期一次完成（`registerSharedSurfaces`，常驻），
    // 门控在卡片组件里按**已存储**的开关做（`createSidebarCardView`）—— 这里不再碰插槽。

    // 功能页不是厂商：它没有额度、没有模型目录、没有账号，必须从「按厂商做什么」的
    // 所有名单里排除，否则会多打一次注定失败的状态/目录请求。
    const availableEntries = entries.filter(
      (entry) => entry.ns !== FEATURE_TAB_NS && state.tabs.some((tab) => tab.ns === entry.ns),
    );
    const modelVendorKey = availableEntries.map((entry) => entry.providerId).join(",");
    /** 目录刷新 scope：首次/全局变化读全部，账号修订变化只读目标厂商。 */
    const catalogRefreshScope = useRef<{
      usage: unknown;
      credentialRevision: number;
      vendorKey: string;
      accountRevisions: Readonly<Record<string, number>>;
    } | undefined>(undefined);

    // 搜索 key 的「已配置」徽标随搜索功能一起移除（2026-11-14）：宿主自带的网页搜索
    // 已更新，本插件不再承载搜索 provider、也不再管理搜索密钥。

    // 读**所有**可用厂商的未过滤模型目录：全局模型卡要把两家放在一起；只读当前标签页会让
    // 另一家的模型在切换标签页前一直缺一块。手动刷新走 {@link refreshVendorCatalog}；账号
    // revision 变化时只重跑发生变化的厂商，不碰其它家。
    useEffect(() => {
      if (usage === undefined) return;
      const available = entries.filter((entry) => state.tabs.some((tab) => tab.ns === entry.ns));
      if (available.length === 0) return;
      const previous = catalogRefreshScope.current;
      const globalChanged =
        previous === undefined ||
        previous.usage !== usage ||
        previous.credentialRevision !== state.credentialRevision ||
        previous.vendorKey !== modelVendorKey;
      const targets = globalChanged
        ? available
        : available.filter(
            (entry) =>
              (previous?.accountRevisions[entry.providerId] ?? 0) !==
              (accountRevisions[entry.providerId] ?? 0),
          );
      catalogRefreshScope.current = {
        usage,
        credentialRevision: state.credentialRevision,
        vendorKey: modelVendorKey,
        accountRevisions,
      };
      if (targets.length === 0) return;
      // 首次挂载仍吃 TTL 缓存；后续账号/密钥变化只作废目标厂商的旧目录。
      if (previous !== undefined) {
        for (const entry of targets) catalogReadings.delete(entry.providerId);
      }
      let alive = true;
      // 目录是厂商级资源：TTL 内跨挂载复用（换一个设置对象标签页也不该把两家的目录重问一遍）。
      // 手动入口（账号行的刷新、失败重试）走 {@link refreshVendorCatalog}：它绕过缓存并覆盖它。
      const toRead: VendorEntry[] = [];
      for (const entry of targets) {
        const cached = catalogReadings.get(entry.providerId);
        if (cached === undefined) {
          toRead.push(entry);
          continue;
        }
        setModelCatalogs((current) => ({ ...current, [entry.providerId]: cached }));
        setModelCatalogLoading((current) => ({ ...current, [entry.providerId]: false }));
      }
      if (toRead.length > 0) {
        setModelCatalogLoading((current) => {
          const next = { ...current };
          for (const entry of toRead) next[entry.providerId] = true;
          return next;
        });
        for (const entry of toRead) {
          void readModels(usage, entry.providerId).then((result) => {
            if (!alive) return;
            if (result.failures.length === 0) catalogReadings.put(entry.providerId, result);
            setModelCatalogs((current) => ({ ...current, [entry.providerId]: result }));
            setModelCatalogLoading((current) => ({ ...current, [entry.providerId]: false }));
          });
        }
      }
      // 依赖里的按厂商修订号：**账号变了目录也会变** —— 目录要鉴权（Open Design 的
      // `/v1/models` 不带密钥回 401），加完账号/换完密钥不重读的话，界面会一直停在挂载时
      // 那次「读不到」的空目录上（实际情况：加了 API 却没模型）。失败读数不进缓存，
      // 所以目标厂商必定会真读一次，另外两家不碰。
      return () => {
        alive = false;
      };
    }, [usage, modelVendorKey, state.credentialRevision, accountRevisions]);

    // 合并账户面板：两家放在同一张卡片里，动作按厂商路由（设计 §7.2）。
    // 按账户刷新模型目录（需求：「重新获取模型不是刷新所有的，应该是刷新
    // 单个账户的」）：账号行上每个账号都有自己的刷新按钮，点的就是**这一家**的目录重读 ——
    // 目录是厂商级资源（`models()` 按厂商寻址），一次读取惠及该厂商的所有账号，但不碰别家，
    // 也不重跑挂载时那个「读全部」的 effect。远程面还没挂上时静默返回：那时任何点击都发不出去。
    const refreshVendorCatalog = (vendor: string): void => {
      const current = usageNamespace(ctx);
      if (current === undefined) return;
      setModelCatalogLoading((loading) => ({ ...loading, [vendor]: true }));
      void readModels(current, vendor).then((result) => {
        if (result.failures.length === 0) catalogReadings.put(vendor, result);
        setModelCatalogs((catalogs) => ({ ...catalogs, [vendor]: result }));
        setModelCatalogLoading((loading) => ({ ...loading, [vendor]: false }));
      });
    };
    const catalogFailureOf = (vendor: string): string | undefined => {
      const catalog = modelCatalogs[vendor];
      if (catalog === undefined || catalog.failures.length === 0) return undefined;
      // 保持**原文**：翻译在下游渲染处做（`failureListText`），这样 `data-*` 里留得下诊断原样。
      return catalog.failures.join("；");
    };

    /**
     * 发起一次网页登录。
     *
     * 三件以前没做的事，缺任何一件用户看到的就是「点了没反应」：
     * 1. **同步开一个占位窗口**（弹窗拦截器只认用户手势；授权网址是异步回来的）；
     * 2. 立刻进「正在启动」态（按钮禁用 + 文案），点击到出结果之间不再是空白；
     * 3. **失败必须落地**：流程给了 `failed/reason` 就记进 `logins`，调用本身没发出去 /
     *    抛错就记进 `loginErrors`（原文进 `data-*`，界面说人话）。
     * @param vendor - 厂商 id。
     */
    const beginLogin = (vendor: string): void => {
      // 连点两次不该堆出两个窗口：先关掉上一次的占位窗口。
      closeLoginWindow(loginPopup.current);
      // 新的一次尝试：递增代际、清零失败计数并解除"已收尾"。
      const seq = (loginAttemptSeq.current[vendor] ?? 0) + 1;
      loginAttemptSeq.current[vendor] = seq;
      loginPollMisses.current[vendor] = 0;
      loginClosed.current[vendor] = false;
      const popup = openLoginWindow();
      loginPopup.current = popup;
      setLoginErrors((current) => ({ ...current, [vendor]: undefined }));
      setLoginStarting((current) => ({ ...current, [vendor]: true }));
      const remote = callRemote(() => usage?.loginBegin(vendor));
      if (remote === undefined) {
        // 远程面还没挂上：以前这里静默返回（点一下什么都不发生）。
        closeLoginWindow(popup);
        loginPopup.current = undefined;
        setLoginStarting((current) => ({ ...current, [vendor]: false }));
        setLoginErrors((current) => ({ ...current, [vendor]: t("account.serviceNotReady") }));
        return;
      }
      void remoteValueDetailed<LoginView>(remote).then((detail) => {
        if ((loginAttemptSeq.current[vendor] ?? 0) !== seq) {
          closeLoginWindow(popup);
          return;
        }
        setLoginStarting((current) => ({ ...current, [vendor]: false }));
        if (!detail.ok || detail.value === undefined) {
          // 调用失败（宿主侧装配故障 / 形状不认识）：关掉占位窗口，把原因记下来。
          loginClosed.current[vendor] = true;
          closeLoginWindow(loginPopup.current);
          loginPopup.current = undefined;
          setLoginErrors((current) => ({
            ...current,
            [vendor]: detail.ok ? t("account.loginFailed") : detail.problem,
          }));
          return;
        }
        const status = detail.value;
        const opened = status.state === "waiting" && status.authUrl !== undefined
          ? pointLoginWindowAt(popup, status.authUrl)
          : false;
        // 不需要浏览器的状态（failed/success/idle）或导航失败：别留一个空白页。
        if (!opened) {
          closeLoginWindow(popup);
          loginPopup.current = undefined;
        }
        if (status.state === "waiting") {
          // 记下这次等待的期限：宿主报了 `expiresAt` 就用它，否则按现在 + 默认 TTL 兜底。
          // 不登录时状态会一直停在 `waiting`，没有期限界面就只能等用户手点取消（实际情况）。
          loginDeadlines.current[vendor] = status.expiresAt ?? Date.now() + LOGIN_WAITING_TTL_MS;
          setLoginDismissed((current) => (current[vendor] === undefined ? current : { ...current, [vendor]: false }));
        }
        setLogins((current) => ({ ...current, [vendor]: status }));
        if (status.state === "success") bumpAccountRevision(vendor);
      });
    };

    /**
     * 取消某一家等待中的登录：宿主侧停掉流程（释放本地端口/子进程），界面立即回到未开始。
     * @param vendor - 厂商 id。
     */
    const cancelLogin = (vendor: string): void => {
      closeLoginWindow(loginPopup.current);
      loginPopup.current = undefined;
      loginAttemptSeq.current[vendor] = (loginAttemptSeq.current[vendor] ?? 0) + 1;
      loginClosed.current[vendor] = true;
      loginPollMisses.current[vendor] = 0;
      loginDeadlines.current[vendor] = undefined;
      setLogins((current) => ({ ...current, [vendor]: LOGIN_UNKNOWN }));
      setLoginErrors((current) => ({ ...current, [vendor]: undefined }));
      setLoginDismissed((current) => (current[vendor] === undefined ? current : { ...current, [vendor]: false }));
      void remoteValue(callRemote(() => usage?.loginCancel(vendor)));
    };

    // —— 用量统计的 state 与读取 ——
    //
    // 必须**在 `accountsPanel` 之前**声明：账号行要内嵌各自的用量（需求「单个账号的
    // 统计放在该账号下面」），而构造面板时就要用到 `usageReport`。所有 Hook 仍然集中在
    // 渲染体顶部，顺序在每次渲染之间不变。
    const [usageReport, setUsageReport] = useState<UsageReportView | undefined>(undefined);
    const [usageStatsProblem, setUsageStatsProblem] = useState<string | undefined>(undefined);
    /**
     * 插件自身的更新状态（`undefined` = 还没查过）。
     *
     * **打开设置页就自动查一次**（需求：「每次打开设置页就自动检查更新并提示吧，
     * 别手动点了」）。早先刻意不自动查（怕每次开关设置页都打一次网络），但用户显然更在意
     * 「一进来就知道有没有新版」；折中办法是**模块级缓存**：同一页面会话内查过一次就不再问，
     * 反复开关设置页不会重复打网络，而刷新页面后会重新查。
     */
    const [updateState, setUpdateState] = useState<UpdateState | undefined>(() => cachedUpdateState());
    const [updateBusy, setUpdateBusy] = useState(false);
    /**
     * 是否显示「刷新页面」提示。
     *
     * 两个来源：① 共享界面没注册成功（`sharedSurfacesReady()` 为 false）；
     * ② 刚刚通过更新按钮装好了新版本 —— 那时页面里跑的还是旧代码。
     */
    const [reloadHint, setReloadHint] = useState(false);
    /**
     * 定时重读计数：设置页会开着好一会儿，30 秒一次让数字跟上。
     *
     * 为什么不是「请求完成就刷新」：客户端没有可订阅的回合结束事件（宿主的
     * `session/event` 只在 host 插件上下文里可用）。页面不可见时不读（与侧边栏同纪律）。
     *
     * 2026-10-21 性能审计：以前是「定时器照常跑，回调里判 hidden 再 return」——
     * 空转的定时器仍会按点唤醒主线程、触发一次 `domDocument()` 判断，纯属白烧。
     * 现在改成**隐藏就真的停表**、重新可见时恢复，并在恢复那一刻补一次读数
     * （否则切回来最长要等 30 秒数字才动）。
     */
    const [usageTick, setUsageTick] = useState(0);
    useEffect(() => {
      const dom = domDocument();
      let timer: ReturnType<typeof setInterval> | undefined;
      const tick = (): void => setUsageTick((current) => current + 1);
      const start = (): void => {
        if (timer !== undefined) return;
        timer = setInterval(tick, 30_000);
      };
      const stop = (): void => {
        if (timer === undefined) return;
        clearInterval(timer);
        timer = undefined;
      };
      const onVisibility = (): void => {
        if (dom?.visibilityState === "hidden") {
          stop();
          return;
        }
        if (timer === undefined) {
          // 切回来的那一刻先补一次：用户刚回到页面，数字应当立刻是新的。
          tick();
        }
        start();
      };
      start();
      if (typeof dom?.addEventListener === "function") dom.addEventListener("visibilitychange", onVisibility);
      return () => {
        stop();
        const current = domDocument();
        if (typeof current?.removeEventListener === "function") current.removeEventListener("visibilitychange", onVisibility);
      };
    }, []);
    useEffect(() => {
      let alive = true;
      const load = (): void => {
        if (!alive) return;
        // **整段包在 try/catch 里**：这是 effect 体，抛出去就是「子树被 React 丢掉」——
        // 用户看到的正是「每次用量刷新，设置页消失」。`usageNamespace` 会顺带懒挂载
        // 远程面（`ensureUsageRemote` → `$mount`），宿主上下文过期时它可能抛。
        try {
          const api = usageNamespace(ctx);
          if (api === undefined) {
            // 远程面**还没挂上**（`usageNamespace` 走懒挂载：挂载完成才有命名空间）。
            // 等下面的 `onUsageReady` 在挂载完成时再调一次 —— 否则区块会永久不出现
            // （首次渲染几乎总是早于挂载完成）。
            return;
          }
          if (api.usageReport === undefined) {
            // 命名空间在、但没有这个方法：宿主版本太旧或本次发布没带它。这时**确定**没有。
            setUsageReport(undefined);
            return;
          }
          // **必须走 `remoteValueDetailed`**：宿主的远程读口一律以 `{ ok, value }` 信封返回
          // （实测见 `unwrapRemote` 的注释）。把信封直接当报表存下来的后果是
          // `report.accounts` 为 `undefined`，账号行渲染时 `.find` 抛 TypeError ——
          // 2026-10-19 的真实报障。这里也顺便拿到了「调用失败」的可读原因。
          void remoteValueDetailed<UsageReportView>(callRemote(() => api.usageReport?.(USAGE_REPORT_WINDOW))).then(
            (detail) => {
              if (!alive) return;
              if (!detail.ok) {
                setUsageStatsProblem(detail.problem);
                return;
              }
              // 载荷可能缺席（宿主 resolve 成空值）：当作「没有数据」，不是「读取失败」。
              setUsageReport(reportOf(detail.value));
              setUsageStatsProblem(undefined);
            },
          );
        } catch (error) {
          if (!alive) return;
          setUsageStatsProblem(errorMessageOf(error));
        }
      };
      try {
        load();
        // 远程面挂载完成时补读一次（与侧边栏卡片、仪表盘同一条纪律）。
        // `onUsageReady` 也会顺带调用 `ensureUsageRemote`，同样可能抛。
        const offReady = onUsageReady(ctx, (namespace) => {
          if (namespace !== undefined) load();
        });
        return () => {
          alive = false;
          offReady();
        };
      } catch (error) {
        alive = false;
        setUsageStatsProblem(errorMessageOf(error));
        return () => {
          alive = false;
        };
      }
    }, [usageTick]);
    /**
     * 已经报过「用量读不到」的厂商（每次渲染重建）。
     *
     * 读数失败要在**用量本该出现的位置**说话，但同一句原因在三个账号下面重复三遍只是噪音：
     * 同一家只报一次。
     */
    const usageProblemShown = new Set<string>();
    /**
     * 某个**账号**在这个窗口里的失败明细。
     *
     * 必须是按账号查，不是按厂商：用量块渲染在每个账号下面，而报表的全局汇总若直接拿来用，
     * 会让同厂商的所有账号显示同一份明细 —— 重复，而且失败属于 A 却显示在 B 下面
     * （2026-10-20 审计发现的真 bug）。
     * @param ref - 账号 ref。
     * @returns 该账号的明细行；没有失败或报表还没读到时为 `undefined`。
     */
    const failuresOf = (vendor: string, ref: string): readonly { kind: string; count: number; lastAt: number; lastAccount: string }[] | undefined => {
      const entries = usageReport?.failuresByAccount;
      if (!Array.isArray(entries)) return undefined;
      // 按 **(vendor, account)** 查：ref 是用户可写的凭据名，两家可能重名，
      // 只按 ref 查会让 A 家的失败显示在 B 家的账号下面（2026-10-20 审计）。
      const entry = entries.find((item) => item?.vendor === vendor && item?.account === ref);
      const rows = entry?.rows;
      return Array.isArray(rows) && rows.length > 0 ? rows : undefined;
    };
    /**
     * 某个账号的用量块（渲染在它自己的额度条下方）。
     * @param vendor - 厂商。
     * @param ref - 账号 ref。
     * @returns 用量块；没有该账号的读数时为 `undefined`（不占位）。
     */
    const accountUsageOf = (vendor: string, ref: string): ReactNode => {
      if (usageStatsProblem !== undefined) {
        if (usageProblemShown.has(vendor)) return undefined;
        usageProblemShown.add(vendor);
        return createElement(
          "small",
          { "data-usage-failure": "true", className: CSS_CLASS.failure },
          `${t("usage.readFailed")}：${usageStatsProblem}`,
        );
      }
      // 防御性读：`reportOf` 已经保证 `accounts` 是数组，但这是一条**每 30 秒都会重跑**的
      // 渲染路径，任何一处 `.find of undefined` 都会让整页消失（2026-10-19 报了两次）。
      // 宁可少显示一个用量块，也不要让账号行崩。
      const accounts = usageReport?.accounts;
      if (!Array.isArray(accounts)) return undefined;
      const row = accounts.find((entry) => entry?.vendor === vendor && entry?.account === ref);
      if (row === undefined) {
        // 报表已经读到了、但这个账号还没有任何记录：**说一句**，不要静默什么都不画。
        // 2026-10-19 报障「commandcode 还没有用量显示」的真相就在这里 —— 台账里确实没有它
        // 的记录（那个账号自本轮上线以来没发过请求），而空白让人以为是坏了。
        // `usageReport === undefined`（还没读到 / 宿主不支持）时不画：那不是「没有用量」。
        if (usageReport === undefined) return undefined;
        return createElement(
          "small",
          { "data-usage-empty": ref, className: CSS_CLASS.note },
          t("usage.emptyAccount"),
        );
      }
      // 这一小块自己再套一层边界：用量是**每 30 秒重渲染一次**的东西，它出问题不该
      // 连累账号行、额度条与整页设置（2026-10-19 报障「每次用量刷新设置页就没了」）。
      //
      // 注意第三个参数是**元素**（`createElement(AccountUsageBlock, …)`），不是
      // `AccountUsageBlock(…)` 的返回值：只有把渲染推迟给 React，抛错才发生在边界的子树里；
      // 直接在这里调用等于在账号行的渲染期抛，最近的边界是整页那层。
      return createElement(
        RenderBoundary,
        // 文案取现有的「重试」；边界里不碰 `t()` 之外的取词，所以标题也用同一条。
        { variant: "inline", title: t("usage.title"), retryLabel: t("models.retry") },
        createElement(AccountUsageBlock, {
          t,
          entry: row,
          label: accountLabelOf(statuses[vendor]?.accounts ?? [], ref),
          // 失败明细挂在用量块脚下：它与「成功率」说的是同一件事，分开两处会让人对不上。
          // 按 **(vendor, account)** 取（不是按厂商、也不是只按 ref）：见 failuresOf 的说明。
          ...(failuresOf(vendor, ref) === undefined ? {} : { failures: failuresOf(vendor, ref) }),
        }),
      );
    };

    /**
     * 每个模型在**该账号当前套餐**下的可用额度。
     *
     * 数据表是内置的官方表格（`core/model-quota-table`），没有 API 可查。查不到的
     * 三种情况一律返回 `undefined`（界面留空）：这家厂商没有表、套餐认不出、
     * 模型不在表里 —— 与「额度缺失不倒成 0」同一条纪律。
     *
     * 套餐名从该账号已读到的额度摘要里取（`account.quota.plan`），所以它与额度条
     * 显示的是同一个套餐，不会出现「上面写 GOAT、下面按 Go 算额度」。
     * @param vendor - 厂商行 id。
     * @param account - 该账号。
     * @param modelId - 模型 id。
     * @returns 已格式化的额度文字；查不到时 `undefined`。
     */
    const modelQuotaOf = (vendor: string, account: AccountUsageStatus, modelId: string): string | undefined => {
      // 显式映射（不靠子串顺序）：见 `quotaTableOf` 的注释 —— 认错表会静默显示另一家的额度。
      const table = quotaTableOf(vendor);
      if (table === undefined) return undefined;
      const plan = account.quota?.plan;
      const planName = plan?.name ?? plan?.id;
      // OpenCode 的额度接口**不上报套餐名**（只有 rolling/weekly/monthly 三个窗口），
      // 所以那种情况按官网的默认档 Go 查表 —— 它只有 Go / Go Plus 两档。
      const isOpencode = vendor.trim().toLowerCase() === "dsh-opencode-go" || vendor.trim().toLowerCase() === "opencode";
      const effectivePlan = planName ?? (isOpencode ? "Go" : undefined);
      const amount = modelQuotaOf_(table, effectivePlan, modelId);
      if (amount === undefined) return undefined;
      if (amount.kind === "free") return t("models.quotaFree");
      const usd = `$${amount.amount.toFixed(amount.amount % 1 === 0 ? 0 : 2)}`;
      return amount.kind === "approx" ? t("models.quotaApprox").replace("{amount}", usd) : usd;
    };

    /**
     * 这个模型在**该账号当前套餐**下能不能用（需求：不要把本套餐用不了的
     * 模型也列出来）。
     *
     * 只有拿到官方「该档位包含哪些模型」的清单时才返回 `false`；没有清单（如 Open
     * Design、OpenCode 目前都没有按档位的完整模型表）返回 `undefined` —— 那表示
     * 「不知道」，界面会照常显示。没有依据就藏模型，用户会以为插件坏了。
     * @param vendor - 厂商行 id。
     * @param account - 该账号。
     * @param modelId - 模型 id。
     * @returns 是否可用；未知时 `undefined`。
     */
    const modelAvailable = (vendor: string, account: AccountUsageStatus, modelId: string): boolean | undefined => {
      // 同一套显式映射：只有 Command Code 有「该档位包含哪些模型」的官方清单。
      const planModels = planModelsOf(vendor);
      if (planModels === undefined) return undefined;
      const plan = account.quota?.plan;
      return modelAvailableIn(planModels, plan?.name ?? plan?.id, modelId);
    };

    const accountsPanel = createElement(AccountsPanel, {
      usageOf: accountUsageOf,
      modelQuotaOf,
      modelAvailable,
      t,
      vendors: availableEntries.map((entry) => ({
        entry,
        status: statuses[entry.providerId],
        problem: usageProblem ?? statusProblems[entry.providerId],
        ...(state.actionVendor === entry.providerId && state.action !== undefined ? { action: state.action } : {}),
        ...(state.expandedVendor === entry.providerId && state.expandedRef !== undefined
          ? { expandedRef: state.expandedRef }
          : {}),
        // 已收起的等待面板（用户关掉了授权窗口）：不渲染，但轮询继续到终态。
        ...(logins[entry.providerId] === undefined || loginDismissed[entry.providerId] === true
          ? {}
          : { login: logins[entry.providerId] }),
        ...(modelCatalogs[entry.providerId] === undefined
          ? {}
          : { catalog: modelCatalogs[entry.providerId]!.models }),
        ...(catalogFailureOf(entry.providerId) === undefined
          ? {}
          : { catalogFailure: catalogFailureOf(entry.providerId) }),
        ...(modelCatalogLoading[entry.providerId] === true ? { catalogLoading: true } : {}),
        ...(statuses[entry.providerId]?.modelRules === undefined
          ? {}
          : { modelRules: statuses[entry.providerId]!.modelRules! }),
        ...(statusLoading[entry.providerId] === true ? { loading: true } : {}),
      })),
      ...(actionError === undefined ? {} : { actionError }),
      mutationErrors,
      // 按账户刷新：每个账号行的刷新按钮 → 重读**该账号所属厂商**的目录（见 refreshVendorCatalog）。
      onRefreshModels: (vendor: string) => refreshVendorCatalog(vendor),
      onOpenAction: (vendor: string, action: { kind: AccountAction["kind"]; ref?: string; label?: string }) => {
        setActionError(undefined);
        setState((current) => openAction(current, action, vendor));
      },
      onActionField: (field: "label" | "key", value: string) => {
        setActionError(undefined);
        setState((current) => setActionField(current, field, value));
      },
      onConfirmAction: (vendor: string) => {
        const action = state.action;
        if (action === undefined) return;
        if (usage === undefined) {
          setActionError(t("account.serviceNotReady"));
          return;
        }
        const pending = dispatchAccountAction(usage, vendor, action);
        if (pending === undefined) {
          // 空名称/空密钥：不发调用是设计（防误写空账号），但**必须**告诉用户为什么。
          setActionError(action.kind === "key" ? t("account.keyRequired") : t("account.labelRequired"));
          return;
        }
        setActionError(undefined);
        void pending.then((result) => {
          // 宿主**总是 resolve**（失败是 `{ ok: false }`），所以必须看 result.ok ——
          // 以前这里用 `.then(ok, err)` 的第二个参数，那条分支永远不会跑。
          if (!result.ok) {
            setActionError(result.problem);
            return;
          }
          setState((current) => closeAction(current));
          bumpAccountRevision(vendor);
        });
      },
      onCancelAction: () => {
        setActionError(undefined);
        setState((current) => closeAction(current));
      },
      onSelect: (vendor: string, ref: string | null) => {
        runAccountMutation(vendor, callRemote(() => usage?.selectAccount(vendor, ref)));
      },
      onRemove: (vendor: string, ref: string) => {
        runAccountMutation(vendor, callRemote(() => usage?.removeAccount(vendor, ref)));
      },
      onMove: (vendor: string, ref: string, toIndex: number) => {
        runAccountMutation(vendor, callRemote(() => usage?.moveAccount(vendor, ref, toIndex)));
      },
      onSetAccountModels: (vendor: string, ref: string, models: readonly string[]) => {
        clearMutationError(vendor);
        /**
         * **先同步记下这次的选择**（2026-11-01 修 C04）。
         *
         * `setAccountModels` 是异步远程写，落地后还要等 `statuses` 重读才反映到
         * `modelRules`。用户在这个窗口里连点第二个模型时，若回调读的是渲染快照，
         * 就会基于「只有第一个」的旧集合算出「只有第二个」，把第一个抹掉。
         *
         * `latestAccountModels` 是同步镜像：回调立刻读它，绕过两个窗口
         * （远程往返 + 重读状态）。
         */
        const version = (modelIntentVersions.current.get(ref) ?? 0) + 1;
        modelIntentVersions.current.set(ref, version);
        latestAccountModels.current.set(ref, models);
        /** 只有这一次仍是最新意图时才回滚；后来还有更新意图就不能覆盖它。 */
        const rollbackOptimistic = (): void => {
          if (modelIntentVersions.current.get(ref) !== version) return;
          const confirmed = confirmedAccountModels.current.get(ref);
          if (confirmed === undefined) latestAccountModels.current.delete(ref);
          else latestAccountModels.current.set(ref, confirmed);
        };
        /**
         * **串行提交**（2026-11-02 修 C04 最终持久化）。
         *
         * 原来这里直接 `void usage.setAccountModels(...)` —— 连点两次就是两个并发
         * RPC，远程可以反向完成，最终持久化只剩 `[m1]`（报告实测）。
         *
         * 现在同一账号的写排队：后一个意图等前一个完成再提交。
         */
        const previous = modelWriteQueues.current.get(ref) ?? Promise.resolve();
        const started = previous
          .catch(() => {})
          .then(async () => {
            if (typeof usage?.setAccountModels !== "function") {
              rollbackOptimistic();
              noteMutationError(vendor, t("account.serviceNotReady"));
              return;
            }
            const pending = callRemote(() => usage.setAccountModels!(vendor, ref, models));
            if (pending === undefined) {
              rollbackOptimistic();
              noteMutationError(vendor, t("account.serviceNotReady"));
              return;
            }
            const result = await accountMutationResult(pending);
            if (!result.ok) {
              rollbackOptimistic();
              noteMutationError(vendor, result.problem);
              return;
            }
            confirmedAccountModels.current.set(ref, [...models]);
            clearMutationError(vendor);
            bumpAccountRevision(vendor);
          })
          .catch((error: unknown) => {
            rollbackOptimistic();
            noteMutationError(vendor, errorMessageOf(error));
          })
          .finally(() => {
            if (modelWriteQueues.current.get(ref) === started) modelWriteQueues.current.delete(ref);
          });
        modelWriteQueues.current.set(ref, started);
      },
      /**
       * 回调时刻的**最新**模型选择（不经渲染快照）。
       * @param _vendor - 厂商 id（`ref` 已全局唯一，这里只为对齐面板签名）。
       * @param ref - 账号 ref。
       * @returns 该账号当前被勾选的模型 id；没有记录时 `undefined`（调用方退回渲染快照）。
       */
      currentAccountModels: (_vendor: string, ref: string) => latestAccountModels.current.get(ref),
      onToggleExpand: (vendor: string, ref: string) => setState((current) => toggleExpanded(current, ref, vendor)),
      onLoginBegin: (vendor: string) => beginLogin(vendor),
      // 等待面板的「取消登录」：宿主停流程、界面立刻回到未开始。
      onLoginCancel: (vendor: string) => cancelLogin(vendor),
      // 再点一次「新增账户」（收起区块）= 后退一步：开着的添加表单与等待中的登录都收掉。
      onCollapseAddChooser: () => {
        setActionError(undefined);
        setState((current) => (current.action === undefined ? current : closeAction(current)));
        for (const [vendor, value] of Object.entries(logins)) {
          if (value?.state === "waiting") cancelLogin(vendor);
        }
      },
      loginStarting,
      loginError: loginErrors,
      // 导出：远程取 CSV 文本 → 浏览器下载。宿主侧不写文件（「存在哪」会变成新问题）。
      // 远程面没有这个方法（老宿主）时传 undefined，按钮自己就不渲染。
      //
      // **必须解信封**：宿主失败时 resolve 的是 `{ ok: false, error }`，不解包就会把整个
      // 信封 `String()` 成 `[object Object]` 写进 .csv（2026-10-20 审计）。
      onExportUsage:
        usage?.usageExportCsv === undefined
          ? undefined
          : async () => {
              setExportBusy(true);
              setExportError(undefined);
              try {
                const result = await usage.usageExportCsv!();
                const unwrapped = unwrapRemote(result);
                if (!unwrapped.ok) {
                  setExportError(unwrapped.error);
                  return;
                }
                // 非字符串同样按失败处理：写进文件只会得到一个 `[object Object]`。
                if (typeof unwrapped.value !== "string") {
                  setExportError(t("usage.exportFailed"));
                  return;
                }
                downloadCsv(unwrapped.value);
              } catch (error) {
                // 装配故障（宿主抛错）走这里；宿主侧的「拒绝」不会 reject，见上。
                setExportError(errorMessageOf(error));
              } finally {
                setExportBusy(false);
              }
            },
      exportBusy,
      ...(exportError === undefined ? {} : { exportError }),
      // 清空台账：远程面没有这个方法（老宿主）时传 undefined，按钮自己就不渲染。
      // 二次确认由**容器状态**驱动（不用 window.confirm：那会阻塞渲染线程且无法单测）。
      //
      // **必须解信封**：宿主拒绝时 resolve 的是 `{ ok: false }`，`.catch` 永远不会跑 ——
      // 那样确认面板会关闭、修订号会 +1，看起来像清空成功了（2026-10-20 审计）。
      onClearUsage:
        usage?.usageClear === undefined
          ? undefined
          : () => {
              setClearBusy(true);
              setClearError(undefined);
              void usage
                .usageClear!()
                .then((result) => {
                  const unwrapped = unwrapRemote(result);
                  if (!unwrapped.ok) {
                    setClearError(unwrapped.error);
                    return;
                  }
                  setClearConfirming(false);
                  // 清完只重读报表：账号与额度没有变化，不该顺带重读三家。
                  setUsageTick((current) => current + 1);
                })
                .catch((error: unknown) => {
                  setClearError(errorMessageOf(error));
                })
                .finally(() => setClearBusy(false));
            },
      clearBusy,
      clearConfirming,
      onRequestClearConfirm: () => setClearConfirming(true),
      onCancelClear: () => setClearConfirming(false),
      ...(clearError === undefined ? {} : { clearError }),
    });
    const accounts = availableEntries.length === 0 ? undefined : accountsPanel;
    // 统计**全在账号下面**：
    // 页面上不再有跨账号的用量卡片，所以这里不再往 `PageShell` 传 `usage`。
    /**
    /**
     * 查一次更新（用户点「检查更新」时）。
     *
     * 失败**不静默**：`checkForUpdate` 失败一律给 `unknown` + 可读原因，界面会把它显示出来。
     * 「查不到」与「已是最新」是两件不同的事 —— 混为一谈会让用户以为没有新版本。
     */
    const runUpdateCheck = async (): Promise<void> => {
      setUpdateBusy(true);
      try {
        const next = await checkForUpdate();
        setUpdateState(next);
        // 存进模块级缓存：反复开关设置页不再重复打网络（见 `updateCheckCache`）。
        noteUpdateState(next);
      } finally {
        setUpdateBusy(false);
      }
    };

    /**
     * **打开设置页就自动查一次**。
     *
     * 三条约束：
     * 1. 只在**本页面会话还没查过**时发起（`updateCheckCache` 命中就直接用）；
     * 2. 已经手动查过/正在查时不重复发；
     * 3. 卸载后不写状态（`alive` 守卫）—— 用户在检查途中关掉设置页是常事。
     */
    useEffect(() => {
      if (cachedUpdateState() !== undefined) return;
      let alive = true;
      setUpdateBusy(true);
      void checkForUpdate()
        .then((next) => {
          noteUpdateState(next);
          if (alive) setUpdateState(next);
        })
        .catch(() => {
          // `checkForUpdate` 自己已经把失败收敛成 `unknown`；走到这里说明是更底层的意外，
          // 同样不能静默 —— 给一个能显示在标题行右边的结论。
          const fallback: UpdateState = { kind: "unknown", reason: "更新检查没有完成" };
          noteUpdateState(fallback);
          if (alive) setUpdateState(fallback);
        })
        .finally(() => {
          if (alive) setUpdateBusy(false);
        });
      return () => {
        alive = false;
      };
      // 只在挂载时跑一次：`cachedUpdateState()` 是模块级的，不需要进依赖数组。
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /**
     * 开始更新（只在真有新版时可用）。
     *
     * 走宿主官方插件入口的更新接口；**它自己会改 profile**，所以只在用户明确点击时调用。
     * 成功后提示「刷新页面」——插件的新代码要页面重载才会加载（与 `reloadPage` 同一条理由）。
     */
    const runUpdate = async (): Promise<void> => {
      setUpdateBusy(true);
      try {
        const started = await startUpdate();
        if (!started.ok) {
          setUpdateState({ kind: "unknown", reason: started.reason });
          return;
        }
        // 轮询到终态：界面需要知道「装好了没有」，否则点了更新之后什么都没发生。
        for (let tick = 0; tick < 60; tick += 1) {
          const progress = await pollUpdate(started.operationId);
          if (progress.state === "succeeded") {
            // 装好了。**必须提示刷新页面**：新装的代码要页面重载才会进启动图
            // （与「插件已更新」那条提示同一条理由）。但**不自动刷新** —— 用户可能正在
            // 设置页做别的事，页面突然重载会打断他。
            //
            // 不能用 `kind: "current"` 表示「装好了」：那个状态会渲染成
            // 「已是最新版本（{installed}）」，而此刻 `installed` 是空串，界面会显示
            // 「已是最新版本（）」—— 括号里什么都没有。所以改用 `unknown` + 一句明确的
            // 说明，并让 `reloadHint` 把它变成「刷新页面」的入口。
            setUpdateState({ kind: "unknown", reason: t("update.done") });
            setReloadHint(true);
            /**
             * 读一次磁盘上的新版本，用于提示文案。
             *
             * 读不到就用 `"?"`：提示的核心信息是「该刷新了」，版本号只是辅助。
             * 不值得因为它失败就不弹 —— 一次成功的更新之后不提示，用户才会真卡住。
             */
            const diskVersionAfterUpdate = await readInstalledVersion(usage);
            /**
             * **同时弹一个全局提示**。
             *
             * 为什么不能只靠 `reloadHint`：那个提示画在**设置页**里，而用户更新完常常
             * 直接去看侧边栏额度卡片 —— 他在那里看不到任何提示，只看到渲染异常的旧界面。
             *
             * 这里是唯一能拿到「刚更新完」这个时机的地方（`apply` 只在页面加载时跑，
             * 更新后不会重跑，所以版本漂移检测那条路根本抓不到这一刻）。
             */
            showDriftNotice(
              {
                title: t("drift.title"),
                body: t("drift.body")
                  .replace("{page}", PLUGIN_VERSION)
                  .replace("{disk}", diskVersionAfterUpdate ?? "?"),
                reload: t("drift.reload"),
                later: t("drift.later"),
              },
              () => {
                reloadPage();
              },
            );
            return;
          }
          if (progress.state === "failed" || progress.state === "cancelled" || progress.state === "rolled-back") {
            setUpdateState({
              kind: "unknown",
              reason: [progress.code, progress.message].filter((part) => typeof part === "string" && part !== "").join("：") || "更新没有完成",
            });
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
        setUpdateState({ kind: "unknown", reason: "更新还在进行中，请稍后刷新页面确认" });
      } finally {
        setUpdateBusy(false);
      }
    };

    return PageShell({
      state,
      // 页面外壳要**完整**列表：它按 `activeNs` 找 entry 渲染字段，功能页也在其中
      // （传过滤后的列表会让功能页永远渲染成空 —— 实测踩到过一次）。
      entries: allEntries,
      t,
      accounts,
      mergeTabs: true,
      // 「插件已更新，刷新页面」提示。
      //
      // 判据：本页已经能渲染设置页，说明客户端 bundle 跑过了；但共享界面**没有**注册成功
      // （`apply` 的注册那一步没跑 / 抛错），或者侧边栏槽位在本页压根没被宿主渲染。
      // 这两种情况刷新一次页面都能解决，不必重启宿主。
      // 两种情况刷新一次页面都能解决，不必重启宿主：
      // ① 共享界面没注册成功；② 刚通过更新按钮装好新版本（页面里跑的还是旧代码）。
      ...(reloadHint || !sharedSurfacesReady() ? { reloadHint: true } : {}),
      // 「刷新页面」按钮：只是重载本页，不碰任何数据。
      onReload: () => {
        reloadPage();
      },
      // —— 插件自身的更新——
      //
      // 走宿主官方插件入口的公开更新 API（`/dsh-market/api/v1/*`）。它认 github 安装：
      // 比的是仓库的 commit / 版本，所以对「git 链接安装」真的会有「有新版本」这个结论。
      //
      // 状态初值是 `checking` 之外的一个中性值：**首次进入不自动打网络**（设置页打开很频繁，
      // 每次进来都问一遍是浪费）。用户点「检查更新」才查，或上次的结论还在就复用。
      ...(updateState === undefined ? {} : { update: updateState }),
      ...(updateBusy ? { updateBusy: true } : {}),
      onCheckUpdate: () => {
        void runUpdateCheck();
      },
      onUpdate: () => {
        void runUpdate();
      },
      onSelectTab: (ns) => setState((current) => selectTab(current, ns)),
      onSetField: (ns, key, value) => {
        // 需求 的两条要求，合成一条规则（判据在 `registry.ts` 的 `savesImmediately`）：
        //
        // 1. 「任何选项修改了就是直接保存，不需要那个保存按钮了」→ 开关/下拉：改了就落盘；
        // 2. 「一个卡片保留一个保存按钮，点完保存后按钮消失，如果复原则不显示保存」
        //    → 文本/数字/时长：只更新草稿，等卡片底部的保存按钮。
        //
        // 输入类**不能**每敲一个字符就写：中间态会进设置文档（`https://` 会短暂成为生效值），
        // 而且打字比一次往返快得多 —— 后一次写入拿着过期修订号，撞上自己刚写出来的冲突。
        //
        // 草稿镜像在这里**同步**更新：`setState` 要等重渲染才生效，而落盘紧接着就要读草稿
        // （见 `saveRow`）。两条通道用同一个纯函数算，规则不会分叉。
        //
        // 入参取自**镜像**而不是闭包 `state`：同一拍里连拨两个开关时，第二次事件的闭包还停在
        // 第一次之前，用它算会把第一处改动丢掉（实测：只写进了最后那一个）。
        const baseline = latestSnapshots.current[ns]?.value;
        /** 同 `saveOneField`：有保存在途时不因「等于旧 baseline」丢草稿（2026-11-01 修 C02）。 */
        const hasPendingSave = savingRowInFlight.current.has(ns) || saveRowPending.current.has(ns);
        const next = draftsAfterChange(latestDrafts.current[ns], baseline, key, value, hasPendingSave);
        const drafts = { ...latestDrafts.current };
        if (next === undefined) delete drafts[ns];
        else drafts[ns] = next;
        latestDrafts.current = drafts;
        setState((current) => setField(current, ns, key, value, hasPendingSave));
        const kind = specOf(state, ns, key)?.kind;
        if (kind === undefined || !savesImmediately(kind)) return;
        // 开关/下拉：写这一家的**全部**草稿（若用户先改了输入框再拨开关，那一份输入也跟着落盘 ——
        // 否则它会莫名其妙地留在草稿里，而用户以为自己刚保存了）。
        void saveRow(ns);
      },
      // 卡片底部的保存按钮：只保存这一家尚未落盘的输入。
      onSave: (ns) => void saveRow(ns),
      ...(savingNs === undefined ? {} : { savingNs }),
    });
  };
}

/** 侧边栏底部卡片的插槽名（旧插件 `lib/client.js:9141` 用的就是它）。 */
export const SIDEBAR_SLOT = "sidebar.footer.action";

/** 侧边栏卡片的注册参数。 */
export interface SidebarCardRegistration {
  /** 该厂商 id（插槽里的稳定身份）。 */
  id: string;
  /** 同一插槽内的排序。 */
  order: number;
  /** 文案命名空间。 */
  locale: string;
  /** 要注册的组件。 */
  component: unknown;
  /** `inject` 工厂（旧插件的形状是返回 `{ hooks, ...回调 }`）。 */
  face?: () => Record<string, unknown>;
}

/**
 * 把侧边栏卡片注册进 `sidebar.footer.action`。
 *
 * 形状逐字对齐旧插件（`@mars-sea/dsh-commandcode-provider/lib/client.js:9139-9151`）：
 * `ctx.inject(["layout"], layoutCtx => layoutCtx.slots.inject(SLOT, () => layoutCtx.slots.register({…}, C)))`，
 * 并且**用 try/catch 包住** —— 旧插件在那里打印一行错误就继续（注册失败不该把整个客户端带走）。
 * @param ctx - 客户端上下文。
 * @param registration - 注册参数。
 * @returns 注销函数；没注册成功时是空操作。
 */
export function registerSidebarCard(ctx: ClientSeamContext, registration: SidebarCardRegistration): () => void {
  const inject = ctx.inject;
  if (typeof inject !== "function") return () => undefined;
  // `slots.inject` 会在槽位声明每次变化时重新回调（宿主重开设置、别的插件重新注册
  // —— 插件市场的 section gate 就是反复重注册的）。旧实现丢弃了 `slots.register`
  // 的返回句柄，于是每次回调都追加一份同名卡片，且旧条目不会被撤销。
  let unregister: (() => void) | undefined;
  const disposeAll = (): void => {
    const off = unregister;
    unregister = undefined;
    if (typeof off === "function") off();
  };
  inject(["layout"], (layoutCtx: ClientSeamContext) => {
    try {
      const slots = slotsOf(layoutCtx);
      if (slots === undefined) return;
      slots.inject(SIDEBAR_SLOT, () => {
        // 回调由宿主在每次槽位声明变化时重跑；抛错会被宿主当成致命错误并停掉控制器，
        // 之后卡片再也不出现。自己兜住，让控制器活着等下一次机会。
        try {
          // 先撤销上一条，再注册新的：任何时刻都只有一份。
          disposeAll();
          const off = slots.register(
            {
              name: SIDEBAR_SLOT,
              id: registration.id,
              order: registration.order,
              locale: registration.locale,
              inject: registration.face ?? (() => ({ hooks: {} })),
            },
            registration.component,
          );
          unregister = typeof off === "function" ? (off as () => void) : undefined;
          return off;
        } catch (error) {
          console.error("[dsh-llm-account] could not re-register the sidebar footer card:", error);
          return () => undefined;
        }
      });
    } catch (error) {
      // 与旧插件同一处置：留一行错误，不让整个客户端因为一次注册失败而失效。
      console.error("[dsh-llm-account] could not register the sidebar footer card:", error);
    }
  });
  return disposeAll;
}

/** 读一个上下文上的插槽服务。 */
function slotsOf(ctx: ClientSeamContext): { inject(name: string, callback: () => unknown): unknown; register(entry: object, component: unknown): unknown } | undefined {
  const slots = (ctx as unknown as { slots?: unknown }).slots;
  if (typeof slots !== "object" || slots === null) return undefined;
  const candidate = slots as { inject?: unknown; register?: unknown };
  if (typeof candidate.inject !== "function" || typeof candidate.register !== "function") return undefined;
  return candidate as { inject(name: string, callback: () => unknown): unknown; register(entry: object, component: unknown): unknown };
}

/**
 * 侧边栏卡片的生命周期控制器（**不依赖 React**，因此可完整单测）。
 *
 * 它存在的理由正是本任务的两条硬要求：
 * 1. **默认关闭、关闭时零后台查询**：没开启就不注册、不读额度、不起定时器；
 * 2. **轮询与卡片挂载绑定**：开启时注册并起轮询、关闭或卸载即停（`dispose`）。
 *
 * 关掉开关必须把**已注册的卡片撤下来**（否则侧边栏还挂着一个不再更新的卡片）。
 */
export interface SidebarCardController {
  /** 按当前开关同步注册与轮询；返回同步后是否处于注册状态。 */
  sync(enabled: boolean): boolean;
  /** 当前是否已注册。 */
  registered(): boolean;
  /** 当前是否有轮询在跑。 */
  polling(): boolean;
  /**
   * 手动刷新一次（`visibilitychange` 恢复时调用）。
   * **关闭状态下什么都不做** —— 这正是「关闭时不后台刷新」在可见性恢复这条路径上的落点。
   */
  refreshIfEnabled(): void;
  /** 卸载：停轮询 + 撤注册。 */
  dispose(): void;
}

/** 侧边栏卡片的轮询间隔（毫秒）。与旧插件一样按需起停，不做常驻。 */
export const SIDEBAR_POLL_MS = 60_000;

/** 启动建清单后的短新鲜窗口：控制器重建复用刚读到的状态，超过则正常现读。 */
const SIDEBAR_STARTUP_STATUS_TTL_MS = 5_000;

/** 失败退避的上限（毫秒）：连续失败时最多慢到 5 分钟一问，再慢用户就该以为是坏了。 */
export const SIDEBAR_POLL_MAX_MS = 300_000;

/**
 * 失败退避间隔：连续失败 `failures` 次之后的下一次轮询间隔。
 *
 * 两个参考插件在读取失败时都仍按固定 60s 全速重问（参考实现的胶囊 `setInterval(refresh, 60_000)`
 * 里没有任何退避），于是一次上游故障会让每个可见标签页每分钟空打一次。这里按连续失败
 * 次数翻倍，到 {@link SIDEBAR_POLL_MAX_MS} 封顶；任何一次成功读数把计数清零、恢复常速。
 *
 * 纯函数（不藏时钟、不藏随机）：容器每次排下一拍时间时问它一次。
 * @param base - 常规间隔（毫秒）。
 * @param failures - 连续失败次数（`<= 0` 按常规间隔）。
 * @returns 下一次轮询的间隔（毫秒）。
 */
export function backoffInterval(base: number, failures: number): number {
  if (failures <= 0) return base;
  const doubled = base * 2 ** Math.min(failures, 10);
  return Math.min(doubled, SIDEBAR_POLL_MAX_MS);
}

/** 侧边栏用量轮询的基础间隔（毫秒），由设置字段 `quotaRefreshMinutes`（分钟）换算而来。
 *
 * 缺省/非法值回落到 {@link SIDEBAR_POLL_MS}（1 分钟），与旧插件一致；同时把值夹在
 * `[1, 120]` 分钟之间（再长用量基本就是过期的）。纯函数、不藏时钟，便于单测。
 * @param value - 设置文档里的 `quotaRefreshMinutes`（不可信，按 `unknown` 处理）。
 * @returns 轮询间隔（毫秒）。
 */
export function quotaRefreshMs(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  const minutes = Number.isFinite(parsed) ? parsed : SIDEBAR_POLL_MS / 60_000;
  const clamped = Math.max(1, Math.min(120, minutes));
  return clamped * 60_000;
}
/**
 * 造侧边栏卡片控制器。
 * @param deps - 注册/注销、一次读取与轮询间隔。
 * @returns 控制器。
 */
export function createSidebarCardController(deps: {
  register: () => () => void;
  load: () => void;
  intervalMs?: number;
  /**
   * 动态轮询间隔（失败退避用）：每一拍重排时问一次，缺省用固定 `intervalMs`。
   *
   * 用「读完一拍再排下一拍」的 `setTimeout` 链而不是 `setInterval`：间隔要能跟着
   * 读取结果变化（失败后退避、成功后恢复），`setInterval` 建好就改不了。
   */
  pollInterval?: () => number;
}): SidebarCardController {
  const intervalMs = deps.intervalMs ?? SIDEBAR_POLL_MS;
  let unregister: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopPolling = (): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  };

  /** 排下一拍（动态间隔下每拍重问，固定间隔下等价于常驻间隔）。 */
  const schedule = (): void => {
    stopPolling();
    const next = deps.pollInterval === undefined ? intervalMs : deps.pollInterval();
    timer = setTimeout(() => {
      timer = undefined;
      deps.load();
      schedule();
    }, next);
  };

  return {
    sync(enabled: boolean): boolean {
      if (!enabled) {
        stopPolling();
        unregister?.();
        unregister = undefined;
        return false;
      }
      if (unregister === undefined) {
        unregister = deps.register();
        // 开启的那一刻先读一次：否则要等一个轮询周期才有数字。
        deps.load();
        schedule();
      }
      return true;
    },
    registered: () => unregister !== undefined,
    polling: () => timer !== undefined,
    refreshIfEnabled(): void {
      if (unregister === undefined) return;
      deps.load();
    },
    dispose(): void {
      stopPolling();
      unregister?.();
      unregister = undefined;
    },
  };
}

/** 中栏仪表盘的面板 id（`layout.selectPanel` 用它打开/关闭）。 */
export const DASHBOARD_PANEL_ID = "llm-account-dashboard";

/** 侧边栏卡片在插槽里的注册参数。 */
export const SIDEBAR_CARD_ID = "llm-account-quota";

/**
 * 造**侧边栏卡片的容器组件**：厂商从模块级开关存储里取，渲染与轮询都按它门控。
 *
 * **为什么门控在组件里而不是注册时**（旧插件 `CommandCodeFooterEntry` 的同一条判定，本机
 * 已装产物可读）：插槽注册是**常驻**的（`apply` 期一次，注释原话 "The entry stays
 * REGISTERED — this is a render decision, so nothing churns the slot ledger"），组件按
 * **已存储**的开关决定 `if (!visible) return null`，并让自动刷新随 `visible` 起停。
 * 反过来做（注册按开关条件化）看起来更干净，但插槽服务**不返回注销句柄** —— 关掉开关时
 * 撤不下已注册的条目，卡片会带着定时器继续每 60s 请求，直接违背规格 §8.1 第 6 条。
 *
 * 存储的写者：插件级设置镜像（`settings/document-updated` 事件 + 首读）与设置页容器
 * （每次快照重读后）——两者算的是同一个 `sidebarVendorOf`，幂等。
 *
 * 关闭状态（存储里没有厂商）：渲染 `null`、不轮询、不注册 `visibilitychange` ——
 * 「关闭即静默」在**每一条路径**上成立（开启→关闭、卸载、从未开启）。
 * @param options - 上下文、厂商声明、取词函数与「打开仪表盘」的动作。
 * @returns 一个 React 函数组件。
 */
export function createSidebarCardView(options: {
  ctx: ClientSeamContext;
  entries: readonly VendorEntry[];
  t: (key: string) => string;
  onOpen: () => void;
  intervalMs?: number;
}): () => ReactElement {
  const { ctx, entries, t } = options;
  return function ConnectedSidebarCard(): ReactElement {
    /** 参与侧边栏的厂商（跟随模式下是全部；见 `sidebarScopeOf`）。 */
    const [vendors, setVendors] = useState<string[]>(() => sidebarVendorList());
    /**
     * 设置值变化时**重渲染**（让 `refreshKey` 重新计算），从而按新间隔重建控制器。
     *
     * 这里只要 setter：值本身不参与渲染，依赖用 `refreshKey` 的取值而不是修订号 ——
     * 见下面控制器 effect 的注释。
     */
    const [, setSettingsRevision] = useState(0);
    // 一份合并的视图状态：要显示的状态 + 最近一次读的失败 + 是否在显示旧数据。
    // 合成一个 state（而不是三个）是为了让「失败时保留上一份好数据」在一次 setState 里
    // 原子完成 —— 三个各自 set 的中间态会闪一下「有数据但没标过期」。
    // 初值取缓存里**当前那家**的读数：statuses 只管清单，真正渲染的是 iew.status。
    // 两者都要有缓存，首帧才不会空白（2026-10-19：lastUsed 与 statuses 都加了缓存，
    // 但首帧仍显示「还没有请求」—— 漏的就是这一个）。
    const [view, setView] = useState<{ status?: VendorUsageStatus; failure?: string; stale: boolean }>(() => {
      const cachedStatuses = sidebarStatuses();
      const vendors0 = sidebarVendorList();
      const target0 = sidebarCurrentTarget(sidebarTargetsOf(vendors0, cachedStatuses, { keys: sidebarAccountKeys(), configured: sidebarSelectionConfigured() }), sidebarLastUsed());
      if (target0 !== undefined) {
        const cached = cachedStatuses[target0.vendor];
        return cached === undefined ? { stale: false } : { status: cached, stale: true };
      }
      // 全部失效时 targets 为空，但缓存仍应供首帧识别「暂无可用账号」；不能丢成
      // status=undefined，否则异步重读前会误显示读取中/无请求。
      for (const vendor of vendors0) {
        const cached = cachedStatuses[vendor];
        const rows = Array.isArray(cached?.accounts) ? cached.accounts : [];
        const configured = rows.filter((account) => typeof account === "object" && account !== null && account.configured === true);
        if (configured.length > 0 && configured.every((account) => account.invalid === true)) {
          return { status: cached, stale: true };
        }
      }
      return { stale: false };
    });
    // 渲染期间不重读的两个可变值（引用：不触发渲染，只在读取/排程时被读）。
    const inFlight = useRef(false);
    /** 同一厂商的启动建清单与控制器首读共用一份 status 请求。 */
    const statusFlights = useRef(new Map<string, ReturnType<typeof readStatusDetail>>());
    /** 启动期刚读完的厂商时间：控制器重建时短时间复用，周期轮询/手动刷新仍现读。 */
    const statusReadAt = useRef(new Map<string, number>());
    /** lastUsed 读取单飞：状态轮询、可见性恢复、控制器重建不能叠请求。 */
    const lastUsedFlight = useRef<Promise<void> | undefined>(undefined);
    const failures = useRef(0);
    /** 组件是否还挂着（异步回调据此丢弃过期的 setState）。 */
    const aliveRef = useRef(true);
    /** 侧边栏内部按厂商单飞；不跨容器共享，避免设置页的强制现读被旧请求合并。 */
    const readVendorStatus = (usage: UsageNamespace, name: string): ReturnType<typeof readStatusDetail> => {
      const existing = statusFlights.current.get(name);
      if (existing !== undefined) return existing;
      const flight = readStatusDetail(usage, name).finally(() => {
        if (statusFlights.current.get(name) === flight) statusFlights.current.delete(name);
      });
      statusFlights.current.set(name, flight);
      return flight;
    };
    useEffect(
      () => () => {
        aliveRef.current = false;
      },
      [],
    );
    /**
     * 各厂商的最新读数：**建清单**用（`sidebarTargetsOf` 从这里展开）。
     *
     * 与 `view` 的分工：`view` 是「当前该显示什么」（只有一家、一次读数）；这里是
     * 「各家的账号表现在长什么样」（用于算出轮播清单）。
     */
    // 初值同样取模块级缓存：statuses 也是异步读回来的，没有它首帧连账号列表都没有，
    // 只能显示「还没有请求」——比显示错账号更让人困惑。
    const [statuses, setStatuses] = useState<Record<string, VendorUsageStatus | undefined>>(() => sidebarStatuses());
    /**
     * **最近一次请求**是哪个账号（侧边栏跟随当前会话）。
     *
     * 从用量报表的 `lastUsed` 来（宿主侧从台账算好）。它比轮播更贴近用户预期：
     * 用户在一个会话里发消息，侧边栏就该显示那个会话正在用的账号。
     */
    // 初值取**模块级缓存**：侧边栏重新挂载（刷新页面 / 面板切换）时首帧就能显示上次那家，
    // 而不是先闪一下清单第一个（commandcode）再跳过去（2026-10-19 报障）。
    const [lastUsed, setLastUsed] = useState<{ vendor: string; account: string; model: string; at: number } | undefined>(
      () => sidebarLastUsed(),
    );
    /**
     * 轮播清单的勾选：`keys` 是 `vendor:ref`，`configured` 表示用户是否显式配置过。
     * 未配置 = 全部账号轮播。
     */
    const [selection, setSelection] = useState(() => ({
      keys: sidebarAccountKeys(),
      configured: sidebarSelectionConfigured(),
    }));

    /**
     * 轮播清单：**渲染期直接算**，不放进 state。
     *
     * 为什么不像第一版那样 `setTargets(...)` 到 state 里：那样会形成
     * 「清单变 → setState → 重渲染 → 清单的键又变 → 再 setState」的回环，
     * 轮播永远停在第一个账号（2026-10-19 实测：卡片上反复出现同一个账号）。
     */
    const targets = sidebarTargetsOf(vendors, statuses, selection);
    /**
     * 现在该显示哪个账号。**不轮播**。
     *
     * 需求：「根据该会话的模型所属账号显示当前账号信息，就不需要轮播显示了」，
     * 随后又说「不用轮播那个了，直接去掉」。宿主的 `remote.session` 没有「前端当前打开
     * 哪个会话」的接口（扫过 asar 里全部调用点确认），所以用**最近一次请求的账号**代替
     * —— 刚发过请求的会话几乎必然就是用户在看的那个。
     */
    const target = sidebarCurrentTarget(targets, lastUsed);
    const vendor = target?.vendor;

    /**
     * 读一次状态。`manual` 为真时（用户点「刷新」）无视页面可见性 —— 手动要的就是立刻问；
     * 其余读取在页面不可见时**跳过**（参考实现 UsagePill 的同一条：
     * `!manual && document.visibilityState === 'hidden' → return`）：后台标签页继续每分钟
     * 打用量请求是白烧用户的流量与上游配额，浏览器节流也只是让它慢一点，不会停。
     *
     * 单飞（`inFlight`）：慢网络下不叠请求（参考实现的 busy 守卫同一条）。
     *
     * 失败时**保留上一次完整读数**并标「上次数据」：把一次瞬时故障显示成「还没有请求经过
     * 这个账号」是谎报（与空态文案同一族的问题）；部分失败（账号读到了、额度没读到）
     * 同样按失败处理 —— 额度那一半的数据不可信。
     */
    const read = (manual: boolean): void => {
      if (!manual && domDocument()?.visibilityState === "hidden") return;
      refreshLastUsed();
      if (inFlight.current) return;
      const usage = usageNamespace(ctx);
      if (usage === undefined) {
        // 远程面还没挂上是一次**失败**，不是「正在读取账号信息」—— 静默返回会让卡片
        // 一直停在谎报的空态上（这正是本机实测看到的症状）。
        failures.current += 1;
        setView((current) => ({
          status: current.status,
          failure: usageRemoteProblem(ctx) ?? t("usage.remoteUnavailable"),
          stale: current.status !== undefined,
        }));
        return;
      }
      // 清单里勾选的账号可能落在这个厂商之外，但一次 `status(厂商)` 就带回**该家全部账号**
      // 的额度，所以每拍只需要读「当前目标所在的那一家」。
      //
      // 清单还没建好时（`vendor` 是 `undefined`）退回第一家：那次读会带回它的账号表，
      // 清单随之建立 —— 否则轮询会在这里直接返回，永远建不起清单（死锁）。
      const readVendor = vendor ?? vendors[0];
      if (readVendor === undefined) return;
      const fresh = statuses[readVendor];
      const readAt = statusReadAt.current.get(readVendor) ?? 0;
      if (!manual && fresh !== undefined && Date.now() - readAt < SIDEBAR_STARTUP_STATUS_TTL_MS) {
        setView({
          status: fresh,
          ...(fresh.failures.length > 0 ? { failure: fresh.failures[0] } : {}),
          stale: false,
        });
        return;
      }
      inFlight.current = true;
      void readVendorStatus(usage, readVendor).then(({ status: next, problem }) => {
        inFlight.current = false;
        if (!aliveRef.current) return;
        if (next === undefined) {
          // 读口调用失败：同样记成失败（附宿主原文），而不是假装「还没有请求」。
          failures.current += 1;
          setView((current) => ({ status: current.status, failure: problem ?? t("usage.failed"), stale: current.status !== undefined }));
          return;
        }
        const reading = noteStatusReading(readVendor, next);
        statusReadAt.current.set(readVendor, Date.now());
        // 这次读数同时刷新「该家的账号表」——清单据此重建（账号增减都能跟上）。
        setStatuses((current) => {
          const merged = { ...current, [readVendor]: reading };
          // 写穿缓存：下一次挂载的首帧要用它（见 sidebarStatuses）。
          noteSidebarStatuses(merged);
          return merged;
        });
        if (Array.isArray(next.failures) && next.failures.length > 0) {
          failures.current += 1;
          // 原文直接交给卡片（`failureText` 在渲染处翻人话，原文留在 data 属性上）：
          // 端点短名（`whoami`）与超时包装在这里不该被压成一句泛泛的「读取失败」。
          const raw = next.failures[0] ?? "";
          // 单个账号的额度读取失败不应该把整张卡片的账号信息清空：状态仍然可用，
          // 失败只作为附加提示；否则侧边栏只剩一个「LLM 账号」标题。
          setView({ status: reading, failure: raw, stale: false });
          return;
        }
        failures.current = 0;
        setView({ status: reading, stale: false });
      });
    };

    // 订阅开关存储：设置页里保存（或外部改动设置文档）时，这里随之开关。
    useEffect(() => subscribeSidebarVendors(setVendors), []);
    // 轮播清单的勾选：用户改了勾选就重渲染（清单随之重建）。
    useEffect(
      () =>
        subscribeSidebarVendors(() => {
          setSelection({ keys: sidebarAccountKeys(), configured: sidebarSelectionConfigured() });
        }),
      [],
    );
    useEffect(
      () =>
        subscribeSidebarSettings(() => {
          setSettingsRevision((current) => current + 1);
        }),
      [],
    );

    /**
     * 轮询间隔的取值指纹：只有它变了才需要重建控制器（读一次新的间隔）。
     *
     * **轮播已移除**：不再有`setTurn` /
     * `setInterval`，对应的设置项 `sidebarRotateMinutes` 也一并从设置页删掉了。
     */
    const refreshKey = quotaRefreshMs(sidebarVendorSettings()?.["quotaRefreshMinutes"]);

    /**
     * 每拍刷新「最近一次请求是哪个账号」（侧边栏跟随当前会话）。
     *
     * 优先用轻量 `usageLastUsed`（本地台账 + 账号清单，不碰额度）；老宿主没有该接口时
     * 才回退完整报表。单飞避免慢请求与下一拍叠加；失败不抛，沿用缓存/退回清单第一个。
     */
    const refreshLastUsed = (): void => {
      if (lastUsedFlight.current !== undefined) return;
      const usage = usageNamespace(ctx);
      if (usage === undefined) return;
      const lightweight = typeof usage.usageLastUsed === "function";
      const pending = lightweight
        ? callRemote(() => usage.usageLastUsed?.())
        : usage.usageReport === undefined
          ? undefined
          : callRemote(() => usage.usageReport?.(USAGE_REPORT_WINDOW));
      if (pending === undefined) return;
      const flight = remoteValueDetailed<UsageLastUsedView | UsageReportView>(pending)
        .then((detail) => {
          if (!aliveRef.current || !detail.ok || detail.value === undefined) return;
          const lastUsed = lightweight
            ? (detail.value as UsageLastUsedView).lastUsed
            : reportOf(detail.value as UsageReportView)?.lastUsed;
          setLastUsed(lastUsed);
          noteLastUsed(lastUsed);
        })
        .finally(() => {
          if (lastUsedFlight.current === flight) lastUsedFlight.current = undefined;
        });
      lastUsedFlight.current = flight;
    };

    /**
     * **建清单**：各开启的家读一次（每家一次，读到的账号表进 `statuses`）。
     *
     * 账号级轮播必须知道「有哪些账号」，而账号表住在 `status()` 里 —— 这是唯一需要
     * 「读所有家」的时刻。之后每拍只重读清单里那些账号所在的**一家**。
     *
     * 读完的读数同时喂给 `statuses`，`sidebarTargetsOf` 据此算出清单。
     */
    useEffect(() => {
      if (vendors.length === 0) return;
      const usage = usageNamespace(ctx);
      if (usage === undefined) return;
      let cancelled = false;
      for (const name of vendors) {
        void readVendorStatus(usage, name).then(({ status }) => {
          if (cancelled || status === undefined) return;
          const reading = noteStatusReading(name, status);
          statusReadAt.current.set(name, Date.now());
          setStatuses((current) => {
            const merged = { ...current, [name]: reading };
            noteSidebarStatuses(merged);
            return merged;
          });
        });
      }
      return () => {
        cancelled = true;
      };
      // 只跟厂商清单走：账号增减由每拍的读数自然刷新（`read` 会更新 `statuses`）。
    }, [vendors.join(",")]);

    // 冷启动兜底：设置页从未打开过时存储是冷的，卡片自己读一次已存储的开关
    // （一次设置读取，不是用量查询；读不到就保持关闭，绝不轮询）。
    useEffect(() => {
      if (sidebarVendorSeeded()) return;
      let alive = true;
      void describeVendorSnapshots(ctx, entries).then((snapshots) => {
        if (alive) noteSidebarSnapshots(entries, snapshots);
      });
      return () => {
        alive = false;
      };
    }, []);

    useEffect(() => {
      // 关闭：停轮询、撤监听、清数据（旧插件同一分支：`if (!visible) return null`）。
      // 判定用 `vendors.length`（而不是 `vendor`）：清单还没建好时 `vendor` 是 `undefined`，
      // 用它当条件会让轮询永远不启动，于是清单永远建不起来（死锁）。
      if (vendors.length === 0) {
        setView({ stale: false });
        return;
      }
      const controller = createSidebarCardController({
        register: () => () => undefined,
        load: () => read(false),
        ...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs }),
        // 基础间隔由用户设置的 `quotaRefreshMinutes`（分钟）决定（见 `quotaRefreshMinutes` 字段）；
        // 失败退避：连续失败翻倍、封顶 5 分钟；成功后由 `failures` 归零恢复常速。
        // 每次重排都现读设置值，所以用户在设置页改了间隔会在下一个轮询周期即时生效。
        pollInterval: () => backoffInterval(quotaRefreshMs(sidebarVendorSettings()?.["quotaRefreshMinutes"]), failures.current),
      });
      controller.sync(true);
      // 远程面挂载完成前那次读取会落空，挂上时要补读一次 —— 但**只在第一次真的落空过**时补：
      // 远程面已经挂上（插件级单例，两个行共享，`apply` 期就引导了）的话，`sync(true)` 里那次
      // 读取已经成功，`onUsageReady` 的立即回调再补一次就是白白多打一请求。
      let readBeforeMount = usageNamespace(ctx) === undefined;
      const offReady = onUsageReady(ctx, (namespace) => {
        if (namespace === undefined || !readBeforeMount) return;
        readBeforeMount = false;
        controller.refreshIfEnabled();
      });
      const onVisible = (): void => {
        // 只有真的可见时才刷新（`document` 缺席时这个监听根本不会注册）。
        const dom = domDocument();
        if (dom?.visibilityState === "visible") controller.refreshIfEnabled();
      };
      const dom = domDocument();
      if (typeof dom?.addEventListener === "function") dom.addEventListener("visibilitychange", onVisible);
      return () => {
        offReady();
        const current = domDocument();
        if (typeof current?.removeEventListener === "function") current.removeEventListener("visibilitychange", onVisible);
        controller.dispose();
      };
      // 依赖用**间隔的取值**而不是设置的修订号：宿主每次重读设置都会给出新对象，
      // 用修订号会让「打开设置页」白读一次状态（用户看到的「点设置就自己刷新」）。
      // 依赖里也带 `vendor`：轮播换到别家时要重建控制器去读那一家的额度。
    }, [vendors.join(","), vendor, refreshKey]);

    // 渲染条件看**是否有开启的厂商**，不看清单是否非空 —— 清单要读一次 status 才建起来，
    // 用清单当条件会死锁：卡片不渲染 → 轮询不启动 → 永远不读 → 清单永远空 → 永远空白。
    if (vendors.length === 0) return null as unknown as ReactElement;
    // 卡片显示的是**轮播到的那一个账号**（账号级）；清单还没建好时先显示这家当前使用的账号。
    return SidebarCard({
      t,
      status: view.status,
      // 厂商显示名。取该行的文案键，
      // 查不到这一行时不给 —— 卡片会跳过，不显示内部标识符。
      ...(vendorLabelKeyOf(entries, target?.vendor ?? view.status?.vendor) === undefined
        ? {}
        : { vendorLabelKey: vendorLabelKeyOf(entries, target?.vendor ?? view.status?.vendor) }),
      ...(target === undefined ? {} : { accountRef: target.ref }),
      /**
       * 目标账号**所属厂商**也一并交给卡片（2026-11-10 修账号/厂商错配）。
       *
       * `view.status` 每拍只装一家（`readVendor = vendor ?? vendors[0]`），刚切目标或
       * 那一拍读失败时它还是上一家的。卡片据此校验「这份读数是不是目标那家的」——
       * 不是就不猜账号，避免出现「A 家的账号名 + B 家的厂商名」。
       */
      ...(target === undefined ? {} : { accountVendor: target.vendor }),
      ...(view.failure === undefined ? {} : { failure: view.failure }),
      ...(view.stale ? { stale: true } : {}),
      // 整张卡片点下去就打开用量面板（需求：去掉卡片上那个「打开用量面板」
      // 按钮，手动刷新也搬到面板里 —— 面板上本来就有刷新图标）。
      onOpen: () => options.onOpen(),
    });
  };
}

/**
 * 按 providerId 找该厂商显示名的文案键（`vendor.commandcode` 等）。
 *
 * 为什么按 providerId 找而不是直接拼键名：三家的键名拼写与 id 不成规律
 * （`dsh-opencode-go` → `vendor.opencodeGo`），拼出来会猜错。
 * @param entries - 全部厂商条目。
 * @param providerId - 厂商行 id。
 * @returns 文案键；找不到时 `undefined`。
 */
function vendorLabelKeyOf(entries: readonly VendorEntry[], providerId: string | undefined): string | undefined {
  if (providerId === undefined || providerId === "") return undefined;
  return entries.find((entry) => entry.providerId === providerId)?.labelKey;
}

/**
 * 读浏览器的 `document`。
 *
 * tsconfig 的 `lib` 里**没有** DOM（刻意的：宿主侧代码不该用 DOM API），所以这里做一次窄化读取，
 * 而不是给整个工程加 `DOM`。非浏览器环境（测试、SSR）拿到 `undefined`，调用方据此跳过。
 * @returns 只含本模块用到的两个方法的形状。
 */
function domDocument():
  | {
      visibilityState?: string;
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    }
  | undefined {
  return (globalThis as { document?: ReturnType<typeof domDocument> }).document;
}

/** 中栏面板的插槽名（旧插件 `lib/client.js:9130` 用的就是它）。 */
export const MAIN_SLOT = "main";

/**
 * 把中栏面板注册进 `main` 插槽。
 *
 * 形状逐字对齐旧插件（`@mars-sea/dsh-commandcode-provider/lib/client.js:9130-9138`）：
 * `ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: PANEL_ID, locale, inject }, Component))`。
 *
 * **注意这里用的是 `key`，不是 `id`**，而且没有 `order` —— `main` 插槽按 key 选择面板（壳层用
 * `layout.selectPanel(key)` 打开它）。抄错成 `id` 会让面板永远打不开。
 * @param ctx - 客户端上下文。
 * @param registration - 面板 key、文案命名空间、组件与可选 `inject` 工厂。
 * @returns 注销函数（本实现是空操作，见 `registerSidebarCard` 的说明）。
 */
export function registerPanelCard(
  ctx: ClientSeamContext,
  registration: { key: string; locale: string; component: unknown; face?: () => Record<string, unknown> },
): () => void {
  const slots = slotsOf(ctx);
  if (slots === undefined) return () => undefined;
  // 与 `registerSidebarCard` 同一条生命周期纪律：`slots.inject` 会重复回调，
  // 每次回调都要先撤销上一条，否则会累积多份同 key 的面板。
  let unregister: (() => void) | undefined;
  const disposeAll = (): void => {
    const off = unregister;
    unregister = undefined;
    if (typeof off === "function") off();
  };
  try {
    slots.inject(MAIN_SLOT, () => {
      try {
        disposeAll();
        const off = slots.register(
          {
            name: MAIN_SLOT,
            key: registration.key,
            locale: registration.locale,
            inject: registration.face ?? (() => ({ hooks: {} })),
          },
          registration.component,
        );
        unregister = typeof off === "function" ? (off as () => void) : undefined;
        return off;
      } catch (error) {
        console.error("[dsh-llm-account] could not re-register the centre-column panel:", error);
        return () => undefined;
      }
    });
  } catch (error) {
    // 与侧边栏卡片同一处置：留一行错误，不让整个客户端因为一次注册失败而失效。
    console.error("[dsh-llm-account] could not register the centre-column panel:", error);
  }
  return disposeAll;
}

/**
 * 造**仪表盘容器组件**：厂商同样从模块级开关存储里取（仪表盘由侧边栏卡片打开，
 * 两者本就是同一家），挂载/切换时读一次，手动刷新时再读一次。
 *
 * **没有常驻轮询**：面板只在用户主动打开时存在，打开即读一次；之后由「刷新」按钮或重新打开
 * 触发。规格 §8.1 第 6 条的「不做无谓后台查询」在这里同样适用。
 *
 * 存储里没有厂商（侧边栏开关关闭、且没有任何一家开启）时显示占位文案 —— 面板虽常驻注册，
 * 但没有可显示的厂商就不编造一个。
 * @param options - 上下文、厂商声明、取词函数与关闭动作。
 * @returns 一个 React 函数组件。
 */
export function createDashboardView(options: {
  ctx: ClientSeamContext;
  entries: readonly VendorEntry[];
  t: (key: string) => string;
  onClose: () => void;
}): () => ReactElement {
  const { ctx, entries, t } = options;
  return function ConnectedDashboard(): ReactElement {
    const [statuses, setStatuses] = useState<Record<string, VendorUsageStatus | undefined>>({});
    /** 读不到数据时的原因（远程面没挂上 / 读口报错）；`undefined` = 没失败。 */
    const [problem, setProblem] = useState<string | undefined>(undefined);
    /**
     * 用量报表（每账号自己的账期）。
     *
     * 需求：「用量面板中还没有这个统计」。与设置页**同一份数据、同一份渲染**，
     * 所以这里也只存报表，渲染交给 `AccountUsageBlock`。
     *
     * **不设定时器**：面板是用户打开的、带显式刷新按钮的视图。给它挂 30 秒轮询会让一个
     * 打开着的面板在后台不停读状态与台账 —— 而「面板静默」是侧边栏那条开关纪律的一部分
     * （关掉卡片就不该再有任何请求）。要新数字，点刷新。
     */
    const [usageReport, setUsageReport] = useState<UsageReportView | undefined>(undefined);
    /**
     * 是否正在读取。
     *
     * 旧实现里 `load()` 是同步函数，把结果吞在 `.then` 里立刻返回 —— 于是点刷新后
     * 面板**没有任何可观测变化**，用户只能怀疑按钮坏了。
     *
     * 现在由这个状态驱动：请求发起时置 true（按钮转圈 + disabled），全部结束后置 false。
     */
    const [refreshing, setRefreshing] = useState(false);

    /**
     * 读一次状态与用量报表。
     *
     * **返回 Promise**：调用方（刷新按钮）需要知道「读完了没有」，否则无法显示加载态。
     * 内部两个读口并发，任一失败都不抛（失败信息进 `problem` / 保持旧数据）。
     * @returns 读完后的 Promise（从不 reject）。
     */
    const load = async (): Promise<void> => {
      const usage = usageNamespace(ctx);
      if (usage === undefined) {
        // 远程面还没挂上：记原因，别让面板显示「暂无数据」把故障说成空态。
        setProblem(usageRemoteProblem(ctx) ?? t("usage.remoteUnavailable"));
        return;
      }
      await Promise.all([
        Promise.all(
          entries.map(async (entry) => ({ entry, detail: await readStatusDetail(usage, entry.providerId) })),
        ).then((results) => {
          const nextStatuses: Record<string, VendorUsageStatus | undefined> = {};
          const problems: string[] = [];
          for (const result of results) {
            const vendor = result.entry.providerId;
            const status = result.detail.status;
            nextStatuses[vendor] = status === undefined ? undefined : noteStatusReading(vendor, status);
            if (result.detail.problem !== undefined) problems.push(result.detail.problem);
          }
          setStatuses(nextStatuses);
          setProblem(problems[0]);
        }),
        // 用量报表（与设置页同一个读口、同一条解信封纪律）。
        usage.usageReport === undefined
          ? Promise.resolve()
          : remoteValueDetailed<UsageReportView>(callRemote(() => usage.usageReport?.(USAGE_REPORT_WINDOW))).then(
              (detail) => {
                if (!detail.ok) return;
                setUsageReport(reportOf(detail.value));
              },
            ),
      ]);
    };

    /**
     * 刷新按钮的落点：带加载态地读一次。
     *
     * `finally` 里复位：即使 `load` 内部某处抛出（理论上不该，但渲染路径上的异常会
     * 让按钮**永久 disabled**），也必须把按钮恢复可点。
     * @returns 读完后的 Promise（从不 reject）。
     */
    const refresh = (): void => {
      setRefreshing(true);
      void load()
        .catch(() => undefined)
        .finally(() => {
          setRefreshing(false);
        });
    };

    useEffect(() => {
      void load();
      // 远程面挂载完成前读取会落空：挂上时补读一次。
      return onUsageReady(ctx, (namespace) => {
        if (namespace !== undefined) void load();
      });
    }, []);

    if (entries.length === 0) {
      return createElement("p", { "data-dashboard-empty": "true", className: CSS_CLASS.empty }, t("dashboard.noData")) as ReactElement;
    }
    // 每账号的用量块：渲染成元素（交给 React），抛错落在面板自己的边界里。
    const usageOf = (vendor: string, ref: string): ReactNode => {
      const accounts = usageReport?.accounts;
      if (!Array.isArray(accounts)) return undefined;
      const row = accounts.find((entry) => entry?.vendor === vendor && entry?.account === ref);
      if (row === undefined) return undefined;
      return createElement(
        RenderBoundary,
        { variant: "inline", title: t("usage.title"), retryLabel: t("models.retry") },
        createElement(AccountUsageBlock, { t, entry: row }),
      );
    };
    return Dashboard({
      t,
      status: statuses[entries[0]!.providerId],
      vendors: entries.map((entry) => ({
        label: t(entry.labelKey),
        vendor: entry.providerId,
        status: statuses[entry.providerId],
      })),
      onClose: () => options.onClose(),
      onRefresh: refresh,
      refreshing,
      failure: problem,
      usageOf,
    });
  };
}

/**
 * 把侧边栏卡片与中栏面板注册进各自的插槽 —— **常驻、无条件**。
 *
 * 形状逐字对齐旧插件（`lib/client.js:9321-9341`）：`main` 用 `ctx.slots` + `key`，
 * `sidebar.footer.action` 用 `ctx.inject(["layout"], …)` + `id`/`order`，两处都 try/catch
 * （注册失败只留一行错误，不把整个客户端带走）。
 *
 * **为什么无条件**：插槽服务不返回注销句柄，条件注册一旦开启就撤不下来（关掉开关时卡片会
 * 带着定时器继续请求）。旧插件的处置是把条目**常驻**在插槽里，让组件按已存储的开关做渲染
 * 决策（"The entry stays REGISTERED — this is a render decision, so nothing churns the
 * slot ledger"）—— 本函数照此办理；门控在 {@link createSidebarCardView} 里。
 *
 * **幂等由调用方保证**：`applyShell` 的模块级守卫（与页面同一个）确保两个 profile 行各调
 * 一次 `apply` 也只注册一份；直接调用本函数（测试）每次都会注册。
 * @param options - 上下文、厂商声明、取词函数与文案命名空间。
 * @returns 撤销函数（插槽注册不可撤，见上；保留形状供调用方在 effect 里登记）。
 */
export function registerSharedSurfaces(options: {
  ctx: ClientSeamContext;
  entries: readonly VendorEntry[];
  t: (key: string) => string;
  localeNs: string;
}): () => void {
  // 侧边栏与仪表盘都是「按厂商」的：功能页没有额度也没有账号，混进去会多算一家
  // （实测：仪表盘从 3 家变 4 家、状态读取多打一次）。
  const { ctx, t, localeNs } = options;
  const entries = options.entries.filter((entry) => entry.ns !== FEATURE_TAB_NS);

  /**
   * 给插槽组件套一层错误边界。
   *
   * **这是「刷新额度时侧边栏消失」最可能的真凶**（2026-10-20 第二次报障）：设置页早就有
   * `RenderBoundary`，而侧边栏卡片与中台面板**没有** —— 一旦它们的渲染/副作用抛一次错
   * （尺寸异常的读数、形状不可信的额度、宿主对象缺字段……），React 会**卸载整棵子树**，
   * 于是一个瞬间异常的表现就是「卡片凭空消失」，而且没有任何提示可查。
   *
   * 套上之后：异常只毁它自己那一块，并显示原因与「重试」；侧边栏其余部分照常。
   * 边界只在**首次挂载**时包一次（组件身份稳定，不会每次渲染重建）。
   */
  const wrap = (component: () => ReactElement, title: string): (() => ReactElement) =>
    function Bounded(): ReactElement {
      return createElement(
        RenderBoundary,
        {
          title,
          // `inline`：侧边栏卡片只有几十像素宽、中台面板也常是窄栏 —— 整块面板会把它撑爆，
          // 一句「渲染失败 + 重试」才是这里该有的密度。
          variant: "inline",
          note: "这一块渲染失败了。其它界面不受影响。可以点「重试」。",
          retryLabel: "重试",
        },
        createElement(component),
      );
    };

  const disposeSidebar = registerSidebarCard(ctx, {
    id: SIDEBAR_CARD_ID,
    order: 1,
    locale: localeNs,
    component: wrap(
      createSidebarCardView({
        ctx,
        entries,
        t,
        onOpen: () => {
          selectPanel(ctx, DASHBOARD_PANEL_ID);
        },
      }),
      t("sidebar.effective"),
    ),
  });
  const disposePanel = registerPanelCard(ctx, {
    key: DASHBOARD_PANEL_ID,
    locale: localeNs,
    component: wrap(
      createDashboardView({
        ctx,
        entries,
        t,
        onClose: () => {
          selectPanel(ctx, null);
        },
      }),
      t("dashboard.title"),
    ),
  });
  // 注册成功：页面据此判断「侧边栏卡片本该在」。注册抛错时这个标记保持 false，
  // 设置页会显示「刷新页面」的提示而不是让用户以为插件坏了。
  noteSharedSurfacesRegistered();
  return () => {
    disposeSidebar();
    disposePanel();
  };
}

// —— 插件级共享状态：usage 远程面单例 + 侧边栏开关存储 + 设置镜像 ——
//
// 这个 bundle 被两个 profile 行共享（同一份模块实例），而三个界面（设置页、侧边栏卡片、
// 中栏面板）分属不同的 React 根。下面三样东西因此都必须是**模块级**的：
// 1. usage 远程面：$mount 一次，不随设置页开闭起落（旧插件挂在 apply 期，本机产物可读）；
// 2. 侧边栏开关存储：哪一家的卡片该显示；
// 3. 设置镜像：`settings/document-updated` 订阅 + 首读，让 2 在设置页关闭时也保持新鲜。

/**
 * 设置页**成功读数**的模块级缓存（`reading-cache.ts` 说明来由）。
 *
 * TTL 内重新打开设置直接复用，不重打网络；两个设置页实例（设置节与主栏面板版本）以及侧边栏
 * 写回的读数共享同一份。失效路径：TTL 到期、凭据变更（apply 期的常驻订阅，见
 * {@link startSharedState}）、账号/凭据修订号变化（容器强制现读并覆盖）、手动刷新（绕过缓存
 * 并覆盖）。
 */
export const STATUS_READING_TTL_MS = 60_000;
export const CATALOG_READING_TTL_MS = 300_000;
/**
 * 状态读数的新鲜期：**跟随用户设置的「用量刷新间隔」**。
 *
 * 2026-10-18 实际情况「刷新频率到底有没有用？我每次点设置它都自己刷一遍」。事实是旧的
 * TTL 写死 60 秒、和设置里的 `quotaRefreshMinutes`（默认 1 分钟）无关，改设置只影响侧边栏
 * 轮询。现在缓存新鲜期就是那个设置值：设 10 分钟，10 分钟内重开设置直接吃缓存，不再重打
 * 网络；设 1 分钟，1 分钟后才重读。
 */
let statusReadingTtlMs = STATUS_READING_TTL_MS;
/** 状态读数：只存**成功**的（读失败照旧每次重试 —— 缓存一次瞬时故障会把它假装成事实）。 */
const statusReadings = new ReadingCache<VendorUsageStatus>(() => statusReadingTtlMs);
/** 每个账号最近一次可读的额度及原始读取时刻。只用于部分失败时的展示。 */
const quotaReadings = new Map<string, Map<string, { quota: NonNullable<AccountUsageStatus["quota"]>; at: number }>>();
/** 模型目录：只存完整成功的（`failures` 为空）；部分失败与失败都留给下次重读。 */
const catalogReadings = new ReadingCache<CatalogModelsResult>(CATALOG_READING_TTL_MS);

/**
 * 更新检查的**结论**（模块级，2026-10-21）。
 *
 * 为什么单独放一份：需求「打开设置页就自动检查」，而设置页会被反复开关。
 * 没有这份缓存，每次开关都打一次更新接口 —— 那是纯浪费。这里只存**结论**
 * （而不是「要重查」），所以重开设置页直接显示上次结果，`undefined` 才表示该查了。
 *
 * 刷新页面会重置它（模块重新求值），因此「想强制重查」的语义仍然存在。
 */
let updateCheckCache: UpdateState | undefined;

/** 读更新结论缓存（`undefined` = 本页面会话还没查过）。 */
function cachedUpdateState(): UpdateState | undefined {
  return updateCheckCache;
}

/** 写更新结论缓存。 */
function noteUpdateState(state: UpdateState | undefined): void {
  updateCheckCache = state;
}

/** 所有已配置账号都有额度时才允许跳过下次读取。厂商级摘要失败不影响这项判定。 */
export function completeReading(status: VendorUsageStatus): boolean {
  if (!Array.isArray(status.accounts)) return false;
  const unread = Array.isArray(status.quotaUnread) ? status.quotaUnread : [];
  return status.accounts.every((account) => {
    if (typeof account !== "object" || account === null) return false;
    if (account.configured !== true) return true;
    return !unread.includes(account.ref) && readableQuota(account.quota);
  });
}

/**
 * 这份额度读数是否可信：委托给 `quota-readability`。
 *
 * **2026-11-14 修「额度经常读取失效」**：原实现是
 * `windows 非空 && failures 为空` —— 一刀切。而三家的 `failures` 里混着两类：
 * 「账单摘要读失败」（余额确实没有）与「周期额度读不到 / vela 身份不匹配」
 * （余额与套餐**仍然准确**，opendesign 的文案自己就这么写）。
 *
 * 实测后果：用户配了 3 个 opendesign 账号，vela 登录态只属于其中一个，
 * 另外两个的周期额度必然 403 → 那两个账号永远显示「读取失效」，
 * 而它们明明读到了余额。
 *
 * 现在只看 `failuresFatal`（缺省时回落到旧语义，不会突然变宽松）。
 * 判定细节与分档理由见 `quota-readability` 的模块注释。
 */
function readableQuota(quota: AccountUsageStatus["quota"]): quota is NonNullable<AccountUsageStatus["quota"]> {
  return readableQuotaOf(quota);
}

/** 部分读数照常展示。缺额度的账号可暂用自己的上次读数，其有效期保持原样。 */
function noteStatusReading(vendor: string, status: VendorUsageStatus): VendorUsageStatus {
  if (completeReading(status)) {
    statusReadings.put(vendor, status);
  } else {
    statusReadings.delete(vendor);
  }
  if (!Array.isArray(status.accounts)) return status;
  const previous = quotaReadings.get(vendor);
  const next = new Map<string, { quota: NonNullable<AccountUsageStatus["quota"]>; at: number }>();
  const unread = Array.isArray(status.quotaUnread) ? status.quotaUnread : [];
  const now = Date.now();
  const accounts = status.accounts.map((account): AccountUsageStatus => {
    if (account?.configured !== true || account.rejection?.kind === "invalid-credential") return account;
    if (!unread.includes(account.ref) && readableQuota(account.quota)) {
      next.set(account.ref, { quota: account.quota, at: now });
      return account;
    }
    const last = previous?.get(account.ref);
    if (last === undefined || now - last.at > statusReadingTtlMs) return account;
    next.set(account.ref, last);
    if (Array.isArray(account.quota?.windows) && account.quota.windows.length > 0) return account;
    return { ...account, quota: last.quota, quotaStale: true };
  });
  quotaReadings.set(vendor, next);
  return { ...status, accounts };
}

/** 共享的 usage 远程面（`$mount` 只发一次）。 */
let sharedUsage: UsageRemoteHandle | undefined;

/**
 * 远程面可用性变化的监听者（设置页容器、卡片、面板都挂在这里）。
 *
 * 第二个参数是**挂载失败的原因**：挂载失败时命名空间仍是 `undefined`，与「还在挂载中」
 * 症状完全一样。不把原因一并送来，界面就只能显示一句「账号数据暂不可用」——而本机
 * 实测里让空态自证的原因，永远是同一个：那一句空话本身。
 */
type UsageReadyListener = (namespace: UsageNamespace | undefined, problem?: string) => void;

const usageReadyListeners = new Set<UsageReadyListener>();

/** 造一个不带 `effect` 的委托上下文：重挂不能挂在某一行（可能已卸载）的作用域上。 */
function detachedContext(ctx: ClientSeamContext): ClientSeamContext {
  return {
    // 用 `remoteOf` 读一次并保存快照：`ctx.remote` 是活 getter，直接转发会把「什么时候读」
    // 变成调用方的事，也可能在服务未就绪时抛。
    remote: remoteOf(ctx),
    inject: (names, callback) => ctx.inject?.(names, callback),
  };
}

/**
 * 取共享的 usage 远程面，必要时（首次、或上次已卸下/挂载失败）挂载。
 *
 * 重挂用**不带 effect 的委托上下文**：初次挂载归第一个调用者的作用域（与旧插件同形），
 * 而那一行被卸载后，还活着的那一行要能把它救回来 —— 挂在任何单个行作用域上都会再次
 * 随着那一行死掉。
 * @param ctx - 调用方的客户端上下文（只在需要挂载时用到）。
 * @returns 共享句柄；挂载进行中时 `namespace()` 为 `undefined`。
 */
export function ensureUsageRemote(ctx: ClientSeamContext): UsageRemoteHandle {
  const current = sharedUsage;
  if (current !== undefined && !current.disposed() && !(current.namespace() === undefined && current.error() !== undefined)) {
    return current;
  }
  const handle = mountUsageRemote(current === undefined ? ctx : detachedContext(ctx), (namespace, problem) => {
    for (const listener of [...usageReadyListeners]) listener(namespace, problem);
  });
  sharedUsage = handle;
  return handle;
}

/**
 * 订阅远程面的可用性：先用当前值调用一次，之后每次变化再调用。
 *
 * 设置页容器用它拿命名空间（而**不持有**远程面的生命周期 —— 页面关掉不该把两个插槽界面的
 * 数据源一起带走）；卡片与面板用在「挂载完成前读取落空」的补读上。
 * @param ctx - 客户端上下文。
 * @param listener - 可用性变化回调（`undefined` = 还没挂上或已卸下；第二参是失败原因）。
 * @returns 退订函数。
 */
export function onUsageReady(ctx: ClientSeamContext, listener: UsageReadyListener): () => void {
  const handle = ensureUsageRemote(ctx);
  listener(handle.namespace(), handle.error());
  usageReadyListeners.add(listener);
  return () => {
    usageReadyListeners.delete(listener);
  };
}

/**
 * 当前可用的 usage 命名空间：先问共享句柄，再回落到上下文上的命名空间（旧宿主可能直接挂在
 * `ctx.remote` 上）。两者都没有就是 `undefined`（调用方按「数据不可用」降级）。
 * @param ctx - 客户端上下文。
 * @returns 命名空间；还没挂上时为 `undefined`。
 */
export function usageNamespace(ctx: ClientSeamContext): UsageNamespace | undefined {
  return ensureUsageRemote(ctx).namespace() ?? usageNamespaceOf(ctx);
}

/**
 * usage 远程面**挂载**失败的原因；没失败（或还在挂载中）时为 `undefined`。
 *
 * 与 {@link usageNamespace} 配套：两者都给出「命名空间不可用」这一事实，但只有它能说明
 * 为什么。侧边栏与设置页都靠它把「读不到」从空态里区分出来。
 * @param ctx - 客户端上下文。
 * @returns 可读的失败原因。
 */
export function usageRemoteProblem(ctx: ClientSeamContext): string | undefined {
  return ensureUsageRemote(ctx).error();
}

/** 侧边栏卡片该显示哪一家（providerId）；没有开启的厂商时为 `undefined`。 */
let sidebarVendorValue: string | undefined;

/** 侧边栏要**轮播**的厂商清单（按标签页顺序，只含开启的；见 `sidebarVendorsOf`）。 */
let sidebarVendorsValue: string[] = [];

/**
 * 轮播清单里显式勾中的账号键（`vendor:ref`；见 `sidebarAccountKeysOf`）。
 *
 * 空数组 + {@link sidebarSelectionConfiguredValue} 为 `false` = 「全部账号轮播」（默认）。
 */
let sidebarAccountKeysValue: string[] = [];

/** 轮播清单是否被显式配置过（区分「没配 = 全部」与「配成空 = 一个都不要」）。 */
let sidebarSelectionConfiguredValue = false;

/**
 * **上一次读到的「最近一次请求的账号」**（模块级，跨挂载保留）。
 *
 * 为什么需要：侧边栏每次打开（面板重挂、刷新页面、面板切换）都会重新挂载组件，而
 * `lastUsed` 要等一次异步 `usageReport` 才回来。没有这份缓存时**首帧**只能显示清单
 * 第一个（commandcode），随后才跳到真正在用的那家 —— 用户看到的就是「每次默认都是
 * commandcode」（2026-10-19 报障）。
 *
 * 与其它侧边栏模块级状态同一条纪律：同步可读，复位只给测试用。
 */
/**
 * **上一次读到的各厂商读数**（模块级，跨挂载保留）。
 *
 * 与 {@link lastUsedValue} 同一个理由：侧边栏重新挂载时首帧什么都还没有，
 * 只能显示「还没有请求」——连账号名都出不来。缓存上一次的读数让它首帧就有内容。
 */
let statusesValue: Record<string, VendorUsageStatus | undefined> = {};

/**
 * 上一次读到的各厂商读数（**同步**；从没读过时为空对象）。
 * @returns 缓存的读数（键是厂商 id）。
 */
export function sidebarStatuses(): Record<string, VendorUsageStatus | undefined> {
  return statusesValue;
}

/**
 * 记下一次各厂商读数（每次轮询/补读回来后调用）。
 * @param value - 新的读数映射。
 */
export function noteSidebarStatuses(value: Record<string, VendorUsageStatus | undefined>): void {
  statusesValue = { ...value };
}

let lastUsedValue: { vendor: string; account: string; model: string; at: number } | undefined;

/**
 * 上一次读到的「最近一次请求的账号」（**同步**；没有时为 `undefined`）。
 *
 * 组件用它作 `useState` 的初值，于是首帧就显示上次那家，不会先闪一下清单第一个。
 * @returns 缓存的读数。
 */
export function sidebarLastUsed(): { vendor: string; account: string; model: string; at: number } | undefined {
  return lastUsedValue;
}

/**
 * 记下一次「最近一次请求的账号」（读回来后调用）。
 * @param value - 新的读数；`undefined` 表示这次没读到（保留旧值更好：首帧仍然有东西可显示）。
 */
export function noteLastUsed(value: { vendor: string; account: string; model: string; at: number } | undefined): void {
  if (value !== undefined) lastUsedValue = value;
}


/** 当前侧边栏厂商的设置文档值（轮询间隔等设置类控件从这里取，见 `quotaRefreshMs`）。 */
let sidebarVendorSettingsValue: Record<string, unknown> | undefined;

/** 存储是否已被一次**非空**的设置读取 seed 过（冷启动兜底的依据）。 */
let sidebarVendorSeededValue = false;

/** 开关存储的监听者（侧边栏卡片与仪表盘容器）。 */
const sidebarVendorListeners = new Set<(vendor: string | undefined) => void>();
/** 设置值变化的监听者（刷新间隔等，即使厂商没变也要让轮询器重排）。 */
const sidebarSettingsListeners = new Set<() => void>();

/**
 * 刷新本页（等价于用户按 F5）。
 *
 * **为什么插件需要它**：宿主把客户端启动图在页面加载那一刻定下来，之后新装/更新的插件不会
 * 自动进图 —— 侧边栏卡片与中台面板于是「不出现」，只有重启宿主才行。刷新页面会让浏览器重走
 * 一遍启动图，效果与重启等价、成本却低得多。
 *
 * 非浏览器环境（测试 / SSR）是空操作：`location` 不存在时什么也不做。
 * @returns 是否真的发起了刷新。
 */
export function reloadPage(): boolean {
  const location = (globalThis as { location?: { reload?: () => void } }).location;
  if (location === undefined || typeof location.reload !== "function") return false;
  location.reload();
  return true;
}

/**
 * 侧边栏槽位是否已经**在本页**注册过。
 *
 * 判据只有一条：「设置页已经渲染出来」本身就证明本插件的客户端 bundle 已被加载并执行过
 * `apply`。而 `apply` 里设置页与侧边栏是**同一次**注册的（见 `index.ts` 的 apply 顺序），
 * 所以只要 `apply` 跑过、`registerSharedSurfaces` 没有抛错，侧边栏卡片就应该在。
 *
 * 于是「设置页在、卡片不在」只可能是宿主侧没把这个槽位渲染出来（启动图早于插件安装，
 * 或者槽位在页面加载时已经定型）。这种情况下**刷新页面**是唯一不需要重启的解法。
 */
let sharedSurfacesRegistered = false;

/** 记一次共享界面注册成功（`registerSharedSurfaces` 末尾调用）。 */
export function noteSharedSurfacesRegistered(): void {
  sharedSurfacesRegistered = true;
}

/**
 * 共享界面（侧边栏卡片 / 中台面板）是否注册过。
 *
 * 页面用它决定要不要显示「刷新页面」的提示：`false` 意味着 `apply` 还没跑到注册那一步
 * （或注册抛错），此时用户的正确动作是刷新页面而不是重启宿主。
 * @returns 是否注册过。
 */
export function sharedSurfacesReady(): boolean {
  return sharedSurfacesRegistered;
}

/** 当前侧边栏卡片该显示的厂商；存储是冷的时为 `undefined`。 */
export function sidebarVendor(): string | undefined {
  return sidebarVendorValue;
}

/** 当前侧边栏厂商的设置文档值；存储是冷的时为 `undefined`。 */
export function sidebarVendorSettings(): Record<string, unknown> | undefined {
  return sidebarVendorSettingsValue;
}

/** 存储是否已 seed（有过一次非空读取）。冷启动兜底只在未 seed 时读一次。 */
export function sidebarVendorSeeded(): boolean {
  return sidebarVendorSeededValue;
}

/** 当前要轮播的厂商清单（空数组 = 一家都没开）。 */
export function sidebarVendorList(): string[] {
  return sidebarVendorsValue;
}

/** 轮播清单里勾中的账号键（空 + 未配置 = 全部账号）。 */
export function sidebarAccountKeys(): string[] {
  return sidebarAccountKeysValue;
}

/** 轮播清单是否被显式配置过。 */
export function sidebarSelectionConfigured(): boolean {
  return sidebarSelectionConfiguredValue;
}

/** 「轮播清单」的监听者。 */
const sidebarVendorsListeners = new Set<(vendors: string[]) => void>();

/** 订阅「轮播清单」变化（开关或厂商集合变了）。 */
export function subscribeSidebarVendors(listener: (vendors: string[]) => void): () => void {
  sidebarVendorsListeners.add(listener);
  return () => {
    sidebarVendorsListeners.delete(listener);
  };
}

/** 订阅开关存储变化。 */
export function subscribeSidebarVendor(listener: (vendor: string | undefined) => void): () => void {
  sidebarVendorListeners.add(listener);
  return () => {
    sidebarVendorListeners.delete(listener);
  };
}

/** 订阅设置值变化（刷新间隔等）。 */
export function subscribeSidebarSettings(listener: () => void): () => void {
  sidebarSettingsListeners.add(listener);
  return () => {
    sidebarSettingsListeners.delete(listener);
  };
}

/**
 * 用一次设置快照读取更新开关存储（**唯一的写入口**）。
 *
 * 空快照不写入也不 seed：宿主设置服务缺席/未就绪时的一次空读，不该把「已经开着」的卡片
 * 关掉，也不该把存储标记成已 seed（那样冷启动兜底就不再补救）。
 * @param entries - 注册表里的厂商声明。
 * @param snapshots - `describeVendorSnapshots` 的结果。
 */
export function noteSidebarSnapshots(entries: readonly VendorEntry[], snapshots: readonly VendorSnapshot[]): void {
  if (snapshots.length === 0) return;
  const map: Record<string, VendorSnapshot> = {};
  for (const snapshot of snapshots) map[snapshot.ns] = snapshot;
  const entry = sidebarVendorOf(entries, map);
  const vendor = entry?.providerId;
  // 侧边栏的厂商范围：**跟随模式**下是全部厂商（谁在服务当前会话就显示谁），
  // 只有「一家开关都没开」时才退回空（用户明确关掉了卡片）。见 sidebarScopeOf。
  const nextVendors = sidebarScopeOf(entries, map);
  const vendorsChanged =
    nextVendors.length !== sidebarVendorsValue.length ||
    nextVendors.some((item, index) => item !== sidebarVendorsValue[index]);
  sidebarVendorsValue = nextVendors;
  sidebarVendorSeededValue = true;
  // 始终用最新快照刷新设置值：厂商没变但轮询间隔等设置改了也要即时生效。
  const nextSettings = entry === undefined ? undefined : map[entry.ns]?.value;
  const settingsChanged = nextSettings !== sidebarVendorSettingsValue;
  sidebarVendorSettingsValue = nextSettings;
  // 设置页缓存的新鲜期跟着「用量刷新间隔」走（同一家：第一家开启的厂商）。
  statusReadingTtlMs = quotaRefreshMs(nextSettings?.["quotaRefreshMinutes"]);
  if (settingsChanged) for (const listener of [...sidebarSettingsListeners]) listener();
  // 账号级轮播清单（跨厂商并集）：空 + 未配置 = 全部账号（用户要的默认）。
  const values: Record<string, unknown> = {};
  for (const snapshot of snapshots) values[snapshot.ns] = snapshot.value;
  const nextKeys = sidebarAccountKeysOf(values);
  const nextConfigured = selectionConfiguredIn(values);
  const selectionChanged =
    nextConfigured !== sidebarSelectionConfiguredValue ||
    nextKeys.length !== sidebarAccountKeysValue.length ||
    nextKeys.some((item, index) => item !== sidebarAccountKeysValue[index]);
  sidebarAccountKeysValue = nextKeys;
  sidebarSelectionConfiguredValue = nextConfigured;
  // 轮播清单变化必须通知 —— 且必须在下面那行 `return` **之前**（2026-10-19 修）。
  if (vendorsChanged || selectionChanged) for (const listener of [...sidebarVendorsListeners]) listener(nextVendors);
  if (vendor === sidebarVendorValue) return;
  sidebarVendorValue = vendor;
  for (const listener of [...sidebarVendorListeners]) listener(vendor);
}

/** 设置镜像是否已启动（模块级守卫）。 */
let sidebarMirrorStarted = false;

/**
 * 启动插件级的设置镜像：首读一次 + 订阅 `settings/document-updated` 事件重读。
 *
 * 事件名与旧插件逐字相同（`lib/client.js` 的 `createSettingsScope`：`remote.$on(
 * "settings/document-updated", …)` 后 `mirror.ensure()`）—— 它是宿主在设置文档变化时发出的
 * 失效信号。没有它，用户在**设置页之外**改动开关（外部工具、patch 文件）时，侧边栏卡片
 * 要到下次宿主重启才知道。
 *
 * 事件潮合并：同一轮微任务里的多次事件只读一次（镜像的读是全量 describe，没必要重复）。
 * @param ctx - 客户端上下文（apply 期的那个）。
 * @param entries - 注册表里的厂商声明。
 */
export function startSidebarMirror(ctx: ClientSeamContext, entries: readonly VendorEntry[]): void {
  if (sidebarMirrorStarted) return;
  sidebarMirrorStarted = true;
  const read = (): void => {
    void describeVendorSnapshots(ctx, entries).then((snapshots) => noteSidebarSnapshots(entries, snapshots));
  };
  read();
  // 设置命名空间可能晚到：注入回调里再读一次（旧插件同一顺序 —— 命名空间落地后才有的读）。
  if (typeof ctx.inject === "function") {
    ctx.inject(["remote.settings"], (scoped: ClientSeamContext) => {
      void describeVendorSnapshots(scoped, entries).then((snapshots) => noteSidebarSnapshots(entries, snapshots));
    });
  }
  const remote = remoteOf(ctx);
  if (typeof remote?.$on === "function") {
    let scheduled = false;
    remote.$on("settings/document-updated", () => {
      if (scheduled) return;
      scheduled = true;
      void Promise.resolve().then(() => {
        scheduled = false;
        read();
      });
    });
  }
}

/**
 * 启动插件级共享状态：usage 远程面 + 设置镜像 + 凭据失效订阅（幂等，两个 profile 行各调一次无副作用）。
 * @param ctx - 客户端上下文（apply 期的那个）。
 * @param entries - 注册表里的厂商声明。
 */
export function startSharedState(ctx: ClientSeamContext, entries: readonly VendorEntry[]): void {
  ensureUsageRemote(ctx);
  startSidebarMirror(ctx, entries);
  watchCredentialInvalidation(ctx);
}

/** 凭据失效订阅是否已建立（apply 期一次）。 */
let credentialWatchStarted = false;

/**
 * 凭据变更时让状态缓存失效。
 *
 * 为什么需要（而不只是容器里的 `subscribeCredentials`）：网页登录可能在设置页**关闭**时完成 ——
 * 那时容器订阅不在场，事件白白过去；重新打开设置若命中 TTL 缓存，就会拿着登录前的旧账号表
 * 当新鲜数据（刚加的账号「消失」最多一分钟）。这个订阅挂在 apply 期（插件生命周期），保证
 * 任何时刻的凭据变更都清掉缓存。
 * @param ctx - 客户端上下文。
 */
function watchCredentialInvalidation(ctx: ClientSeamContext): void {
  if (credentialWatchStarted) return;
  credentialWatchStarted = true;
  subscribeCredentials(ctx, () => {
    statusReadings.clear();
    quotaReadings.clear();
  });
}

/** 复位全部模块级共享状态（测试隔离钩子；生产代码只增不减地复用同一份）。 */
export function resetSeams(): void {
  sharedUsage?.dispose();
  sharedUsage = undefined;
  usageReadyListeners.clear();
  // 更新结论缓存也要复位（2026-10-21）：它是一个**模块级**结论，不复位会让上一条用例
  // 查到的「有新版本」漏给下一条（实测：连跑时自动检查那条用例直接不发起请求）。
  updateCheckCache = undefined;
  // 注册标记也要复位：否则上一条用例注册过，下一条的「该不该提示刷新」会误判。
  sharedSurfacesRegistered = false;
  sidebarVendorValue = undefined;
  // 轮播相关的三份模块级状态也必须复位，否则上一条用例里「开了哪几家」「勾了哪些账号」
  // 会漏到下一条（实测：单独跑能过、连跑就失败 —— 典型的跨用例污染）。
  sidebarVendorsValue = [];
  sidebarAccountKeysValue = [];
  sidebarSelectionConfiguredValue = false;
  // 首帧缓存也要复位：不复位会让上一条用例的「最近使用」漏到下一条（实测会误导断言）。
  lastUsedValue = undefined;
  statusesValue = {};
  sidebarVendorsListeners.clear();
  sidebarVendorSettingsValue = undefined;
  sidebarVendorSeededValue = false;
  sidebarVendorListeners.clear();
  sidebarSettingsListeners.clear();
  sidebarMirrorStarted = false;
  credentialWatchStarted = false;
  statusReadings.clear();
  quotaReadings.clear();
  catalogReadings.clear();
}

/**
 * 读当前已挂载的远程命名空间。
 *
 * 卡片容器是独立组件，拿不到设置页容器 state 里的那份 —— 所以从上下文里现取（挂载完成后由
 * Gateway 提供，见 `mountUsageRemote`）。
 *
 * ## 为什么整个属性访问都包在 try/catch 里（2026-11-12 真机报障）
 *
 * 原来的写法是 `const namespace = remote?.[USAGE_NAMESPACE];`，看起来「安全」——
 * 但可选链只挡住 `remote` 是 `null`/`undefined`，**挡不住访问属性本身抛错**。
 *
 * 宿主的 `ctx.remote` 是一个 **cordis 服务代理**：读它上面**没有注入过**的命名空间时，
 * get 陷阱直接抛
 *
 * ```
 * Error: cannot get property "remote.llm-account" without inject
 * ```
 *
 * 复现条件正好是「浏览器已加载新 bundle、而宿主侧命名空间还没挂上」的那个窗口 ——
 * 用户没重启、页面却重新拉了 `client.js` 时就是这个状态。于是这一行从**渲染路径**上抛出去，
 * 卡片与设置页子树一起崩（控制台里那两条 `without inject` 就是它，只是出现在两处调用链）。
 *
 * 修法：把**取属性**这一步也纳入 try —— 与 `remoteOf` 同一条纪律（那个函数早就写了
 * 「永不抛错」，只是这里没沿用）。
 *
 * @param ctx - 客户端上下文。
 * @returns 命名空间；还没挂上、或宿主代理拒绝读时为 `undefined`（调用方按「不可用」降级）。
 */
function usageNamespaceOf(ctx: ClientSeamContext): UsageNamespace | undefined {
  const remote = remoteOf(ctx);
  if (remote === undefined) return undefined;
  try {
    const namespace = (remote as Record<string, unknown>)[USAGE_NAMESPACE];
    return typeof namespace === "object" && namespace !== null ? (namespace as UsageNamespace) : undefined;
  } catch {
    // 未注入 / 代理拒绝 / 服务已卸载 —— 一律按「还没挂上」处理。
    return undefined;
  }
}

/**
 * 保存字段到设置文档。
 *
 * 写的是 describe 时**命中的行名**（`row`，不是核心命名空间）：宿主设置服务按 profile 条目 id
 * 寻址（`SettingsForms.write` 找 `row.options.id === ns`），而 opencode 的条目 id
 * （`opencode-go`）与核心命名空间（`llm-opencode-go`）不同 —— 用 `ns` 写会落到一个不存在
 * 的条目上，保存必然失败。修订号做并发围栏。
 * @param ctx - 客户端上下文。
 * @param row - 宿主上的设置行名（`describeVendorSnapshots` 快照里的 `row`）。
 * @param fields - 要写的字段。
 * @param revision - 读取时拿到的修订号。
 * @returns `undefined` 表示写入成功；否则是宿主给出的可读失败原因（调用方显示给用户，
 *   不静默 —— 用户以为保存成功而实际没有，比报错更糟）。
 */
export async function saveSettings(
  ctx: ClientSeamContext,
  row: string,
  fields: readonly { key: string; value: unknown }[],
  revision: number,
): Promise<string | undefined> {
  /*
   * 同 `discoverVendors`：`ctx.remote` 是服务代理，读未注入的成员会抛 —— 这里包住，
   * 把「拿不到设置服务」变成一句可读的失败原因而不是一次渲染崩溃。
   */
  let settings: RemoteSettings | undefined;
  try {
    const remote = remoteOf(ctx);
    const candidate = remote === undefined ? undefined : (remote as { settings?: unknown }).settings;
    settings = typeof candidate === "object" && candidate !== null ? (candidate as RemoteSettings) : undefined;
  } catch {
    settings = undefined;
  }
  if (settings === undefined || typeof settings.mutate !== "function") return "the host settings service is unavailable";
  if (fields.length === 0) return undefined;
  const ops = fields.map((field) => ({ op: "set" as const, path: [field.key], value: field.value }));
  let result: unknown;
  try {
    result = await settings.mutate(row, ops, revision);
  } catch (error) {
    return errorMessageOf(error);
  }
  // 宿主契约：宿主侧失败**不 reject**，而是 resolve 成 `{ ok: false, error }`。
  // 不拆信封就会把一次被拒绝的保存当成成功——用户以为存上了，实际没有，
  // 而草稿刷新即丢。这正是 `saveErrors` 这条状态存在的原因。
  const unwrapped = unwrapRemote(result);
  return unwrapped.ok ? undefined : unwrapped.error;
}
