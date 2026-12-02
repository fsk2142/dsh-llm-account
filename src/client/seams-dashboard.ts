/**
 * 中栏仪表盘（`main` 插槽）与共享常驻界面（侧边栏卡片 + 中栏面板）的注册与连接容器。
 *
 * @module dsh-llm-account/src/client/seams-dashboard
 */
import { createElement, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { RenderBoundary } from "./boundary";
import { CSS_CLASS } from "./css";
import { Dashboard } from "./dashboard";
import { FEATURE_TAB_NS } from "./page-state";
import type { VendorEntry } from "./registry";
import {
  callRemote,
  readStatusDetail,
  remoteValueDetailed,
  reportOf,
  selectPanel,
  slotsOf,
  USAGE_REPORT_WINDOW,
} from "./seams-remote";
import { createSidebarCardView, registerSidebarCard, SIDEBAR_CARD_ID } from "./seams-sidebar";
import {
  noteSharedSurfacesRegistered,
  noteStatusReading,
  onUsageReady,
  usageNamespace,
  usageRemoteProblem,
} from "./seams-state";
import type { ClientSeamContext } from "./seams-types";
import { AccountUsageBlock } from "./usage-card";
import type { UsageReportView, VendorUsageStatus } from "./usage-contract";

/** 中栏面板的插槽名。 */
export const MAIN_SLOT = "main";

/** 中栏仪表盘的面板 key（`layout.selectPanel` 用它打开/关闭）。 */
export const DASHBOARD_PANEL_ID = "llm-account-dashboard";

/**
 * 把中栏面板注册进 `main` 插槽（使用 `key` 而非 `id`，重复回调时先撤销旧条目）。
 */
export function registerPanelCard(
  ctx: ClientSeamContext,
  registration: { key: string; locale: string; component: unknown; face?: () => Record<string, unknown> },
): () => void {
  const slots = slotsOf(ctx);
  if (slots === undefined) return () => undefined;
  let unregister: (() => void) | undefined;
  const disposeAll = (): void => {
    const off = unregister;
    unregister = undefined;
    if (typeof off === "function") off();
  };
  try {
    slots.inject(MAIN_SLOT, () => {
      try {
        disposeAll();
        const off = slots.register(
          {
            name: MAIN_SLOT,
            key: registration.key,
            locale: registration.locale,
            inject: registration.face ?? (() => ({ hooks: {} })),
          },
          registration.component,
        );
        unregister = typeof off === "function" ? (off as () => void) : undefined;
        return off;
      } catch (error) {
        console.error("[dsh-llm-account] could not re-register the centre-column panel:", error);
        return () => undefined;
      }
    });
  } catch (error) {
    console.error("[dsh-llm-account] could not register the centre-column panel:", error);
  }
  return disposeAll;
}

/**
 * 造中栏仪表盘容器组件：挂载时读一次，之后仅由显式「刷新」按钮触发，不做常驻轮询。
 */
export function createDashboardView(options: {
  ctx: ClientSeamContext;
  entries: readonly VendorEntry[];
  t: (key: string) => string;
  onClose: () => void;
}): () => ReactElement {
  const { ctx, entries, t } = options;
  return function ConnectedDashboard(): ReactElement {
    const [statuses, setStatuses] = useState<Record<string, VendorUsageStatus | undefined>>({});
    const [problem, setProblem] = useState<string | undefined>(undefined);
    const [usageReport, setUsageReport] = useState<UsageReportView | undefined>(undefined);
    const [refreshing, setRefreshing] = useState(false);

    const load = async (): Promise<void> => {
      const usage = usageNamespace(ctx);
      if (usage === undefined) {
        setProblem(usageRemoteProblem(ctx) ?? t("usage.remoteUnavailable"));
        return;
      }
      await Promise.all([
        Promise.all(
          entries.map(async (entry) => ({ entry, detail: await readStatusDetail(usage, entry.providerId) })),
        ).then((results) => {
          const nextStatuses: Record<string, VendorUsageStatus | undefined> = {};
          const problems: string[] = [];
          for (const result of results) {
            const vendor = result.entry.providerId;
            const status = result.detail.status;
            nextStatuses[vendor] = status === undefined ? undefined : noteStatusReading(vendor, status);
            if (result.detail.problem !== undefined) problems.push(result.detail.problem);
          }
          setStatuses(nextStatuses);
          setProblem(problems[0]);
        }),
        usage.usageReport === undefined
          ? Promise.resolve()
          : remoteValueDetailed<UsageReportView>(callRemote(() => usage.usageReport?.(USAGE_REPORT_WINDOW))).then(
              (detail) => {
                if (!detail.ok) return;
                setUsageReport(reportOf(detail.value));
              },
            ),
      ]);
    };

    const refresh = (): void => {
      setRefreshing(true);
      void load()
        .catch(() => undefined)
        .finally(() => {
          setRefreshing(false);
        });
    };

    useEffect(() => {
      void load();
      return onUsageReady(ctx, (namespace) => {
        if (namespace !== undefined) void load();
      });
    }, []);

    if (entries.length === 0) {
      return createElement(
        "p",
        { "data-dashboard-empty": "true", className: CSS_CLASS.empty },
        t("dashboard.noData"),
      ) as ReactElement;
    }

    const usageOf = (vendor: string, ref: string): ReactNode => {
      const accounts = usageReport?.accounts;
      if (!Array.isArray(accounts)) return undefined;
      const row = accounts.find((entry) => entry?.vendor === vendor && entry?.account === ref);
      if (row === undefined) return undefined;
      return createElement(
        RenderBoundary,
        { variant: "inline", title: t("usage.title"), retryLabel: t("models.retry") },
        createElement(AccountUsageBlock, { t, entry: row }),
      );
    };

    return Dashboard({
      t,
      status: statuses[entries[0]!.providerId],
      vendors: entries.map((entry) => ({
        label: t(entry.labelKey),
        vendor: entry.providerId,
        status: statuses[entry.providerId],
      })),
      onClose: () => options.onClose(),
      onRefresh: refresh,
      refreshing,
      failure: problem,
      usageOf,
    });
  };
}

/**
 * 把侧边栏卡片与中栏面板常驻注册进各自插槽（各套一层 `RenderBoundary` 隔离渲染异常）。
 */
export function registerSharedSurfaces(options: {
  ctx: ClientSeamContext;
  entries: readonly VendorEntry[];
  t: (key: string) => string;
  localeNs: string;
}): () => void {
  const { ctx, t, localeNs } = options;
  const entries = options.entries.filter((entry) => entry.ns !== FEATURE_TAB_NS);

  const wrap = (component: () => ReactElement, title: string): (() => ReactElement) =>
    function Bounded(): ReactElement {
      return createElement(
        RenderBoundary,
        {
          title,
          variant: "inline",
          note: "这一块渲染失败了。其它界面不受影响。可以点「重试」。",
          retryLabel: "重试",
        },
        createElement(component),
      );
    };

  const disposeSidebar = registerSidebarCard(ctx, {
    id: SIDEBAR_CARD_ID,
    order: 1,
    locale: localeNs,
    component: wrap(
      createSidebarCardView({
        ctx,
        entries,
        t,
        onOpen: () => {
          selectPanel(ctx, DASHBOARD_PANEL_ID);
        },
      }),
      t("sidebar.effective"),
    ),
  });
  const disposePanel = registerPanelCard(ctx, {
    key: DASHBOARD_PANEL_ID,
    locale: localeNs,
    component: wrap(
      createDashboardView({
        ctx,
        entries,
        t,
        onClose: () => {
          selectPanel(ctx, null);
        },
      }),
      t("dashboard.title"),
    ),
  });
  noteSharedSurfacesRegistered();
  return () => {
    disposeSidebar();
    disposePanel();
  };
}
