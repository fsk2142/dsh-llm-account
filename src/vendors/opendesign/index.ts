/**
 * Open Design 入口：一行装配（施工单 §2.8，逐句对照 `opencode/index.ts` 的顺序）。
 *
 * 厂商事实与命名见 `docs/vendors.md`：推理走
 * `amr-link.open-design.ai`（OpenAI Chat Completions，runtime key），额度/账单走
 * `amr-api.open-design.ai`（control key），周期额度（Coding Plan）走本机 `vela`。
 *
 * 与另两行的同构差异（都来自厂商事实，不是偏好）：
 * - **两把密钥**：账号条目有 `apiKeyEnv`（推理）与可选的 `controlKeyEnv`（额度面）；
 *   控制面槽缺省时派生为 `<ref>_CONTROL`（默认账号是 `OPENDESIGN_CONTROL_KEY`）。
 *   `quota` 的密钥解析因此多走一层 {@link opendesignControlRef}。
 * - **工作区**：账号条目的 `workspaceId` 是 vela 周期额度的查询参数；只有旧单账号文档
 *   才兼容顶层回退。没配就不查，也不记失败（`./quota` 的约定）。
 * - **网页登录 = 设备授权**：由官方 `vela login` 完成（`./login`），成功产物
 *   `~/.amr/config.json` 只读导入；找不到 vela 时给 `vela-missing` 的人话原因。
 *
 * `enabled` 门与 `loader/volatile-update` 重判、`session/event` 的回合结束门控、
 * `credentials/reference-updated` 的拒绝记忆清除、`applyUsageRemote` 的远程面发布与
 * `disableSettingsAutoForm` 都与另两行同一套（装配顺序逐句对照 opencode）。
 * @module dsh-llm-account/src/vendors/opendesign/index
 */
import { readImageBytes } from "../../core/image-projection";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { readBoundedJson } from "../../core/bounded-body";
import type { Context } from "@deepseek-ai/cordis";
import type { AdapterRegistrationHandle, LlmAdapter } from "@deepseek-ai/dsh-llm";
import z from "@deepseek-ai/schemastery";

/**
 * 宿主在 volatile 配置被改写后广播这次更新（与另两行同一事件名；类型声明逐字对照
 * `opencode/index.ts` 的补齐声明 —— 本机没有 loader 包，宿主侧不导出这个事件）。
 */
declare module "@deepseek-ai/cordis" {
  interface Events {
    /**
     * volatile 配置被改写。
     * @param paths - 被改写的路径列表（本入口不读它，只用来触发重判）。
     */
    "loader/volatile-update"(paths: readonly (readonly string[])[]): void;
  }
}

import type { AccountState, CredentialPort, ModelRule, QuotaPort, VendorCapabilities } from "../../core/adapter";
import { assignModelsToAccount, CREDENTIAL_REF_PATTERN, globalOrderOfVendor } from "../../core/accounts";
import { normalizeKey } from "../../core/credentials";

import { optionalStep, registerRouteOrExplain } from "../assembly";
import { createAutoContinueSwitch, wireAutoContinue } from "../auto-continue-wiring";
import type { IntentLog } from "../../core/recovery";
import {
  createCredentialsPort,
  createRotationAccess,
  createSettingsIntentStore,
  writeSwitchSettings,
  writeModelRules,
  createSettingsPort,
  disableSettingsAutoForm,
  environmentValue,
  intentLogFor,
  isParsedConfig,
  isRecord,
  markVolatileFields,
  unwrapVolatileConfig,
} from "../assembly";
import type { RotationAccess, PluginConfigSchema, SettingsRowIds } from "../assembly";
import { createOpenDesignAdapter } from "./adapter";
import { DEFAULT_MAX_REQUEST_ITEMS, isValidContextWindow, readContextWindowOverrides } from "./adapter";
import type { OpenDesignAdapterDeps, OpenDesignConfig } from "./adapter";
import {
  OPENDESIGN_DEFAULT_REF,
  OPENDESIGN_SETTINGS_NS,
  createOpenDesignAccounts,
  opendesignAccountSlot,
  opendesignControlRef,
  opendesignWorkspaceId,
} from "./accounts";
import type { OpenDesignAccountInput, OpenDesignAccounts } from "./accounts";
import { DEFAULT_BASE_URL, IDENTITY_ENCODING_HEADER } from "./protocol";
import { DEFAULT_WALLET_BASE_URL, createOpenDesignQuota } from "./quota";
import { applyUsageRemote } from "../usage-remote";
import { createUsagePort } from "../usage-store";
import { isModelIdVisible, normalizeVisibility } from "../../core/catalog";
import { invalidateCatalogCandidates, modelCandidates, registerCatalogSource } from "../model-catalog-registry";
import { SwitchingController } from "../switching";
import { VELA_PREFLIGHT_TIMEOUT_MS, collectVelaRun, createOpenDesignLogin, defaultProfilePath, discoverWorkspaceId, findVelaBinary, spawnOptionsFor } from "./login";

/** 插件名（fiber 名与日志前缀；profile 行 id 由 patch 层给定，是 `opendesign`）。 */
export const name = "llm-opendesign";

/** 本行需要的宿主服务：只声明 `llm`（设置与凭据按需现取，缺席时各自报错/降级）。 */
export const inject = ["llm"];

/** provider 路由 id（施工单 §1，全局约束，不得更改）。 */
export const PROVIDER_ID = "opendesign";

/** 意图日志在设置文档里的隐藏字段（与另两行同一个字段名）。 */
const INTENTS_FIELD = "accountIntents";

/**
 * 设置行候选名（按优先级）：现代宿主按 profile 行 id 建索引，旧宿主用插件自报的命名空间。
 * 行 id 必须排在前面（命中它就说明用户 patch 的那一行正在给本插件供配置）。
 */
const SETTINGS_ROWS: SettingsRowIds = ["opendesign", OPENDESIGN_SETTINGS_NS];

/**
 * 这一行的 Config：全部字段 volatile（改完立即生效、可经设置表单逐路径写入）。
 *
 * 账号条目比另两家多两个可选字段（`controlKeyEnv` 控制面密钥槽、`workspaceId` vela
 * 工作区）；顶层 `walletBase` 与 `workspaceId` 是本行新增的可配置项（客户端
 * 「高级设置」里暴露，`shell.ts` 的卡片声明与这里的字段一一对应）。
 *
 * 类型上显式标成「宿主要求的最小 Config 面」（{@link PluginConfigSchema}）：schemastery
 * 的推断类型会展开出 cosmokit 的 `Dict`，dts 生成器无法为它写出可移植的引用（TS2883）。
 */
export const Config: PluginConfigSchema = z.object(
  markVolatileFields({
    /** `false` 撤下本行的 provider 路由（行仍然挂载、其余产物照旧构造）。 */
    enabled: z.boolean().default(true),
    modelVisibility: z.dict(z.boolean().required()).default({}),
    visibleModels: z.array(z.string()),
    removedModels: z.array(z.string()),
    modelAccountRules: z.array(z.object({ models: z.array(z.string()), account: z.string() })),
    /** 顶层**推理**密钥引用（当前账号）。 */
    apiKeyEnv: z.string().role("credential-ref").default(OPENDESIGN_DEFAULT_REF),
    // 条目形状：`id` / `name` / `apiKeyEnv` 必填，`controlKeyEnv` 与 `workspaceId` 可选。
    // 不写死的上限：账号数上限由账号端口在写入路径上拒绝（`MAX_ACCOUNTS`），schema
    // 拒绝存量文档会让整行起不来。
    accounts: z
      .union([
        z.const(null),
        z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            apiKeyEnv: z.string().role("credential-ref"),
            controlKeyEnv: z.string().role("credential-ref"),
            workspaceId: z.string(),
          }),
        ),
      ])
      .default(null),
    /** 手动排序覆盖；缺省时沿用派生顺序（顶层 `apiKeyEnv` + `accounts[]`）。 */
    accountOrder: z.array(z.string()),
    /**
     * 自动切换开关：关闭后轮换只试当前账号（固定账号；未固定时是顶层默认账号）。
     *
     * **默认 `false`**，与 Command Code 的 `true` 不同 —— Command Code 那边是为了让
     * 旧插件的既有用户零迁移（它一直允许额度耗尽时回落）。本网关没有那个历史包袱，
     * 按「危险能力默认关」的原则留给用户显式打开（与 `autoSwitchModelOnQuota`、
     * 两个自动继续开关同一条纪律）。
     */
    autoSwitch: z.boolean().default(false),
    /** 切换策略：手动顺序（只在耗尽时切）或额度优先。 */
    switchStrategy: z.union(["order", "best-quota", "scheduled"]).default("best-quota"),
    /** 额度优先模式的评估间隔（分钟）；`0` 表示只在当前耗尽时评估。 */
    switchIntervalMinutes: z.number().default(60),
    /** 是否等回合结束再切（默认 `true`，任务进行中不换号）。 */
    switchAtTurnEnd: z.boolean().default(true),
    /**
     * 侧边栏额度卡片开关（规格 §8.1：**默认关闭，关闭时不后台刷新**）。
     * 与另两行同一个字段名、同一个默认值（页面按厂商声明渲染同一个开关）。
     */
    showSidebarQuota: z.boolean().default(false),
    /** 侧边栏额度卡片的刷新间隔（分钟）；缺省 1、下限 1、上限 120（与另两行同一档）。 */
    quotaRefreshMinutes: z.number().step(1).min(1).max(120).default(1),
      /**
       * **额度用尽后是否自动切换模型**。
       *
       * 关着时：账号全被限额拒绝就直接报错，不替用户换模型。
       * 打开后按四级优先（同网关同名 → 跨网关同名 → 同网关异名 → 跨网关异名）随机挑一个，
       * 且**只在该账号已勾选的模型里**。
       */
      autoSwitchModelOnQuota: z.boolean().default(false),
      // 自动继续 / 功能页：**全局**设置，三家 schema 都声明，谁先加载都读到同一个值。（搜索已移除，2026-11-14）
      // 自动重试（2026-10-29 合并）：一个总开关管两件事 —— 请求失败重试、输出截断续写。
      // 原来分成两个开关，界面上并排的复选框反而让人分不清该开哪个。
      autoContinue: z.boolean().default(false),
      /**
       * **旧字段**（v1.4.0 之前拆成两个开关），只为升级兼容保留。
       *
       * zod 的 `z.object` 默认**剥掉未知字段** —— 不在 schema 里声明，`document()`
       * 就读不到它们，兼容代码等于没写。所以这里必须显式声明。
       *
       * 这些字段**不给 default** —— 未提供时就是 `undefined`，与「用户关着」区分得开。
       *
       * 不显示在界面上（`settings-cards.ts` 的 `shared` 列表里没有它们），
       * 只在 `autoContinue` 缺失时作为回退依据：任一为 true 就当作开启。
       * 读侧见 `applyAutoContinue` 调用点的注释。
       */
      autoContinueOnError: z.boolean(),
      autoContinueOnTruncate: z.boolean(),
      autoContinueMaxAttempts: z.number().step(1).min(1).max(20).default(3),
      autoContinueIntervalMs: z.number().step(100).min(500).max(60000).default(2000),
    /** 旧单账号文档的工作区回退（多账号只读各自条目；vela 周期额度用）。 */
    workspaceId: z.string().default(""),
    /** 推理网关基地址（Chat Completions）。 */
    baseURL: z.string().default(DEFAULT_BASE_URL),
    /** 额度/账单基地址（控制面）。 */
    walletBase: z.string().default(DEFAULT_WALLET_BASE_URL),
    requestTimeoutMs: z.number(),
    streamIdleTimeoutMs: z.number(),
    /**
     * 出站 `messages[]` 的条数上限；非正数一律回落到默认值（2026-11-06 修）。
     *
     * 网关对条数有硬上限，**且每个模型不一样**、厂商还会调（2026-11-07 复测：
     * `glm-5.3-flash` 是 1000 条，其余大多数模型 ≥200000；一年前的记录里
     * `deepseek-v4.1-flash` 也是 1000，现在已放宽）。实际生效值是
     * `min(这里的配置, 该模型实测上限)`，所以调大它不会让某个模型被放过。
     * `tools[]` 不额外计数。
     *
     * 而宿主只有 token 概念、没有条数概念 —— 条数不会被提前纳入压缩判定。
     *
     * **为什么写了 `.default()`**：`z.number()` 不写默认值时，设置文档很容易把它落成
     * `0`，而旧语义里 `0` 等于「关闭裁剪」—— 于是这一层静默失效，1001 条时收到
     * `context_length_exceeded`，连压缩请求自己都发不出去。默认值写死在这里，
     * 文档里就不会再出现那个要命的 `0`。
     */
    maxRequestItems: z.number().default(DEFAULT_MAX_REQUEST_ITEMS),
    /**
     * 覆盖宿主计量的**上下文窗口**（全局）；`0`/负数/非整数一律视为未设置。
     *
     * 宿主的自动压缩阈值是 `floor(min(W×0.8, W−O−B))`，`W` 就是这里上报的值。
     * 网关 `metadata` 里 `context_limit`（≈104.8 万，二分实测的真实天花板）与
     * `context_budget`（23~40 万，预算不是能力）语义不同；目录取前者，取错会让阈值
     * 掉一个数量级、会话刚开始就压缩（2026-11-06 事故）。这个字段是**不改代码就能
     * 纠正**的逃生阀。
     */
    contextWindow: z.number(),
    /** 按模型覆盖上下文窗口（键为模型 id）；优先级高于上面的全局值。 */
    contextWindowOverrides: z.dict(z.number()).default({}),
    /**
     * 待清理凭据引用数组。删除账号只**记录**待清理的 ref（推理槽 + 控制面槽），
     * 真正 `credentials.unset` 留给确认该 ref 不再被引用的清理动作。
     */
    credentialCleanupRefs: z.array(z.string().role("credential-ref")),
    // 意图日志的持久化字段：内容是恢复状态，对 schema 不透明（`z.any()` 只做「是数组」
    // 这一层校验，逐条收窄在 `createSettingsIntentStore` 里做）。
    accountIntents: z.array(z.any()).hidden(),
  }),
);

/** 一行的装配产物。宿主忽略 `apply` 的返回值；它存在是为了装配测试与将来取用。 */
export interface OpenDesignBundle {
  readonly providerId: string;
  /** `core` 侧的固定命名空间（不是 profile 行 id）。 */
  readonly settingsNs: string;
  /** 能力声明（规格 §7.3）：宿主公开这套声明，页面据此降级。 */
  readonly capabilities: VendorCapabilities;
  /** 适配器实例（`enabled: false` 时构造但**不**注册到宿主路由）。 */
  readonly adapter: LlmAdapter;
  /** 轮换引擎读取口（账号库状态变了就换引擎）。 */
  readonly rotation: RotationAccess;
  /** 该设置命名空间唯一的意图日志。 */
  readonly intents: IntentLog;
  /**
   * 账号端口。类型是本行**加宽过的**那份（`add` 多收控制面密钥与工作区），
   * 这样装配测试与将来的调用方能看见这两个可选字段；结构上仍然是完整的 `AccountPort`。
   */
  readonly accounts: OpenDesignAccounts;
  readonly credentials: CredentialPort;
  readonly quota: QuotaPort;
}

/**
 * 装一行 Open Design。
 *
 * 只做装配与注册，不做 I/O：请求路径上的读取（配置、凭据、环境）都是按需现取的函数。
 * @param ctx - 宿主插件上下文。
 * @param config - 宿主解析过的 Config，或程序化构造的原始配置（本函数自己过一遍 `Config`）。
 * @returns 装配产物（宿主忽略；装配测试使用）。
 */
export function apply(ctx: Context, config?: unknown): OpenDesignBundle {
  const parsed = parseConfig(config);
  const document = (): Record<string, unknown> => unwrapVolatileConfig(parsed);
  const warn = (message: string): void => {
    ctx.logger.warn(message);
  };

  const settings = createSettingsPort(ctx, OPENDESIGN_SETTINGS_NS, SETTINGS_ROWS);
  const autoContinueSwitch = createAutoContinueSwitch(settings, OPENDESIGN_SETTINGS_NS, document);
  const credentials = createCredentialsPort(ctx);
  const intents = intentLogFor(
    OPENDESIGN_SETTINGS_NS,
    createSettingsIntentStore(settings, OPENDESIGN_SETTINGS_NS, INTENTS_FIELD, warn),
  );

  /**
   * 账号端口外面包一层：**新增账号时自动补上 workspaceId**（需求
   * 「新增账户的时候要自动配置，不能通过你每次修改来配置才可以」）。
   *
   * 为什么必须自动：周期额度（5 小时 / 每周）只来自 `vela billing preflight`，而它需要
   * `workspaceId`。以前只有**网页登录**那条路会探一次工作区；手动填 API Key 添加的账号
   * 永远没有它 → 那部分额度永远不显示，只能靠手改配置。
   *
   * 两条纪律：
   * 1. **已经给了就不动**（`input.workspaceId` 显式优先）；
   * 2. **身份不一致就不写**：`vela team-projects list` 报的是**本机 vela 登录态**的工作区，
   *    把它写给另一个人的账号，后续 preflight 会拿那个工作区查 —— 虽然额度端口还有一道
   *    身份闸门兜着，但**在数据里写错的值本身就是错的**。所以先核对再写。
   *
   * 实现用**原型委托**而不是对象展开：`createOpenDesignAccounts` 返回的是类实例，
   * 方法在原型上，`{ ...base }` 只会拷到自有属性 —— 展开后 `list()` / `remove()` 全没了。
   */
  const accountsBase = createOpenDesignAccounts({ settings, credentials, intents });
  /**
   * 包一层只改写 `add`。
   *
   * 为什么用**实例自有的方法**覆盖，而不是 `{ ...base }` 或 `Object.create`：
   * - `{ ...base }` 只拷自有属性，原型上的方法全部丢失（`list()` / `remove()` 变成 undefined）；
   * - `Object.create(proto, desc)` 造出来的对象**不是这个类的实例**，类里用 `#deps` 私有字段的
   *   方法会抛 `Cannot read private member #deps from an object whose class did not declare it`。
   *
   * 实例自有属性优先于原型方法，且对象身份不变 —— 私有字段照常可用。
   */
  const accounts: OpenDesignAccounts = accountsBase;
  const baseAdd = accountsBase.add.bind(accountsBase);
  (accounts as { add: OpenDesignAccounts["add"] }).add = async (input) => {
    const provided = normalizeKey(input.workspaceId);
    if (provided !== undefined) return await baseAdd(input);
    const discovered = await discoverAccountWorkspace(input);
    return await baseAdd(discovered === undefined ? input : { ...input, workspaceId: discovered });
  };

  /**
   * 给**即将添加的账号**探一次工作区；只有确认是本机 vela 登录态那个人时才返回。
   * @param input - 待添加账号的输入（用它的密钥核对身份）。
   * @returns 工作区 id，或 `undefined`（不写）。
   */
  async function discoverAccountWorkspace(input: OpenDesignAccountInput): Promise<string | undefined> {
    const workspaceId = await discoverWorkspaceId();
    if (workspaceId === undefined) return undefined;
    const accountId = await accountIdentityViaApi(
      normalizeKey(input.controlKey) ?? normalizeKey(input.key),
      normalizeKey(document().walletBase) ?? DEFAULT_WALLET_BASE_URL,
    );
    const velaId = await velaIdentityViaCli();
    // 两侧都读得到且一致才写。读不到就**不写**：宁可这个账号暂时没有周期额度，
    // 也不在数据里留一个可能属于别人的工作区。
    if (accountId === undefined || velaId === undefined || accountId !== velaId) return undefined;
    return workspaceId;
  }
  const rotation = createRotationAccess(() => accountStateOf(document()));

  /**
   * 能力声明（规格 §7.3 的矩阵）：UI 据此隐藏或置灰控件。**唯一来源在宿主侧**，
   * 经远程 `status()` 发布给页面（客户端不各写一份，否则两边迟早不一致）。
   *
   * `quotaShape: "windows"`：本行的窗口带 `used`/`cap`（美元或百分比口径，`./quota`）；
   * `modelVisibilityWrite: "onSave"`：模型勾选经设置保存落库（与 commandcode 同一档）。
   */
  const capabilities: VendorCapabilities = {
    reorder: true,
    // 顶层 `apiKeyEnv` 就是「当前账号」（`select` 写它），与 commandcode 的固定账号同义。
    pin: true,
    browserLogin: true,
    modelAccountRules: true,
    quotaShape: "windows",
    modelVisibilityWrite: "onSave",
    automaticSwitch: true,
  };

  /**
   * 取某账号的工作区：只读账号条目；旧单账号文档的顶层回退由
   * {@link opendesignWorkspaceId} 单独收口。
   *
   * 额度读取**不发现、不写设置**：`vela team-projects list` 反映的是本机单例登录态，
   * 不能证明属于当前账号。新增与网页登录仍会在写入账号条目前逐账号核对身份。
   * @param candidate - 账号 ref。
   * @returns 工作区 id，或 `undefined`（该账号没有可信的工作区）。
   */
  const workspaceFor = async (candidate: string, signal?: AbortSignal): Promise<string | undefined> => {
    signal?.throwIfAborted();
    return opendesignWorkspaceId(document(), candidate);
  };

  /** 额度端口：每次读数都用当时的配置；`snapshot(ref)` 可读指定账号（切换策略用）。 */
  const quota: QuotaPort = {
    async snapshot(accountRef?: string, signal?: AbortSignal) {
      const walletBase = normalizeKey(document().walletBase) ?? DEFAULT_WALLET_BASE_URL;
      const ref = accountRef ?? selectedRefOf(document());
      /** 同一次 snapshot 内共享“密钥 + 类型”，失败诊断不能再次查凭据。 */
      let keyResolution: Promise<{ key?: string; kind: "control" | "inference-only" | "none" }> | undefined;
      const resolveKey = async (
        candidate: string,
        signal?: AbortSignal,
      ): Promise<{ key?: string; kind: "control" | "inference-only" | "none" }> => {
        signal?.throwIfAborted();
        keyResolution ??= (async () => {
          const control = await resolveAccountKey(ctx, credentials, opendesignControlRef(document(), candidate));
          if (control !== undefined) return { key: control, kind: "control" as const };
          const inference = await resolveAccountKey(ctx, credentials, candidate);
          return inference === undefined
            ? { kind: "none" as const }
            : { key: inference, kind: "inference-only" as const };
        })();
        return keyResolution;
      };
      return createOpenDesignQuota({
        ref: () => ref,
        // 控制面密钥：账号声明的槽优先，缺省派生（`<ref>_CONTROL`）；凭据库 → 启动环境。
        //
        // **没有独立控制面密钥时退回推理密钥试一次** —— 早期实测认为两者是同一个 Bearer。
        // 但 2026-10-21 用真实凭据复测：`sk-amr-…`（推理）打控制面一律 **401**，
        // 只有 `vela_ctrl_…`（网页登录产物里的 controlKey）能通。所以这条回退**注定失败**；
        // 它唯一的价值是兼容「宿主哪天让同一把密钥通吃」。真正的诊断由下面的
        // `controlKeyKind` 交给额度端口，让失败文案能说清「你缺的是哪一把」。
        resolveControlKey: async (candidate, signal) => (await resolveKey(candidate, signal)).key,
        /**
         * 告诉额度端口「这次拿到的是不是真正的控制面密钥」。
         *
         * 两种失败对用户的意义完全不同：
         * - 有 `vela_ctrl_…` 但被拒 = 密钥过期/无权限，**重登一次**应该能好；
         * - 只有 `sk-amr_…`（推理密钥回退）= 这个账号**从来没配过控制面密钥**，
         *   重试一百次也没用，必须走一次**网页登录**把这个账号的 `vela_ctrl_…` 导进来。
         *
         * 早先两种都只报「账单接口返回 HTTP 401」，用户看不出该做什么 —— 这正是
         * 「切到某个账号就看不到额度」最难自查的地方。
         */
        controlKeyKind: async (candidate, signal) => (await resolveKey(candidate, signal)).kind,
        workspaceIdOf: (candidate, signal) => workspaceFor(candidate, signal),
        /*
         * **失效标记**：额度读取顺手判「没订阅 + 余额 < $1」，
         * 命中的账号会被轮换引擎永久跳过，不再白打注定 402/403 的请求。
         *
         * 撤标同样走这里 —— 用户充值/订阅后，下一次额度读取就会给出 `dead: false`，
         * 账号自动复活，不需要手动清。
         */
        reportLiveness: (candidate, verdict) => {
          if (!verdict.decided) return;
          if (verdict.dead === true) {
            rotation.current().markDead(candidate);
            return;
          }
          rotation.current().clearDead(candidate);
        },
        fetchImpl: fetch,
        // 控制面 403 时的第二来源：本机 vela 的登录态（真机实测：HTTP 被拒、CLI 能读）。
        summaryFallback: (signal) => velaSummary(signal),
        walletBase,
        preflight: (workspaceId, signal) => velaPreflight(workspaceId, signal),
        // **HTTP 版的周期额度**（2026-10-21 实测发现）：按这个账号自己的控制面密钥鉴权，
        // 返回与 `vela billing preflight` 完全一致的结构。它是多账号额度的正解 ——
        // vela CLI 没有 `--key`，永远只能查本机登录态那一个人的数据。
        preflightHttp: async (workspaceId, controlKey, signal) => {
          const base = normalizeKey(document().walletBase) ?? DEFAULT_WALLET_BASE_URL;
          const requestSignal = signal === undefined ? AbortSignal.timeout(VELA_PREFLIGHT_TIMEOUT_MS) : AbortSignal.any([signal, AbortSignal.timeout(VELA_PREFLIGHT_TIMEOUT_MS)]);
          const response = await fetch(
            `${base.replace(/\/+$/, "")}/workspaces/${encodeURIComponent(workspaceId)}/billing/preflight`,
            {
              headers: { Authorization: `Bearer ${controlKey}`, ...IDENTITY_ENCODING_HEADER },
              signal: requestSignal,
            },
          );
          if (!response.ok) {
            // 404 = 这个厂商版本没有该端点（退回 vela）；401/403 = 密钥问题（同样退回，
            // 让 vela + 身份闸门去判，最后失败项会说清是哪一种）。
            throw new Error(`HTTP 周期额度接口返回 ${response.status}`);
          }
          const payload: unknown = await readBoundedJson(response, 1024 * 1024);
          return payload;
        },
        // **身份闸门**（多账号兼容）：preflight 用的是本机 vela 登录态，不是这个账号的
        // 密钥；两者不是同一人时它返回别人的用量，必须逐次核对再决定采信与否。
        identitiesOf: async (_ref, controlKey, signal) => {
          return identitiesFor(controlKey, normalizeKey(document().walletBase) ?? DEFAULT_WALLET_BASE_URL, signal);
        },
      }).snapshot(ref, signal);
    },
  };

  const switching = new SwitchingController({
    accounts,
    quota,
    rotation,
    document,
    pinnedRef: () => pinnedRefOf(document()),
    warn,
  });

  // 网页登录：vela 设备授权。成功后把 profile 里的三样东西交给装配层落库
  // （同 ref/同标签换密钥，否则新增账号；控制面密钥与工作区跟着新条目走）。
  const login = createOpenDesignLogin({
    storeKey: async (input) => {
      // 登录产物通常只有两把密钥、**没有工作区**（本机实测）。没有工作区就没有周期额度，
      // 所以这里问一次 vela（`team-projects list`）兜底；问不到就照旧按缺省处理。
      const workspaceId = input.workspaceId ?? (await discoverWorkspaceId());
      const views = await accounts.list();
      const existing = views.find((view) => view.ref === input.ref) ?? views.find((view) => view.label === input.label);
      if (existing !== undefined) {
        // 同账号重新登录：刷新推理密钥；控制面密钥如果这次拿到了也一起刷新。
        await credentials.set(existing.ref, input.key);
        if (input.controlKey !== undefined) {
          await credentials.set(opendesignControlRef(document(), existing.ref), input.controlKey);
        }
        // **工作区写进这个账号自己的条目**（2026-10-20 多账号兼容的关键修复）。
        //
        // 旧实现写的是**顶层** `workspaceId`，而顶层是所有账号共用的回退：第二个账号登录后
        // 会把顶层改成它自己的工作区，于是第一个账号（自己没配）回退到顶层，拿到的是
        // **第二个账号的工作区** —— 额度就显示错了人。
        if (workspaceId !== undefined) await accounts.setWorkspace(existing.ref, workspaceId);
        return;
      }
      await accounts.add({
        label: input.label,
        key: input.key,
        ...(input.controlKey === undefined ? {} : { controlKey: input.controlKey }),
        ...(workspaceId === undefined ? {} : { workspaceId }),
      });
    },
  });
  ctx.effect(
    () => () => {
      // 等待授权时卸载插件：后台轮询必须停掉，迟到的成功不能再写凭据。
      void login.cancel();
    },
    "dsh-llm-account: opendesign login port",
  );

  /**
   * **本期没有「备用账号提位」逻辑**（opencode 的 `promoteServed` 那套）。
   *
   * 原因：提位的判定在装配层，但触发点在适配器 —— 适配器要在一次成功流结束后报告
   * 「这次是哪个账号服务的」，而 `./adapter` 的 deps 没有这个回调（本期没实现）。
   * 硬要在这里做只能轮询状态，那是另一种复杂度和另一种时序；留给后续按 opencode 的
   * 同款改动一起补（适配器加一个可选 `promoteServed` 回调即可，装配层不动）。
   */
  const deps: OpenDesignAdapterDeps = {
    config: () => adapterConfigOf(document()),
    // 适配器按请求现取引擎：账号库一改，下一次请求就用新的顺序与固定账号。
    get rotation() {
      return rotation.current();
    },
    quota,
    accounts,
    fetchImpl: fetch,
    resolveStored: (ref) => credentials.resolve(ref),
    resolveEnvironment: (ref) => environmentValue(ctx, ref),
    beforeRequest: (input) => switching.beforeRequest(input),
    // 用量采集：三条 provider 行共用一本台账（见 `usage-store`）。
    usage: createUsagePort(),
    // 限额换模型：候选来自跨厂商注册表（三家各自登记目录读口）。
    fallbackCandidates: () => modelCandidates(),
    // 自动切换模型白名单：每次现读设置，改完即时生效。
    // 空数组 = 不限制（候选退回「模型选择器里开启的那些」）。
    // 额度用尽后是否自动换模型。
    // 关着时账号全被限额拒绝就直接报错，不替用户换。
    autoSwitchModel: () => document()["autoSwitchModelOnQuota"] === true,
    // **图片字节**（2026-10-20）：宿主的 `ImageBlock` 只有 durable ref，字节要从
    // `attachments` 服务取。服务缺席（老宿主 / 未装附件插件）时返回 undefined，
    // 图片随之降级成文字占位 —— 不是静默丢弃。
    //
    // 每次请求现取服务：`ctx.get` 在服务可用之前返回 undefined，而插件可能在附件服务
    // 挂载之前就已加载（与 `resolveAttachments?.()` 的官方写法同一意图）。
    resolveImage: (ref, signal) => readImageBytes(ctx, ref, signal),
    /**
     * 一次请求内最多试几个账号 —— 与 `autoContinueMaxAttempts` 共用同一个上限
     * （2026-10-30 统一）。原来适配器内是硬编码 16，与用户设的次数无关。
     */
    maxTried: () =>
      typeof document()["autoContinueMaxAttempts"] === "number"
        ? (document()["autoContinueMaxAttempts"] as number)
        : undefined,
  };
  const adapter = createOpenDesignAdapter(deps);
  // 登记本家的目录读口：别的行换模型时要在这里找「同名模型」（见 model-catalog-registry）。
  registerCatalogSource({
    provider: "opendesign",
    // 只回报**用户已允许的模型**（listModels 已按可见性过滤），并带上能力信息 ——
    // 换模型时「参数能力接近」要靠上下文窗口与档位数比较。
    //
    // 只含账号里已显示的模型，正是用户要的「从每个账号可选模型中随机切换」：没勾选的模型
    // 不会出现在候选里。
    models: () =>
      adapter.listModels(PROVIDER_ID).then(async (rows) =>
        Promise.all(
          rows.map(async (row) => {
            const meta = await adapter
              .resolveModel(PROVIDER_ID, row.id)
              .then((info) => ({
                ...(info.context?.contextWindow === undefined ? {} : { contextWindow: info.context.contextWindow }),
                ...(info.reasoning?.efforts === undefined ? {} : { effortCount: info.reasoning.efforts.length }),
              }))
              .catch(() => ({}) as { contextWindow?: number; effortCount?: number });
            return { id: row.id, ...meta };
          }),
        ),
      ),
    // 跨厂商换模型的执行入口：别家要换到这家时，由**这家的 adapter** 自己发请求
    // （宿主的路由是固定的，adapter 不能以别家身份发）。
    stream: (options) => adapter.stream(options as Parameters<typeof adapter.stream>[0]),
  /**
   * **现读**这个厂商是否启用（2026-11-04 外部审查 U08）。
   *
   * 必须每次现读，不能写成创建时的布尔快照 —— 否则用户后来禁用也拦不住。
   * 缺省（含非布尔值）读作启用，与 `enabled` 字段的既有语义一致。
   */
  available: () => document().enabled !== false,
  allowsModel: (model) => isModelIdVisible(model, normalizeVisibility(document())),
  });

  /**
   * 当前这次路由注册的句柄；`enabled: false` 时是 `undefined`（行仍然挂载）。
   *
   * 用「释放 + 重新注册」而不是 `handle.replace([])`：与另两行同一形状，也让
   * 撤下与 `ctx.effect` 的释放路径共用同一个句柄。
   */
  let registration: AdapterRegistrationHandle | undefined;
  /** 按**现读**的 `enabled` 校准路由：缺省（含非布尔值）读作启用，只有显式的 `false` 撤下。 */
  const applyRoute = (): void => {
    const enabled = document().enabled !== false;
    if (enabled && registration === undefined) {
      registration = registerRouteOrExplain(ctx, PROVIDER_ID, adapter);
    } else if (!enabled && registration !== undefined) {
      registration();
      registration = undefined;
      ctx.logger.info("llm-opendesign: disabled by configuration; the route and its models are withdrawn");
    }
  };

  applyRoute();
  /*
   * 下面这一段全是**可选**的宿主接缝（2026-11-19 真机故障后逐个兜住）。
   *
   * 用户同事的 opendesign 整家从设置页消失、登录入口只剩另两家 —— 根因是某个
   * `ctx.on(...)` / `applyUsageRemote(...)` 在旧宿主（0.2.2-rc.1）上抛错，异常冒到
   * `apply()`，**整个厂商不加载**。而这些都是附加功能：丢一个不该丢整家。
   *
   * 必须成功的只有上面的 `applyRoute()`（它注册适配器路由）—— 那个失败就该让这一行
   * 明确报错，而不是被吞掉。
   */
  optionalStep("opendesign", "volatile-update 订阅", () =>
    // volatile 变更不重跑 `apply`，所以 `enabled` 的后续改写靠这个接缝重判（与另两行同一事件名）。
    ctx.on("loader/volatile-update", () => {
      // 设置变了，候选缓存必须作废：否则「取消勾选/删账号/撤销凭据」后
      // 60 秒内仍会把已不可用的模型当作切换目标（审查 U11）。
      invalidateCatalogCandidates();
      autoContinueSwitch.refresh();
      applyRoute();
    }),
  );
  optionalStep("opendesign", "session/event 订阅", () =>
    // 回合结束是「等任务结束后再切换」的门控。实测 0.2.1-rc.2：事件名 `session/event`，
    // 参数是 `(session, event)`，`event.type === "turn/end"`；类型里还没声明，故窄化后调用。
    (ctx.on as (event: string, listener: (...args: unknown[]) => void) => () => void)("session/event", (...args) =>
      switching.noteHostEvent(...args),
    ),
  );
  ctx.effect(
    () => () => {
      registration?.();
      registration = undefined;
    },
    "dsh-llm-account: opendesign provider route",
  );

  optionalStep("opendesign", "凭据变更订阅", () =>
    // Ruling 23：用户补上密钥后该账号必须能重新参与轮换（凭据引用名与账号 ref 同一套标识空间）。
    ctx.on("credentials/reference-updated", (ref) => {
      rotation.clearCredentialRejection(ref);
    }),
  );

  optionalStep("opendesign", "用量远程面", () =>
    // 把生效账号 / 切换通知 / 每账号额度摘要发布成远程面（客户端页面与侧边栏卡片的数据源）。
    applyUsageRemote(ctx, {
      vendor: PROVIDER_ID,
      rotation,
      accounts,
      quota,
      pinnedRef: () => pinnedRefOf(document()),
      quotaRef: () => selectedRefOf(document()),
      capabilities,
      // 网页登录端口（设备授权）：账户卡片的登录入口经远程调用它。
      login,
      // 设置页的模型勾选：未过滤的完整目录。
      // 刷新按钮的落点：**必须 fresh**（绕过目录缓存）。TTL 内点刷新若拿缓存，
      // 界面上就是「点了没反应」。
      models: () => adapter.catalogModels(true),
      switchState: () => switching.snapshot(),
      switchNow: () => switching.switchNow(),
      accountOrder: () => {
        const order = document().accountOrder;
        return Array.isArray(order) ? order.filter((key): key is string => typeof key === "string") : [];
      },
      setAccountOrder: async (order) => {
        await accounts.setOrder?.(order);
      },
      setSwitchSettings: (input) => writeSwitchSettings(settings, OPENDESIGN_SETTINGS_NS, input),
      modelRules: () => modelRulesOf(document()),
      setAccountModels: (ref, models) =>
        writeModelRules(settings, OPENDESIGN_SETTINGS_NS, (current) => assignModelsToAccount(modelRulesOf(current), ref, models)),
    }),
  );

  optionalStep("opendesign", "关闭自动生成设置表单", () =>
    // 关掉宿主自动生成的设置表单，否则它会和统一页面并排出现（与另两行同一处置）。
    disableSettingsAutoForm(ctx, OPENDESIGN_SETTINGS_NS),
  );

  /* 自动继续：本家也要接（2026-11-12 此前只有 commandcode 接了，另两家开关形同虚设）。 */
  wireAutoContinue(
    ctx,
    () => ({
      enabled: autoContinueSwitch.enabled(),
      maxAttempts: typeof document()["autoContinueMaxAttempts"] === "number" ? (document()["autoContinueMaxAttempts"] as number) : 3,
      intervalMs: typeof document()["autoContinueIntervalMs"] === "number" ? (document()["autoContinueIntervalMs"] as number) : 2000,
    }),
    "opendesign",
  );
  return {
    providerId: PROVIDER_ID,
    settingsNs: OPENDESIGN_SETTINGS_NS,
    capabilities,
    adapter,
    rotation,
    intents,
    accounts,
    credentials,
    quota,
  };
}

/**
 * 解析入口收到的配置。
 *
 * 宿主交给 `apply` 的是**已解析**的 Config（volatile 引用就是解析产物），重复解析会把活引用
 * 当成普通值；程序化构造（装配测试）是普通值，必须自己过一遍 `Config`。
 * @param config - `apply` 收到的原始配置。
 * @returns 字段表（可能是 volatile 引用，也可能是普通值）。
 */
function parseConfig(config: unknown): Record<string, unknown> {
  if (isParsedConfig(config)) return config;
  const parsed: unknown = Config(config as Parameters<typeof Config>[0]);
  return isRecord(parsed) ? parsed : {};
}

/**
 * 入口配置 → 适配器配置。
 *
 * 只有一处改名：文档字段是 `baseURL`（用户文档里就是它），适配器接口叫 `apiBase`。
 * 模型可见性原样交给适配器（形状不可信，适配器自己收窄）。
 */
function adapterConfigOf(document: Record<string, unknown>): OpenDesignConfig {
  const baseURL = normalizeKey(document.baseURL);
  const apiBase = normalizeKey(document.apiBase);
  const requestTimeoutMs = positiveNumber(document.requestTimeoutMs);
  const streamIdleTimeoutMs = positiveNumber(document.streamIdleTimeoutMs);
  const defaultMaxTokens = positiveNumber(document.defaultMaxTokens);
  /**
   * 条数上限**只接受正数**（2026-11-06 修：`0` 不再等于「关闭裁剪」）。
   *
   * 旧实现用 `nonNegativeNumber`，把设置文档里的 `0` 原样传下去；适配器那边再把 `0`
   * 解释成「不裁剪」。两层都默认「用户是故意的」，结果为一次真实的整轮失败买了单
   * （1002 > 1000，连压缩请求自己都发不出去）。
   *
   * 现在非正数一律当作**没设**，由适配器回落到 `DEFAULT_MAX_REQUEST_ITEMS`。
   * 想要更宽的上限（别家网关实测 3000）就写一个正数。
   */
  const maxRequestItems = positiveNumber(document.maxRequestItems);
  /**
   * 上下文窗口覆盖：全局值必须是**正整数秒**……不，是合法窗口（1 ~ 1000 万的安全整数）；
   * 按模型那张表由适配器再清洗一遍（`readContextWindowOverrides`），这里只做形状传递 ——
   * 两层校验是故意的：设置文档可能被手改，程序化装配也可能绕过 schema。
   */
  const contextWindow = isValidContextWindow(document.contextWindow) ? document.contextWindow : undefined;
  const contextWindowOverrides = readContextWindowOverrides(document.contextWindowOverrides);
  const modelVisibility = booleanMap(document.modelVisibility);
  const visibleModels = stringList(document.visibleModels);
  return {
    // `apiBase` 是本包自己的字段名（组合层可直接用）；用户文档里的 `baseURL` 优先于它。
    ...(apiBase === undefined ? {} : { apiBase }),
    ...(baseURL === undefined ? {} : { apiBase: baseURL }),
    ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }),
    ...(streamIdleTimeoutMs === undefined ? {} : { streamIdleTimeoutMs }),
    ...(defaultMaxTokens === undefined ? {} : { defaultMaxTokens }),
    ...(maxRequestItems === undefined ? {} : { maxRequestItems }),
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(contextWindowOverrides === undefined ? {} : { contextWindowOverrides }),
    ...(modelVisibility === undefined ? {} : { modelVisibility }),
    ...(visibleModels === undefined ? {} : { visibleModels }),
  };
}

/** 读一个正有限数（缺省/0/负数/NaN 读作缺省，避免把坏配置变成「立即超时」）。 */

/** 读一个正有限数（缺省/0/负数/NaN 读作缺省，避免把坏配置变成「立即超时」）。 */
function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** 读一个字符串数组；非数组读作缺省，空数组保留（表示显式清空）。 */
function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
}

/** 读一个 id → 布尔 的映射；非对象读作缺省，一个合法项都没有时也读作缺省。 */
function booleanMap(value: unknown): Record<string, boolean> | undefined {
  if (!isRecord(value)) return undefined;
  const map: Record<string, boolean> = {};
  for (const [key, flag] of Object.entries(value)) {
    if (typeof flag === "boolean") map[key] = flag;
  }
  return Object.keys(map).length === 0 ? undefined : map;
}

/** 按模型分配规则；形状不可信时逐条收窄。 */
function modelRulesOf(document: Record<string, unknown>): ModelRule[] {
  const raw = document.modelAccountRules;
  if (!Array.isArray(raw)) return [];
  const rules: ModelRule[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const models = Array.isArray(item.models)
      ? item.models.filter((model): model is string => typeof model === "string" && model.trim() !== "")
      : undefined;
    const account = normalizeKey(item.account);
    if (models === undefined || models.length === 0 || account === undefined) continue;
    rules.push({ models, account });
  }
  return rules;
}

/** 账号库状态：顺序、按模型规则与固定账号（`autoSwitch: false` 时候选集只剩当前账号）。 */
function accountStateOf(document: Record<string, unknown>): AccountState {
  const slot = opendesignAccountSlot(document);
  return {
    order: document.autoSwitch === false ? [slot.ref] : orderOf(document),
    rules: modelRulesOf(document),
    pinned: slot.pinned,
  };
}

/** 顶层当前账号的 ref：`apiKeyEnv` 是合法引用名时就是它，否则是内置默认名。 */
function defaultRefOf(document: Record<string, unknown>): string {
  return opendesignAccountSlot(document).ref;
}

/** `accounts[].apiKeyEnv` 里合法的凭据引用名（合法名才可能是凭据槽；其余条目本期不支持）。 */
function accountRefsOf(document: Record<string, unknown>): string[] {
  const accounts = document.accounts;
  if (!Array.isArray(accounts)) return [];
  const refs: string[] = [];
  for (const item of accounts) {
    if (!isRecord(item)) continue;
    const ref = normalizeKey(item.apiKeyEnv);
    if (ref !== undefined && CREDENTIAL_REF_PATTERN.test(ref)) refs.push(ref);
  }
  return refs;
}

/**
 * 轮换顺序 = 顶层当前账号 + `accounts` 条目（按文档顺序，去重保留第一次出现）。
 *
 * 顶层 `apiKeyEnv` **必须**进顺序：少了它，只配了顶层密钥的存量用户会让
 * `RotationEngine.pick` 返回 `undefined`，适配器直接报 MISSING_CREDENTIAL。
 */
function orderOf(document: Record<string, unknown>): string[] {
  const derived: string[] = [];
  const seen = new Set<string>();
  for (const ref of [defaultRefOf(document), ...accountRefsOf(document)]) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    derived.push(ref);
  }
  return globalOrderOfVendor(derived, document.accountOrder, PROVIDER_ID);
}

/**
 * 固定账号：顶层 `apiKeyEnv` 是合法引用名时就是它（`select` 写它，`move` 也把新队首写进去）；
 * 字段缺失/空串/非法引用名一律读作自动轮换（判定在账号端口里，两边同一份答案）。
 * @param document - 现读的设置文档。
 * @returns 固定账号的 ref，或 `null`（自动轮换）。
 */
function pinnedRefOf(document: Record<string, unknown>): string | null {
  return opendesignAccountSlot(document).pinned;
}

/** 额度读数报告的账号：固定账号优先，否则顺序里的第一个（下一个请求会用的那个）。 */
function selectedRefOf(document: Record<string, unknown>): string | undefined {
  return pinnedRefOf(document) ?? orderOf(document)[0];
}

/**
 * 解析某个账号这一读要用的密钥：按 `stored → environment` 挑第一把。
 *
 * Open Design 没有 auth.json 兜底（设计 §4.2 的差异表）：密钥只来自凭据库或启动环境。
 * @param ctx - 插件上下文（读启动环境）。
 * @param credentials - 凭据端口。
 * @param ref - 目标账号的凭据引用名（调用方已把控制面槽解析好）。
 * @returns 可用的密钥，或 `undefined`。
 */
async function resolveAccountKey(ctx: Context, credentials: CredentialPort, ref: string): Promise<string | undefined> {
  const stored = await credentials.resolve(ref);
  if (stored !== undefined) return stored;
  return environmentValue(ctx, ref);
}

/** 启动 vela：三条读取路径共用 login.ts 的 Windows npm shim 兼容规则。 */
function spawnVela(command: string, args: readonly string[]): ReturnType<typeof spawn> {
  const { command: executable, options } = spawnOptionsFor(command);
  return spawn(executable, [...args], options as Parameters<typeof spawn>[2]);
}

/**
 * vela 周期额度查询（Coding Plan）：`vela billing preflight --workspace-id <id> --format json`。
 *
 * 只在这个账号配了 `workspaceId` 时被调用（`./quota` 的门）；本机找不到 vela 时抛错，
 * 由额度端口记成一句人话失败 —— 用户配了工作区却查不到，必须让他知道原因，而不是
 * 静悄悄地少一个窗口。
 * @param workspaceId - 该账号的工作区 id。
 * @returns preflight 的 JSON 负载；输出不是对象时读作「没有数据」。
 */
async function velaPreflight(workspaceId: string, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  // 工作区 id 来自设置/登录产物（用户可改）。它是命令行参数，`--`/空格这类值会被 vela 的
  // 参数解析器当成开关（参数注入）；只接受厂商实际使用的字符集，且不能以 `-` 开头
  // （否则 `--help` 也能过字符集）。
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(workspaceId)) {
    throw new Error("工作区 id 形状不对（只允许字母、数字、下划线与连字符，且不能以连字符开头）");
  }
  const vela = findVelaBinary();
  if (vela === undefined) {
    throw new Error("本机找不到 vela：安装 Open Design 桌面端，或设置 VELA_BIN 指向 vela 可执行文件");
  }
  let child: ReturnType<typeof spawn>;
  try {
    child = spawnVela(vela, ["billing", "preflight", "--workspace-id", workspaceId, "--format", "json"]);
  } catch (error) {
    throw new Error(`启动 vela 失败：${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    const run = await collectVelaRun(child, VELA_PREFLIGHT_TIMEOUT_MS, signal);
    if (run.aborted) throw new Error("额度读取已取消");
    if (run.code !== 0) throw new Error(`vela billing preflight 失败（退出码 ${run.code ?? "unknown"}）`);
    const parsed: unknown = JSON.parse(run.stdout);
    return isRecord(parsed) ? parsed : undefined;
  } catch (error) {
    // 输出不是 JSON 时给一句准确的（JSON.parse 抛 SyntaxError，消息对用户没有意义）。
    if (error instanceof SyntaxError) throw new Error("vela billing preflight 的输出不是 JSON");
    throw error;
  }
}

/**
 * 核对「这个账号」与「本机 vela 登录态」是不是同一个人（多账号兼容的身份闸门）。
 *
 * 为什么必须核对（「一个网关多个账户」）：
 *
 * 1. `vela billing preflight` **没有 `--key` 参数** —— 它永远用本机 vela 登录态那份身份
 *    去查额度。所以网关下挂了第二个人的账号时，采信它就是**显示别人的用量**。
 * 2. `~/.amr/config.json` 是**单例文件**（只有 `profiles.prod`）：第二个账号走网页登录会
 *    **覆盖**第一个。于是「vela 登录态 = 最后一次登录的账号」是常态，不能假设它等于当前账号。
 *
 * 两条身份来源：
 * - 账号侧：用它自己的控制面密钥查 `GET /me` 的 `id`；
 * - vela 侧：`vela whoami` 的输出里有 `ID: <id>`（实测第二行）。
 *
 * 任一读不到就缺字段，由调用方判成「不采信」—— 宁可没有这档数字，
 * 也不显示一个可能属于别人的数字。
 * @param key - 该账号的控制面密钥（装配层解析好传进来）。
 * @param base - 控制面基地址。
 * @returns 两侧的身份 id；任一缺失时对应字段为 `undefined`。
 */
async function identitiesFor(
  key: string | undefined,
  base: string,
  signal?: AbortSignal,
): Promise<{ account?: string; vela?: string } | undefined> {
  const [account, vela] = await Promise.all([
    accountIdentityViaApi(key, base, signal),
    velaIdentityViaCli(signal),
  ]);
  if (account === undefined && vela === undefined) return undefined;
  return {
    ...(account === undefined ? {} : { account }),
    ...(vela === undefined ? {} : { vela }),
  };
}

/**
 * 账号自己的控制面身份：`GET /me` 的 `id`。失败读作「不知道」。
 * @param key - 该账号的控制面密钥（由装配层解析好传进来）。
 * @param base - 控制面基地址。
 * @returns 身份 id，或 `undefined`。
 */
/** `GET /me` 身份缓存（按 base + key 哈希索引，避免在内存键里保留明文密钥，带 5 分钟 TTL 与上限）。 */
const ACCOUNT_IDENTITY_CACHE_LIMIT = 32;
const accountIdentityCache = new Map<string, { at: number; id: string }>();

function rememberAccountIdentity(cacheKey: string, id: string): void {
  accountIdentityCache.delete(cacheKey);
  accountIdentityCache.set(cacheKey, { at: Date.now(), id });
  while (accountIdentityCache.size > ACCOUNT_IDENTITY_CACHE_LIMIT) {
    const oldest = accountIdentityCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    accountIdentityCache.delete(oldest);
  }
}

async function accountIdentityViaApi(key: string | undefined, base: string, signal?: AbortSignal): Promise<string | undefined> {
  if (key === undefined || key === "") return undefined;
  const normalizedBase = base.replace(/\/+$/, "");
  const keyHash = createHash("sha256").update(key).digest("hex");
  const cacheKey = `${normalizedBase}\n${keyHash}`;
  const cached = accountIdentityCache.get(cacheKey);
  if (cached !== undefined && Date.now() - cached.at < VELA_WHOAMI_TTL_MS) {
    return cached.id;
  }
  try {
    return await sharedVela(`me\n${cacheKey}`, async (sharedSignal) => {
      const requestSignal = AbortSignal.any([sharedSignal, AbortSignal.timeout(VELA_PREFLIGHT_TIMEOUT_MS)]);
      const response = await fetch(`${normalizedBase}/me`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: requestSignal,
      });
      if (!response.ok) return undefined;
      const payload: unknown = await readBoundedJson(response, 256 * 1024);
      const id = isRecord(payload) ? normalizeKey(payload.id) : undefined;
      if (id !== undefined) rememberAccountIdentity(cacheKey, id);
      return id;
    }, signal);
  } catch {
    return undefined;
  }
}

/** 读取 `~/.amr/config.json` 的文件指纹（`mtimeMs:size`）；文件不存在时返回 `undefined`。 */
async function velaProfileStamp(): Promise<string | undefined> {
  try {
    const info = await stat(defaultProfilePath());
    return `${info.mtimeMs}:${info.size}`;
  } catch {
    return undefined;
  }
}

/** `vela whoami` 按 CLI 路径 + 登录态文件指纹缓存（带 5 分钟 TTL，避免会话吊销后长期复用）。 */
const VELA_WHOAMI_TTL_MS = 5 * 60_000;
let velaWhoamiCache: { key: string; at: number; id: string } | undefined;

/** `vela billing summary` 短 TTL + 单飞缓存，按 CLI 路径与登录态指纹自动失效。 */
const VELA_SUMMARY_TTL_MS = 30_000;
let velaSummaryCache: { key: string; at: number; value: unknown } | undefined;

interface VelaSharedFlight {
  controller: AbortController;
  waiters: number;
  settled: boolean;
  promise: Promise<unknown>;
}

/** CLI 读取共享飞：子进程只归共享 controller，调用方取消仅退出自己的等待。 */
const velaSharedFlights = new Map<string, VelaSharedFlight>();

async function sharedVela<T>(
  key: string,
  start: (signal: AbortSignal) => Promise<T>,
  callerSignal?: AbortSignal,
): Promise<T> {
  callerSignal?.throwIfAborted();
  let shared = velaSharedFlights.get(key);
  if (shared === undefined) {
    const controller = new AbortController();
    const entry: VelaSharedFlight = {
      controller,
      waiters: 0,
      settled: false,
      promise: undefined as unknown as Promise<unknown>,
    };
    const promise = Promise.resolve()
      .then(() => start(controller.signal))
      .finally(() => {
        entry.settled = true;
      });
    void promise.catch(() => {});
    entry.promise = promise;
    shared = entry;
    velaSharedFlights.set(key, shared);
  }
  shared.waiters += 1;
  const flight = shared;
  let onAbort: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    if (callerSignal === undefined) return;
    onAbort = (): void => reject(callerSignal.reason ?? new Error("vela read cancelled"));
    callerSignal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    if (callerSignal?.aborted === true) throw callerSignal.reason ?? new Error("vela read cancelled");
    return await Promise.race([flight.promise as Promise<T>, cancelled]);
  } finally {
    if (onAbort !== undefined) callerSignal?.removeEventListener("abort", onAbort);
    flight.waiters -= 1;
    if (flight.waiters === 0 && velaSharedFlights.get(key) === flight) {
      velaSharedFlights.delete(key);
      if (!flight.settled) flight.controller.abort(new Error("all vela readers left"));
    }
  }
}

/** 本机 vela 登录态的身份：`vela whoami` 输出里 `ID: <id>` 那一行。失败读作「不知道」。 */
async function velaIdentityViaCli(signal?: AbortSignal): Promise<string | undefined> {
  signal?.throwIfAborted();
  const vela = findVelaBinary();
  if (vela === undefined) return undefined;
  const stamp = await velaProfileStamp();
  const key = `${vela}\n${stamp ?? ""}`;
  if (stamp !== undefined && velaWhoamiCache?.key === key && Date.now() - velaWhoamiCache.at < VELA_WHOAMI_TTL_MS) {
    return velaWhoamiCache.id;
  }
  try {
    // 子命令前缀隔离：避免与 `velaSummary` 共用 `velaSharedFlights` 时发生键碰撞。
    return await sharedVela(`whoami\n${key}`, async (sharedSignal) => {
      const child = spawnVela(vela, ["whoami"]);
      const run = await collectVelaRun(child, VELA_PREFLIGHT_TIMEOUT_MS, sharedSignal);
      if (run.aborted || run.code !== 0) return undefined;
      // 实测输出形如两行：第一行是邮箱，第二行是 `ID: <id>`。
      const matched = /^ID:\s*(\S+)\s*$/m.exec(run.stdout);
      const id = matched === null ? undefined : normalizeKey(matched[1]);
      // 失败不缓存：瞬时 spawn/退出错误不能把身份闸门永久锁在「不知道」。
      if (stamp !== undefined && id !== undefined) velaWhoamiCache = { key, at: Date.now(), id };
      return id;
    }, signal);
  } catch {
    return undefined;
  }
}

/**
 * vela 的账单摘要（`vela billing summary --format json`）：套餐、换算率与订阅周期。
 *
 * 为什么需要：控制面的 `GET /billing/summary` 在本机对 runtimeKey / controlKey 都回 403，
 * 而同一份数据 CLI 能拿到。没有这条回退，界面上的套餐行永远是空的（实际情况「套餐信息也没有」）。
 * 失败一律读作「没有数据」：这是**附加**来源，不能把额度读取整块拖垮。
 * @returns 摘要负载；找不到 vela / 非零退出 / 输出不是 JSON 时为 `undefined`。
 */
async function velaSummary(signal?: AbortSignal): Promise<unknown | undefined> {
  signal?.throwIfAborted();
  const vela = findVelaBinary();
  if (vela === undefined) return undefined;
  const stamp = await velaProfileStamp();
  const key = `${vela}\n${stamp ?? ""}`;
  if (velaSummaryCache?.key === key && Date.now() - velaSummaryCache.at < VELA_SUMMARY_TTL_MS) {
    return velaSummaryCache.value;
  }
  try {
    // 子命令前缀隔离：避免与 `velaIdentityViaCli` 共用 `velaSharedFlights` 时发生键碰撞。
    return await sharedVela(`summary\n${key}`, async (sharedSignal) => {
      let child: ReturnType<typeof spawn>;
      try {
        child = spawnVela(vela, ["billing", "summary", "--format", "json"]);
      } catch {
        return undefined;
      }
      const run = await collectVelaRun(child, VELA_PREFLIGHT_TIMEOUT_MS, sharedSignal);
      if (run.aborted || run.code !== 0) return undefined;
      const parsed: unknown = JSON.parse(run.stdout);
      if (!isRecord(parsed)) return undefined;
      velaSummaryCache = { key, at: Date.now(), value: parsed };
      return parsed;
    }, signal);
  } catch {
    return undefined;
  }
}
