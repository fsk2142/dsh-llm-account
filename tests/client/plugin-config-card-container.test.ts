/**
 * `createPluginConfigCard` 容器交互测试：自动检查更新、手动检查、一键更新轮询、复制仓库地址。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { dictionaryOf } from "../../src/client/copy";
import { elementsOfSim, installMiniReact, settleSim, textsOfSim, type MiniReact } from "../support/container-sim";

vi.mock("react", async () => {
  const stub = await import("../support/react-stub");
  const mini = installMiniReact();
  return {
    createElement: stub.createElement,
    Fragment: stub.Fragment,
    Component: stub.Component,
    useState: mini.useState,
    useEffect: mini.useEffect,
    useRef: mini.useRef,
    memo: (component: unknown) => component,
    __mini: mini,
  };
});

async function runtime(): Promise<MiniReact> {
  return (await import("react") as unknown as { __mini: MiniReact }).__mini;
}

afterEach(async () => {
  (await runtime()).reset();
  const { resetSeams } = await import("../../src/client/seams");
  resetSeams();
});

describe("createPluginConfigCard 容器交互", () => {
  it("挂载后自动检查更新，点击一键更新完成轮询后出现刷新按钮，点击复制仓库地址反馈已复制", async () => {
    const mini = await runtime();
    const { createPluginConfigCard, PLUGIN_REPO_URL } = await import("../../src/client/plugin-config-card");

    const checkUpdate = vi.fn(async () => ({
      kind: "available" as const,
      installed: "2.5.6",
      latest: "2.6.0",
      source: "github",
    }));
    const beginUpdate = vi.fn(async () => ({ ok: true as const, operationId: "op-1" }));
    const pollOperation = vi.fn(async () => ({ state: "succeeded" as const }));
    const onReload = vi.fn();
    const copyText = vi.fn();

    const Card = createPluginConfigCard({
      t: dictionaryOf("zh"),
      version: "2.5.6",
      checkUpdate,
      beginUpdate,
      pollOperation,
      onReload,
      copyText,
    });

    const mounted = mini.mount(Card);
    await settleSim(mini);
    await settleSim(mini);

    expect(checkUpdate).toHaveBeenCalledTimes(1);
    const afterCheck = elementsOfSim(mounted.tree());
    expect(textsOfSim(afterCheck.find((el) => el.props["data-config-update-badge"] === "available")).join("")).toBe(
      "发现新版本 v2.6.0",
    );

    // 点击「复制仓库地址」
    const copyBtn = afterCheck.find((el) => el.props["data-config-copy-repo"] !== undefined);
    expect(copyBtn).toBeDefined();
    (copyBtn!.props.onClick as () => void)();
    await settleSim(mini);
    expect(copyText).toHaveBeenCalledWith(PLUGIN_REPO_URL);
    const copiedBtn = elementsOfSim(mounted.tree()).find((el) => el.props["data-config-copy-repo"] !== undefined);
    expect(textsOfSim(copiedBtn).join("")).toBe("已复制");

    // 点击「一键更新」→ 轮询成功 → 显示「刷新页面」按钮
    const quickBtn = elementsOfSim(mounted.tree()).find((el) => el.props["data-config-quick-update"] !== undefined);
    expect(quickBtn).toBeDefined();
    (quickBtn!.props.onClick as () => void)();
    await settleSim(mini);
    await settleSim(mini);

    expect(beginUpdate).toHaveBeenCalledTimes(1);
    expect(pollOperation).toHaveBeenCalledWith("op-1");

    const reloadBtn = elementsOfSim(mounted.tree()).find((el) => el.props["data-config-reload"] !== undefined);
    expect(reloadBtn).toBeDefined();
    (reloadBtn!.props.onClick as () => void)();
    expect(onReload).toHaveBeenCalledTimes(1);

    mounted.unmount();
  });
});
