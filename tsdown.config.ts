import { readFileSync } from "node:fs";

import { defineConfig, type UserConfig } from "tsdown";

const PACKAGE_NAME = "dsh-llm-account";

/**
 * Host-provided modules the browser bundle must NOT inline: the DSH module
 * loader answers these from its own module table when it calls the bundle
 * factory's `require`. Anything else the client imports is bundled.
 */
const CLIENT_EXTERNALS = [
  "react",
  "react/jsx-runtime",
  "@deepseek-ai/dsh-client-ui-primitives",
];

/**
 * `opencode-go-pi-ai` 在运行时只调用：
 * - `openai` 的 `client.chat.completions.create` 与 `client.responses.create`；
 * - `@anthropic-ai/sdk` 的 `client.beta.messages.create`。
 *
 * 但这两个 SDK 的 `client.mjs` / `beta.mjs` 会在构造函数里无条件实例化几十个未使用的子资源
 * （如 `admin`、`live`、`realtime`、`fineTuning`、`vectorStores`、`organization`、`sessions`、
 * `environments`、`webhooks` 等），不仅把 ~500 KB 未用代码（含 `standardwebhooks` / `fast-sha256`
 * / `agent-toolset`）打包进 `lib/`，每次 `new OpenAI()` / `new Anthropic()` 还会分配几十个无用对象。
 *
 * 这里在构建期把明确未使用的子资源替换为空类桩，保留 `chat` / `responses` / `beta/messages` 完整不变。
 */
const UNUSED_OPENAI_RESOURCES: Readonly<Record<string, readonly string[]>> = {
  "admin/admin": ["Admin"],
  "audio/audio": ["Audio"],
  batches: ["Batches"],
  "beta/beta": ["Beta"],
  completions: ["Completions"],
  "containers/containers": ["Containers"],
  "content-provenance-checks": ["ContentProvenanceChecks"],
  "conversations/conversations": ["Conversations"],
  embeddings: ["Embeddings"],
  "evals/evals": ["Evals"],
  files: ["Files"],
  "fine-tuning/fine-tuning": ["FineTuning"],
  "graders/graders": ["Graders"],
  images: ["Images"],
  "live/live": ["Live"],
  // 保留 models：体积极小且未来若启用模型列表/其它协议不会误踩空桩
  moderations: ["Moderations"],
  "realtime/realtime": ["Realtime"],
  "safety/safety": ["Safety"],
  "skills/skills": ["Skills"],
  "uploads/uploads": ["Uploads"],
  "vector-stores/vector-stores": ["VectorStores"],
  videos: ["Videos"],
  "webhooks/webhooks": ["Webhooks"],
};

const UNUSED_ANTHROPIC_RESOURCES: Readonly<Record<string, readonly string[]>> = {
  completions: ["Completions"],
  files: ["Files"],
  "messages/messages": ["Messages"],
  models: ["Models"],
  "skills/skills": ["Skills"],
  "beta/deployment-runs": ["DeploymentRuns"],
  "beta/deployments": ["Deployments"],
  "beta/dreams": ["Dreams"],
  "beta/files": ["Files"],
  "beta/models": ["Models"],
  "beta/user-profiles": ["UserProfiles"],
  "beta/webhooks": ["Webhooks"],
  "beta/agents/agents": ["Agents"],
  "beta/environments/environments": ["Environments"],
  "beta/memory-stores/memory-stores": ["MemoryStores"],
  "beta/organization/organization": ["Organization"],
  "beta/sessions/sessions": ["Sessions"],
  "beta/skills/skills": ["Skills"],
  "beta/tunnels/tunnels": ["Tunnels"],
  "beta/vaults/vaults": ["Vaults"],
};

const PRUNE_STUB_PREFIX = "\0prune-sdk:";

function matchPrunedExports(source: string, importer: string): readonly string[] | undefined {
  const normImporter = importer.replaceAll("\\", "/");
  const normSource = source.replaceAll("\\", "/").replace(/\.mjs$/, "");

  if (normImporter.includes("/openai/")) {
    const rel = normSource.replace(/^\.\/resources\//, "").replace(/^\.\//, "");
    if (normImporter.endsWith("/openai/client.mjs") || normImporter.endsWith("/openai/resources/index.mjs")) {
      return UNUSED_OPENAI_RESOURCES[rel];
    }
  }

  if (normImporter.includes("/@anthropic-ai/sdk/")) {
    if (normImporter.endsWith("/@anthropic-ai/sdk/client.mjs") || normImporter.endsWith("/@anthropic-ai/sdk/resources/index.mjs")) {
      const rel = normSource.replace(/^\.\/resources\//, "").replace(/^\.\//, "");
      return UNUSED_ANTHROPIC_RESOURCES[rel];
    }
    if (normImporter.endsWith("/@anthropic-ai/sdk/resources/beta/beta.mjs")) {
      const rel = `beta/${normSource.replace(/^\.\//, "")}`;
      return UNUSED_ANTHROPIC_RESOURCES[rel];
    }
  }

  return undefined;
}

const pruneUnusedSdkResourcesPlugin = {
  name: "prune-unused-sdk-resources",
  resolveId(source: string, importer?: string) {
    if (importer === undefined) return null;
    const exportsList = matchPrunedExports(source, importer);
    if (exportsList !== undefined) {
      return `${PRUNE_STUB_PREFIX}${exportsList.join(",")}`;
    }
    return null;
  },
  load(id: string) {
    if (!id.startsWith(PRUNE_STUB_PREFIX)) return null;
    const names = id.slice(PRUNE_STUB_PREFIX.length).split(",").filter(Boolean);
    return names.map((name) => `export class ${name} {}`).join("\n") + "\nexport default {};\n";
  },
};

/**
 * 构建期压缩 `src/client/css.ts` 模板字符串中的 CSS 注释与多余空白，
 * 源码仍保持完整可读，同时避免 JS minifier 无法压缩字符串字面量的问题。
 */
const minifyClientCssPlugin = {
  name: "minify-client-css",
  transform(code: string, id: string) {
    if (!id.replaceAll("\\", "/").endsWith("/src/client/css.ts")) return null;
    return code.replace(/`([\s\S]*?)`/g, (_match, css: string) => {
      if (!css.includes("{")) return `\`${css}\``;
      const compact = css
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\s+/g, " ")
        // 保护 CSS 数学函数内部空白（规范要求 calc() 的 + / - 两侧必须保留空格）
        .replace(/\b(calc|min|max|clamp)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, (_m, fn: string, inner: string) => `${fn}(${inner.replace(/\s+/g, " ").trim()})`)
        // 不紧缩 + 和 ~，避免破坏数学函数与兄弟选择器语义
        .replace(/\s*([{};:,>])\s*/g, "$1")
        .replace(/;}/g, "}")
        .trim();
      return `\`${compact}\``;
    });
  },
};

// `lib/` is the bundle output the host loads. `entry` must be the **object** map below:
// the array form emits `lib/vendors/...`, which does not match the flat targets declared in
// package.json `exports` (`./lib/commandcode.js`, `./lib/opencode.js`).
//
// Two configs, because `./client` is a **browser** artifact and the host entries are
// `platform: "node"`: the client bundle is CommonJS wrapped in the loader protocol
// (`window.__ModuleLoader__.load({ id, factory })`) instead of ESM.
const hostConfig: UserConfig = {
  name: `${PACKAGE_NAME}/host`,
  entry: {
    index: "src/index.ts",
    commandcode: "src/vendors/commandcode/index.ts",
    opencode: "src/vendors/opencode/index.ts",
    opendesign: "src/vendors/opendesign/index.ts",
  },
  outDir: "lib",
  format: "esm",
  platform: "node",
  target: "node22",
  minify: true,
  dts: true,
  clean: true,
  plugins: [pruneUnusedSdkResourcesPlugin],
  // tsdown's node-platform default forces `.mjs`; the package is `type: module`
  // and the host loads `lib/*.js`, so use the package-type based extension.
  fixedExtension: false,
  // `@deepseek-ai/dsh-typert-protocol` must stay **external**: it is a host-provided
  // package, and the Gateway validates the `typertRemote` binding stamped by its own
  // `TypertRemoteService` base class. An inlined copy is a different class identity,
  // so the registration would not be recognised. It is declared in
  // `peerDependencies` (which tsdown externalizes by default) and pinned here
  // explicitly so a future move back to devDependencies cannot silently re-bundle it.
  deps: {
    neverBundle: ["@deepseek-ai/dsh-typert-protocol"],
  },
};

const clientConfig: UserConfig = {
  name: `${PACKAGE_NAME}/client`,
  entry: { client: "src/client/index.ts" },
  outDir: "lib",
  // CommonJS, not IIFE: the loader injects `require` for the externals above
  // and reads `module.exports` as the plugin's `{ apply, inject }`.
  format: "cjs",
  platform: "browser",
  // Browser syntax floor. Without this, tsdown targets `engines.node` (node22)
  // even for the browser platform, which is the wrong contract for this product.
  target: "es2022",
  minify: true,
  // No declarations for the browser entry: tsdown's isolated-declarations pass
  // emits nothing for it (verified — `dts: true` yields zero files here), and the
  // legacy client bundles ship no `client.d.ts` either. package.json's
  // `exports["./client"]` therefore carries **no** `types` condition (removed in
  // Task 1), so the export declaration matches the artifact that actually exists.
  dts: false,
  // Must not wipe the host entries emitted by `hostConfig`.
  clean: false,
  plugins: [minifyClientCssPlugin],
  // `banner` + `intro` + `footer` reproduce the legacy plugins' packaging
  // (verified against @mars-sea/dsh-commandcode-provider/lib/client.js):
  // the first line is the single `__ModuleLoader__.load` call that declares
  // the factory, and the last line returns the factory's `module.exports`.
  outputOptions: {
    entryFileNames: "client.js",
    // Line layout is deliberate: it reproduces the legacy bundle line-for-line
    // (banner = the single `load` call head, intro = the CJS module preamble).
    banner: [
      "window.__ModuleLoader__.load({",
      `\tid: ${JSON.stringify(PACKAGE_NAME)},`,
      "\tfactory: (require) => {",
    ].join("\n"),
    intro: "\t\tvar module = { exports: {} };\n\t\tvar exports = module.exports;",
    footer: "\t\treturn module.exports;\n\t}\n});",
  },
  // `neverBundle` only: the three host-provided client packages that are not
  // declared in package.json must stay external (they are resolved by the
  // loader's `require`). Everything else follows tsdown's package.json-driven
  // externalization, so a future client value-import of a **declared** peer
  // dependency stays external instead of being silently inlined into the
  // browser product. Do not add an `alwaysBundle` override here: it would
  // disable that default and re-introduce exactly that failure mode.
  //
  // This does NOT prevent `node:*` builtins pulled in by a bundled
  // (undeclared/transitive) dependency — `tests/client/build.test.ts` is the
  // guard for that.
  deps: {
    neverBundle: [...CLIENT_EXTERNALS],
  },
  /**
   * **构建期注入版本号**（2026-10-21）。
   *
   * 为什么必须在这里注入：客户端 bundle 跑在浏览器里，读不到 `package.json`；
   * 而市场更新接口**只暴露 commit SHA、不暴露版本号** —— `routes.js` 里是
   * `installedVersion: update.current ?? update.version`（`current` 是 SHA 且优先），
   * 所以 git 安装时界面上只能拿到一串 SHA。把真正的版本号在构建期烧进去，
   * 界面才能同时显示「版本号」与「是不是最新」。
   *
   * 编译期常量替换：`__DSH_LLM_ACCOUNT_VERSION__` 变成字符串字面量，运行时零开销。
   */
  define: {
    __DSH_LLM_ACCOUNT_VERSION__: JSON.stringify(packageVersion()),
  },
};

/**
 * 读 package.json 的 `version`（构建期）。
 * @returns 版本号字符串；读不到时 `"0.0.0-unknown"`（不编造一个看起来正常的版本号）。
 */
function packageVersion(): string {
  try {
    const raw = readFileSync(new URL("./package.json", import.meta.url), "utf8");
    const parsed: unknown = JSON.parse(raw);
    const version = typeof parsed === "object" && parsed !== null ? (parsed as { version?: unknown }).version : undefined;
    return typeof version === "string" && version !== "" ? version : "0.0.0-unknown";
  } catch {
    return "0.0.0-unknown";
  }
}

export default defineConfig([hostConfig, clientConfig]);
