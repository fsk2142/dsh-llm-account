/**
 * 客户端注册外壳：集中管理宿主插槽注册（`settings.section` / `plugins.bundle.config`）、
 * 文案命名空间注册、厂商静态元数据与 `apply` 幂等守卫。
 *
 * 宿主契约：
 * - `settings.section`：id `llm-account`，order 12，`label: () => t("nav")`，`inject: () => ({ hooks: {} })`；
 * - `plugins.bundle.config`：key `dsh-llm-account`，挂载于「插件 → dsh-llm-account」详情页；
 * - `remote.credentials`：通过嵌套 `ctx.inject(["remote.credentials"], ...)` 激活，不列入顶层 `inject`。
 *
 * @module dsh-llm-account/src/client/shell
 */
import { injectPluginCss, PAGE_CSS, PAGE_CSS_ID } from "./css";
import { FEATURE_TAB_NS, FEATURE_TAB_PROVIDER } from "./page-state";
import { registerVendor, resetRegistry, type VendorEntry } from "./registry";

/** One page locale namespace for the whole unified page (`settings.llm-account`). */
export const PAGE_LOCALE_NS = "settings.llm-account";

/** The single `settings.section` this package registers. */
export const PAGE_ID = "llm-account";

/** Nav order for the unified page in host settings. */
export const PAGE_ORDER = 12;

/** 插件详情页快捷配置卡插槽名。 */
export const PLUGIN_CONFIG_SLOT = "plugins.bundle.config";

/** 插件详情页快捷配置卡的稳定 key（与包名一致）。 */
export const PLUGIN_CONFIG_KEY = "dsh-llm-account";

/**
 * The vendors this package hosts, with the generic field cards each one declares.
 *
 * Static data, deliberately: the controller's vendor-discovery ruling
 * (2026-10-14) forbids deriving a vendor from instance identity, because one
 * bundle serves both profile rows. The page still discovers vendors from the
 * settings namespaces that exist (`remote.settings.describe()`); these entries
 * only carry what discovery cannot supply (tab order, locale key, card fields).
 *
 * Field keys are the **real** settings-document fields from each vendor's own
 * Config schema (`src/vendors/commandcode/index.ts` / `opencode/index.ts`) — the
 * page must not invent settings the host cannot persist:
 * - commandcode declares `showSidebarQuota` (integrations; `default(false)`) and
 *   `apiBase` / `protocol` / `requestTimeoutMs` / `streamIdleTimeoutMs` /
 *   `defaultMaxTokens` (advanced);
 * - opencode declares `showSidebarQuota` (integrations) and `baseURL` /
 *   `requestTimeoutMs` / `streamIdleTimeoutMs` (advanced);
 * - opendesign declares `showSidebarQuota` / `quotaRefreshMinutes` / `workspaceId`
 *   (integrations) and `baseURL` / `walletBase` / `requestTimeoutMs` /
 *   `streamIdleTimeoutMs` (advanced) — 2026-10-18 新增的第三家；
 *   字段与默认值见 `docs/vendors.md` 的「命名与全局决定」。
 *
 * **No privacy group for either vendor**: `zdr` and `webSearch` are not declared
 * in the commandcode Config schema, so no fields are rendered and the group stays
 * hidden until those settings exist on the host side.
 *
 * `ns` values mirror `COMMAND_CODE_SETTINGS_NS` / `OPENCODE_SETTINGS_NS`, and
 * `providerId` mirrors `VendorId` (`src/core/adapter.ts`) — kept as literals
 * rather than imported, because `src/vendors/**` and `src/core/**` pull host and
 * SDK dependencies that must never reach the browser bundle.
 */
export const VENDORS: readonly VendorEntry[] = [
  {
    ns: "llm-commandcode",
    rowIds: ["llm-commandcode"],
    providerId: "commandcode",
    order: 12,
    labelKey: "vendor.commandcode",
    models: { visible: "visibleModels", visibility: "modelVisibility", removed: "removedModels" },
    cards: [
      {
        group: "integrations",
        fields: [
          {
            key: "showSidebarQuota",
            kind: "boolean",
            labelKey: "field.showSidebarQuota",
            hintKey: "field.showSidebarQuota.hint",
            fallback: false,
          },
          {
            key: "quotaRefreshMinutes",
            kind: "number",
            labelKey: "field.quotaRefreshMinutes",
            hintKey: "field.quotaRefreshMinutes.hint",
            // 与各自 Config 的 `default(1)` 对齐：宿主文档没给这个字段时，页面按 1 分钟显示，
            // 而不是空白或 undefined（用户没配过就该看到与旧插件一致的 1 分钟体验）。
            fallback: 1,
          },
          {
            key: "autoSwitchModelOnQuota",
            kind: "boolean",
            labelKey: "field.autoSwitchModelOnQuota",
            hintKey: "field.autoSwitchModelOnQuota.hint",
            // 与 Config 的 `default(false)` 对齐：默认**不**自动换模型。
            fallback: false,
          },
        ],
      },
      {
        group: "advanced",
        fields: [
          { key: "apiBase", kind: "text", labelKey: "field.apiBase", hintKey: "field.apiBase.hint" },
          {
            key: "protocol",
            kind: "select",
            labelKey: "field.protocol",
            hintKey: "field.protocol.hint",
            options: [
              { value: "openai", labelKey: "options.openai" },
              { value: "messages", labelKey: "options.messages" },
              { value: "cli", labelKey: "options.cli" },
            ],
          },
          {
            key: "requestTimeoutMs",
            kind: "number",
            labelKey: "field.requestTimeoutMs",
            hintKey: "field.requestTimeoutMs.hint",
          },
          {
            key: "streamIdleTimeoutMs",
            kind: "number",
            labelKey: "field.streamIdleTimeoutMs",
            hintKey: "field.streamIdleTimeoutMs.hint",
          },
          {
            key: "defaultMaxTokens",
            kind: "number",
            labelKey: "field.defaultMaxTokens",
            hintKey: "field.defaultMaxTokens.hint",
          },
        ],
      },
    ],
  },
  {
    ns: "llm-opencode-go",
    // 行 id 与核心命名空间**不同**（宿主侧 `SETTINGS_ROWS = ["opencode-go", "llm-opencode-go"]`）。
    rowIds: ["opencode-go", "llm-opencode-go"],
    providerId: "dsh-opencode-go",
    order: 20,
    labelKey: "vendor.opencodeGo",
    models: { visible: "visibleModels", visibility: "modelVisibility", removed: "removedModels" },
    cards: [
      {
        group: "integrations",
        fields: [
          {
            key: "showSidebarQuota",
            kind: "boolean",
            labelKey: "field.showSidebarQuota",
            hintKey: "field.showSidebarQuota.hint",
            fallback: false,
          },
          {
            key: "quotaRefreshMinutes",
            kind: "number",
            labelKey: "field.quotaRefreshMinutes",
            hintKey: "field.quotaRefreshMinutes.hint",
            // 与各自 Config 的 `default(1)` 对齐：宿主文档没给这个字段时，页面按 1 分钟显示，
            // 而不是空白或 undefined（用户没配过就该看到与旧插件一致的 1 分钟体验）。
            fallback: 1,
          },
          {
            key: "autoSwitchModelOnQuota",
            kind: "boolean",
            labelKey: "field.autoSwitchModelOnQuota",
            hintKey: "field.autoSwitchModelOnQuota.hint",
            // 与 Config 的 `default(false)` 对齐：默认**不**自动换模型。
            fallback: false,
          },
          // **刻意不声明 `usageDisplay`**（自动/常驻/关闭）：那个三模式开关属于参考插件的
          // **会话内用量胶囊**，而胶囊是本期声明不做的东西（`vendors/opencode/index.ts`
          // 模块头的非目标清单）。在页面上放一个没有任何代码读取的开关，就是把「看起来
          // 能配、其实无效」的控件卖给用户 —— 用户拨到「常驻」什么都不会发生。
          // 字段本身仍留在 opencode 的 Config schema 里（存量 profile patch 兼容），
          // 只是不从本页提供编辑入口。
        ],
      },
      {
        group: "advanced",
        fields: [
          { key: "baseURL", kind: "text", labelKey: "field.baseURL", hintKey: "field.baseURL.hint" },
          {
            key: "requestTimeoutMs",
            kind: "number",
            labelKey: "field.requestTimeoutMs",
            hintKey: "field.requestTimeoutMs.hint",
          },
          {
            key: "streamIdleTimeoutMs",
            kind: "number",
            labelKey: "field.streamIdleTimeoutMs",
            hintKey: "field.streamIdleTimeoutMs.hint",
          },
        ],
      },
    ],
  },
  {
    ns: "llm-opendesign",
    // 行 id 与命名空间**不同**（宿主侧 `SETTINGS_ROWS = ["opendesign", "llm-opendesign"]`）。
    rowIds: ["opendesign", "llm-opendesign"],
    providerId: "opendesign",
    order: 30,
    labelKey: "vendor.opendesign",
    models: { visible: "visibleModels", visibility: "modelVisibility", removed: "removedModels" },
    cards: [
      {
        group: "integrations",
        fields: [
          {
            key: "showSidebarQuota",
            kind: "boolean",
            labelKey: "field.showSidebarQuota",
            hintKey: "field.showSidebarQuota.hint",
            fallback: false,
          },
          {
            key: "quotaRefreshMinutes",
            kind: "number",
            labelKey: "field.quotaRefreshMinutes",
            hintKey: "field.quotaRefreshMinutes.hint",
            // 与 Config 的 `default(1)` 对齐（见 commandcode 条目同款注释）。
            fallback: 1,
          },
          {
            key: "autoSwitchModelOnQuota",
            kind: "boolean",
            labelKey: "field.autoSwitchModelOnQuota",
            hintKey: "field.autoSwitchModelOnQuota.hint",
            // 与 Config 的 default(false) 对齐：默认不自动换模型。
            fallback: false,
          },
          {
            key: "workspaceId",
            kind: "text",
            labelKey: "field.workspaceId",
            hintKey: "field.workspaceId.hint",
          },
        ],
      },
      {
        group: "advanced",
        fields: [
          { key: "baseURL", kind: "text", labelKey: "field.baseURL", hintKey: "field.baseURL.hint" },
          // 控制面（额度/账单）基地址；与推理基地址分开是因为它们是两个域名。
          { key: "walletBase", kind: "text", labelKey: "field.walletBase", hintKey: "field.walletBase.hint" },
          {
            key: "requestTimeoutMs",
            kind: "number",
            labelKey: "field.requestTimeoutMs",
            hintKey: "field.requestTimeoutMs.hint",
          },
          {
            key: "streamIdleTimeoutMs",
            kind: "number",
            labelKey: "field.streamIdleTimeoutMs",
            hintKey: "field.streamIdleTimeoutMs.hint",
          },
        ],
      },
    ],
  },
  // —— 功能页（跨厂商）：只剩切换策略（网页搜索已于 2026-11-14 整体移除）——
  //
  // 它**不是**一家厂商：`providerId` 是虚拟值、`rowIds` 指向承载行（本插件的
  // `llm-commandcode` 配置行）。切换策略与「用哪家网关」无关，所以单独一个条目。
  // （原来这里还提到 `featureSearchEnabled` —— 那个开关随搜索一起删了。）
  //
  // 容器里所有「按厂商做什么」的路径必须排除它（读状态、读目录、账号表）——
  // 它没有额度、没有模型、没有账号。见 `seams.ts` 的 `availableEntries`。
  {
    ns: FEATURE_TAB_NS,
    rowIds: ["llm-commandcode"],
    providerId: FEATURE_TAB_PROVIDER,
    order: 9_999,
    labelKey: "vendor.features",
    cards: [
      {
        group: "switch",
        fields: [
          // 去掉了「启用自动切换 / 开启网页搜索」两个界面开关：
          // 卡片本来就能用箭头收起，多一个开关反而让人误以为关掉会禁用功能。
          // —— 自动重试（2026-10-29 合并成一个总开关）——
          //
          // 原来拆成「请求失败时自动重试」与「回答被截断时自动续写」两个并排复选框，
          // 用户分不清该开哪个 —— 两者都是「异常中断后接着跑」。现在一个开关管两件事。
          {
            key: "autoContinue",
            kind: "boolean",
            labelKey: "field.autoContinue",
            hintKey: "field.autoContinue.hint",
            // 默认关：重试会改变对话内容、也可能烧额度。
            fallback: false,
          },
          {
            key: "autoContinueMaxAttempts",
            kind: "number",
            labelKey: "field.autoContinueMaxAttempts",
            hintKey: "field.autoContinueMaxAttempts.hint",
            fallback: 3,
          },
          {
            key: "autoContinueIntervalMs",
            kind: "number",
            labelKey: "field.autoContinueIntervalMs",
            hintKey: "field.autoContinueIntervalMs.hint",
            fallback: 2000,
          },
        ],
      },
    ],
  },
];

/** A `settings.section` registration as the host receives it. */
export interface PageRegistration {
  name: string;
  id: string;
  order: number;
  label: () => string;
  locale: string;
  /** The `hooks` mapping factory required by the host settings slot contract. */
  inject: () => { hooks: Record<string, unknown> };
}

/** A `plugins.bundle.config` registration as the host receives it. */
export interface PluginConfigRegistration {
  name: string;
  key: string;
  locale: string;
  /** Supplies the bound `t` helper to the plugin detail config card. */
  inject: () => { t: (key: string) => string };
}

/** Host slots service: `ctx.slots`. */
export interface SlotsService {
  inject(slotName: string, callback: () => unknown): unknown;
  register(registration: PageRegistration | PluginConfigRegistration, component: unknown): unknown;
}

/** Host locale service: `ctx.locale`. */
export interface LocaleService {
  /**
   * Register one namespace's per-locale dictionaries (`{ zh, en }`) and return the disposer.
   * Each locale maps flat message keys to strings; `bind(ns)(key)` resolves against the active locale.
   */
  register(namespace: string, dictionaries: Record<string, Record<string, string>>): unknown;
  bind(namespace: string): (key: string) => string;
}

/** Fallback component when `applyShell` is driven without a page factory (unit tests). */
type PlaceholderComponent = () => null;
const PLACEHOLDER_PAGE: PlaceholderComponent = () => null;

/** The client context surface this module touches. */
export interface ClientShell {
  slots: SlotsService;
  locale: LocaleService;
  /** Host remote service, consumed by `seams` and armed via nested `remote.credentials` injection. */
  remote: unknown;
  /** `ctx.effect(callback, label)`: runs `callback` in the plugin's scope and keeps its disposer. */
  effect(callback: () => unknown, label?: string): unknown;
  /** `ctx.inject(serviceNames, callback)`: runs `callback` once the named services exist. */
  inject(serviceNames: readonly string[], callback: (scoped: ClientShell) => unknown): unknown;
}

/** `apply` invocations observed so far in this module instance. */
let applyCountValue = 0;

/**
 * 已经在本轮激活里注册过设置页的宿主上下文。
 *
 * 使用 `WeakSet` 既保证同一 `ctx` 上多行 `apply` 只注册一次，又能在宿主重建上下文（刷新/热重载）
 * 后自动重新注册且不泄漏旧上下文引用。
 */
let pageRegisteredFor = new WeakSet<object>();

/** 已经在本轮激活里注册过插件详情页快捷配置卡的宿主上下文。 */
let pluginConfigRegisteredFor = new WeakSet<object>();

/** 已经在本轮激活里注册过侧边栏卡片 / 中栏面板的宿主上下文。 */
let sharedSurfacesRegisteredFor = new WeakSet<object>();

/**
 * How many times the host called `apply` in this module instance.
 * @returns the current count.
 */
export function applyCount(): number {
  return applyCountValue;
}

/**
 * Forget every client-side registration guard and reset the `apply` counter (test isolation hook).
 */
export function resetShell(): void {
  applyCountValue = 0;
  pageRegisteredFor = new WeakSet<object>();
  pluginConfigRegisteredFor = new WeakSet<object>();
  sharedSurfacesRegisteredFor = new WeakSet<object>();
  resetRegistry();
}

/**
 * 注册页面与插槽时可注入的工厂与文案（由 `index.ts` 组合，保持 `shell` 不依赖 `seams`/`page`）。
 */
export interface ApplyShellOptions {
  /** 页面组件工厂：收到宿主绑定的取词函数 `t`，返回注册进 `settings.section` 的组件。 */
  pageComponent?: (t: (key: string) => string) => unknown;
  /** 插件详情页快捷配置卡工厂：收到 `t`，返回注册进 `plugins.bundle.config` 的组件。 */
  pluginConfigComponent?: (t: (key: string) => string) => unknown;
  /** 页面文案字典（`{ zh, en }`）；缺省只有内置的 `nav`。 */
  copy?: Record<string, Record<string, string>>;
  /** 侧边栏卡片与中栏面板的常驻注册工厂（同一 `ctx` 只注册一次，门控在组件内部按开关执行）。 */
  sharedSurfaces?: (context: ClientShell, t: (key: string) => string) => void;
}

/**
 * Client-plugin registration entry. Runs once per mounted profile row.
 * @param rawContext - the client cordis context.
 * @param options - page/config-card/surface factories and locale copy.
 */
export function applyShell(rawContext: unknown, options: ApplyShellOptions = {}): void {
  const context = rawContext as ClientShell;

  // 样式表注入（幂等：同 id 已存在则跳过）。
  injectPluginCss(PAGE_CSS_ID, PAGE_CSS);

  for (const vendor of VENDORS) registerVendor(vendor);

  applyCountValue += 1;

  // 三个插槽注册各自按宿主 `ctx` 做幂等守卫：三条 profile 行共享同一 ctx 时各只注册一次，
  // 换新 ctx（刷新/重激活）时自动重新注册。
  registerPageOnce(context, options);
  registerPluginConfigOnce(context, options);
  registerSharedSurfacesOnce(context, options);

  // `remote.credentials` 走嵌套注入，不进顶层 `inject` 列表。
  context.inject(["remote.credentials"], () => undefined);
}

/** 在给定宿主上下文上注册 `settings.section`（同 `ctx` 幂等，失败不置位守卫以便重试）。 */
function registerPageOnce(context: ClientShell, options: ApplyShellOptions): void {
  if (pageRegisteredFor.has(context)) return;
  try {
    registerPage(context, options);
    pageRegisteredFor.add(context);
  } catch (error) {
    console.error("[dsh-llm-account] could not register the settings page:", error);
  }
}

/** 在给定宿主上下文上注册 `plugins.bundle.config`（同 `ctx` 幂等，失败不置位守卫以便重试）。 */
function registerPluginConfigOnce(context: ClientShell, options: ApplyShellOptions): void {
  if (options.pluginConfigComponent === undefined) return;
  if (pluginConfigRegisteredFor.has(context)) return;
  try {
    registerPluginConfig(context, options.pluginConfigComponent);
    pluginConfigRegisteredFor.add(context);
  } catch (error) {
    console.error("[dsh-llm-account] could not register the plugin config card:", error);
  }
}

/** 在给定宿主上下文上注册侧边栏卡片与中栏面板（同 `ctx` 幂等）。 */
function registerSharedSurfacesOnce(context: ClientShell, options: ApplyShellOptions): void {
  if (sharedSurfacesRegisteredFor.has(context)) return;
  try {
    options.sharedSurfaces?.(context, context.locale.bind(PAGE_LOCALE_NS));
    sharedSurfacesRegisteredFor.add(context);
  } catch (error) {
    console.error("[dsh-llm-account] could not register the sidebar card and the usage panel:", error);
  }
}

/**
 * Register the `plugins.bundle.config` quick configuration card for `dsh-llm-account`.
 * Disposes any prior entry on re-invocation so repeated slot announcements never duplicate the card.
 */
function registerPluginConfig(
  context: ClientShell,
  factory: (t: (key: string) => string) => unknown,
): void {
  const t = context.locale.bind(PAGE_LOCALE_NS);
  const component = factory(t);
  let registered: (() => void) | undefined;
  context.effect(
    () => () => {
      registered?.();
      registered = undefined;
    },
    "dsh-llm-account: plugin config card",
  );
  context.slots.inject(PLUGIN_CONFIG_SLOT, () => {
    try {
      registered?.();
      registered = undefined;
      const off = context.slots.register(
        {
          name: PLUGIN_CONFIG_SLOT,
          key: PLUGIN_CONFIG_KEY,
          locale: PAGE_LOCALE_NS,
          inject: () => ({ t }),
        },
        component,
      );
      registered = typeof off === "function" ? (off as () => void) : undefined;
      return off;
    } catch (error) {
      console.error(
        "[dsh-llm-account] could not register the plugin config card (will retry on the next slot change):",
        error,
      );
      return () => undefined;
    }
  });
}


/**
 * Register the single `settings.section` page.
 *
 * Shape mirrored from the legacy call sites (header), including the nested
 * `slots.inject(name, () => slots.register(...))` form: the host resolves the
 * "settings.section" slot, and the callback registers our entry into it.
 * @param context - the client context.
 * @param options - page component factory and copy (see {@link ApplyShellOptions}).
 */
function registerPage(context: ClientShell, options: ApplyShellOptions): void {
  const t = context.locale.bind(PAGE_LOCALE_NS);
  /**
   * 文案注册**必须先撤销上一条**。
   *
   * 宿主的 `locale.register` 对同一命名空间的**同一 locale 会直接抛错**
   * （`dsh-client-locale`：`if (locales.has(localeKey(locale))) throw new Error(...)`）。
   * 而 `ctx.effect(cb)` 的 cb 在插件重新激活时会再跑一次 —— 于是第二次注册就抛，
   * 整个 `apply` 被炸掉，表现是**刷新一次设置页就不见了**（2026-10-19 报障）。
   */
  let unregisterCopy: (() => void) | undefined;
  context.effect(
    () => {
      // 文案注册失败**不能连累页面注册**：宿主对同一 namespace 的同一 locale 会直接抛错
      // （`already has locale`），而刷新/热重载可能让旧注册还在。文案缺了只是显示 key，
      // 页面不注册则是「整个设置页消失」—— 两者严重程度差一个量级。
      try {
        unregisterCopy?.();
        const off = context.locale.register(PAGE_LOCALE_NS, options.copy ?? PAGE_COPY);
        unregisterCopy = typeof off === "function" ? (off as () => void) : undefined;
      } catch (error) {
        console.warn("[dsh-llm-account] could not register the page copy:", error);
      }
      return () => {
        unregisterCopy?.();
        unregisterCopy = undefined;
      };
    },
    "dsh-llm-account: page copy",
  );
  const component = options.pageComponent?.(t) ?? PLACEHOLDER_PAGE;
  /**
   * 上一次注册的撤销句柄。
   *
   * 宿主的 `slots.inject(name, cb)` 会在**每次槽位可用时**回调（设置对话框重开、其它插件
   * 重新注册都可能再触发一次）。以前这里直接 discard 了 `register` 的返回值，于是每次回调都
   * 追加一条同名 section；一旦宿主按句柄失效旧条目，点我们的 tab 就「打不开」
   * （市场自己就是靠 gate 反复重注册的，两边会互相顶掉）。
   * 现在：注册前先撤销上一条，并把撤销挂到 fiber 上随插件卸载收尾。
   */
  let registered: (() => void) | undefined;
  context.effect(
    () => () => {
      registered?.();
      registered = undefined;
    },
    "dsh-llm-account: settings section",
  );
  context.slots.inject("settings.section", () => {
    // 这个回调由宿主在**每次槽位声明变化**时重跑（其它插件反复注册/撤销，设置对话框重开）。
    // 一旦回调抛错，宿主会把我们的 inject 控制器整体停掉 —— 之后永远不再回调，设置页也就
    // 再也不出现（y 表现为「打开插件市场后我们的设置打不开」）。所以这里自己兜住：
    // 记一行错误、返回空注销函数，让控制器活着等下一次机会。
    try {
      registered?.();
      registered = undefined;
      const off = context.slots.register(
        {
          name: "settings.section",
          id: PAGE_ID,
          order: PAGE_ORDER,
          /** Legacy shape: `() => ctx.locale.bind(ns)("nav")`. */
          label: () => t("nav"),
          locale: PAGE_LOCALE_NS,
          /** Legacy shape: a factory returning `{ hooks: { ... } }`. */
          inject: () => ({ hooks: {} }),
        },
        component as PlaceholderComponent,
      );
      registered = typeof off === "function" ? (off as () => void) : undefined;
      return off;
    } catch (error) {
      console.error("[dsh-llm-account] could not register the settings section (will retry on the next slot change):", error);
      return () => undefined;
    }
  });
}

/**
 * Page copy namespace, as **per-locale dictionaries** (the shape the legacy
 * commandcode page registers, `lib/client.js:7756-7763`).
 *
 * Fallback only: `index.ts` passes the full dictionaries from `copy.ts`. This
 * carries just the nav label so a bare `applyShell` (tests, or a host without the
 * page) still registers a labelled entry.
 */
const PAGE_COPY: Record<string, Record<string, string>> = {
  zh: { nav: "LLM 账号" },
  en: { nav: "LLM accounts" },
};
