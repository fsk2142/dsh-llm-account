/**
 * 侧边栏额度卡片 —— 用户的第一诉求（规格 §8.1）。
 *
 * 要修掉的旧缺陷：旧卡片显示「配置里固定的那个账号」，而多账号轮换是每次请求临时决定的，
 * 用量打满被自动切走后卡片数字不变。所以本卡片显示的是**生效账号**（`status().effective`）。
 *
 * 纪律与其它卡片相同（Ruling 22/29）：**纯 props → 元素树**，没有 Hook、没有内部状态，也不会在
 * 这里发起任何请求 —— 轮询由 `seams.ts` 的控制器按挂载/开关状态起停。
 *
 * 视觉：
 * - **整张卡片就是一个按钮**：点哪里都打开用量面板。原先底部那个「打开用量面板」通栏按钮
 *   删掉了 —— 它占一整行却只做一件「点卡片」也能做的事；
 * - **手动刷新搬到面板里**：侧边栏是常驻的窄条，上面摆一个刷新图标容易被误点，而它要刷的
 *   本来就是面板里的东西；
 * - 额度一行放下**三档**（5 小时 / 每周 / 每月）：每档一列「名称 + 剩余百分比 + 细条」，
 *   不再只报 5 小时。
 *
 * 收起态（槽位只有 ~35px）仍然只渲染一个图标按钮，动作与整卡点击相同。
 * @module dsh-llm-account/src/client/sidebar-card
 */
import { createElement, type ReactElement, type ReactNode } from "react";

import { CSS_CLASS, cls } from "./css";
import { failureText } from "./failure-text";
import { UsageIcon } from "./icons";
import { fallbackQuotaWindows, quotaMeter, quotaReading, quotaResetDateText, quotaWindowLabel } from "./quota";
import type { AccountUsageStatus, QuotaWindow, VendorUsageStatus } from "./usage-contract";

/** 卡片属性。 */
export interface SidebarCardProps {
  t: (key: string) => string;
  /** 要显示的厂商状态；还没读到时为 `undefined`。 */
  status: VendorUsageStatus | undefined;
  /**
   * 这家厂商**显示名**的文案键（`vendor.commandcode` 等）。
   *
   * 为什么不从 `status.vendor` 反推：那台里存的是 providerId（`dsh-opencode-go`），
   * 与词表键不是一一对应的拼写，反推会猜错。容器手里本来就有 `entry.labelKey`。
   */
  vendorLabelKey?: string | undefined;
  /**
   * 要显示**哪一个账号**（账号级轮播，2026-10-19）。
   *
   * 轮播器算出当前该显示哪个 (厂商, 账号) 对，把 ref 传进来。缺省时退回「这家当前使用的
   * 账号」—— 那样多账号的厂商永远只显示一个。
   */
  accountRef?: string | undefined;
  /**
   * `accountRef` 所属**厂商**的 providerId（`commandcode` / `opendesign` / `dsh-opencode-go`）。
   *
   * ## 为什么必须显式传（2026-11-10 报障：账号与厂商名错配）
   *
   * 症状：侧边栏显示「Default `[OpenCode]`」却把厂商标成 `Open Design`，用户看到
   * 「账号信息对应不上」。
   *
   * 根因是两个字段来源不同：
   *
   * | 字段 | 来源 |
   * | --- | --- |
   * | 账号名 | `status` 里按 `accountRef` 找，找不到就退到 `configured` 的**第一个** |
   * | 厂商名 | `target.vendor`（轮播器认为该显示的那家） |
   *
   * 而 `status` 每拍只装**一家**（`readVendor = vendor ?? vendors[0]`）。刚切换目标、
   * 或那一拍读失败时，`status` 还是上一家的 —— 于是 `accountRef` 在这份读数里找不到，
   * 账号名退回上一家的第一个账号，厂商名却是新的。缝合结果就是这么来的。
   *
   * 修法：把目标厂商一并传进来，由卡片**自己校验**「这份读数是不是那家的」。
   * 不是那家就不渲染账号细节（不猜），而不是拿别家的账号顶上去。
   */
  accountVendor?: string | undefined;
  /** 打开中栏仪表盘。**整张卡片**点下去就是这个动作。 */
  onOpen: () => void;
  /**
   * 最近一次读取的失败原因（宿主给出的可读文本）；读取正常时为 `undefined`。
   *
   * 存在的理由是把「读失败」和「读取中/无账号」分开：两者都表现为没有额度数字，但成因
   * 完全相反 —— 把一次瞬时故障显示成「正在读取账号信息」是谎报（参考实现的
   * 用量胶囊在失败时给的是失败提示 + 「上次数据」，不是空态）。
   */
  failure?: string;
  /** 当前显示的是上一次成功读到的数据（失败时保留），不是刚刚读到的。 */
  stale?: boolean;
}

/**
 * 一行里要显示的三档窗口，按这个顺序找（键的写法各家不一，见 {@link windowOfKind}）。
 *
 * 需求：「看看能不能在一行空间内显示 5 小时、一周、一个月的额度消耗情况」。
 * 找不到的档位**不占位**（`undefined` 直接跳过）——三家并不都有月度窗口：
 *
 * - **Open Design**：厂商只发五小时与每周两档，**没有月度**（曾本地补过一个，2026-10-23 移除）；
 * - **Command Code**：月度来自 `credits` 的 `monthlyCredits`（真实余额派生）；
 * - **OpenCode Go**：月度来自 `usage.monthly`（厂商 API 直接给）。
 */
const ROW_KINDS: readonly { kind: "five-hour" | "week" | "month"; keys: readonly string[] }[] = [
  { kind: "five-hour", keys: ["fiveHour", "5h", "5H", "rolling"] },
  { kind: "week", keys: ["weekly", "week", "Weekly"] },
  { kind: "month", keys: ["monthly", "month", "monthlyCredits", "Monthly"] },
];

/**
 * 从窗口列表里挑出某一档。
 * @param windows - 归一化后的窗口。
 * @param kind - 目标档位。
 * @returns 该档窗口；没有就是 `undefined`（不占位）。
 */
function windowOfKind(windows: readonly QuotaWindow[], kind: "five-hour" | "week" | "month"): QuotaWindow | undefined {
  const wanted = ROW_KINDS.find((entry) => entry.kind === kind);
  if (wanted === undefined) return undefined;
  for (const key of wanted.keys) {
    const hit = windows.find((window) => window.key === key);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/**
 * 侧边栏额度卡片。
 * @param props - 见 {@link SidebarCardProps}。
 * @returns 元素树。
 */
export function SidebarCard(props: SidebarCardProps): ReactElement {
  const { t, status } = props;
  // `effective` 在契约里是**可省略**字段（`effective?: { ref; at }`），而这份数据跨远程边界
  // 传输 —— 一个把 `undefined` 序列化成 `null` 的中间层就会让 `null !== undefined` 成立，
  // 接着 `effective.ref` 在**渲染路径**上抛错，整块侧边栏变空白。所以这里把 `null` 一律
  // 收敛成「没有生效账号」。
  const effective = status?.effective ?? undefined;
  // `accounts` 是跨边界传输的数组：存在但**不是数组**时 `.find` 一样会抛（旧宿主、
  // 半成品载荷），而这是侧边栏的渲染路径 —— 抛了整块卡片变空白。收敛成空数组，
  // 并逐项剔除 null/非对象坏行，避免后续 filter/find 再次抛错。
  const rows: readonly AccountUsageStatus[] = (Array.isArray(status?.accounts) ? status.accounts : []).filter(
    (account): account is AccountUsageStatus => typeof account === "object" && account !== null,
  );
  /*
   * **这份读数是不是目标厂商的**（2026-11-10 修账号/厂商错配）。
   *
   * `accountVendor` 是轮播器认为该显示的那家；`status.vendor` 是**这份读数实际来自**
   * 那家。两者不一致时，`rows` 里根本没有目标账号 —— 旧实现会在这里退到
   * `rows.find(configured)`（= 上一家的第一个账号），于是标题显示 A 家的账号名、
   * 厂商名却是 B 家。现在：不是那家就不猜。
   *
   * 兼容：调用方没传 `accountVendor`（旧宿主/旧测试）时视为「不知道」，保持旧行为 ——
   * 不能因为新增字段就让整张卡片消失。
   */
  const vendorMatches =
    props.accountVendor === undefined || status?.vendor === undefined
      ? true
      : props.accountVendor === status.vendor;
  // 轮播到的那一个账号优先（账号级轮播 2026-10-19）；没指定才退回「这家的当前账号」。
  const wantedRow =
    props.accountRef === undefined || !vendorMatches
      ? undefined
      : rows.find((account) => account.ref === props.accountRef && account.configured === true && account.invalid !== true);
  const effectiveRow =
    effective === undefined || !vendorMatches
      ? undefined
      : rows.find((account) => account.ref === effective.ref && account.configured === true && account.invalid !== true);
  // 还没有请求时 effective 可能为空，但用户已经指定/自动选中了当前账号：优先显示它。
  /*
   * 读数与目标厂商不一致时**不再**做那几级「退到某个账号」的猜测 —— 那些兜底值全都
   * 来自这份不相干的读数，猜出来的必然是别家的账号。宁可显示「读取中」，也不显示错的。
   */
  const currentRow = vendorMatches
    ? wantedRow ??
      effectiveRow ??
      rows.find((account) => account.active === true && account.configured === true && account.invalid !== true) ??
      rows.find((account) => account.effective === true && account.configured === true && account.invalid !== true) ??
      rows.find((account) => account.configured === true && account.invalid !== true)
    : undefined;
  const hasData = status !== undefined && currentRow !== undefined;
  const configuredRows = rows.filter((account) => account.configured === true);
  const allConfiguredInvalid = vendorMatches && configuredRows.length > 0 && configuredRows.every((account) => account.invalid === true);
  const emptyState = !vendorMatches || status === undefined
    ? "loading"
    : configuredRows.length === 0
      ? "no-account"
      : allConfiguredInvalid
        ? "no-valid-account"
        : undefined;
  const emptyNote = emptyState === "loading"
    ? createElement("p", { key: "loading", "data-sidebar-empty": "loading", className: CSS_CLASS.empty }, t("sidebar.loading"))
    : emptyState === "no-valid-account"
      ? createElement("p", { key: "no-valid-account", "data-sidebar-empty": "no-valid-account", className: CSS_CLASS.empty }, t("sidebar.noValidAccount"))
      : createElement("p", { key: "no-account", "data-sidebar-empty": "no-account", className: CSS_CLASS.empty }, t("sidebar.noAccount"));

  return createElement(
    // 外壳只负责「有多宽」：宿主侧边栏收起时这个槽位只有 ~35px，整张卡片放不下（会向左溢出
    // 到窗口外）。外壳用容器查询把宽度告诉内部，窄的时候只渲染一个图标按钮。
    "div",
    { className: CSS_CLASS.sidebarShell },
    // —— 展开态：**整张卡片**是按钮 ——
    //
    // 为什么用 `<button>` 包住整块而不是给 div 挂 onClick：键盘可达（Tab + 回车）、
    // 语义正确（读屏会念「按钮」）、并且不需要自己处理焦点环。里面不再套别的按钮
    // （HTML 不允许嵌套 button），所以刷新入口已经搬到面板里。
    createElement(
      "button",
      {
        type: "button",
        "data-card": "sidebar-quota",
        "data-sidebar-open": "true",
        "data-sidebar-whole": "true",
        "aria-label": `${titleOf(props, currentRow)} · ${t("sidebar.open")}`,
        title: t("sidebar.open"),
        className: cls(CSS_CLASS.sidebar, CSS_CLASS.sidebarButton),
        onClick: () => props.onOpen(),
      },
      createElement(
        "div",
        { className: CSS_CLASS.sidebarHead },
        createElement(
          "h3",
          { "data-sidebar-title": "true" },
          // 标题 = 账号名 · 厂商名。
          // 厂商名放在同一行，用 `·` 分隔：侧边栏只有两百多像素，多占一行会把额度条挤下去。
          createElement("span", { "data-sidebar-account": "true" }, titleOf(props, currentRow)),
          vendorOf(props) === undefined
            ? null
            : createElement("span", { "data-sidebar-vendor": "true", className: CSS_CLASS.sidebarVendor }, vendorOf(props)),
        ),
        // 套餐徽标靠**右对齐**。
        // 读不到套餐时不占位。只显示档位名，不带金额、也不加悬浮提示 ——
        // 需求 明确不要那个提示（一行能读到的信息不必再藏进 title）。
        planBadgeOf(currentRow) === undefined
          ? null
          : createElement(
              "span",
              {
                "data-sidebar-plan": planBadgeOf(currentRow),
                className: CSS_CLASS.sidebarPlan,
              },
              planBadgeOf(currentRow),
            ),
      ),
      ...(hasData
        ? [
            // 两行：第一行 5 小时（带重置时间），第二行周 + 月。
            ...quotaRows(props, currentRow),
            // 有账号数据、但**没有 5 小时/每周这两档**时如实说明（需求：
            // 「小时额度信息和周额度信息没有的话也不能显示月度额度信息啊」）——
            // 不拿月度顶替，也不留一片空白让人以为卡坏了。
            ...(quotaRows(props, currentRow).length === 0
              ? [
                  createElement(
                    "p",
                    { key: "no-short-window", "data-sidebar-empty": "short-window", className: CSS_CLASS.empty },
                    t("sidebar.noShortWindow"),
                  ),
                ]
              : []),
          ]
        : [
            // 没有可显示的数据：失败时说失败（附上一次数据标记），什么都没发生过时才说
            // 「还没有请求」—— 前者是故障，后者是空态，混为一谈就是谎报。
            props.failure === undefined
              ? [emptyNote]
              : [
                  // 全部失效是账号状态本身，失败只是这次读取没成功；先说明状态，再附原因。
                  ...(allConfiguredInvalid ? [emptyNote] : []),
                  failureNote(props),
                ],
          ]),
      currentRow?.quotaStale === true
        ? createElement("small", { "data-quota-stale": currentRow.ref, className: CSS_CLASS.note }, t("usage.stale"))
        : null,
      ...(hasData && props.failure !== undefined ? [failureNote(props)] : []),
    ),
    // —— 收起态：只有这一个图标按钮（同一个动作） ——
    createElement(
      "div",
      { className: CSS_CLASS.sidebarCompact },
      createElement(
        "button",
        {
          type: "button",
          "data-sidebar-open": "true",
          "data-sidebar-compact": "true",
          "aria-label": t("sidebar.open"),
          title: t("sidebar.open"),
          className: CSS_CLASS.icon,
          onClick: () => props.onOpen(),
        },
        createElement(UsageIcon, null),
      ),
    ),
  );
}

/**
 * 额度概览：**两行**，每行一条「标签 — 进度条 — 重置时间」。
 *
 * 第一行 5 小时档、第二行周档。为什么不并排：侧边栏只有两百多像素宽，并排后档位名要截断、
 * 重置时间完全放不下；横排一行一条才塞得下这三样，而且和「还剩多少 + 什么时候恢复」的
 * 阅读顺序一致。
 *
 * 缺少某一档时**不占位**（三家并不都有周窗口）。两档都缺时**一行都不画**，由调用方
 * 显示「没有短周期数据」的说明 —— 绝不拿月度等其它档位顶替（需求：
 * 「小时额度信息和周额度信息没有的话也不能显示月度额度信息啊」）。
 * @param props - 卡片属性。
 * @param row - 当前账号。
 * @returns 要追加的行元素。
 */
function quotaRows(props: SidebarCardProps, row: AccountUsageStatus | undefined): ReactNode[] {
  const { t } = props;
  const vendor = props.status?.vendor ?? "";
  const windows = row?.quota?.windows?.length ? row.quota.windows : fallbackQuotaWindows(vendor);
  const fiveHour = windowOfKind(windows, "five-hour");
  const week = windowOfKind(windows, "week");
  const shown = [fiveHour, week].filter((item): item is QuotaWindow => item !== undefined);
  /**
   * **只显示「5 小时」与「每周」这两档**。
   *
   * 以前的兜底是「一档都认不出来就用第一个能读的窗口」——于是当小时/周读数缺失、只剩月度窗口
   * 时，界面会**单独显示月度额度**。那是不对的：侧边栏的版式与语义就是「本周期还剩多少」的
   * 短周期视图，缺了短周期数据时正确做法是**如实说没有**，而不是拿一档不相干的数字顶上去
   * （需求：「小时额度信息和周额度信息没有的话也不能显示月度额度信息啊」）。
   */
  const rows = shown;
  if (rows.length === 0) return [];
  // **外层网格**：三列定义在容器上，两行共享同一套列宽 —— 这是两条进度条对齐的前提
  // （每行各写一套网格时，标签宽度不同会让后两列错开）。
  return [
    createElement(
      "div",
      { key: "windows", "data-sidebar-windows": "true", className: CSS_CLASS.sidebarWindows },
      // 表头：把「中间那列是条、右边那列是重置时间」讲清楚，也让两行的对齐有参照物
      //。
      createElement(
        "div",
        { key: "head", "data-sidebar-head": "true", className: CSS_CLASS.sidebarWindowsHead },
        createElement("span", { className: CSS_CLASS.sidebarWindowLabel }, t("sidebar.usagePeriod")),
        createElement("span", null, ""),
        createElement("span", null, ""),
        createElement("span", { className: CSS_CLASS.sidebarWindowReset }, t("sidebar.resetTime")),
      ),
      ...rows.map((window, index) =>
        createElement(
          "div",
          {
            key: window.key,
            "data-sidebar-row": index === 0 ? "primary" : "secondary",
            className: CSS_CLASS.sidebarRowPrimary,
          },
          sidebarMeter(t, window),
        ),
      ),
    ),
  ];
}
/**
 * 一档窗口的一行读数：**标签 — 进度条 — 重置时间**（横向三样，需求 定稿）。
 *
 * 条的长度是两个读数的比值：左侧填色 = **剩余**比例（与 QuotaBar 同一口径），
 * 所以「条越长越安全」。百分比数字不再单列一行 —— 条本身已经表达了比例，重置时间更重要。
 *
 * 缺失数据时的表现：条不填色、重置时间写「未知」，都不猜成 0。
 * @param t - 取词。
 * @param window - 该档窗口。
 * @returns 一行元素。
 */
function sidebarMeter(t: (key: string) => string, window: QuotaWindow): ReactElement {
  const meter = quotaMeter(window);
  const remaining = meter === undefined ? undefined : Math.max(0, Math.min(100, 100 - meter.percent));
  // 「不限」是端点给的事实，与「读不到」不是一回事。
  const unlimited = window.unlimited === true;
  const reading = quotaReading(window);
  const level = unlimited ? "unlimited" : remaining === undefined ? "missing" : remaining > 0 ? "ok" : "error";
  // 日期格式（`10-19 20:00`）而不是「今天/明天」：两行上下并排时相对说法对不齐，
  // 也不好比较。
  const reset = quotaResetDateText(window.resetAt, Date.now(), window.resetEstimated === true) ?? t("quota.resetUnknown");
  const bar =
    meter === undefined || unlimited
      ? null
      : createElement("span", {
          "data-quota-bar-fill": window.key,
          "data-level": level,
          className: CSS_CLASS.quotaBarFill,
          style: { width: `${remaining}%` },
        });
  return createElement(
    "div",
    {
      key: window.key,
      "data-sidebar-window": window.key,
      "data-sidebar-window-shape": reading.shape,
      "data-sidebar-window-level": level,
      className: CSS_CLASS.sidebarWindow,
    },
    createElement("span", { className: CSS_CLASS.sidebarWindowLabel }, quotaWindowLabel(t, window.key)),
    createElement(
      "span",
      // aria-label 给读屏：条是纯视觉的，把「还剩多少」说出来。
      {
        "data-sidebar-track": window.key,
        "aria-label": unlimited ? t("quota.unlimited") : remaining === undefined ? t("account.quotaMissing") : `${remaining}%`,
        className: CSS_CLASS.sidebarWindowTrack,
      },
      bar,
    ),
    createElement(
      "small",
      // 剩余百分比：条表达比例，这列给出确切数字（不用点开面板就能核对）。
      { "data-sidebar-value": window.key, className: CSS_CLASS.sidebarWindowValue },
      unlimited ? t("quota.unlimited") : remaining === undefined ? t("account.quotaMissing") : `${remaining}%`,
    ),
    createElement(
      "small",
      { "data-sidebar-reset": window.resetAt ?? "unknown", className: CSS_CLASS.sidebarWindowReset },
      reset,
    ),
  );
}

/**
 * 失败提示行：可读的原因文案 + 「上次数据」标记。
 *
 * 原因文本由容器从宿主读数里带出来（`status.failures`）；没有文本时只显示通用文案，
 * 不留一行光秃秃的「失败」。诊断原文（端点短名之类的英文）翻成人话再上屏，原文留在
 * `data-sidebar-failure-detail` 上供排查；认不出的形状原样显示。
 */
function failureNote(props: SidebarCardProps): ReactElement {
  const { t } = props;
  const detail = sidebarFailureDetail(props);
  return createElement(
    "p",
    {
      key: "failure",
      "data-sidebar-failure": "true",
      className: CSS_CLASS.failure,
      ...(detail === "" ? {} : { "data-sidebar-failure-detail": detail }),
    },
    t("usage.failed"),
    detail === "" ? "" : `：${failureText(t, detail)}`,
    props.stale === true ? createElement("small", { key: "stale", "data-sidebar-stale": "true" }, `（${t("usage.stale")}）`) : null,
  );
}

/** 失效账号的名称/ref 只允许出现在账户列表，不进入侧边栏失败详情。 */
function sidebarFailureDetail(props: SidebarCardProps): string {
  let detail = props.failure ?? "";
  const status = props.status;
  if (status === undefined || (props.accountVendor !== undefined && status.vendor !== props.accountVendor)) return "";
  const rows = Array.isArray(status.accounts) ? status.accounts : [];
  for (const account of rows) {
    if (typeof account !== "object" || account === null || account.invalid !== true) continue;
    if (account.label !== "") detail = detail.replaceAll(`"${account.label}"`, `"${props.t("account.invalid")}"`);
    if (account.ref !== "") detail = detail.replaceAll(account.ref, props.t("account.invalid"));
  }
  return detail;
}

/** 卡片标题：只显示当前账号名称；没有账号时用页面名兜底。 */
function titleOf(props: SidebarCardProps, row: AccountUsageStatus | undefined): string {
  if (props.accountVendor !== undefined && props.status?.vendor !== props.accountVendor) return props.t("nav");
  const effective = props.status?.effective ?? undefined;
  const statusRows = Array.isArray(props.status?.accounts)
    ? props.status.accounts.filter((account): account is AccountUsageStatus => typeof account === "object" && account !== null)
    : [];
  const effectiveRow = effective === undefined
    ? undefined
    : statusRows.find((account) => account.ref === effective.ref && account.configured === true && account.invalid !== true);
  const account = row?.label ?? effectiveRow?.label ?? "";
  return account === "" ? props.t("nav") : account;
}

/**
 * 这家厂商的显示名（`Command Code` / `Open Design` / `OpenCode`）。
 *
 * 需求：「侧边栏现在只有账号名显示，没有对应个网关厂商显示了」——
 * 多账号轮播到别家时，光看账号名分不清是哪家。
 * @param props - 卡片属性。
 * @returns 显示名；认不出这家时为 `undefined`（不占位）。
 */
function vendorOf(props: SidebarCardProps): string | undefined {
  const key = props.vendorLabelKey;
  if (key === undefined || key === "") return undefined;
  const label = props.t(key);
  // `t()` 对词表里没有的键通常原样返回键名（形如 `vendor.xxx`）：那种情况不显示，
  // 否则界面上会冒出一串内部标识符。
  return label === key || label === "" ? undefined : label;
}

/**
 * 当前套餐的**短徽标**（`[GOAT]` / `[GO]` / `[PRO]`…），显示在标题行右侧。
 *
 * 需求：「套餐建议加一个[]括起来，另外都用大写表示」——
 * 方括号把它与账号名、厂商名区分开（否则一长串会被读成同一个名字）；
 * 大写是档位标识的惯例写法。
 *
 * 只取档位名：徽标要能塞进一行且不换行。
 * @param row - 当前账号。
 * @returns 带方括号的徽标文字；没有套餐信息时 `undefined`（不占位）。
 */
function planBadgeOf(row: AccountUsageStatus | undefined): string | undefined {
  const plan = row?.quota?.plan;
  if (plan === undefined) return undefined;
  const name = (plan.name ?? plan.id).trim();
  return name === "" ? undefined : `[${name.toUpperCase()}]`;
}
