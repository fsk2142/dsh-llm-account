/**
 * Task 3 测试：宿主侧「账号中心」远程命名空间。
 *
 * 这一层把 Task 2 的生效账号/切换通知与两个厂商的账号、额度端口合成一个远程面，供客户端
 * （Task 4+ 的统一页面与侧边栏卡片）读取。
 *
 * **接缝状态（2026-10-24 更正）**：这里原本写着「接缝未验证」。那已经过时 ——
 * `ctx.typert.register(contribution)` 的形状逐字取自本机已装的
 * `@mars-sea/dsh-commandcode-provider/lib/index.js:8965-8976`，且用量面板与账户卡片
 * 在真机上一直正常取数。
 *
 * 测试用**真** cordis `Context`（服务构造需要真的 Service 基类），只在 `typert` 与厂商端口上
 * 放假件；`inject` 回调是异步的，所以 mount 之后要让出一个微任务。
 */
import { Context } from "@deepseek-ai/cordis";
import { expect, it, vi } from "vitest";

import type { AccountPort, AccountState, AccountView, LoginPort, QuotaSnapshot, VendorCapabilities, VendorId } from "../../src/core/adapter";
import { RotationEngine } from "../../src/core/switching/rotation";
import type { RotationAccess } from "../../src/vendors/assembly";
import { sharedUsageLedger } from "../../src/vendors/usage-store";
import {
  applyUsageRemote,
  LlmAccountUsageService,
  USAGE_NAMESPACE,
  USAGE_PACKAGE,
  USAGE_SERVICE_KEY,
  quotaWithTimeout,
  type UsageVendorDeps,
} from "../../src/vendors/usage-remote";

/** 两个账号：`a` 是固定账号（也是额度读数的账号），`b` 是另一个。 */
const VIEWS: AccountView[] = [
  { ref: "a", label: "Account A", configured: true, active: true },
  { ref: "b", label: "Account B", configured: true, active: false },
];

/** 一份额度读数：刻意只给 `used`/`cap`，不给 `percent` —— 「缺失字段不得编造」的观测点。 */
const SNAPSHOT: QuotaSnapshot = {
  plan: { id: "individual-goat", name: "GOAT", status: "active", monthlyCredits: 70 },
  windows: [{ key: "5h", used: 10, cap: 100, resetAt: 1_700_000_000_000 }],
  failures: [],
};

/** 引擎读取口：本任务只需要「现取引擎」，不需要重建。 */
function rotationAccessOf(engine: RotationEngine): RotationAccess {
  return {
    current: () => engine,
    clearCredentialRejection: (ref: string) => engine.clearCredentialRejection(ref),
  };
}

/** Command Code 的能力矩阵（规格 §7.3；与入口里的声明一致）。 */
const COMMANDCODE_CAPABILITIES: VendorCapabilities = {
  reorder: false,
  pin: true,
  browserLogin: true,
  modelAccountRules: true,
  quotaShape: "windows",
  modelVisibilityWrite: "onSave",
  automaticSwitch: true,
};

/** 假账号端口：`list` 给出固定视图，写操作只记录调用（不碰设置/凭据）。 */
function fakeAccounts(views: AccountView[] = VIEWS): {
  port: AccountPort;
  calls: { method: string; args: unknown[] }[];
} {
  const calls: { method: string; args: unknown[] }[] = [];
  const record =
    (method: string) =>
    (...args: unknown[]): void => {
      calls.push({ method, args });
    };
  const port: AccountPort = {
    list: async () => views.map((view) => ({ ...view })),
    add: async (input) => {
      calls.push({ method: "add", args: [input] });
      return { ref: "new-ref", label: input.label, configured: input.key !== undefined, active: false };
    },
    rename: async (ref, label) => record("rename")(ref, label),
    replaceKey: async (ref, key) => record("replaceKey")(ref, key),
    remove: async (ref) => record("remove")(ref),
    select: async (ref) => record("select")(ref),
  };
  return { port, calls };
}

/** 一个厂商的读口；未给的字段用上面的缺省夹具。 */
function vendorDeps(options: {
  vendor: VendorId;
  engine?: RotationEngine;
  views?: AccountView[];
  accounts?: AccountPort;
  capabilities?: VendorCapabilities;
  snapshot?: () => Promise<QuotaSnapshot>;
  pinnedRef?: () => string | null;
  quotaRef?: () => string | undefined;
  login?: LoginPort;
}): UsageVendorDeps {
  const engine = options.engine ?? new RotationEngine({ order: ["a", "b"], pinned: null, rules: [] });
  return {
    vendor: options.vendor,
    rotation: rotationAccessOf(engine),
    accounts: options.accounts ?? fakeAccounts(options.views).port,
    quota: { snapshot: options.snapshot ?? (async () => ({ ...SNAPSHOT, windows: [...SNAPSHOT.windows] })) },
    // 能力声明：默认取 commandcode 的矩阵（`reorder: false`、`browserLogin: true`）。
    capabilities: options.capabilities ?? COMMANDCODE_CAPABILITIES,
    pinnedRef: options.pinnedRef ?? (() => "a"),
    quotaRef: options.quotaRef ?? (() => "a"),
    ...(options.login === undefined ? {} : { login: options.login }),
  };
}

/**
 * 假 `ctx.typert`：实现本项目用到的 `register` 与 `remotes.get`，并记下贡献。
 *
 * 2026-10-29 起 `publishInvocations` 靠 `remotes.get` 判定幂等 —— 假件必须镜像这个
 * 查询面，否则「两家只注册一次」那条测试会因为假件查不到而每家都注册。
 */
function fakeTypert(): {
  service: unknown;
  register: ReturnType<typeof vi.fn>;
  contributions: unknown[];
  descriptors: Map<string, unknown>;
} {
  const contributions: unknown[] = [];
  /** 镜像宿主 `RemoteStore` 的描述符表：register 之后 get 能查到。 */
  const descriptors = new Map<string, unknown>();
  const register = vi.fn((contribution: unknown) => {
    contributions.push(contribution);
    const invocations =
      (contribution as { invocations?: readonly { namespace?: string; method?: string }[] }).invocations ?? [];
    for (const item of invocations) {
      if (typeof item.method === "string") descriptors.set(`${item.namespace}/${item.method}`, item);
    }
    return () => Promise.resolve();
  });
  const remotes = {
    get: (endpoint: string) => descriptors.get(endpoint),
    list: () => [...descriptors.values()],
  };
  return { service: { register, remotes }, register, contributions, descriptors };
}

/** 起一个真 Context + 假 typert，按顺序 apply 每个厂商（模拟两个 profile 行）。 */
async function mount(depsList: readonly UsageVendorDeps[]): Promise<{
  ctx: Context;
  typert: ReturnType<typeof fakeTypert>;
  service: LlmAccountUsageService;
}> {
  const ctx = new Context();
  const typert = fakeTypert();
  ctx.provide("typert");
  ctx.set("typert", typert.service);
  for (const deps of depsList) applyUsageRemote(ctx, deps);
  // `ctx.inject` 的回调在服务可用后的下一个宏任务里跑（cordis 的服务广播是异步的）。
  await new Promise((resolve) => setTimeout(resolve, 0));
  const service = ctx.get(USAGE_SERVICE_KEY) as LlmAccountUsageService;
  return { ctx, typert, service };
}

it("服务注册到固定键与命名空间，并登记三个远程方法", async () => {
  const { service, typert } = await mount([vendorDeps({ vendor: "commandcode" })]);

  expect(service).toBeInstanceOf(LlmAccountUsageService);
  // 基类盖的 typert 绑定：Gateway 每次派发都校验它。
  expect(service.typertRemote.serviceKey).toBe(USAGE_SERVICE_KEY);
  expect(service.typertRemote.namespace).toBe(USAGE_NAMESPACE);

  expect(typert.register).toHaveBeenCalledTimes(1);
  const contribution = typert.contributions[0] as {
    package: string;
    face: string;
    invocations: { id: string; service: string; namespace: string; method: string }[];
  };
  expect(contribution.package).toBe(USAGE_PACKAGE);
  expect(contribution.face).toBe("host");
  expect(contribution.invocations.map((entry) => entry.method)).toEqual([
    "status",
    "accounts",
    "switches",
    "installedVersion",
    "models",
    "addAccount",
    "renameAccount",
    "restoreAccountName",
    "replaceKey",
    "removeAccount",
    "selectAccount",
    "moveAccount",
    "setAutoSwitch",
    "switchNow",
    "setAccountOrder",
    "setSwitchSettings",
    "setAccountModels",
    "loginBegin",
    "loginStatus",
    "loginCancel",
    "usageReport",
    "usageLastUsed",
    "usageClear",
    "usageExportCsv",
  ]);
  // 每个描述符都声明自己属于哪个服务与命名空间（旧插件同一形状）。
  for (const entry of contribution.invocations) {
    expect(entry.service).toBe(USAGE_SERVICE_KEY);
    expect(entry.namespace).toBe(USAGE_NAMESPACE);
    expect(entry.id.startsWith(`${USAGE_PACKAGE}#`)).toBe(true);
  }
});

it("两个 profile 行共享同一个服务实例，描述符只注册一次，两家都能读", async () => {
  const { typert, service } = await mount([
    vendorDeps({ vendor: "commandcode" }),
    vendorDeps({ vendor: "dsh-opencode-go" }),
  ]);

  // 第二次 apply 复用已有实例：否则同名 cordis 服务会撞车，描述符也会重复登记。
  expect(typert.register).toHaveBeenCalledTimes(1);
  await expect(service.status("commandcode")).resolves.toMatchObject({ vendor: "commandcode" });
  await expect(service.status("dsh-opencode-go")).resolves.toMatchObject({ vendor: "dsh-opencode-go" });
});

it("状态写操作会使在途 status 失效，新读取不再复用旧结果", async () => {
  let releaseFirst: ((views: AccountView[]) => void) | undefined;
  const list = vi.fn()
    .mockImplementationOnce(() => new Promise<AccountView[]>((resolve) => { releaseFirst = resolve; }))
    .mockImplementation(async () => VIEWS.map((view) => ({ ...view })));
  const accounts: AccountPort = { ...fakeAccounts().port, list };
  const deps = {
    ...vendorDeps({ vendor: "commandcode", accounts }),
    setAccountModels: async () => undefined,
  };
  const { service } = await mount([deps]);

  const oldRead = service.status("commandcode");
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  await service.setAccountModels("commandcode", "a", ["m1"]);
  const fresh = await service.status("commandcode");
  expect(fresh.accounts.map((account) => account.ref)).toEqual(["a", "b"]);
  expect(list).toHaveBeenCalledTimes(2);

  releaseFirst?.([VIEWS[0]!]);
  await oldRead;
});

it("status() 给出生效账号与固定账号；没有请求时生效账号缺省（不编造）", async () => {
  const engine = new RotationEngine({ order: ["a", "b"], pinned: "a", rules: [] });
  const { service } = await mount([vendorDeps({ vendor: "commandcode", engine, pinnedRef: () => "a" })]);

  const before = await service.status("commandcode");
  expect(before.pinned).toBe("a");
  expect(before.effective).toBeUndefined();
  expect(before.accounts.map((row) => row.effective)).toEqual([false, false]);

  engine.pick({ model: "m", tried: new Set() }); // 选中 a
  const after = await service.status("commandcode");
  expect(after.effective?.ref).toBe("a");
  expect(after.accounts.map((row) => row.effective)).toEqual([true, false]);
  // 「是否固定」只有一处来源（status.pinned）：页面拿 ref 比对，不在行上再写一遍。
  expect(after.pinned).toBe("a");
});

it("每个已配置账号都读一次额度，缺失字段不进摘要", async () => {
  const engine = new RotationEngine({ order: ["a", "b"], pinned: "a", rules: [] });
  engine.pick({ model: "m", tried: new Set() }); // 生效账号 a
  const { service } = await mount([vendorDeps({ vendor: "commandcode", engine })]);

  const status = await service.status("commandcode");
  const [first, second] = status.accounts;

  expect(first!.quota?.plan).toEqual({ id: "individual-goat", name: "GOAT", status: "active", monthlyCredits: 70 });
  expect(first!.quota?.windows).toEqual([{ key: "5h", used: 10, cap: 100, resetAt: 1_700_000_000_000 }]);
  expect("percent" in (first!.quota!.windows[0] ?? {})).toBe(false);
  // 两个账号都各自读到额度，而不是只给当前账号。
  expect(second!.quota?.plan?.id).toBe("individual-goat");
  // 摘要是**拷出去**的（不是宿主对象的引用）：改摘要不能改到端口的读数上。
  expect(first!.quota?.plan).not.toBe(SNAPSHOT.plan);
});

it("额度读取失败只记在 failures 里，不产出任何摘要", async () => {
  const { service } = await mount([
    vendorDeps({
      vendor: "commandcode",
      snapshot: async () => {
        throw new Error("quota endpoint down");
      },
    }),
  ]);

  const status = await service.status("commandcode");
  expect(status.accounts.every((row) => row.quota === undefined)).toBe(true);
  expect(status.failures).toHaveLength(status.accounts.length);
  expect(status.failures[0]).toContain("commandcode");
  expect(status.failures[0]).toContain("quota");
});

it("额度失败项写账号名称，不写内部 ref（这一行直接显示在用量面板上）", async () => {
  const { service } = await mount([
    vendorDeps({
      vendor: "commandcode",
      snapshot: async () => {
        throw new Error("quota endpoint down");
      },
    }),
  ]);

  const status = await service.status("commandcode");
  expect(status.failures).toContain('quota: commandcode "Account A" read failed (quota endpoint down)');
  expect(status.failures).toContain('quota: commandcode "Account B" read failed (quota endpoint down)');
  // 内部 ref（"a" / "b"）不出现在消息里：旧写法把它印在界面上，像调试输出。
  expect(status.failures.some((item) => /commandcode [ab] read/.test(item))).toBe(false);
});

/**
 * ## 账号级失败粒度（2026-11-10 修问题 ③）
 *
 * 旧数据形状只有厂商级的 `failures`，客户端无法区分：
 *
 * - **整家挂了** → 这份读数一个账号都不可信；
 * - **只是某个账号超时** → 读到的那些仍然可信。
 *
 * 于是 `completeReading` 把两种都判成「不完整」，一家只要有一个账号抖动，整家的
 * 缓存就不更新。用户看到的正是「刷新时读不到就整个不显示」。
 *
 * 现在每个**读失败的账号**会进 `quotaUnread`，客户端据此按账号粒度判定。
 */
it("**只失败的账号进 `quotaUnread`**，读到的账号不受连坐", async () => {
  const { service } = await mount([
    vendorDeps({
      vendor: "commandcode",
      // Account A 正常、Account B 抛错 —— 模拟「两个账号里一个网络抖了一下」。
      snapshot: async (ref?: string) => {
        if (ref === "b") throw new Error("fetch failed");
        return { ...SNAPSHOT, windows: [...SNAPSHOT.windows] };
      },
    }),
  ]);

  const status = await service.status("commandcode");
  expect(status.quotaUnread, "只有读不到的那个账号被标出来").toEqual(["b"]);
  // 读到的那一个照常有额度。
  expect(status.accounts.find((row) => row.ref === "a")?.quota?.windows).toHaveLength(1);
  expect(status.accounts.find((row) => row.ref === "b")?.quota).toBeUndefined();
  // 厂商级的提示照旧保留（界面那一行原因不变）。
  expect(status.failures).toContain('quota: commandcode "Account B" read failed (fetch failed)');
});

it("全部账号都读到时**不带** `quotaUnread`（正常路径的载荷不变）", async () => {
  const { service } = await mount([vendorDeps({ vendor: "commandcode" })]);
  const status = await service.status("commandcode");
  expect(status.quotaUnread).toBeUndefined();
});

it("**额度读取超时后不重试**（2026-10-22 改，见 bug 审查 MEDIUM-1）", async () => {
  /**
   * 旧行为：超时后重试一次，第二次成功就不记失败。
   *
   * **为什么不重试**：超时后 `quotaWithTimeout` 会 abort 底层请求；即使老端口不合作，
   * 再重试也会让失败路径上出现新的 snapshot。额度面板是旁路读数，晚一拍看到数字
   * 没有代价，而并发刷新踩踏会真的让某个账号的凭据暂时失效。
   *
   * 取舍：额度面板是旁路读数，晚一拍看到数字没有代价；并发刷新踩踏会真的让某个账号
   * 的凭据暂时失效。所以宁可如实报一次超时，让用户点刷新。
   */
  let calls = 0;
  const { service } = await mount([
    vendorDeps({
      vendor: "commandcode",
      snapshot: async () => {
        calls += 1;
        // 永远不 resolve：模拟上游慢到超时。
        return new Promise<QuotaSnapshot>(() => {});
      },
    }),
  ]);

  vi.useFakeTimers();
  try {
    const pending = service.status("commandcode");
    await vi.advanceTimersByTimeAsync(30_000);
    const status = await pending;
    // 每个已配置账号各读**一次**（不重试），全部记为超时失败。
    // 这个 fake 配了 2 个账号 —— 断言「次数 = 账号数」而不是写死 3。
    expect(calls, "每个账号只读一次，不在超时后再发").toBe(2);
    expect(status.failures.length, "超时如实记进 failures").toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});

it("**额度读取超时会 abort 底层请求，而不是只丢弃 Promise**", async () => {
  let captured: AbortSignal | undefined;
  const quota = {
    snapshot: async (_ref?: string, signal?: AbortSignal): Promise<QuotaSnapshot> => {
      captured = signal;
      return new Promise<QuotaSnapshot>(() => {});
    },
  };
  vi.useFakeTimers();
  try {
    const pending = quotaWithTimeout(quota as never, "a");
    const assertion = expect(pending).rejects.toThrow("timeout after 30000ms");
    await vi.advanceTimersByTimeAsync(30_000);
    await assertion;
    expect(captured?.aborted, "超时必须把取消信号传给额度端口").toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("端口明确失败（非超时）不重试：同样的错误再试一次必然同样失败", async () => {
  const snapshot = vi.fn(async (): Promise<QuotaSnapshot> => {
    throw new Error("no usable API key");
  });
  const { service } = await mount([vendorDeps({ vendor: "commandcode", snapshot })]);

  const status = await service.status("commandcode");
  // 两个账号各一次，没有重试（确定性失败重试无意义，只会让界面多等）。
  expect(snapshot).toHaveBeenCalledTimes(2);
  expect(status.failures).toHaveLength(2);
  expect(status.failures[0]).toContain("no usable API key");
});

it("拒绝/冷却随账号行发布，并带上重置时刻", async () => {
  const engine = new RotationEngine({ order: ["a", "b"], pinned: null, rules: [] });
  // resetAt 必须在**未来**：引擎读取时会惰性清掉已过期的条目，用过去时刻等于什么都没记。
  const resetAt = Date.now() + 60_000;
  engine.markRejected("a", { kind: "quota", message: "exhausted", resetAt });
  const { service } = await mount([vendorDeps({ vendor: "commandcode", engine })]);

  const status = await service.status("commandcode");
  expect(status.accounts[0]!.rejection).toEqual({ kind: "quota", until: resetAt });
  expect(status.accounts[1]!.rejection).toBeUndefined();
});

it("switches() 按时间倒序并标注厂商；status() 给出最近一条", async () => {
  let now = 1_000;
  const engine = new RotationEngine({ order: ["a", "b"], pinned: null, rules: [], now: () => now });
  engine.pick({ model: "m", tried: new Set() }); // a
  now = 2_000;
  engine.markRejected("a", { kind: "quota", message: "exhausted" });
  engine.pick({ model: "m", tried: new Set(["a"]) }); // b，切换 1
  now = 3_000;
  engine.noteManualSwitch("a"); // 切换 2

  const { service } = await mount([vendorDeps({ vendor: "commandcode", engine })]);

  const records = await service.switches("commandcode");
  expect(records.map((record) => [record.fromRef, record.toRef, record.reason, record.vendor])).toEqual([
    ["b", "a", "manual", "commandcode"],
    ["a", "b", "quota", "commandcode"],
  ]);
  expect((await service.status("commandcode")).switch).toMatchObject({ fromRef: "b", toRef: "a", reason: "manual" });
});

it("accounts() 直接给出账号行（页面账户卡片的数据源）", async () => {
  const { service } = await mount([vendorDeps({ vendor: "commandcode" })]);
  await expect(service.accounts("commandcode")).resolves.toEqual([
    { ref: "a", label: "Account A", configured: true, active: true },
    { ref: "b", label: "Account B", configured: true, active: false },
  ]);
});

it("未知厂商报明确错误，而不是静默返回空结果", async () => {
  const { service } = await mount([vendorDeps({ vendor: "commandcode" })]);
  await expect(service.status("nope" as VendorId)).rejects.toThrow(/nope/);
});

it("额度按每个账号分别读取，不再只挂在当前账号上", async () => {
  const engine = new RotationEngine({ order: ["a", "b"], pinned: null, rules: [] });
  engine.markRejected("a", { kind: "quota", message: "exhausted" });
  engine.pick({ model: "m", tried: new Set(["a"]) }); // 生效账号 b
  const { service } = await mount([vendorDeps({ vendor: "commandcode", engine, quotaRef: () => "a" })]);

  const status = await service.status("commandcode");
  expect(status.effective?.ref).toBe("b");
  expect(status.accounts[0]!.quota?.plan?.name).toBe("GOAT");
  expect(status.accounts[1]!.quota?.plan?.name).toBe("GOAT");
});

it("没有在跑的账号库（引擎为空）时 status 仍可用，只是没有生效账号", async () => {
  const engine = new RotationEngine({ order: [], pinned: null, rules: [] } satisfies AccountState);
  const { service } = await mount([vendorDeps({ vendor: "commandcode", engine, views: [], quotaRef: () => undefined })]);
  const status = await service.status("commandcode");
  expect(status.accounts).toEqual([]);
  expect(status.effective).toBeUndefined();
});

// —— Task 5：账号操作与网页登录（账户卡片要用的写路径）——

it("账号操作转发到该厂商的账号端口（参数原样，不自行加工）", async () => {
  const accounts = fakeAccounts();
  const { service } = await mount([vendorDeps({ vendor: "commandcode", accounts: accounts.port })]);

  await expect(service.addAccount("commandcode", { label: "work", key: "sk-new" })).resolves.toMatchObject({
    ref: "new-ref",
    label: "work",
  });
  await service.renameAccount("commandcode", "a", "renamed");
  await service.replaceKey("commandcode", "a", "sk-rotated");
  await service.removeAccount("commandcode", "b");
  await service.selectAccount("commandcode", "b");
  await service.selectAccount("commandcode", null);

  expect(accounts.calls).toEqual([
    { method: "add", args: [{ label: "work", key: "sk-new" }] },
    { method: "rename", args: ["a", "renamed"] },
    { method: "replaceKey", args: ["a", "sk-rotated"] },
    { method: "remove", args: ["b"] },
    { method: "select", args: ["b"] },
    { method: "select", args: [null] },
  ]);
});

it("换密钥只走账号端口：远程面既不回显密钥，也不把它放进任何返回值", async () => {
  const accounts = fakeAccounts();
  const { service } = await mount([vendorDeps({ vendor: "commandcode", accounts: accounts.port })]);

  const result = await service.replaceKey("commandcode", "a", "sk-secret-value");
  expect(result).toBeUndefined();
  // 端口拿到的是明文密钥（它必须交给凭据服务），但远程面的返回里没有它。
  expect(JSON.stringify(result ?? null)).not.toContain("sk-secret-value");
  expect(accounts.calls).toEqual([{ method: "replaceKey", args: ["a", "sk-secret-value"] }]);
});

it("网页登录：有登录端口的厂商可以 begin/status/cancel，没有的厂商给出可读错误", async () => {
  const login: LoginPort = {
    begin: async () => ({ state: "waiting", authUrl: "https://commandcode.ai/studio/auth/cli?x=1" }),
    status: async () => ({ state: "idle" }),
    cancel: async () => undefined,
  };
  const withLogin = await mount([vendorDeps({ vendor: "commandcode", login })]);
  await expect(withLogin.service.loginBegin("commandcode")).resolves.toMatchObject({ state: "waiting" });
  await expect(withLogin.service.loginStatus("commandcode")).resolves.toEqual({ state: "idle" });
  await expect(withLogin.service.loginCancel("commandcode")).resolves.toBeUndefined();

  // opencode 没有网页登录能力：静默无操作会伪装成「登录没反应」，必须吵出来。
  const without = await mount([vendorDeps({ vendor: "dsh-opencode-go" })]);
  await expect(without.service.loginBegin("dsh-opencode-go")).rejects.toThrow(/browser login/);
});

it("排序与 autoSwitch：支持的厂商转发到账号端口，参数原样", async () => {
  const accounts = fakeAccounts();
  const withMove: AccountPort = {
    ...accounts.port,
    move: async (ref, toIndex) => {
      accounts.calls.push({ method: "move", args: [ref, toIndex] });
    },
    setAutoSwitch: async (value) => {
      accounts.calls.push({ method: "setAutoSwitch", args: [value] });
    },
  };
  const { service } = await mount([vendorDeps({ vendor: "dsh-opencode-go", accounts: withMove })]);

  await service.moveAccount("dsh-opencode-go", "b", 0);
  await service.setAutoSwitch("dsh-opencode-go", true);
  expect(accounts.calls).toEqual([
    { method: "move", args: ["b", 0] },
    { method: "setAutoSwitch", args: [true] },
  ]);
});

it("排序与 autoSwitch：端口缺方法的厂商报明确错误（不是静默无操作）", async () => {
  // 这里的假端口刻意不实现这两个可选方法（真实的两家现在都实现了 `setAutoSwitch` —— 设计
  // §6.4.5 共用，commandcode 于 2026-10-17 补齐；`move` 仍然只有 opencode 实现）。
  // 「缺方法时报明确错误」这条路径本身对未来的厂商同样适用，用缺方法的端口锁死。
  const { service } = await mount([vendorDeps({ vendor: "commandcode" })]);
  await expect(service.moveAccount("commandcode", "a", 1)).rejects.toThrow(/reordering/);
  await expect(service.setAutoSwitch("commandcode", true)).rejects.toThrow(/auto-switch/);
});


it("**描述符被撤回后能补注册**（2026-10-29 修 definition-unavailable）", async () => {
    /**
     * 服务实例与描述符是两套独立状态：服务挂在 root 上、描述符随 `typert` 的 ctx
     * 销毁而 withdraw。原来调用方用「服务在不在」当判据，于是服务还在、描述符没了时
     * 永远跳过注册 → 客户端拿到 gateway/definition-unavailable。
     */
    const { ctx, typert } = await mount([vendorDeps({ vendor: "commandcode" })]);
    expect(typert.register, "首次注册").toHaveBeenCalledTimes(1);

    // 模拟宿主撤回描述符（服务实例仍在 root 上）。
    typert.descriptors.clear();

    // 再装配一行（真实场景是另一家 profile 行或同一行重载）。
    applyUsageRemote(ctx, vendorDeps({ vendor: "dsh-opencode-go" }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(typert.register, "缺了就补注册").toHaveBeenCalledTimes(2);
    expect(typert.descriptors.size, "描述符表恢复").toBeGreaterThan(0);

});

it("描述符都在时**不重复注册**（幂等）", async () => {
    const { ctx, typert } = await mount([vendorDeps({ vendor: "commandcode" })]);
    expect(typert.register).toHaveBeenCalledTimes(1);

    applyUsageRemote(ctx, vendorDeps({ vendor: "dsh-opencode-go" }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(typert.register, "不应该再注册").toHaveBeenCalledTimes(1);
  });

it("**旧宿主没有 remotes.get 时也不炸**（退化到直接注册）", async () => {
  /**
   * `remotes.get` 是 2026-10-29 才用来判定幂等的查询面。旧宿主可能没有 ——
   * 那种情况下必须退化成「直接注册」，并且**宿主拒绝重复时只记 warning**，
   * 不能让第二、第三家 profile 行挂掉。
   */
  const ctx = new Context();
  const contributions: unknown[] = [];
  // 只实现 register，**没有** remotes —— 模拟旧宿主。
  const register = vi.fn((contribution: unknown) => {
    if (contributions.length > 0) throw new Error(`typert: Remote package "x" is already registered`);
    contributions.push(contribution);
    return () => Promise.resolve();
  });
  ctx.provide("typert");
  ctx.set("typert", { register });

  const warnings: string[] = [];
  vi.spyOn(ctx.logger, "warn").mockImplementation((message: unknown) => {
    warnings.push(String(message));
  });

  applyUsageRemote(ctx, vendorDeps({ vendor: "commandcode" }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  applyUsageRemote(ctx, vendorDeps({ vendor: "dsh-opencode-go" }));
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(register, "两家都尝试过").toHaveBeenCalledTimes(2);
  expect(contributions, "只有第一次成功").toHaveLength(1);
  expect(warnings.some((line) => line.includes("refused to re-register")), "第二次只记 warning").toBe(true);
  // 服务本身仍然可用（两家读口都登记上了）。
  const service = ctx.get("llmAccountUsage") as { status(v: string): Promise<unknown> };
  expect(service).toBeDefined();
});

it("**30 秒内两次 usageReport 只打一轮上游额度**（P1-P01）", async () => {
  /**
   * `usageReport` 需要每账号的窗口边界来定位「统计周期」，而那份信息来自
   * `status()` —— 后者会对每个已配置账号并发打额度端点。
   *
   * 设置页每 30 秒刷一次报表：不缓存的话，用户只是看着页面不动，也会持续产生
   * `账号数 × 端点` 次上游请求。窗口边界最小 5 小时，30 秒内不可能变。
   */
  let snapshotCalls = 0;
  const deps = vendorDeps({
    vendor: "commandcode",
    views: [{ ref: "a", label: "A", configured: true } as never],
    snapshot: async () => {
      snapshotCalls += 1;
      return { ...SNAPSHOT, windows: [{ key: "fiveHour", used: 3, cap: 10, resetAt: Date.now() + 3_600_000 } as never] };
    },
  });
  const { ctx } = await mount([deps]);
  const service = ctx.get("llmAccountUsage") as { usageReport(w?: string): Promise<unknown> };

  await service.usageReport("today");
  const afterFirst = snapshotCalls;
  expect(afterFirst, "第一次会读上游").toBeGreaterThan(0);

  // 立刻再读一次（模拟 30 秒后的下一次刷新）：应当命中缓存。
  await service.usageReport("today");
  expect(snapshotCalls, "TTL 内不该再打上游").toBe(afterFirst);

  // 再刷几次也一样。
  await service.usageReport("today");
  await service.usageReport("today");
  expect(snapshotCalls, "多次刷新仍只打一轮").toBe(afterFirst);
}, 10_000);

it("**新增账号后缓存立刻失效**（BUG-01）", async () => {
  /**
   * 缓存原来只按 vendor 做键、只在 TTL 到点才更新 —— 新增账号 B 后 60 秒内
   * 报表仍用旧账号清单，B 根本不出现。账号生命期事件必须立刻作废缓存。
   */
  let snapshotCalls = 0;
  const views = [{ ref: "a", label: "A", configured: true } as never];
  const deps = vendorDeps({
    vendor: "commandcode",
    views,
    snapshot: async () => {
      snapshotCalls += 1;
      return { ...SNAPSHOT, windows: [{ key: "fiveHour", used: 3, cap: 10, resetAt: Date.now() + 3_600_000 } as never] };
    },
  });
  const { ctx } = await mount([deps]);
  const service = ctx.get("llmAccountUsage") as {
    usageReport(w?: string): Promise<unknown>;
    addAccount(v: string, i: unknown): Promise<unknown>;
  };

  await service.usageReport("today");
  const afterFirst = snapshotCalls;

  // 新增账号：缓存必须失效，下一次报表要重新读。
  views.push({ ref: "b", label: "B", configured: true } as never);
  await service.addAccount("commandcode", { label: "B", key: "k2" });
  await service.usageReport("today");

  expect(snapshotCalls, "新增账号后必须重新读，不能命中旧缓存").toBeGreaterThan(afterFirst);
}, 10_000);

it("**并发 usageReport 只读一轮上游额度**（窗口提示单飞）", async () => {
  let snapshotCalls = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const deps = vendorDeps({
    vendor: "commandcode",
    views: [{ ref: "a", label: "A", configured: true } as never],
    snapshot: async () => {
      snapshotCalls += 1;
      await gate;
      return { ...SNAPSHOT, windows: [{ key: "fiveHour", used: 3, cap: 10, resetAt: Date.now() + 3_600_000 } as never] };
    },
  });
  const { ctx } = await mount([deps]);
  const service = ctx.get("llmAccountUsage") as { usageReport(w?: string): Promise<unknown> };

  const first = service.usageReport("today");
  const second = service.usageReport("today");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(snapshotCalls, "两个并发报表必须共用同一次窗口读取").toBe(1);
  release();
  await Promise.all([first, second]);
  expect(snapshotCalls).toBe(1);
}, 10_000);

it("**usageLastUsed 只读本地台账与账号清单，不碰额度端点**", async () => {
  let snapshotCalls = 0;
  const deps = vendorDeps({
    vendor: "commandcode",
    views: [{ ref: "a", label: "A", configured: true } as never],
    snapshot: async () => {
      snapshotCalls += 1;
      return SNAPSHOT;
    },
  });
  const { ctx } = await mount([deps]);
  const service = ctx.get("llmAccountUsage") as { usageLastUsed(): Promise<unknown> };
  const ledger = sharedUsageLedger();
  const at = Date.now() + 10_000;
  await ledger.record({ vendor: "commandcode", account: "a", model: "m1", outcome: "success", at });
  await ledger.record({ vendor: "commandcode", account: "deleted", model: "m2", outcome: "success", at: at + 1 });

  await expect(service.usageLastUsed()).resolves.toEqual({ lastUsed: { vendor: "commandcode", account: "a", model: "m1", at } });
  expect(snapshotCalls, "最近使用账号不需要任何额度 HTTP").toBe(0);
}, 10_000);

it("**删除账号后缓存立刻失效**（BUG-01）", async () => {
  let snapshotCalls = 0;
  const views = [{ ref: "a", label: "A", configured: true } as never];
  const deps = vendorDeps({
    vendor: "commandcode",
    views,
    snapshot: async () => {
      snapshotCalls += 1;
      return { ...SNAPSHOT, windows: [{ key: "fiveHour", used: 3, cap: 10, resetAt: Date.now() + 3_600_000 } as never] };
    },
  });
  const { ctx } = await mount([deps]);
  const service = ctx.get("llmAccountUsage") as {
    usageReport(w?: string): Promise<unknown>;
    removeAccount(v: string, r: string): Promise<void>;
  };

  await service.usageReport("today");
  const afterFirst = snapshotCalls;
  await service.removeAccount("commandcode", "a");
  await service.usageReport("today");
  expect(snapshotCalls, "删除账号后必须重新读").toBeGreaterThan(afterFirst);
}, 10_000);

it("**在途读取不会把旧结果写回缓存**（BUG-01 竞态）", async () => {
  /**
   * 失效原来只是 `Map.delete`。若此时正有一个**经过缓存**的读取在途：
   *   T0  usageReport → 缓存 miss → await status(vendor)
   *   T1  新增账号 → invalidate 删缓存 + 代际 +1
   *   T2  T0 返回 → 把不含新账号的旧结果写回缓存
   *
   * 必须走 usageReport()（唯一经过 quotaWindowHintsOf 的入口）；直接调 status()
   * 不经过缓存，测不到这个竞态。
   */
  let snapshotCalls = 0;
  let releaseOld = () => {};
  let releaseNew = () => {};
  let markOldStarted = () => {};
  let markNewStarted = () => {};
  const oldGate = new Promise<void>((resolve) => { releaseOld = resolve; });
  const newGate = new Promise<void>((resolve) => { releaseNew = resolve; });
  const oldStarted = new Promise<void>((resolve) => { markOldStarted = resolve; });
  const newStarted = new Promise<void>((resolve) => { markNewStarted = resolve; });
  const deps = vendorDeps({
    vendor: "commandcode",
    views: [{ ref: "a", label: "A", configured: true } as never],
    snapshot: async () => {
      snapshotCalls += 1;
      const call = snapshotCalls;
      if (call === 1) {
        markOldStarted();
        await oldGate;
      }
      if (call === 2) {
        markNewStarted();
        await newGate;
      }
      return { ...SNAPSHOT, windows: [{ key: "fiveHour", used: 3, cap: 10, resetAt: Date.now() + 3_600_000 } as never] };
    },
  });
  const { ctx } = await mount([deps]);
  const service = ctx.get("llmAccountUsage") as {
    usageReport(w?: string): Promise<unknown>;
    addAccount(v: string, i: unknown): Promise<unknown>;
  };

  const oldFlight = service.usageReport("today");
  await oldStarted;
  await service.addAccount("commandcode", { label: "B", key: "k2" });
  const newFlight = service.usageReport("today");
  await newStarted;
  expect(snapshotCalls, "失效后必须启动新一代读取").toBe(2);

  releaseOld();
  await oldFlight;
  const joinedFlight = service.usageReport("today");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(snapshotCalls, "旧 flight 收尾不能删掉新 flight，后来的报表必须仍合并到新读取").toBe(2);

  releaseNew();
  await Promise.all([newFlight, joinedFlight]);
  await service.usageReport("today");
  expect(snapshotCalls, "新一代成功结果落缓存后，后续报表直接复用").toBe(2);
}, 10_000);
