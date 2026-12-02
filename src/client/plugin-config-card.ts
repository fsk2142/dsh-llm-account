/**
 * 插件详情页快捷配置卡（`plugins.bundle.config` 槽位，key 为 `dsh-llm-account`）。
 *
 * 视觉布局采用发丝线分隔设置行（左侧粗体标题 + `11.5px` 副说明，右侧紧凑控件/状态徽章），
 * 样式全量复用 `src/client/css.ts` 中的 `--dsw-alias-*` 宿主变量，零硬编码颜色。
 *
 * @module dsh-llm-account/src/client/plugin-config-card
 */
import { createElement, useEffect, useRef, useState, type ReactElement } from "react";

import { RenderBoundary } from "./boundary";
import { cls, CSS_CLASS } from "./css";
import { cachedUpdateState, noteUpdateState, reloadPage } from "./seams-state";
import {
  checkForUpdate,
  PLUGIN_VERSION,
  pollUpdate,
  startUpdate,
  type UpdateState,
} from "./update-check";

/** 插件仓库地址（用于「复制仓库地址」快捷按钮）。 */
export const PLUGIN_REPO_URL = "https://github.com/fsk2142/dsh-llm-account";

/** 托管的三家网关名称（用于概览行状态徽章）。 */
const HOSTED_GATEWAYS = ["Command Code", "OpenCode Go", "Open Design"] as const;

/** 把版本号规范成带 `v` 前缀的标签；开发态占位符回落为空串。 */
function formatVersionTag(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "0.0.0-unknown") return "";
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
}

/** 快捷配置卡纯视图组件的属性（无 Hook，便于直接单测渲染树）。 */
export interface PluginConfigCardViewProps {
  t: (key: string) => string;
  version: string;
  update?: UpdateState;
  updateBusy?: boolean;
  reloadHint?: boolean;
  copied?: boolean;
  onCheckUpdate: () => void;
  onQuickUpdate: () => void;
  onCopyRepo: () => void;
  onReload?: () => void;
}

/**
 * 插件详情页快捷配置卡纯视图：
 * 1. 托管网关与账号管理概览行（三家网关徽章 + 前往「设置 → LLM 账号」指引）；
 * 2. 版本检测与快捷更新行（当前版本 / 状态徽章 + 检查更新 / 一键更新 / 复制仓库地址）。
 */
export function PluginConfigCardView(props: PluginConfigCardViewProps): ReactElement {
  const { t, update, updateBusy = false, reloadHint = false, copied = false } = props;
  const currentTag = formatVersionTag(props.version);
  const latestTag = update?.kind === "available" ? formatVersionTag(update.latest) : "";

  const statusBadge = (): ReactElement | null => {
    if (update?.kind === "available") {
      const label = latestTag === "" ? t("configCard.newVersion") : `${t("configCard.newVersion")} ${latestTag}`;
      return createElement(
        "span",
        { "data-config-update-badge": "available", className: CSS_CLASS.configBadgeAccent },
        label,
      );
    }
    if (update?.kind === "current") {
      const tag = currentTag || formatVersionTag(update.installed);
      const label = tag === "" ? `✓ ${t("configCard.latest")}` : `✓ ${tag} ${t("configCard.latest")}`;
      return createElement(
        "span",
        { "data-config-update-badge": "current", className: CSS_CLASS.configBadgeSuccess },
        label,
      );
    }
    if (update?.kind === "not-applicable") {
      const tag = currentTag || formatVersionTag(update.installed);
      const label = tag === "" ? t("update.notApplicableShort") : `${tag} · ${t("update.notApplicableShort")}`;
      return createElement(
        "span",
        { "data-config-update-badge": "linked", className: CSS_CLASS.configBadge },
        label,
      );
    }
    if (currentTag !== "") {
      return createElement(
        "span",
        { "data-config-update-badge": "version", className: CSS_CLASS.configBadge },
        currentTag,
      );
    }
    return null;
  };

  const updateDesc = (): string => {
    if (reloadHint) return t("update.done");
    if (update?.kind === "available") {
      const installed = currentTag || formatVersionTag(update.installed) || update.installed;
      const latest = latestTag || update.latest;
      return t("update.available").replace("{installed}", installed).replace("{latest}", latest);
    }
    if (update?.kind === "unknown") {
      return t("update.unknownShort").replace("{reason}", update.reason);
    }
    return t("configCard.repoHint");
  };

  return createElement(
    "div",
    { "data-plugin-config-card": "dsh-llm-account", className: CSS_CLASS.configCard },
    // 行 1：托管网关与账号管理概览
    createElement(
      "div",
      { "data-config-row": "gateways", className: CSS_CLASS.configRow },
      createElement(
        "div",
        { className: CSS_CLASS.configRowText },
        createElement(
          "div",
          { className: CSS_CLASS.configRowTitle },
          t("configCard.gatewaysTitle"),
          createElement("span", { className: CSS_CLASS.configBadge }, t("configCard.settingsHint")),
        ),
        createElement("div", { className: CSS_CLASS.configRowDesc }, t("configCard.gatewaysDesc")),
      ),
      createElement(
        "div",
        { className: CSS_CLASS.configRowActions },
        ...HOSTED_GATEWAYS.map((name) =>
          createElement(
            "span",
            { key: name, "data-config-gateway": name, className: CSS_CLASS.configBadge },
            name,
          ),
        ),
      ),
    ),
    // 行 2：版本检测与快捷更新
    createElement(
      "div",
      { "data-config-row": "update", className: CSS_CLASS.configRow },
      createElement(
        "div",
        { className: CSS_CLASS.configRowText },
        createElement("div", { className: CSS_CLASS.configRowTitle }, t("configCard.updateTitle"), statusBadge()),
        createElement("div", { "data-config-update-desc": "true", className: CSS_CLASS.configRowDesc }, updateDesc()),
      ),
      createElement(
        "div",
        { className: CSS_CLASS.configRowActions },
        reloadHint
          ? createElement(
              "button",
              {
                type: "button",
                "data-config-reload": "true",
                className: cls(CSS_CLASS.buttonPrimary, CSS_CLASS.buttonSm),
                onClick: () => props.onReload?.(),
              },
              t("update.action"),
            )
          : update?.kind === "available"
            ? createElement(
                "button",
                {
                  type: "button",
                  "data-config-quick-update": "true",
                  disabled: updateBusy,
                  className: cls(CSS_CLASS.buttonPrimary, CSS_CLASS.buttonSm),
                  onClick: () => props.onQuickUpdate(),
                },
                updateBusy ? t("update.starting") : t("configCard.quickUpdate"),
              )
            : null,
        createElement(
          "button",
          {
            type: "button",
            "data-config-copy-repo": "true",
            className: cls(CSS_CLASS.buttonSecondary, CSS_CLASS.buttonSm),
            onClick: () => props.onCopyRepo(),
          },
          copied ? t("configCard.copied") : t("configCard.copyRepo"),
        ),
        createElement(
          "button",
          {
            type: "button",
            "data-config-check-update": "true",
            disabled: updateBusy,
            className: cls(CSS_CLASS.buttonSecondary, CSS_CLASS.buttonSm),
            onClick: () => props.onCheckUpdate(),
          },
          updateBusy ? t("update.checking") : t("update.check"),
        ),
      ),
    ),
  );
}

/** 快捷配置卡容器组件的依赖选项（缺省全部走生产默认实现，支持单测注入）。 */
export interface PluginConfigCardOptions {
  t: (key: string) => string;
  version?: string;
  checkUpdate?: () => Promise<UpdateState>;
  beginUpdate?: typeof startUpdate;
  pollOperation?: typeof pollUpdate;
  onReload?: () => void;
  copyText?: (text: string) => void;
}

/** 复制文本到剪贴板（浏览器环境安全降级）。 */
function writeClipboard(text: string): void {
  const nav = (
    globalThis as { navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } } }
  ).navigator;
  if (typeof nav?.clipboard?.writeText === "function") {
    void nav.clipboard.writeText(text).catch(() => undefined);
  }
}

/**
 * 造 `plugins.bundle.config` 槽位挂载的容器组件（内置错误边界与自动更新检测）。
 */
export function createPluginConfigCard(options: PluginConfigCardOptions): () => ReactElement {
  const {
    t,
    version = PLUGIN_VERSION,
    checkUpdate = () => checkForUpdate(),
    beginUpdate = () => startUpdate(),
    pollOperation = (id: string) => pollUpdate(id),
    onReload = () => {
      reloadPage();
    },
    copyText = writeClipboard,
  } = options;

  function PluginConfigCardInner(): ReactElement {
    const [update, setUpdate] = useState<UpdateState | undefined>(() => cachedUpdateState());
    const [updateBusy, setUpdateBusy] = useState(false);
    const [reloadHint, setReloadHint] = useState(false);
    const [copied, setCopied] = useState(false);
    const aliveRef = useRef(true);
    const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => {
      aliveRef.current = true;
      return () => {
        aliveRef.current = false;
        if (copyTimerRef.current !== undefined) {
          clearTimeout(copyTimerRef.current);
          copyTimerRef.current = undefined;
        }
      };
    }, []);

    useEffect(() => {
      if (cachedUpdateState() !== undefined) return;
      let active = true;
      setUpdateBusy(true);
      void checkUpdate()
        .then((next) => {
          noteUpdateState(next);
          if (active && aliveRef.current) setUpdate(next);
        })
        .catch(() => {
          const fallback: UpdateState = { kind: "unknown", reason: "更新检查没有完成" };
          noteUpdateState(fallback);
          if (active && aliveRef.current) setUpdate(fallback);
        })
        .finally(() => {
          if (active && aliveRef.current) setUpdateBusy(false);
        });
      return () => {
        active = false;
      };
    }, []);

    const handleCheckUpdate = (): void => {
      setUpdateBusy(true);
      void checkUpdate()
        .then((next) => {
          noteUpdateState(next);
          if (aliveRef.current) setUpdate(next);
        })
        .catch(() => {
          const fallback: UpdateState = { kind: "unknown", reason: "更新检查没有完成" };
          noteUpdateState(fallback);
          if (aliveRef.current) setUpdate(fallback);
        })
        .finally(() => {
          if (aliveRef.current) setUpdateBusy(false);
        });
    };

    const handleQuickUpdate = (): void => {
      setUpdateBusy(true);
      void (async () => {
        try {
          const started = await beginUpdate();
          if (!started.ok) {
            if (aliveRef.current) setUpdate({ kind: "unknown", reason: started.reason });
            return;
          }
          for (let tick = 0; tick < 60; tick += 1) {
            if (!aliveRef.current) return;
            const progress = await pollOperation(started.operationId);
            if (!aliveRef.current) return;
            if (progress.state === "succeeded") {
              setUpdate({ kind: "unknown", reason: t("update.done") });
              setReloadHint(true);
              return;
            }
            if (
              progress.state === "failed" ||
              progress.state === "cancelled" ||
              progress.state === "rolled-back"
            ) {
              const reason =
                [progress.code, progress.message]
                  .filter((part) => typeof part === "string" && part !== "")
                  .join("：") || "更新没有完成";
              setUpdate({ kind: "unknown", reason });
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 1_000));
          }
          if (aliveRef.current) {
            setUpdate({ kind: "unknown", reason: "更新还在进行中，请稍后刷新页面确认" });
          }
        } finally {
          if (aliveRef.current) setUpdateBusy(false);
        }
      })();
    };

    const handleCopyRepo = (): void => {
      copyText(PLUGIN_REPO_URL);
      setCopied(true);
      if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = undefined;
        if (aliveRef.current) setCopied(false);
      }, 1_800);
    };

    return PluginConfigCardView({
      t,
      version,
      ...(update === undefined ? {} : { update }),
      updateBusy,
      reloadHint,
      copied,
      onCheckUpdate: handleCheckUpdate,
      onQuickUpdate: handleQuickUpdate,
      onCopyRepo: handleCopyRepo,
      onReload,
    });
  }

  return function PluginBundleConfigCard(): ReactElement {
    return createElement(
      RenderBoundary,
      {
        variant: "inline",
        title: t("nav"),
        note: "配置卡渲染失败，不影响插件运行。可以点「重试」。",
        retryLabel: t("models.retry"),
      },
      createElement(PluginConfigCardInner),
    );
  };
}
