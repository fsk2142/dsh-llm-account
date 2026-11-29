/**
 * 台账瞬时 I/O 故障恢复（审查项 4）。
 *
 * 只在 fs 边界注入一次性失败，目录创建、文件追加/截断和读取仍走真实实现；
 * 断言最终落盘的数据，而不是 mock 的调用次数。
 */
import { appendFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createUsageLedger } from "../../../src/core/usage/ledger";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    mkdir: vi.fn(actual.mkdir),
    appendFile: vi.fn(actual.appendFile),
    readdir: vi.fn(actual.readdir),
    writeFile: vi.fn(actual.writeFile),
  };
});

/** 每个用例一个真实临时目录。 */
const directories: string[] = [];

/** 造一个临时目录。 */
async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "dsh-usage-recovery-"));
  directories.push(directory);
  return directory;
}

beforeEach(async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  // 清掉一次性失败队列，再恢复真实实现，避免用例之间串扰。
  vi.mocked(mkdir).mockReset().mockImplementation(actual.mkdir);
  vi.mocked(appendFile).mockReset().mockImplementation(actual.appendFile);
  vi.mocked(readdir).mockReset().mockImplementation(actual.readdir);
  vi.mocked(writeFile).mockReset().mockImplementation(actual.writeFile);
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

it("mkdir 瞬时失败后 ready 复位，下一次 record 能落盘并读回", async () => {
  const now = new Date(2026, 10, 29, 12, 0, 0).getTime();
  const ledger = createUsageLedger(await tempDirectory(), () => now);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.mocked(mkdir).mockRejectedValueOnce(new Error("transient mkdir failure"));

  // 第一次记录沿用 record 的策略：告警后吞掉，不把故障抛给调用方。
  await ledger.record({ vendor: "v", account: "first-attempt", outcome: "success" });
  // mkdir 第二次调用恢复真实实现；ready 若仍缓存首次 rejection，这条记录会悄悄丢失。
  await ledger.record({ vendor: "v", account: "retry", outcome: "success" });

  expect(await ledger.read()).toEqual([
    {
      vendor: "v",
      account: "retry",
      at: now,
      outcome: "success",
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      model: "",
    },
  ]);
});

it("clear 的 readdir 瞬时失败会返回错误，但恢复后队列仍可写", async () => {
  const now = new Date(2026, 10, 29, 12, 0, 0).getTime();
  const ledger = createUsageLedger(await tempDirectory(), () => now);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await ledger.record({ vendor: "v", account: "before-clear", outcome: "success", inputTokens: 1 });
  vi.mocked(readdir).mockRejectedValueOnce(new Error("transient readdir failure"));

  await expect(ledger.clear()).rejects.toThrow("transient readdir failure");
  await ledger.record({ vendor: "v", account: "after-clear", outcome: "success", inputTokens: 2 });

  expect((await ledger.read()).map(({ account, inputTokens }) => ({ account, inputTokens }))).toEqual([
    { account: "before-clear", inputTokens: 1 },
    { account: "after-clear", inputTokens: 2 },
  ]);
});

it("clear 部分文件失败后缓存失效，后续读取按真实磁盘状态返回", async () => {
  const day = 86_400_000;
  const now = new Date(2026, 10, 29, 12, 0, 0).getTime();
  const ledger = createUsageLedger(await tempDirectory(), () => now);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await ledger.record({ vendor: "v", account: "day-1", at: now - day, outcome: "success" });
  await ledger.record({ vendor: "v", account: "day-2", at: now, outcome: "success" });
  expect(await ledger.read()).toHaveLength(2); // 预热缓存

  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(writeFile).mockImplementationOnce(actual.writeFile).mockRejectedValueOnce(new Error("second file locked"));
  await expect(ledger.clear()).rejects.toThrow("second file locked");

  // 第一天已清空、第二天仍保留；缓存不能继续显示清空前的两条。
  expect((await ledger.read()).map(({ account }) => account)).toEqual(["day-2"]);
});
it("clear 的 writeFile 瞬时失败会返回错误，但不毒化后续 record", async () => {
  const now = new Date(2026, 10, 29, 12, 0, 0).getTime();
  const ledger = createUsageLedger(await tempDirectory(), () => now);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await ledger.record({ vendor: "v", account: "before-clear", outcome: "success", inputTokens: 1 });
  vi.mocked(writeFile).mockRejectedValueOnce(new Error("transient clear failure"));

  // 调用方必须看到失败（界面才能显示 clearError），但写队列本身要恢复。
  await expect(ledger.clear()).rejects.toThrow("transient clear failure");
  await ledger.record({ vendor: "v", account: "after-clear", outcome: "success", inputTokens: 2 });

  expect((await ledger.read()).map(({ account, inputTokens }) => ({ account, inputTokens }))).toEqual([
    { account: "before-clear", inputTokens: 1 },
    { account: "after-clear", inputTokens: 2 },
  ]);
});
