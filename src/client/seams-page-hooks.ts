/**
 * 设置页容器的子 Hook：网页登录轮询、插件更新检测/安装、以及周期性用量报表与导出/清空。
 *
 * 将独立的状态机与副作用按职责拆出，保持 {@link createConnectedPage} 主体简洁可读。
 *
 * @module dsh-llm-account/src/client/seams-page-hooks
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from "react";

import type { LoginView } from "./account-card";
import { RenderBoundary } from "./boundary";
import { CSS_CLASS } from "./css";
import { showDriftNotice } from "./drift-notice";
import {
  closeLoginWindow,
  openLoginWindow,
  pointLoginWindowAt,
  type LoginWindowHandle,
} from "./login-window";
import type { VendorEntry } from "./registry";
import {
  accountLabelOf,
  callRemote,
  domDocument,
  downloadCsv,
  errorMessageOf,
  readInstalledVersion,
  remoteValue,
  remoteValueDetailed,
  reportOf,
  unwrapRemote,
  USAGE_REPORT_WINDOW,
} from "./seams-remote";
import {
  cachedUpdateState,
  noteUpdateState,
  onUsageReady,
  reloadPage,
  usageNamespace,
} from "./seams-state";
import type { ClientSeamContext } from "./seams-types";
import { checkForUpdate, PLUGIN_VERSION, pollUpdate, startUpdate, type UpdateState } from "./update-check";
import { AccountUsageBlock } from "./usage-card";
import type { UsageNamespace, UsageReportView, VendorUsageStatus } from "./usage-contract";

/** 登录轮询间隔（毫秒）。 */
export const LOGIN_POLL_MS = 3_000;

/** 登录轮询连续失败多少次才判成不可达（6 × 3s = 18s，过滤短暂抖动）。 */
export const LOGIN_POLL_MAX_MISSES = 6;

/** 等待授权的默认期限（毫秒），仅在宿主未返回 `expiresAt` 时兜底。 */
export const LOGIN_WAITING_TTL_MS = 120_000;

/** 是否继续轮询登录状态：仅 `waiting` 需要轮询。 */
export function shouldPollLogin(login: LoginView | undefined): boolean {
  return login?.state === "waiting";
}

/** 登录状态读不出来时的安全终态落点。 */
const LOGIN_UNKNOWN: LoginView = { state: "idle" };

/** 网页登录流程 Hook：占位弹窗、启动/取消、超时与页面恢复时补轮询。 */
export function useLoginFlow(params: {
  entries: readonly VendorEntry[];
  usage: UsageNamespace | undefined;
  t: (key: string) => string;
  bumpAccountRevision: (vendor: string) => void;
}): {
  logins: Record<string, LoginView | undefined>;
  loginStarting: Record<string, boolean | undefined>;
  loginErrors: Record<string, string | undefined>;
  loginDismissed: Record<string, boolean | undefined>;
  beginLogin: (vendor: string) => void;
  cancelLogin: (vendor: string) => void;
} {
  const { entries, usage, t, bumpAccountRevision } = params;
  const [logins, setLogins] = useState<Record<string, LoginView | undefined>>({});
  const [loginStarting, setLoginStarting] = useState<Record<string, boolean | undefined>>({});
  const [loginErrors, setLoginErrors] = useState<Record<string, string | undefined>>({});
  const [loginDismissed, setLoginDismissed] = useState<Record<string, boolean | undefined>>({});

  const loginPopup = useRef<LoginWindowHandle | undefined>(undefined);
  const loginPollMisses = useRef<Record<string, number>>({});
  const loginDeadlines = useRef<Record<string, number | undefined>>({});
  const loginClosed = useRef<Record<string, boolean | undefined>>({});
  const loginAttemptSeq = useRef<Record<string, number>>({});

  useEffect(
    () => () => {
      closeLoginWindow(loginPopup.current);
      loginPopup.current = undefined;
    },
    [],
  );

  const waitingVendors = entries
    .map((entry) => entry.providerId)
    .filter((vendor) => shouldPollLogin(logins[vendor]));

  useEffect(() => {
    if (usage === undefined || waitingVendors.length === 0) return;
    let active = true;
    let lastPollAt = 0;
    const inFlight = new Set<string>();
    const sameLogin = (left: LoginView | undefined, right: LoginView): boolean =>
      left !== undefined &&
      left.state === right.state &&
      left.authUrl === right.authUrl &&
      left.userCode === right.userCode &&
      left.expiresAt === right.expiresAt &&
      left.reason === right.reason &&
      left.detail === right.detail;

    const pollOnce = (fromResume = false): void => {
      if (!active) return;
      const now = Date.now();
      if (fromResume && now - lastPollAt < 1_000) return;
      let dispatched = false;
      for (const vendor of waitingVendors) {
        if (inFlight.has(vendor) || loginClosed.current[vendor] === true) continue;
        const seq = loginAttemptSeq.current[vendor] ?? 0;
        dispatched = true;
        inFlight.add(vendor);
        void remoteValueDetailed<LoginView>(callRemote(() => usage.loginStatus(vendor)))
          .then((detail) => {
            if (
              !active ||
              loginClosed.current[vendor] === true ||
              (loginAttemptSeq.current[vendor] ?? 0) !== seq
            ) {
              return;
            }
            if (!detail.ok || detail.value === undefined) {
              const misses = (loginPollMisses.current[vendor] ?? 0) + 1;
              loginPollMisses.current[vendor] = misses;
              if (misses >= LOGIN_POLL_MAX_MISSES) {
                setLogins((current) => ({ ...current, [vendor]: { state: "failed", reason: "network" } }));
                setLoginErrors((current) => ({
                  ...current,
                  [vendor]: detail.ok ? t("account.loginFailed") : detail.problem,
                }));
              }
              return;
            }
            loginPollMisses.current[vendor] = 0;
            const status = detail.value;
            if (status.state === "waiting") {
              const deadline =
                status.expiresAt ?? loginDeadlines.current[vendor] ?? Date.now() + LOGIN_WAITING_TTL_MS;
              loginDeadlines.current[vendor] = deadline;
              if (Date.now() >= deadline) {
                loginClosed.current[vendor] = true;
                setLogins((current) => ({ ...current, [vendor]: { state: "failed", reason: "timeout" } }));
                setLoginErrors((current) => ({ ...current, [vendor]: undefined }));
                setLoginDismissed((current) =>
                  current[vendor] === undefined ? current : { ...current, [vendor]: false },
                );
                loginDeadlines.current[vendor] = undefined;
                return;
              }
              if (loginPopup.current?.closed === true) {
                setLoginDismissed((current) =>
                  current[vendor] === true ? current : { ...current, [vendor]: true },
                );
              }
              setLogins((current) =>
                sameLogin(current[vendor], status) ? current : { ...current, [vendor]: status },
              );
              return;
            }
            loginClosed.current[vendor] = true;
            loginDeadlines.current[vendor] = undefined;
            setLoginDismissed((current) =>
              current[vendor] === undefined ? current : { ...current, [vendor]: false },
            );
            setLogins((current) => ({ ...current, [vendor]: status }));
            if (status.state === "success") bumpAccountRevision(vendor);
          })
          .finally(() => {
            inFlight.delete(vendor);
          });
      }
      if (dispatched) lastPollAt = now;
    };

    const timer = setInterval(() => pollOnce(false), LOGIN_POLL_MS);
    const dom = domDocument();
    const win = (
      globalThis as {
        window?: {
          addEventListener?: (t: string, f: () => void) => void;
          removeEventListener?: (t: string, f: () => void) => void;
        };
      }
    ).window;
    const onResume = (): void => {
      if (dom?.visibilityState === "hidden") return;
      pollOnce(true);
    };
    if (typeof dom?.addEventListener === "function") dom.addEventListener("visibilitychange", onResume);
    if (typeof win?.addEventListener === "function") win.addEventListener("focus", onResume);
    return () => {
      active = false;
      clearInterval(timer);
      if (typeof dom?.removeEventListener === "function") dom.removeEventListener("visibilitychange", onResume);
      if (typeof win?.removeEventListener === "function") win.removeEventListener("focus", onResume);
    };
  }, [usage, waitingVendors.join(",")]);

  const beginLogin = (vendor: string): void => {
    closeLoginWindow(loginPopup.current);
    const seq = (loginAttemptSeq.current[vendor] ?? 0) + 1;
    loginAttemptSeq.current[vendor] = seq;
    loginPollMisses.current[vendor] = 0;
    loginClosed.current[vendor] = false;
    const popup = openLoginWindow();
    loginPopup.current = popup;
    setLoginErrors((current) => ({ ...current, [vendor]: undefined }));
    setLoginStarting((current) => ({ ...current, [vendor]: true }));
    const remote = callRemote(() => usage?.loginBegin(vendor));
    if (remote === undefined) {
      closeLoginWindow(popup);
      loginPopup.current = undefined;
      setLoginStarting((current) => ({ ...current, [vendor]: false }));
      setLoginErrors((current) => ({ ...current, [vendor]: t("account.serviceNotReady") }));
      return;
    }
    void remoteValueDetailed<LoginView>(remote).then((detail) => {
      if ((loginAttemptSeq.current[vendor] ?? 0) !== seq) {
        closeLoginWindow(popup);
        return;
      }
      setLoginStarting((current) => ({ ...current, [vendor]: false }));
      if (!detail.ok || detail.value === undefined) {
        loginClosed.current[vendor] = true;
        closeLoginWindow(loginPopup.current);
        loginPopup.current = undefined;
        setLoginErrors((current) => ({
          ...current,
          [vendor]: detail.ok ? t("account.loginFailed") : detail.problem,
        }));
        return;
      }
      const status = detail.value;
      const opened =
        status.state === "waiting" && status.authUrl !== undefined
          ? pointLoginWindowAt(popup, status.authUrl)
          : false;
      if (!opened) {
        closeLoginWindow(popup);
        loginPopup.current = undefined;
      }
      if (status.state === "waiting") {
        loginDeadlines.current[vendor] = status.expiresAt ?? Date.now() + LOGIN_WAITING_TTL_MS;
        setLoginDismissed((current) =>
          current[vendor] === undefined ? current : { ...current, [vendor]: false },
        );
      }
      setLogins((current) => ({ ...current, [vendor]: status }));
      if (status.state === "success") bumpAccountRevision(vendor);
    });
  };

  const cancelLogin = (vendor: string): void => {
    closeLoginWindow(loginPopup.current);
    loginPopup.current = undefined;
    loginAttemptSeq.current[vendor] = (loginAttemptSeq.current[vendor] ?? 0) + 1;
    loginClosed.current[vendor] = true;
    loginPollMisses.current[vendor] = 0;
    loginDeadlines.current[vendor] = undefined;
    setLogins((current) => ({ ...current, [vendor]: LOGIN_UNKNOWN }));
    setLoginErrors((current) => ({ ...current, [vendor]: undefined }));
    setLoginDismissed((current) =>
      current[vendor] === undefined ? current : { ...current, [vendor]: false },
    );
    void remoteValue(callRemote(() => usage?.loginCancel(vendor)));
  };

  return { logins, loginStarting, loginErrors, loginDismissed, beginLogin, cancelLogin };
}

/**
 * 插件更新状态 Hook：首次挂载自动检查一次（带会话级缓存）、手动复查、一键更新与版本漂移提示。
 */
export function usePluginUpdate(params: {
  usage: UsageNamespace | undefined;
  t: (key: string) => string;
}): {
  updateState: UpdateState | undefined;
  updateBusy: boolean;
  reloadHint: boolean;
  runUpdateCheck: () => Promise<void>;
  runUpdate: () => Promise<void>;
} {
  const { usage, t } = params;
  const [updateState, setUpdateState] = useState<UpdateState | undefined>(() => cachedUpdateState());
  const [updateBusy, setUpdateBusy] = useState(false);
  const [reloadHint, setReloadHint] = useState(false);

  const runUpdateCheck = async (): Promise<void> => {
    setUpdateBusy(true);
    try {
      const next = await checkForUpdate();
      setUpdateState(next);
      noteUpdateState(next);
    } finally {
      setUpdateBusy(false);
    }
  };

  useEffect(() => {
    if (cachedUpdateState() !== undefined) return;
    let alive = true;
    setUpdateBusy(true);
    void checkForUpdate()
      .then((next) => {
        noteUpdateState(next);
        if (alive) setUpdateState(next);
      })
      .catch(() => {
        const fallback: UpdateState = { kind: "unknown", reason: "更新检查没有完成" };
        noteUpdateState(fallback);
        if (alive) setUpdateState(fallback);
      })
      .finally(() => {
        if (alive) setUpdateBusy(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const runUpdate = async (): Promise<void> => {
    setUpdateBusy(true);
    try {
      const started = await startUpdate();
      if (!started.ok) {
        setUpdateState({ kind: "unknown", reason: started.reason });
        return;
      }
      for (let tick = 0; tick < 60; tick += 1) {
        const progress = await pollUpdate(started.operationId);
        if (progress.state === "succeeded") {
          setUpdateState({ kind: "unknown", reason: t("update.done") });
          setReloadHint(true);
          const diskVersionAfterUpdate = await readInstalledVersion(usage);
          showDriftNotice(
            {
              title: t("drift.title"),
              body: t("drift.body")
                .replace("{page}", PLUGIN_VERSION)
                .replace("{disk}", diskVersionAfterUpdate ?? "?"),
              reload: t("drift.reload"),
              later: t("drift.later"),
            },
            () => {
              reloadPage();
            },
          );
          return;
        }
        if (
          progress.state === "failed" ||
          progress.state === "cancelled" ||
          progress.state === "rolled-back"
        ) {
          setUpdateState({
            kind: "unknown",
            reason:
              [progress.code, progress.message]
                .filter((part) => typeof part === "string" && part !== "")
                .join("：") || "更新没有完成",
          });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      setUpdateState({ kind: "unknown", reason: "更新还在进行中，请稍后刷新页面确认" });
    } finally {
      setUpdateBusy(false);
    }
  };

  return { updateState, updateBusy, reloadHint, runUpdateCheck, runUpdate };
}

/**
 * 设置页用量报表 Hook：页面可见时 30 秒定时刷新、单账号用量块渲染、CSV 导出与清空台账二次确认。
 */
export function useUsageReport(params: {
  ctx: ClientSeamContext;
  usage: UsageNamespace | undefined;
  statuses: Record<string, VendorUsageStatus | undefined>;
  t: (key: string) => string;
}): {
  accountUsageOf: (vendor: string, ref: string) => ReactNode;
  onExportUsage: (() => Promise<void>) | undefined;
  exportBusy: boolean;
  exportError: string | undefined;
  onClearUsage: (() => void) | undefined;
  clearBusy: boolean;
  clearConfirming: boolean;
  clearError: string | undefined;
  onRequestClearConfirm: () => void;
  onCancelClear: () => void;
} {
  const { ctx, usage, statuses, t } = params;
  const [usageReport, setUsageReport] = useState<UsageReportView | undefined>(undefined);
  const [usageStatsProblem, setUsageStatsProblem] = useState<string | undefined>(undefined);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | undefined>(undefined);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearConfirming, setClearConfirming] = useState(false);
  const [clearError, setClearError] = useState<string | undefined>(undefined);
  const [usageTick, setUsageTick] = useState(0);

  useEffect(() => {
    const dom = domDocument();
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = (): void => setUsageTick((current) => current + 1);
    const start = (): void => {
      if (timer !== undefined) return;
      timer = setInterval(tick, 30_000);
    };
    const stop = (): void => {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = (): void => {
      if (dom?.visibilityState === "hidden") {
        stop();
        return;
      }
      if (timer === undefined) tick();
      start();
    };
    if (dom?.visibilityState !== "hidden") start();
    if (typeof dom?.addEventListener === "function") dom.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      const current = domDocument();
      if (typeof current?.removeEventListener === "function") {
        current.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = (): void => {
      if (!alive) return;
      try {
        const api = usageNamespace(ctx);
        if (api === undefined) return;
        if (api.usageReport === undefined) {
          setUsageReport(undefined);
          return;
        }
        void remoteValueDetailed<UsageReportView>(callRemote(() => api.usageReport?.(USAGE_REPORT_WINDOW))).then(
          (detail) => {
            if (!alive) return;
            if (!detail.ok) {
              setUsageStatsProblem(detail.problem);
              return;
            }
            setUsageReport(reportOf(detail.value));
            setUsageStatsProblem(undefined);
          },
        );
      } catch (error) {
        if (!alive) return;
        setUsageStatsProblem(errorMessageOf(error));
      }
    };
    try {
      load();
      const offReady = onUsageReady(ctx, (namespace) => {
        if (namespace !== undefined) load();
      });
      return () => {
        alive = false;
        offReady();
      };
    } catch (error) {
      alive = false;
      setUsageStatsProblem(errorMessageOf(error));
      return () => {
        alive = false;
      };
    }
  }, [usageTick]);

  const usageProblemShown = new Set<string>();

  const failuresOf = (
    vendor: string,
    ref: string,
  ): readonly { kind: string; count: number; lastAt: number; lastAccount: string }[] | undefined => {
    const entries = usageReport?.failuresByAccount;
    if (!Array.isArray(entries)) return undefined;
    const entry = entries.find((item) => item?.vendor === vendor && item?.account === ref);
    const rows = entry?.rows;
    return Array.isArray(rows) && rows.length > 0 ? rows : undefined;
  };

  const accountUsageOf = (vendor: string, ref: string): ReactNode => {
    if (usageStatsProblem !== undefined) {
      if (usageProblemShown.has(vendor)) return undefined;
      usageProblemShown.add(vendor);
      return createElement(
        "small",
        { "data-usage-failure": "true", className: CSS_CLASS.failure },
        `${t("usage.readFailed")}：${usageStatsProblem}`,
      );
    }
    const accounts = usageReport?.accounts;
    if (!Array.isArray(accounts)) return undefined;
    const row = accounts.find((entry) => entry?.vendor === vendor && entry?.account === ref);
    if (row === undefined) {
      if (usageReport === undefined) return undefined;
      return createElement(
        "small",
        { "data-usage-empty": ref, className: CSS_CLASS.note },
        t("usage.emptyAccount"),
      );
    }
    const failures = failuresOf(vendor, ref);
    return createElement(
      RenderBoundary,
      { variant: "inline", title: t("usage.title"), retryLabel: t("models.retry") },
      createElement(AccountUsageBlock, {
        t,
        entry: row,
        label: accountLabelOf(statuses[vendor]?.accounts ?? [], ref),
        ...(failures === undefined ? {} : { failures }),
      }),
    );
  };

  const onExportUsage =
    usage?.usageExportCsv === undefined
      ? undefined
      : async (): Promise<void> => {
          setExportBusy(true);
          setExportError(undefined);
          try {
            const result = await usage.usageExportCsv!();
            const unwrapped = unwrapRemote(result);
            if (!unwrapped.ok) {
              setExportError(unwrapped.error);
              return;
            }
            if (typeof unwrapped.value !== "string") {
              setExportError(t("usage.exportFailed"));
              return;
            }
            downloadCsv(unwrapped.value);
          } catch (error) {
            setExportError(errorMessageOf(error));
          } finally {
            setExportBusy(false);
          }
        };

  const onClearUsage =
    usage?.usageClear === undefined
      ? undefined
      : (): void => {
          setClearBusy(true);
          setClearError(undefined);
          void usage
            .usageClear!()
            .then((result) => {
              const unwrapped = unwrapRemote(result);
              if (!unwrapped.ok) {
                setClearError(unwrapped.error);
                return;
              }
              setClearConfirming(false);
              setUsageTick((current) => current + 1);
            })
            .catch((error: unknown) => {
              setClearError(errorMessageOf(error));
            })
            .finally(() => setClearBusy(false));
        };

  return {
    accountUsageOf,
    onExportUsage,
    exportBusy,
    exportError,
    onClearUsage,
    clearBusy,
    clearConfirming,
    clearError,
    onRequestClearConfirm: () => setClearConfirming(true),
    onCancelClear: () => setClearConfirming(false),
  };
}
