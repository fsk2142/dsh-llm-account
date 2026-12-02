/**
 * 插件级共享状态：usage 远程面单例、读数缓存、更新检查缓存、侧边栏开关存储与设置镜像。
 *
 * 三个界面（设置页、侧边栏额度卡、中栏用量面板）分属不同的 React 根，本模块以模块级状态
 * 保证同一插件包内只 `$mount` 一次远程面、共享读数缓存并在凭据或设置变更时同步失效。
 *
 * @module dsh-llm-account/src/client/seams-state
 */
import {
  sidebarAccountKeysOf,
  sidebarScopeOf,
  sidebarSelectionConfigured as selectionConfiguredIn,
  sidebarVendorOf,
  type VendorSnapshot,
} from "./page-state";
import { readableQuotaOf } from "./quota-readability";
import { ReadingCache } from "./reading-cache";
import type { VendorEntry } from "./registry";
import {
  describeVendorSnapshots,
  mountUsageRemote,
  remoteOf,
  subscribeCredentials,
  usageNamespaceOf,
} from "./seams-remote";
import type { ClientSeamContext, UsageReadyListener, UsageRemoteHandle } from "./seams-types";
import type { UpdateState } from "./update-check";
import type {
  AccountUsageStatus,
  CatalogModelsResult,
  UsageNamespace,
  VendorUsageStatus,
} from "./usage-contract";

/** 侧边栏卡片的默认轮询间隔（毫秒）。 */
export const SIDEBAR_POLL_MS = 60_000;

/** 状态读数缓存的默认 TTL（毫秒）。 */
export const STATUS_READING_TTL_MS = 60_000;

/** 模型目录缓存的默认 TTL（毫秒）。 */
export const CATALOG_READING_TTL_MS = 300_000;

/**
 * 侧边栏用量轮询的基础间隔（毫秒），由设置字段 `quotaRefreshMinutes`（分钟）换算而来。
 * 缺省/非法值回落到 {@link SIDEBAR_POLL_MS}（1 分钟），并夹在 `[1, 120]` 分钟内。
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

/** 状态读数的新鲜期：跟随用户设置的 `quotaRefreshMinutes`。 */
let statusReadingTtlMs = STATUS_READING_TTL_MS;

/** 状态读数缓存：只存完整读数（读失败照旧每次重试）。 */
const statusReadings = new ReadingCache<VendorUsageStatus>(() => statusReadingTtlMs);

/** 每个账号最近一次可读的额度及原始读取时刻，仅用于部分失败时的降级展示。 */
const quotaReadings = new Map<
  string,
  Map<string, { quota: NonNullable<AccountUsageStatus["quota"]>; at: number }>
>();

/** 模型目录缓存：只存完整成功的目录读数（`failures` 为空）。 */
const catalogReadings = new ReadingCache<CatalogModelsResult>(CATALOG_READING_TTL_MS);

/** 读取缓存的状态读数。 */
export function getCachedStatusReading(vendor: string): VendorUsageStatus | undefined {
  return statusReadings.get(vendor);
}

/** 读取缓存的模型目录。 */
export function getCachedCatalogReading(vendor: string): CatalogModelsResult | undefined {
  return catalogReadings.get(vendor);
}

/** 写入模型目录缓存。 */
export function putCachedCatalogReading(vendor: string, result: CatalogModelsResult): void {
  catalogReadings.put(vendor, result);
}

/** 作废某个厂商的模型目录缓存。 */
export function deleteCachedCatalogReading(vendor: string): void {
  catalogReadings.delete(vendor);
}

/** 插件更新检查的会话级结论缓存（刷新页面后自动重置）。 */
let updateCheckCache: UpdateState | undefined;

/** 读更新结论缓存（`undefined` = 本页面会话还没查过）。 */
export function cachedUpdateState(): UpdateState | undefined {
  return updateCheckCache;
}

/** 写更新结论缓存。 */
export function noteUpdateState(state: UpdateState | undefined): void {
  updateCheckCache = state;
}

/** 所有已配置账号都有可读额度时才允许缓存并跳过下次读取。 */
export function completeReading(status: VendorUsageStatus): boolean {
  if (!Array.isArray(status.accounts)) return false;
  const unread = Array.isArray(status.quotaUnread) ? status.quotaUnread : [];
  return status.accounts.every((account) => {
    if (typeof account !== "object" || account === null) return false;
    if (account.configured !== true) return true;
    return !unread.includes(account.ref) && readableQuota(account.quota);
  });
}

function readableQuota(
  quota: AccountUsageStatus["quota"],
): quota is NonNullable<AccountUsageStatus["quota"]> {
  return readableQuotaOf(quota);
}

/**
 * 记录一次状态读数：完整读数入缓存；部分失败时为缺额度的账号暂用 TTL 内的上次读数并标 `quotaStale`。
 */
export function noteStatusReading(vendor: string, status: VendorUsageStatus): VendorUsageStatus {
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

const usageReadyListeners = new Set<UsageReadyListener>();

/** 造一个不带 `effect` 的委托上下文：重挂不能挂在单个可能已卸载的 profile 行作用域上。 */
function detachedContext(ctx: ClientSeamContext): ClientSeamContext {
  return {
    remote: remoteOf(ctx),
    inject: (names, callback) => ctx.inject?.(names, callback),
  };
}

/**
 * 取共享的 usage 远程面，必要时（首次、或上次已卸下/挂载失败）挂载。
 */
export function ensureUsageRemote(ctx: ClientSeamContext): UsageRemoteHandle {
  const current = sharedUsage;
  if (
    current !== undefined &&
    !current.disposed() &&
    !(current.namespace() === undefined && current.error() !== undefined)
  ) {
    return current;
  }
  const handle = mountUsageRemote(current === undefined ? ctx : detachedContext(ctx), (namespace, problem) => {
    for (const listener of [...usageReadyListeners]) listener(namespace, problem);
  });
  sharedUsage = handle;
  return handle;
}

/**
 * 订阅远程面的可用性：先用当前值调用一次，之后每次变化再通知。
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
 * 当前可用的 usage 命名空间：先问共享句柄，再回落到上下文上直接挂载的命名空间。
 */
export function usageNamespace(ctx: ClientSeamContext): UsageNamespace | undefined {
  return ensureUsageRemote(ctx).namespace() ?? usageNamespaceOf(ctx);
}

/** usage 远程面挂载失败的可读原因；没失败（或挂载中）时为 `undefined`。 */
export function usageRemoteProblem(ctx: ClientSeamContext): string | undefined {
  return ensureUsageRemote(ctx).error();
}

/** 侧边栏卡片该显示哪一家（providerId）；没有开启的厂商时为 `undefined`。 */
let sidebarVendorValue: string | undefined;

/** 侧边栏参与显示的厂商清单（按标签页顺序，全部关闭时为空）。 */
let sidebarVendorsValue: string[] = [];

/** 侧边栏显式勾中的账号键（`vendor:ref`）。 */
let sidebarAccountKeysValue: string[] = [];

/** 侧边栏账号筛选是否被显式配置过。 */
let sidebarSelectionConfiguredValue = false;

/** 上一次读到的各厂商读数（跨挂载保留，避免首帧空白）。 */
let statusesValue: Record<string, VendorUsageStatus | undefined> = {};

/** 上一次读到的各厂商读数（同步；从没读过时为空对象）。 */
export function sidebarStatuses(): Record<string, VendorUsageStatus | undefined> {
  return statusesValue;
}

/** 记下一次各厂商读数（每次轮询/补读回来后调用）。 */
export function noteSidebarStatuses(value: Record<string, VendorUsageStatus | undefined>): void {
  statusesValue = { ...value };
}

/** 上一次读到的「最近一次请求的账号」（跨挂载保留，避免首帧闪烁）。 */
let lastUsedValue: { vendor: string; account: string; model: string; at: number } | undefined;

/** 上一次读到的「最近一次请求的账号」（同步；没有时为 `undefined`）。 */
export function sidebarLastUsed(): { vendor: string; account: string; model: string; at: number } | undefined {
  return lastUsedValue;
}

/** 记下一次「最近一次请求的账号」（`undefined` 时保留旧值）。 */
export function noteLastUsed(
  value: { vendor: string; account: string; model: string; at: number } | undefined,
): void {
  if (value !== undefined) lastUsedValue = value;
}

/** 当前侧边栏厂商的设置文档值（轮询间隔等设置从此读取）。 */
let sidebarVendorSettingsValue: Record<string, unknown> | undefined;

/** 存储是否已被一次非空的设置读取 seed 过。 */
let sidebarVendorSeededValue = false;

const sidebarVendorListeners = new Set<(vendor: string | undefined) => void>();
const sidebarSettingsListeners = new Set<() => void>();
const sidebarVendorsListeners = new Set<(vendors: string[]) => void>();

/**
 * 刷新本页（等价于按 F5；非浏览器环境为空操作）。
 */
export function reloadPage(): boolean {
  const location = (globalThis as { location?: { reload?: () => void } }).location;
  if (location === undefined || typeof location.reload !== "function") return false;
  location.reload();
  return true;
}

/** 共享界面（侧边栏卡片 / 中栏面板）是否已在本页注册成功。 */
let sharedSurfacesRegistered = false;

/** 记一次共享界面注册成功。 */
export function noteSharedSurfacesRegistered(): void {
  sharedSurfacesRegistered = true;
}

/** 共享界面是否注册过（设置页据此决定是否提示刷新页面）。 */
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

/** 存储是否已 seed（有过一次非空读取）。 */
export function sidebarVendorSeeded(): boolean {
  return sidebarVendorSeededValue;
}

/** 当前侧边栏可见厂商清单（空数组 = 一家都没开）。 */
export function sidebarVendorList(): string[] {
  return sidebarVendorsValue;
}

/** 侧边栏勾中的账号键（空 + 未配置 = 全部账号）。 */
export function sidebarAccountKeys(): string[] {
  return sidebarAccountKeysValue;
}

/** 侧边栏账号筛选是否被显式配置过。 */
export function sidebarSelectionConfigured(): boolean {
  return sidebarSelectionConfiguredValue;
}

/** 订阅侧边栏可见厂商或筛选清单变化。 */
export function subscribeSidebarVendors(listener: (vendors: string[]) => void): () => void {
  sidebarVendorsListeners.add(listener);
  return () => {
    sidebarVendorsListeners.delete(listener);
  };
}

/** 订阅侧边栏主厂商开关变化。 */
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
 * 用一次设置快照读取更新开关存储（唯一的写入口；空快照不写入也不 seed）。
 */
export function noteSidebarSnapshots(
  entries: readonly VendorEntry[],
  snapshots: readonly VendorSnapshot[],
): void {
  if (snapshots.length === 0) return;
  const map: Record<string, VendorSnapshot> = {};
  for (const snapshot of snapshots) map[snapshot.ns] = snapshot;
  const entry = sidebarVendorOf(entries, map);
  const vendor = entry?.providerId;
  const nextVendors = sidebarScopeOf(entries, map);
  const vendorsChanged =
    nextVendors.length !== sidebarVendorsValue.length ||
    nextVendors.some((item, index) => item !== sidebarVendorsValue[index]);
  sidebarVendorsValue = nextVendors;
  sidebarVendorSeededValue = true;
  const nextSettings = entry === undefined ? undefined : map[entry.ns]?.value;
  const settingsChanged = nextSettings !== sidebarVendorSettingsValue;
  sidebarVendorSettingsValue = nextSettings;
  statusReadingTtlMs = quotaRefreshMs(nextSettings?.["quotaRefreshMinutes"]);
  if (settingsChanged) for (const listener of [...sidebarSettingsListeners]) listener();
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
  if (vendorsChanged || selectionChanged) {
    for (const listener of [...sidebarVendorsListeners]) listener(nextVendors);
  }
  if (vendor === sidebarVendorValue) return;
  sidebarVendorValue = vendor;
  for (const listener of [...sidebarVendorListeners]) listener(vendor);
}

/** 设置镜像是否已启动（模块级守卫）。 */
let sidebarMirrorStarted = false;

/**
 * 启动插件级的设置镜像：首读一次 + 订阅 `settings/document-updated` 事件并按微任务合并重读。
 */
export function startSidebarMirror(ctx: ClientSeamContext, entries: readonly VendorEntry[]): void {
  if (sidebarMirrorStarted) return;
  sidebarMirrorStarted = true;
  const read = (): void => {
    void describeVendorSnapshots(ctx, entries).then((snapshots) => noteSidebarSnapshots(entries, snapshots));
  };
  read();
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

/** 凭据失效订阅是否已建立（apply 期一次）。 */
let credentialWatchStarted = false;

/** 凭据变更时让状态与额度缓存失效（覆盖设置页关闭期间完成的网页登录）。 */
function watchCredentialInvalidation(ctx: ClientSeamContext): void {
  if (credentialWatchStarted) return;
  credentialWatchStarted = true;
  subscribeCredentials(ctx, () => {
    statusReadings.clear();
    quotaReadings.clear();
  });
}

/**
 * 启动插件级共享状态：usage 远程面 + 设置镜像 + 凭据失效订阅（幂等）。
 */
export function startSharedState(ctx: ClientSeamContext, entries: readonly VendorEntry[]): void {
  ensureUsageRemote(ctx);
  startSidebarMirror(ctx, entries);
  watchCredentialInvalidation(ctx);
}

/** 复位全部模块级共享状态（测试隔离钩子）。 */
export function resetSeams(): void {
  sharedUsage?.dispose();
  sharedUsage = undefined;
  usageReadyListeners.clear();
  updateCheckCache = undefined;
  sharedSurfacesRegistered = false;
  sidebarVendorValue = undefined;
  sidebarVendorsValue = [];
  sidebarAccountKeysValue = [];
  sidebarSelectionConfiguredValue = false;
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
