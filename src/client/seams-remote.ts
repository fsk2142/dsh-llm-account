/**
 * 宿主远程通信、设置读写、凭据订阅、面板选择、CSV 下载与通用 DOM/槽位辅助原语。
 *
 * 本模块无 React 依赖、无模块级可变状态，封装所有与宿主远程服务直接交互的防御式调用。
 *
 * @module dsh-llm-account/src/client/seams-remote
 */
import { redactDiagnostic } from "../core/diagnostic-text";
import { FEATURE_TAB_NS, type AccountAction, type VendorSnapshot } from "./page-state";
import type { VendorEntry } from "./registry";
import type {
  AccountActionResult,
  ClientSeamContext,
  RemoteService,
  RemoteSettings,
  SlotsLike,
  UsageRemoteHandle,
  VendorDiscovery,
} from "./seams-types";
import {
  USAGE_NAMESPACE,
  USAGE_PACKAGE,
  usageDescriptors,
  type AccountUsageStatus,
  type AccountView,
  type CatalogModelsResult,
  type UsageNamespace,
  type UsageReportView,
  type UsageWindowView,
  type VendorUsageStatus,
} from "./usage-contract";

/** 读用量报表时传的窗口（账号明细按各自账期聚合，传 `all` 满足边界校验且不受跨天影响）。 */
export const USAGE_REPORT_WINDOW: UsageWindowView = "all";

/**
 * 把账号 ref 翻成可读名（用量卡片显示用）；找不到时回退到原始 ref。
 */
export function accountLabelOf(accounts: readonly AccountUsageStatus[], ref: string): string {
  return accounts.find((account) => account.ref === ref)?.label ?? ref;
}

/**
 * 按 providerId 找该厂商显示名的文案键（`vendor.commandcode` 等）。
 */
export function vendorLabelKeyOf(
  entries: readonly VendorEntry[],
  providerId: string | undefined,
): string | undefined {
  if (providerId === undefined || providerId === "") return undefined;
  return entries.find((entry) => entry.providerId === providerId)?.labelKey;
}

/**
 * 取 `ctx.remote`；形状不认识或 getter 抛错时返回 `undefined`（调用方一律按远程不可用降级）。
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
 * 从上下文安全读取 `remote.settings`（cordis 服务代理访问未注入属性时会抛错，必须 try/catch）。
 */
function remoteSettingsOf(ctx: ClientSeamContext): RemoteSettings | undefined {
  try {
    const remote = remoteOf(ctx);
    const candidate = remote === undefined ? undefined : (remote as { settings?: unknown }).settings;
    return typeof candidate === "object" && candidate !== null ? (candidate as RemoteSettings) : undefined;
  } catch {
    return undefined;
  }
}

/** 读一个上下文上的插槽服务。 */
export function slotsOf(ctx: ClientSeamContext): SlotsLike | undefined {
  const slots = (ctx as unknown as { slots?: unknown }).slots;
  if (typeof slots !== "object" || slots === null) return undefined;
  const candidate = slots as { inject?: unknown; register?: unknown };
  if (typeof candidate.inject !== "function" || typeof candidate.register !== "function") return undefined;
  return candidate as SlotsLike;
}

/**
 * 读浏览器的 `document`（工程刻意不引入全局 DOM lib，非浏览器环境返回 `undefined`）。
 */
export function domDocument():
  | {
      visibilityState?: string;
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    }
  | undefined {
  return (globalThis as { document?: ReturnType<typeof domDocument> }).document;
}

/**
 * 拆开宿主远程调用的 `RemoteResult<T>` 信封。
 *
 * 宿主契约：每一次一元调用都 resolve 成 `{ ok: true, value }` 或 `{ ok: false, error }`，
 * 宿主侧失败不 reject。未包信封的裸载荷也同样兼容。
 */
export function unwrapRemote(result: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (typeof result !== "object" || result === null || !("ok" in result)) {
    return { ok: true, value: result };
  }
  const envelope = result as { ok?: unknown; value?: unknown; error?: unknown };
  if (envelope.ok === true) return { ok: true, value: envelope.value };
  if (envelope.ok === false) return { ok: false, error: describeRemoteError(envelope.error) };
  return { ok: true, value: result };
}

/** 将未知异常压缩为脱敏后的单行可读错误文本。 */
export function errorMessageOf(error: unknown): string {
  return redactDiagnostic(error instanceof Error ? error.message : String(error));
}

/** 把宿主的 `RemoteError` 压成一行可读文本（同时保留 `code` 与 `message`）。 */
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

/** 宿主返回值的形状摘要（诊断用，不含任何敏感值）。 */
function describeShape(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `an array of ${value.length}`;
  if (typeof value !== "object") return typeof value;
  return `an object with keys [${Object.keys(value as Record<string, unknown>).join(", ")}]`;
}

/** 本包在客户端读到的服务摘要（诊断用）。 */
function describeInject(ctx: ClientSeamContext): string {
  const remote = remoteOf(ctx);
  if (remote === undefined) return "no ctx.remote at all";
  return `ctx.remote keys [${Object.keys(remote as Record<string, unknown>).join(", ")}]`;
}

/** One namespace view as the host reports it: `ns` is the identity, `id` is the legacy field name. */
type NamespaceRow = { ns?: string; id?: string; value?: unknown; revision?: number };

/** 从 `settings.describe()` 载荷中提取命名空间行数组（兼容 `{ namespaces }` 对象与裸数组）。 */
function namespaceRowsOf(described: unknown): NamespaceRow[] | undefined {
  if (Array.isArray(described)) return described as NamespaceRow[];
  if (typeof described !== "object" || described === null) return undefined;
  const namespaces = (described as { namespaces?: unknown }).namespaces;
  return Array.isArray(namespaces) ? (namespaces as NamespaceRow[]) : undefined;
}

/**
 * 读已注册厂商的设置快照（页面发现厂商的依据）。
 *
 * 只保留注册表里声明过的厂商命名空间，并记录命中的真实行名 `row` 供写路径寻址。
 */
export async function discoverVendors(
  ctx: ClientSeamContext,
  entries: readonly VendorEntry[],
): Promise<VendorDiscovery> {
  const settings = remoteSettingsOf(ctx);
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
  const byRow = new Map<string, VendorEntry>();
  for (const entry of entries) {
    // 功能页不是厂商，不参与发现；其快照由 `createPageState` 按承载行借用。
    if (entry.ns === FEATURE_TAB_NS) continue;
    for (const rowId of entry.rowIds) byRow.set(rowId, entry);
    byRow.set(entry.ns, entry);
  }
  const snapshots: VendorSnapshot[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const rowName = [row.ns, row.id].find((candidate): candidate is string => typeof candidate === "string");
    if (rowName === undefined) continue;
    const entry = byRow.get(rowName);
    if (entry === undefined) continue;
    const value =
      typeof row.value === "object" && row.value !== null ? (row.value as Record<string, unknown>) : {};
    snapshots.push({
      ns: entry.ns,
      row: rowName,
      value,
      revision: typeof row.revision === "number" ? row.revision : 0,
    });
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

/** 读已注册厂商的设置快照（只取快照的薄封装；需要失败诊断时用 {@link discoverVendors}）。 */
export async function describeVendorSnapshots(
  ctx: ClientSeamContext,
  entries: readonly VendorEntry[],
): Promise<VendorSnapshot[]> {
  return (await discoverVendors(ctx, entries)).snapshots;
}

/**
 * 保存字段到设置文档。
 *
 * 写路径必须使用 describe 时命中的行名 `row`（宿主按 profile 条目 id 寻址），并用 `revision` 做并发围栏。
 */
export async function saveSettings(
  ctx: ClientSeamContext,
  row: string,
  fields: readonly { key: string; value: unknown }[],
  revision: number,
): Promise<string | undefined> {
  const settings = remoteSettingsOf(ctx);
  if (settings === undefined || typeof settings.mutate !== "function") {
    return "the host settings service is unavailable";
  }
  if (fields.length === 0) return undefined;
  const ops = fields.map((field) => ({ op: "set" as const, path: [field.key], value: field.value }));
  let result: unknown;
  try {
    result = await settings.mutate(row, ops, revision);
  } catch (error) {
    return errorMessageOf(error);
  }
  const unwrapped = unwrapRemote(result);
  return unwrapped.ok ? undefined : unwrapped.error;
}

/**
 * 订阅凭据变更推送；`$on` 缺席或抛错时降级为空操作退订函数。
 */
export function subscribeCredentials(ctx: ClientSeamContext, listener: () => void): () => void {
  const remote = remoteOf(ctx);
  if (remote?.$on === undefined || typeof remote.$on !== "function") return () => undefined;
  try {
    const off = remote.$on("credentials/reference-updated", () => listener());
    return typeof off === "function" ? off : () => undefined;
  } catch (error) {
    console.warn("[dsh-llm-account] could not subscribe to credential updates:", error);
    return () => undefined;
  }
}

/**
 * 打开或关闭中栏面板（兼容 `ctx.get("layout")` 与 `ctx.layout` 两种宿主形状）。
 */
export function selectPanel(ctx: ClientSeamContext, panel: string | null): boolean {
  const fromService = typeof ctx.get === "function" ? ctx.get("layout") : undefined;
  const layout = (fromService ?? ctx.layout) as { selectPanel?: (value: string | null) => unknown } | undefined;
  if (layout === undefined || typeof layout.selectPanel !== "function") return false;
  layout.selectPanel(panel);
  return true;
}

/** 宿主是否提供 `selectPanel`（只探测、不触发任何副作用）。 */
export function canSelectPanel(ctx: ClientSeamContext): boolean {
  const fromService = typeof ctx.get === "function" ? ctx.get("layout") : undefined;
  const layout = (fromService ?? ctx.layout) as { selectPanel?: (value: string | null) => unknown } | undefined;
  return layout !== undefined && typeof layout.selectPanel === "function";
}

/** 调一次远程读口，把同步抛错折成被拒绝的 promise。 */
export function callRemote(call: () => Promise<unknown> | undefined): Promise<unknown> | undefined {
  try {
    return call();
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

/** 解包远程返回值；失败或形状不认识时降级为 `undefined`。 */
export async function remoteValue<T>(result: Promise<unknown> | unknown): Promise<T | undefined> {
  const detailed = await remoteValueDetailed<T>(result);
  return detailed.ok ? detailed.value : undefined;
}

/** {@link remoteValue} 的带原因版本：失败时保留宿主原文供界面自证。 */
export async function remoteValueDetailed<T>(
  result: Promise<unknown> | unknown,
): Promise<{ ok: true; value: T | undefined } | { ok: false; problem: string }> {
  let raw: unknown;
  try {
    raw = await result;
  } catch (error: unknown) {
    return { ok: false, problem: errorMessageOf(error) };
  }
  const unwrapped = unwrapRemote(raw);
  return unwrapped.ok
    ? { ok: true, value: unwrapped.value as T | undefined }
    : { ok: false, problem: unwrapped.error };
}

/** 带原因的状态读口。 */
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
  return detailed.ok
    ? { status: detailed.value, problem: undefined }
    : { status: undefined, problem: detailed.problem };
}

/** 读一个厂商的状态（生效账号、逐账号额度与拒绝）。 */
export async function readStatus(
  namespace: UsageNamespace | undefined,
  vendor: string,
): Promise<VendorUsageStatus | undefined> {
  if (namespace === undefined || typeof namespace.status !== "function") return undefined;
  return remoteValue<VendorUsageStatus>(namespace.status(vendor));
}

/** 读一个厂商的账号行。 */
export async function readAccounts(
  namespace: UsageNamespace | undefined,
  vendor: string,
): Promise<AccountView[] | undefined> {
  if (namespace === undefined || typeof namespace.accounts !== "function") return undefined;
  return remoteValue<AccountView[]>(namespace.accounts(vendor));
}

/** 读一个厂商的未过滤模型目录（失败不抛，把可读原因放进 `failures`）。 */
export async function readModels(
  namespace: UsageNamespace | undefined,
  vendor: string,
): Promise<CatalogModelsResult> {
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

/** 读磁盘上当前安装的版本号（宿主侧 `package.json.version`）。 */
export async function readInstalledVersion(
  namespace: UsageNamespace | undefined,
): Promise<string | undefined> {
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

/**
 * 挂载客户端侧的 usage 远程面，并在挂载完成后通过 `ctx.inject` 获取命名空间对象。
 *
 * 带 `cancelled` 竞态旗标与 `ctx.effect` 清理，宿主缺 `$mount` 或属性代理抛错时安全降级。
 */
export function mountUsageRemote(
  ctx: ClientSeamContext,
  onChange?: (namespace: UsageNamespace | undefined, error?: string) => void,
): UsageRemoteHandle {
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
    let mount:
      | ((contribution: { package: string; descriptors: readonly unknown[] }) => Promise<() => void>)
      | undefined;
    try {
      const candidate = remote === undefined ? undefined : (remote as { $mount?: unknown }).$mount;
      mount =
        typeof candidate === "function"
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

/** 等一次账户写调用落地并拆开宿主信封。 */
export async function accountMutationResult(pending: Promise<unknown>): Promise<AccountActionResult> {
  try {
    const unwrapped = unwrapRemote(await pending);
    return unwrapped.ok ? { ok: true, value: unwrapped.value } : { ok: false, problem: unwrapped.error };
  } catch (error) {
    return { ok: false, problem: errorMessageOf(error) };
  }
}

/**
 * 派发一次账户操作（边界上对名称与密钥做 trim，不合法或远程未就绪时返回 `undefined`）。
 */
export function dispatchAccountAction(
  usage: UsageNamespace | undefined,
  vendor: string,
  action: AccountAction,
): Promise<AccountActionResult> | undefined {
  if (usage === undefined) return undefined;

  switch (action.kind) {
    case "add": {
      const label = action.label.trim();
      if (label === "") return undefined;
      const key = action.key.trim();
      return accountMutationResult(usage.addAccount(vendor, key === "" ? { label } : { label, key }));
    }
    case "rename": {
      if (action.ref === undefined || action.ref === null) return undefined;
      const label = action.label.trim();
      if (label === "") return undefined;
      return accountMutationResult(usage.renameAccount(vendor, action.ref, label));
    }
    case "key": {
      if (action.ref === undefined || action.ref === null) return undefined;
      const key = action.key.trim();
      if (key === "") return undefined;
      return accountMutationResult(usage.replaceKey(vendor, action.ref, key));
    }
    case "restoreName": {
      if (action.ref === undefined || action.ref === null) return undefined;
      if (typeof usage.restoreAccountName !== "function") return undefined;
      return accountMutationResult(usage.restoreAccountName(vendor, action.ref));
    }
    case "select": {
      // `ref === null` 表示取消固定、回到自动轮换，不能当作未选择拦截。
      if (action.ref === undefined) return undefined;
      return accountMutationResult(usage.selectAccount(vendor, action.ref));
    }
  }
}

/**
 * 把远程读回来的载荷整理成一定能安全渲染的用量报表（保留 `lastUsed` 与失败明细）。
 */
export function reportOf(value: UsageReportView | undefined): UsageReportView | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const accounts = Array.isArray(value.accounts) ? value.accounts : [];
  const total = typeof value.total === "object" && value.total !== null ? value.total : undefined;
  if (total === undefined || typeof total.bucket !== "object" || total.bucket === null) {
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
    ...(value.lastUsed === undefined ? {} : { lastUsed: value.lastUsed }),
    ...(value.failuresByKind === undefined ? {} : { failuresByKind: value.failuresByKind }),
    ...(value.failuresByAccount === undefined ? {} : { failuresByAccount: value.failuresByAccount }),
  };
}

/** 下载所需的最小 DOM 形状。 */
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
 * 把 CSV 文本变成一次浏览器下载（带 UTF-8 BOM 兼容 Excel；非浏览器环境静默跳过）。
 */
export function downloadCsv(csv: string, fileName?: string): void {
  const doc = (globalThis as { document?: DownloadDocument }).document;
  if (doc === undefined || typeof URL.createObjectURL !== "function") return;
  const stamp = new Date();
  const day = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, "0")}-${String(stamp.getDate()).padStart(2, "0")}`;
  const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = fileName ?? `dsh-usage-${day}.csv`;
  anchor.style.display = "none";
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * 直接从 `ctx.remote` 读取已挂载的 usage 命名空间（完整 try/catch 保护 cordis 代理 get 陷阱）。
 */
export function usageNamespaceOf(ctx: ClientSeamContext): UsageNamespace | undefined {
  const remote = remoteOf(ctx);
  if (remote === undefined) return undefined;
  try {
    const namespace = (remote as Record<string, unknown>)[USAGE_NAMESPACE];
    return typeof namespace === "object" && namespace !== null ? (namespace as UsageNamespace) : undefined;
  } catch {
    return undefined;
  }
}
