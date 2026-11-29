/**
 * 共享内核的端口与能力声明：两个厂商适配器实现这些接口，后续任务按这些名字编程。
 *
 * 本文件只放类型与 `supports()` 查询，不做 I/O、不持有状态、不含厂商专属逻辑。
 * @module dsh-llm-account/src/core/adapter
 */
import type { ModelModality } from "@deepseek-ai/dsh-llm";

/**
 * 本包托管的三条 provider 路由 id（`commandcode` 与 `dsh-opencode-go` 是全局约束、
 * 不得更改；`opendesign` 是 2026-10-18 新增的第三家，见 `docs/vendors.md`）。
 */
export type VendorId = "commandcode" | "dsh-opencode-go" | "opendesign";

/** 统一失败分类；厂商原始错误到本分类的映射表放在各自适配器里。 */
export type FailureKind =
  | "quota"
  | "rate-limit"
  | "invalid-credential"
  | "unavailable"
  | "server"
  | "network";

/** 一次拒绝：分类、可选的重置时刻（epoch 毫秒，仅当厂商给出时）、面向用户的说明。 */
export interface Rejection {
  kind: FailureKind;
  resetAt?: number;
  message: string;
}

/**
 * 账号行的展示视图。身份键是凭据引用 ref，不是 key —— 两个账号共用同一个 key
 * 时状态也必须隔离。
 */
export interface AccountView {
  /** 凭据引用名，账号的唯一身份键。 */
  ref: string;
  /** 用户可见名称。 */
  label: string;
  /**
   * 登录时的默认名称。
   *
   * `undefined` = 这个账号没有记录默认名（老数据），此时「恢复默认名称」不可用 ——
   * **不猜**。只有厂商实现了「记录默认名」才会有值。
   */
  defaultLabel?: string;
  /** 背后是否已有可用密钥。 */
  configured: boolean;
  /** 是否为当前选中（固定）账号。 */
  active: boolean;
  /**
   * **已失效**（2026-11-23）：没有有效订阅且可用余额低于 $1，轮换会跳过它。
   *
   * 缺省表示「没有这个结论」（老宿主、或这一读没读到账单摘要）—— 与 `false` 不是
   * 同一件事：`false` 是「读到并确认可用」，缺省是「不知道」。界面只在 `true` 时
   * 显示标签，所以两者都不显示，但数据上必须分得开。
   */
  invalid?: true;
}

/**
 * 「账号还能不能服务请求」的判定结果（厂商端口算出来，轮换引擎执行）。
 *
 * 与 {@link Rejection} 的区别：拒绝是**有时间的**（冷却窗口，过点自动恢复），
 * 这里是**没有时间的**（不充值/不订阅就永远不行），所以引擎会真的把它踢出选号。
 */
export interface LivenessVerdict {
  /** 这次读取有没有得出**明确**结论；`false` 表示数据不足，调用方保留上次结论。 */
  decided: boolean;
  /** `decided` 为 `true` 时的结论：`true` = 已失效。 */
  dead?: boolean;
  /** 给人看的原因（界面直接显示，不翻译）。 */
  reason?: string;
}

/** 按模型绑定账号：一个模型同一时间只属于一个账号。 */
export interface ModelRule {
  models: string[];
  account: string;
}

/** 账号库状态：顺序、按模型规则、固定账号（`null` 表示自动轮换）。 */
export interface AccountState {
  order: string[];
  rules: ModelRule[];
  pinned: string | null;
}

/**
 * 模型可见性的写入时机：改完就写（`immediate`），还是等底部保存条（`onSave`）。
 *
 * 住在能力声明旁边：它描述的是厂商端口的行为，不是某张卡片的实现细节。设置页的字段
 * 控件与容器都从这里取同一个联合，避免两处各写一份字面量后悄悄分叉。
 */
export type ModelsWriteMode = "onSave" | "immediate";

/** 厂商能力声明；UI 依据它隐藏或置灰不可用控件。 */
export interface VendorCapabilities {
  /** 是否支持调整账号顺序。 */
  reorder: boolean;
  /** 是否支持固定账号（透支时允许回落，窗口重置后恢复）。 */
  pin: boolean;
  /** 是否支持本机回环网页登录。 */
  browserLogin: boolean;
  /** 是否支持按模型绑定账号。 */
  modelAccountRules: boolean;
  /** 额度数据的原生形状：窗口集合（used/cap）或百分比。 */
  quotaShape: "windows" | "percent";
  /** 模型可见性的写入时机。 */
  modelVisibilityWrite: ModelsWriteMode;
  /** 额度耗尽时是否允许自动切换账号。 */
  automaticSwitch: boolean;
}

/** 账号库端口。未实现的可选方法由能力声明关闭，UI 对应控件隐藏。 */
export interface AccountPort {
  list(): Promise<AccountView[]>;
  add(input: { label: string; key?: string }): Promise<AccountView>;
  rename(ref: string, label: string): Promise<void>;
  /**
   * 把展示名称恢复成**账号自己记录的默认名**（登录时的邮箱）。
   *
   * 可选：只有实现「记录默认名」的厂商才有（本包目前只有 opendesign）。
   * 没有默认名的账号（该字段上线前建的）调用时**抛错**，不静默 —— 界面本来就不会
   * 显示这个入口，能走到这里说明有人直接调了远程方法。
   */
  restoreDefaultLabel?(ref: string): Promise<void>;
  replaceKey(ref: string, key: string): Promise<void>;
  remove(ref: string): Promise<void>;
  /** `null` 表示回到自动轮换。 */
  select(ref: string | null): Promise<void>;
  move?(ref: string, toIndex: number): Promise<void>;
  /**
   * 写一份**全局**顺序（`vendor:ref` 键；两家共享同一份数组）。
   * 每家只投影自己的账号；旧裸 ref 仍兼容。
   */
  setOrder?(order: readonly string[]): Promise<void>;
  setAutoSwitch?(value: boolean): Promise<void>;
}

/**
 * 凭据端口：按键的引用名解析、写入、移除密钥。
 * 密钥只经此端口进出，永不写入设置文档；空串或纯空白一律视为未配置。
 */
export interface CredentialPort {
  /** 解析一次引用；每操作重新解析，不跨操作缓存。未配置返回 `undefined`。 */
  resolve(ref: string): Promise<string | undefined>;
  /** 写入非空密钥；空值必须拒绝（移除走 {@link CredentialPort.unset}）。 */
  set(ref: string, value: string): Promise<void>;
  /** 移除引用；移除不存在的引用是无操作。 */
  unset(ref: string): Promise<void>;
  /**
   * 一次查询一组引用的配置状态（`AccountView.configured` 的来源）。
   * 空值、纯空白与不存在的引用一律 `configured: false`；调用方按 ref 直接索引结果。
   * @param refs - 要查询的凭据引用名。
   * @returns ref 到配置状态的映射。
   */
  describe(refs: string[]): Promise<Record<string, { configured: boolean; writable?: boolean }>>;
}

/**
 * 额度数字的单位。
 *
 * 目前只有美元一种：Command Code 的额度就是美元口径（旧插件把 `totalCredits` 与两个窗口的
 * `used`/`cap` 一律按 `$` 排版 —— 依据是旧插件产物 `lib/client.js` 里的
 * `formatMoney` 与 `/usage` 面板的渲染，**不记行号**：产物每次构建都会重新编号）。
 * 要加第二种单位，先在这里加成员、再让厂商端口产出它 ——
 * 界面只认这张表，`undefined` 表示厂商没给单位，就按裸数字显示。
 */
export type QuotaUnit = "usd";

/**
 * 归一化后的额度窗口。除 `key` 外全部可选：字段不存在表示「未知」，
 * 绝不允许倒成 0。
 */
export interface QuotaWindow {
  /** 窗口标识（厂商窗口名或归一化后的类别）。 */
  key: string;
  /** 已用量。 */
  used?: number;
  /** 上限。 */
  cap?: number;
  /** 已用百分比。 */
  percent?: number;
  /** 重置时刻（epoch 毫秒）。 */
  resetAt?: number;
  /**
   * `resetAt` 是**估算出来的**，不是厂商公布的事实。
   *
   * 2026-10-20：Command Code 的 `windowLimits` 只给 `used` 与 `cap`，**不给 `resetAt`**，
   * 于是 5 小时/周窗口的重置时间一直是空的。需求「没有提供就给出估算值」，估算依据是
   * 「第一次观测到 `used` 从 0 变正的时刻 + 窗口长度」（见 `core/usage/reset-estimate`）。
   *
   * 这个标记存在的唯一目的：**界面必须把估算值显示成「约」**，绝不能让它看起来像厂商数据
   * —— 一次估算很可能与真实重置差几分钟到几十分钟。
   */
  resetEstimated?: boolean;
  /** 是否已超出。 */
  exceeded?: boolean;
  /**
   * 数字的单位（厂商口径）。缺失表示厂商没给单位，界面按裸数字排版 —— 不替它挑一个。
   */
  unit?: QuotaUnit;
  /**
   * 厂商**明确**声明该窗口不设上限（Command Code 的 `windowLimits.limited: false` + 窗口为
   * `null`；线上实测就是这个形状）。
   *
   * 与「字段缺失」是两件事：缺失是「未知」（照旧什么都不画），这里是「没有上限」这个事实
   * ——UI 上要写成「不限」，否则看起来像丢了两个窗口。
   */
  unlimited?: boolean;
  /**
   * `used` 这个数字是**谁**给的。
   *
   * - 缺省 / `"vendor"`：厂商端点自己报的（权威）；
   * - `"local"`：**本机台账**算出来的（厂商不公布该窗口的美元用量时）。
   *
   * 为什么必须能区分：同一个窗口里的两个数可能来自两套账 —— 官方的「5 小时已用 $X」与
   * 本机的「这台机器本期折合 $Y」不是一回事（换一台机器、或别的工具用了同一个账号，
   * 官方数会更大）。界面上必须标出来，否则用户拿它跟厂商后台对账必然对不上。
   *
   * 注：Open Design 曾经用这条把月度窗口的 `used` 填成本机台账值（2026-10-23 随合成
   * 窗口一起移除）。这个字段本身保留 —— 其他需要「本机口径」的窗口仍可能用到它。
   */
  usedSource?: "vendor" | "local";
}

/**
 * 订阅套餐（厂商报告了订阅时才有）。字段除 `id` 外全部可选：不存在就是「未知」，
 * 绝不替厂商补一个默认套餐。
 *
 * 为什么要带上额度与本期结束：套餐决定月度配给（Command Code 的套餐表：Go 10 / Pro 30
 * 或 80 / Max 150 / Ultra 300 美元每月），`credits.credits.monthlyCredits` 是**余额** ——
 * 两者相减才是本期的月度已用。旧插件与官方 CLI 的 `/usage` 都是这么算的
 * （旧插件产物里的 `monthlyView` 与 CLI 的 `getCreditDepletionPct`；行号不记，每次构建都会重新编号）。
 */
export interface QuotaPlan {
  /** 套餐标识原文（如 `individual-goat`）。 */
  id: string;
  /** 展示名（厂商套餐表给的；表里没有这个标识时缺省，界面退回标识）。 */
  name?: string;
  /** 订阅状态原文（如 `active` / `canceled`）。 */
  status?: string;
  /** 该套餐每月的额度（美元口径）。 */
  monthlyCredits?: number;
  /** 本期结束时刻（epoch 毫秒）。 */
  periodEnd?: number;
  /**
   * 本期**开始**时刻（epoch 毫秒）。
   *
   * 厂商真的公布时才有（Open Design 的 `subscriptionCurrentPeriodStart`，2026-10-19 实测）。
   * 有它，统计的账期就是厂商的两个真实边界；没有则由 `periodEnd` 往前推一个日历月。
   */
  periodStart?: number;
}

/** 归一化后的额度读数；部分端点失败不拖垮整体，失败项列在 `failures` 里。 */
export interface QuotaSnapshot {
  windows: QuotaWindow[];
  /** 套餐；厂商未报告订阅时缺省。 */
  plan?: QuotaPlan;
  /** 失败的端点或窗口名，供 UI 提示数据不完整。 */
  failures: string[];
  /**
   * **致命**失败：让余额/窗口本身不可信的那些（账单摘要读失败、账号整个读不到）。
   *
   * 与 `failures` 的关系：`failures` 是**全部**（UI 一条不丢地显示），
   * 这只是其中一个子集。客户端「这份读数可不可信」只认这一项 ——
   * 周期额度读不到不该让余额显示成「读取失效」（2026-11-14 修）。
   *
   * 缺省（老数据/老宿主）时客户端按旧语义回落，不会突然变宽松。
   */
  failuresFatal?: string[];
}

/** 额度端口：读取归一化额度读数。 */
export interface QuotaPort {
  /**
   * 读一次额度。
   * @param ref - 指定账号；缺省时读「当前选中账号」（页面/侧边栏的既有行为）。
   *   切换策略的额度优先模式用它逐个读候选账号，不需要临时改当前账号。
   * @param signal - 可选取消信号；调用方超时/离开页面时可中止底层 HTTP 与 CLI。
   * @returns 归一化读数。
   */
  snapshot(ref?: string, signal?: AbortSignal): Promise<QuotaSnapshot>;
}

/** 模型目录的最小统一形状。 */
export interface CatalogEntry {
  /** 请求时使用的模型 id。 */
  id: string;
  /** 用户可见名称。 */
  name: string;
  /** 上下文窗口（token）。 */
  contextWindow?: number;
  /** 最大输出 token。 */
  maxTokens?: number;
  /** 可选推理档位 id，按展示顺序排列。 */
  efforts?: readonly string[];
  /** 接受的输入类型，至少含 `"text"`。 */
  inputModalities: readonly ModelModality[];
}

/** 目录里的一行（只用于设置页勾选，不需要完整元数据）。 */
export interface CatalogModel {
  /** 请求时使用的模型 id。 */
  id: string;
  /** 用户可见名称；端点没给时缺省。 */
  name?: string;
  /** 归属公司键（canonical id 的斜杠前一段；没有时由页面按 id 前缀兜底）。 */
  company?: string;
  /** 目录明确标成免费（例如 cost 为 0）。 */
  free?: boolean;
}

/** `models()` 远程方法的结果：目录 + 读取失败项（失败不抛）。 */
export interface CatalogModelsResult {
  models: CatalogModel[];
  failures: string[];
}

/** 能列出目录的适配器：设置页的模型勾选需要**未过滤**的完整目录。 */
export interface CatalogModelsPort {
  /**
   * 全部目录条目（不受可见性过滤）。
   * @param fresh - **绕过缓存**重读（刷新按钮必须用它）。TTL 内点刷新若拿缓存，
   *   界面上就是「点了没反应」。缺省走缓存（模型选择器的常规读）。
   */
  catalogModels(fresh?: boolean): Promise<CatalogModel[]>;
}

/** 一次登录尝试的状态。 */
export interface LoginStatus {
  state: "idle" | "waiting" | "success" | "failed";
  /** 等待授权时可供用户打开的网址。 */
  authUrl?: string;
  /** 设备码流程要在浏览器里输入的代码（没有该流程时缺省）。 */
  userCode?: string;
  /** 这次等待的过期时刻（epoch 毫秒）。 */
  expiresAt?: number;
  /** 失败原因（稳定文案键，例如 `"timeout"`）。 */
  reason?: string;
  /**
   * 失败时的**外部命令诊断原文**（`vela` 的 stdout/stderr 片段）。
   *
   * 为什么要有：`reason` 是稳定键，界面只有一句「等待授权超时」，而这一句话背后至少有四种
   * 完全不同的病因（命令没启动 / 启动了但崩了 / 输出格式变了 / 用户没批准）。2026-10-20
   * 实测就卡在这里：用户手动跑 `vela login` 一切正常，插件里却只报超时，而**真实输出在
   * 那个分支里被直接丢弃了**，谁都无法继续排查。
   *
   * 只放外部命令的输出片段，**绝不包含密钥或登录产物内容**（那些在 `~/.amr/config.json`，
   * 本字段不从那里取任何东西）。
   */
  detail?: string;
}

/** 网页登录端口：仅声明了 `browserLogin` 能力的厂商提供。 */
export interface LoginPort {
  /** 开始（或接续）一次尝试，返回其最新状态。 */
  begin(): Promise<LoginStatus>;
  /** 查询当前尝试状态。 */
  status(): Promise<LoginStatus>;
  /** 取消等待中的尝试；终态不受影响。 */
  cancel(): Promise<void>;
}

/**
 * 一处按路径寻址的设置编辑；路径语义与宿主设置接缝一致。
 */
export type SettingsOp =
  | { op: "set"; path: readonly string[]; value: unknown }
  | { op: "unset"; path: readonly string[] };

/** 一次设置读取的结果：文档内容与它当时的修订号。 */
export interface SettingsSnapshot {
  /** 描述时的修订号，原样传给 `mutate`。 */
  revision: number;
  value: Readonly<Record<string, unknown>>;
}

/**
 * 设置端口（本项目自己的端口，不绑定宿主设置服务的具体类型）。
 * `mutate` 的修订号过期时抛出 `code` 为 `SETTINGS_CONFLICT` 的错误；
 * 调用方必须重读后重放用户操作，不得覆盖对方的写入。
 */
export interface SettingsPort {
  describe(ns: string): Promise<SettingsSnapshot>;
  mutate(ns: string, ops: readonly SettingsOp[], revision: number): Promise<SettingsSnapshot>;
}

/**
 * 查询厂商是否声明了某项能力。只读，无副作用：布尔能力按取值判定，
 * 非布尔能力（`quotaShape` / `modelVisibilityWrite`）按是否声明判定。
 * @param caps - 该厂商的能力声明。
 * @param feature - 要查询的能力字段名。
 * @returns 该能力是否可用。
 */
export function supports(caps: VendorCapabilities, feature: keyof VendorCapabilities): boolean {
  const declared = caps[feature];
  return typeof declared === "boolean" ? declared : declared !== undefined;
}
