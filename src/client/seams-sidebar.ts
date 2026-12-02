/**
 * 侧边栏底部额度卡片的插槽注册、轮询生命周期控制器与连接容器组件。
 *
 * 插槽常驻注册一次，开关门控在组件渲染期按已存储配置决策，保证关闭时零后台查询。
 *
 * @module dsh-llm-account/src/client/seams-sidebar
 */
import { useEffect, useRef, useState, type ReactElement } from "react";

import { sidebarCurrentTarget, sidebarTargetsOf } from "./page-state";
import type { VendorEntry } from "./registry";
import {
  callRemote,
  describeVendorSnapshots,
  domDocument,
  readStatusDetail,
  remoteValueDetailed,
  reportOf,
  slotsOf,
  USAGE_REPORT_WINDOW,
  vendorLabelKeyOf,
} from "./seams-remote";
import {
  noteLastUsed,
  noteSidebarSnapshots,
  noteSidebarStatuses,
  noteStatusReading,
  onUsageReady,
  quotaRefreshMs,
  SIDEBAR_POLL_MS,
  sidebarAccountKeys,
  sidebarLastUsed,
  sidebarSelectionConfigured,
  sidebarStatuses,
  sidebarVendorList,
  sidebarVendorSeeded,
  sidebarVendorSettings,
  subscribeSidebarSettings,
  subscribeSidebarVendors,
  usageNamespace,
  usageRemoteProblem,
} from "./seams-state";
import type {
  ClientSeamContext,
  SidebarCardController,
  SidebarCardRegistration,
} from "./seams-types";
import { SidebarCard } from "./sidebar-card";
import type {
  UsageLastUsedView,
  UsageNamespace,
  UsageReportView,
  VendorUsageStatus,
} from "./usage-contract";

/** 侧边栏底部卡片的插槽名。 */
export const SIDEBAR_SLOT = "sidebar.footer.action";

/** 侧边栏卡片在插槽里的注册 id。 */
export const SIDEBAR_CARD_ID = "llm-account-quota";

/** 启动建清单后的短新鲜窗口：控制器重建时复用刚读到的状态。 */
const SIDEBAR_STARTUP_STATUS_TTL_MS = 5_000;

/** 失败退避的上限（毫秒）：连续失败时最多慢到 5 分钟一问。 */
export const SIDEBAR_POLL_MAX_MS = 300_000;

/**
 * 失败退避间隔：按连续失败次数翻倍，封顶 {@link SIDEBAR_POLL_MAX_MS}；成功后归零恢复常速。
 */
export function backoffInterval(base: number, failures: number): number {
  if (failures <= 0) return base;
  const doubled = base * 2 ** Math.min(failures, 10);
  return Math.min(doubled, SIDEBAR_POLL_MAX_MS);
}

/**
 * 把侧边栏卡片注册进 `sidebar.footer.action`（重复槽位声明时先撤销旧条目，保证单份存活）。
 */
export function registerSidebarCard(
  ctx: ClientSeamContext,
  registration: SidebarCardRegistration,
): () => void {
  const inject = ctx.inject;
  if (typeof inject !== "function") return () => undefined;
  let unregister: (() => void) | undefined;
  const disposeAll = (): void => {
    const off = unregister;
    unregister = undefined;
    if (typeof off === "function") off();
  };
  inject(["layout"], (layoutCtx: ClientSeamContext) => {
    try {
      const slots = slotsOf(layoutCtx);
      if (slots === undefined) return;
      slots.inject(SIDEBAR_SLOT, () => {
        try {
          disposeAll();
          const off = slots.register(
            {
              name: SIDEBAR_SLOT,
              id: registration.id,
              order: registration.order,
              locale: registration.locale,
              inject: registration.face ?? (() => ({ hooks: {} })),
            },
            registration.component,
          );
          unregister = typeof off === "function" ? (off as () => void) : undefined;
          return off;
        } catch (error) {
          console.error("[dsh-llm-account] could not re-register the sidebar footer card:", error);
          return () => undefined;
        }
      });
    } catch (error) {
      console.error("[dsh-llm-account] could not register the sidebar footer card:", error);
    }
  });
  return disposeAll;
}

/**
 * 造侧边栏卡片生命周期控制器（`setTimeout` 链支持每拍动态退避与即时响应刷新间隔变更）。
 */
export function createSidebarCardController(deps: {
  register: () => () => void;
  load: () => void;
  intervalMs?: number;
  /** 动态轮询间隔（失败退避用）：每一拍重排时问一次，缺省用固定 `intervalMs`。 */
  pollInterval?: () => number;
}): SidebarCardController {
  const intervalMs = deps.intervalMs ?? SIDEBAR_POLL_MS;
  let unregister: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopPolling = (): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  };

  const schedule = (): void => {
    stopPolling();
    const next = deps.pollInterval === undefined ? intervalMs : deps.pollInterval();
    timer = setTimeout(() => {
      timer = undefined;
      deps.load();
      schedule();
    }, next);
  };

  return {
    sync(enabled: boolean): boolean {
      if (!enabled) {
        stopPolling();
        unregister?.();
        unregister = undefined;
        return false;
      }
      if (unregister === undefined) {
        unregister = deps.register();
        deps.load();
        schedule();
      }
      return true;
    },
    registered: () => unregister !== undefined,
    polling: () => timer !== undefined,
    refreshIfEnabled(): void {
      if (unregister === undefined) return;
      deps.load();
    },
    dispose(): void {
      stopPolling();
      unregister?.();
      unregister = undefined;
    },
  };
}

/**
 * 造侧边栏卡片的容器组件：渲染与轮询均按模块级开关存储门控，关闭状态返回 `null` 且零后台请求。
 */
export function createSidebarCardView(options: {
  ctx: ClientSeamContext;
  entries: readonly VendorEntry[];
  t: (key: string) => string;
  onOpen: () => void;
  intervalMs?: number;
}): () => ReactElement {
  const { ctx, entries, t } = options;
  return function ConnectedSidebarCard(): ReactElement {
    const [vendors, setVendors] = useState<string[]>(() => sidebarVendorList());
    const [, setSettingsRevision] = useState(0);
    const [view, setView] = useState<{ status?: VendorUsageStatus; failure?: string; stale: boolean }>(() => {
      const cachedStatuses = sidebarStatuses();
      const vendors0 = sidebarVendorList();
      const target0 = sidebarCurrentTarget(
        sidebarTargetsOf(vendors0, cachedStatuses, {
          keys: sidebarAccountKeys(),
          configured: sidebarSelectionConfigured(),
        }),
        sidebarLastUsed(),
      );
      if (target0 !== undefined) {
        const cached = cachedStatuses[target0.vendor];
        return cached === undefined ? { stale: false } : { status: cached, stale: true };
      }
      for (const vendor of vendors0) {
        const cached = cachedStatuses[vendor];
        const rows = Array.isArray(cached?.accounts) ? cached.accounts : [];
        const configured = rows.filter(
          (account) => typeof account === "object" && account !== null && account.configured === true,
        );
        if (configured.length > 0 && configured.every((account) => account.invalid === true)) {
          return { status: cached, stale: true };
        }
      }
      return { stale: false };
    });

    const inFlight = useRef(false);
    const statusFlights = useRef(new Map<string, ReturnType<typeof readStatusDetail>>());
    const statusReadAt = useRef(new Map<string, number>());
    const lastUsedFlight = useRef<Promise<void> | undefined>(undefined);
    const failures = useRef(0);
    const aliveRef = useRef(true);

    const readVendorStatus = (usage: UsageNamespace, name: string): ReturnType<typeof readStatusDetail> => {
      const existing = statusFlights.current.get(name);
      if (existing !== undefined) return existing;
      const flight = readStatusDetail(usage, name).finally(() => {
        if (statusFlights.current.get(name) === flight) statusFlights.current.delete(name);
      });
      statusFlights.current.set(name, flight);
      return flight;
    };

    useEffect(
      () => () => {
        aliveRef.current = false;
      },
      [],
    );

    const [statuses, setStatuses] = useState<Record<string, VendorUsageStatus | undefined>>(() =>
      sidebarStatuses(),
    );
    const [lastUsed, setLastUsed] = useState<
      { vendor: string; account: string; model: string; at: number } | undefined
    >(() => sidebarLastUsed());
    const [selection, setSelection] = useState(() => ({
      keys: sidebarAccountKeys(),
      configured: sidebarSelectionConfigured(),
    }));

    const targets = sidebarTargetsOf(vendors, statuses, selection);
    const target = sidebarCurrentTarget(targets, lastUsed);
    const vendor = target?.vendor;

    const refreshLastUsed = (): void => {
      if (lastUsedFlight.current !== undefined) return;
      const usage = usageNamespace(ctx);
      if (usage === undefined) return;
      const lightweight = typeof usage.usageLastUsed === "function";
      const pending = lightweight
        ? callRemote(() => usage.usageLastUsed?.())
        : usage.usageReport === undefined
          ? undefined
          : callRemote(() => usage.usageReport?.(USAGE_REPORT_WINDOW));
      if (pending === undefined) return;
      const flight = remoteValueDetailed<UsageLastUsedView | UsageReportView>(pending)
        .then((detail) => {
          if (!aliveRef.current || !detail.ok || detail.value === undefined) return;
          const nextLastUsed = lightweight
            ? (detail.value as UsageLastUsedView).lastUsed
            : reportOf(detail.value as UsageReportView)?.lastUsed;
          setLastUsed(nextLastUsed);
          noteLastUsed(nextLastUsed);
        })
        .finally(() => {
          if (lastUsedFlight.current === flight) lastUsedFlight.current = undefined;
        });
      lastUsedFlight.current = flight;
    };

    const read = (manual: boolean): void => {
      if (!manual && domDocument()?.visibilityState === "hidden") return;
      refreshLastUsed();
      if (inFlight.current) return;
      const usage = usageNamespace(ctx);
      if (usage === undefined) {
        failures.current += 1;
        setView((current) => ({
          status: current.status,
          failure: usageRemoteProblem(ctx) ?? t("usage.remoteUnavailable"),
          stale: current.status !== undefined,
        }));
        return;
      }
      const readVendor = vendor ?? vendors[0];
      if (readVendor === undefined) return;
      const fresh = statuses[readVendor];
      const readAt = statusReadAt.current.get(readVendor) ?? 0;
      if (!manual && fresh !== undefined && Date.now() - readAt < SIDEBAR_STARTUP_STATUS_TTL_MS) {
        setView({
          status: fresh,
          ...(fresh.failures.length > 0 ? { failure: fresh.failures[0] } : {}),
          stale: false,
        });
        return;
      }
      inFlight.current = true;
      void readVendorStatus(usage, readVendor).then(({ status: next, problem }) => {
        inFlight.current = false;
        if (!aliveRef.current) return;
        if (next === undefined) {
          failures.current += 1;
          setView((current) => ({
            status: current.status,
            failure: problem ?? t("usage.failed"),
            stale: current.status !== undefined,
          }));
          return;
        }
        const reading = noteStatusReading(readVendor, next);
        statusReadAt.current.set(readVendor, Date.now());
        setStatuses((current) => {
          const merged = { ...current, [readVendor]: reading };
          noteSidebarStatuses(merged);
          return merged;
        });
        if (Array.isArray(next.failures) && next.failures.length > 0) {
          failures.current += 1;
          const raw = next.failures[0] ?? "";
          setView({ status: reading, failure: raw, stale: false });
          return;
        }
        failures.current = 0;
        setView({ status: reading, stale: false });
      });
    };

    useEffect(
      () =>
        subscribeSidebarVendors((nextVendors) => {
          setVendors(nextVendors);
          setSelection({ keys: sidebarAccountKeys(), configured: sidebarSelectionConfigured() });
        }),
      [],
    );
    useEffect(
      () =>
        subscribeSidebarSettings(() => {
          setSettingsRevision((current) => current + 1);
        }),
      [],
    );

    const refreshKey = quotaRefreshMs(sidebarVendorSettings()?.["quotaRefreshMinutes"]);

    useEffect(() => {
      if (vendors.length === 0) return;
      const usage = usageNamespace(ctx);
      if (usage === undefined) return;
      let cancelled = false;
      for (const name of vendors) {
        void readVendorStatus(usage, name).then(({ status }) => {
          if (cancelled || status === undefined) return;
          const reading = noteStatusReading(name, status);
          statusReadAt.current.set(name, Date.now());
          setStatuses((current) => {
            const merged = { ...current, [name]: reading };
            noteSidebarStatuses(merged);
            return merged;
          });
        });
      }
      return () => {
        cancelled = true;
      };
    }, [vendors.join(",")]);

    useEffect(() => {
      if (sidebarVendorSeeded()) return;
      let alive = true;
      void describeVendorSnapshots(ctx, entries).then((snapshots) => {
        if (alive) noteSidebarSnapshots(entries, snapshots);
      });
      return () => {
        alive = false;
      };
    }, []);

    useEffect(() => {
      if (vendors.length === 0) {
        setView({ stale: false });
        return;
      }
      const controller = createSidebarCardController({
        register: () => () => undefined,
        load: () => read(false),
        ...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs }),
        pollInterval: () =>
          backoffInterval(quotaRefreshMs(sidebarVendorSettings()?.["quotaRefreshMinutes"]), failures.current),
      });
      controller.sync(true);
      let readBeforeMount = usageNamespace(ctx) === undefined;
      const offReady = onUsageReady(ctx, (namespace) => {
        if (namespace === undefined || !readBeforeMount) return;
        readBeforeMount = false;
        controller.refreshIfEnabled();
      });
      const onVisible = (): void => {
        const dom = domDocument();
        if (dom?.visibilityState === "visible") controller.refreshIfEnabled();
      };
      const dom = domDocument();
      if (typeof dom?.addEventListener === "function") dom.addEventListener("visibilitychange", onVisible);
      return () => {
        offReady();
        const current = domDocument();
        if (typeof current?.removeEventListener === "function") {
          current.removeEventListener("visibilitychange", onVisible);
        }
        controller.dispose();
      };
    }, [vendors.join(","), vendor, refreshKey]);

    if (vendors.length === 0) return null as unknown as ReactElement;
    return SidebarCard({
      t,
      status: view.status,
      ...(vendorLabelKeyOf(entries, target?.vendor ?? view.status?.vendor) === undefined
        ? {}
        : { vendorLabelKey: vendorLabelKeyOf(entries, target?.vendor ?? view.status?.vendor) }),
      ...(target === undefined ? {} : { accountRef: target.ref }),
      ...(target === undefined ? {} : { accountVendor: target.vendor }),
      ...(view.failure === undefined ? {} : { failure: view.failure }),
      ...(view.stale ? { stale: true } : {}),
      onOpen: () => options.onOpen(),
    });
  };
}
