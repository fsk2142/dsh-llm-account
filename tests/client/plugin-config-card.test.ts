/**
 * 插件详情页快捷配置卡（`plugins.bundle.config`）视图渲染与槽位注册单测。
 */
import { describe, expect, it, vi } from "vitest";

import { dictionaryOf, missingCopyKeys } from "../../src/client/copy";
import { CSS_CLASS } from "../../src/client/css";
import {
  PLUGIN_REPO_URL,
  PluginConfigCardView,
  type PluginConfigCardViewProps,
} from "../../src/client/plugin-config-card";
import {
  applyShell,
  PLUGIN_CONFIG_KEY,
  PLUGIN_CONFIG_SLOT,
  resetShell,
} from "../../src/client/shell";
import type { StubElement } from "../support/react-stub";

/** 遍历 React 替身元素树，收集所有节点。 */
function elementsOf(node: unknown, out: StubElement[] = []): StubElement[] {
  if (node === null || node === undefined || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) elementsOf(item, out);
    return out;
  }
  const el = node as StubElement;
  if ("type" in el && "props" in el) {
    out.push(el);
    elementsOf(el.props.children, out);
  }
  return out;
}

/** 收集元素树中的所有文本。 */
function textsOf(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) textsOf(item, out);
    return out;
  }
  if (node !== null && typeof node === "object" && "props" in node) {
    textsOf((node as StubElement).props.children, out);
  }
  return out;
}

function baseProps(overrides: Partial<PluginConfigCardViewProps> = {}): PluginConfigCardViewProps {
  return {
    t: dictionaryOf("zh"),
    version: "2.5.6",
    onCheckUpdate: vi.fn(),
    onQuickUpdate: vi.fn(),
    onCopyRepo: vi.fn(),
    onReload: vi.fn(),
    ...overrides,
  };
}

describe("PluginConfigCardView 渲染", () => {
  it("文案字典中英双语键完全对齐", () => {
    expect(missingCopyKeys()).toEqual([]);
  });

  it("渲染托管网关概览行（三家网关 + 设置指引）与版本行，并使用预设 CSS 类", () => {
    const tree = PluginConfigCardView(
      baseProps({
        update: { kind: "current", installed: "2.5.6", source: "github" },
      }),
    );
    const nodes = elementsOf(tree);
    const text = textsOf(tree).join(" ");

    expect(tree.props["data-plugin-config-card"]).toBe("dsh-llm-account");
    expect(tree.props.className).toBe(CSS_CLASS.configCard);

    // 托管网关概览行：列出 Command Code / OpenCode Go / Open Design 并指引「设置 → LLM 账号」
    expect(text).toContain("托管网关与账号管理");
    expect(text).toContain("设置 → LLM 账号");
    expect(text).toContain("Command Code");
    expect(text).toContain("OpenCode Go");
    expect(text).toContain("Open Design");

    // 版本检测与快捷更新行：已是最新徽章 + 复制仓库地址 + 检查更新
    const badge = nodes.find((el) => el.props["data-config-update-badge"] === "current");
    expect(badge).toBeDefined();
    expect(badge?.props.className).toBe(CSS_CLASS.configBadgeSuccess);
    expect(textsOf(badge).join("")).toBe("✓ v2.5.6 已是最新");

    expect(nodes.find((el) => el.props["data-config-quick-update"] !== undefined)).toBeUndefined();
    expect(nodes.find((el) => el.props["data-config-copy-repo"] !== undefined)).toBeDefined();
    expect(nodes.find((el) => el.props["data-config-check-update"] !== undefined)).toBeDefined();
    expect(PLUGIN_REPO_URL).toBe("https://github.com/fsk2142/dsh-llm-account");
  });

  it("发现新版本时展示强调徽章与「一键更新」按钮，点击触发回调", () => {
    const onQuickUpdate = vi.fn();
    const onCheckUpdate = vi.fn();
    const onCopyRepo = vi.fn();
    const tree = PluginConfigCardView(
      baseProps({
        update: { kind: "available", installed: "2.5.6", latest: "2.6.0", source: "github" },
        onQuickUpdate,
        onCheckUpdate,
        onCopyRepo,
      }),
    );
    const nodes = elementsOf(tree);
    const badge = nodes.find((el) => el.props["data-config-update-badge"] === "available");
    expect(badge).toBeDefined();
    expect(badge?.props.className).toBe(CSS_CLASS.configBadgeAccent);
    expect(textsOf(badge).join("")).toBe("发现新版本 v2.6.0");

    const quickBtn = nodes.find((el) => el.props["data-config-quick-update"] !== undefined);
    expect(quickBtn).toBeDefined();
    expect(textsOf(quickBtn).join("")).toBe("一键更新");
    (quickBtn!.props.onClick as () => void)();
    expect(onQuickUpdate).toHaveBeenCalledTimes(1);

    const copyBtn = nodes.find((el) => el.props["data-config-copy-repo"] !== undefined);
    (copyBtn!.props.onClick as () => void)();
    expect(onCopyRepo).toHaveBeenCalledTimes(1);

    const checkBtn = nodes.find((el) => el.props["data-config-check-update"] !== undefined);
    (checkBtn!.props.onClick as () => void)();
    expect(onCheckUpdate).toHaveBeenCalledTimes(1);
  });

  it("支持英文文案、复制反馈、更新完成刷新按钮与本地链接安装状态", () => {
    const onReload = vi.fn();
    const enTree = PluginConfigCardView(
      baseProps({
        t: dictionaryOf("en"),
        update: { kind: "not-applicable", installed: "2.5.6", source: "linked" },
        copied: true,
        reloadHint: true,
        onReload,
      }),
    );
    const nodes = elementsOf(enTree);
    const text = textsOf(enTree).join(" ");

    expect(text).toContain("Hosted gateways & accounts");
    expect(text).toContain("Settings → LLM accounts");
    expect(text).toContain("Version check & quick update");
    expect(text).toContain("Copied");
    expect(nodes.find((el) => el.props["data-config-update-badge"] === "linked")).toBeDefined();

    const reloadBtn = nodes.find((el) => el.props["data-config-reload"] !== undefined);
    expect(reloadBtn).toBeDefined();
    (reloadBtn!.props.onClick as () => void)();
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});

describe("plugins.bundle.config 槽位注册与幂等守卫", () => {
  function fakeHost() {
    const registered: { entry: Record<string, unknown>; component: unknown }[] = [];
    const disposers: boolean[] = [];
    const rearm = new Map<string, () => void>();
    const ctx = {
      effect: (cb: () => unknown) => cb(),
      inject: (_names: readonly string[], cb: (scoped: unknown) => unknown) => cb({ remote: {} }),
      locale: {
        register: () => () => undefined,
        bind: (ns: string) => (key: string) => `${ns}.${key}`,
      },
      slots: {
        inject: (name: string, cb: () => unknown) => {
          rearm.set(name, () => {
            cb();
          });
          return cb();
        },
        register: (entry: Record<string, unknown>, component: unknown) => {
          const idx = registered.length;
          registered.push({ entry, component });
          return () => {
            disposers[idx] = true;
          };
        },
      },
    };
    return { ctx, registered, disposers, rearm };
  }

  it("三条 profile 行重复 apply 同一 ctx 时只注册一次 plugins.bundle.config（key = dsh-llm-account）", () => {
    resetShell();
    const host = fakeHost();
    const cardComponent = () => null;

    applyShell(host.ctx, { pageComponent: () => () => null, pluginConfigComponent: () => cardComponent });
    applyShell(host.ctx, { pageComponent: () => () => null, pluginConfigComponent: () => cardComponent });
    applyShell(host.ctx, { pageComponent: () => () => null, pluginConfigComponent: () => cardComponent });

    const configs = host.registered.filter((item) => item.entry["name"] === PLUGIN_CONFIG_SLOT);
    expect(configs).toHaveLength(1);
    expect(configs[0]!.entry).toMatchObject({
      name: "plugins.bundle.config",
      key: PLUGIN_CONFIG_KEY,
      locale: "settings.llm-account",
    });
    expect(typeof configs[0]!.entry["inject"]).toBe("function");
    expect(typeof (configs[0]!.entry["inject"] as () => { t: unknown })().t).toBe("function");
    expect(configs[0]!.component).toBe(cardComponent);
  });

  it("宿主重新声明槽位时先撤销旧条目再注册；换新 ctx（刷新）时正常重新注册", () => {
    resetShell();
    const first = fakeHost();
    applyShell(first.ctx, { pageComponent: () => () => null, pluginConfigComponent: () => () => null });
    const firstIndex = first.registered.findIndex((item) => item.entry["name"] === PLUGIN_CONFIG_SLOT);
    expect(firstIndex).toBeGreaterThanOrEqual(0);

    // 宿主重声明槽位：先撤销旧条目再注册新条目
    first.rearm.get(PLUGIN_CONFIG_SLOT)?.();
    expect(first.disposers[firstIndex]).toBe(true);

    // 换新 ctx（页面刷新/热重载）：WeakSet 放行并注册新条目
    const second = fakeHost();
    applyShell(second.ctx, { pageComponent: () => () => null, pluginConfigComponent: () => () => null });
    const secondConfigs = second.registered.filter((item) => item.entry["name"] === PLUGIN_CONFIG_SLOT);
    expect(secondConfigs).toHaveLength(1);
  });
});
