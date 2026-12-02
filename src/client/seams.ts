/**
 * 客户端接缝层聚合入口。
 *
 * 按职责拆分为以下高内聚子模块，同时在此保持完整重导出，确保现有调用方与测试的导入路径零破坏：
 * - `./seams-types`：宿主接缝与容器类型定义
 * - `./seams-remote`：远程通信、设置读写、凭据订阅、面板选择与 CSV 下载
 * - `./seams-state`：插件级共享状态、读数缓存与侧边栏设置镜像
 * - `./seams-sidebar`：侧边栏底部额度卡片注册、轮询控制与容器
 * - `./seams-dashboard`：中栏仪表盘面板与共享界面常驻注册
 * - `./seams-page-hooks`：设置页登录轮询、插件更新与用量报表 Hook
 * - `./seams-page`：设置页连接容器与错误边界
 *
 * @module dsh-llm-account/src/client/seams
 */
export type {
  AccountActionResult,
  ClientSeamContext,
  ConnectedPageOptions,
  DiscoveryProblem,
  RemoteService,
  RemoteSettings,
  SidebarCardController,
  SidebarCardRegistration,
  UsageRemoteHandle,
  VendorDiscovery,
} from "./seams-types";

export {
  canSelectPanel,
  describeVendorSnapshots,
  discoverVendors,
  dispatchAccountAction,
  downloadCsv,
  mountUsageRemote,
  readAccounts,
  readInstalledVersion,
  readModels,
  readStatus,
  readStatusDetail,
  remoteOf,
  saveSettings,
  selectPanel,
  subscribeCredentials,
} from "./seams-remote";

export {
  CATALOG_READING_TTL_MS,
  completeReading,
  ensureUsageRemote,
  noteLastUsed,
  noteSharedSurfacesRegistered,
  noteSidebarSnapshots,
  noteSidebarStatuses,
  onUsageReady,
  quotaRefreshMs,
  reloadPage,
  resetSeams,
  sharedSurfacesReady,
  SIDEBAR_POLL_MS,
  sidebarAccountKeys,
  sidebarLastUsed,
  sidebarSelectionConfigured,
  sidebarStatuses,
  sidebarVendor,
  sidebarVendorList,
  sidebarVendorSeeded,
  sidebarVendorSettings,
  startSharedState,
  startSidebarMirror,
  STATUS_READING_TTL_MS,
  subscribeSidebarSettings,
  subscribeSidebarVendor,
  subscribeSidebarVendors,
  usageNamespace,
  usageRemoteProblem,
} from "./seams-state";

export {
  backoffInterval,
  createSidebarCardController,
  createSidebarCardView,
  registerSidebarCard,
  SIDEBAR_CARD_ID,
  SIDEBAR_POLL_MAX_MS,
  SIDEBAR_SLOT,
} from "./seams-sidebar";

export {
  createDashboardView,
  DASHBOARD_PANEL_ID,
  MAIN_SLOT,
  registerPanelCard,
  registerSharedSurfaces,
} from "./seams-dashboard";

export {
  LOGIN_POLL_MAX_MISSES,
  LOGIN_POLL_MS,
  LOGIN_WAITING_TTL_MS,
  shouldPollLogin,
} from "./seams-page-hooks";

export { createConnectedPage } from "./seams-page";
