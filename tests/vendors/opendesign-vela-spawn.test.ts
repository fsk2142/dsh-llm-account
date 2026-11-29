/**
 * Open Design 入口的三条 vela 读取路径必须复用 login.ts 的 Windows spawn 规则。
 *
 * 这里只 mock 进程边界（node:child_process）与 login.ts 的二进制解析/输出收集；仍从
 * `apply().quota.snapshot()` 走真实装配与额度端口，依次触发 whoami、billing summary 和
 * billing preflight，直接观察最终交给 `spawn` 的命令与参数。
 */
import type { Context } from "@deepseek-ai/cordis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as opendesign from "../../src/vendors/opendesign/index";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  findVelaBinary: vi.fn(),
  collectVelaRun: vi.fn(),
}));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: mocks.spawn };
});

vi.mock("../../src/vendors/opendesign/login", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/vendors/opendesign/login")>();
  return {
    ...actual,
    defaultProfilePath: () => "C:\\dsh-no-profile\\config.json",
    findVelaBinary: mocks.findVelaBinary,
    collectVelaRun: mocks.collectVelaRun,
  };
});

type SpawnCall = [command: string, args: readonly string[], options: Record<string, unknown>];

function recordedSpawns(): SpawnCall[] {
  return mocks.spawn.mock.calls as SpawnCall[];
}

/** 最小假宿主：额度读取只需要 llm 路由、logger、凭据服务与可释放的订阅。 */
function fakeHost(credentials: unknown): Context {
  const host = {
    llm: { registerAdapter: () => () => undefined },
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined },
    get: (name: string) => (name === "credentials" ? credentials : undefined),
    on: () => () => undefined,
    effect: (execute: () => unknown) => {
      execute();
      return () => undefined;
    },
  };
  return host as unknown as Context;
}

/** 装配一个具有控制面密钥与工作区的账号；后续 snapshot 会走完整额度链路。 */
function applyWithWorkspace(): ReturnType<typeof opendesign.apply> {
  const credentials = {
    resolve: async (ref: string) =>
      ref === "OPENDESIGN_CONTROL_KEY" ? { value: "ctrl-test", source: "test" } : undefined,
    describe: async () => ({ configured: true, writable: true }),
    set: async () => undefined,
    unset: async () => undefined,
  };
  return opendesign.apply(fakeHost(credentials), opendesign.Config({ workspaceId: "ws-1" }));
}

function completed(stdout: string): { code: number; stdout: string; stderr: string; aborted: boolean } {
  return { code: 0, stdout, stderr: "", aborted: false };
}

const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
const piped = { stdio: ["ignore", "pipe", "pipe"], windowsHide: true } as const;
const shellPiped = { ...piped, shell: true, windowsVerbatimArguments: true } as const;

beforeEach(() => {
  mocks.spawn.mockReset();
  mocks.findVelaBinary.mockReset();
  mocks.collectVelaRun.mockReset();
  mocks.findVelaBinary.mockReturnValue("vela");
  mocks.spawn.mockImplementation((_command: string, args: readonly string[]) => ({ args: [...args] }));
  mocks.collectVelaRun.mockImplementation(async (child: { args: readonly string[] }) => {
    if (child.args[0] === "whoami") return completed("person@example.test\nID: same-user\n");
    if (child.args[1] === "summary") return completed(JSON.stringify({ membershipTier: "go" }));
    if (child.args[1] === "preflight") return completed(JSON.stringify({ codingPlan: { tier: "go", windows: [] } }));
    throw new Error(`unexpected vela invocation: ${child.args.join(" ")}`);
  });

  // 账单摘要与 HTTP 周期额度都失败，强制 quota 端口走身份闸门 + 两条 vela 回退。
  vi.stubGlobal(
    "fetch",
    (async (input: unknown) => {
      const url = String(input);
      if (url.endsWith("/billing/summary")) return new Response("{}", { status: 403 });
      if (url.endsWith("/me")) return new Response(JSON.stringify({ id: "same-user" }), { status: 200 });
      if (url.includes("/billing/preflight")) return new Response("{}", { status: 404 });
      throw new Error(`unexpected HTTP request: ${url}`);
    }) as typeof fetch,
  );
});

afterEach(() => {
  Object.defineProperty(process, "platform", originalPlatform);
  vi.unstubAllGlobals();
});

const platformCases = [
  {
    label: "Windows npm vela.cmd",
    platform: "win32",
    command: "C:\\Program Files\\nodejs\\vela.cmd",
    expectedCommand: '"C:\\Program Files\\nodejs\\vela.cmd"',
    shell: true,
  },
  {
    label: "Windows npm vela.bat",
    platform: "win32",
    command: "C:\\npm\\vela.bat",
    expectedCommand: '"C:\\npm\\vela.bat"',
    shell: true,
  },
  {
    label: "Windows npm 无扩展名 shim",
    platform: "win32",
    command: "C:\\npm\\vela",
    expectedCommand: '"C:\\npm\\vela"',
    shell: true,
  },
  {
    label: "Windows 原生 vela.exe",
    platform: "win32",
    command: "C:\\Open Design\\vela.exe",
    expectedCommand: "C:\\Open Design\\vela.exe",
    shell: false,
  },
  {
    label: "POSIX vela",
    platform: "linux",
    command: "/usr/local/bin/vela",
    expectedCommand: "/usr/local/bin/vela",
    shell: false,
  },
] as const;

describe("Open Design 入口复用 vela spawnOptionsFor", () => {
  it.each(platformCases)("$label：三条读取路径使用相同的平台正确参数", async ({ platform, command, expectedCommand, shell }) => {
    Object.defineProperty(process, "platform", { value: platform, configurable: true, enumerable: true });
    mocks.findVelaBinary.mockReturnValue(command);

    const snapshot = await applyWithWorkspace().quota.snapshot("OPENDESIGN_API_KEY");

    expect(snapshot.plan).toMatchObject({ id: "go" });
    expect(snapshot.failures).toEqual([]);
    const expectedOptions = shell ? shellPiped : piped;
    expect(recordedSpawns()).toEqual([
      [expectedCommand, ["whoami"], expectedOptions],
      [expectedCommand, ["billing", "summary", "--format", "json"], expectedOptions],
      [expectedCommand, ["billing", "preflight", "--workspace-id", "ws-1", "--format", "json"], expectedOptions],
    ]);
  });

  it("并发调用取消各自等待，不 abort 共享 vela 子进程", async () => {
    Object.defineProperty(process, "platform", { value: "win32", configurable: true, enumerable: true });
    mocks.findVelaBinary.mockReturnValue("C:\\npm\\vela.cmd");
    const releases: (() => void)[] = [];
    mocks.collectVelaRun.mockImplementation((child: { args: readonly string[] }, _timeout: number, signal: AbortSignal) => {
      if (child.args[1] === "preflight") {
        return Promise.resolve(completed(JSON.stringify({ codingPlan: { tier: "go", windows: [] } })));
      }
      const output = child.args[0] === "whoami"
        ? "person@example.test\nID: same-user\n"
        : JSON.stringify({ membershipTier: "go" });
      return new Promise((resolve) => {
        let released = false;
        const release = (): void => {
          if (released) return;
          released = true;
          signal.removeEventListener("abort", onAbort);
          releases.splice(releases.indexOf(release), 1);
          resolve(completed(output));
        };
        const onAbort = (): void => {
          if (released) return;
          released = true;
          releases.splice(releases.indexOf(release), 1);
          resolve({ code: null, stdout: "", stderr: "", aborted: true });
        };
        releases.push(release);
        signal.addEventListener("abort", onAbort, { once: true });
      });
    });

    const bundle = applyWithWorkspace();
    const first = new AbortController();
    const second = new AbortController();
    const firstRead = bundle.quota.snapshot("OPENDESIGN_API_KEY", first.signal);
    void firstRead.catch(() => undefined);
    const secondRead = bundle.quota.snapshot("OPENDESIGN_API_KEY", second.signal);
    await vi.waitFor(() => expect(mocks.collectVelaRun).toHaveBeenCalledTimes(1));
    const sharedWhoamiSignal = mocks.collectVelaRun.mock.calls[0]![2] as AbortSignal;

    first.abort(new Error("first caller left"));
    expect(sharedWhoamiSignal.aborted, "一个调用方取消不能 kill 共享子进程").toBe(false);
    for (const release of [...releases]) release();
    await vi.waitFor(() => expect(mocks.collectVelaRun).toHaveBeenCalledTimes(2));
    for (const release of [...releases]) release();
    const [, snapshot] = await Promise.all([firstRead.catch(() => undefined), secondRead]);
    expect(snapshot.plan).toMatchObject({ id: "go" });
    expect(mocks.spawn).toHaveBeenCalledTimes(3);
  });

  it("whoami 与 summary 并发时不会共用同一单飞 Promise", async () => {
    Object.defineProperty(process, "platform", { value: "win32", configurable: true, enumerable: true });
    mocks.findVelaBinary.mockReturnValue("C:\\npm\\vela-flight.cmd");
    let releaseSummary: (() => void) | undefined;
    mocks.collectVelaRun.mockImplementation((child: { args: readonly string[] }) => {
      if (child.args[0] === "whoami") return Promise.resolve(completed("person@example.test\nID: same-user\n"));
      if (child.args[1] === "summary") {
        return new Promise((resolve) => {
          releaseSummary = () => resolve(completed(JSON.stringify({ membershipTier: "go" })));
        });
      }
      return Promise.resolve(completed(JSON.stringify({ codingPlan: { tier: "go", windows: [] } })));
    });

    const bundle = applyWithWorkspace();
    const first = bundle.quota.snapshot("OPENDESIGN_API_KEY");
    void first.catch(() => undefined);
    await vi.waitFor(() =>
      expect(mocks.collectVelaRun.mock.calls.some((call) => (call[0] as { args: string[] }).args[1] === "summary")).toBe(true),
    );

    const second = bundle.quota.snapshot("OPENDESIGN_API_KEY");
    void second.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseSummary?.();
    await Promise.all([first.catch(() => undefined), second.catch(() => undefined)]);

    const whoamiCalls = mocks.collectVelaRun.mock.calls.filter((call) => (call[0] as { args: string[] }).args[0] === "whoami");
    expect(whoamiCalls, "summary 的单飞结果不能被 whoami 复用").toHaveLength(2);
  });

  it("preflight 同步 spawn 抛错时收敛为可诊断失败，不拒绝整个 snapshot", async () => {
    Object.defineProperty(process, "platform", { value: "win32", configurable: true, enumerable: true });
    mocks.findVelaBinary.mockReturnValue("C:\\npm\\vela-preflight.cmd");
    mocks.spawn.mockImplementation((_command: string, args: readonly string[]) => {
      if (args[1] === "preflight") throw new Error("spawn EINVAL");
      return { args: [...args] };
    });

    const snapshot = await applyWithWorkspace().quota.snapshot("OPENDESIGN_API_KEY");

    expect(snapshot.plan).toMatchObject({ id: "go" });
    expect(snapshot.failures).toHaveLength(1);
    expect(snapshot.failures[0]).toContain("周期额度查询失败：启动 vela 失败：spawn EINVAL");
    expect(mocks.collectVelaRun).toHaveBeenCalledTimes(2);
  });
});
