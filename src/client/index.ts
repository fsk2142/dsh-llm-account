/**
 * Client-side (browser) entry for `dsh-llm-account`.
 *
 * The host GUI loads `lib/client.js` through the DSH module loader
 * (`window.__ModuleLoader__.load`), so this module is compiled as a CommonJS-shaped
 * bundle whose host-provided dependencies (`react`, `react/jsx-runtime`,
 * `@deepseek-ai/dsh-client-ui-primitives`) arrive through the loader's injected `require`.
 *
 * Composition (single direction, no cycles):
 * - `index` → `shell` (slot/locale registration & per-context idempotency guards)
 * - `index` → `seams` → `page` / `sidebar-card` / `dashboard`
 * - `index` → `plugin-config-card` (`plugins.bundle.config` quick config card)
 */
import { COPY } from "./copy";
import { createPluginConfigCard } from "./plugin-config-card";
import {
  createConnectedPage,
  registerSharedSurfaces,
  startSharedState,
  type ClientSeamContext,
} from "./seams";
import { applyShell, PAGE_LOCALE_NS, VENDORS } from "./shell";

/** Diagnostic counter: how many times the host called `apply` in this module instance. */
export { applyCount } from "./shell";

/**
 * Host **client services** this plugin needs, in cordis service-name form.
 *
 * Distinct from `package.json` `dsh.client.inject` (which lists host client npm packages
 * to load): this export declares the exact cordis services `apply(ctx)` may access.
 *
 * - `"remote.settings"` is required here because vendor discovery reads
 *   `remote.settings.describe()`; omitting it leaves the settings page empty.
 * - `"remote.credentials"` is intentionally omitted from top-level `inject` and armed via
 *   a nested `ctx.inject(["remote.credentials"], ...)` in `./shell`.
 */
export const inject = ["slots", "locale", "remote", "remote.settings"];

/**
 * Client-plugin entrypoint. May run once per mounted profile row against the same module
 * instance, so every slot and shared-state step is idempotent per host context.
 * @param ctx - the client cordis context.
 */
export function apply(ctx: unknown): void {
  console.debug("[dsh-llm-account] client bundle loaded");
  const seamContext = ctx as ClientSeamContext;
  // 每一步单独捕获：避免某一项插槽或状态初始化失败导致整个客户端包被宿主判为激活失败。
  const guarded = (step: string, run: () => void): void => {
    try {
      run();
    } catch (error) {
      console.error(`[dsh-llm-account] ${step} failed:`, error);
    }
  };
  // 插件级共享状态：usage 远程面单例 + 设置镜像 + 凭据失效订阅，不随设置页开闭起落。
  guarded("shared state (usage remote + settings mirror)", () => startSharedState(seamContext, VENDORS));
  const pageComponent = (t: (key: string) => string): unknown =>
    createConnectedPage({
      entries: VENDORS,
      ctx: seamContext,
      t,
    });
  const pluginConfigComponent = (t: (key: string) => string): unknown =>
    createPluginConfigCard({ t });
  guarded("shell registration (settings section + plugin config card + sidebar card + dashboard)", () =>
    applyShell(ctx, {
      copy: { zh: COPY.zh, en: COPY.en },
      pageComponent,
      pluginConfigComponent,
      sharedSurfaces: (context, t) =>
        registerSharedSurfaces({
          ctx: context as ClientSeamContext,
          entries: VENDORS,
          t,
          localeNs: PAGE_LOCALE_NS,
        }),
    }),
  );
}
