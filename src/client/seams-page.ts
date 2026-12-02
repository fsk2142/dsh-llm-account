/**
 * 设置页连接容器组件：串联设置快照、串行保存队列、按厂商状态与模型目录读取、账户操作与错误边界。
 *
 * 网页登录、更新检测与用量报表分别由 `seams-page-hooks.ts` 承担，本模块聚焦页面总装配。
 *
 * @module dsh-llm-account/src/client/seams-page
 */
import { createElement, useEffect, useRef, useState, type ReactElement } from "react";

import { redactDiagnostic } from "../core/diagnostic-text";
import {
  modelAvailableIn,
  modelQuotaOf as modelQuotaOf_,
  planModelsOf,
  quotaTableOf,
} from "../core/model-quota-table";
import { AccountsPanel } from "./accounts-panel";
import { RenderBoundary } from "./boundary";
import { dictionaryOf } from "./copy";
import { CSS_CLASS } from "./css";
import { PageShell } from "./page";
import {
  closeAction,
  createPageState,
  draftsAfterChange,
  FEATURE_TAB_NS,
  noteCredentialChange,
  noteSaveResult,
  openAction,
  selectTab,
  setActionField,
  setField,
  setPendingSave,
  specOf,
  toggleExpanded,
  type AccountAction,
  type PageState,
  type VendorSnapshot,
} from "./page-state";
import { savesImmediately, type VendorEntry } from "./registry";
import { useLoginFlow, usePluginUpdate, useUsageReport } from "./seams-page-hooks";
import {
  accountMutationResult,
  callRemote,
  discoverVendors,
  dispatchAccountAction,
  errorMessageOf,
  readModels,
  readStatusDetail,
  saveSettings,
  subscribeCredentials,
} from "./seams-remote";
import {
  deleteCachedCatalogReading,
  getCachedCatalogReading,
  getCachedStatusReading,
  noteSidebarSnapshots,
  noteStatusReading,
  onUsageReady,
  putCachedCatalogReading,
  reloadPage,
  sharedSurfacesReady,
  usageNamespace,
} from "./seams-state";
import type { ConnectedPageOptions, VendorDiscovery } from "./seams-types";
import type {
  AccountUsageStatus,
  CatalogModelsResult,
  UsageNamespace,
  VendorUsageStatus,
} from "./usage-contract";

/**
 * 造设置页容器组件：持有页面状态、订阅宿主推送与共享远程面，并包入双层错误边界防止整页白屏。
 */
export function createConnectedPage(options: ConnectedPageOptions): () => ReactElement {
  const component = createConnectedPageBody(options);
  return () =>
    createElement(
      RenderBoundary,
      {
        title: "LLM 账号",
        note: "这一块渲染失败了，其它设置不受影响。可以点「重试」，或把下面的信息反馈给插件作者。",
        retryLabel: "重试",
      },
      renderWithBoundary(component),
    );
}

/** 同步渲染兜底：容器自身求值抛错时返回可读面板，不让异常穿透到宿主。 */
function renderWithBoundary(component: () => ReactElement): ReactElement {
  try {
    return component();
  } catch (error) {
    console.error("[dsh-llm-account] the settings page crashed while rendering:", error);
    return renderBoundaryPanel(error);
  }
}

/** 渲染失败时的可读诊断面板。 */
function renderBoundaryPanel(error: unknown): ReactElement {
  const detail = redactDiagnostic(error instanceof Error ? (error.stack ?? error.message) : String(error));
  return createElement(
    "div",
    { "data-page": "llm-account", "data-render-error": "true", className: CSS_CLASS.root },
    createElement("h1", null, "LLM 账号"),
    createElement("p", { className: CSS_CLASS.intro }, "页面渲染失败，请把下面这段信息反馈给插件作者。"),
    createElement("pre", { className: CSS_CLASS.diagnostic }, `render failed: ${detail}`),
  );
}

/** 容器本体（Hook + 装配）；由 {@link createConnectedPage} 包进错误边界。 */
function createConnectedPageBody(options: ConnectedPageOptions): () => ReactElement {
  const { ctx } = options;
  // 按厂商的读取与账户操作排除功能页虚拟条目；页面状态保留完整列表用于渲染功能页选项卡。
  const entries = options.entries.filter((entry) => entry.ns !== FEATURE_TAB_NS);
  const allEntries = options.entries;
  const t = options.t ?? dictionaryOf("zh");

  return function ConnectedPage(): ReactElement {
    const [state, setState] = useState<PageState>(() => createPageState(allEntries, []));
    const [usage, setUsage] = useState<UsageNamespace | undefined>(undefined);
    const [usageProblem, setUsageProblem] = useState<string | undefined>(undefined);
    const [statusProblems, setStatusProblems] = useState<Record<string, string | undefined>>({});
    const [statuses, setStatuses] = useState<Record<string, VendorUsageStatus | undefined>>({});
    const [statusLoading, setStatusLoading] = useState<Record<string, boolean>>(() =>
      Object.fromEntries(entries.map((entry) => [entry.providerId, true])),
    );
    const [modelCatalogs, setModelCatalogs] = useState<Record<string, CatalogModelsResult | undefined>>({});
    const [modelCatalogLoading, setModelCatalogLoading] = useState<Record<string, boolean | undefined>>({});
    const [savingNs, setSavingNs] = useState<string | undefined>(undefined);
    const [accountRevisions, setAccountRevisions] = useState<Record<string, number>>({});
    const [actionError, setActionError] = useState<string | undefined>(undefined);
    const [mutationErrors, setMutationErrors] = useState<Record<string, string | undefined>>({});

    const bumpAccountRevision = (vendor: string): void => {
      setAccountRevisions((current) => ({ ...current, [vendor]: (current[vendor] ?? 0) + 1 }));
    };

    const clearMutationError = (vendor: string): void => {
      setMutationErrors((current) =>
        current[vendor] === undefined ? current : { ...current, [vendor]: undefined },
      );
    };

    const noteMutationError = (vendor: string, problem: string): void => {
      const error = redactDiagnostic(problem);
      setMutationErrors((current) => ({ ...current, [vendor]: error }));
    };

    const runAccountMutation = (vendor: string, pending: Promise<unknown> | undefined): void => {
      clearMutationError(vendor);
      if (pending === undefined) {
        noteMutationError(vendor, t("account.serviceNotReady"));
        return;
      }
      void accountMutationResult(pending).then((result) => {
        if (!result.ok) {
          noteMutationError(vendor, result.problem);
          return;
        }
        bumpAccountRevision(vendor);
      });
    };

    const initialStatusRead = useRef(false);
    const statusRefreshScope = useRef<
      | {
          usage: unknown;
          credentialRevision: number;
          accountRevisions: Readonly<Record<string, number>>;
        }
      | undefined
    >(undefined);

    const writeQueue = useRef<Promise<void>>(Promise.resolve());
    const latestSnapshots = useRef<Record<string, VendorSnapshot>>({});
    const savingRowInFlight = useRef<Set<string>>(new Set());
    const saveRowPending = useRef<Set<string>>(new Set());
    const latestDrafts = useRef<Record<string, Record<string, unknown>>>({});
    const latestAccountModels = useRef(new Map<string, readonly string[]>());
    const confirmedAccountModels = useRef(new Map<string, readonly string[]>());
    const modelIntentVersions = useRef(new Map<string, number>());
    const modelWriteQueues = useRef(new Map<string, Promise<void>>());

    const rememberConfirmedAccountModels = (reading: VendorUsageStatus): void => {
      for (const account of reading.accounts) {
        if (typeof account !== "object" || account === null) continue;
        const models = reading.modelRules?.find((rule) => rule.account === account.ref)?.models ?? [];
        confirmedAccountModels.current.set(account.ref, [...models]);
      }
    };

    const adopt = (discovery: VendorDiscovery): void => {
      const { snapshots, problem } = discovery;
      if (snapshots.length === 0) {
        if (problem !== undefined) {
          setState((current) => createPageState(allEntries, snapshots, current, problem));
        }
        return;
      }
      latestSnapshots.current = Object.fromEntries(snapshots.map((snapshot) => [snapshot.ns, snapshot]));
      const carrier = allEntries.find((entry) => entry.ns === FEATURE_TAB_NS)?.rowIds[0];
      const carrierRow = carrier === undefined ? undefined : latestSnapshots.current[carrier];
      if (carrierRow !== undefined) {
        latestSnapshots.current[FEATURE_TAB_NS] = {
          ns: FEATURE_TAB_NS,
          row: carrierRow.row,
          value: { ...carrierRow.value },
          revision: carrierRow.revision,
        };
      }
      noteSidebarSnapshots(entries, snapshots);
      setState((current) => createPageState(allEntries, snapshots, current, problem));
    };

    const draftFieldsOf = (ns: string): { key: string; value: unknown }[] =>
      Object.entries(latestDrafts.current[ns] ?? {}).map(([key, value]) => ({ key, value }));

    const saveRow = (ns: string): Promise<void> => {
      if (savingRowInFlight.current.has(ns)) {
        saveRowPending.current.add(ns);
        return writeQueue.current;
      }
      const snapshot = latestSnapshots.current[ns];
      if (snapshot === undefined) {
        setState((current) => noteSaveResult(current, ns, "this namespace has not been read yet"));
        return Promise.resolve();
      }
      savingRowInFlight.current.add(ns);
      setSavingNs(ns);
      setState((current) => setPendingSave(current, ns, true));
      writeQueue.current = writeQueue.current
        .then(async () => {
          const fields = draftFieldsOf(ns);
          if (fields.length === 0) return;
          const latest = latestSnapshots.current[ns] ?? snapshot;
          const error = await saveSettings(ctx, latest.row ?? ns, fields, latest.revision);
          setState((current) =>
            noteSaveResult(
              current,
              ns,
              error,
              fields.map((field) => field.key),
            ),
          );
          setState((current) => setPendingSave(current, ns, false));
          adopt(await discoverVendors(ctx, entries));
        })
        .catch((error: unknown) => {
          setState((current) => noteSaveResult(current, ns, errorMessageOf(error)));
        })
        .then(() => {
          savingRowInFlight.current.delete(ns);
          if (savingRowInFlight.current.size === 0) setSavingNs(undefined);
          if (saveRowPending.current.delete(ns)) void saveRow(ns);
        });
      return writeQueue.current;
    };

    latestDrafts.current = state.drafts as Record<string, Record<string, unknown>>;

    useEffect(() => {
      let alive = true;
      const guarded = (discovery: VendorDiscovery): void => {
        if (alive) adopt(discovery);
      };
      void discoverVendors(ctx, entries)
        .then(guarded)
        .catch((error: unknown) => {
          console.warn("[dsh-llm-account] could not read the vendor snapshots:", error);
        });
      let off: () => void = () => undefined;
      try {
        off = subscribeCredentials(ctx, () => setState((current) => noteCredentialChange(current)));
      } catch (error) {
        console.warn("[dsh-llm-account] could not subscribe to credential updates:", error);
      }
      let offUsage: () => void = () => undefined;
      try {
        offUsage = onUsageReady(ctx, (namespace, problem) => {
          if (!alive) return;
          setUsage(namespace);
          setUsageProblem(problem);
        });
      } catch (error) {
        console.warn("[dsh-llm-account] could not watch the usage remote:", error);
      }
      return () => {
        alive = false;
        off();
        offUsage();
      };
    }, []);

    useEffect(() => {
      let alive = true;
      const previous = statusRefreshScope.current;
      const globalChanged =
        previous === undefined ||
        previous.usage !== usage ||
        previous.credentialRevision !== state.credentialRevision;
      const targets = globalChanged
        ? entries
        : entries.filter(
            (entry) =>
              (previous?.accountRevisions[entry.providerId] ?? 0) !==
              (accountRevisions[entry.providerId] ?? 0),
          );
      statusRefreshScope.current = {
        usage,
        credentialRevision: state.credentialRevision,
        accountRevisions,
      };
      if (targets.length === 0) return;
      void discoverVendors(ctx, entries)
        .then((discovery) => {
          if (alive) adopt(discovery);
        })
        .catch((error: unknown) => {
          console.warn("[dsh-llm-account] could not read the vendor snapshots:", errorMessageOf(error));
        });
      if (usage !== undefined) {
        const useCache = !initialStatusRead.current;
        initialStatusRead.current = true;
        for (const entry of targets) {
          const cached = useCache ? getCachedStatusReading(entry.providerId) : undefined;
          if (cached !== undefined) {
            rememberConfirmedAccountModels(cached);
            setStatuses((current) => ({ ...current, [entry.providerId]: cached }));
            setStatusProblems((current) => ({ ...current, [entry.providerId]: undefined }));
            setStatusLoading((current) => ({ ...current, [entry.providerId]: false }));
            continue;
          }
          void readStatusDetail(usage, entry.providerId).then(({ status, problem }) => {
            if (!alive) return;
            if (status !== undefined) {
              const reading = noteStatusReading(entry.providerId, status);
              rememberConfirmedAccountModels(reading);
              setStatuses((current) => ({ ...current, [entry.providerId]: reading }));
            }
            setStatusProblems((current) => ({ ...current, [entry.providerId]: problem }));
            setStatusLoading((current) => ({ ...current, [entry.providerId]: false }));
          });
        }
      }
      return () => {
        alive = false;
      };
    }, [usage, state.credentialRevision, accountRevisions]);

    useEffect(() => {
      if (usageProblem === undefined) return;
      setStatusLoading(Object.fromEntries(entries.map((entry) => [entry.providerId, false])));
    }, [usageProblem]);

    const { logins, loginStarting, loginErrors, loginDismissed, beginLogin, cancelLogin } = useLoginFlow({
      entries,
      usage,
      t,
      bumpAccountRevision,
    });

    const availableEntries = entries.filter(
      (entry) => entry.ns !== FEATURE_TAB_NS && state.tabs.some((tab) => tab.ns === entry.ns),
    );
    const modelVendorKey = availableEntries.map((entry) => entry.providerId).join(",");
    const catalogRefreshScope = useRef<
      | {
          usage: unknown;
          credentialRevision: number;
          vendorKey: string;
          accountRevisions: Readonly<Record<string, number>>;
        }
      | undefined
    >(undefined);

    useEffect(() => {
      if (usage === undefined) return;
      const available = entries.filter((entry) => state.tabs.some((tab) => tab.ns === entry.ns));
      if (available.length === 0) return;
      const previous = catalogRefreshScope.current;
      const globalChanged =
        previous === undefined ||
        previous.usage !== usage ||
        previous.credentialRevision !== state.credentialRevision ||
        previous.vendorKey !== modelVendorKey;
      const targets = globalChanged
        ? available
        : available.filter(
            (entry) =>
              (previous?.accountRevisions[entry.providerId] ?? 0) !==
              (accountRevisions[entry.providerId] ?? 0),
          );
      catalogRefreshScope.current = {
        usage,
        credentialRevision: state.credentialRevision,
        vendorKey: modelVendorKey,
        accountRevisions,
      };
      if (targets.length === 0) return;
      if (previous !== undefined) {
        for (const entry of targets) deleteCachedCatalogReading(entry.providerId);
      }
      let alive = true;
      const toRead: VendorEntry[] = [];
      for (const entry of targets) {
        const cached = getCachedCatalogReading(entry.providerId);
        if (cached === undefined) {
          toRead.push(entry);
          continue;
        }
        setModelCatalogs((current) => ({ ...current, [entry.providerId]: cached }));
        setModelCatalogLoading((current) => ({ ...current, [entry.providerId]: false }));
      }
      if (toRead.length > 0) {
        setModelCatalogLoading((current) => {
          const next = { ...current };
          for (const entry of toRead) next[entry.providerId] = true;
          return next;
        });
        for (const entry of toRead) {
          void readModels(usage, entry.providerId).then((result) => {
            if (!alive) return;
            if (result.failures.length === 0) putCachedCatalogReading(entry.providerId, result);
            setModelCatalogs((current) => ({ ...current, [entry.providerId]: result }));
            setModelCatalogLoading((current) => ({ ...current, [entry.providerId]: false }));
          });
        }
      }
      return () => {
        alive = false;
      };
    }, [usage, modelVendorKey, state.credentialRevision, accountRevisions]);

    const refreshVendorCatalog = (vendor: string): void => {
      const current = usageNamespace(ctx);
      if (current === undefined) return;
      setModelCatalogLoading((loading) => ({ ...loading, [vendor]: true }));
      void readModels(current, vendor).then((result) => {
        if (result.failures.length === 0) putCachedCatalogReading(vendor, result);
        setModelCatalogs((catalogs) => ({ ...catalogs, [vendor]: result }));
        setModelCatalogLoading((loading) => ({ ...loading, [vendor]: false }));
      });
    };

    const catalogFailureOf = (vendor: string): string | undefined => {
      const catalog = modelCatalogs[vendor];
      if (catalog === undefined || catalog.failures.length === 0) return undefined;
      return catalog.failures.join("；");
    };

    const usageReportFlow = useUsageReport({ ctx, usage, statuses, t });
    const updateFlow = usePluginUpdate({ usage, t });

    const modelQuotaOf = (vendor: string, account: AccountUsageStatus, modelId: string): string | undefined => {
      const table = quotaTableOf(vendor);
      if (table === undefined) return undefined;
      const plan = account.quota?.plan;
      const planName = plan?.name ?? plan?.id;
      const isOpencode =
        vendor.trim().toLowerCase() === "dsh-opencode-go" || vendor.trim().toLowerCase() === "opencode";
      const effectivePlan = planName ?? (isOpencode ? "Go" : undefined);
      const amount = modelQuotaOf_(table, effectivePlan, modelId);
      if (amount === undefined) return undefined;
      if (amount.kind === "free") return t("models.quotaFree");
      const usd = `$${amount.amount.toFixed(amount.amount % 1 === 0 ? 0 : 2)}`;
      return amount.kind === "approx" ? t("models.quotaApprox").replace("{amount}", usd) : usd;
    };

    const modelAvailable = (
      vendor: string,
      account: AccountUsageStatus,
      modelId: string,
    ): boolean | undefined => {
      const planModels = planModelsOf(vendor);
      if (planModels === undefined) return undefined;
      const plan = account.quota?.plan;
      return modelAvailableIn(planModels, plan?.name ?? plan?.id, modelId);
    };

    const accountsPanel = createElement(AccountsPanel, {
      usageOf: usageReportFlow.accountUsageOf,
      modelQuotaOf,
      modelAvailable,
      t,
      vendors: availableEntries.map((entry) => ({
        entry,
        status: statuses[entry.providerId],
        problem: usageProblem ?? statusProblems[entry.providerId],
        ...(state.actionVendor === entry.providerId && state.action !== undefined
          ? { action: state.action }
          : {}),
        ...(state.expandedVendor === entry.providerId && state.expandedRef !== undefined
          ? { expandedRef: state.expandedRef }
          : {}),
        ...(logins[entry.providerId] === undefined || loginDismissed[entry.providerId] === true
          ? {}
          : { login: logins[entry.providerId] }),
        ...(modelCatalogs[entry.providerId] === undefined
          ? {}
          : { catalog: modelCatalogs[entry.providerId]!.models }),
        ...(catalogFailureOf(entry.providerId) === undefined
          ? {}
          : { catalogFailure: catalogFailureOf(entry.providerId) }),
        ...(modelCatalogLoading[entry.providerId] === true ? { catalogLoading: true } : {}),
        ...(statuses[entry.providerId]?.modelRules === undefined
          ? {}
          : { modelRules: statuses[entry.providerId]!.modelRules! }),
        ...(statusLoading[entry.providerId] === true ? { loading: true } : {}),
      })),
      ...(actionError === undefined ? {} : { actionError }),
      mutationErrors,
      onRefreshModels: (vendor: string) => refreshVendorCatalog(vendor),
      onOpenAction: (vendor: string, action: { kind: AccountAction["kind"]; ref?: string; label?: string }) => {
        setActionError(undefined);
        setState((current) => openAction(current, action, vendor));
      },
      onActionField: (field: "label" | "key", value: string) => {
        setActionError(undefined);
        setState((current) => setActionField(current, field, value));
      },
      onConfirmAction: (vendor: string) => {
        const action = state.action;
        if (action === undefined) return;
        if (usage === undefined) {
          setActionError(t("account.serviceNotReady"));
          return;
        }
        const pending = dispatchAccountAction(usage, vendor, action);
        if (pending === undefined) {
          setActionError(action.kind === "key" ? t("account.keyRequired") : t("account.labelRequired"));
          return;
        }
        setActionError(undefined);
        void pending.then((result) => {
          if (!result.ok) {
            setActionError(result.problem);
            return;
          }
          setState((current) => closeAction(current));
          bumpAccountRevision(vendor);
        });
      },
      onCancelAction: () => {
        setActionError(undefined);
        setState((current) => closeAction(current));
      },
      onSelect: (vendor: string, ref: string | null) => {
        runAccountMutation(vendor, callRemote(() => usage?.selectAccount(vendor, ref)));
      },
      onRemove: (vendor: string, ref: string) => {
        runAccountMutation(vendor, callRemote(() => usage?.removeAccount(vendor, ref)));
      },
      onMove: (vendor: string, ref: string, toIndex: number) => {
        runAccountMutation(vendor, callRemote(() => usage?.moveAccount(vendor, ref, toIndex)));
      },
      onSetAccountModels: (vendor: string, ref: string, models: readonly string[]) => {
        clearMutationError(vendor);
        const version = (modelIntentVersions.current.get(ref) ?? 0) + 1;
        modelIntentVersions.current.set(ref, version);
        latestAccountModels.current.set(ref, models);
        const rollbackOptimistic = (): void => {
          if (modelIntentVersions.current.get(ref) !== version) return;
          const confirmed = confirmedAccountModels.current.get(ref);
          if (confirmed === undefined) latestAccountModels.current.delete(ref);
          else latestAccountModels.current.set(ref, confirmed);
        };
        const previous = modelWriteQueues.current.get(ref) ?? Promise.resolve();
        const started = previous
          .catch(() => {})
          .then(async () => {
            if (typeof usage?.setAccountModels !== "function") {
              rollbackOptimistic();
              noteMutationError(vendor, t("account.serviceNotReady"));
              return;
            }
            const pending = callRemote(() => usage.setAccountModels!(vendor, ref, models));
            if (pending === undefined) {
              rollbackOptimistic();
              noteMutationError(vendor, t("account.serviceNotReady"));
              return;
            }
            const result = await accountMutationResult(pending);
            if (!result.ok) {
              rollbackOptimistic();
              noteMutationError(vendor, result.problem);
              return;
            }
            confirmedAccountModels.current.set(ref, [...models]);
            clearMutationError(vendor);
            bumpAccountRevision(vendor);
          })
          .catch((error: unknown) => {
            rollbackOptimistic();
            noteMutationError(vendor, errorMessageOf(error));
          })
          .finally(() => {
            if (modelWriteQueues.current.get(ref) === started) modelWriteQueues.current.delete(ref);
          });
        modelWriteQueues.current.set(ref, started);
      },
      currentAccountModels: (_vendor: string, ref: string) => latestAccountModels.current.get(ref),
      onToggleExpand: (vendor: string, ref: string) =>
        setState((current) => toggleExpanded(current, ref, vendor)),
      onLoginBegin: (vendor: string) => beginLogin(vendor),
      onLoginCancel: (vendor: string) => cancelLogin(vendor),
      onCollapseAddChooser: () => {
        setActionError(undefined);
        setState((current) => (current.action === undefined ? current : closeAction(current)));
        for (const [vendor, value] of Object.entries(logins)) {
          if (value?.state === "waiting") cancelLogin(vendor);
        }
      },
      loginStarting,
      loginError: loginErrors,
      onExportUsage: usageReportFlow.onExportUsage,
      exportBusy: usageReportFlow.exportBusy,
      ...(usageReportFlow.exportError === undefined ? {} : { exportError: usageReportFlow.exportError }),
      onClearUsage: usageReportFlow.onClearUsage,
      clearBusy: usageReportFlow.clearBusy,
      clearConfirming: usageReportFlow.clearConfirming,
      onRequestClearConfirm: usageReportFlow.onRequestClearConfirm,
      onCancelClear: usageReportFlow.onCancelClear,
      ...(usageReportFlow.clearError === undefined ? {} : { clearError: usageReportFlow.clearError }),
    });

    const accounts = availableEntries.length === 0 ? undefined : accountsPanel;

    return PageShell({
      state,
      entries: allEntries,
      t,
      accounts,
      mergeTabs: true,
      ...(updateFlow.reloadHint || !sharedSurfacesReady() ? { reloadHint: true } : {}),
      onReload: () => {
        reloadPage();
      },
      ...(updateFlow.updateState === undefined ? {} : { update: updateFlow.updateState }),
      ...(updateFlow.updateBusy ? { updateBusy: true } : {}),
      onCheckUpdate: () => {
        void updateFlow.runUpdateCheck();
      },
      onUpdate: () => {
        void updateFlow.runUpdate();
      },
      onSelectTab: (ns) => setState((current) => selectTab(current, ns)),
      onSetField: (ns, key, value) => {
        const baseline = latestSnapshots.current[ns]?.value;
        const hasPendingSave = savingRowInFlight.current.has(ns) || saveRowPending.current.has(ns);
        const next = draftsAfterChange(latestDrafts.current[ns], baseline, key, value, hasPendingSave);
        const drafts = { ...latestDrafts.current };
        if (next === undefined) delete drafts[ns];
        else drafts[ns] = next;
        latestDrafts.current = drafts;
        setState((current) => setField(current, ns, key, value, hasPendingSave));
        const kind = specOf(state, ns, key)?.kind;
        if (kind === undefined || !savesImmediately(kind)) return;
        void saveRow(ns);
      },
      onSave: (ns) => void saveRow(ns),
      ...(savingNs === undefined ? {} : { savingNs }),
    });
  };
}
