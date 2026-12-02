/**
 * 客户端接缝层的公共类型定义（宿主远程服务、厂商发现、插槽注册与页面容器契约）。
 *
 * @module dsh-llm-account/src/client/seams-types
 */
import type { VendorSnapshot } from "./page-state";
import type { VendorEntry } from "./registry";
import type { UsageNamespace } from "./usage-contract";

/** 一个「设置命名空间」在客户端看到的面（`remote.settings`）。 */
export interface RemoteSettings {
  /** 返回命名空间视图；宿主实际返回 `{ writable, hasDocument, namespaces }`。 */
  describe(): Promise<unknown>;
  mutate(
    ns: string,
    ops: readonly { op: "set"; path: readonly string[]; value: unknown }[],
    revision?: number,
  ): Promise<unknown>;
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
  /** cordis 的服务读取（`ctx.get("layout")` 拿面板服务）。 */
  get?(name: string): unknown;
  /** 插槽服务（`sidebar.footer.action`、`main` 等插槽由它注册）。 */
  slots?: unknown;
  /** 中栏面板（仪表盘）的宿主入口。 */
  layout?: { selectPanel?(panel: string | null): unknown };
}

/**
 * 厂商发现的结果：快照 + 失败诊断。
 *
 * 发现不到厂商时附带可读诊断，区分远程面缺席、`describe()` 抛错、返回形状不认识与命名空间不匹配。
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
 * 一次账户操作的结果：成功，或宿主给的可读原因。
 *
 * 宿主的一元调用永远 resolve（失败时为 `{ ok: false, error }`），必须先拆信封再判定成败。
 */
export type AccountActionResult = { ok: true; value: unknown } | { ok: false; problem: string };

/** 页面容器的参数。 */
export interface ConnectedPageOptions {
  entries: readonly VendorEntry[];
  ctx: ClientSeamContext;
  /** 取词函数；缺省按 `zh` 的本地字典（宿主 locale 绑定由 `shell.ts` 负责）。 */
  t?: (key: string) => string;
}

/** 侧边栏卡片的注册参数。 */
export interface SidebarCardRegistration {
  /** 该卡片在插槽里的稳定身份。 */
  id: string;
  /** 同一插槽内的排序。 */
  order: number;
  /** 文案命名空间。 */
  locale: string;
  /** 要注册的组件。 */
  component: unknown;
  /** `inject` 工厂（返回 `{ hooks, ... }`）。 */
  face?: () => Record<string, unknown>;
}

/**
 * 侧边栏卡片的生命周期控制器（不依赖 React，可独立单测）。
 *
 * 保障两条核心契约：默认关闭且关闭时零后台查询；轮询与卡片启用状态严格绑定。
 */
export interface SidebarCardController {
  /** 按当前开关同步注册与轮询；返回同步后是否处于注册状态。 */
  sync(enabled: boolean): boolean;
  /** 当前是否已注册。 */
  registered(): boolean;
  /** 当前是否有轮询在跑。 */
  polling(): boolean;
  /** 手动刷新一次（`visibilitychange` 恢复时调用）；关闭状态下为空操作。 */
  refreshIfEnabled(): void;
  /** 卸载：停轮询 + 撤注册。 */
  dispose(): void;
}

/** 宿主 `slots` 服务的最小结构。 */
export interface SlotsLike {
  inject(name: string, callback: () => unknown): unknown;
  register(entry: object, component: unknown): unknown;
}

/** 远程面可用性变化的监听者（第二参为挂载失败原因）。 */
export type UsageReadyListener = (namespace: UsageNamespace | undefined, problem?: string) => void;
