import { $ as unwrapVolatileConfig, A as delegateStream, B as recentlyNetworkDown, C as runAttemptLoop, D as selectVisible, E as normalizeVisibility, F as assignUniqueNames, G as disableSettingsAutoForm, H as createRotationAccess, I as officialModelName, J as isParsedConfig, K as environmentValue, L as hasImageInput, M as modelCandidates, N as noteCatalogModels, O as NOOP_USAGE_PORT, P as registerCatalogSource, Q as registerRouteOrExplain, R as pickFallbackModel, T as isModelIdVisible, U as createSettingsIntentStore, V as createCredentialsPort, W as createSettingsPort, X as markVolatileFields, Y as isRecord$7, Z as optionalStep, a as assistantImageText, at as accountRef, b as RequestDeadline, ct as globalOrderOfVendor, d as projectImageBudget, dt as reorder, et as writeModelRules, f as readImageBytes, ft as normalizeKey, g as readBoundedPrefix, h as readBoundedJsonResult, i as assertProjectableContent, it as CREDENTIAL_REF_PATTERN, j as invalidateCatalogCandidates, k as catalogCandidateRevision, l as fileBlockText, lt as moveFirst, m as readBoundedJson, n as applyUsageRemote, ot as assignModelsToAccount, pt as pickApiKey, q as intentLogFor, r as createUsagePort, s as collectImageBytes, st as dedupeByRef, t as SwitchingController, tt as writeSwitchSettings, ut as readAccountSlot, v as LLM_REQUEST_TIMEOUT, w as rejection, x as runStream, y as LLM_STREAM_IDLE_TIMEOUT, z as noteNetworkFailure } from "./switching-CR12hG73.js";
import { n as wireAutoContinue, t as createAutoContinueSwitch } from "./auto-continue-wiring-DuKhtI0k.js";
import { n as createCatalogFlight, t as truncatedReason } from "./stream-truncation-gei-Bj_m.js";
import z from "@deepseek-ai/schemastery";
import { CONTEXT_WINDOW_EXCEEDED_CODE, EMPTY_RESPONSE_CODE, LlmAdapter, LlmError, ReasoningEffortId, ToolCallId, attributionHeaders, isContextWindowExceededError, isQuotaExceededError, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
//#region src/vendors/opendesign/vision.ts
/**
* **实测的视觉能力覆盖表**（2026-11-09）。
*
* ## 为什么要覆盖厂商自己的声明
*
* 实际现象：「opendesign 最新的 eco 模型不能发送图片」。
*
* 查下来不是插件把模态读错了 —— 网关的目录里 `deepseek-v4.1-flash-eco` 确实写着
* `architecture.input_modalities: ["text"]`。**是这条声明本身过时了。**
*
* 真机实测（同一把 key、同一个端点，2026-11-09）：
*
* | 模型 | 目录声明 | 实际能否读图 | 判据 |
* | --- | --- | --- | --- |
* | `deepseek-v4.1-flash-eco` | `["text"]` | **能** | 图里写 `4827` / `1593` / `7391`，三次全读对；`prompt_tokens` 39 → 241 |
* | `deepseek-v4-flash` | `["text"]` | **能** | 同上三张全读对；`prompt_tokens` 39 → 241 |
* | `deepseek-v4-pro` | `["text"]` | 不能 | 三张全读不出；`prompt_tokens` 92 → 97（图片根本没被接收） |
*
* `prompt_tokens` 那一列是关键判据：上游**真的把图片编码进了上下文**时，多出来的
* token 量与图片体积同量级（+202）；没接收时几乎不变（+5）。只看回答像不像在描述
* 图片是会被骗的 —— 模型可以猜。
*
* ## 与 `efforts.ts` 同一套道理
*
* 那个文件已经为「目录不公布档位」建了一张实测表。这里为「目录公布的模态过时」建同一类表，
* 判据同样是**真机验证过**才写进来，不靠猜。表里没有的模型一律以目录声明为准。
*
* @module dsh-llm-account/src/vendors/opendesign/vision
*/
/**
* 目录声明为「仅文本」、但实测**能**接收图片的模型（小写 id）。
*
* 只收录三次读图全部正确的 —— 一次对不足以排除偶然。
*/
const MEASURED_VISION = /* @__PURE__ */ new Set(["deepseek-v4.1-flash-eco", "deepseek-v4-flash"]);
/**
* 目录声明为「能看图」、但实测**不能**的模型（小写 id）。
*
* 目前为空：还没遇到「声称支持却没做到」的。留着这个集合是为了让两个方向都能表达 ——
* 只写单向覆盖的话，将来遇到反例还得再造一个容器。
*/
const MEASURED_NO_VISION = /* @__PURE__ */ new Set([]);
/**
* 用实测事实修正目录声明的输入模态。
*
* 只改**图片**这一项，文本永远保留（所有模型都收文本）。表里没有的模型原样返回。
* @param model - 模型 id。
* @param declared - 目录声明的模态（至少含 `"text"`）。
* @returns 修正后的模态。
*/
function measuredModalities(model, declared) {
	const id = model.trim().toLowerCase();
	if (id === "") return declared;
	if (MEASURED_NO_VISION.has(id)) return declared.includes("image") ? ["text"] : declared;
	if (MEASURED_VISION.has(id)) return declared.includes("image") ? declared : ["text", "image"];
	return declared;
}
//#endregion
//#region src/vendors/opendesign/catalog.ts
/** 判定一个值是否为「普通对象」（排除 `null` 与数组）。 */
function isRecord$6(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 读取非空字符串（目录里的 id/name 必须是非空字符串才算有效）。 */
function stringValue$4(value) {
	return typeof value === "string" && value.trim() !== "" ? value : void 0;
}
/** 读取正数（上下文窗口与输出上限为 0 或负数时视为未公布）。 */
function positiveNumber$1(value) {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : void 0;
}
/**
* 从 `metadata` 里读上下文容量：**取其中最大的那个**（2026-11-06 防回归）。
*
* 网关同时公布 `context_limit`（真天花板 ≈104.8 万）与 `context_budget`
* （预算 23~40 万）。按定义 `budget = limit − 输出预留`，所以正常数据里 limit 永远更大。
*
* ## 哪个才是天花板：二分实测
*
* 对着 `deepseek-v4.1-flash` 直接发真实请求，用 `usage.prompt_tokens` 逐档加长：
*
* | prompt_tokens | 结果 |
* | --- | --- |
* | 978039 / 1017039 / 1036239 / 1045839 | 200 |
* | **1048239** | **200**（最大一次成功） |
* | 1048576 / 1048700 / 1049000 / 1049500 / 1050000 | 400 |
* | **~1050419** | **400**（最小一次失败） |
*
* 天花板落在 1048239 与 1048576 之间，与 `context_limit`（1048000，≈1 MiB）吻合，
* **与 328000 毫无关系**。opencode 公布的 `limit.context = 1000000` 是同一件事。
*
* ## 为什么不写成按字段名排序的 `??` 链
*
* 2.1.1 的事故正是因为有人把 `context_budget` 挪到了 `context_limit` 前面 —— 一行
* 顺序调整，阈值就从 `floor(min(1048000×0.8, 1048000−128000−65536)) = 838400` 掉到
* `floor(min(328000×0.8, 328000−128000−65536)) = 134464`（约 270 条消息），用户看到的是
* 「会话刚开始就压缩」。**取最大值不依赖书写顺序**，这类改动于是不再可能悄悄改变行为。
*
* 万一哪天网关给出 `budget > limit`（按定义属于坏数据），取大值也仍是更安全的一侧：
* 报大了只是压缩更晚触发，而上下文超限是**可自愈**的（宿主认那条 400，剪枝、压缩后
* 重发）；报小了则是每一种会话都被提前压缩，且用户完全无从察觉。
* @param meta - 已确认是普通对象的 `metadata`。
* @returns 上下文窗口；三个字段里都没有正数时为 `undefined`（保持「未公布」，不编数字）。
*/
function capacityOf(meta) {
	if (meta === void 0) return void 0;
	let best;
	for (const value of [
		meta.context_limit,
		meta.context_budget,
		meta.contextWindow
	]) {
		const candidate = positiveNumber$1(value);
		if (candidate !== void 0 && (best === void 0 || candidate > best)) best = candidate;
	}
	return best;
}
/**
* 从一份负载里取出模型数组。
*
* 线上是 `{ object: "list", data: [...] }`；网关的其它端点与本地缓存可能给
* `{ models: [...] }`（与另两家同一份容错），两种都认。
* @param payload - 目录负载。
* @returns 待解析的原始行；形状不认识时为空数组。
*/
function rowsOf(payload) {
	if (Array.isArray(payload.data)) return payload.data;
	if (Array.isArray(payload.models)) return payload.models;
	return [];
}
/**
* 读出一行的输入模态。
*
* **opendesign 把能力放在嵌套的 `architecture` 里**（2026-10-20 用真实目录实测）：
*
* ```json
* "architecture": { "input_modalities": ["text","image"], "output_modalities": ["text"] }
* ```
*
* 顶层**没有** `modalities` / `image` 字段。只认顶层的旧实现因此把所有模型都读成
* 「仅文本」—— 包括上游明确声明支持图片的 `deepseek-v4.1-flash`（`[text,image]`）、
* `deepseek-v4-flash-vision-exp`、`kimi-k2.7-code` 等，宿主的图片按钮就永远不出现。
*
* 取值优先级：顶层 `modalities` / `image`（若有）> `architecture.input_modalities`。
* `video` / `audio` / `file` 这类**不映射**到宿主的模态判定：宿主的 `ModelModality` 只有
* 文本与图片两档，把 `file` 也算成图片会让「能读附件」的模型误显示为能读图。
* @param row - 一行原始目录数据。
* @returns 至少含 `"text"` 的模态列表。
*/
function inputModalitiesOf(row) {
	const declared = row.modalities;
	const fromList = Array.isArray(declared) && declared.includes("image");
	const inputs = (isRecord$6(row.architecture) ? row.architecture : void 0)?.input_modalities;
	const fromArchitecture = Array.isArray(inputs) && inputs.includes("image");
	if (fromList || fromArchitecture || row.image === true) return ["text", "image"];
	return ["text"];
}
/**
* 读出一行声明的推理档位。
*
* 只信负载自己声明的档位（`efforts` / `supported_efforts` / `reasoning_efforts`）：未声明
* 就是**未知**，不猜（适配器随之不向宿主声明档位）。
* @param row - 一行原始目录数据。
* @returns 档位 id（按负载顺序）；未声明时为空数组。
*/
function effortsOf(row) {
	const declared = row.efforts ?? row.supported_efforts ?? row.reasoning_efforts;
	if (!Array.isArray(declared)) return [];
	return declared.filter((item) => typeof item === "string" && item !== "");
}
/**
* 解析一份 Open Design 目录负载。
*
* 有效的行只要有非空 `id`：OpenAI 形状的 `/v1/models` 常常**不带展示名**（线上就是
* `{ id, object, created, owned_by }`），照搬另两家「缺 name 就忽略」会把整份目录丢光；
* 缺 `name` 时按 `name = id` 收下，页面本来也是这么兜底的。
* `contextWindow` / `maxTokens` 缺失时**不写**该字段，让「未公布」与「公布为 0」在数据上可区分。
*
* 展示名与另两家同一套：由 id 派生（{@link assignUniqueNames}）。负载给的 `name` 与 id
* 不同时仍然优先 —— 这家哪天开始公布真名就以它为准，那是更新的真相；但它必须与另两家
* 的写法一致才用得上（`name === id` 的回显照旧走规则）。
* @param payload - 已解析的响应正文（形状不可信）。
* @returns 可用条目与被忽略的行数。
*/
function parseCatalog(payload) {
	if (!isRecord$6(payload)) return {
		entries: [],
		ignored: 0
	};
	const rows = rowsOf(payload);
	const entries = [];
	/** 每行声明的 name（可能缺省）；与 id 相同视为「没公布」。 */
	const declaredNames = [];
	let ignored = 0;
	for (const raw of rows) {
		if (!isRecord$6(raw)) {
			ignored += 1;
			continue;
		}
		const id = stringValue$4(raw.id);
		if (id === void 0) {
			ignored += 1;
			continue;
		}
		const declared = stringValue$4(raw.name);
		declaredNames.push(declared !== void 0 && declared !== id ? declared : void 0);
		const meta = isRecord$6(raw.metadata) ? raw.metadata : void 0;
		const contextWindow = positiveNumber$1(raw.context_length ?? raw.contextWindow) ?? capacityOf(meta);
		const maxTokens = positiveNumber$1(raw.max_output_tokens ?? raw.maxTokens ?? raw.publishedMaxTokens ?? meta?.output_budget ?? meta?.max_output_tokens);
		const efforts = effortsOf(raw);
		entries.push({
			id,
			...contextWindow === void 0 ? {} : { contextWindow },
			...maxTokens === void 0 ? {} : { maxTokens },
			...efforts.length === 0 ? {} : { efforts },
			/**
			* **实测表修正目录声明**（2026-11-09）。
			*
			* 网关的 `architecture.input_modalities` 会过时：`deepseek-v4.1-flash-eco`
			* 与 `deepseek-v4-flash` 都写着 `["text"]`，但真机实测能准确读出图里的数字
			* （三张图全对，`prompt_tokens` 39 → 241 说明图片真的被编码进了上下文）。
			* 见 `./vision` 的说明与判据。
			*/
			inputModalities: measuredModalities(id, inputModalitiesOf(raw))
		});
	}
	const generated = assignUniqueNames(entries.map((entry) => entry.id));
	return {
		entries: entries.map((entry, index) => ({
			...entry,
			name: declaredNames[index] ?? generated[index] ?? officialModelName(entry.id) ?? entry.id
		})),
		ignored
	};
}
//#endregion
//#region src/vendors/opendesign/efforts.ts
/**
* Open Design 的推理档位：**逐模型实测表优先，模型族兜底**。
*
* 为什么需要这份表：`GET /v1/models` 走 OpenAI 目录形状（`{ id, object, created, owned_by,
* metadata, architecture }`），**不公布档位**。而宿主的思考强度选择器完全由
* `resolveModel().reasoning.effects` 驱动 —— 不声明就等于这家没有档位可选。
*
* 为什么能"实测"：这个网关对**不认识的档位**会回 400，而且正文直接把该模型的白名单念出来
* （`use one of none, minimal, low, medium, high, xhigh, ultra, max` /
* `expected one of "max"|"xhigh"|…`）。2026-10-18 用本机登录产物对每个可用模型各打一次
* `reasoning_effort: __probe__`，把网关自己说的白名单抄成了 {@link MEASURED_EFFORTS}。
* 这份表比推断可靠得多 —— 之前按族给的 `low/high` 漏掉了 DeepSeek 的 `max`（实际情况：
* 「opendesign 的 DeepSeek 不能设置 max 思考吗？」），而实测它支持到 8 档。
*
* 纪律：
* 1. 表里有的模型**只用表**（网关亲口说的）；
* 2. 表里没有的按模型族兜底（顺序即选择器顺序，由弱到强）；
* 3. 族也认不出就**不声明**：猜一组档位换来的是发出去就被拒的请求，比「没有档位可选」更糟；
* 4. 目录哪天自己公布档位（`efforts` / `supported_efforts` / `reasoning_efforts`）就以目录为准。
* @module dsh-llm-account/src/vendors/opendesign/efforts
*/
/**
* DeepSeek 的官方档位：`low / high / max`。**没有 `off`。**
*
* 依据 <https://api-docs.deepseek.com/zh-cn/guides/thinking_mode>：OpenAI 格式的
* `reasoning_effort` 与 Anthropic 格式的 `output_config.effort` 都只接受这三档。
* 关闭思考是**另一个字段**（OpenAI 格式 `thinking.type: "disabled"`，Anthropic 格式
* `reasoning.effort: "none"`），不是 `reasoning_effort` 的取值。
*
* 2026-11-06 修：这里原本写的是 `off / low / high / max`。`off` 五家官方文档都没有，
* 是本文件自造的 —— 发出去必然被网关 400，然后靠下面的降档兜底重发，白多一轮往返。
*/
const DEEPSEEK_TIERS = [
	"low",
	"high",
	"max"
];
/**
* Claude：官方 `low / medium / high / max`。
*
* 注意 `xhigh` 不是 Anthropic 的值（那是 OpenAI 的），旧表把它当通用档摆给了 Claude。
*/
const CLAUDE_TIERS = [
	"low",
	"medium",
	"high",
	"max"
];
/**
* GPT 推理模型：官方枚举 `none / minimal / low / medium / high / xhigh / max`。
*
* 依据 OpenAI 官方 SDK 的 `ReasoningEffort`（`none` 仅 gpt-5.1 起、`xhigh` 仅
* gpt-5.1-codex-max 之后）。具体模型支持哪些由网关校验，被拒时下面会自动降一档。
*/
const GPT_TIERS = [
	"none",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max"
];
/** GLM 只认三档（网关原文：`use one of low, high, max`；官方文档同）。 */
const GLM_TIERS = [
	"low",
	"high",
	"max"
];
/**
* Kimi：k3.1 起官方 `low / high / max`（默认 `max`）。
*
* `kimi-k2.7-code` 单独一档 —— **实测（2026-11-06 现场）它认 `low` / `high`，`max` 报 400**。
* 官方文档说那款「不收 `reasoning_effort`」，但这个网关确实收，而且思考量随档位变化
* （low→84、high→102 推理 token）。曾经按官方文档把它声明成空数组，等于把一个能用
* 的功能藏掉，已按实测改回 `low / high`。
*/
const KIMI_TIERS = [
	"low",
	"high",
	"max"
];
/** `kimi-k2.7-code`：实测只到 `high`（`max` → 400）。 */
const KIMI_CODE_TIERS = ["low", "high"];
/**
* 未实测族（gemini / grok / qwen / mimo / hy）的保守集。
*
* 只放**各家官方都认**的三档：Gemini 用 `thinking_level`、Grok/Qwen 口径各不相同，
* 没有一家把 `xhigh` / `ultra` 写进官方文档 —— 猜一个上去就是把用户的档位选择变成 400。
*/
const GENERIC_TIERS = [
	"low",
	"medium",
	"high"
];
/**
* 网关实测的逐模型白名单（2026-10-18，账号可用的 12 个模型全部覆盖）。
*
* 键是小写 id（比对时统一小写）；值按由弱到强排列，选择器直接用这个顺序。
*/
const MEASURED_EFFORTS = {
	"claude-haiku-5.5": CLAUDE_TIERS,
	"deepseek-v4-flash": DEEPSEEK_TIERS,
	"deepseek-v4-flash-vision-exp": DEEPSEEK_TIERS,
	"deepseek-v4-pro": DEEPSEEK_TIERS,
	"deepseek-v4.1-flash": DEEPSEEK_TIERS,
	"glm-5.3-flash": GLM_TIERS,
	"glm-5.3-flashx": GLM_TIERS,
	"gpt-6-luna": GPT_TIERS,
	"hy4-preview": GENERIC_TIERS,
	"kimi-k2.7-code": KIMI_CODE_TIERS,
	"mimo-v2.6-flash": GENERIC_TIERS,
	"mimo-v2.6-pro": GENERIC_TIERS
};
/** 模型族 → 档位。顺序即优先级，命中即停（只对**表里没有**的模型生效）。 */
const FAMILIES = [
	{
		pattern: /(?:^|[/_-])(?:claude|anthropic)(?:[/_-]|$)/i,
		efforts: CLAUDE_TIERS
	},
	{
		pattern: /(?:^|[/_-])deepseek(?:[/_-]|$)/i,
		efforts: DEEPSEEK_TIERS
	},
	{
		pattern: /(?:^|[/_-])(?:glm|z-ai|zai)(?:[/_-]|$)/i,
		efforts: GLM_TIERS
	},
	{
		pattern: /(?:^|[/_-])(?:kimi|moonshot)(?:[/_-]|$)/i,
		efforts: KIMI_TIERS
	},
	{
		pattern: /(?:^|[/_-])(?:gpt-?[5-9]|o[1-9](?:$|[/_-]))/i,
		efforts: GPT_TIERS
	},
	{
		pattern: /(?:^|[/_-])gemini(?:[/_-]|$)/i,
		efforts: GENERIC_TIERS
	},
	{
		pattern: /(?:^|[/_-])grok(?:[/_-]|$)/i,
		efforts: GENERIC_TIERS
	},
	{
		pattern: /(?:^|[/_-])qwen(?:[/_-]|\d)/i,
		efforts: GENERIC_TIERS
	},
	{
		pattern: /(?:^|[/_-])(?:mimo|hy\d)(?:[/_-]|\d)/i,
		efforts: GENERIC_TIERS
	}
];
/**
* 查一个模型在**没有目录声明**时的可选档位。
* @param model - 模型 id。
* @returns 档位列表；既不在实测表里、族也认不出时为空数组（不声明）。
*/
function familyEfforts(model) {
	const measured = MEASURED_EFFORTS[model.trim().toLowerCase()];
	if (measured !== void 0) return measured;
	for (const family of FAMILIES) if (family.pattern.test(model)) return family.efforts;
	return [];
}
/**
* 一个模型最终声明的档位：目录声明优先，其次是实测表 / 模型族兜底。
* @param model - 模型 id。
* @param declared - 目录里声明的档位（可为空/缺省）。
* @returns 档位列表；都认不出时为空数组。
*/
function effortsFor(model, declared) {
	if (declared !== void 0 && declared.length > 0) return declared;
	return familyEfforts(model);
}
/**
* 档位强弱顺序（用于「网关拒绝时降一档」）。
*
* `off` **不是任何一家的官方取值**，只在 2026-11-06 之前被本插件写进过设置。它留在这里
* 的唯一用途是让那种旧值还能被算出「最弱」从而降档，绝不参与声明（见 `DEEPSEEK_TIERS`）。
*/
const STRENGTH_ORDER = [
	"off",
	"none",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"ultra",
	"max"
];
/**
* 从网关的 400 正文里读出它认的档位白名单。
*
* 这个网关两种口吻都出现过：
* - `[code=invalid_request_error] reasoning effort is unsupported for deepseek-v4-pro; use one of none, minimal, …`
* - `[code=upstream_error] reasoning_effort: Invalid option: expected one of "max"|"xhigh"|…`
* @param body - 已解析的错误正文（对象或原始文本）。
* @returns 白名单（可能为空）。
*/
function allowedEffortsIn(body) {
	const text = typeof body === "string" ? body : JSON.stringify(body ?? "");
	const after = text.includes("use one of") ? text.slice(text.indexOf("use one of") + 10) : text.includes("expected one of") ? text.slice(text.indexOf("expected one of") + 15) : "";
	if (after === "") return [];
	const found = after.match(/[a-z]+/gi) ?? [];
	const allowed = [];
	for (const token of found) {
		const value = token.toLowerCase();
		if (!STRENGTH_ORDER.includes(value)) {
			if (allowed.length > 0) break;
			continue;
		}
		if (!allowed.includes(value)) allowed.push(value);
	}
	return allowed;
}
/**
* 网关拒绝了某个档位时，挑一个**比它更强、且被允许**的档位（升档）。
*
* ## 为什么是升档而不是降档
*
* 原来的策略是「降一档」：选不高于请求值的最强档位。实测下来这会把用户的意图
* **悄悄削弱** —— 用户点 `xhigh`，网关只认到 `high`，于是这次请求的思考量比预期少。
* 升档则相反：宁可多想一点，也不要比用户要的少。
*
* 这是**有意的方向性偏置**：推理档位调高的代价是多花 token，调低的代价是答案质量下降，
* 而用户选择高档次本身就是在表达「我愿意为质量付钱」。
*
* ## 没有更强的档位时
*
* 返回 `undefined`，由调用方**去掉字段**重发 —— 也就是交回厂商默认。
* 不退回一个更弱的显式档位：那正是要避免的静默降档。
* @param requested - 用户/宿主选的档位。
* @param allowed - 网关白名单。
* @returns 更强的可用档位；没有更强项（或白名单为空）时为 `undefined`。
*/
function upgradeAllowedEffort(requested, allowed) {
	const wanted = STRENGTH_ORDER.indexOf(requested.toLowerCase());
	const usable = allowed.map((value) => ({
		value,
		rank: STRENGTH_ORDER.indexOf(value)
	})).filter((entry) => entry.rank >= 0).sort((left, right) => left.rank - right.rank);
	if (usable.length === 0) return void 0;
	if (wanted < 0) return usable[usable.length - 1].value;
	return usable.find((entry) => entry.rank > wanted)?.value;
}
//#endregion
//#region src/vendors/opendesign/failures.ts
/**
* Open Design 网关原始失败 → 统一失败分类。
*
* 本模块是纯函数：只读入 HTTP 状态与已解析的错误正文，产出一个 {@link Rejection}；
* 不做 I/O、不持有状态、不认识账号。分类口径来自厂商事实（`2026-10-18-opendesign-plan.md` §0）：
*
* - **401 = 登录过期**（凭据问题，换账号有意义 → `invalid-credential`）；
* - **402 = 上游拒绝**，**不是**密钥过期：绝不归因成凭据失效，按账号级不可用处置
*   （`unavailable`，有冷却窗口、可被后续请求换号）；
* - 403 = 权限/地域闸门（`unavailable`）；404 = 模型不存在（请求级，不换号）；
* - 429 = 限流；408/504 与 5xx = 服务端瞬时（`server`，不进拒绝表）；
* - 400/413/422 = 请求本身被拒（请求级，换账号没有意义）。
*
* 结构化词表（`error.type` / `error.code` 归一化后比对）优先于状态回落 —— 顺序即优先级，
* 与两个既有厂商的分类器同一形状。词表全不命中时才看 HTTP 状态；没有状态（`status <= 0`，
* 流中途事件或传输失败）时先看文案是否点名配额/凭据，再按文案表归类，
* **认不出来就返回 `undefined`**：确定性的流内终态既不换账号重放，也不该被宿主当瞬时故障重试。
* @module dsh-llm-account/src/vendors/opendesign/failures
*/
/** 结构化词表：`error.type` / `error.code` 归一化后逐项比对。 */
const UNKNOWN_MODEL_TYPES = /* @__PURE__ */ new Set([
	"modelerror",
	"modelnotfound",
	"unknownmodel",
	"invalidmodel"
]);
/** 额度用尽（OpenAI 系网关的两种常见拼法 + 余额不足）。 */
const QUOTA_TYPES = /* @__PURE__ */ new Set([
	"insufficientquota",
	"quotaexceeded",
	"insufficientcredits",
	"creditsexhausted",
	"outofcredits",
	"insufficientbalance",
	"nobalance"
]);
/** 密钥/登录失效（401 的结构化写法）。 */
const INVALID_CREDENTIAL_TYPES = /* @__PURE__ */ new Set([
	"autherror",
	"authenticationerror",
	"invalidapikey",
	"invalidkey",
	"expiredtoken",
	"tokenexpired",
	"loginrequired",
	"unauthenticated"
]);
/** 上游拒绝 / 地域 / 权限闸门：同一账号换 key 也过不去，归 `unavailable`。 */
const UNAVAILABLE_TYPES = /* @__PURE__ */ new Set([
	"upstreamerror",
	"upstreamfailure",
	"upstreamrefusal",
	"regionerror",
	"datapolicyerror",
	"permissionerror",
	"permissiondenied",
	"accountdisabled",
	"accountsuspended"
]);
/** 限流。 */
const RATE_LIMIT_TYPES = /* @__PURE__ */ new Set([
	"ratelimiterror",
	"ratelimitexceeded",
	"toomanyrequests"
]);
/** 401 文案里点名登录/密钥失效。 */
const INVALID_KEY_PROSE = /(?:invalid|incorrect|expired|revoked)[ _-]?(?:api[ _-]?)?key|invalid credential|login (?:has )?expired|token (?:has )?expired|not (?:logged|signed) in/i;
/**
* 没有 HTTP 状态时的文案判据。这张表存在的理由与其它厂商一致：**「认不出来」不等于
* 「网络抖动」** —— 只有文案真的像传输问题（`network` / `connection` / `socket` / `fetch` /
* `ECONN*` / `premature close` / 流提前结束…）才当瞬时故障；认不出来的确定性命终态返回
* `undefined`，既不换账号重放、也不该被宿主重试。
*/
const IN_BAND_RULES = [
	{
		pattern: /\b401\b|unauthori[sz]ed/i,
		kind: "invalid-credential"
	},
	{
		pattern: /\b40[23]\b|forbidden|upstream (?:refused|rejected)/i,
		kind: "unavailable"
	},
	{
		pattern: /\b429\b|rate.?limit/i,
		kind: "rate-limit"
	},
	{
		pattern: /\b413\b|failed to buffer the request body:\s*length limit exceeded|payload too large|request body too large/i,
		kind: void 0
	},
	{
		pattern: /\b400\b|invalid.?request/i,
		kind: void 0
	},
	{
		pattern: /\b5\d\d\b/,
		kind: "server"
	},
	{
		pattern: /\btime(?:d)?\s*out\b|timeout/i,
		kind: "network"
	},
	{
		pattern: /stream ended (?:before|without)\b/i,
		kind: "network"
	},
	{
		pattern: /\b(?:network|connection|socket|fetch)\b|\bECONN[A-Z]+\b/i,
		kind: "network"
	},
	{
		pattern: /\b(?:other side closed|HTTP2 request did not get a response|WebSocket closed unexpectedly)\b/i,
		kind: "network"
	},
	{
		pattern: /\bterminated\b|premature close/i,
		kind: "network"
	}
];
/** 判定一个值是否为「普通对象」（排除 `null` 与数组）。 */
function isRecord$5(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 读取非空字符串字段。 */
function stringValue$3(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/**
* 归一化一份错误正文。
* @param body - 已解析的正文，或原始文本。
* @returns 诊断字段与归一化词表。
*/
function readGatewayError(body) {
	let parsed = body;
	if (typeof body === "string") try {
		parsed = JSON.parse(body);
	} catch {
		parsed = void 0;
	}
	const root = isRecord$5(parsed) ? parsed : void 0;
	const source = (root !== void 0 && isRecord$5(root.error) ? root.error : void 0) ?? root;
	if (source === void 0) return { types: [] };
	const type = stringValue$3(source.type);
	const code = stringValue$3(source.code);
	const message = stringValue$3(source.message);
	const types = [type, code].filter((value) => value !== void 0).map((value) => value.replace(/[^a-z0-9]/gi, "").toLowerCase());
	return {
		...type === void 0 ? {} : { type },
		...code === void 0 ? {} : { code },
		...message === void 0 ? {} : { message },
		types
	};
}
/** 原始正文的文本形态（类型词表全不命中时，状态回落与文案匹配都在它上面做）。 */
function rawTextOf(body) {
	if (typeof body === "string") return body;
	if (body === void 0 || body === null) return "";
	try {
		return JSON.stringify(body) ?? "";
	} catch {
		return "";
	}
}
/**
* Open Design 状态/正文 → 统一失败分类。
*
* 口径（顺序即优先级）：
* - 词表命中模型不存在 → `undefined`：请求级，换账号没有意义；
* - 词表命中 {@link QUOTA_TYPES} → `quota`；{@link INVALID_CREDENTIAL_TYPES} → `invalid-credential`；
*   {@link UNAVAILABLE_TYPES} → `unavailable`；{@link RATE_LIMIT_TYPES} → `rate-limit`；
* - 未拿到响应（`status <= 0`）→ 先看文案是否点名配额/密钥失效，再按 {@link IN_BAND_RULES}
*   归入限流 / 5xx / 超时 / 传输；**认不出来就返回 `undefined`**；
* - 401/402/403/429 且文案像配额用尽 → `quota`；
* - 401 → `invalid-credential`（厂商事实：401 = 登录过期）；
* - 402/403 → `unavailable`（**402 是上游拒绝，不是密钥过期**）；
* - 404 → `undefined`；429 → `rate-limit`；
* - 408/504 与 5xx → `server`（瞬时，不污染账号状态）；
* - 400/413/422 → `undefined`（请求本身被拒）；其余 → `undefined`。
* @param status - HTTP 状态码；`0` 表示没拿到响应（流中途事件或传输失败）。
* @param body - 已解析的响应正文，或原始文本。
* @returns 账号级失败分类；请求级（不可轮换）拒绝时为 `undefined`。
*/
function classifyOpenDesignFailure(status, body) {
	const parsed = readGatewayError(body);
	const rawText = rawTextOf(body);
	const message = parsed.message ?? rawText;
	const has = (set) => parsed.types.some((type) => set.has(type));
	if (has(UNKNOWN_MODEL_TYPES)) return;
	if (has(QUOTA_TYPES)) return rejection("quota", `Open Design 拒绝了本次请求（${parsed.type ?? parsed.code ?? "quota"}）：该账号的额度已用尽`);
	if (has(INVALID_CREDENTIAL_TYPES)) return rejection("invalid-credential", "Open Design 返回鉴权失败：该账号的登录已过期，请重新登录或更换密钥");
	if (has(UNAVAILABLE_TYPES)) return rejection("unavailable", `Open Design 拒绝了本次请求（${parsed.type ?? parsed.code ?? "upstream"}）：上游拒绝了这次请求`);
	if (has(RATE_LIMIT_TYPES)) return rejection("rate-limit", "Open Design 返回限流：当前账号被限流，未公布重置时间，按短冷却处理");
	if (status <= 0) {
		if (isQuotaExceededError(message)) return rejection("quota", `Open Design 请求失败：${message}`);
		if (INVALID_KEY_PROSE.test(message)) return rejection("invalid-credential", `Open Design 请求失败：${message}`);
		const rule = IN_BAND_RULES.find((entry) => entry.pattern.test(message));
		if (rule === void 0) return;
		if (rule.kind === void 0) return void 0;
		if (rule.kind === "network") return rejection("network", `Open Design 请求未获得响应：${message === "" ? "连接失败（网络或代理问题）" : message}，已按瞬时故障处理`);
		return rejection(rule.kind, `Open Design 流内失败（${rule.kind}）：${message}`);
	}
	if ([
		401,
		402,
		403,
		429
	].includes(status) && isQuotaExceededError(message)) return rejection("quota", `Open Design 返回 HTTP ${status}：该账号的额度已用尽`);
	if (status === 401) return rejection("invalid-credential", "Open Design 返回 401：该账号的登录已过期，请重新登录或更换密钥");
	if (status === 402 || status === 403) return rejection("unavailable", `Open Design 返回 HTTP ${status}：上游拒绝了这次请求（不是密钥过期）`);
	if (status === 404) return;
	if (status === 429) return rejection("rate-limit", "Open Design 返回 429：当前账号被限流，未公布重置时间，按短冷却处理");
	if (status === 408 || status === 504 || status >= 500) return rejection("server", `Open Design 上游暂时无法完成请求（HTTP ${status}），已按瞬时故障处理`);
	if (status === 400 || status === 413 || status === 422) return;
}
/** 分类到宿主错误码的映射（与另两家适配器共用一套词汇表）。 */
const FAILURE_CODES = {
	quota: "QUOTA",
	"rate-limit": "RATE_LIMIT",
	"invalid-credential": "INVALID_CREDENTIAL",
	unavailable: "PROVIDER_HTTP_ERROR",
	server: "SERVER",
	network: "TRANSPORT"
};
/**
* 把一次拒绝翻译成宿主认识的 `LlmError`（保留原始 HTTP 状态与 cause）。
* @param value - 已分类的拒绝。
* @param status - 观察到的 HTTP 状态；未拿到响应时省略。
* @param cause - 原始异常（诊断用）。
* @returns 带稳定 `code` 的宿主错误。
*/
function openDesignLlmError(value, status, cause) {
	const options = {
		...status !== void 0 && status > 0 ? { status } : {},
		...cause === void 0 ? {} : { cause }
	};
	return new LlmError(value.message, FAILURE_CODES[value.kind], options);
}
//#endregion
//#region src/core/wire-limit.ts
/**
* 窗口起点的量化块大小（单位：**组**）。
*
* 取 64 组的理由：一次典型回合产生 1～3 组，所以窗口起点大约每 20～60 个回合才挪一次；
* 其余回合的请求退化成「在末尾追加」，前缀缓存能整段命中。
*
* 块太小（比如 8）会频繁挪动，缓存收益不明显；块太大则在跳变那一轮丢得过多。
*/
const DROP_BLOCK_GROUPS = 64;
/**
* 判断一条投影后的消息是不是「工具调用」的开头。
* @param message - 投影后的消息。
* @returns 是否带 `tool_calls`。
*/
function isToolCallMessage(message) {
	return message.role === "assistant" && Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
}
/**
* 把消息切成**不可分割的组**：一条工具调用 + 紧随其后的工具结果算一组。
*
* 为什么要成组：OpenAI 形状要求每个 `assistant.tool_calls[].id` 都有对应的
* `role: "tool"` 消息。只丢掉其中一半会让请求本身非法 —— 那比超限更难查。
* @param messages - 投影后的消息。
* @returns 组列表（组内顺序与输入一致）。
*/
function groupsOf(messages) {
	const groups = [];
	let index = 0;
	while (index < messages.length) {
		const head = messages[index];
		if (head === void 0) break;
		const group = [head];
		index += 1;
		if (isToolCallMessage(head)) while (index < messages.length) {
			const next = messages[index];
			if (next === void 0 || next.role !== "tool") break;
			group.push(next);
			index += 1;
		}
		groups.push(group);
	}
	return groups;
}
/**
* 无法在 `limit` 内合法裁剪。
*
* 什么情况下会抛：
*
* - `system` 段本身就已经占满 `limit`（丢掉 system 等于换了个助手，那是更大的破坏）；
* - 只剩一个**不可分割的工具调用组**比预算还大（拆开会让请求非法，见 {@link groupsOf}）。
*
* 为什么抛而不是「尽力而为」：上一版为了保住最后一组会**超出 limit**（F16），
* 而超限的结果就是网关 400 —— 用户拿到的是「Open Design stream error」，既看不懂
* 也不知道该怎么办。明确抛错至少能让调用方给出「这次请求太大」这种可行动的提示。
*
* **绝不发送已知超过硬上限的请求**是这里的第一原则。
*/
var WireLimitExceededError = class extends Error {
	limit;
	irreducible;
	/**
	* @param limit - 硬上限。
	* @param irreducible - 无法再压缩的条数（system 段 + 最后一组）。
	*/
	constructor(limit, irreducible) {
		super(`cannot trim the request to ${limit} messages: the irreducible part (system messages + the last tool-call group) already takes ${irreducible}`);
		this.limit = limit;
		this.irreducible = irreducible;
		this.name = "WireLimitExceededError";
	}
};
/**
* 把投影后的消息裁到条数上限以内。
*
* ## `limit` 是**严格**不变量（2026-11-05 外部审查 F16）
*
* 上一版有两个漏洞，都能让输出超过 `limit`：
*
* 1. `Math.max(1, limit - system.length - 1)` —— system 段占满预算时仍强行保一条；
* 2. 「最后一组比预算大就整组保留」—— 那组 4 条、预算 2 条时输出就是 `limit + 2`。
*
* 两个都源于同一句错误的自我安慰：「宁可略微超限也要保住这一轮的输入」。
* 但超限的**实际后果**是网关 400、整轮失败 —— 比“这次输入太大”糟得多。
*
* 现在：能裁就裁到 `limit` 以内；裁不到就抛 {@link WireLimitExceededError}，
* 由调用方给出可行动的提示。**不发送已知会被拒绝的请求。**
* @param messages - 投影后的完整消息（含 system）。
* @param limit - 允许的最大条数；非正数/非有限值表示不限制。
* @param makeNotice - 生成「历史已省略」提示（各家把它造成自己的消息形状）。
* @returns 裁剪结论。
* @throws {@link WireLimitExceededError} 无法在 `limit` 内合法裁剪时。
*/
function trimWireMessages(messages, limit, makeNotice) {
	if (limit === void 0 || !Number.isFinite(limit) || limit <= 0 || messages.length <= limit) return {
		messages: [...messages],
		dropped: 0,
		noticeInserted: false
	};
	let head = 0;
	while (head < messages.length && messages[head]?.role === "system") head += 1;
	const system = messages.slice(0, head);
	const groups = groupsOf(messages.slice(head));
	/**
	* 只有一组、且它自己就装不下剩余预算 → 无解。
	*
	* 这一组的最后一条是本轮的用户输入（丢了等于空请求），而整组又不可拆 ——
	* 两条路都通向失败，所以如实报出来。
	*
	* **预算里不再给提示留一格**：提示会并进第一条 system（见下方 `notice` 的说明），
	* 而 system 段本来就整段保留。没有 system 时才需要自建一条 —— 那一种情形由
	* `budget` 的 `head0 === undefined` 分支处理。
	*/
	const lastGroup = groups.at(-1);
	const noticeSlot = system.length === 0 ? 1 : 0;
	if (system.length >= limit || groups.length === 1 && lastGroup !== void 0 && system.length + lastGroup.length + noticeSlot > limit) throw new WireLimitExceededError(limit, system.length + (lastGroup?.length ?? 0) + noticeSlot);
	const budget = limit - system.length - noticeSlot;
	if (budget <= 0) throw new WireLimitExceededError(limit, system.length + noticeSlot);
	const kept = [];
	let used = 0;
	for (let index = groups.length - 1; index >= 0; index -= 1) {
		const group = groups[index];
		if (group === void 0) continue;
		if (used + group.length > budget) break;
		kept.unshift(group);
		used += group.length;
	}
	if (kept.length === 0) throw new WireLimitExceededError(limit, system.length + (lastGroup?.length ?? 0) + noticeSlot);
	/**
	* ## 窗口起点必须**量化**，否则每轮都换前缀（2026-11-06，缓存命中率暴跌）
	*
	* 上一版取的是「正好装得下的最近 N 组」。问题是：每多一轮对话，`groups` 就长一条，
	* 于是窗口起点**每轮都往后挪一格** —— 而前缀缓存（prompt caching）比的是
	* **从头开始连续相同**的 token。起点一挪，第二条消息就跟上一轮不一样，命中率直接归零。
	*
	* 更隐蔽的是提示文案里的 `${dropped}` 条数也每轮在变，而它被并进**第一条 system** ——
	* 那条消息位于请求最开头，于是连「system 能命中」这点残羹都没了。实测连续两轮的
	* 公共前缀是 **0 条（0.0%）**，肉眼还看不出差别（前 70 个字符完全一样）。
	*
	* 现在把「丢弃多少组」向上量化到 `DROP_BLOCK_GROUPS` 的整数倍：窗口起点在一个块内
	* **保持不动**，请求就退化成「在末尾追加」—— 这才是缓存友好的形状。每积满一个块才
	* 跳一次，跳的那一轮会全量失效，其余轮次正常命中。
	*
	* 向上取整（丢得更多、留得更少）保证仍然落在预算内，绝不会因为量化而超限。
	*/
	const rawStart = groups.length - kept.length;
	const aligned = Math.ceil(rawStart / DROP_BLOCK_GROUPS) * DROP_BLOCK_GROUPS;
	/**
	* 取整结果越界时**退回原始起点**。
	*
	* 短请求（组数不到一个块）里 `aligned` 会大于 `groups.length - 1`，硬取整就只剩最后
	* 一组 —— 那会把「工具调用 + 结果」这一整组之外的上下文全丢掉，甚至留下一个孤立的
	* user 消息。这类请求本来也短，缓存收益可以放弃，**正确性优先**。
	*/
	const start = aligned <= groups.length - 1 ? aligned : rawStart;
	const windowed = groups.slice(start);
	const usedFinal = windowed.reduce((sum, group) => sum + group.length, 0);
	const dropped = messages.length - system.length - usedFinal;
	/**
	* ## 提示必须**并进第一条 system**，不能自造第二条（自审发现）
	*
	* 原实现把提示当成一条**独立的 system 消息**插在 system 段之后。实测出站序列是
	* `["system","system","user",…]` —— 两个问题：
	*
	* 1. 多数网关（含 OpenAI 官方）只在开头读**一条** system，或要求 system 必须全部
	*    在开头连续出现；第二条位于历史之前的过渡位置，行为未定义；
	* 2. 更要紧的是**提示可能被静默忽略** —— 那么「不要假设你读过被省略的内容」这句
	*    就白写了，模型会以为自己看到了完整历史。这正是当初写这条提示要防的事。
	*
	* 现在：有 system 就把提示追加到**第一条**的内容尾部（保持一条 system）；
	* 没有 system 才自造一条放开头。
	*
	* 这样也顺带省下一格预算（提示不再单独占位），见 `budget` 的计算。
	*/
	const notice = makeNotice(dropped);
	const head0 = system[0];
	return {
		messages: head0 === void 0 ? [notice, ...windowed.flat()] : [
			{
				...head0,
				content: mergeNoticeIntoContent(head0, notice)
			},
			...system.slice(1),
			...windowed.flat()
		],
		dropped,
		noticeInserted: true
	};
}
/**
* 把提示并进原 system 消息的 `content`。
*
* `content` 在两家 wire 形状里都是字符串（Open Design 的 system 是纯文本），但为了
* 不假设任何一家的形状，这里做保守处理：字符串就直接拼接，其它类型退化成
* 「保留原文 + 提示文本数组」。
* @param head - 第一条 system 消息。
* @param notice - 提示消息（它的 `content` 是提示正文）。
* @returns 新的 content 值。
*/
function mergeNoticeIntoContent(head, notice) {
	const base = head.content;
	const extra = notice.content;
	if (typeof base === "string" && typeof extra === "string") return base === "" ? extra : `${base}\n\n${extra}`;
	return [base, extra];
}
/**
* 「更早历史已省略」提示的正文。
*
* 必须**说清楚发生了什么**：模型要知道这不是用户说的话，且不能假装看过被省略的内容 ——
* 那正是 U07 「不能静默丢弃」的同一条要求。
* @param dropped - 被省略的条数。
* @returns 提示文本。
*/
function omittedHistoryNotice(dropped) {
	return `[更早的 ${dropped} 条历史消息已省略：本次请求超过了网关的消息条数上限，只能保留最近的部分。不要假设你读过被省略的内容；需要时请让用户重述。]`;
}
//#endregion
//#region src/vendors/opendesign/protocol.ts
/**
* Open Design 线协议：端点、请求头、请求体构造与 SSE 解码。
*
* **只有一条传输**：Chat Completions（OpenAI 形状，计划 §0 的线上事实）——
* `GET /models` 是 `{object:"list",data:[…]}`，`POST /chat/completions` 是标准的
* OpenAI 流式响应（工具调用同 OpenAI 形状，增量在 `delta.tool_calls` 里）。
*
* **为什么这是一份自带实现，而不是 import `../commandcode/protocol` 的导出件**（计划 §2.2
* 要求二选一并在报告里说明）：那个模块的 OpenAI 半边**没有导出**任何可复用的东西 ——
* `buildRequestBody` / `decodeStream` 虽然导出，但签名绑死了 `CommandCodeProtocol`
* （`"openai" | "messages" | "cli"`）与 Command Code 自己的端点路径（`/provider/v1/…`）、
* 错误文案（`Command Code stream error`）。要复用就必须改动别家厂商的模块（扩大导出面、
* 放宽协议参数），而工作纪律明确不允许改别家厂商的行为。所以这里按同一形状重写 OpenAI 半边：
* 端点常量、请求体构造、SSE 解码都只看 OpenAI 协议，去掉 Messages 与 CLI 传输。
*
* 本模块**只**做线协议：不认识账号、额度、设置，也不做时间预算（那是
* `src/core/transport.ts` 的 `runStream`）。
* @module dsh-llm-account/src/vendors/opendesign/protocol
*/
/** 推理网关默认基地址（计划 §1：`amr-link` 是运行时链路的入口）。 */
const DEFAULT_BASE_URL = "https://amr-link.open-design.ai/v1";
/**
* 出站 `messages[]` 的**协议层兜底上限**（2026-11-06 加固）。
*
* 与适配器里的 `DEFAULT_MAX_REQUEST_ITEMS` 是同一个数字，但**刻意各自定义**：
* 这一份的职责是「无论上游配置怎么坏，都不把已知会被拒的请求发出去」。
* 适配器那份的职责是「配置缺省时给一个合理默认」。
*
* 为什么需要两份：2026-11-06 的事故里，配置链路只要有一环把上限落成
* `0`/`undefined`，这一层就静默停止裁剪，而网关的条数上限照旧生效 ——
* 结果是整轮失败，连压缩自救的请求也一起被拒。
*
* **取值为什么是 1000**：它是目前已知最严的模型（`glm-5.3-flash`，第 1001 条即 400）
* 的实测上限。这一层拿不到模型 id 之外的上下文，所以只能取「对所有模型都安全」的值；
* 想放宽请走适配器的逐模型上限（`min(配置, 该模型上限)`），别动这里。
*/
const WIRE_ITEM_CAP = 2e5;
/** 目录端点路径（OpenAI 形状：基地址已含 `/v1`）。 */
const MODELS_PATH = "/models";
/** Chat Completions 端点路径。 */
const CHAT_COMPLETIONS_PATH = "/chat/completions";
/** 默认整请求 deadline（与另两家同一档：长回答允许跑满 5 分钟）。 */
const DEFAULT_REQUEST_TIMEOUT_MS = 3e5;
/** 默认流空闲看门狗（毫秒）。 */
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 3e5;
/** 默认输出上限（未指定 `maxTokens` 时的封顶）。 */
const DEFAULT_GENERATE_MAX_TOKENS = 131072;
/** 身份传输头：中间压缩会破坏 SSE 的逐字节时间语义。 */
const IDENTITY_ENCODING_HEADER = { "accept-encoding": "identity" };
/** 判定一个值是否为「普通对象」（排除 `null` 与数组）。 */
function isRecord$4(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 读取非空字符串。 */
function stringValue$2(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/** 读取有限数字。 */
function numberValue$2(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/** 去掉基地址末尾的斜杠（用户可能把 `/v1/` 写进来）。 */
function trimBase$1(base) {
	return base.replace(/\/+$/, "");
}
/** Chat Completions 端点（唯一一条传输）。 */
function generateEndpoint(base) {
	return `${trimBase$1(base)}${CHAT_COMPLETIONS_PATH}`;
}
/**
* 目录请求。
*
* **必须带 Authorization**：`GET /v1/models` 与推理是同一条 Bearer（2026-10-18 实测该网关
* 不带密钥直接回 `401 {"error":{"code":"missing_api_key"}}`）。计划 §0 早期写的是「目录是
* 公开的」，那条假设在本网关上不成立 —— 不带密钥的结果是**模型列表永远为空**。
* @param base - 网关基地址。
* @param key - 推理密钥（缺省时仍按无鉴权发，宿主没配账号时由端点自己报 401）。
* @returns URL 与请求头。
*/
function catalogRequest(base, key) {
	return {
		url: `${trimBase$1(base)}${MODELS_PATH}`,
		headers: {
			accept: "application/json",
			...IDENTITY_ENCODING_HEADER,
			...key === void 0 || key === "" ? {} : { Authorization: `Bearer ${key}` },
			...attributionHeaders()
		}
	};
}
/**
* 生成请求的头与 URL：`Content-Type` + 身份编码 + `Authorization: Bearer` +
* attribution + `Accept: text/event-stream`。
* @param input - 基地址、密钥与已序列化请求体。
* @returns 可直接交给 `fetch` 的 URL、请求头与请求体。
*/
function generateRequest(input) {
	return {
		url: generateEndpoint(input.base),
		headers: {
			"Content-Type": "application/json",
			...IDENTITY_ENCODING_HEADER,
			Authorization: `Bearer ${input.key}`,
			...attributionHeaders(),
			Accept: "text/event-stream"
		},
		body: input.body
	};
}
/** Project text and durable file handles; images are handled separately. */
function textOf(content, assistantImages = false) {
	const parts = [];
	for (const block of content) if (block.type === "text") parts.push(block.text);
	else if (block.type === "file") parts.push(fileBlockText(block));
	else if (assistantImages && block.type === "image") parts.push(assistantImageText(block));
	return parts.join("");
}
/**
* 把 user 消息的内容转成 OpenAI 形状。
*
* 文本 + 图片混排时用 **content 数组**（`[{type:"text"},{type:"image_url"}]`）；
* 只有文本时仍然发纯字符串 —— 那是绝大多数请求，也避免给所有上游塞一个数组。
*
* 图片按 `image_url` 发 data URL（OpenAI 兼容网关的通用形状）。**取不到字节的图片
* 会降级成文字占位**，绝不静默丢弃：用户至少能看到「这里本该有一张图」。
* @param content - 一条 user 消息的内容块。
* @param images - 已取到字节的图片，按 attachment id 索引。
* @returns OpenAI 形状的 `content`（字符串或内容数组）。
*/
function openAiUserContent(content, images) {
	if (!content.some((block) => block.type === "image")) return textOf(content);
	const parts = [];
	for (const block of content) {
		if (block.type === "text") {
			if (block.text !== "") parts.push({
				type: "text",
				text: block.text
			});
			continue;
		}
		if (block.type === "file") {
			parts.push({
				type: "text",
				text: fileBlockText(block)
			});
			continue;
		}
		if (block.type !== "image") continue;
		const id = block.attachment?.attachmentId;
		/**
		* **已卸载的图片发占位文本，不读字节**（2026-11-04 外部审查 U13）。
		*
		* `offloaded: true` 是宿主「这张图已从请求里卸载」的标记，契约要求发
		* 「命名图片及其只读路径」的占位。adapter 侧已不再收集它的字节，
		* 这里必须显式写占位 —— 否则会掉进下面的「未能发送」分支，语义也不对
		* （不是发送失败，是**有意不发送**）。
		*/
		if (block.offloaded === true) {
			parts.push({
				type: "text",
				text: `[图片已卸载：${typeof id === "string" ? id : "未知附件"}]`
			});
			continue;
		}
		const bytes = typeof id === "string" ? images?.get(id) : void 0;
		if (bytes === void 0) {
			parts.push({
				type: "text",
				text: `[图片未能发送：${typeof id === "string" ? id : "未知附件"}]`
			});
			continue;
		}
		parts.push({
			type: "image_url",
			image_url: { url: dataUrlOf(bytes) }
		});
	}
	return parts.length === 0 ? "" : parts;
}
/** 把编码后的字节拼成 data URL。 */
function dataUrlOf(image) {
	const base64 = Buffer.from(image.data).toString("base64");
	return `data:${image.mediaType};base64,${base64}`;
}
/** 把 `tool.parameters` 包成对象（宿主已保证它是对象）。 */
function toolSchema(parameters) {
	return {
		type: "object",
		properties: {},
		additionalProperties: true,
		...parameters
	};
}
/**
* Chat Completions 的 messages 数组（OpenAI 形状：user / assistant(+tool_calls) / tool）。
* @param messages - 宿主的请求消息。
* @param images - 可内联的图片字节。
* @returns 投影后的消息。
*/
function openAiMessages(messages, images) {
	const out = [];
	let toolImages = [];
	const flushToolImages = () => {
		if (toolImages.length > 0) out.push({
			role: "user",
			content: toolImages
		});
		toolImages = [];
	};
	for (const message of messages) {
		if (message.role === "system" || message.role === "developer") continue;
		if (message.role !== "tool") flushToolImages();
		if (message.role === "user") {
			out.push({
				role: "user",
				content: openAiUserContent(message.content, images)
			});
			continue;
		}
		if (message.role === "assistant") {
			const calls = message.content.filter((block) => block.type === "tool-call");
			const text = textOf(message.content, true);
			out.push({
				role: "assistant",
				content: text,
				...calls.length === 0 ? {} : { tool_calls: calls.map((call) => ({
					id: call.id,
					type: "function",
					function: {
						name: call.name,
						arguments: call.arguments
					}
				})) }
			});
			continue;
		}
		const imageBlocks = message.content.filter((block) => block.type === "image");
		const text = textOf(message.content);
		out.push({
			role: "tool",
			tool_call_id: message.toolCallId,
			content: text || (imageBlocks.length > 0 ? "(see attached image)" : "")
		});
		if (imageBlocks.length > 0) {
			toolImages.push({
				type: "text",
				text: `Images from tool result ${message.toolCallId}:`
			});
			const projected = openAiUserContent(imageBlocks, images);
			if (Array.isArray(projected)) toolImages.push(...projected);
			else if (typeof projected === "string" && projected !== "") toolImages.push({
				type: "text",
				text: projected
			});
		}
	}
	flushToolImages();
	return out;
}
/**
* 构造一次请求的请求体（Chat Completions 形状）。
*
* Projects text, tools, user/tool images, and deterministic file handles.
* @param options - 宿主的完整请求。
* @param facts - 由适配器算出的请求事实。
* @returns 可 `JSON.stringify` 的请求体。
*/
function buildRequestBody(options, facts, images) {
	assertProjectableContent(options.messages);
	const tools = options.tools ?? [];
	const systemFiles = options.messages.flatMap((message) => message.role === "system" || message.role === "developer" ? message.content.filter((block) => block.type === "file").map(fileBlockText) : []);
	const systemText = [facts.systemText, ...systemFiles].filter((part) => part !== "").join("\n");
	/**
	* **出站条数兜底**（2026-11-05 修「1003 > 1000」，2026-11-06 改正结论）。
	*
	* 网关对 `messages[]` 有条数硬上限（按模型不同，2026-11-07 复测 `glm-5.3-flash`
	* 仍是 1000 条、其余多数已放宽到 ≥200000），而宿主只有 token 概念 —— 条数超限不会被
	* 提前纳入压缩判定（见 `core/wire-limit.ts` 的模块注释）。
	*
	* 这里在**投影之后**裁：投影可能把一条输入展开成多条（工具图片会补一条 user），
	* 所以按输入条数算预算会算错 —— 报错里的 1003 就是投影后的真实条数。
	*
	* ## 兜底，不是唯一防线
	*
	* 曾经以为条数超限会形成「无法自愈的死循环」（依据是压缩请求发的还是同一份超限
	* 历史）。**那个结论是错的**：宿主的 `isContextWindowExceededError` 认这条 400，
	* `agent/request-error` 会先剪枝、再压缩、然后重发；而 `buildSummarizationInput`
	* 重放的是会话日志、不是那份超限投影。所以即便这里漏掉，也能自愈 —— 裁剪只是省掉
	* 一次白跑的请求。
	*
	* ## `tools[]` 不算（2026-11-06 复核）
	*
	* 曾经一度以为网关把工具也数进 items（依据是同事那条 `1017 > 1000`）。复核
	* `docs/HANDOVER-2.0.0.md` 的实测记录：**`tools` 不计入、`system` 计入**
	* （当时逐条测过：1000 条 → 200，1001 条 → 400）。所以 `1017` 的真实含义是
	* 「那一版根本没在裁剪」—— 对方装的是旧产物。这里不做 `- tools.length` 的扣减：
	* 那会白丢几十条历史。
	*/
	const projected = openAiMessages(projectImageBudget(options.messages, images), images);
	let trimmed;
	try {
		trimmed = trimWireMessages(
			[...systemText === "" ? [] : [{
				role: "system",
				content: systemText
			}], ...projected],
			/**
			* **协议层的默认上限，不依赖配置链路**（2026-11-06 加固）。
			*
			* 之前这一位直接传 `facts.maxRequestItems`：只要上游（设置文档 → `adapterConfigOf`
			* → `resolveConfig`）有任何一环把它落成 `0`/`undefined`，`trimWireMessages` 就
			* 拿着 `undefined` 原样返回 —— 裁剪**静默失效**，而网关的条数上限不会因此消失。
			* 实测代价是整轮失败，而且连「压缩自救」的那次请求也一起 400（turn 357）。
			*
			* 现在这里自带兜底：拿不到上限就按 {@link WIRE_ITEM_CAP} 裁。少留几条历史，
			* 远好过一次看不懂的 400。想要更宽的上限仍然可以在设置里写正数（会被传进来）。
			*/
			facts.maxRequestItems ?? WIRE_ITEM_CAP,
			(dropped) => ({
				role: "system",
				content: omittedHistoryNotice(dropped)
			})
		);
	} catch (error) {
		/**
		* 裁不进上限（`system` 段占满，或最后一组工具调用不可拆且过大）。
		*
		* **不能退化成「照发」**（F16）：那一定被网关拒绝，用户看到的是
		* `Open Design stream error` —— 既看不懂也不知道怎么办。这里翻译成可行动的
		* `INVALID_REQUEST`，界面至少能说清「这次请求太大」。
		*/
		if (error instanceof WireLimitExceededError) throw new LlmError(error.message, "INVALID_REQUEST", { cause: error });
		throw error;
	}
	return {
		model: options.model,
		messages: trimmed.messages,
		...tools.length === 0 ? {} : { tools: tools.map((tool) => ({
			type: "function",
			function: {
				name: tool.name,
				description: tool.description,
				parameters: toolSchema(tool.parameters)
			}
		})) },
		max_tokens: facts.maxTokens,
		temperature: options.temperature ?? .3,
		stream: true,
		...options.stop === void 0 || options.stop.length === 0 ? {} : { stop: [...options.stop] },
		...facts.reasoningEffort === void 0 ? {} : { reasoning_effort: facts.reasoningEffort }
	};
}
/** 错误原因的最大长度（够看清，又不至于把界面撑爆）。 */
const ERROR_REASON_LIMIT = 300;
/**
* 从厂商的**错误正文**里抽出可读原因（诊断用）。
*
* 为什么需要：`Open Design stream error (status 400)` 这句话里只有
* 状态码，而 400 的**真实原因**（上下文超限 / 参数错 / 该模型不支持这个字段）全在正文里。
* 正文早已被 `readErrorBody` 读出来并存进 `body`，却从来没人把它转成人话 —— 用户只能拿一个
* 「400」去猜。
*
* 只做**保守提取**：认得几种常见形状（`error.message` / `message` / 纯文本），
* 取不到就返回 `undefined`，绝不编造。截断到 {@link ERROR_REASON_LIMIT}，避免把整段
* HTML 错误页贴到界面上。
* @param body - `readErrorBody` 的结果（可能是对象、字符串或 `undefined`）。
* @returns 可读原因；提取不到时 `undefined`。
*/
function errorReasonOf(body) {
	const pick = (value) => {
		if (typeof value !== "string") return void 0;
		const trimmed = value.trim();
		if (trimmed === "") return void 0;
		return trimmed.length <= ERROR_REASON_LIMIT ? trimmed : `${trimmed.slice(0, ERROR_REASON_LIMIT)}…`;
	};
	if (typeof body === "string") return pick(body);
	if (!isRecord$4(body)) return void 0;
	const nested = isRecord$4(body.error) ? body.error : void 0;
	const known = pick(nested?.message) ?? pick(body.message) ?? pick(nested?.type) ?? pick(body.type);
	if (known !== void 0) return known;
	if (Object.values(body).flatMap((value) => typeof value === "string" ? [value] : isRecord$4(value) ? Object.values(value).filter((item) => typeof item === "string") : []).join("").replace(/\s/g, "") === "") return void 0;
	return pick(JSON.stringify(body));
}
/**
* 流中途报告的拒绝（SSE `error` 事件或非 2xx 响应）。
*
* 刻意不是 `LlmError`：它承载的是「厂商原始状态 + 原始正文」，由适配器用
* {@link classifyOpenDesignFailure} 统一分类；直接抛给宿主会丢掉分类所需的证据。
*
* 消息里**带上从正文提取的原因**（如果提取得到）：只报状态码的报错，用户无法自查。
*/
var OpenDesignStreamFailure = class extends LlmError {
	/** 厂商给出的 HTTP 状态；流中途事件未带状态时为 `0`。 */
	status;
	/** 厂商给出的原始错误正文。 */
	body;
	/**
	* @param status - HTTP 状态；`0` 表示事件里没带。
	* @param body - 原始错误正文。
	*/
	constructor(status, body) {
		const reason = errorReasonOf(body);
		const detail = typeof body === "string" ? body : JSON.stringify(body) ?? "";
		super(`Open Design stream error (status ${status})${reason === void 0 ? "" : `：${reason}`}`, isContextWindowExceededError(detail) ? CONTEXT_WINDOW_EXCEEDED_CODE : "PROVIDER_HTTP_ERROR", status >= 100 ? { status } : void 0);
		this.name = "OpenDesignStreamFailure";
		this.status = status;
		this.body = body;
	}
};
/** 把一次 SSE `error` 事件/正文转成 {@link OpenDesignStreamFailure}。 */
function streamFailure(body) {
	return new OpenDesignStreamFailure(isRecord$4(body) ? numberValue$2(body.statusCode) ?? numberValue$2(body.status) ?? 0 : 0, body);
}
/**
* Chat Completions 的 usage 形状 → 宿主计数（缓存命中要从 prompt 里减出来）。
*
* ## `prompt_tokens` 缺失时必须返回 `undefined`，不能补 0（2026-11-10）
*
* 旧写法是 `numberValue(raw.prompt_tokens) ?? 0`：网关只要给了一个「usage 对象但
* 没带 prompt_tokens」的收尾事件（压缩请求、某些代理的简化包），就会产出一条
* `inputTokens: 0` 的读数。
*
* 宿主把上下文压力定义成「**未命中输入 + 缓存读 + 缓存写**」，于是一条 0 读数会把
* 界面上的「上下文占用」直接按到 0；下一次正常请求再跳回几十万 —— 用户看到的就是
* 「压缩完占用变 0，然后突然涨几百 K」。
*
* 官方适配器（`dsh-llm-deepseek` 的 `updateUsage`）对缺失字段是 `continue` **跳过**，
* 从不补 0。这里对齐那个口径，也符合本项目「缺失不等于 0」的纪律。
*
* 代价是这一次请求的 completion 计数也一起丢 —— 但那是**少一条统计**，而伪造 0 是
* **给出一个错误的事实**，后者更坏。
*
* @param raw - 线上 `usage` 字段。
* @returns 可用读数；拿不到 prompt 大小时为 `undefined`。
*/
function openAiUsage(raw) {
	if (!isRecord$4(raw)) return void 0;
	const prompt = numberValue$2(raw.prompt_tokens);
	if (prompt === void 0) return void 0;
	const cached = numberValue$2((isRecord$4(raw.prompt_tokens_details) ? raw.prompt_tokens_details : void 0)?.cached_tokens) ?? 0;
	const completion = numberValue$2(raw.completion_tokens) ?? 0;
	const usage = {
		inputTokens: Math.max(0, prompt - cached),
		outputTokens: completion,
		cacheReadTokens: cached
	};
	const total = numberValue$2(raw.total_tokens);
	if (total !== void 0) usage.totalTokens = total;
	return usage;
}
/**
* 线上的结束原因 → 宿主结束原因。
*
* `length` / `max_tokens` 的特殊处理（与另两家的同一口径）：打到输出上限**却一个字都没产出**
* 时，不能伪装成正常的 `max-tokens` 收尾 —— 空响应会让这一轮什么都不说地结束，且多半是
* 提示词/上下文把回答空间挤没了，重试续写无济于事。此时报 `INVALID_REQUEST`
* （带可执行建议），宿主不重试、不换账号。
* @param raw - 线上原始结束原因（大小写敏感，按厂商原样传）。
* @param producedContent - 本流是否真的产出过内容（文本/推理/工具调用）。
*/
function mapFinishReason(raw, producedContent) {
	switch (raw) {
		case "tool_calls":
		case "function_call":
		case "tool_use": return { kind: "tool-calls" };
		case "length":
		case "max_tokens":
			if (!producedContent) return {
				kind: "error",
				failure: {
					message: "the model produced no content at its output cap (finish_reason \"length\"). The prompt may leave too little room for an answer. Compact the context or raise this model's max output, then retry",
					code: "INVALID_REQUEST"
				}
			};
			return { kind: "max-tokens" };
		default: return { kind: "stop" };
	}
}
/** 一次 usage 计入的 token 总数（缺 `totalTokens` 时按分项相加，缺分项按 0）。 */
function usageTotalOf(usage) {
	return usage.totalTokens ?? usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
}
/**
* 一条 chunk 是否代表「流真的产出了东西」。
*
* 用来在**没有任何终止事件**的情况下区分「空响应」（必须报可重试错误）与
* 「有内容但被截断」（补一条 finish）。
* @param chunk - 已装配好、即将交给宿主的 chunk。
* @returns 是否算作内容。
*/
function chunkIsContent(chunk) {
	switch (chunk.type) {
		case "text-delta":
		case "reasoning-delta": return chunk.text !== "";
		case "tool-call-delta": return chunk.argumentsDelta !== "" || chunk.name !== "";
		case "block-end": return chunk.block.type === "tool-call";
		case "usage": return usageTotalOf(chunk.usage) > 0;
		default: return false;
	}
}
/**
* 块装配器：把一个响应的增量拼成宿主的分块事件流（`block-start` / `*-delta` /
* `block-end`），并保证同一时间只有一个文本块与一个推理块处于打开状态。
*/
var StreamAssembler = class {
	#nextIndex = 0;
	#textIndex = -1;
	#text = "";
	#reasoningIndex = -1;
	#reasoning = "";
	#openAiTools = [];
	#finished = false;
	/** 本流是否真的产出过内容（文本/推理/工具调用）。 */
	#producedContent = false;
	#openText() {
		if (this.#textIndex >= 0) return [];
		this.#textIndex = this.#nextIndex;
		this.#nextIndex += 1;
		return [{
			type: "block-start",
			index: this.#textIndex,
			blockType: "text"
		}];
	}
	#openReasoning() {
		if (this.#reasoningIndex >= 0) return [];
		this.#reasoningIndex = this.#nextIndex;
		this.#nextIndex += 1;
		return [{
			type: "block-start",
			index: this.#reasoningIndex,
			blockType: "reasoning"
		}];
	}
	/** 关闭文本块并交出装配好的内容。 */
	closeText() {
		if (this.#textIndex < 0) return [];
		const chunk = {
			type: "block-end",
			index: this.#textIndex,
			block: {
				type: "text",
				text: this.#text
			}
		};
		this.#textIndex = -1;
		this.#text = "";
		return [chunk];
	}
	/** 关闭推理块并交出装配好的内容。 */
	closeReasoning() {
		if (this.#reasoningIndex < 0) return [];
		const chunk = {
			type: "block-end",
			index: this.#reasoningIndex,
			block: {
				type: "reasoning",
				text: this.#reasoning
			}
		};
		this.#reasoningIndex = -1;
		this.#reasoning = "";
		return [chunk];
	}
	/** 追加一段可见文本（顺带关闭推理块）。 */
	textDelta(text) {
		if (text === "") return [];
		const chunks = [...this.closeReasoning(), ...this.#openText()];
		this.#text += text;
		this.#producedContent = true;
		chunks.push({
			type: "text-delta",
			index: this.#textIndex,
			text
		});
		return chunks;
	}
	/** 追加一段推理文本（顺带关闭文本块）。 */
	reasoningDelta(text) {
		if (text === "") return [];
		const chunks = [...this.closeText(), ...this.#openReasoning()];
		this.#reasoning += text;
		this.#producedContent = true;
		chunks.push({
			type: "reasoning-delta",
			index: this.#reasoningIndex,
			text
		});
		return chunks;
	}
	/** 合并一个 Chat Completions 工具调用片段。 */
	addOpenAiToolCall(fragment) {
		this.#producedContent = true;
		let existing = this.#openAiTools.find((call) => call.index === fragment.index);
		if (existing === void 0) {
			existing = {
				index: fragment.index,
				id: fragment.id ?? "",
				name: fragment.name ?? "",
				arguments: ""
			};
			this.#openAiTools.push(existing);
		} else {
			if (fragment.id !== void 0 && existing.id === "") existing.id = fragment.id;
			if (fragment.name !== void 0 && existing.name === "") existing.name = fragment.name;
		}
		if (fragment.arguments !== void 0) existing.arguments += fragment.arguments;
	}
	/**
	* 是否还缓冲着尚未交出的 OpenAI 工具调用片段。
	*
	* 它已经是「有内容」的证据（收到 `delta.tool_calls` 的当刻就算产出），但这些片段要到
	* {@link flushOpenAiToolCalls} 才变成 chunk —— 只看已产出的 chunk 会在流末把它误判成
	* 空响应，并连带丢掉一个真实的工具调用。
	*/
	get hasBufferedToolCall() {
		return this.#openAiTools.length > 0;
	}
	/** 本流是否真的产出过内容（文本/推理/工具调用）；供结束原因映射使用。 */
	get producedOutput() {
		return this.#producedContent;
	}
	/** 交出所有缓冲的 Chat Completions 工具调用（在 finish 之前调用）。 */
	flushOpenAiToolCalls() {
		const chunks = [];
		for (const call of this.#openAiTools) {
			const index = this.#nextIndex;
			this.#nextIndex += 1;
			const id = ToolCallId(call.id === "" ? randomUUID() : call.id);
			chunks.push({
				type: "block-start",
				index,
				blockType: "tool-call"
			});
			chunks.push({
				type: "tool-call-delta",
				index,
				id,
				name: call.name,
				argumentsDelta: call.arguments
			});
			chunks.push({
				type: "block-end",
				index,
				block: {
					type: "tool-call",
					id,
					name: call.name,
					arguments: call.arguments
				}
			});
		}
		this.#openAiTools = [];
		return chunks;
	}
	/**
	* 关闭所有仍打开的块（文本、推理、缓冲的工具调用），并以 finish 收尾。
	*
	* **幂等**：已经交出过 finish 时返回 `[]`。每条流恰好一条 finish（宿主保留最后一条，多发的
	* 会覆盖结束原因，且 `max-tokens` 截断时本该丢弃的半装工具块会被留下）。
	* @param reason - 结束原因。
	* @returns 关闭块与唯一一条 finish；已有 finish 时为 `[]`。
	*/
	finish(reason) {
		if (this.#finished) return [];
		this.#finished = true;
		return [
			...this.closeText(),
			...this.closeReasoning(),
			...this.flushOpenAiToolCalls(),
			{
				type: "finish",
				reason
			}
		];
	}
	/**
	* 流在**没有任何终止事件**的情况下干净结束时的兜底（正文被截断、`finish_reason` 缺席）。
	*
	* 三条判据：
	* - 已经交出过 finish → 返回 `[]`：每条流**恰好一条** finish，绝不补第二条。
	* - 没交出过 finish 且**什么内容都没产出** → 抛可重试的 {@link EMPTY_RESPONSE_CODE}：
	*   空响应不能伪装成 `{kind:"stop"}` 的正常收尾。
	* - 有内容但缺终止事件（截断）→ 补一条 `stop` 的 finish：宿主 `FinishReason` 没有
	*   「截断」这一类（`aborted`/`error` 是宿主表达失败回合的通道），故截断保持 `stop`；
	*   合成 finish **不**套用「空内容打上限 → INVALID_REQUEST」——那条只针对厂商真正给出的
	*   终止事件，见 {@link openAiChunks}。
	* @param sawContent - 本流是否产出过内容（含仍缓冲在装配器里的工具调用）。
	* @returns 唯一一条兜底 finish；已有 finish 时为 `[]`。
	* @throws {LlmError} `EMPTY_RESPONSE`：没有终止事件且毫无内容。
	*/
	endOfStream(sawContent) {
		if (this.#finished) return [];
		if (!sawContent) throw new LlmError("Open Design API returned an empty response: the stream produced no content and ended without a terminal event", EMPTY_RESPONSE_CODE);
		return this.finish(truncatedReason("Open Design"));
	}
};
/** Chat Completions 的一行事件。 */
function openAiChunks(assembler, event) {
	if (event.error !== void 0) throw streamFailure(event.error);
	const chunks = [];
	const choices = event.choices;
	if (!Array.isArray(choices) || choices.length === 0) {
		const usage = openAiUsage(event.usage);
		if (usage !== void 0) chunks.push({
			type: "usage",
			usage
		});
		return chunks;
	}
	const choice = isRecord$4(choices[0]) ? choices[0] : {};
	const delta = isRecord$4(choice.delta) ? choice.delta : {};
	const reasoning = stringValue$2(delta.reasoning) ?? stringValue$2(delta.reasoning_content);
	if (reasoning !== void 0) chunks.push(...assembler.reasoningDelta(reasoning));
	const content = stringValue$2(delta.content);
	if (content !== void 0) chunks.push(...assembler.textDelta(content));
	if (Array.isArray(delta.tool_calls)) for (const raw of delta.tool_calls) {
		if (!isRecord$4(raw)) continue;
		const fn = isRecord$4(raw.function) ? raw.function : {};
		const id = stringValue$2(raw.id);
		const name = stringValue$2(fn.name);
		const args = stringValue$2(fn.arguments);
		assembler.addOpenAiToolCall({
			index: numberValue$2(raw.index) ?? 0,
			...id === void 0 ? {} : { id },
			...name === void 0 ? {} : { name },
			...args === void 0 ? {} : { arguments: args }
		});
	}
	if (choice.finish_reason !== void 0 && choice.finish_reason !== null) {
		const usage = openAiUsage(event.usage);
		if (usage !== void 0) chunks.push({
			type: "usage",
			usage
		});
		chunks.push(...assembler.finish(mapFinishReason(stringValue$2(choice.finish_reason), assembler.producedOutput)));
	}
	return chunks;
}
/** 把一行 SSE 文本解析成 chunk（空行、注释、`event:` 行与坏行都跳过）。 */
function decodeLine(assembler, line) {
	const trimmed = line.trim();
	if (trimmed === "" || trimmed.startsWith(":") || trimmed.startsWith("event:")) return [];
	const payload = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
	if (payload === "" || payload === "[DONE]") return [];
	let event;
	try {
		event = JSON.parse(payload);
	} catch {
		return [];
	}
	if (!isRecord$4(event)) return [];
	return openAiChunks(assembler, event);
}
/**
* 把 HTTP 响应体解码成宿主的 chunk 流。
*
* 行级解析：逐行 trim，跳过空行/注释/`event:` 行，去掉 `data:` 前缀，忽略 `[DONE]`，
* 其余按 JSON 解析，解析失败的坏行跳过。调用方负责用 `runStream` 套上时间预算。
*
* 正文在终止事件之前结束时（缺 `finish_reason`，即断流）由 {@link StreamAssembler.endOfStream}
* 收尾：有内容就补一条 finish，**毫无内容**则抛可重试的 `EMPTY_RESPONSE`（空响应不能伪装成
* 正常收尾）。补发/报错只发生在正常读完整个正文之后；调用方提前 `return()`/中止时生成器
* 直接走 `finally`，不会补出假 finish。
* @param body - 响应体；`null`（无响应体）时抛协议错误。
* @returns 与线上事件同序的 chunk 流。
*/
async function* decodeStream(body) {
	if (body === null) throw new LlmError("Open Design API returned no response body", "PROVIDER_PROTOCOL_ERROR");
	const reader = body.getReader();
	const decoder = new TextDecoder();
	const assembler = new StreamAssembler();
	let buffer = "";
	let sawContent = false;
	const produced = (chunks) => {
		for (const chunk of chunks) if (chunkIsContent(chunk)) sawContent = true;
		return chunks;
	};
	try {
		for (;;) {
			const read = await reader.read();
			if (read.done === true) break;
			buffer += decoder.decode(read.value, { stream: true });
			let newline = buffer.indexOf("\n");
			while (newline >= 0) {
				const line = buffer.slice(0, newline);
				buffer = buffer.slice(newline + 1);
				for (const chunk of produced(decodeLine(assembler, line))) yield chunk;
				newline = buffer.indexOf("\n");
			}
		}
		buffer += decoder.decode();
		for (const chunk of produced(decodeLine(assembler, buffer))) yield chunk;
		for (const chunk of assembler.endOfStream(sawContent || assembler.hasBufferedToolCall)) yield chunk;
	} finally {
		reader.cancel().catch(() => {});
	}
}
//#endregion
//#region src/vendors/opendesign/adapter.ts
/**
* Open Design 的宿主适配器：把共享内核串成一次真实请求。
*
* 一次 `stream()` 的固定顺序（与另两家同一套）：
* **回合循环本身不在本文件**：选账号、换号闸门（`rotation.fallbackAllowed`）、试用上限、
* 「用尽时抛哪一条」、换模型与跨厂商委托，全部由 `core/attempt-loop` 统一实现
* （2026-11-07 抽出；此前三家各写一份，同一个 bug 要修三次且总会漏）。
* 本文件只提供本家特有的东西：凭据怎么取、请求怎么发、失败怎么分类、chunk 要不要改写。
*/
/**
* 调用方中止的错误码。宿主 `LlmRuntime` 用同一个字符串判定「这次请求是被取消的」；
* `src/core/transport.ts` 刻意不导出它（它不是内核的公开常量），所以这里直接比字面量。
*/
const ABORTED_CODE = "ABORTED";
/** 目录请求的预算（与另两家的同一档）。 */
const MODELS_TIMEOUT_MS = 1e4;
/**
* 目录读数的缓存时长（毫秒）。
*
* 每次 `resolveModel`（宿主的模型选择器、每个请求的身份解析）都会问一次目录，而目录是**厂商级**
* 资源、按分钟级变化。不缓存等于每个请求多打一次网络（2026-10-18 审计：一次对话里能重复十几次）。
* 60 秒足够让「刚在设置里勾了模型」立刻生效，也足够省掉这些重复请求；失败不缓存。
*/
const CATALOG_TTL_MS = 6e4;
/** 错误正文最多读多少字符（与另两家同一上限）。 */
const ERROR_BODY_LIMIT = 65536;
/** 重试延迟上限（与另两家同一档）。 */
const RETRY_MAX_DELAY_MS = 9e5;
/**
* 路由的重试白名单。`LLM_REQUEST_TIMEOUT` 与 `LLM_STREAM_IDLE_TIMEOUT` **不在**宿主的
* `DEFAULT_RETRYABLE_CODES` 里，必须在此显式列出；保留这两个具体码（不退化成一个 `TIMEOUT`）
* 是为了区分「整请求超时」与「流空闲超时」。
*/
const RETRYABLE_CODES = [
	"EMPTY_RESPONSE",
	"RATE_LIMIT",
	"THROTTLED",
	"SERVER",
	"TIMEOUT",
	"TRANSPORT",
	LLM_REQUEST_TIMEOUT,
	LLM_STREAM_IDLE_TIMEOUT
];
/**
* 出站 `messages[]` 的默认条数上限。
*
* ## 曾经是 1000，2026-11-10 改成 200000（用户报「缓存经常丢失」）
*
* 旧写法把「最严模型的实测上限」直接当默认值，理由是「拿最严的当默认，谁都不会 400」。
* 那个理由**漏了一件事：默认值会和每个模型取小**，于是它对**所有**模型都生效：
*
* ```
* effectiveItemLimit = min(配置默认 1000, itemCapOf(model))
* ```
*
* `deepseek-v4.1-flash` 明明实测能收 ≥200000 条，却因为默认值是 1000 而被砍到 1000。
* 后果不是「少几条历史」这么轻 —— 裁剪是**从队首砍**，还会把「省略了 N 条」合并进
* 第一条 system 消息，于是**每一轮的 prompt 前缀都不一样**：
*
* - 网关的 prefix 缓存整段作废 → 20~40 万 token 的 prompt 全额按未命中计费（用户账单可见）；
* - 模型真的看不到被砍掉的历史 → 表现为「说到一半忘了前面的」。
*
* 现场量到 28 个会话的上下文峰值超过 1000 条（最高 3095），且所有「零缓存」事件
* 都落在 20 万以上的大输入上 —— 与裁剪线吻合。
*
* ## 为什么现在按宽松值写是安全的
*
* 逐模型上限**已经由 {@link ITEM_CAP_BY_MODEL} 统一表达**，没量过的模型还有
* {@link ITEM_CAP_FALLBACK}（3000）兜着。真正生效的始终是
* `min(配置, 逐模型上限)`，所以调高默认值**不会**让任何模型被放过：
*
* - `glm-5.3-flash`（实测 1000）→ `min(200000, 1000) = 1000`，仍然被钳住；
* - 没量过的模型 → `min(200000, 3000) = 3000`，仍然偏保守；
* - 已实测宽松的模型 → 不再被无谓地砍。
*
* 换言之：**「最严的那个」应该由那张表表达，不该由默认值兼任。** 兼任的代价是把
* 宽松模型一起砍了，而且是静默地、每轮都要付一次钱。
*/
const DEFAULT_MAX_REQUEST_ITEMS = 2e5;
/**
* 各模型实测的条数硬上限。
*
* **2026-11-07 深夜复测（网关放宽了）**：同一套请求逐模型打了一遍，结论变了 ——
* `deepseek-v4.1-flash` 不再是 1000（1000 / 5000 / 20000 / 30000 / 200000 条全部 200，
* 且 200000 条时 `prompt_tokens` 仍随条数线性增长，说明**没有被静默丢弃**；
* 藏针复测也确认第 1 条消息能送达）。现在只剩 `glm-5.3-flash` 还是 **1000**
* （第 1001 条即 400，与旧结论一致）。新增的 `deepseek-v4.1-flash-eco` 也测了，
* 1000 / 5000 / 30000 条都是 200 —— 它和 v4.1-flash 同一套配额。
*
* 所以这张表现在**只剩一个真正的限制项**。保留它的意义仍是兜底：网关随时可能又收紧。
*/
const ITEM_CAP_BY_MODEL = {
	"glm-5.3-flash": 1e3,
	"deepseek-v4.1-flash": 2e5,
	"deepseek-v4.1-flash-eco": 2e5
};
/**
* 没量过的模型按 3000 兜底。
*
* 为什么不是 30000：兜底值只该在**真的没量过**时生效，而「没量过」意味着我们对它的
* 行为一无所知。取一个偏小但不算太小的值，既不会把正常会话裁掉太多历史，也不会
* 因为贪心而整轮 400。真要放宽，用户可以在设置里写更大的正数（会被 `min` 接管）。
*/
const ITEM_CAP_FALLBACK = 3e3;
/**
* 一个模型真正能收多少条消息。
* @param model - 模型 id。
* @returns 实测硬上限。
*/
function itemCapOf(model) {
	return ITEM_CAP_BY_MODEL[model] ?? ITEM_CAP_FALLBACK;
}
/**
* 出站条数上限 = **配置值与模型实测上限取小**。
*
* 为什么要多这一道：设置里只有一个全局旋钮，而同一个网关不同模型的上限并不一样
* （2026-11-07 复测：`glm-5.3-flash` 是 1000，其余大多数模型 ≥200000）。
* 用户为了别的模型把旋钮调大之后，`glm-5.3-flash` 上的超限请求就会被原样放行 ——
* 正是 2026-11-06 turn 357 那次失败的样子（当时越界的是 `deepseek-v4.1-flash`，
* 后来厂商放宽了，但「某些模型比别人严」这件事没变）。
* 取小值保证了「无论配置写多大，都不会超过这个模型真正能收的条数」。
* @param configured - 配置解析出的上限（`resolveConfig` 保证是正数）。
* @param model - 模型 id。
* @returns 实际生效的上限。
*/
function effectiveItemLimit(configured, model) {
	return Math.min(configured, itemCapOf(model));
}
/**
* 合法上下文窗口的上下界。
*
* 与主流实现一致：必须是**安全整数**且在 `[1, 10_000_000]` 内。越界或非整数一律
* 当作「没设」——宁可回落到目录值，也不要让请求带着一个网关必然拒绝的窗口上线。
*/
const MIN_CONTEXT_WINDOW = 1;
const MAX_CONTEXT_WINDOW = 1e7;
/**
* 判断一个值能不能当上下文窗口用。
* @param value - 待检查的值。
* @returns 是否是合法的窗口（安全整数、在界内）。
*/
function isValidContextWindow(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= MIN_CONTEXT_WINDOW && value <= MAX_CONTEXT_WINDOW;
}
/**
* 宿主压缩插件的**默认压力余量**（`@deepseek-ai/dsh-compaction-basic` 的
* `headroomTokens` 缺省值）。
*
* 它的预算公式是 `W − O − B`，`O` 取请求的 `maxTokens`（`reservedCompletionTokens`
* 先读会话请求头、再退回模型声明的 `defaultMaxTokens`），`B` 就是这个余量。
* 三者关系一旦不满足 `W > O + B`，插件会在首次解析该模型时抛
* `TargetPressureConfigError` —— 那条路由**完全不压缩**。所以输出上限必须留出它。
*
* 注意：用户可以改宿主的 `headroomTokens`。这里按**默认值**留量；若调大余量，
* 需要同步调大窗口或调小输出上限。
*/
const COMPACTION_HEADROOM_TOKENS = 65536;
/** 给对话历史保留的最低预算（token）；低于它就没什么可压缩的了。 */
const MIN_MESSAGE_BUDGET_TOKENS = 8192;
/**
* 把输出上限压到「窗口 − 压缩余量 − 最低消息预算」以内。
*
* @param declared - 目录公布的输出上限（可能未公布）。
* @param contextWindow - 生效的上下文窗口（可能未公布）。
* @returns 夹取后的输出上限；窗口小到装不下余量时**原样返回目录值**
* （让宿主的配置报错如实冒出来，而不是伪造一个 1 token 的输出上限）。
*/
function clampOutputToWindow(declared, contextWindow) {
	if (declared === void 0 || contextWindow === void 0) return declared;
	const cap = contextWindow - COMPACTION_HEADROOM_TOKENS - MIN_MESSAGE_BUDGET_TOKENS;
	if (cap < 1) return declared;
	return Math.min(declared, cap);
}
/**
* 只保留合法条目的按模型覆盖表；空表/非对象/坏值一律视为未设置。
* @param raw - 设置文档里的原始值（形状不可信）。
* @returns 清洗后的覆盖表；没有合法条目时为 `undefined`。
*/
function readContextWindowOverrides(raw) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return void 0;
	const entries = Object.entries(raw).filter((entry) => entry[0] !== "" && isValidContextWindow(entry[1]));
	return entries.length === 0 ? void 0 : Object.fromEntries(entries);
}
/**
* 一个模型最终上报的上下文窗口：**按模型覆盖 → 全局覆盖 → 目录公布值**。
*
* 优先级照抄成熟实现（`@mars-sea/dsh-commandcode-provider` 的
* `effectiveContextWindow`）：覆盖值只在合法时生效，坏值静默回落到下一级，
* 绝不把非法窗口交给宿主 —— 那会让压缩预算算成 0 或负数。
* @param catalog - 目录公布的值（可能未公布）。
* @param model - 模型 id。
* @param config - 适配器配置（可能带覆盖）。
* @returns 生效的窗口；全都取不到时为 `undefined`（不宣告）。
*/
function effectiveContextWindow(catalog, model, config) {
	const perModel = readContextWindowOverrides(config.contextWindowOverrides)?.[model];
	if (isValidContextWindow(perModel)) return perModel;
	if (isValidContextWindow(config.contextWindow)) return config.contextWindow;
	return catalog;
}
/** 填默认值；`0`/负数/NaN 一律回落到默认值，避免把坏配置变成「立即超时」。 */
function resolveConfig(raw) {
	const positive = (value, fallback) => value !== void 0 && Number.isFinite(value) && value > 0 ? value : fallback;
	return {
		apiBase: raw.apiBase !== void 0 && raw.apiBase.trim() !== "" ? raw.apiBase : DEFAULT_BASE_URL,
		requestTimeoutMs: positive(raw.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS),
		streamIdleTimeoutMs: positive(raw.streamIdleTimeoutMs, DEFAULT_STREAM_IDLE_TIMEOUT_MS),
		defaultMaxTokens: positive(raw.defaultMaxTokens, DEFAULT_GENERATE_MAX_TOKENS),
		/**
		* 条数上限**不再是可关闭的开关**（2026-11-06 修：`0` 导致裁剪静默失效）。
		*
		* 旧语义是「`0` 或负数 = 不裁剪，用户自己承担 400 的风险」。实际后果是：
		* 只要设置文档把这一项落成 `0`（`z.number()` 没写默认值时很容易发生），
		* 出站裁剪就**静默关闭**，而这条网关的条数上限不会因此消失 ——
		* 于是在 1001/1002 条时收到一条看不懂的 `context_length_exceeded`，
		* 连压缩请求自己都发不出去（实测 2026-11-06 18:40，turn 357）。
		*
		* 现在：非正数/非有限值一律回落到 {@link DEFAULT_MAX_REQUEST_ITEMS}。
		* 需要更宽的上限就写一个**正数**，不要写 0 去关它 —— 真正的上限仍由
		* {@link effectiveItemLimit} 按该模型实测值接管。
		*/
		maxRequestItems: raw.maxRequestItems === void 0 || !Number.isFinite(raw.maxRequestItems) || raw.maxRequestItems <= 0 ? DEFAULT_MAX_REQUEST_ITEMS : Math.floor(raw.maxRequestItems),
		...isValidContextWindow(raw.contextWindow) ? { contextWindow: raw.contextWindow } : {},
		...(() => {
			const overrides = readContextWindowOverrides(raw.contextWindowOverrides);
			return overrides === void 0 ? {} : { contextWindowOverrides: overrides };
		})()
	};
}
/** 把系统提示折叠成一段文本（与另两家同一规则）。 */
function systemTextOf(options) {
	const parts = [];
	if (options.system !== void 0 && options.system !== "") parts.push(options.system);
	for (const message of options.messages) {
		if (message.role !== "system") continue;
		const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
		if (text !== "") parts.push(text);
	}
	return parts.join("\n\n");
}
/** 读一份错误正文：最多读 {@link ERROR_BODY_LIMIT}，能解析成 JSON 就解析。 */
async function readErrorBody(response) {
	let text = "";
	try {
		text = await readBoundedPrefix(response, ERROR_BODY_LIMIT * 3);
	} catch {
		return;
	}
	if (text.trim() === "") return void 0;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}
/**
* 错误正文是否点名了推理档位字段（用于「去掉该字段重发一次」的兜底判定）。
*
* 只认明确的字段名/字段语义，别把任意 400 都重放一遍 —— 那会把「上下文超长」这种
* 确定性失败也发两次。
* @param body - 已解析的错误正文（可能是对象，也可能是原始文本）。
* @returns 是否提到档位字段。
*/
function mentionsEffortField(body) {
	const text = typeof body === "string" ? body : JSON.stringify(body ?? "");
	return /reasoning[_\s-]?effort|unsupported[_\s-]?effort|effort[_\s-]?not[_\s-]?supported/i.test(text);
}
/** 分类出的一次失败：分类结果，以及轮换用尽时要抛给宿主的错误（共享类型见 `core/attempt-ledger`）。 */
/**
* 目录缓存的复合键：基地址 + 密钥。
*
* 用 `\0` 当分隔符而不是 `:` / `|` —— 基地址是 URL、密钥是任意字符串，
* 两个常见分隔符都可能出现在其中，那会让「不同的 (base, key) 拼出同一个键」，
* 于是把**别人的缓存**当成自己的。`\0` 在两个源里都不可能出现。
* @param apiBase - 网关基地址。
* @param key - 目录请求用的密钥（可能缺省）。
* @returns 复合键。
*/
function catalogKeyOf(apiBase, key) {
	return `${apiBase}\u0000${key ?? ""}`;
}
/**
* 拆回复合键。
* @param composite - `catalogKeyOf` 的产物。
* @returns 基地址与密钥。
*/
function parseCatalogKey(composite) {
	const at = composite.indexOf("\0");
	if (at < 0) return {
		apiBase: composite,
		key: void 0
	};
	const key = composite.slice(at + 1);
	return {
		apiBase: composite.slice(0, at),
		key: key === "" ? void 0 : key
	};
}
/** Open Design 适配器：宿主 `LlmAdapter` 的一个真实子类。 */
var OpenDesignAdapter = class extends LlmAdapter {
	#deps;
	/**
	* 目录读取（TTL + **按「基地址 + 密钥」分键** + 独立取消 + 内部超时）。
	*
	* 抽到 `core/catalog-flight`（2026-11-05 外部审查 F15/F17）：原来这里是裸
	* `#catalogInFlight`，键只在**缓存**里比较、在途请求却不分键 —— 换账号密钥后
	* 新配置会复用旧密钥的在途请求；`fresh` 也複用它；等待者共用第一个 signal。
	*/
	#catalogFlight;
	/**
	* @param deps - 配置读取、轮换引擎、端口与各 I/O 注入点。
	*/
	constructor(deps) {
		super();
		this.#deps = deps;
		this.#catalogFlight = createCatalogFlight({
			ttlMs: CATALOG_TTL_MS,
			timeoutMs: MODELS_TIMEOUT_MS,
			load: async (composite, signal) => {
				const { apiBase, key } = parseCatalogKey(composite);
				return await this.#fetchCatalog(apiBase, key, signal);
			}
		});
	}
	/** @returns 路由的展示元数据（name 用产品名，id 必须是路由 id）。 */
	providerInfo(provider) {
		return {
			id: provider,
			name: "Open Design"
		};
	}
	/**
	* 路由的重试白名单（与另两家同一份）。
	* @returns 已解析的重试策略。
	*/
	providerRetryPolicy(_provider) {
		return resolveRetryPolicy({
			mode: "normal",
			maxRetries: 1e3,
			retryableCodes: [...RETRYABLE_CODES],
			backoff: {
				initialDelayMs: 500,
				maxDelayMs: RETRY_MAX_DELAY_MS,
				jitterRatio: .1
			}
		}, "llm-opendesign: retryPolicy");
	}
	/**
	* 拉目录 → 应用可见性规则 → 映射为宿主形状（套餐过滤与免费置顶属第 2 期）。
	*/
	async listModels(provider) {
		if (!await this.#hasAnyAccount()) return [];
		const revision = catalogCandidateRevision();
		const raw = this.#deps.config();
		const entries = await this.#catalog(resolveConfig(raw));
		const visible = selectVisible(entries, normalizeVisibility(raw));
		noteCatalogModels(provider, visible.map((entry) => ({
			id: entry.id,
			...entry.contextWindow === void 0 ? {} : { contextWindow: entry.contextWindow },
			...entry.efforts === void 0 ? {} : { effortCount: entry.efforts.length }
		})), void 0, revision);
		return visible.map((entry) => ({
			provider,
			id: entry.id,
			name: entry.name,
			inputModalities: entry.inputModalities
		}));
	}
	/**
	* 全部目录条目（**不受** `visibleModels` / `modelVisibility` 过滤），供设置页勾选。
	*
	* 与 `listModels` 的分工：那个回答「宿主的模型选择器该看到什么」，这个回答「厂商现在有哪些
	* 模型」—— 隐藏的模型也要出现在勾选列表里，否则用户没有入口把它重新打开。
	* @returns 目录里的模型 id 与名称。
	*/
	async catalogModels(fresh = false) {
		return (await this.#catalog(resolveConfig(this.#deps.config()), void 0, fresh)).map((entry) => ({
			id: entry.id,
			...entry.name === "" ? {} : { name: entry.name }
		}));
	}
	/**
	* 解析一个模型：目录里有就带上下文、输出上限、推理档位与图片能力；目录不可用或没有该模型时
	* 退化成「只有 id 的目录外模型」，让请求走到 provider 再报错。
	*
	* 档位**只信目录自己声明的**（`./catalog`）：厂商不在别处公布档位，未声明就是不声明（宿主的
	* 档位选择器随之不出现）。
	*/
	async resolveModel(provider, model, signal) {
		const config = resolveConfig(this.#deps.config());
		let entry;
		try {
			entry = (await this.#catalog(config, signal)).find((candidate) => candidate.id === model);
		} catch {
			entry = void 0;
		}
		const efforts = effortsFor(model, entry?.efforts);
		const contextWindow = effectiveContextWindow(entry?.contextWindow, model, config);
		/**
		* 输出上限必须给压缩留出余量（**不能只夹到窗口本身**）。
		*
		* 宿主的压缩预算是 `W − O − B`（`B = 65536`，`O` 取请求的 `maxTokens`）。
		* 若只做 `min(O, W)`，`O = W` 时预算正好是 `−B` —— 仍然是负数，压缩仍然抛
		* `TargetPressureConfigError`。所以要按 `W − B − 最低消息预算` 来夹。
		*/
		const maxTokens = clampOutputToWindow(entry?.maxTokens, contextWindow);
		return {
			provider,
			id: model,
			name: entry?.name ?? officialModelName(model),
			inputModalities: entry?.inputModalities ?? ["text"],
			...contextWindow === void 0 ? {} : { context: { contextWindow } },
			...maxTokens === void 0 ? {} : { defaultMaxTokens: maxTokens },
			systemPromptUpdate: "in-history",
			toolUpdate: "addition-only",
			...efforts.length === 0 ? {} : { reasoning: { efforts: efforts.map((effort) => ({
				id: ReasoningEffortId(effort),
				name: effort
			})) } }
		};
	}
	/**
	* 流式请求：账号轮换 → 凭据 → 请求 → 时间预算 → 失败分类 → 有条件的账号回退。
	* @param options - 宿主的完整请求；实现必须遵守 `options.signal`。
	* @returns 与线上同序的 chunk 流。
	*/
	/**
	* 流式请求：账号轮换、失败分类、有条件的账号回退，**全部交给共享的回合循环**
	* （`core/attempt-loop`，2026-11-07 抽出；此前三家各写一份，同一个 bug 要修三次且总会漏）。
	*
	* 这里只提供 Open Design 特有的四件事：配置解析、凭据读取、一次尝试、失败分类表。
	* @param options - 宿主的完整请求；实现必须遵守 `options.signal`。
	* @returns 与线上同序的 chunk 流。
	*/
	stream(options) {
		/**
		* 配置在**选号之后**才读（与抽取前同一顺序）：`beforeRequest` 可能改设置，
		* 先读会拿到旧值。用惰性 + 记忆化，一个请求内只解析一次。
		*/
		let resolved;
		const config = () => resolved ??= resolveConfig(this.#deps.config());
		return runAttemptLoop({
			label: "llm-opendesign",
			rotation: this.#deps.rotation,
			maxTried: () => this.#maxTried(),
			resolveConfig: config,
			isAbort: (error) => this.#isAbort(error),
			abortError: (signal) => this.#abortError(signal),
			beforeRequest: (input) => this.#deps.beforeRequest?.(input),
			fallbackModel: (current, kind) => this.#fallbackModel(current, kind),
			delegate: (target, current) => delegateStream(target, current),
			resolveCredential: (ref) => this.#resolveKey(ref),
			missingCredential: (ref) => {
				const rejection = {
					kind: "invalid-credential",
					message: `Open Design 账号 "${ref}" 没有可用的推理密钥`
				};
				this.#deps.rotation.markRejected(ref, rejection);
				return {
					rejection,
					thrown: new LlmError(`llm-opendesign: Open Design 账号 "${ref}" 没有可用的推理密钥；请在账号页重新登录，或把密钥写入凭据库、在启动环境里导出它`, "MISSING_CREDENTIAL")
				};
			},
			attempt: (resolved, current, key) => this.#attempt(resolved, current, key),
			classify: (error) => this.#classify(error),
			recordUsage: (ref, model, outcome, counts, kind) => this.#recordUsage(ref, model, outcome, counts, kind),
			noteSettled: (ref) => this.#deps.rotation.noteSettled(ref),
			noAccount: (model) => new LlmError(`llm-opendesign: 没有可用于模型 "${model}" 的 Open Design 账号；请先在账号页添加账号，或把密钥写入凭据库`, "MISSING_CREDENTIAL"),
			noLiveAccount: (model, deadCount) => new LlmError(`llm-opendesign: ${deadCount} 个 Open Design 账号都已失效（未订阅且可用余额低于 $1），没有可用于模型 "${model}" 的账号。请在本插件的账号页为其中一个账号充值或订阅后重试（额度读取会自动撤销失效标记，无需手动清理）`, "NO_LIVE_ACCOUNT")
		}, options);
	}
	/** 一次尝试：核对档位 → 构造请求体 → 发出 → 解码并套上时间预算。 */
	async *#attempt(config, options, key) {
		const effort = await this.#declaredEffort(config, options);
		/**
		* **一个 deadline，所有阶段共用剩余时间**（2026-11-01 修 R02 第二版）。
		*
		* 原来只有下面的 `runStream` 受 `requestTimeoutMs` 管 —— 而它在流**已经开始
		* 产出之后**才生效。网关接受连接但永不返回响应头时（半开连接、上游挂起），
		* 用户配的超时完全不起作用。
		*
		* 上一版给每段各套一次预算，导致每段都从当下重算 —— 「头 60ms + 正文 60ms」
		* 在 90ms 预算下整体跑 120ms。现在共用 `RequestDeadline` 的剩余时间。
		*/
		const deadline = new RequestDeadline(config.requestTimeoutMs);
		const signalOpts = { ...options.signal === void 0 ? {} : { signal: options.signal } };
		const deadlineOf = (operation) => deadline.run(operation, config.streamIdleTimeoutMs, signalOpts);
		let response = await deadlineOf((signal) => this.#post(config, options, key, effort, signal));
		if (!response.ok) {
			const body = await deadlineOf(() => readErrorBody(response));
			if (response.status === 400 && effort !== void 0 && mentionsEffortField(body)) {
				const fallback = upgradeAllowedEffort(effort, allowedEffortsIn(body));
				const retry = await deadlineOf((signal) => this.#post(config, options, key, fallback === effort ? void 0 : fallback, signal));
				if (!retry.ok) {
					const retryBody = await deadlineOf(() => readErrorBody(retry));
					throw new OpenDesignStreamFailure(retry.status, retryBody);
				}
				yield* runStream(decodeStream(retry.body), deadline.streamBudget(config.streamIdleTimeoutMs), {
					signal: options.signal,
					abortNetwork: deadline.networkAbort()
				});
				return;
			}
			throw new OpenDesignStreamFailure(response.status, body);
		}
		yield* runStream(decodeStream(response.body), deadline.streamBudget(config.streamIdleTimeoutMs), {
			signal: options.signal,
			/**
			* **普通 200 分支也要接 `abortNetwork`**（2026-11-01 修第四处）。
			*
			* 上一版只在「档位回退」那个分支接了，主力路径（正常 200）漏掉 ——
			* 报告实测：OD 成功正文停住至 idle/total 超时后，外层正确返回错误，
			* 但 signal 未 abort、reader 未取消、body 仍开着。
			*/
			abortNetwork: deadline.networkAbort()
		});
	}
	/**
	* 发一次生成请求。
	* @param config - 已填默认值的配置。
	* @param options - 宿主的完整请求。
	* @param key - 本次尝试的推理密钥。
	* @param effort - 要带的档位；`undefined` 表示不带这个字段。
	* @returns 原始响应（调用方判状态、读正文）。
	*/
	/**
	* 发一次生成请求。
	* @param config - 已解析的配置。
	* @param options - 宿主的请求。
	* @param key - 密钥。
	* @param effort - 档位。
	* @param signal - **实际传给 `fetch` 的信号**（2026-11-01 修 R03）。
	*
	*   这里必须**收参数**而不是直接用 `options.signal`：`withRequestDeadline`
	*   会传入「调用方取消 **或** 超时」合并后的信号。用 `options.signal` 的话超时
	*   永远无法 abort 底层请求 —— 界面报超时、socket 继续挂着。
	*/
	async #post(config, options, key, effort, signal) {
		const cap = config.defaultMaxTokens;
		const facts = {
			maxTokens: options.maxTokens === void 0 ? cap : Math.min(options.maxTokens, cap),
			systemText: systemTextOf(options),
			...effort === void 0 ? {} : { reasoningEffort: effort },
			maxRequestItems: effectiveItemLimit(config.maxRequestItems, options.model)
		};
		const wire = generateRequest({
			base: config.apiBase,
			key,
			body: JSON.stringify(buildRequestBody(options, facts, await this.#imagesOf(options)))
		});
		const init = {
			method: "POST",
			headers: wire.headers,
			body: wire.body
		};
		const effective = signal ?? options.signal;
		if (effective !== void 0) init.signal = effective;
		return this.#deps.fetchImpl(wire.url, init);
	}
	/**
	* 收集本请求里出现过的图片字节（按 attachment id 索引，同一张图只读一次）。
	*
	* 宿主的 `ImageBlock` 只有 durable ref，字节要经注入的 `resolveImage` 去附件服务取。
	* **一遍失败不影响其它图片**，也不让整次请求失败：取不到的那张会降级成文字占位
	* （见 `openAiUserContent`）—— 用户至少知道「这里本该有一张图」。
	* @param options - 宿主的完整请求。
	* @returns attachment id → 字节；没有图片或没有解析器时为空 Map。
	*/
	async #imagesOf(options) {
		if (this.#deps.resolveImage === void 0) return /* @__PURE__ */ new Map();
		/**
		* **必须传完整的 `ImageAttachmentRef`**（2026-10-20 真机报障）：宿主的
		* `readImageRequest` 会用 `mediaType` / `bytes` / `width` / `height` 做引用校验，
		* 只给 `attachmentId` 会被拒绝，表现就是「图片未能发送」的占位。
		*
		* 总预算统一在 core 里执行（2026-11-05 外部审查 F06）：
		* 单张上限挡不住「很多张大图」，判断散落三家会漏（U13 的教训）。
		*/
		const { images } = await collectImageBytes(options.messages, this.#deps.resolveImage, options.signal);
		return images;
	}
	/**
	* 核对宿主给的推理档位：**声明过的（目录或模型族）**才原样返回，否则 `undefined`
	* （不发这个字段）。没有档位需求时不请求目录；目录拉不到时仍按模型族判定。
	* @param config - 已填默认值的配置。
	* @param options - 宿主的完整请求。
	* @returns 可以发出去的档位，或 `undefined`。
	*/
	/**
	* 用户选的档位：**原样发送**，不做白名单过滤。
	*
	* 旧实现会把「目录没声明过的档位」静默换成 `undefined`（= 不带这个字段），
	* 于是用户选了 `high` 却发出一个没有档位的请求 —— 实际用的是厂商默认档，
	* 而界面上仍显示 `high`。这是**静默改档**，用户无从发现。
	*
	* 现在一律原样发：真的不被网关接受时，{@link #stream} 里那条
	* 「400 + 点名 reasoning_effort → 按网关念出的白名单降一档重发」的兜底会接手 ——
	* 那是**网关明确拒绝之后**的显式自适应，与静默改写是两回事。
	* @param _config - 已解析配置（保留参数位，避免调用点改动）。
	* @param options - 生成选项。
	* @returns 要写进请求体的档位；用户没选就是 `undefined`。
	*/
	async #declaredEffort(_config, options) {
		return options.reasoningEffort;
	}
	/** 收集两个凭据来源并按优先级挑选（`stored → environment`；没有字面量与 auth.json 兜底）。 */
	async #resolveKey(ref) {
		const stored = await this.#deps.resolveStored?.(ref);
		const environment = this.#deps.resolveEnvironment?.(ref);
		return pickApiKey({
			...stored === void 0 ? {} : { stored },
			...environment === void 0 ? {} : { environment }
		}).key;
	}
	/**
	* 把一次尝试的结果交给用量端口（旁路：绝不因为统计失败而改变请求结果）。
	* @param account - 服务这次请求的账号 ref。
	* @param model - 模型 id。
	* @param outcome - 成功或失败。
	* @param counts - 本次累计的四个 token 计数。
	* @param failureKind - 失败分类（成功时不传）。
	*/
	#recordUsage(account, model, outcome, counts, failureKind) {
		const port = this.#deps.usage ?? NOOP_USAGE_PORT;
		try {
			port.record({
				vendor: "opendesign",
				account,
				outcome,
				...model === void 0 ? {} : { model },
				...counts,
				...failureKind === void 0 ? {} : { failureKind }
			});
		} catch (error) {
			console.warn("[dsh-llm-account] could not record the usage sample:", error);
		}
	}
	/**
	* 拉目录并解析（TTL 缓存 + 并发去重）。
	*
	* 缓存与在途请求都按**「基地址 + 密钥」**分键：换账号或换基地址 → 新键 →
	* 不复用旧请求（2026-11-05 外部审查 F15）。取消与超时的语义见
	* `core/catalog-flight.ts`。
	* @param config - 已填默认值的配置。
	* @param signal - 宿主的取消信号（只影响**本调用方**的等待）。
	* @param fresh - 绕过缓存与在途请求重读（刷新按钮）。
	* @returns 目录条目。
	*/
	async #catalog(config, signal, fresh = false) {
		const key = await this.#catalogKey();
		return await this.#catalogFlight.read(catalogKeyOf(config.apiBase, key), {
			...signal === void 0 ? {} : { signal },
			fresh
		});
	}
	/**
	* 真正打一次目录端点。
	*
	* `signal` 由 `catalog-flight` 传入，**已经合并**了调用方取消与 10 秒内部超时
	* （F17：原来写的是 `signal ?? timeout`，调用方一给 signal，上限就没了）。
	* @param apiBase - 目录端点基地址。
	* @param key - 目录请求用的推理密钥。
	* @param signal - 已合并的取消信号。
	* @returns 目录条目。
	*/
	async #fetchCatalog(apiBase, key, signal) {
		const { url, headers } = catalogRequest(apiBase, key);
		const response = await this.#deps.fetchImpl(url, {
			headers,
			signal
		});
		if (!response.ok) throw new LlmError(`Open Design models endpoint returned ${response.status}`, "PROVIDER_HTTP_ERROR", { status: response.status });
		const result = await readBoundedJsonResult(response, 1048576);
		if (result.kind !== "json") throw new LlmError("Open Design models endpoint returned empty or invalid JSON", "DISCOVERY_FAILED");
		return parseCatalog(result.value).entries;
	}
	/**
	* 目录请求用的推理密钥：优先当前生效账号，其次第一个已配置账号。
	*
	* 目录是**厂商级**资源，但网关要鉴权 —— 任意一个可用账号的密钥都能读到同一份目录。
	* 一个账号都没有时返回 `undefined`，请求照旧发出（端点会回 401，界面显示「目录读取失败」
	* 而不是假装「这个厂商没有模型」）。
	* @returns 可用的推理密钥，或 `undefined`。
	*/
	async #catalogKey() {
		let views;
		try {
			views = await this.#deps.accounts.list();
		} catch {
			return;
		}
		if (!Array.isArray(views) || views.length === 0) return void 0;
		const ref = (views.find((view) => view.active === true) ?? views.find((view) => view.configured === true) ?? views[0])?.ref;
		if (typeof ref !== "string" || ref === "") return void 0;
		return this.#resolveKey(ref);
	}
	/**
	* 当前是否**至少有一个**可用的账号条目。
	*
	* 「可用」= 账号端口能列出条目，且凭据能解析出 key（与发请求时的判定一致）。
	* 读账号/读凭据失败时返回 `true`（**宁可放过**）：一次读失败不该把整个模型
	* 列表清空，那比多列几个用不了的模型更糟。
	* @returns 是否有账号。
	*/
	async #hasAnyAccount() {
		let rows;
		try {
			rows = await this.#deps.accounts.list();
		} catch {
			return true;
		}
		if (rows.length === 0) return false;
		/**
		* 有条目但全都解析不出 key（凭据被删）：视为「没有可用账号」。
		*
		* **判定必须与实际解析路径一致**（2026-11-04 外部审查 U09）：`stream` 走
		* `resolveStored → resolveEnvironment` 两个来源，而这里原来只看 `resolveStored`。
		* 「密钥配在环境变量里」的用户因此会看到空模型列表，却能正常聊天。
		*
		* 两种来源都没注入时**仍按「无法判定」放过**（原有语义，不能弄丢）。
		*/
		for (const row of rows) try {
			const stored = this.#deps.resolveStored;
			const environment = this.#deps.resolveEnvironment;
			if (stored === void 0 && environment === void 0) return true;
			if (stored !== void 0 && await stored(row.ref) !== void 0) return true;
			if (environment !== void 0 && environment(row.ref) !== void 0) return true;
		} catch {
			return true;
		}
		return false;
	}
	/**
	* 一次请求内最多试几个账号（2026-10-30）。
	*
	* 与宿主层重试共用同一个上限（`autoContinueMaxAttempts`），用户设 5 次就是 5 次。
	* 读不到/非正数时退回 {@link MAX_TRIED}。
	* @returns 上限。
	*/
	#maxTried() {
		const value = this.#deps.maxTried?.();
		return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 16;
	}
	/**
	* 额度用尽后换模型的判定。
	*
	* 只在**所有账号都被拒绝**之后调用，且必须先过开关（`autoSwitchModel`，默认关闭）。
	*
	* 四级优先由 `core/model-fallback` 的纯函数实现：同网关同名 → 跨网关同名 →
	* 同网关异名（按上下文窗口与推理档位接近度收窄）→ 跨网关异名；同一级里随机。
	* @param options - 当前请求。
	* @returns 替代目标；开关关着 / 不该换 / 没有候选时都是 `undefined`。
	*/
	async #fallbackModel(options, failureKind) {
		if (this.#deps.autoSwitchModel?.() !== true) return void 0;
		const candidates = await this.#deps.fallbackCandidates?.();
		if (candidates === void 0 || candidates.length === 0) return void 0;
		let currentMeta = {};
		try {
			const entry = (await this.#catalog(resolveConfig(this.#deps.config()))).find((item) => item.id === options.model);
			if (entry !== void 0) currentMeta = {
				...entry.contextWindow === void 0 ? {} : { contextWindow: entry.contextWindow },
				...entry.efforts === void 0 ? {} : { effortCount: entry.efforts.length }
			};
		} catch {}
		if (failureKind === "network") noteNetworkFailure(options.provider);
		const picked = pickFallbackModel({
			provider: options.provider,
			model: options.model,
			...currentMeta
		}, candidates.map((item) => ({
			provider: item.provider,
			model: item.model,
			...item.contextWindow === void 0 ? {} : { contextWindow: item.contextWindow },
			...item.effortCount === void 0 ? {} : { effortCount: item.effortCount },
			...item.inputModalities === void 0 ? {} : { inputModalities: item.inputModalities }
		})), {
			excludeProviders: failureKind === "network" ? recentlyNetworkDown() : [],
			requiresImages: hasImageInput(options.messages)
		});
		if (picked === void 0) return void 0;
		this.#deps.onModelFallback?.({
			provider: options.provider,
			model: options.model
		}, picked);
		return picked;
	}
	/**
	* 把一次尝试的异常分类成账号级拒绝；返回 `undefined` 表示这是请求级失败
	* （换账号没有意义），调用方应原样上抛。
	*/
	#classify(error) {
		if (error instanceof LlmError && error.code === "CONTEXT_WINDOW_EXCEEDED") return void 0;
		if (error instanceof OpenDesignStreamFailure) {
			const rejection = classifyOpenDesignFailure(error.status, error.body);
			if (rejection === void 0) return void 0;
			return {
				rejection,
				thrown: openDesignLlmError(rejection, error.status, error)
			};
		}
		if (error instanceof LlmError) {
			if (error.code === ABORTED_CODE) return void 0;
			if (error.code === "LLM_REQUEST_TIMEOUT" || error.code === "LLM_STREAM_IDLE_TIMEOUT") {
				const rejection = classifyOpenDesignFailure(0, { message: error.message });
				if (rejection === void 0) return void 0;
				return {
					rejection,
					thrown: error
				};
			}
			return;
		}
		const rejection = classifyOpenDesignFailure(0, { message: error instanceof Error ? error.message : String(error) });
		if (rejection === void 0) return void 0;
		return {
			rejection,
			thrown: openDesignLlmError(rejection, void 0, error)
		};
	}
	/** 识别「调用方中止」（`transport.ts` 未导出该码，故比字面量）。 */
	#isAbort(error) {
		return error instanceof LlmError && error.code === ABORTED_CODE;
	}
	/** 消费前已中止时抛出宿主认识的中止错误。 */
	#abortError(signal) {
		return signal?.reason === void 0 ? new LlmError("the caller aborted the request", ABORTED_CODE) : new LlmError("the caller aborted the request", ABORTED_CODE, { cause: signal.reason });
	}
};
/**
* 造一个 Open Design 适配器实例（注册到宿主路由由入口完成）。
* @param deps - 配置读取、轮换引擎、端口与 I/O 注入点。
* @returns 宿主 `LlmAdapter` 子类实例。
*/
function createOpenDesignAdapter(deps) {
	return new OpenDesignAdapter(deps);
}
//#endregion
//#region src/vendors/opendesign/accounts.ts
/**
* Open Design 账号端口：真源在设置文档（命名空间 `llm-opendesign`），每个操作
* **先写意图日志、再提交设置变更、提交成功后 `settle`**（设计 §6.4.5、§7.1；Review Focus 5）。
*
* 形状以 `opencode/accounts.ts` 为模板（计划 §2.4），按 Open Design 的账号事实扩展：
* - 设置命名空间 `llm-opendesign`（计划 §1）；
* - 账号条目 `{ id, name, apiKeyEnv, controlKeyEnv?, workspaceId? }`：`apiKeyEnv` 是**推理**
*   密钥的槽（runtime key），`controlKeyEnv` 是**控制面**密钥的槽（额度/账单接口用），
*   `workspaceId` 是这台机器上该账号的工作区（vela 周期额度查询用）；
* - 顶层 `apiKeyEnv` 是**当前账号**（`select` 写它、`move` 把队首写回它），缺省
*   {@link OPENDESIGN_DEFAULT_REF}；
* - 账号身份一律是**凭据引用名 ref**（`accountRef("opendesign", label)` 的产物或存量文档里
*   用户手写的引用名），存在条目的 `apiKeyEnv` 字段里。`name` 只用于展示，改名**绝不**重新
*   推导 ref（Task 4 复核护栏）。
*
* **两个凭据槽**：一个账号最多占两个凭据槽（推理 + 控制面）。控制面槽的解析顺序是
* 「条目里合法的 `controlKeyEnv`」→「由 ref 派生的 `_CONTROL` 槽」（{@link opendesignControlRef}）；
* 默认槽（`apiKeyEnv` 恰好是 {@link OPENDESIGN_DEFAULT_REF} 的那一个）的派生控制槽是
* {@link OPENDESIGN_DEFAULT_CONTROL_REF}（计划 §1）。`remove` 把**两个**槽都记进
* `credentialCleanupRefs` —— 只记一个会让控制面密钥在账号删除后永远留在凭据库里。
*
* **写回纪律**：改条目时按字段覆盖（改 `name`、保留其它字段），改数组时只摘除目标条目，
* 所以**存量文档里的其它字段与其它条目都原样保留**。本模块从不写入明文密钥：新条目只有
* 引用名，`key` / `controlKey` 一律走凭据服务。
*
* **修订号冲突**（Review Focus 5）：`mutate` 抛 `SETTINGS_CONFLICT` 时**重读 → 用新修订号
* 重放本次操作**，不覆盖对方的写入；`build` 每轮都拿刚读到的文档重算 ops。
*
* **意图与身份**：`add` 在 `append` **之前**解析出 ref 并写进意图（`{ kind: "add", ref, label }`）；
* `controlKeyEnv` / `workspaceId` 不进意图 —— 意图携带的字段是**身份与去向**，这两个字段
* 每轮从最新文档重算即可（它们由本次调用决定，不依赖旧文档），而 `AccountIntentKind` 是封闭
* 联合，新增字段类型不属于本任务范围。提交还会按最新文档再判一次身份（ref 已在账号表里就
* 不再追加条目、不再写凭据槽）。所有不改状态就可能失败的校验（标签、密钥、账号数上限、没有
* 空闲 ref）都跑在 `append` 之前。
*
* 本任务**不**做：模型可见性（在适配器侧）、套餐过滤、按模型绑定的额外规则。
* @module dsh-llm-account/src/vendors/opendesign/accounts
*/
/** 设置命名空间（计划 §1，全局约束，不得更改）。 */
const OPENDESIGN_SETTINGS_NS = "llm-opendesign";
/** 本端口所属的 provider 路由（ref 生成用的厂商段）。 */
const VENDOR = "opendesign";
/** 顶层默认账号的推理凭据引用名（计划 §1）。 */
const OPENDESIGN_DEFAULT_REF = "OPENDESIGN_API_KEY";
/** 顶层默认账号的控制面凭据引用名（计划 §1）。 */
const OPENDESIGN_DEFAULT_CONTROL_REF = "OPENDESIGN_CONTROL_KEY";
/** 账号条目的凭据引用字段（推理密钥槽）。 */
const REF_FIELD = "apiKeyEnv";
/** 账号条目的控制面凭据引用字段（额度/账单密钥槽）。 */
const CONTROL_FIELD = "controlKeyEnv";
/** 账号条目的工作区字段（vela 周期额度查询用）。 */
const WORKSPACE_FIELD = "workspaceId";
/** 账号条目的展示名称字段。 */
const LABEL_FIELD = "name";
/**
* 账号条目的**默认名称**（登录时拿到的邮箱，2026-10-22 需求）。
*
* 为什么需要单独存：用户改名会覆盖 `name`，而原始邮箱就此丢失 ——
* 「不想用自定义名了就恢复默认」这件事就做不到了。
*
* **兼容性**：老账号没有这个字段。读取方要能降级：
* - 有它 → 「恢复默认名称」可用；
* - 没有它 → 该菜单项不可用（不猜、不编一个名称出来）。
*
* 它只在登录落库时写一次，`rename` **永不改它** —— 默认值不该被用户的改名影响。
*/
const DEFAULT_LABEL_FIELD = "defaultName";
/** 账号条目的标识字段。 */
const ID_FIELD = "id";
/** 账号条目数组字段。 */
const ACCOUNTS_FIELD = "accounts";
/** 当前固定账号字段（顶层 `apiKeyEnv`）。 */
const ACTIVE_FIELD = "apiKeyEnv";
/** 全局顺序字段（`vendor:ref` 键；三家文档保存同一份）。 */
const ORDER_FIELD = "accountOrder";
/** 自动切换开关字段（`autoSwitch` 落库是三家共用的可靠性机制）。 */
const AUTO_SWITCH_FIELD = "autoSwitch";
/**
* 待清理凭据引用数组字段。删除账号只**记录**待清理的 ref（推理槽 + 控制面槽），真正
* `credentials.unset` 留给确认该 ref 不再被引用的清理动作。
*/
const CLEANUP_FIELD = "credentialCleanupRefs";
/** ref 撞名时的后缀尝试上限（与另两家的同一上限）。 */
const MAX_REF_ATTEMPTS = 128;
/**
* 修订号冲突后的重放轮数上限。冲突是并发写的正常结果，重读即可推进；给上限是为了
* 不在持续争用下无限循环，耗尽后把最后一次冲突错误抛给调用方。
*/
const MAX_CONFLICT_RETRIES = 8;
/** 派生的控制面槽后缀（`<ref>_CONTROL`）。 */
const CONTROL_SUFFIX = "_CONTROL";
/** 判定一个值是否为「普通对象」（排除 `null` 与数组）。 */
function isRecord$3(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 文档里的账号数组（形状不可信，`null` 与非数组一律当空）。 */
function rawAccounts(value) {
	const accounts = value[ACCOUNTS_FIELD];
	return Array.isArray(accounts) ? accounts : [];
}
/** 文档里的待清理引用数组（写回时同样原样保留）。 */
function rawCleanupRefs(value) {
	const refs = value[CLEANUP_FIELD];
	return Array.isArray(refs) ? refs : [];
}
/** 读一个合法凭据引用名（不合法的值一律当缺失）。 */
function refValue(value) {
	const ref = normalizeKey(value);
	return ref !== void 0 && CREDENTIAL_REF_PATTERN.test(ref) ? ref : void 0;
}
/** 读一个账号条目的 ref（推理槽），读不到时为 `undefined`。 */
function refOf(item) {
	if (!isRecord$3(item)) return void 0;
	return refValue(item[REF_FIELD]);
}
/** 读一个账号条目的展示名称。 */
function labelOf(item) {
	if (!isRecord$3(item)) return void 0;
	return normalizeKey(item[LABEL_FIELD]);
}
/**
* 读一个账号条目的**默认名称**（登录时的邮箱）。
*
* `undefined` 有两种情况，对「恢复默认名称」而言是同一件事（都不可用）：
* - 老账号没有这个字段（2026-10-22 之前建的）；
* - 字段存在但是空白。
*
* 不降级成「ref 里那段转义文本」—— 那是凭据槽名，不是用户能认的邮箱。
* @param item - 账号条目（任意形状）。
* @returns 默认名称，或 `undefined`。
*/
function defaultLabelOf(item) {
	if (!isRecord$3(item)) return void 0;
	return normalizeKey(item[DEFAULT_LABEL_FIELD]);
}
/** 文档里是否已有这个账号条目。 */
function hasAccount(value, ref) {
	return rawAccounts(value).some((item) => refOf(item) === ref);
}
/**
* 由账号 ref 派生控制面凭据槽。
*
* 默认槽（{@link OPENDESIGN_DEFAULT_REF}）派生到 {@link OPENDESIGN_DEFAULT_CONTROL_REF}
* （计划 §1 的两个默认引用名）；其余账号派生到 `<ref>_CONTROL`。派生的槽名必满足凭据引用名
* 的合法字符集（ref 本身合法，后缀只有字母与下划线）。
* @param ref - 账号的推理凭据引用名。
* @returns 控制面凭据引用名。
*/
function derivedControlRef(ref) {
	return ref === "OPENDESIGN_API_KEY" ? OPENDESIGN_DEFAULT_CONTROL_REF : `${ref}${CONTROL_SUFFIX}`;
}
/** 文档里承载某个账号的条目（形状不可信；找不到时为 `undefined`）。 */
function itemOf(value, ref) {
	return rawAccounts(value).find((item) => refOf(item) === ref);
}
/**
* 解析一个账号 **当前生效**的控制面凭据槽：条目里合法的 `controlKeyEnv` 优先（用户手写的
* 或历史文档里的槽名），没有时回落到派生槽（{@link derivedControlRef}）。
* @param value - 现读的设置文档。
* @param ref - 目标账号的推理凭据引用名。
* @returns 该账号的控制面凭据引用名。
*/
function opendesignControlRef(value, ref) {
	const entry = itemOf(value, ref);
	return (isRecord$3(entry) ? refValue(entry[CONTROL_FIELD]) : void 0) ?? derivedControlRef(ref);
}
/**
* 解析一个账号的工作区 id：条目 `workspaceId` 优先；只有文档整体仍是**单账号**形状时，
* 才兼容旧文档的顶层 `workspaceId` 回退。
*
* 单账号判定以有效账号条目为准，并计入显式的非默认顶层 ref；旧文档没有条目时，顶层
* 当前槽（缺省为默认 ref）就是唯一账号。默认槽不额外凑成第二个身份，避免 schema 的默认
* 值让单账号条目失去兼容回退。一旦存在两个不同身份，顶层值就不能归给其中任何一个。
* @param value - 现读的设置文档。
* @param ref - 目标账号的推理凭据引用名。
* @returns 工作区 id，或 `undefined`。
*/
function opendesignWorkspaceId(value, ref) {
	const entry = itemOf(value, ref);
	const declared = isRecord$3(entry) ? normalizeKey(entry[WORKSPACE_FIELD]) : void 0;
	if (declared !== void 0) return declared;
	const identities = /* @__PURE__ */ new Set();
	for (const item of rawAccounts(value)) {
		const itemRef = refOf(item);
		if (itemRef !== void 0) identities.add(itemRef);
	}
	const active = refValue(value[ACTIVE_FIELD]);
	if (active !== void 0 && active !== "OPENDESIGN_API_KEY") identities.add(active);
	if (identities.size === 0) identities.add(opendesignAccountSlot(value).ref);
	return identities.size === 1 && identities.has(ref) ? normalizeKey(value[WORKSPACE_FIELD]) : void 0;
}
/**
* 固定账号槽：**哨兵词汇只在这一个函数里决定**（缺失、空串与非法值都读作自动轮换）。
*
* `fallback` 是默认引用名 {@link OPENDESIGN_DEFAULT_REF}：顶层 `apiKeyEnv` 就叫这个名字时，
* `slot.ref` 恰好是「默认槽的 ref」。入口的 `pinnedRefOf`/`defaultRefOf` 与端口的
* `activeRefOf`（`list()` 的 active、`remove()` 的回落、`add()` 的返回）都读它。
* @param value - 现读的设置文档。
* @returns 归一化后的槽判定。
*/
function opendesignAccountSlot(value) {
	return readAccountSlot(value[ACTIVE_FIELD], { fallback: OPENDESIGN_DEFAULT_REF });
}
/**
* 读当前固定账号；`undefined` 表示自动轮换（字段缺失、空串与非法引用名都算自动）。
* @param value - 现读的设置文档。
* @returns 固定账号的 ref，或 `undefined`（自动轮换）。
*/
function activeRefOf(value) {
	return opendesignAccountSlot(value).pinned ?? void 0;
}
/** 标签必须是可展示的非空文本（空标签会渲染成一行没有名字的账号）。 */
function requireLabel(label) {
	const next = normalizeKey(label);
	if (next === void 0) throw new Error("llm-opendesign: account name must not be blank");
	return next;
}
/** 密钥必须是可用的非空文本（空值/纯空白永远不该写进凭据服务）。 */
function requireKey(key, field) {
	const next = normalizeKey(key);
	if (next === void 0) throw new Error(`llm-opendesign: ${field} must not be blank`);
	return next;
}
/** 修订号过期（`SettingsPort.mutate` 的约定错误形状）。 */
function isSettingsConflict(error) {
	return isRecord$3(error) && error.code === "SETTINGS_CONFLICT";
}
/** 未知账号 ref（改名/换 key/固定/排序时用）。 */
function unknownRef(ref) {
	return /* @__PURE__ */ new Error(`llm-opendesign: unknown account ref "${ref}"`);
}
/** 账号数超限（与另两家同一上限与同一拒绝姿态）。 */
function tooManyAccounts() {
	return /* @__PURE__ */ new Error(`llm-opendesign: Open Design supports at most 20 accounts`);
}
/**
* 给新账号挑一个未被占用的 ref：先是 {@link opendesignAccountRef} 的产物，撞名时加数字后缀
* （`_2`、`_3`…）。
*
* 占用集合 = 现有账号条目的 ref ∪ 它们的控制面槽 ∪ 待清理的 ref ∪ 顶层当前账号引用。
* 这条护栏是 Review Focus 1 的机器化保证：两个账号永远不会共用同一个凭据槽，否则它们会
* 互相污染失效标记与额度。
* @param value - 当前设置文档。
* @param label - 新账号的展示名称。
* @returns 未被占用的 ref。
*/
function freeRef(value, label) {
	const occupied = /* @__PURE__ */ new Set();
	for (const item of rawAccounts(value)) {
		const ref = refOf(item);
		if (ref === void 0) continue;
		occupied.add(ref);
		occupied.add(opendesignControlRef(value, ref));
	}
	for (const item of rawCleanupRefs(value)) {
		const ref = normalizeKey(item);
		if (ref !== void 0) occupied.add(ref);
	}
	const fallback = normalizeKey(value[REF_FIELD]);
	if (fallback !== void 0) occupied.add(fallback);
	const first = opendesignAccountRef(label);
	if (!occupied.has(first)) return first;
	for (let suffix = 2; suffix <= MAX_REF_ATTEMPTS; suffix += 1) {
		const candidate = `${first}_${suffix}`;
		if (!occupied.has(candidate)) return candidate;
	}
	throw new Error(`llm-opendesign: no free credential reference for name "${label}"`);
}
/**
* 由账号标签推导 Open Design 的账号 ref（同时用作推理凭据槽名）。
*
* 形状为 `DSH_LLM_ACCOUNT_OPENDESIGN_<LABEL>_<HASH>`（`core/accounts.ts` 的 `accountRef`，
* 验收 §7.3 要求凭据写入这套槽位）。标签先转大写并把非 `[A-Za-z0-9_]` 的字符替换成 `_`，
* 后缀是原始标签的短哈希 —— 因此「标签不同、转义后同名」也会得到两个不同 ref。结果必满足
* 凭据引用名的合法字符集 `^[A-Za-z_][A-Za-z0-9_]*$`。
* @param label - 用户可见名称。
* @returns 该账号的 ref，可安全用作凭据槽名。
*/
function opendesignAccountRef(label) {
	return accountRef(VENDOR, label);
}
/** Open Design 的账号端口（设置变更实现）。 */
var OpenDesignAccountsImpl = class {
	#deps;
	/**
	* @param deps - 设置、凭据与意图日志三个端口。
	*/
	constructor(deps) {
		this.#deps = deps;
	}
	/**
	* @returns 账号行视图：身份取自 `apiKeyEnv`，`configured` 来自凭据服务。
	*
	* **只列文档里的真账号条目**（与另两家同一姿态：不再合成默认槽行）：顶层 `apiKeyEnv` 那个
	* 引用名只表示「当前账号是谁」，它的行在账号条目里（`open-design login` 与「添加账户」都
	* 会写条目）。当前账号显示在第一行（`moveFirst`，读时提位，不写设置）：`select` 写顶层
	* `apiKeyEnv`、`move` 把队首写回它，所以列表顺序必须让用户一眼看出谁在服务。
	*/
	async list() {
		const snapshot = await this.#deps.settings.describe(OPENDESIGN_SETTINGS_NS);
		const slot = opendesignAccountSlot(snapshot.value);
		const views = rawAccounts(snapshot.value).map((item) => ({
			ref: refOf(item),
			label: labelOf(item),
			defaultLabel: defaultLabelOf(item)
		})).filter((item) => item.ref !== void 0).map((item) => ({
			ref: item.ref,
			label: item.label ?? item.ref,
			...item.defaultLabel === void 0 ? {} : { defaultLabel: item.defaultLabel },
			configured: false,
			active: item.ref === slot.pinned
		}));
		const unique = dedupeByRef(moveFirst(views, slot.ref));
		const order = globalOrderOfVendor(unique.map((view) => view.ref), snapshot.value[ORDER_FIELD], VENDOR);
		const byRef = new Map(unique.map((view) => [view.ref, view]));
		const ordered = order.map((ref) => byRef.get(ref)).filter((view) => view !== void 0);
		const info = await this.#deps.credentials.describe(ordered.map((view) => view.ref));
		return ordered.map((view) => ({
			...view,
			configured: info[view.ref]?.configured === true
		}));
	}
	/**
	* 追加一个账号。
	*
	* **ref 在写意图之前解析**：它先进意图（`{ kind: "add", ref, label }`）、再进提交，提交用的
	* 就是这一个 ref。于是崩溃重放**按 ref 对齐**就够了 —— 同名标签合法（`_2` 后缀），按 label
	* 重新推导分不清「已提交但凭据没写成」「根本没提交」与「同名的存量账号」，会造出重复账号
	* 或把密钥写到错的账号上。
	*
	* **两个凭据槽都在提交之后写**：先落条目、再 `credentials.set(ref, key)`、
	* `credentials.set(controlRef, controlKey)`（与另两家「先条目后凭据」的次序一致）。任一步写
	* 失败都留下未决意图：重放能确认条目已经落地，但**补不回密钥** —— 那条账号会保持
	* `configured: false`，直到用户重新提供密钥。
	*
	* **提交是幂等的**：每一轮（含冲突重试）都拿**刚读到的**文档再判一次身份 —— 冻结的 ref
	* 已经在账号表里就不再追加第二个条目，也不再写凭据槽。
	*
	* 所有**不改状态就可能失败**的校验（标签、两把密钥、账号数上限、没有空闲 ref）都跑在
	* `append` 之前，因此日志里不会留下一条永远应用不了的意图。唯一一条「`append` 之后才可能
	* 失败」的校验是并发填满账号表：那次拒绝**必须先把意图收尾**（见 `#settleQuietly`），否则
	* 日志里会留下一条每次重放都抛错的 `add`，而 `IntentLog.replay` 不吞 `apply` 的错误。
	* @param input - 展示名称、可选的两把密钥与工作区。
	* @returns 新账号的视图。
	*/
	async add(input) {
		const label = requireLabel(input.label);
		const key = input.key === void 0 ? void 0 : requireKey(input.key, "API key");
		const controlKey = input.controlKey === void 0 ? void 0 : requireKey(input.controlKey, "control key");
		const workspaceId = normalizeKey(input.workspaceId);
		const snapshot = await this.#deps.settings.describe(OPENDESIGN_SETTINGS_NS);
		if (rawAccounts(snapshot.value).length >= 20) throw tooManyAccounts();
		const ref = freeRef(snapshot.value, label);
		const controlRef = derivedControlRef(ref);
		const document = await this.#transaction("add", {
			ref,
			label
		}, async (intent) => {
			const { result: applied, value: current } = await this.#mutate(async (value) => {
				if (hasAccount(value, ref)) return {
					ops: [],
					result: false
				};
				const accounts = rawAccounts(value);
				if (accounts.length >= 20) {
					await this.#settleQuietly(intent);
					throw tooManyAccounts();
				}
				const entry = {
					[ID_FIELD]: ref,
					[LABEL_FIELD]: label,
					[DEFAULT_LABEL_FIELD]: label,
					[REF_FIELD]: ref,
					[CONTROL_FIELD]: controlRef
				};
				if (workspaceId !== void 0) entry[WORKSPACE_FIELD] = workspaceId;
				const ops = [{
					op: "set",
					path: [ACCOUNTS_FIELD],
					value: [...accounts, entry]
				}];
				if (accounts.length === 0) ops.push({
					op: "set",
					path: [ACTIVE_FIELD],
					value: ref
				});
				return {
					ops,
					result: true
				};
			});
			if (applied) {
				if (key !== void 0) await this.#deps.credentials.set(ref, key);
				if (controlKey !== void 0) await this.#deps.credentials.set(controlRef, controlKey);
			}
			return current;
		});
		return {
			ref,
			label,
			configured: (await this.#deps.credentials.describe([ref]))[ref]?.configured === true,
			active: activeRefOf(document) === ref
		};
	}
	/**
	* 只改展示名称。**绝不**重新推导 ref：ref 是账号的身份键（也是两个凭据槽的名字来源），
	* 重推会让顺序、当前账号标记与凭据全部脱钩。
	* @param ref - 目标账号的 ref。
	* @param label - 新名称。
	*/
	async rename(ref, label) {
		const next = requireLabel(label);
		await this.#require(ref);
		await this.#transaction("rename", {
			ref,
			label: next
		}, () => this.#mutate((value) => ({
			ops: [{
				op: "set",
				path: [ACCOUNTS_FIELD],
				value: rawAccounts(value).map((item) => {
					if (refOf(item) !== ref || !isRecord$3(item)) return item;
					/**
					* **改名时若还没有默认名，先把当前名存进去**（2026-10-22 补）。
					*
					* 为什么：`defaultName` 是 v0.9.0 才加的字段，之前建的账号都没有它。
					* 那些账号一旦改名，原始名称就**永久丢失** —— 实际情况「改名后还原默认
					* 名称也没有」，正是这个原因（菜单项因为 `defaultLabel === undefined`
					* 而不显示）。
					*
					* 在这里补写是唯一可靠的时机：此刻 `item[LABEL_FIELD]` 还是**改名前的值**，
					* 而它几乎必然就是登录时那个名字（用户第一次改名时，当前名 = 默认名）。
					*
					* 对「已经改过名但没有 defaultName」的账号（历史数据），这里存下的是
					* 上一次的名字而不是最初的 —— 无法更准，但至少让「恢复」从此可用，
					* 且不会编造一个假名字。
					*/
					const preserved = defaultLabelOf(item) === void 0 && normalizeKey(item[LABEL_FIELD]) !== void 0 ? { [DEFAULT_LABEL_FIELD]: item[LABEL_FIELD] } : {};
					return {
						...item,
						...preserved,
						[LABEL_FIELD]: next
					};
				})
			}],
			result: void 0
		})));
	}
	/**
	* 把展示名称**恢复成登录时的默认名称**。
	*
	* 语义：等价于 `rename(ref, defaultLabel)`，但**必须由账号自己记录的默认名驱动**，
	* 不能由调用方传一个「它以为的默认名」进来 —— 那会把「默认值」变成另一个可被改写的字段。
	*
	* 老账号没有 `defaultName` 时抛错（而不是静默无操作）：界面上那个菜单项本来就会
	* 因为 `view.defaultLabel === undefined` 而不显示，能走到这里说明有人直接调了远程方法，
	* 静默失败会让它以为成功了。
	* @param ref - 目标账号的 ref。
	*/
	async restoreDefaultLabel(ref) {
		await this.#require(ref);
		const fallback = defaultLabelOf(rawAccounts((await this.#deps.settings.describe(OPENDESIGN_SETTINGS_NS)).value).find((item) => refOf(item) === ref));
		if (fallback === void 0) throw new Error(`llm-opendesign: account "${ref}" has no recorded default name`);
		await this.rename(ref, fallback);
	}
	/**
	* 把工作区写进**这个账号自己的条目**（多账号兼容的关键，2026-10-20）。
	*
	* 为什么必须逐账号：周期额度只来自 `vela billing preflight`，它按 `workspaceId` 查。
	* 旧实现把登录发现的工作区写进**顶层** `workspaceId`，而顶层是所有账号共用的回退：
	* 第二个账号登录后会把顶层改成它自己的工作区，于是第一个账号（自己没配）回退到顶层，
	* 拿到的是**第二个账号的工作区**，额度就显示错了人。
	*
	* 空值不写：`undefined` / 空串表示「这次没发现到」，不该把已有值擦掉。
	* @param ref - 目标账号的 ref。
	* @param workspaceId - 工作区 id。
	*/
	async setWorkspace(ref, workspaceId) {
		const next = normalizeKey(workspaceId);
		if (next === void 0) return;
		await this.#require(ref);
		await this.#transaction("set-workspace", {
			ref,
			workspaceId: next
		}, () => this.#mutate((value) => ({
			ops: [{
				op: "set",
				path: [ACCOUNTS_FIELD],
				value: rawAccounts(value).map((item) => refOf(item) === ref && isRecord$3(item) ? {
					...item,
					[WORKSPACE_FIELD]: next
				} : item)
			}],
			result: void 0
		})));
	}
	/**
	* 换推理密钥：只写凭据服务，设置文档一个字都不动（Global Constraints：文档里只允许出现
	* 凭据引用名）。与其它操作一样先写意图，凭据写入成功后才收尾。
	* @param ref - 目标账号的 ref。
	* @param key - 新密钥（空值/纯空白直接拒绝）。
	*/
	async replaceKey(ref, key) {
		const next = requireKey(key, "API key");
		await this.#require(ref);
		await this.#transaction("replace-key", { ref }, async () => {
			await this.#deps.credentials.set(ref, next);
		});
	}
	/**
	* 移除账号：条目、必要时当前账号标记，并把**两个**凭据引用（推理槽 + 控制面槽）记进
	* `credentialCleanupRefs`。**真正删凭据不在本操作内**：只记录，等清理动作确认该 ref 不再
	* 被引用后再 `credentials.unset`。
	*
	* 当前账号的回落顺序：摘掉条目后，若当前账号就是被删的那个，回落到**剩余列表的第一个**；
	* 删空了才回到默认引用名 {@link OPENDESIGN_DEFAULT_REF}。
	*
	* 幂等：ref 已不在账号表里时什么都不写（重放一次已提交的移除不会产生多余写入）。
	* @param ref - 目标账号的 ref。
	*/
	async remove(ref) {
		if (!hasAccount((await this.#deps.settings.describe("llm-opendesign")).value, ref)) return;
		await this.#transaction("remove", { ref }, () => this.#mutate((value) => {
			const accounts = rawAccounts(value).filter((item) => refOf(item) !== ref);
			const controlRef = opendesignControlRef(value, ref);
			const ops = [{
				op: "set",
				path: [ACCOUNTS_FIELD],
				value: accounts
			}, {
				op: "set",
				path: [CLEANUP_FIELD],
				value: [
					...rawCleanupRefs(value).filter((item) => item !== ref && item !== controlRef),
					ref,
					controlRef
				]
			}];
			if (activeRefOf(value) === ref) {
				const next = accounts.map((item) => refOf(item)).find((candidate) => candidate !== void 0);
				ops.push({
					op: "set",
					path: [ACTIVE_FIELD],
					value: next ?? "OPENDESIGN_API_KEY"
				});
			}
			return {
				ops,
				result: void 0
			};
		}));
	}
	/**
	* 固定账号或回到自动轮换。
	*
	* 可选的目标是账号条目自己的 ref；顶层 `apiKeyEnv` 当前是个合法引用名时，也允许固定到它
	* （`list()` 里当前账号被提到第一行，页面拿这一行的 ref 回来固定时必须成立）。
	* 写回的就是这个 ref 本身（`apiKeyEnv` 就是当前账号，没有槽 id 空间）。
	* @param ref - 目标账号的 ref；`null` 表示自动轮换（写回默认引用名）。
	*/
	async select(ref) {
		if (ref !== null) {
			const snapshot = await this.#deps.settings.describe(OPENDESIGN_SETTINGS_NS);
			if (!hasAccount(snapshot.value, ref) && ref !== opendesignAccountSlot(snapshot.value).ref) throw unknownRef(ref);
		}
		await this.#transaction("select", ref === null ? {} : { ref }, () => this.#mutate(() => ({
			ops: [{
				op: "set",
				path: [ACTIVE_FIELD],
				value: ref ?? "OPENDESIGN_API_KEY"
			}],
			result: void 0
		})));
	}
	/**
	* 调整账号顺序。Open Design 的能力清单里 `reorder` 为真，所以本适配器**实现**它：用
	* `core/accounts` 的 `reorder` 算出新顺序，落到 `accounts` 数组。
	*
	* 同时把顶层 `apiKeyEnv` 指向移动后的队首（与 opencode 同一后果）：「列表首项 = 当前账号」
	* 是不变量，避免排序后当前账号与列表首项不一致。
	* @param ref - 目标账号的 ref。
	* @param toIndex - 移动后的最终下标；越界时 `reorder` 夹到两端。
	*/
	async move(ref, toIndex) {
		await this.#require(ref);
		await this.#transaction("move", {
			ref,
			toIndex
		}, () => this.#mutate((value) => {
			const accounts = rawAccounts(value);
			const order = [];
			const seen = /* @__PURE__ */ new Set();
			for (const item of accounts) {
				const itemRef = refOf(item);
				if (itemRef === void 0 || seen.has(itemRef)) continue;
				seen.add(itemRef);
				order.push(itemRef);
			}
			const next = reorder(order, ref, toIndex);
			const byRef = /* @__PURE__ */ new Map();
			const extras = [];
			for (const item of accounts) {
				const itemRef = refOf(item);
				if (itemRef === void 0 || byRef.has(itemRef)) extras.push(item);
				else byRef.set(itemRef, item);
			}
			const head = next[0];
			const active = activeRefOf(value);
			const orderChanged = next.join("\0") !== order.join("\0");
			const activeChanged = head !== void 0 && active !== head;
			if (!orderChanged && !activeChanged) return {
				ops: [],
				result: void 0
			};
			const ops = [];
			if (orderChanged) ops.push({
				op: "set",
				path: [ACCOUNTS_FIELD],
				value: [...next.map((candidate) => byRef.get(candidate)), ...extras]
			});
			if (activeChanged) ops.push({
				op: "set",
				path: [ACTIVE_FIELD],
				value: head
			});
			return {
				ops,
				result: void 0
			};
		}));
	}
	/**
	* 写全局顺序（`vendor:ref`；三家文档保存同一份）。
	* @param order - 全局顺序键。
	*/
	async setOrder(order) {
		const clean = order.filter((key) => typeof key === "string" && key.trim() !== "");
		await this.#mutate(() => ({
			ops: [{
				op: "set",
				path: [ORDER_FIELD],
				value: clean
			}],
			result: void 0
		}));
	}
	/**
	* 写自动切换开关（`autoSwitch` 落库是三家共用的可靠性机制）。
	* @param value - 开关值。
	*/
	async setAutoSwitch(value) {
		await this.#transaction("auto-switch", { value }, () => this.#mutate(() => ({
			ops: [{
				op: "set",
				path: [AUTO_SWITCH_FIELD],
				value
			}],
			result: void 0
		})));
	}
	/**
	* 一次完整事务：先 `append` 意图，再交给 `submit`，全部成功后才 `settle`。顺序不能颠倒：
	* 崩溃时留下的未决意图正是重放的依据。
	* @param kind - 意图类型。
	* @param fields - 意图携带的 ref/label/toIndex/value。
	* @param submit - 真正的提交动作；收到这条意图，便于在「已经 append、才发现不该提交」的
	*   路径上先把它收尾再抛（见 `#settleQuietly`）。
	* @returns `submit` 的结果。
	*/
	async #transaction(kind, fields, submit) {
		const intent = this.#intent(kind, fields);
		await this.#deps.intents.append(intent);
		const result = await submit(intent);
		await this.#deps.intents.settle(intent.id);
		return result;
	}
	/**
	* 把一条**已经 append 但决定不提交**的意图收尾掉（用途只有 `add` 的并发上限复核，见
	* `opencode/accounts.ts` 的同名方法说明）。收尾本身写失败不抛出：那条意图会留在日志里
	* （与「凭据写失败」同一类未决状态），但调用方拿到的仍是这次拒绝的真实原因（满表）。
	* @param intent - 已 append 的意图。
	*/
	async #settleQuietly(intent) {
		try {
			await this.#deps.intents.settle(intent.id);
		} catch {}
	}
	/**
	* 提交一次设置变更，带修订号冲突重放：每轮都重新 `describe` 拿最新修订号，并用最新文档
	* 重算 ops 后再提交。冲突时**不**覆盖对方的写入。
	*
	* `build` 针对**刚读到的**文档返回空 ops，表示这次操作在这个文档上已经成立（`add` 发现
	* 冻结的 ref 已经存在、`move` 发现位置没变都是这种情况）：直接返回，**不落盘**。这样
	* 「幂等的提交」不必伪造一次空写，也不会白白推进修订号去作废别人的写入。
	*
	* `build` 允许是 async 的：`add` 的并发上限复核要在「已经读到满表」时先 `settle` 掉那条
	* 意图再抛（见 `#settleQuietly`）。`build` 抛出的错误原样冒泡，且**不计**冲突重试。
	* @param build - 由最新文档算出 ops 与调用方要的结果。
	* @returns 调用方的结果与提交后的文档。
	*/
	async #mutate(build) {
		for (let attempt = 0;; attempt += 1) {
			const snapshot = await this.#deps.settings.describe(OPENDESIGN_SETTINGS_NS);
			const { ops, result } = await build(snapshot.value);
			if (ops.length === 0) return {
				result,
				value: snapshot.value
			};
			try {
				return {
					result,
					value: (await this.#deps.settings.mutate(OPENDESIGN_SETTINGS_NS, ops, snapshot.revision)).value
				};
			} catch (error) {
				if (attempt >= MAX_CONFLICT_RETRIES || !isSettingsConflict(error)) throw error;
			}
		}
	}
	/** 确认账号存在；未知 ref 不该留下一条永远重放不了的意图。 */
	async #require(ref) {
		if (!hasAccount((await this.#deps.settings.describe("llm-opendesign")).value, ref)) throw unknownRef(ref);
	}
	/** 造一条带唯一 id 的意图（`createdAt` 仅供展示，不参与排序）。 */
	#intent(kind, fields) {
		return {
			id: randomUUID(),
			kind,
			createdAt: Date.now(),
			...fields.ref === void 0 ? {} : { ref: fields.ref },
			...fields.label === void 0 ? {} : { label: fields.label },
			...fields.toIndex === void 0 ? {} : { toIndex: fields.toIndex },
			...fields.value === void 0 ? {} : { value: fields.value }
		};
	}
};
/**
* 造一个 Open Design 账号端口（真源在设置文档，两把密钥都走凭据服务）。
* @param deps - 设置、凭据与意图日志三个端口。
* @returns 账号端口；七条命令全部实现（含 `move`、`setOrder` 与 `setAutoSwitch`）。
*/
function createOpenDesignAccounts(deps) {
	return new OpenDesignAccountsImpl(deps);
}
/** 订阅状态里明确表示「不再服务」的取值（去除非字母数字后小写比对）。 */
const DEAD_SUBSCRIPTION_STATUSES = /* @__PURE__ */ new Set([
	"canceled",
	"cancelled",
	"expired",
	"inactive",
	"pastdue",
	"unpaid",
	"suspended",
	"ended",
	"terminated"
]);
/** 判定一个值是否为普通对象（排除 `null` 与数组）。 */
function isRecord$2(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 读一个非空字符串（去首尾空白）。 */
function stringValue$1(value) {
	if (typeof value !== "string") return void 0;
	const trimmed = value.trim();
	return trimmed === "" ? void 0 : trimmed;
}
/**
* 读数字：接受数字与数字字符串（`"0.0000"` 是线上真实形状）。
*
* **不把 `null` 读成 0** —— 那是「厂商没报」，不是「余额是零」。把没报当零会误杀账号。
* @param value - 原始字段值。
* @returns 有限数值，或 `undefined`。
*/
function numberValue$1(value) {
	if (typeof value === "number") return Number.isFinite(value) ? value : void 0;
	const text = stringValue$1(value);
	if (text === void 0) return void 0;
	const parsed = Number(text);
	return Number.isFinite(parsed) ? parsed : void 0;
}
/** 读负载本体：`{ data: … }` 包一层与平铺两种形状都认。 */
function payloadRecord$1(payload) {
	if (!isRecord$2(payload)) return void 0;
	return isRecord$2(payload.data) ? payload.data : payload;
}
/** 按候选名单取第一个存在的值（含 `subscription` 子对象）。 */
function pick(record, names) {
	const nested = isRecord$2(record.subscription) ? record.subscription : void 0;
	for (const name of names) {
		const value = record[name] ?? nested?.[name];
		if (value !== void 0) return value;
	}
}
/**
* 读可用余额（美元）。
*
* 优先 `totalAvailableCreditsUsd`（厂商直接给的美元数），其次 `balanceUsd`，
* 最后用 `balances.totalAvailableCredits ÷ creditsPerUsd` 折出来 —— 与额度窗口
* 用的是同一套换算率（见 `quota.ts` 的 `creditsPerUsdOf`）。
* @param record - 账单摘要记录。
* @returns 美元余额；读不到时为 `undefined`。
*/
function availableUsdOf(record) {
	const direct = numberValue$1(pick(record, [
		"totalAvailableCreditsUsd",
		"availableBalanceUsd",
		"balanceUsd"
	]));
	if (direct !== void 0) return direct;
	const balances = record.balances;
	if (!isRecord$2(balances)) return void 0;
	const credits = numberValue$1(balances.totalAvailableCredits);
	if (credits === void 0) return void 0;
	const perUsd = numberValue$1(record.creditsPerUsd);
	return perUsd !== void 0 && perUsd > 0 ? credits / perUsd : void 0;
}
/**
* 判定账号是否因为「没订阅 + 没钱」而不可用。
*
* @param summary - `/billing/summary` 的负载（**必须是成功读取的那一份**）。
* @returns 判定结果；无法判定时 `{ decided: false }`（调用方保留上次结论）。
*/
function livenessOf(summary) {
	const record = payloadRecord$1(summary);
	if (record === void 0) return { decided: false };
	const tier = stringValue$1(pick(record, [
		"membershipTier",
		"membership",
		"tier",
		"plan",
		"subscriptionTier"
	]));
	const statusRaw = stringValue$1(pick(record, [
		"subscriptionStatus",
		"status",
		"subscriptionState",
		"subscriptionEntitlementStatus"
	]));
	const status = statusRaw?.replace(/[^a-z0-9]/gi, "").toLowerCase();
	const hasSubscription = tier !== void 0 && (status === void 0 || !DEAD_SUBSCRIPTION_STATUSES.has(status));
	const usd = availableUsdOf(record);
	if (usd === void 0) return { decided: false };
	if (hasSubscription) return {
		decided: true,
		dead: false
	};
	if (usd >= 1) return {
		decided: true,
		dead: false
	};
	return {
		decided: true,
		dead: true,
		reason: tier === void 0 ? `未订阅，且可用余额 $${usd.toFixed(2)} 低于 $1` : `订阅状态为「${statusRaw ?? "未知"}」，且可用余额 $${usd.toFixed(2)} 低于 $1`
	};
}
//#endregion
//#region src/core/model-quota-table.ts
/**
* 官方展示名末尾的**标注性后缀**，它们不是模型身份的一部分。
*
* 官方页写成 `DeepSeek V4.1 Flash (latest)` / `DeepSeek V4 Flash Vision (exp)`，
* 而网关目录里的 id 是 `deepseek-v4.1-flash` / `...-vision-exp` —— 不剥掉这些后缀，
* 两边永远对不上（2026-10-21 实测：带 `(latest)` 的都匹配失败）。
*
* 注意 `exp` 有两种写法：官方写 `(exp)`、目录写 `-exp`，所以它单独按词处理，
* 不能只剥括号。
*/
const ANNOTATION_PATTERN = /\((?:latest|exp|experimental|preview|beta)\)/gi;
/** 目录 id 里作为「标注」的同义尾部词（`-exp` / `-latest`）。 */
const TRAILING_MARKERS = /(?:^|\s)(?:latest|exp|experimental|beta)$/i;
/**
* 把模型 id / 展示名归一化成查表用的键。
*
* 规则：转小写、把连字符与下划线都换成单空格、压缩多余空白、剥掉标注性后缀。于是
* `deepseek/deepseek-v4.1-flash`、`DeepSeek V4.1 Flash (latest)` 得到同一个键
* `deepseek v4.1 flash`。
*
* 只保留最后一段（`company/model` 只取 `model`）：官方表不区分公司前缀，
* 而目录里同一个模型可能带不同前缀。
* @param name - 模型 id 或展示名。
* @returns 归一化键；空输入返回空串。
*/
function normalizeModelKey(name) {
	const trimmed = name.trim();
	if (trimmed === "") return "";
	const segments = trimmed.split("/");
	let key = (segments[segments.length - 1] ?? trimmed).replace(ANNOTATION_PATTERN, " ").toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
	key = key.replace(TRAILING_MARKERS, "").replace(/\s+/g, " ").trim();
	return key;
}
/** 把官方表格里的 `$47` / `~$100` / `Free` 解析成 {@link ModelQuotaAmount}。 */
function amountOf(raw) {
	const text = raw.trim();
	if (text === "") return void 0;
	if (/^free$/i.test(text)) return { kind: "free" };
	const approx = text.startsWith("~") || text.startsWith("约");
	const digits = text.replace(/[^\d.]/g, "");
	if (digits === "") return void 0;
	const value = Number(digits);
	if (!Number.isFinite(value) || value < 0) return void 0;
	return approx ? {
		kind: "approx",
		amount: value
	} : {
		kind: "usd",
		amount: value
	};
}
/**
* Command Code **GOAT 套餐**的逐模型额度（官方 `docs/plans/goat` 的 `Monthly credits` 列，
* 抓于 2026-10-21）。
*
* 为什么单独一张：GOAT 是用户实际在用的档位，而官方在这一页把**全部 60 个模型**都列了
* 各自的 monthly credits（含 Claude / GPT / Gemini 等闭源模型）。pricing 页那张只有 7 个
* 开源模型的五档表覆盖不了它 —— 需求 报障「commandcode 没看到每个模型各自的
* 可用额度」，根因就是当时用的是那张 7 行表。
*
* 数据特点（官方原样）：
* - 同一模型在不同档位拿到的 credits 不同，这里只取 GOAT 那列；
* - `$100`（Ling 3.1 Flash）比套餐总额 $70 还高 —— 官方按模型定价折算，不是固定比例；
* - Claude Sonnet 5.5 只有 $10，Claude Haiku 5.5 有 $20（官方原文：GOAT 上的 premium
*   models 每月 $10 credits，Claude Haiku 5.5 除外拿 $20）。
*/
/**
* Command Code **Go / Pro / Max** 三档的逐模型额度（官方 `docs/plans/{go,pro,max}`
* 的 Monthly credits 列，抓于 2026-10-21）。
*
* 为什么需要：GOAT 那张表只覆盖 GOAT 档。用户切到其他档位时，若没有这些表，
* 除了 pricing 页那 7 个开源模型之外**全部显示「未知」** —— 而官方其实公布了完整数字
* （Go 47 个 / Pro 75 个 / Max 97 个）。
*
* Max 档的列头在官网上叫 `Max 10× credits`（对应 $150/月那档）。
*/
const COMMANDCODE_GO_RAW = {
	"DeepSeek V4 Flash (latest)": "$6",
	"DeepSeek V4 Flash Fast": "$8",
	"DeepSeek V4 Flash Vision (exp)": "$6",
	"DeepSeek V4 Pro (latest)": "$6",
	"DeepSeek V4.1 Flash (latest)": "$10",
	"DeepSeek V4.1 Flash Fast (latest)": "$6",
	"GLM-5.2": "$10",
	"GLM-5.2 Fast": "$9",
	"GLM-5.3": "$10",
	"GLM-5.3 Flash": "$10",
	"GLM-5.3 FlashX": "$6",
	"GPT-5.6 Luna": "$6",
	"GPT-6 Luna": "$6",
	"Grok 4.5": "$6",
	"Inkling": "$6",
	"Inkling Small": "$6",
	"Kimi K2.7 Code": "$9",
	"Kimi K2.7 Code HighSpeed": "$6",
	"Kimi K3": "$8",
	"Ling 3.1 Flash": "$6",
	"LongCat 2.0": "$10",
	"MiMo V2.5": "$6",
	"MiMo V2.5 Pro": "$6",
	"MiMo V2.6 Flash": "$6",
	"MiMo V2.6 Pro": "$6",
	"MiniMax M3": "$8",
	"MiniMax M3.1 Flash": "$6",
	"Mistral Large 4": "$6",
	"Muse Spark 1.2 Contributor": "$6",
	"Muse Spark 1.3 Contributor": "$6",
	"Muse Spark Open": "$6",
	"Nemotron 3 Ultra": "$6",
	"Nemotron 3.5 Super VL": "$6",
	"Ornith 1.5 122B": "$6",
	"Qwen 3.6 Plus": "$10",
	"Qwen 3.7 Max": "$10",
	"Qwen 3.7 Plus": "$10",
	"Qwen 3.8 27B": "$10",
	"Qwen 3.8 Flash": "$6",
	"Qwen 3.8 Max": "$7",
	"Qwen 3.8 Max 0902": "$7",
	"Qwen 3.8 Omni Flash": "$6",
	"Step 3.5 Flash": "$6",
	"Step 3.7 Flash": "$6",
	"Step 5 Preview": "$6",
	"Tencent Hy3": "$10",
	"Tencent Hy4 Preview": "$6"
};
const COMMANDCODE_PRO_RAW = {
	"Claude Haiku 4.5": "$20",
	"Claude Haiku 5.5": "$30",
	"Claude Sonnet 4.6": "$20",
	"Claude Sonnet 5": "$20",
	"Claude Sonnet 5.5": "$20",
	"DeepSeek V4 Flash (latest)": "$70",
	"DeepSeek V4 Flash Fast": "$30",
	"DeepSeek V4 Flash Vision (exp)": "$30",
	"DeepSeek V4 Pro (latest)": "$30",
	"DeepSeek V4.1 Flash (latest)": "$90",
	"DeepSeek V4.1 Flash Fast (latest)": "$70",
	"Gemini 3.1 Flash Lite": "$20",
	"Gemini 3.5 Flash": "$20",
	"Gemini 3.5 Flash Lite": "$20",
	"Gemini 3.6 Flash": "$20",
	"Gemini 3.7 Flash": "$50",
	"Gemini 3.8 Flash": "$50",
	"Gemini 4 Argon": "$20",
	"GLM-5.2": "$80",
	"GLM-5.2 Fast": "$30",
	"GLM-5.3": "$30",
	"GLM-5.3 Flash": "$90",
	"GLM-5.3 FlashX": "$30",
	"GPT-5.3 Codex": "$20",
	"GPT-5.4": "$20",
	"GPT-5.4 Mini": "$20",
	"GPT-5.5": "$20",
	"GPT-5.6 Luna": "$30",
	"GPT-5.6 Sol": "$30",
	"GPT-5.6 Terra": "$20",
	"GPT-6 Luna": "$30",
	"GPT-6 Sol": "$20",
	"Grok 4.5": "$30",
	"Grok 4.6": "$30",
	"Grok 4.7": "$30",
	"Inkling": "$30",
	"Inkling Small": "$30",
	"Jev": "$30",
	"Jev 1.14.0": "$30",
	"Kimi K2.7 Code": "$70",
	"Kimi K2.7 Code HighSpeed": "$30",
	"Kimi K3": "$30",
	"Ling 3.1 Flash": "$110",
	"LongCat 2.0": "$60",
	"MiMo V2.5": "$40",
	"MiMo V2.5 Pro": "$30",
	"MiMo V2.6 Flash": "$30",
	"MiMo V2.6 Pro": "$30",
	"MiMo V2.6 Pro UltraSpeed": "$20",
	"MiniMax M3": "$57",
	"MiniMax M3.1 Flash": "$30",
	"Mistral Large 4": "$30",
	"Muse Spark 1.1": "$20",
	"Muse Spark 1.2": "$30",
	"Muse Spark 1.2 Contributor": "$30",
	"Muse Spark 1.3": "$30",
	"Muse Spark 1.3 Contributor": "$30",
	"Muse Spark Open": "$30",
	"Nemotron 3 Ultra": "$30",
	"Nemotron 3.5 Super VL": "$30",
	"Ornith 1.5 122B": "$30",
	"Qwen 3.6 Plus": "$43",
	"Qwen 3.7 Max": "$43",
	"Qwen 3.7 Plus": "$43",
	"Qwen 3.8 27B": "$80",
	"Qwen 3.8 Flash": "$30",
	"Qwen 3.8 Max": "$30",
	"Qwen 3.8 Max 0902": "$30",
	"Qwen 3.8 Max Prime": "$30",
	"Qwen 3.8 Omni Flash": "$30",
	"Step 3.5 Flash": "$30",
	"Step 3.7 Flash": "$30",
	"Step 5 Preview": "$30",
	"Tencent Hy3": "$80",
	"Tencent Hy4 Preview": "$30"
};
const COMMANDCODE_MAX10_RAW = {
	"Beam 1.0": "Free",
	"Claude Fable 5": "$100",
	"Claude Fable 5.1": "$100",
	"Claude Haiku 4.5": "$100",
	"Claude Haiku 5.5": "$150",
	"Claude Opus 4.6": "$100",
	"Claude Opus 4.7": "$100",
	"Claude Opus 4.8": "$100",
	"Claude Opus 5": "$100",
	"Claude Opus 5.5": "$100",
	"Claude Sonnet 4.6": "$100",
	"Claude Sonnet 5": "$100",
	"Claude Sonnet 5.5": "$150",
	"DeepSeek V4 Flash (latest)": "$150",
	"DeepSeek V4 Flash Fast": "$150",
	"DeepSeek V4 Flash Vision (exp)": "$150",
	"DeepSeek V4 Pro (latest)": "$150",
	"DeepSeek V4.1 Flash (latest)": "$150",
	"DeepSeek V4.1 Flash Fast (latest)": "$150",
	"Fugu Ultra": "$100",
	"Gemini 3.1 Flash Lite": "$100",
	"Gemini 3.5 Flash": "$100",
	"Gemini 3.5 Flash Lite": "$100",
	"Gemini 3.6 Flash": "$100",
	"Gemini 3.7 Flash": "$150",
	"Gemini 3.8 Flash": "$150",
	"Gemini 4 Argon": "$100",
	"GLM-5": "$150",
	"GLM-5.1": "$150",
	"GLM-5.2": "$150",
	"GLM-5.2 Fast": "$150",
	"GLM-5.3": "$150",
	"GLM-5.3 Flash": "$150",
	"GLM-5.3 FlashX": "$150",
	"Glyph Cluster": "Free",
	"GPT-5.3 Codex": "$100",
	"GPT-5.4": "$100",
	"GPT-5.4 Mini": "$100",
	"GPT-5.5": "$100",
	"GPT-5.6 Luna": "$150",
	"GPT-5.6 Sol": "$150",
	"GPT-5.6 Terra": "$100",
	"GPT-6 Astra": "$100",
	"GPT-6 Luna": "$150",
	"GPT-6 Sol": "$100",
	"GPT-6.1 Sol": "$100",
	"Grok 4.5": "$150",
	"Grok 4.6": "$150",
	"Grok 4.7": "$150",
	"Inkling": "$150",
	"Inkling Small": "$150",
	"Jev": "$150",
	"Jev 1.14.0": "$150",
	"Kimi K2.5": "$150",
	"Kimi K2.6": "$150",
	"Kimi K2.7 Code": "$150",
	"Kimi K2.7 Code HighSpeed": "$150",
	"Kimi K3": "$150",
	"Laguna S 2.1": "Free",
	"Ling 3.1 Flash": "$150",
	"LongCat 2.0": "$150",
	"MiMo V2.5": "$150",
	"MiMo V2.5 Pro": "$150",
	"MiMo V2.6 Flash": "$150",
	"MiMo V2.6 Pro": "$150",
	"MiMo V2.6 Pro UltraSpeed": "$150",
	"MiniMax M2.5": "$150",
	"MiniMax M2.7": "$150",
	"MiniMax M3": "$150",
	"MiniMax M3.1 Flash": "$150",
	"Mistral Large 4": "$150",
	"Muse Spark 1.1": "$100",
	"Muse Spark 1.2": "$150",
	"Muse Spark 1.2 Contributor": "$150",
	"Muse Spark 1.3": "$150",
	"Muse Spark 1.3 Contributor": "$150",
	"Muse Spark Open": "$150",
	"Muse Wonder": "$100",
	"Nemotron 3 Ultra": "$150",
	"Nemotron 3.5 Super VL": "$150",
	"Ornith 1.5 122B": "$150",
	"Qwen 3.6 Max Preview": "$150",
	"Qwen 3.6 Plus": "$150",
	"Qwen 3.7 Flash": "$150",
	"Qwen 3.7 Max": "$150",
	"Qwen 3.7 Plus": "$150",
	"Qwen 3.8 27B": "$150",
	"Qwen 3.8 Flash": "$150",
	"Qwen 3.8 Max": "$150",
	"Qwen 3.8 Max 0902": "$150",
	"Qwen 3.8 Max Prime": "$150",
	"Qwen 3.8 Omni Flash": "$150",
	"Step 3.5 Flash": "$150",
	"Step 3.7 Flash": "$150",
	"Step 5 Preview": "$150",
	"Tencent Hy3": "$150",
	"Tencent Hy4 Preview": "$150"
};
const COMMANDCODE_MAX20_RAW = {
	"Beam 1.0": "Free",
	"Claude Fable 5": "$200",
	"Claude Fable 5.1": "$200",
	"Claude Haiku 4.5": "$200",
	"Claude Haiku 5.5": "$300",
	"Claude Opus 4.6": "$200",
	"Claude Opus 4.7": "$200",
	"Claude Opus 4.8": "$200",
	"Claude Opus 5": "$200",
	"Claude Opus 5.5": "$200",
	"Claude Sonnet 4.6": "$200",
	"Claude Sonnet 5": "$200",
	"Claude Sonnet 5.5": "$300",
	"DeepSeek V4 Flash (latest)": "$300",
	"DeepSeek V4 Flash Fast": "$300",
	"DeepSeek V4 Flash Vision (exp)": "$300",
	"DeepSeek V4 Pro (latest)": "$300",
	"DeepSeek V4.1 Flash (latest)": "$300",
	"DeepSeek V4.1 Flash Fast (latest)": "$300",
	"Fugu Ultra": "$200",
	"Gemini 3.1 Flash Lite": "$200",
	"Gemini 3.5 Flash": "$200",
	"Gemini 3.5 Flash Lite": "$200",
	"Gemini 3.6 Flash": "$200",
	"Gemini 3.7 Flash": "$300",
	"Gemini 3.8 Flash": "$300",
	"Gemini 4 Argon": "$200",
	"GLM-5": "$300",
	"GLM-5.1": "$300",
	"GLM-5.2": "$300",
	"GLM-5.2 Fast": "$300",
	"GLM-5.3": "$300",
	"GLM-5.3 Flash": "$300",
	"GLM-5.3 FlashX": "$300",
	"Glyph Cluster": "Free",
	"GPT-5.3 Codex": "$200",
	"GPT-5.4": "$200",
	"GPT-5.4 Mini": "$200",
	"GPT-5.5": "$200",
	"GPT-5.6 Luna": "$300",
	"GPT-5.6 Sol": "$300",
	"GPT-5.6 Terra": "$200",
	"GPT-6 Astra": "$200",
	"GPT-6 Luna": "$300",
	"GPT-6 Sol": "$200",
	"GPT-6.1 Sol": "$200",
	"Grok 4.5": "$300",
	"Grok 4.6": "$300",
	"Grok 4.7": "$300",
	"Inkling": "$300",
	"Inkling Small": "$300",
	"Jev": "$300",
	"Jev 1.14.0": "$300",
	"Kimi K2.5": "$300",
	"Kimi K2.6": "$300",
	"Kimi K2.7 Code": "$300",
	"Kimi K2.7 Code HighSpeed": "$300",
	"Kimi K3": "$300",
	"Laguna S 2.1": "Free",
	"Ling 3.1 Flash": "$300",
	"LongCat 2.0": "$300",
	"MiMo V2.5": "$300",
	"MiMo V2.5 Pro": "$300",
	"MiMo V2.6 Flash": "$300",
	"MiMo V2.6 Pro": "$300",
	"MiMo V2.6 Pro UltraSpeed": "$300",
	"MiniMax M2.5": "$300",
	"MiniMax M2.7": "$300",
	"MiniMax M3": "$300",
	"MiniMax M3.1 Flash": "$300",
	"Mistral Large 4": "$300",
	"Muse Spark 1.1": "$200",
	"Muse Spark 1.2": "$300",
	"Muse Spark 1.2 Contributor": "$300",
	"Muse Spark 1.3": "$300",
	"Muse Spark 1.3 Contributor": "$300",
	"Muse Spark Open": "$300",
	"Muse Wonder": "$200",
	"Nemotron 3 Ultra": "$300",
	"Nemotron 3.5 Super VL": "$300",
	"Ornith 1.5 122B": "$300",
	"Qwen 3.6 Max Preview": "$300",
	"Qwen 3.6 Plus": "$300",
	"Qwen 3.7 Flash": "$300",
	"Qwen 3.7 Max": "$300",
	"Qwen 3.7 Plus": "$300",
	"Qwen 3.8 27B": "$300",
	"Qwen 3.8 Flash": "$300",
	"Qwen 3.8 Max": "$300",
	"Qwen 3.8 Max 0902": "$300",
	"Qwen 3.8 Max Prime": "$300",
	"Qwen 3.8 Omni Flash": "$300",
	"Step 3.5 Flash": "$300",
	"Step 3.7 Flash": "$300",
	"Step 5 Preview": "$300",
	"Tencent Hy3": "$300",
	"Tencent Hy4 Preview": "$300"
};
const COMMANDCODE_GOAT_RAW = {
	"Ling 3.1 Flash": "$100",
	"DeepSeek V4.1 Flash": "$80",
	"GLM-5.3 Flash": "$80",
	"GLM-5.2": "$70",
	"Tencent Hy3": "$70",
	"Qwen 3.8 27B": "$70",
	"DeepSeek V4 Flash": "$60",
	"DeepSeek V4.1 Flash Fast": "$60",
	"Kimi K2.7 Code": "$60",
	"LongCat 2.0": "$50",
	"MiniMax M3": "$47",
	"Gemini 3.8 Flash": "$40",
	"Qwen 3.7 Max": "$33",
	"Qwen 3.7 Plus": "$33",
	"Qwen 3.6 Plus": "$33",
	"MiMo V2.5": "$30",
	"GPT-5.6 Sol": "$20",
	"GPT-5.6 Luna": "$20",
	"Qwen 3.8 Max": "$20",
	"Mistral Large 4": "$20",
	"DeepSeek V4 Pro": "$20",
	"MiMo V2.5 Pro": "$20",
	"Claude Sonnet 5.5": "$10",
	"Claude Haiku 5.5": "$20",
	"Kimi K3": "$20",
	"GPT-6 Luna": "$20",
	"Qwen 3.8 Omni Flash": "$20",
	"Qwen 3.8 Max Prime": "$20",
	"Qwen 3.8 Max 0902": "$20",
	"Tencent Hy4 Preview": "$20",
	"MiniMax M3.1 Flash": "$20",
	"Ornith 1.5 122B": "$20",
	"Qwen 3.8 Flash": "$20",
	"GLM-5.3 FlashX": "$20",
	"DeepSeek V4 Flash Vision (exp)": "$20",
	"DeepSeek V4 Flash Fast": "$20",
	"GLM-5.3": "$20",
	"Muse Spark 1.3": "$20",
	"Muse Spark 1.3 Contributor": "$20",
	"Muse Spark 1.2": "$20",
	"Muse Spark 1.2 Contributor": "$20",
	"Muse Spark Open": "$20",
	"Kimi K2.7 Code HighSpeed": "$20",
	"Grok 4.5": "$20",
	"Grok 4.6": "$20",
	"Grok 4.7": "$20",
	"Gemini 3.7 Flash": "$40",
	"GLM-5.2 Fast": "$20",
	"Inkling": "$20",
	"Inkling Small": "$20",
	"MiMo V2.6 Pro": "$20",
	"MiMo V2.6 Flash": "$20",
	"MiMo V2.6 Pro UltraSpeed": "$10",
	"Step 5 Preview": "$20",
	"Step 3.7 Flash": "$20",
	"Step 3.5 Flash": "$20",
	"Nemotron 3 Ultra": "$20",
	"Nemotron 3.5 Super VL": "$20",
	"Jev": "$20",
	"Jev 1.14.0": "$20"
};
/**
* Command Code 的**五档**逐模型额度（官方 pricing 页的 `Usage` 表，抓于 2026-10-21）。
*
* 只覆盖 7 个开源模型 —— 它比不上面的 GOAT 表全，但它是唯一给出 Go / Pro / Max 各档
* 数字的来源，所以保留。查表时 **GOAT 优先用 {@link COMMANDCODE_GOAT_RAW}**，
* 其余档位才落到这张表。
*
* 官方原文里 `Free` 表示「容量期内不扣 credits」；`~$` 是官方自己标了约等号。
*/
const COMMANDCODE_RAW = {
	"MiniMax M3": [
		"$8",
		"$47",
		"$57",
		"~$300",
		"~$600"
	],
	"MiMo V2.5": [
		"~$60",
		"~$100",
		"~$150",
		"~$750",
		"~$1,500"
	],
	"Laguna S 2.1": [
		"Free",
		"Free",
		"Free",
		"Free",
		"Free"
	],
	"Glyph Cluster": [
		"Free",
		"Free",
		"Free",
		"Free",
		"Free"
	],
	"Beam 1.0": [
		"Free",
		"Free",
		"Free",
		"Free",
		"Free"
	],
	"MiniMax M3.1 Flash": [
		"Free",
		"Free",
		"Free",
		"Free",
		"Free"
	],
	"Ornith 1.5 122B": [
		"Free",
		"Free",
		"Free",
		"Free",
		"Free"
	]
};
/** Command Code 在表里的五档套餐键（与 `plans.ts` 的展示名一致，小写）。 */
const COMMANDCODE_PLAN_ORDER = [
	"go",
	"goat",
	"pro",
	"max10x",
	"max20x"
];
/**
* OpenCode 的逐模型额度（官方公开页 `https://opencode.ai/go` 的 `Monthly usage` 列，
* 抓于 2026-10-21）。
*
* 列顺序 = Go / Go Plus 两档（官网表格每行前一组是 5 小时请求数、后一组是月度额度，
* 这里只取后一组）。`∞` 是官方原文：免费模型不计额度。
*
* **注意**：opencode 的额度接口（`usage.rolling` / `weekly` / `monthly`）**不上报套餐名**，
* 所以查表时调用方传进来的档位可能为空 —— 那时用 Go（$10/月，官网的默认档）兜底。
*/
const OPENCODE_RAW = {
	"Kimi K3": ["$15", "$60"],
	"Gemini 4 Argon Contributor": ["$30", "$60"],
	"Kimi K2.7 Code": ["$60", "$180"],
	"Step 5 Preview": ["$15", "$60"],
	"MiniMax M3": ["$60", "$180"],
	"Claude Haiku 5.5": ["$15", "$60"],
	"GPT 6 Luna": ["$15", "$60"],
	"Qwen3.7 Plus": ["$60", "$180"],
	"GLM-5.3-Flash": ["$60", "$180"],
	"MiMo-V2.6-Flash": ["$60", "$120"],
	"DeepSeek V4.1 Flash": ["$100", "$200"],
	"Muse Spark 1.3 Contributor": ["$60", "$120"],
	"LongCat 2.5 Preview": ["Free", "Free"],
	"MiniMax M3.1 Flash": ["Free", "Free"],
	"Beam": ["Free", "Free"]
};
/** OpenCode 在表里的两档套餐键。 */
const OPENCODE_PLAN_ORDER = ["go", "goplus"];
/**
* Open Design 的逐模型额度（官方 `pricing` 页的 `Design Plan usage` 表，2026-11-08 重新抓取）。
*
* 表头的「Monthly usage」是**该套餐额度池里分给这个模型的份额**（不是套餐价格）：
* 官网 `model-credits` 页把套餐构成写得很清楚 —— Go 原价 $10/月、每月最高总额度
* **$220**、7 天窗口 **$55**、5 小时窗口 **$18**（这几项会随官方调价变化，见
* `quota.ts` 的 `WINDOW_CAP_USD`）。
* 所以 `go` 这一列的数字（如 DeepSeek V4.1 Flash = $120、Eco = $220）与套餐总额度同量级是对的。
*
* **四列必须齐全**：Go / Go Plus / Go Pro / Go Max，顺序与 {@link OPENDESIGN_PLAN_ORDER} 一致。
* 少一列不是「少个数字」—— 该档位用户的**每一个模型**都会显示「未知」，因为
* {@link modelQuotaOf} 拿不到桶就返回 undefined。官方 `Go Max` 列一直有数字，
* 不能假定它是空的。
*
* 每行就是官方那张表的 `Monthly usage` 那一排数字。官方在某些格子里留空
* （例如 Eco 只给了 Go / Go Plus），那就**少写几列**，不按比例外推。
*/
const OPENDESIGN_RAW = {
	"GLM-5.3 Flash-X": [
		"$30",
		"$40",
		"$90",
		"$150"
	],
	"DeepSeek V4 Pro": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"Kimi K2.7 Code": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"Hy4 Preview": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"Claude Haiku 5.5": [
		"$30",
		"$40",
		"$90",
		"$150"
	],
	"GPT-6 Luna": [
		"$15",
		"$20",
		"$45",
		"$75"
	],
	"GLM-5.3 Flash": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"DeepSeek V4 Flash Vision Exp": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"MiMo V2.6 Pro": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"DeepSeek V4 Flash": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"MiMo V2.6 Flash": [
		"$60",
		"$80",
		"$180",
		"$300"
	],
	"DeepSeek V4.1 Flash": [
		"$120",
		"$160",
		"$360",
		"$600"
	],
	"DeepSeek V4.1 Flash Eco": ["$220", "$290"],
	"MiniMax M3.1 Flash": [
		"$60",
		"$80",
		"$180",
		"$300"
	]
};
/**
* **网关模型 id 的别名**（`目录/网关侧归一化键 → 官方表里的归一化键`）。
*
* 归一化只做大小写、分隔符与标注后缀处理，解决不了「写法不同」：
* 官方写 `GLM-5.3 Flash-X`（归一化 `glm 5.3 flash x`），网关 id 是 `glm-5.3-flashx`
* （归一化 `glm 5.3 flashx`）—— 差一个空格，查不到，账号卡片上就是「未知」。
*
* 用**显式别名**而不是模糊匹配（比如忽略所有空格）：模糊匹配会把
* `glm-5.3-flash`（$60）与 `glm-5.3-flashx`（$30）这类**两个不同的模型**合并成同一个键，
* 于是其中一个显示出**对方的**额度。错数字比没有数字更糟。
*/
const OPENDESIGN_ID_ALIASES = {
	"glm 5.3 flashx": "glm 5.3 flash x",
	"hunyuan h4 preview": "hy4 preview"
};
/**
* Open Design 在表里的套餐键，**顺序必须与官方表格的列顺序一致**。
*
* 官方列头是 `Go | Go Plus | Go Pro | Go Max`，对应
* {@link planKeyOf} 输出的 `go | plus | pro | max`。
*/
const OPENDESIGN_PLAN_ORDER = [
	"go",
	"plus",
	"pro",
	"max"
];
/**
* 把「模型 → 各套餐原始字符串」的紧凑表展开成按套餐索引的查表结构。
* @param raw - 官方表格的逐行原文。
* @param planOrder - 列顺序对应的套餐键。
* @returns `套餐键 → (归一化模型名 → 额度)`。
*/
function expand(raw, planOrder) {
	const table = {};
	for (const plan of planOrder) table[plan] = {};
	for (const [model, cells] of Object.entries(raw)) {
		const key = normalizeModelKey(model);
		if (key === "") continue;
		cells.forEach((cell, index) => {
			const plan = planOrder[index];
			if (plan === void 0) return;
			const amount = amountOf(cell);
			if (amount === void 0) return;
			table[plan][key] = amount;
		});
	}
	return table;
}
/**
* 给查表结构套一层**模型键别名**。
*
* 为什么不在 `normalizeModelKey` 里做模糊匹配：归一化只负责大小写与分隔符，
* 一旦让它「差不多就算同一个」，`glm-5.3-flash` 与 `glm-5.3-flashx` 这类
* **两个不同的模型**会被合并，界面显示成对方的额度。错数字比没有数字更糟。
*
* 所以别名是一张显式表：只有确实指同一个模型、只是官方写简称的地方才登记。
* @param table - 原始查表结构。
* @param aliases - `目录侧归一化键 → 官方表归一化键`。
* @returns 套了别名的新表（每个套餐桶里补齐别名键）。
*/
function aliased(table, aliases) {
	const result = {};
	for (const [plan, bucket] of Object.entries(table)) {
		const copy = { ...bucket };
		for (const [from, to] of Object.entries(aliases)) {
			const amount = copy[to];
			/**
			* 官方表里没有这个键时**不建**：不做「猜一个」的别名。
			*
			* 反过来也要保护：**不复写已存在的键**。若哪天官方真的同时列出
			* `GLM-5.3 FlashX` 与 `GLM-5.3 Flash-X` 两个不同价位的模型，别名键就会和
			* 官方键撞名 —— 那就必须让官方数据赢，否则界面显示的是别名指向的另一个模型的额度。
			* 这类错误不会报错，只会显示错数字，所以在这里挡住。
			*/
			if (amount === void 0) continue;
			if (copy[from] !== void 0) continue;
			copy[from] = amount;
		}
		result[plan] = copy;
	}
	return result;
}
/** 把「模型 → 单个额度字符串」的单档表展开（只有一列数字的表用）。 */
function expandSingle(raw) {
	const bucket = {};
	for (const [model, cell] of Object.entries(raw)) {
		const key = normalizeModelKey(model);
		if (key === "") continue;
		const amount = amountOf(cell);
		if (amount !== void 0) bucket[key] = amount;
	}
	return bucket;
}
(() => {
	const fiveTier = expand(COMMANDCODE_RAW, COMMANDCODE_PLAN_ORDER);
	const merge = (plan, full) => ({
		...fiveTier[plan] ?? {},
		...expandSingle(full)
	});
	return {
		...fiveTier,
		go: merge("go", COMMANDCODE_GO_RAW),
		goat: merge("goat", COMMANDCODE_GOAT_RAW),
		pro: merge("pro", COMMANDCODE_PRO_RAW),
		max10x: merge("max10x", COMMANDCODE_MAX10_RAW),
		max20x: merge("max20x", COMMANDCODE_MAX20_RAW)
	};
})();
aliased(expand(OPENDESIGN_RAW, OPENDESIGN_PLAN_ORDER), OPENDESIGN_ID_ALIASES);
expand(OPENCODE_RAW, OPENCODE_PLAN_ORDER);
/**
* Command Code **GOAT 套餐**包含的全部模型（官方 `docs/plans/goat` 的
* 「Models included」表，抓于 2026-10-21，共 71 个唯一名字）。
*
* 官方原话：「Every model below is included on the GOAT plan」；同页还写着
* 「The rest of the premium lineup needs Pro or Max」—— 所以不在这张表里的模型
* （如 Claude Opus 系列）在 GOAT 下确实不可用。
*/
const COMMANDCODE_GOAT_MODELS = [
	"Beam 1.0",
	"Claude Haiku 5.5",
	"Claude Sonnet 5.5",
	"DeepSeek V4 Flash",
	"DeepSeek V4 Flash Fast",
	"DeepSeek V4 Flash Vision",
	"DeepSeek V4 Pro",
	"DeepSeek V4.1 Flash",
	"DeepSeek V4.1 Flash Fast",
	"Gemini 3.7 Flash",
	"Gemini 3.8 Flash",
	"GLM-5",
	"GLM-5.1",
	"GLM-5.2",
	"GLM-5.2 Fast",
	"GLM-5.3",
	"GLM-5.3 Flash",
	"GLM-5.3 FlashX",
	"Glyph Cluster",
	"GPT-5.6 Luna",
	"GPT-5.6 Sol",
	"GPT-6 Luna",
	"Grok 4.5",
	"Grok 4.6",
	"Grok 4.7",
	"Inkling",
	"Inkling Small",
	"Jev",
	"Jev 1.14.0",
	"Kimi K2.5",
	"Kimi K2.6",
	"Kimi K2.7 Code",
	"Kimi K2.7 Code HighSpeed",
	"Kimi K3",
	"Laguna S 2.1",
	"Ling 3.1 Flash",
	"LongCat 2.0",
	"MiMo V2.5",
	"MiMo V2.5 Pro",
	"MiMo V2.6 Flash",
	"MiMo V2.6 Pro",
	"MiMo V2.6 Pro UltraSpeed",
	"MiniMax M2.5",
	"MiniMax M2.7",
	"MiniMax M3",
	"MiniMax M3.1 Flash",
	"Mistral Large 4",
	"Muse Spark 1.2",
	"Muse Spark 1.2 Contributor",
	"Muse Spark 1.3",
	"Muse Spark 1.3 Contributor",
	"Muse Spark Open",
	"Nemotron 3 Ultra",
	"Nemotron 3.5 Super VL",
	"Ornith 1.5 122B",
	"Qwen 3.6 Max Preview",
	"Qwen 3.6 Plus",
	"Qwen 3.7 Flash",
	"Qwen 3.7 Max",
	"Qwen 3.7 Plus",
	"Qwen 3.8 27B",
	"Qwen 3.8 Flash",
	"Qwen 3.8 Max",
	"Qwen 3.8 Max 0902",
	"Qwen 3.8 Max Prime",
	"Qwen 3.8 Omni Flash",
	"Step 3.5 Flash",
	"Step 3.7 Flash",
	"Step 5 Preview",
	"Tencent Hy3",
	"Tencent Hy4 Preview"
];
/** 把一串官方展示名转成归一化键的集合。 */
function keySetOf(names) {
	const set = /* @__PURE__ */ new Set();
	for (const name of names) {
		const key = normalizeModelKey(name);
		if (key !== "") set.add(key);
	}
	return set;
}
keySetOf(COMMANDCODE_GOAT_MODELS);
/**
* 从套餐展示名（`GOAT` / `Go` / `Max 10×` / `Plus`…）得到查表用的套餐键。
*
* 官方名字带空格与 `×`（`Max 10×`），表里用 `max10x` 这种紧凑写法；大小写与空格的
* 差异不该让整行数据消失，所以这里统一归一化。
* @param planName - 套餐展示名（`QuotaPlanSummary.name` 或 `id`）。
* @returns 套餐键；认不出时 `undefined`（不猜）。
*/
function planKeyOf(planName) {
	const key = planName.toLowerCase().replace(/[×✕x]/g, "x").replace(/[\s_-]+/g, "").trim();
	if (key === "") return void 0;
	if (key === "go" || key === "goat" || key === "pro" || key === "plus") return key;
	/**
	* **Open Design 的 Max 档**（2026-11-07 修：原本认不出，Max 用户的每个模型都显示「未知」）。
	*
	* 官方 `model-credits` 页把它写成 `Max`，套餐卡片写 `Go Max`，`vela preflight` 的
	* `tier` 是小写 `max` —— 这些都指同一档。原来只认 `max10x` / `max20x`（Command Code
	* 的两档），于是 `max` 落到「认不出」，{@link modelQuotaOf} 直接返回 undefined。
	*
	* 为什么不与 Command Code 冲突：两家各用各的表，`max` 只在 Open Design 的表里有桶
	* （Command Code 用的是 `max10x` / `max20x`）。同键不同表，不会查错数字。
	*/
	if (key === "gomax" || key === "max") return "max";
	if (key === "goplus") return "goplus";
	/**
	* **Open Design 的 `Go Pro`**（2026-11-08 修）。
	*
	* 官方列头写 `Go Pro`，而这张表里的桶叫 `pro`（Command Code 的 Pro 用的是同名键）。
	* 原来 `gopro` 直接落到 `undefined` → Open Design 的 Pro 用户每个模型都显示「未知」。
	*/
	if (key === "gopro") return "gopro";
	if (key === "max10x" || key === "max20x") return key;
}
/**
* `planKeyOf` 的输出 → 该厂商表里另一个可能存在的桶名。
*
* 只有这三对：官方列头的 `Go X` 写法在一张表里是独立键（OpenCode 的 `goplus`），
* 在另一张表里则是裸后缀（Open Design 的 `plus`/`pro`/`max`）。
*
* **`gomax` 不在这里**：`planKeyOf` 把 `Go Max` 直接归成 `max`（不像 Plus/Pro 那样
* 保留 `go` 前缀），所以不存在 `gomax` 键 —— 写进来只会是一条永远走不到的死映射。
*/
const PLAN_KEY_FALLBACK = {
	goplus: "plus",
	gopro: "pro"
};
/**
* 把档位名解析成**该去表里找的键序列**（原键优先，其次回退键）。
*
* 为什么要导出：档位命名这一套不止一个消费方 —— 逐模型额度表用它、窗口上限表
* （`vendors/opendesign/quota.ts` 的 `WINDOW_CAP_USD`）也用它。两边各写一份回退链
* 迟早会不一致，而不一致的后果很隐蔽：模型额度显示正常、窗口的美元上限却凭空消失
* （回落成推算值，数字看着合理其实是错的）。
*
* 输入同样是**厂商原样给的字符串**，所以 `Go Plus` / `go_plus` / `GOPLUS` 都要认。
* @param planName - 套餐展示名（可以是 `Go`、`Go Plus`、`goplus`、`Plus`…）。
* @returns 候选键（至少 1 个；认不出档位时为空数组）。
*/
function planKeyCandidates(planName) {
	const key = planKeyOf(planName);
	if (key === void 0) return [];
	const fallback = PLAN_KEY_FALLBACK[key];
	return fallback === void 0 ? [key] : [key, fallback];
}
//#endregion
//#region src/vendors/opendesign/quota.ts
/**
* Open Design 额度：账单摘要 + 可选的 vela 周期额度 → 归一化的 {@link QuotaSnapshot}。
*
* 端点与字段逐条对照厂商事实（计划 §0、§2.5）：
* - 账单摘要：`GET https://amr-api.open-design.ai/api/v1/billing/summary`（**控制面密钥**，
*   `Authorization: Bearer`）→ `{ membershipTier, subscriptionStatus, subscriptionCurrentPeriodEnd,
*   subscriptionCancelAtPeriodEnd, creditsPerUsd }`；
* - 周期额度（Coding Plan，可选）：本机 `vela billing preflight --workspace-id <id> --format json`
*   → `{ workspaceId, codingPlan: { windows: [{ usedCredits, limitCredits, remainingCredits,
*   durationSeconds, resetsAt }] } }`。只在该账号配置了 `workspaceId` 且装配层能解析到 vela 时
*   查询；失败只记 `failures`，不拖垮整体，绝不倒成 0。
*
* **单位**（纪律：有单位必须带）：窗口的原始读数是**信用点**。摘要给了 `creditsPerUsd > 0`
* 时按美元口径折出来（`{ used, cap, unit: "usd" }`）；没有换算率时**不摆无单位信用点**，
* 改用百分比口径（`{ percent }`，超出上限时为 `100` 并置 `exceeded`）。字段缺失一律
* **不写**该字段 —— 「未公布」与「真的是 0」在 UI 上必须是两种读数。
*
* **余额 `wallet/balance` 本期不请求**（计划 §2.5）：现有客户端契约（`usage-contract.ts` 的
* `QuotaSummary`、`client/quota.ts` 的窗口渲染）没有余额的展示位，硬塞会把一个无处安放的数字
* 带进线上契约；留待后续任务（端点事实已记在这里，接的时候只需多拉一次）。
*
* **`subscriptionCancelAtPeriodEnd` 本期丢弃**：`QuotaPlan` 没有对应槽位（计划 §2.5 的同一
* 判断），不为了它扩共享内核。
* @module dsh-llm-account/src/vendors/opendesign/quota
*/
/** 额度/账单链路的默认基地址（计划 §1：`amr-api` 是控制面入口）。 */
const DEFAULT_WALLET_BASE_URL = "https://amr-api.open-design.ai/api/v1";
/** 账单摘要端点路径。 */
const BILLING_SUMMARY_PATH = "/billing/summary";
/**
* 每个端点的预算（毫秒）。额度读数是**后台**请求（侧边栏轮询 / 面板打开），不该占住
* 聊天请求那一档 5 分钟的预算；15 秒足够控制面回应，也不会让页面长时间转圈。
*/
const DEFAULT_QUOTA_TIMEOUT_MS = 15e3;
/** 账单摘要响应体的字节上限（1 MiB）。 */
const QUOTA_MAX_BODY_BYTES = 1048576;
/** 判定一个值是否为「普通对象」（排除 `null` 与数组）。 */
function isRecord$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 读取非空字符串。 */
function stringValue(value) {
	if (typeof value !== "string") return void 0;
	const trimmed = value.trim();
	return trimmed === "" ? void 0 : trimmed;
}
/**
* 读取有限数字（缺失或非数字一律 `undefined`，不倒成 0）。
*
* **也认数字字符串**：`vela billing preflight` 的 `usedCredits` / `limitCredits` 是
* `"906"` / `"50000"` 这种字符串（2026-10-18 实测），只认 `number` 会让窗口只剩重置时间、
* 没有任何数字 —— 界面上就是「有额度条但没有额度信息」。
* @param value - 端点给的值（数字或数字字符串）。
* @returns 有限数字，或 `undefined`。
*/
function numberValue(value) {
	if (typeof value === "number") return Number.isFinite(value) ? value : void 0;
	if (typeof value !== "string") return void 0;
	const trimmed = value.trim();
	if (trimmed === "") return void 0;
	const parsed = Number(trimmed);
	return Number.isFinite(parsed) ? parsed : void 0;
}
/** 错误对象到一行文案；非 Error 原样转字符串。 */
function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
/**
* 试一次 HTTP 版的周期额度。
*
* 成功与失败都返回**结构化的结论**（不是抛错）：调用方要据此决定是退回 vela，
* 还是直接把原因写进失败项。绝不在失败时倒成「零额度」—— 那会让用户以为这个账号用完了。
* @param workspaceId - 该账号的工作区。
* @param deps - 端口依赖（要 `preflightHttp` 与 `resolveControlKey`）。
* @returns `{ ok: true, value }` 或 `{ ok: false, reason }`。
*/
async function tryHttpPreflight(workspaceId, controlKey, deps, signal) {
	const run = deps.preflightHttp;
	if (run === void 0) return {
		ok: false,
		reason: "这个宿主版本没有 HTTP 周期额度接口"
	};
	try {
		const value = await run(workspaceId, controlKey, signal);
		if (value === void 0) return {
			ok: false,
			reason: "HTTP 接口没有返回数据"
		};
		return {
			ok: true,
			value
		};
	} catch (error) {
		return {
			ok: false,
			reason: messageOf(error)
		};
	}
}
/**
* vela 周期额度能不能用在这个账号上（多账号的身份闸门）。
*
* 背景：`vela billing preflight` **没有 `--key` 参数** —— 它永远用本机 vela 登录态那份
* 身份去查。于是同一个网关挂多个账号时：
*
* | 场景 | preflight 返回 | 该不该采信 |
* | --- | --- | --- |
* | 账号与 vela 登录态同一人 | 这个账号的用量 | ✅ 采信 |
* | 账号是另一个人 | **别人的用量** | ❌ 绝不采信 |
* | 任一身份读不到 | 不知道是谁的 | ❌ 不猜 |
*
* 另外 `~/.amr/config.json` 是**单例文件**（只有 `profiles.prod`）：第二个账号走网页登录会
* 覆盖第一个。所以「vela 登录态 = 最后一个登录的账号」是常态，更必须逐次核对身份。
* @param ref - 账号 ref。
* @param deps - 端口依赖（要 `identitiesOf`）。
* @returns `same` 可采信；`different` 不是同一人；`unknown` 判断不了。
*/
async function checkPreflightIdentity(ref, controlKey, deps, signal) {
	if (deps.identitiesOf === void 0) return "unknown";
	let identities;
	try {
		identities = await deps.identitiesOf(ref, controlKey, signal);
	} catch {
		return "unknown";
	}
	const account = normalizeKey(identities?.account);
	const vela = normalizeKey(identities?.vela);
	if (account === void 0 || vela === void 0) return "unknown";
	return account === vela ? "same" : "different";
}
/**
* 剥掉网关的 `data` 包装：负载是 `{ data: { … } }` 时取里层，否则用负载自己
* （形状不可信，两种都认；`data: null` 是「没有数据」而不是「读失败」）。
* @param payload - 端点负载。
* @returns 有效载荷对象，或 `undefined`。
*/
function payloadRecord(payload) {
	if (!isRecord$1(payload)) return void 0;
	return isRecord$1(payload.data) ? payload.data : payload;
}
/**
* 把端点的重置时刻转成 epoch 毫秒。数字按毫秒原样收下，字符串按 ISO 解析；缺失或解析不了
* 就是「未知」，不补 0、不补当前时间（与另两家同一纪律）。
* @param value - 端点给的 `resetsAt`。
* @returns epoch 毫秒，或 `undefined`。
*/
function epochMillis(value) {
	if (typeof value === "number") return Number.isFinite(value) ? value : void 0;
	const text = stringValue(value);
	if (text === void 0) return void 0;
	const parsed = Date.parse(text);
	return Number.isNaN(parsed) ? void 0 : parsed;
}
/** 已知时长（秒）→ 窗口键；5 小时与 7 天是厂商在发的两种，30/31 天留给未来的月度窗口。 */
const DURATION_KEYS = {
	18e3: "fiveHour",
	604800: "weekly",
	2592e3: "monthly",
	2678400: "monthly"
};
/**
* 一个 preflight 窗口的键：已知时长映射成归一化键，未知时长**原样用秒数**当键
* （不猜它是哪种周期），时长缺失时用空键（界面渲染成「额度」）。
* @param duration - 端点给的 `durationSeconds`。
* @returns 窗口键。
*/
function windowKeyOf(duration) {
	const seconds = numberValue(duration);
	if (seconds === void 0) return "";
	return DURATION_KEYS[seconds] ?? String(seconds);
}
/**
* 归一化一个 preflight 窗口。
*
* **上限（`cap`）优先用官方公布的美元值**，而不是从 credits 换算 —— 需求
* 明确要求「按照官方的实际口径来而不是靠推算」。
*
* 理由：接口给的 `creditsPerUsd`（实测 10000）与官方文档的窗口额度**对不上**
* （2026-11-08 实测：Go 周窗口官方 $55、`limitCredits` 150000 → 真实比率约 2727，
* 而接口说 10000），按接口字段反推得到的美元值明显偏小。与其用接口字段推算，
* 不如直接采信官方文档：
*
* | 套餐 | 7 天窗口 | 5 小时窗口 |
* | --- | --- | --- |
* | Go | $55 | $18 |
* | Plus | $74 | 不设 |
* | Pro | $90 | 不设 |
* | Max | $150 | 不设 |
*
* （2026-10-21 的旧值：Go $30/$10、Plus $40。官方调价后更新，见 `WINDOW_CAP_USD`。）
*
* `used` 仍需要换算率（官方不公布「已用多少美元」），这时用「官方上限 ÷ 接口的
* limitCredits」得到的比率 —— 它由两个已知量相除而来，与 `cap` 自洽。
* @param raw - 端点给的一个窗口。
* @param creditsPerUsd - 换算率（`creditsPerUsd` 或由上限反推，见 {@link ratioOf}）。
* @param officialCap - 官方公布的这个窗口的美元上限（没有时 `undefined`）。
* @returns 归一化窗口；整行不是对象时为 `undefined`。
*/
function windowOf(raw, creditsPerUsd, officialCap) {
	if (!isRecord$1(raw)) return void 0;
	const key = windowKeyOf(raw.durationSeconds);
	const resetAt = epochMillis(raw.resetsAt);
	const usedCredits = numberValue(raw.usedCredits);
	const limitCredits = numberValue(raw.limitCredits);
	const cap = officialCap !== void 0 && officialCap > 0 ? officialCap : creditsPerUsd !== void 0 && creditsPerUsd > 0 && limitCredits !== void 0 ? limitCredits / creditsPerUsd : void 0;
	const ratio = officialCap !== void 0 && officialCap > 0 && limitCredits !== void 0 && limitCredits > 0 ? limitCredits / officialCap : creditsPerUsd !== void 0 && creditsPerUsd > 0 ? creditsPerUsd : void 0;
	if (cap !== void 0 || ratio !== void 0 && usedCredits !== void 0) {
		const window = {
			key,
			unit: "usd"
		};
		if (usedCredits !== void 0 && ratio !== void 0) window.used = usedCredits / ratio;
		if (cap !== void 0) window.cap = cap;
		if (resetAt !== void 0) window.resetAt = resetAt;
		return window;
	}
	const percent = usedCredits !== void 0 && limitCredits !== void 0 && limitCredits > 0 ? Math.min(100, Math.max(0, usedCredits / limitCredits * 100)) : void 0;
	const window = { key };
	if (percent !== void 0) window.percent = percent;
	if (resetAt !== void 0) window.resetAt = resetAt;
	if (usedCredits !== void 0 && limitCredits !== void 0 && limitCredits > 0 && usedCredits > limitCredits) window.exceeded = true;
	return window;
}
/**
* 把 preflight 负载里的窗口都归一化。
*
* 只认 `codingPlan.windows` 这一条路径（计划 §0 的线上形状）；`codingPlan` 缺失表示该账号
* 没有周期套餐（不是失败），返回空数组。
* @param preflight - `billing preflight` 的负载。
* @param creditsPerUsd - 换算率（`creditsPerUsd` 或由官方上限反推）。
* @param tier - 套餐档位；用来查官方窗口上限表（没有时只按换算率折）。
* @returns 归一化窗口，按端点给的顺序。
*/
function windowsOf(preflight, creditsPerUsd, tier) {
	const record = payloadRecord(preflight);
	const codingPlan = record !== void 0 && isRecord$1(record.codingPlan) ? record.codingPlan : void 0;
	const rows = codingPlan !== void 0 && Array.isArray(codingPlan.windows) ? codingPlan.windows : [];
	const caps = windowCapsOf(tier);
	const windows = [];
	for (const row of rows) {
		const duration = isRecord$1(row) ? numberValue(row.durationSeconds) : void 0;
		const field = duration === void 0 ? void 0 : DURATION_TO_CAP[duration];
		const window = windowOf(row, creditsPerUsd, field === void 0 ? void 0 : caps?.[field]);
		if (window !== void 0) windows.push(window);
	}
	return windows;
}
/**
* 从 **preflight** 读套餐档位（`codingPlan.tier`）。
*
* 为什么需要这条来源（2026-10-21 实测）：`billing/summary` 与
* `vela billing summary` **都回 403**，而套餐名一直是从前者读的 —— 于是真机上
* 套餐徽标永远是空的（实际情况「opendesign 部分显示不全」）。同一个账号的
* `billing preflight` 却稳定给出 `codingPlan.tier`（实测 `"go"`），而这份数据本来
* 每次都在读（额度窗口就来自它），等于**白拿**。
*
* 只取档位：`codingPlan` 里没有套餐状态与账期，不编。
* @param preflight - `billing preflight` 的负载。
* @returns 套餐（只有 `id`/`name`）；没有 `codingPlan` 或没给 tier 时 `undefined`。
*/
function planFromPreflight(preflight) {
	const record = payloadRecord(preflight);
	if (record === void 0 || !isRecord$1(record.codingPlan)) return void 0;
	if (record.codingPlan.eligible === false) return void 0;
	const tier = stringValue(record.codingPlan.tier);
	if (tier === void 0) return void 0;
	return {
		id: tier,
		name: tier
	};
}
/**
* 归一化账单摘要里的套餐。`membershipTier` 是标识也是展示名（厂商没有单独的展示名），
* `subscriptionStatus` 原样透传（开放词表，界面认不出的原样显示）。
*
* 字段名**宽容读取**：厂商文档写的是 `membershipTier` / `subscriptionStatus` /
* `subscriptionCurrentPeriodEnd`，但同一家的不同网关/版本用过 `tier`、`plan`、`status`、
* `currentPeriodEnd`，也可能把订阅包在 `subscription` 子对象里。名字对不上就整块套餐消失
* 是用户看到的现象（「套餐信息也没有」），所以这里按优先级依次认。
* @param summary - `/billing/summary` 的负载。
* @returns 套餐；标识与状态都没有时为 `undefined`。
*/
function planOf(summary) {
	const record = payloadRecord(summary);
	if (record === void 0) return void 0;
	const nested = isRecord$1(record.subscription) ? record.subscription : void 0;
	const pick = (names) => {
		for (const name of names) {
			const value = record[name] ?? nested?.[name];
			if (value !== void 0) return value;
		}
	};
	const tier = stringValue(pick([
		"membershipTier",
		"membership",
		"tier",
		"plan",
		"subscriptionTier"
	]));
	const status = stringValue(pick([
		"subscriptionStatus",
		"status",
		"subscriptionState"
	]));
	if (tier === void 0 && status === void 0) return void 0;
	const plan = { id: tier ?? "" };
	if (tier !== void 0) plan.name = tier;
	if (status !== void 0) plan.status = status;
	const periodEnd = epochMillis(pick([
		"subscriptionCurrentPeriodEnd",
		"currentPeriodEnd",
		"periodEnd",
		"renewsAt"
	]));
	if (periodEnd !== void 0) plan.periodEnd = periodEnd;
	const periodStart = epochMillis(pick([
		"subscriptionCurrentPeriodStart",
		"currentPeriodStart",
		"periodStart"
	]));
	if (periodStart !== void 0) plan.periodStart = periodStart;
	return plan;
}
/** 摘要里的换算率（`creditsPerUsd`）；缺失或非正数读作「没有换算率」。 */
function creditsPerUsdOf(summary) {
	const record = payloadRecord(summary);
	const value = record === void 0 ? void 0 : numberValue(record.creditsPerUsd);
	return value !== void 0 && value > 0 ? value : void 0;
}
const WINDOW_CAP_USD = {
	go: {
		monthly: 220,
		weekly: 55,
		fiveHour: 18
	},
	plus: {
		monthly: 310,
		weekly: 74
	},
	pro: {
		monthly: 480,
		weekly: 90
	},
	max: {
		monthly: 900,
		weekly: 150
	}
};
/**
* 按档位名取**窗口上限表**，档位写法宽松（`Go Plus` / `go_plus` / `goplus` / `Plus` 都认）。
*
* 为什么要经 `planKeyCandidates` 而不是直接 `toLowerCase()`（2026-11-08 修）：
* 窗口上限表里的键是 `go` / `plus` / `pro` / `max`，而官方页面的列头写的是
* `Go Plus` / `Go Max`，`vela preflight` 的 `tier` 又可能给 `go_plus` 这种下划线形式。
* 以前这里是裸 `toLowerCase()` 查表 —— 只有 `go` 恰好能对上，其它写法**整张表都查不到**，
* 于是窗口的美元上限凭空消失、回落成「credits ÷ 接口换算率」的推算值：
* 数字看着合理，其实是错的（而且与逐模型额度那条路径的口径不一致 ——
* 那一侧一直用 `planKeyOf`，同一个档位模型能查到、窗口查不到）。
*
* 现在两侧共用同一套候选键，不会再分叉。
* @param tier - `codingPlan.tier`（厂商原样给的字符串）。
* @returns 该档位的窗口上限；档位认不出时 `undefined`（不猜）。
*/
function windowCapsOf(tier) {
	if (tier === void 0) return void 0;
	for (const key of planKeyCandidates(tier)) {
		const caps = WINDOW_CAP_USD[key];
		if (caps !== void 0) return caps;
	}
}
/** 窗口时长（秒）→ 官方上限表里的字段。 */
const DURATION_TO_CAP = {
	18e3: "fiveHour",
	604800: "weekly",
	2592e3: "monthly",
	2678400: "monthly"
};
/**
* 从**官方窗口上限**反推换算率（`creditsPerUsd` 的替代来源）。
*
* 思路：官方告诉我们「这个套餐的 7 天窗口是 $30」，接口告诉我们「这个窗口的
* limitCredits 是 150000」——两者相除就是换算率。只在 `billing/summary` 拿不到
* 换算率时才用，且**必须有一档能对上**，否则返回 `undefined`（不猜）。
*
* @param preflight - `billing preflight` 的负载（提供 `limitCredits`）。
* @param tier - 套餐档位（`codingPlan.tier`）。
* @returns 换算率（credits / USD）；推不出来时 `undefined`。
*/
function creditsPerUsdFromCaps(preflight, tier) {
	if (tier === void 0 || tier === "") return void 0;
	const caps = windowCapsOf(tier);
	if (caps === void 0) return void 0;
	const record = payloadRecord(preflight);
	if (record === void 0 || !isRecord$1(record.codingPlan)) return void 0;
	const rows = Array.isArray(record.codingPlan.windows) ? record.codingPlan.windows : [];
	for (const row of rows) {
		if (!isRecord$1(row)) continue;
		const duration = numberValue(row.durationSeconds);
		if (duration === void 0) continue;
		const field = DURATION_TO_CAP[duration];
		if (field === void 0) continue;
		const cap = caps[field];
		if (cap === void 0 || cap <= 0) continue;
		const limit = numberValue(row.limitCredits);
		if (limit === void 0 || limit <= 0) continue;
		const rate = limit / cap;
		if (Number.isFinite(rate) && rate > 0) return rate;
	}
}
/**
* 把两个来源的负载归一化成一次额度读数。纯函数：不做 I/O、不缓存。
* @param parts - 账单摘要、preflight 负载与已记名的失败项。
* @returns 归一化读数；窗口顺序 = preflight 给的顺序，**不再追加**任何本地补的窗口。
*/
function toQuotaSnapshot(parts) {
	const plan = planOf(parts.summary) ?? planFromPreflight(parts.preflight);
	/**
	* **窗口上限直接采信官方公布的美元值**（`WINDOW_CAP_USD`），不靠换算推算 ——
	* 2026-10-21 明确的口径：接口的 `creditsPerUsd`（实测 10000）与官方文档
	* （Go 周窗口 $30，对应 5000）对不上，算出来的上限只有实际的一半。
	*
	* 换算率只用来算「已用多少美元」：官方上限 ÷ 接口的 `limitCredits`。
	* 两者都拿不到时退回 `creditsPerUsd`，再不行就进百分比口径。
	*/
	const creditsPerUsd = creditsPerUsdFromCaps(parts.preflight, plan?.id) ?? creditsPerUsdOf(parts.summary);
	return {
		windows: windowsOf(parts.preflight, creditsPerUsd, plan?.id),
		...plan === void 0 ? {} : { plan },
		failures: [...parts.failures],
		...parts.failuresFatal === void 0 ? {} : { failuresFatal: [...parts.failuresFatal] }
	};
}
/** 去掉基地址末尾的斜杠（用户可能把 `/api/v1/` 写进来）。 */
function trimBase(base) {
	return base.replace(/\/+$/, "");
}
/**
* Open Design 的额度端口。
*
* `snapshot()` 的顺序：解析当前账号的控制面密钥 → `GET /billing/summary` →（配置了
* workspaceId 且注入了 preflight 时）vela 周期额度。**每个来源各自 try/catch**，失败只把
* 一句人话记进 `failures`，其余照常返回。没有控制面密钥时抛 `MISSING_CREDENTIAL`，一个端点
* 都不请求（与另两家同一语义）：缺密钥是「账号没配全」，不是「额度读不到」。
* @param deps - 账号 ref、密钥解析、工作区解析、`fetch`、vela 与基地址/预算。
* @returns 额度端口。
*/
function createOpenDesignQuota(deps) {
	const base = trimBase(deps.walletBase === void 0 || deps.walletBase.trim() === "" ? DEFAULT_WALLET_BASE_URL : deps.walletBase);
	const timeoutMs = deps.timeoutMs !== void 0 && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0 ? deps.timeoutMs : DEFAULT_QUOTA_TIMEOUT_MS;
	/**
	* 拉一次账单摘要。失败时**带上原因**：套餐/额度整块缺席时，界面只有一句「没有数据」
	* 对排查毫无帮助（「套餐信息也没有」—— 到底是被拒、超时，还是这个账号本来
	* 就没有订阅，三种情况该说三种话）。
	* @param key - 控制面密钥（缺省回退到推理密钥）。
	* @returns 负载，或失败原因（人话）。
	*/
	async function getSummary(key, signal) {
		try {
			const requestSignal = signal === void 0 ? AbortSignal.timeout(timeoutMs) : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
			const response = await deps.fetchImpl(`${base}${BILLING_SUMMARY_PATH}`, {
				headers: {
					Authorization: `Bearer ${key}`,
					...IDENTITY_ENCODING_HEADER
				},
				signal: requestSignal
			});
			if (!response.ok) return { problem: `账单接口返回 HTTP ${response.status}` };
			const payload = await readBoundedJson(response, QUOTA_MAX_BODY_BYTES);
			if (!isRecord$1(payload)) return { problem: "账单接口返回了认不出的正文" };
			return { payload };
		} catch (error) {
			return { problem: `账单接口不可达（${messageOf(error)}）` };
		}
	}
	return { async snapshot(accountRef, signal) {
		const ref = accountRef ?? deps.ref();
		signal?.throwIfAborted();
		const key = ref === void 0 ? void 0 : normalizeKey(await deps.resolveControlKey(ref, signal));
		if (key === void 0) {
			const account = ref === void 0 ? "(none selected)" : `"${ref}"`;
			throw new LlmError(`llm-opendesign: no usable control key for Open Design account ${account}; store it through the credentials service, export it in the launching environment, or run \`vela login\``, "MISSING_CREDENTIAL");
		}
		/** 全部失败文案（UI 一条不丢）。 */
		const failures = [];
		/**
		* **致命**失败：只有让余额/套餐本身不可信的那些。
		*
		* 分档理由（2026-11-14）：周期额度（5 小时/周）读不到时，余额与套餐仍然准确 ——
		* 把它当致命会让那两个账号永远显示「额度读取失败」，而它们的数字其实好好的。
		* 实测场景：vela 登录态只属于其中一个账号，另外两个走 vela 必然 403。
		*/
		const fatal = [];
		const summaryPromise = getSummary(key, signal);
		const workspacePromise = ref === void 0 ? Promise.resolve(void 0) : Promise.resolve().then(() => deps.workspaceIdOf(ref, signal)).then((value) => normalizeKey(value)).catch(() => void 0);
		const httpPreflightPromise = workspacePromise.then(async (resolvedWorkspace) => {
			if (resolvedWorkspace === void 0 || ref === void 0 || deps.preflightHttp === void 0) return void 0;
			return tryHttpPreflight(resolvedWorkspace, key, deps, signal);
		});
		const [read, workspaceId, parallelHttpPreflight] = await Promise.all([
			summaryPromise,
			workspacePromise,
			httpPreflightPromise
		]);
		let summary = read.payload;
		let readProblem = read.problem;
		/** 身份闸门只跑一次，summary 回退与后续 preflight 回退共用结论。 */
		let identityVerdict;
		const sameVelaIdentity = async () => {
			if (ref === void 0) return false;
			identityVerdict ??= checkPreflightIdentity(ref, key, deps, signal);
			return await identityVerdict === "same";
		};
		if (summary === void 0 && deps.summaryFallback !== void 0) {
			if (!await sameVelaIdentity()) readProblem = `${readProblem ?? "没有返回数据"}；本机 vela 登录态无法确认与本账号一致，未采用回退摘要`;
			else try {
				const fallback = await deps.summaryFallback(signal);
				if (fallback !== void 0) {
					summary = fallback;
					readProblem = void 0;
				}
			} catch (error) {
				readProblem = `${readProblem ?? "没有返回数据"}；vela 回退也失败（${messageOf(error)}）`;
			}
		}
		if (summary !== void 0 && ref !== void 0 && deps.reportLiveness !== void 0) try {
			deps.reportLiveness(ref, livenessOf(summary));
		} catch {}
		if (summary === void 0) {
			const kind = ref === void 0 || deps.controlKeyKind === void 0 ? void 0 : await deps.controlKeyKind(ref, signal);
			const summaryFailure = kind === "inference-only" ? "这个账号只有推理密钥（sk-amr…），没有控制面密钥（vela_ctrl…），所以读不到余额与周期额度。这条链只认控制面密钥 —— 请用**网页登录**重新登录这个账号一次，它会把这个账号的 vela_ctrl… 自动导入；重试或换密钥都无效。" : kind === "none" ? "这个账号还没有任何可用密钥：余额与周期额度需要控制面密钥（vela_ctrl…），请用网页登录登录一次，或在设置里填一把 API key 用于推理。" : `账单摘要读取失败（${readProblem ?? "没有返回数据"}）：套餐信息与额度换算单位暂时缺失`;
			failures.push(summaryFailure);
			fatal.push(summaryFailure);
		}
		let preflight;
		if (workspaceId !== void 0 && ref !== void 0 && (deps.preflightHttp !== void 0 || deps.preflight !== void 0)) {
			/**
			* **优先走 HTTP**（2026-10-21 发现，多账号额度的正解）。
			*
			* `GET /workspaces/{ws}/billing/preflight` 用**这个账号自己的控制面密钥**鉴权，
			* 返回的东西与 `vela billing preflight` 完全一致（实测字段逐项相同：
			* `codingPlan.windows[].usedCredits / limitCredits / resetsAt`）。
			*
			* 为什么它才是正解：vela CLI 没有 `--key` 参数，永远拿**本机登录态**那份身份去查 ——
			* 同一网关挂第二个人的账号时，它返回的是别人的用量，只能靠身份闸门整段跳过。
			* HTTP 版按账号鉴权，所以**每个账号都能拿到自己的准确数字**，不需要闸门。
			*
			* 顺序有意为之：HTTP 能通就绝不用 vela（那条路有身份歧义）；HTTP 失败
			* （老版本没这个端点 / 网络问题）才退回 vela，那时仍然要过身份闸门。
			*/
			const viaHttp = parallelHttpPreflight ?? await tryHttpPreflight(workspaceId, key, deps, signal);
			if (viaHttp.ok) preflight = viaHttp.value;
			else if (deps.preflight !== void 0) {
				const verdict = await (identityVerdict ??= checkPreflightIdentity(ref, key, deps, signal));
				if (verdict !== "same") failures.push(verdict === "different" ? "周期额度：HTTP 接口不可用，退回本机 vela 查询；而 vela 登录态与本账号不是同一个人，为避免显示别人的用量已跳过（余额与套餐仍然准确）" : "周期额度：HTTP 接口不可用，退回本机 vela 查询；无法确认登录态与本账号是否同一人，已跳过（余额与套餐仍然准确）");
				else try {
					const value = await deps.preflight(workspaceId, signal);
					if (value === void 0) failures.push("周期额度查询没有返回数据：本机 vela 没给出可用的读数");
					else preflight = value;
				} catch (error) {
					failures.push(`周期额度查询失败：${messageOf(error)}`);
				}
			} else failures.push(`周期额度查询失败：${viaHttp.reason}`);
		} else if (workspaceId === void 0) failures.push(ref === void 0 ? "未选中账号：周期额度需要先选一个账号" : "该账号未配置工作区：周期额度需要 workspaceId（网页登录会自动写入，也可在设置里手填）");
		return toQuotaSnapshot({
			...summary === void 0 ? {} : { summary },
			...preflight === void 0 ? {} : { preflight },
			failures,
			failuresFatal: fatal
		});
	} };
}
//#endregion
//#region src/core/diagnostic-text.ts
/**
* 诊断文案脱敏：保留错误码、HTTP 状态与病因，去掉密钥、邮箱、账号 ref 与本机用户路径。
*
* 账号 ref 本身仍是凭据槽身份，不在存储层改名；这里只保护会进入会话错误、日志和排障材料的副本。
*/
/** 把一段不可信诊断文本变成可安全展示的文本。 */
function redactDiagnostic(text) {
	return text.replace(/\u001b\[[0-9;]*m/g, "").replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]").replace(/sk-[A-Za-z0-9_-]{8,}/g, "[redacted-key]").replace(/vela_[A-Za-z0-9_-]{8,}/g, "[redacted-key]").replace(/DSH_LLM_ACCOUNT_OPENDESIGN_[A-Za-z0-9_]+/g, "[redacted-account]").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]").replace(/([?&](?:email|userCode|deviceId|token|code|access_token|refresh_token)=)[^&#\s]+/gi, "$1[redacted]").replace(/[A-Za-z]:[\\/]Users[\\/][^\\/\s]+/gi, "[user-path]").replace(/\/(?:home|Users)\/[^/\s]+/gi, "[user-path]");
}
//#endregion
//#region src/vendors/opendesign/login.ts
/**
* Open Design 网页登录：设备授权（浏览器批准），由官方 `vela login` 完成（计划 §2.6）。
*
* 流程与厂商事实（计划 §0）逐条对照：
* 1. `begin()` 按 VELA_BIN → 桌面端内置 → PATH 的顺序解析 vela（{@link findVelaBinary}），
*    `spawn(vela, ["login"])`；
* 2. `stdout` 先出现 `Open this URL to continue:`，**下一行**是激活网址
*    （`https://<host>/cli/activate?deviceId=…`），随后 `Code: XXXX`；在**有界的**
*    {@link VELA_PARSE_TIMEOUT_MS} 内解析出来就进入 `waiting`（带 `authUrl`/`userCode`/
*    `expiresAt`），解析超时 → `failed/reason:"timeout"`；
* 3. 找不到 vela 时：`~/.amr/config.json` 已有可用 profile 就**直接导入**并 `success`
*    （本机登录产物就是登录结果，没必要逼用户再装一个 CLI），否则 `failed/reason:"vela-missing"`；
* 4. 后台等「子进程退出」或「配置文件出现」两个条件中**先到的那个**；成功后把
*    `runtimeKey`/`controlKey`/工作区交给注入的 `storeKey`（装配层负责「同 ref 换密钥，否则
*    add」）；配置文件坏掉 → `failed/reason:"config-invalid"`，子进程正常退出却没留下登录
*    产物 → `failed/reason:"no-signin"`，子进程异常退出 → `failed/reason:"unavailable"`；
* 5. `status()` 纯读内存；`cancel()` kill 子进程（`waiting` 中取消 → `failed/reason:"cancelled"`）；
*    终态之后的下一次 `begin()` 才开新尝试；`ctx.effect` 卸载时 `cancel()`。
*
* **只读不改写** `~/.amr/config.json`（计划 §0 的明确要求）：本模块只用 `readFile` 读它。
* **不 import 宿主 ctx**：`spawn`/`readFile`/`sleep`/`now`/`resolveVela`/`storeKey` 全部注入，
* 离线可单测（计划 §2.6 的最后一条）。
*
* 同一份实现还导出 {@link createVelaPreflight}：`vela billing preflight --workspace-id <id>
* --format json` 的读取器，供额度端口注入（`quota.ts` 的 `preflight` 依赖）。它共用这里的
* vela 解析与「收完子进程输出」的小工具，不重复一份 CLI 事实。
* @module dsh-llm-account/src/vendors/opendesign/login
*/
/** 本登录流所属的 provider 路由（ref 生成的厂商段）。 */
const OPEN_DESIGN_LOGIN_VENDOR = "opendesign";
/** `billing preflight` 的预算（毫秒）。 */
const VELA_PREFLIGHT_TIMEOUT_MS = 2e4;
/** 本机登录产物的默认路径（只读，见模块头）。 */
function defaultProfilePath() {
	return join(homedir(), ".amr", "config.json");
}
/**
* 一次 `vela` 启动该用什么 spawn 参数（纯函数，便于单测）。
*
* **Windows 上非 `.exe` 一律走 shell**（2026-10-20 真机实测）：
*
* | 配置 | 结果 |
* | --- | --- |
* | `shell: false` + `.cmd` | **EINVAL**（`spawn EINVAL`，stdout 零字节） |
* | `shell: true` + `.cmd` | 正常拿到网址与验证码 |
*
* npm 全局安装生成的是 `.cmd`（外加 `.ps1` 与**无扩展名**的 sh 脚本）。旧实现只给
* `.cmd`/`.bat` 开 shell —— 一旦命中的是那个无扩展名的 `vela`，就落到 `shell: false`
* 分支，于是 `EINVAL`（用户在新设备上看到的就是这个）。
*
* 判据因此从「扩展名是不是 cmd/bat」改成「**是不是原生可执行映像**」：
* Windows 上只有 `.exe` 能直接 spawn，其余都交给 cmd.exe。
*
* 关于 `DEP0190`（shell + args 是拼接而非转义）：这里 args 恒为 `["login"]`，
* 没有用户输入参与，不构成注入面。
* @param command - 解析到的 vela 路径。
* @param platform - 平台（缺省取当前进程；注入便于测试 Windows 分支）。
* @param exists - 文件存在判定（缺省 `existsSync`；测试可注入 npm 同目录 shim）。
* @returns 直接交给 `nodeSpawn` 的参数。
*/
function spawnOptionsFor(command, platform = process.platform, exists = existsSync) {
	const native = /\.exe$/i.test(command);
	const base = {
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		],
		windowsHide: true
	};
	if (platform !== "win32" || native) return {
		command,
		options: base
	};
	if (!/\.[^\\/]+$/u.test(command)) for (const suffix of [
		".cmd",
		".bat",
		".exe"
	]) {
		const candidate = `${command}${suffix}`;
		if (exists(candidate)) return spawnOptionsFor(candidate, platform, exists);
	}
	return {
		command: `"${command}"`,
		options: {
			...base,
			shell: true,
			windowsVerbatimArguments: true
		}
	};
}
/** 默认的启动方式：两个输出流都接管道，Windows 下不弹控制台窗口。 */
function defaultSpawn(command, args) {
	const { command: executable, options } = spawnOptionsFor(command);
	return spawn(executable, [...args], options);
}
/**
* vela 候选可执行文件名（Windows 优先 `.exe`，其次 npm 包装）。
*
* **`.cmd`/`.bat` 是必须的**（2026-10-20 真机）：用 `npm i -g @powerformer/vela-cli` 装的话，
* Windows 上生成的是 `vela.cmd`（外加 `.ps1` 与一个**无扩展名**的 sh 脚本），**没有 `.exe`**。
* 只找 `.exe` / `vela` 的旧清单会命中那个无扩展名的 sh 脚本 —— 而 Windows 不能直接执行它，
* `spawn` 于是触发 `error` 事件、一个字节都不输出，界面上就是
* 「vela 没有任何输出（命令可能没能启动）」。
*
* 顺序有意义：`.exe` 优先（官方安装器给的是原生二进制）；`.cmd` 次之（npm 包装，能跑）；
* 最后才是无扩展名的 `vela`（那是 POSIX shell 脚本，Windows 上基本跑不了，但保留给
* Git Bash / MSYS 之类的环境）。
*/
const VELA_FILE_NAMES = process.platform === "win32" ? [
	"vela.exe",
	"vela.cmd",
	"vela.bat",
	"vela"
] : ["vela"];
/** 桌面端内置 vela 的相对路径（计划 §0 的 `%LOCALAPPDATA%\Programs\Open Design\…`）。 */
const DESKTOP_VELA_RELATIVE = [
	"Programs",
	"Open Design",
	"resources",
	"open-design",
	"bin",
	"vela.exe"
];
/**
* 按 VELA_BIN → 桌面端内置 → PATH 的顺序找 vela（纯函数，注入环境与存在性判定便于单测）。
*
* `VELA_BIN` 非空时**直接采信**（用户显式指定的路径就是权威；它不存在时后续的启动会失败，
* 那是更准确的错误）；桌面端内置按 `%LOCALAPPDATA%` 展开；PATH 逐个目录找
* `vela.exe` / `vela`。
* @param env - 环境变量表（缺省 `process.env`）。
* @param exists - 文件存在性判定（缺省 `fs.existsSync`）。
* @returns vela 的路径，或 `undefined`（三个来源都没有）。
*/
function findVelaBinary(env = process.env, exists = existsSync) {
	const configured = normalizeKey(env.VELA_BIN);
	if (configured !== void 0) return configured;
	const localAppData = normalizeKey(env.LOCALAPPDATA);
	if (localAppData !== void 0) {
		const desktop = join(localAppData, ...DESKTOP_VELA_RELATIVE);
		if (exists(desktop)) return desktop;
	}
	for (const dir of (env.PATH ?? "").split(delimiter)) {
		if (dir.trim() === "") continue;
		for (const name of VELA_FILE_NAMES) {
			const candidate = join(dir, name);
			if (exists(candidate)) return candidate;
		}
	}
}
/** 默认的 vela 解析（生产读 `process.env` 与真实文件系统）。 */
function defaultResolveVela() {
	return Promise.resolve(findVelaBinary());
}
/** 去掉 ANSI 颜色转义：CLI 把提示行染色时，网址与验证码的提取不该被转义码挡住。 */
function stripAnsi(text) {
	return text.replace(/\u001b\[[0-9;]*m/g, "");
}
/** 诊断文本的最大长度：够看清原因，又不至于把界面撑爆。 */
const VELA_DIAGNOSTIC_LIMIT = 600;
/**
* 把 vela 的原始输出整理成一句可展示的诊断。
*
* 三条纪律：
* 1. **没有输出本身就是信息**（「命令没有任何输出」指向「启动失败」而非「格式变了」）；
* 2. **截断**到 `VELA_DIAGNOSTIC_LIMIT`，超长时明确标注被截断；
* 3. **抹掉像密钥的片段**：输出理论上不该含密钥，但诊断信息会被贴进聊天窗口，
*    宁可多一层过滤（`sk-…` / `vela_…` / 长十六进制串）。
* @param text - 累计的 stdout+stderr。
* @returns 诊断文本；完全没有输出时也给一句说明（`undefined` 表示不需要展示）。
*/
function describeVelaOutput(text) {
	const cleaned = redactDiagnostic(stripAnsi(text)).trim();
	if (cleaned === "") return "vela 没有任何输出（命令可能没能启动，或退出得比提示还快）";
	const flat = cleaned.replace(/\s+/g, " ");
	return flat.length <= VELA_DIAGNOSTIC_LIMIT ? flat : `${flat.slice(0, VELA_DIAGNOSTIC_LIMIT)}…（已截断，原长 ${flat.length} 字）`;
}
/** 输出块到文本（真实流给 `Buffer`；测试假实现可以直接给字符串）。 */
function textOfChunk(chunk) {
	if (typeof chunk === "string") return chunk;
	if (chunk instanceof Uint8Array) return Buffer.from(chunk).toString("utf8");
	return String(chunk ?? "");
}
/**
* 从 vela 的输出里解析授权网址与验证码（纯函数）。
*
* 网址有两种落法都认：`Open this URL to continue:` 的**下一行**（线上形状），或同一行冒号
* 之后；验证码是 `Code: XXXX` 那一行。解析不了的部分保持缺省 —— 调用方按「还没解析出来」
* 继续等，不猜。
* @param text - 累计的输出文本（含 ANSI 转义也认）。
* @returns 已解析出的部分。
*/
function parseVelaPrompt(text) {
	const lines = stripAnsi(text).split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
	let authUrl;
	let userCode;
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index];
		const sameLine = /Open this URL to continue:\s*(\S+)/i.exec(line);
		if (sameLine !== null && /^https?:\/\//i.test(sameLine[1] ?? "")) authUrl = sameLine[1];
		else if (/Open this URL to continue:?\s*$/i.test(line)) {
			const next = lines[index + 1];
			if (next !== void 0 && /^https?:\/\//i.test(next)) authUrl = next;
		}
		const code = /^Code:\s*(\S+)/i.exec(line);
		if (code !== null && code[1] !== void 0 && code[1] !== "") userCode = code[1];
	}
	return {
		...authUrl === void 0 ? {} : { authUrl },
		...userCode === void 0 ? {} : { userCode }
	};
}
/** 判定一个值是否为「普通对象」（排除 `null` 与数组）。 */
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
* 解析本机登录产物（纯函数，只读文本）。
*
* 形状：`{ profiles: { <slot>: { controlKey, runtimeKey, apiUrl, linkUrl, user: { id, email, name,
* plan } } } }`。取 `profiles.prod`；没有 `prod` 但**只有一个** profile 时取那一个
* （用户手改过槽名也还能救回来）；其它情况读作不可用。可用性的门槛是**非空 `runtimeKey`**
* —— 没有推理密钥的 profile 导进来只是一个配置不了的账号。工作区从 profile 顶层的
* `workspaceId` 或 `workspace.id` 里取（厂商形状是防御性读取，缺失就是缺省）。
* @param text - 配置文件原文。
* @returns 可导入的 profile，或 `undefined`（不可用/不是 JSON）。
*/
function parseAmrProfile(text) {
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		return;
	}
	if (!isRecord(parsed) || !isRecord(parsed.profiles)) return void 0;
	const profiles = parsed.profiles;
	let slot = "prod";
	let candidate = profiles.prod;
	if (!isRecord(candidate)) {
		const keys = Object.keys(profiles);
		if (keys.length !== 1) return void 0;
		slot = keys[0];
		candidate = profiles[slot];
	}
	if (!isRecord(candidate)) return void 0;
	const runtimeKey = normalizeKey(candidate.runtimeKey);
	if (runtimeKey === void 0) return void 0;
	const user = isRecord(candidate.user) ? candidate.user : void 0;
	const workspace = isRecord(candidate.workspace) ? candidate.workspace : void 0;
	const workspaceId = normalizeKey(candidate.workspaceId) ?? (workspace === void 0 ? void 0 : normalizeKey(workspace.id));
	return {
		slot,
		runtimeKey,
		...normalizeKey(candidate.controlKey) === void 0 ? {} : { controlKey: normalizeKey(candidate.controlKey) },
		...normalizeKey(candidate.apiUrl) === void 0 ? {} : { apiUrl: normalizeKey(candidate.apiUrl) },
		...normalizeKey(candidate.linkUrl) === void 0 ? {} : { linkUrl: normalizeKey(candidate.linkUrl) },
		...user === void 0 || normalizeKey(user.id) === void 0 ? {} : { userId: normalizeKey(user.id) },
		...user === void 0 || normalizeKey(user.email) === void 0 ? {} : { email: normalizeKey(user.email) },
		...user === void 0 || normalizeKey(user.name) === void 0 ? {} : { name: normalizeKey(user.name) },
		...user === void 0 || normalizeKey(user.plan) === void 0 ? {} : { plan: normalizeKey(user.plan) },
		...workspaceId === void 0 ? {} : { workspaceId }
	};
}
/**
* 给一个 profile 挑账号标签：邮箱 → 显示名 → profile 槽名。标签只影响展示与 ref 的可见部分
* （`accountRef` 会把它转义 + 哈希，不同标签永远不会共用一个凭据槽）。
* @param profile - 已解析的 profile。
* @returns 账号标签。
*/
function profileLabel(profile) {
	return profile.email ?? profile.name ?? profile.slot;
}
/** 默认等待：可被 abort 的定时器（与 opencode 的 `defaultSleep` 同一形状）。 */
function defaultSleep(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(/* @__PURE__ */ new Error("aborted"));
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(/* @__PURE__ */ new Error("aborted"));
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}
/**
* 一次 Open Design 网页登录尝试（单飞：等待中重复 `begin()` 返回同一个状态；解析还没落地时
* 复用在途 promise，避免两次启动各跑一个 vela）。
*/
var OpenDesignLoginFlow = class {
	#deps;
	#spawn;
	#readFile;
	#sleep;
	#now;
	#resolveVela;
	#profilePath;
	#timeoutMs;
	#parseTimeoutMs;
	#pollIntervalMs;
	#statusValue = { state: "idle" };
	/** 当前尝试的 vela 子进程；每次结算都由 `#teardown` 收掉。 */
	#child;
	/** 当前尝试的中止信号：取消/终结/下一次 `begin()` 都会中止它。 */
	#abort;
	/**
	* 尝试代际。profile 读取与 `storeKey` 都是 await，用户可能在这段时间里取消或重新登录；
	* 代际让迟到的结果认出自己已经不再拥有状态面，从而不落库、不改状态。
	*/
	#attemptSeq = 0;
	/** 正在启动的那次 `begin()`：它落地之前状态面还说不出 `waiting`，后来者必须复用。 */
	#starting;
	/** 启动期间到达的 `cancel()`：那次启动落地后自行退场。 */
	#cancelPending = false;
	/**
	* @param deps - 落库回调与各个 I/O 注入点。
	*/
	constructor(deps) {
		this.#deps = deps;
		this.#spawn = deps.spawn ?? defaultSpawn;
		this.#readFile = deps.readFile ?? ((path) => readFile(path, "utf8"));
		this.#sleep = deps.sleep ?? defaultSleep;
		this.#now = deps.now ?? (() => Date.now());
		this.#resolveVela = deps.resolveVela ?? defaultResolveVela;
		this.#profilePath = deps.profilePath ?? defaultProfilePath();
		this.#timeoutMs = deps.timeoutMs ?? 18e4;
		this.#parseTimeoutMs = deps.parseTimeoutMs ?? 3e4;
		this.#pollIntervalMs = deps.pollIntervalMs ?? 1e3;
	}
	/** @returns 等待授权时的授权网址。 */
	get authUrl() {
		return this.#statusValue.authUrl;
	}
	/**
	* 开始（或接续）一次尝试，返回其最新状态。
	* @returns 最新状态（`waiting` 时带授权网址与验证码）。
	*/
	async begin() {
		if (this.#statusValue.state === "waiting") return { ...this.#statusValue };
		if (this.#starting !== void 0) return { ...await this.#starting };
		this.#cancelPending = false;
		const starting = this.#startAttempt();
		this.#starting = starting;
		try {
			return { ...await starting };
		} finally {
			if (this.#starting === starting) this.#starting = void 0;
		}
	}
	/** @returns 当前尝试的状态面（副本：调用方改不动内部状态）。 */
	async status() {
		return { ...this.#statusValue };
	}
	/**
	* 取消等待中的尝试；终态不受影响。启动还没落地时只是标记，等它落地后自行退场。
	* @returns 取消动作完成（子进程已收掉）。
	*/
	async cancel() {
		if (this.#starting !== void 0) this.#cancelPending = true;
		if (this.#statusValue.state !== "waiting") return;
		await this.#settle(this.#attemptSeq, {
			state: "failed",
			reason: "cancelled"
		});
	}
	/**
	* 启动半程：解析 vela → 启动子进程 → 有界解析授权提示 → 进入 `waiting` 并在后台等批准。
	* 调用方只能经 `begin()` 的单飞栅栏进来。
	* @returns 尝试落地后的状态。
	*/
	async #startAttempt() {
		this.#teardown();
		const attempt = this.#attemptSeq += 1;
		const abort = new AbortController();
		this.#abort = abort;
		let vela;
		let resolveProblem;
		try {
			vela = await this.#resolveVela();
		} catch (error) {
			vela = void 0;
			resolveProblem = redactDiagnostic(error instanceof Error ? error.message : String(error));
		}
		if (abort.signal.aborted || this.#cancelPending) return this.#settleCancelled();
		if (vela === void 0) {
			const imported = await this.#importWithoutVela(attempt, abort.signal);
			return imported.reason === "vela-missing" && resolveProblem !== void 0 ? {
				...imported,
				detail: `查找 vela 时出错：${resolveProblem}`
			} : imported;
		}
		let child;
		try {
			child = this.#spawn(vela, ["login"]);
		} catch (error) {
			this.#statusValue = {
				state: "failed",
				reason: "unavailable",
				detail: `启动 vela 失败：${redactDiagnostic(error instanceof Error ? error.message : String(error))}`
			};
			return { ...this.#statusValue };
		}
		this.#child = child;
		if (abort.signal.aborted || this.#cancelPending) return this.#settleCancelled();
		const { prompt, output } = await this.#promptWithin(child, abort.signal, this.#parseTimeoutMs);
		if (abort.signal.aborted || this.#cancelPending) return this.#settleCancelled();
		if (prompt?.authUrl === void 0) {
			this.#teardown();
			this.#statusValue = {
				state: "failed",
				reason: "timeout",
				...describeVelaOutput(output) === void 0 ? {} : { detail: describeVelaOutput(output) }
			};
			return { ...this.#statusValue };
		}
		const expiresAt = this.#now() + this.#timeoutMs;
		this.#statusValue = {
			state: "waiting",
			authUrl: prompt.authUrl,
			...prompt.userCode === void 0 ? {} : { userCode: prompt.userCode },
			expiresAt
		};
		this.#awaitApproval(child, attempt, abort.signal, expiresAt);
		return { ...this.#statusValue };
	}
	/** 取消发生在启动半程时的统一退场：收掉一切，落在 `cancelled`。 */
	#settleCancelled() {
		this.#cancelPending = false;
		this.#teardown();
		this.#statusValue = {
			state: "failed",
			reason: "cancelled"
		};
		return { ...this.#statusValue };
	}
	/**
	* 有界解析授权提示：等 `authUrl` 出现，或等解析窗口用完。
	*
	* 两个输出流都收（有的构建把提示写 stderr），缓冲在同一个文本里按行解析。窗口用注入的
	* `sleep` 计时，因此取消/超时都能立刻退出；订阅关系随子进程一起被丢弃（假实现与真实
	* 子进程都不需要在被 kill 之后还被摘掉监听器）。
	* @param child - 本次尝试的 vela 子进程。
	* @param signal - 本次尝试的中止信号。
	* @param timeoutMs - 解析窗口。
	* @returns 解析到的提示（可能只有一半），或 `undefined`（窗口用完）。
	*/
	async #promptWithin(child, signal, timeoutMs) {
		let text = "";
		let failure = "";
		let resolveFound;
		const found = new Promise((resolve) => {
			resolveFound = resolve;
		});
		const onData = (chunk) => {
			text += textOfChunk(chunk);
			const prompt = parseVelaPrompt(text);
			if (prompt.authUrl !== void 0) resolveFound?.(prompt);
		};
		const onEnd = () => {
			resolveFound?.(parseVelaPrompt(text));
		};
		child.stdout?.on("data", onData);
		child.stderr?.on("data", onData);
		child.on("exit", onEnd);
		child.on("error", (...rest) => {
			const error = rest[0];
			failure = `vela 启动失败：${error instanceof Error ? error.message : String(error ?? "未知错误")}`;
			onEnd();
		});
		const timedOut = this.#sleep(timeoutMs, signal).then(() => void 0, () => void 0);
		const prompt = await Promise.race([found, timedOut]);
		const diagnostic = [failure, text].filter((part) => part !== "").join("\n");
		return prompt !== void 0 && prompt.authUrl !== void 0 ? {
			prompt,
			output: diagnostic
		} : { output: diagnostic };
	}
	/**
	* 找不到 vela 时的导入路径：本机登录产物已有可用 profile 就直接落库（成功），否则报
	* `vela-missing` —— 用户看到的是「装桌面端或 `npm i -g @powerformer/vela-cli`」的指引，
	* 而不是一个静默的失败。
	* @param attempt - 本次尝试的代际。
	* @param signal - 本次尝试的中止信号。
	* @returns 落地后的状态。
	*/
	async #importWithoutVela(attempt, signal) {
		const text = await this.#readProfileText();
		if (signal.aborted || this.#cancelPending) return this.#settleCancelled();
		const profile = text === void 0 ? void 0 : parseAmrProfile(text);
		if (profile === void 0) {
			this.#statusValue = {
				state: "failed",
				reason: "vela-missing"
			};
			return { ...this.#statusValue };
		}
		this.#statusValue = { state: "waiting" };
		await this.#complete(attempt, profile);
		return { ...this.#statusValue };
	}
	/**
	* 后台等授权完成：等「子进程退出」或「登录产物出现」两个条件中先到的那个。
	* @param child - 本次尝试的 vela 子进程。
	* @param attempt - 本次尝试的代际。
	* @param signal - 本次尝试的中止信号。
	* @param deadline - 等待授权的截止时刻（= `expiresAt`）。
	*/
	async #awaitApproval(child, attempt, signal, deadline) {
		/**
		* **登录开始前**产物的内容，用来判断「文件变了没有」。
		*
		* 为什么必须有它：
		* `~/.amr/config.json` 是 vela 的**固定槽位**文件（`profiles.prod`）—— 无论登录哪个
		* 账号都写同一处。所以登录第二个账号时，文件里**已经有第一个账号的内容**。
		*
		* 旧判据是「文件存在且能解析 → 登录成功」，于是第二轮登录会在第一轮轮询就读到
		* **旧内容**，立刻判定成功，把**第一个账号**的凭据又存一遍：界面显示「登录成功」，
		* 账号列表却毫无变化 —— 正是用户看到的现象。
		*
		* 判据改成「内容与基线不同」：那是 vela 真的写入了这次登录的唯一证据。
		*/
		/**
		* **先挂 exit 监听，再读基线**（2026-11-04 外部审查 U04）。
		*
		* 原来这两段的顺序是反的：先 `await this.#readProfileText()` 读基线，
		* 之后才挂 `child.on("exit", …)`。子进程如果在那次**异步读取期间**退出
		* （授权很快、或磁盘慢让读取变长），`exit` 事件已经过去了，
		* 监听器永远等不到 —— 只能一路等到 deadline，最后报「超时」且账号没导入。
		*
		* 挂监听是同步操作，提前到读基线之前即可让窗口消失：
		* 从这里往下，任何时刻的退出都会被捕获。
		*/
		let exited;
		const exit = new Promise((resolve) => {
			child.on("exit", (code) => {
				exited = { code };
				resolve();
			});
			child.on("error", () => {
				exited = { code: null };
				resolve();
			});
		});
		const baseline = await this.#readProfileText();
		for (;;) {
			if (signal.aborted) return;
			if (this.#now() >= deadline) {
				await this.#settle(attempt, {
					state: "failed",
					reason: "timeout"
				});
				return;
			}
			await Promise.race([exit, this.#sleep(this.#pollIntervalMs, signal).then(() => void 0, () => void 0)]);
			if (signal.aborted) return;
			const text = await this.#readProfileText();
			if (text !== void 0) {
				/**
				* 判断「这次登录到底发生了什么」。
				*
				* **基线不能否决已经发生的事实**（2026-10-22 自查发现）：
				*
				* - 内容与基线**不同** 且能解析 → 本次登录写入了新内容，成功；
				* - 内容与基线**相同**、但子进程**已正常退出** → 也要成功。这是
				*   **重复登录同一个账号**的情况：vela 写回的 profile 与登录前完全一致
				*   （密钥没刷新），旧逻辑会误报 `no-signin`，而用户在浏览器里明明批准了；
				* - 内容与基线相同、子进程**没退出** → 用户还没批准，继续等。
				*/
				const profile = parseAmrProfile(text);
				const changed = text !== baseline;
				if (profile !== void 0) {
					/**
					* 三种组合分别对应真实场景：
					*
					* 1. `changed` → 新账号（或换密钥）：通常这时子进程还没退出，不能等它；
					* 2. `!changed` 且已退出且 code=0 → 重复登录同一账号，批准了，成果就是这份；
					* 3. `!changed` 且未退出 → 还可能只是旧内容，继续等（不能提前采信）。
					*/
					if (changed || exited !== void 0) {
						/**
						* **第 2 种情况要额外确认 code === 0**。
						*
						* 异常退出（非 0）时文件里的是旧账号内容，采信它就把旧账号又存一遍。
						* 这一类错误在 v0.8.3 之前表现为「登录成功但没新账号」，不该重犯。
						*/
						if (changed || exited?.code === 0) {
							await this.#complete(attempt, profile);
							return;
						}
						await this.#settle(attempt, {
							state: "failed",
							reason: "unavailable"
						});
						return;
					}
					continue;
				}
				if (exited !== void 0) {
					await this.#settle(attempt, {
						state: "failed",
						reason: "config-invalid"
					});
					return;
				}
				continue;
			}
			if (exited !== void 0) {
				await this.#settle(attempt, {
					state: "failed",
					reason: exited.code === 0 ? "no-signin" : "unavailable"
				});
				return;
			}
		}
	}
	/**
	* 读本机登录产物；文件不存在或读不了都读作 `undefined`（那是常态，不是错误）。
	* @returns 文件原文，或 `undefined`。
	*/
	async #readProfileText() {
		try {
			const text = await this.#readFile(this.#profilePath);
			return normalizeKey(text) === void 0 ? void 0 : text;
		} catch {
			return;
		}
	}
	/**
	* 收下 profile 并把凭据交给装配层。每个 await 之后都复检所有权：取消之后绝不落库
	* （最后一次复检与 `storeKey` 调用之间没有 await，与另两家同一条纪律）。
	* @param attempt - 本次尝试的代际。
	* @param profile - 已解析的 profile。
	*/
	async #complete(attempt, profile) {
		if (!this.#ownsAttempt(attempt)) return;
		const label = profileLabel(profile);
		try {
			await this.#deps.storeKey({
				ref: accountRef(OPEN_DESIGN_LOGIN_VENDOR, label),
				key: profile.runtimeKey,
				...profile.controlKey === void 0 ? {} : { controlKey: profile.controlKey },
				...profile.workspaceId === void 0 ? {} : { workspaceId: profile.workspaceId },
				label
			});
		} catch {
			await this.#settle(attempt, {
				state: "failed",
				reason: "unavailable"
			});
			return;
		}
		await this.#settleCommitted(attempt, label);
	}
	/**
	* 凭据已经落库后的收尾：同一代里，落库事实优先于取消/超时写下的乐观终态；代际已变则
	* 完全不碰新尝试。正常 waiting 仍走原有成功结算。
	* @param attempt - 尝试代际。
	* @param account - 已写入的账号标签。
	*/
	async #settleCommitted(attempt, account) {
		if (this.#attemptSeq !== attempt) return;
		if (this.#statusValue.state === "waiting") {
			await this.#settle(attempt, { state: "success" });
			return;
		}
		if (this.#statusValue.state === "failed" && (this.#statusValue.reason === "cancelled" || this.#statusValue.reason === "timeout")) this.#statusValue = {
			state: "success",
			detail: `账号「${account}」在${this.#statusValue.reason === "cancelled" ? "取消" : "超时"}前已写入完成`
		};
	}
	/**
	* 终结一次尝试：**先同步改状态**，再收掉子进程与在途信号。所有权判据是「代际相等 +
	* 状态还是 `waiting`」，先改状态是同步的失效动作。
	* @param attempt - 尝试代际。
	* @param status - 终态状态面。
	* @returns 本次调用是否真的终结了这次尝试（不是所有者时什么都不做）。
	*/
	async #settle(attempt, status) {
		if (!this.#ownsAttempt(attempt)) return false;
		this.#cancelPending = false;
		this.#statusValue = status;
		this.#teardown();
		return true;
	}
	/**
	* 这次代际是否仍然拥有状态面：既没被取消/终结，也没被一次新的 `begin()` 顶掉。
	* @param attempt - 尝试代际。
	* @returns 是否仍拥有。
	*/
	#ownsAttempt(attempt) {
		return this.#attemptSeq === attempt && this.#statusValue.state === "waiting";
	}
	/** 收掉本次尝试的痕迹：中止在途信号、kill 子进程（kill 已退出的进程是无害无操作）。 */
	#teardown() {
		this.#abort?.abort();
		this.#abort = void 0;
		const child = this.#child;
		this.#child = void 0;
		try {
			child?.kill();
		} catch {}
	}
};
/**
* 造一个 Open Design 网页登录端口（设备授权，只读本机登录产物）。
* @param deps - 落库回调与各个 I/O 注入点。
* @returns 登录端口。
*/
function createOpenDesignLogin(deps) {
	return new OpenDesignLoginFlow(deps);
}
/**
* 从一段文本里取出 JSON 负载：整体可解析就用整体，否则从后往前找第一条能解析的行
* （CLI 常在自己的日志之后再打 JSON）。
* @param text - 子进程输出。
* @returns 解析出来的值，或 `undefined`。
*/
function parseVelaJson(text) {
	const trimmed = stripAnsi(text).trim();
	if (trimmed === "") return void 0;
	try {
		return JSON.parse(trimmed);
	} catch {}
	const lines = trimmed.split(/\r?\n/);
	for (let index = lines.length - 1; index >= 0; index -= 1) {
		const line = lines[index].trim();
		if (!line.startsWith("{")) continue;
		try {
			return JSON.parse(line);
		} catch {}
	}
}
/** 收完一个子进程的输出（或到点/取消就 kill 并立即收敛）。 */
function collectVelaRun(child, timeoutMs, signal) {
	return new Promise((resolve) => {
		let stdout = "";
		let stderr = "";
		let settled = false;
		let timer;
		const onStdout = (chunk) => {
			stdout += textOfChunk(chunk);
		};
		const onStderr = (chunk) => {
			stderr += textOfChunk(chunk);
		};
		const onClose = (code) => finish(code, false);
		const onError = () => finish(null, false);
		const cleanup = () => {
			if (timer !== void 0) clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			child.stdout?.removeListener?.("data", onStdout);
			child.stderr?.removeListener?.("data", onStderr);
			child.removeListener?.("close", onClose);
			child.removeListener?.("error", onError);
			try {
				child.stdout?.destroy?.();
			} catch {}
			try {
				child.stderr?.destroy?.();
			} catch {}
		};
		const finish = (code, aborted) => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve({
				code,
				stdout,
				stderr,
				aborted
			});
		};
		const kill = () => {
			try {
				child.kill();
			} catch {}
		};
		const onAbort = () => {
			kill();
			finish(null, true);
		};
		if (signal?.aborted === true) {
			kill();
			finish(null, true);
			return;
		}
		timer = setTimeout(() => {
			kill();
			finish(null, true);
		}, timeoutMs);
		timer.unref?.();
		signal?.addEventListener("abort", onAbort, { once: true });
		child.stdout?.on("data", onStdout);
		child.stderr?.on("data", onStderr);
		child.on("close", onClose);
		child.on("error", onError);
	});
}
/**
* 问本机 vela 要「当前工作区 id」。
*
* 为什么要问：`~/.amr/config.json` 的 profile **不一定**带 `workspaceId`（本机实测：只有两把
* 密钥与 user，没有工作区）。而周期额度（`billing preflight --workspace-id …`）必须有它 ——
* 没有工作区就是一条额度窗口都读不到，用户还得自己去找 id。`vela team-projects list` 会回
* `{ workspaceId, projects }`，那是 CLI 自己认的当前工作区，正好是这个值。
*
* 任何失败（找不到 vela、命令非零、输出不是 JSON）都读作「没发现」：这条路径是**锦上添花**，
* 不能因为它把登录判成失败。
* @param deps - 注入点（spawn / resolveVela / 预算）。
* @returns 工作区 id，或 `undefined`。
*/
async function discoverWorkspaceId(deps = {}) {
	const vela = await (deps.resolveVela ?? defaultResolveVela)();
	if (vela === void 0) return void 0;
	const spawn = deps.spawn ?? defaultSpawn;
	let child;
	try {
		child = spawn(vela, ["team-projects", "list"]);
	} catch {
		return;
	}
	const run = await collectVelaRun(child, deps.timeoutMs ?? 5e3, deps.signal);
	if (run.code !== 0) return void 0;
	const payload = parseVelaJson(run.stdout);
	if (!isRecord(payload)) return void 0;
	const workspaceId = normalizeKey(payload.workspaceId);
	return workspaceId === void 0 ? void 0 : workspaceId;
}
//#endregion
//#region src/vendors/opendesign/index.ts
/**
* Open Design 入口：一行装配（施工单 §2.8，逐句对照 `opencode/index.ts` 的顺序）。
*
* 厂商事实与命名见 `docs/vendors.md`：推理走
* `amr-link.open-design.ai`（OpenAI Chat Completions，runtime key），额度/账单走
* `amr-api.open-design.ai`（control key），周期额度（Coding Plan）走本机 `vela`。
*
* 与另两行的同构差异（都来自厂商事实，不是偏好）：
* - **两把密钥**：账号条目有 `apiKeyEnv`（推理）与可选的 `controlKeyEnv`（额度面）；
*   控制面槽缺省时派生为 `<ref>_CONTROL`（默认账号是 `OPENDESIGN_CONTROL_KEY`）。
*   `quota` 的密钥解析因此多走一层 {@link opendesignControlRef}。
* - **工作区**：账号条目的 `workspaceId` 是 vela 周期额度的查询参数；只有旧单账号文档
*   才兼容顶层回退。没配就不查，也不记失败（`./quota` 的约定）。
* - **网页登录 = 设备授权**：由官方 `vela login` 完成（`./login`），成功产物
*   `~/.amr/config.json` 只读导入；找不到 vela 时给 `vela-missing` 的人话原因。
*
* `enabled` 门与 `loader/volatile-update` 重判、`session/event` 的回合结束门控、
* `credentials/reference-updated` 的拒绝记忆清除、`applyUsageRemote` 的远程面发布与
* `disableSettingsAutoForm` 都与另两行同一套（装配顺序逐句对照 opencode）。
* @module dsh-llm-account/src/vendors/opendesign/index
*/
/** 插件名（fiber 名与日志前缀；profile 行 id 由 patch 层给定，是 `opendesign`）。 */
const name = "llm-opendesign";
/** 本行需要的宿主服务：只声明 `llm`（设置与凭据按需现取，缺席时各自报错/降级）。 */
const inject = ["llm"];
/** provider 路由 id（施工单 §1，全局约束，不得更改）。 */
const PROVIDER_ID = "opendesign";
/** 意图日志在设置文档里的隐藏字段（与另两行同一个字段名）。 */
const INTENTS_FIELD = "accountIntents";
/**
* 设置行候选名（按优先级）：现代宿主按 profile 行 id 建索引，旧宿主用插件自报的命名空间。
* 行 id 必须排在前面（命中它就说明用户 patch 的那一行正在给本插件供配置）。
*/
const SETTINGS_ROWS = ["opendesign", OPENDESIGN_SETTINGS_NS];
/**
* 这一行的 Config：全部字段 volatile（改完立即生效、可经设置表单逐路径写入）。
*
* 账号条目比另两家多两个可选字段（`controlKeyEnv` 控制面密钥槽、`workspaceId` vela
* 工作区）；顶层 `walletBase` 与 `workspaceId` 是本行新增的可配置项（客户端
* 「高级设置」里暴露，`shell.ts` 的卡片声明与这里的字段一一对应）。
*
* 类型上显式标成「宿主要求的最小 Config 面」（{@link PluginConfigSchema}）：schemastery
* 的推断类型会展开出 cosmokit 的 `Dict`，dts 生成器无法为它写出可移植的引用（TS2883）。
*/
const Config = z.object(markVolatileFields({
	/** `false` 撤下本行的 provider 路由（行仍然挂载、其余产物照旧构造）。 */
	enabled: z.boolean().default(true),
	modelVisibility: z.dict(z.boolean().required()).default({}),
	visibleModels: z.array(z.string()),
	removedModels: z.array(z.string()),
	modelAccountRules: z.array(z.object({
		models: z.array(z.string()),
		account: z.string()
	})),
	/** 顶层**推理**密钥引用（当前账号）。 */
	apiKeyEnv: z.string().role("credential-ref").default(OPENDESIGN_DEFAULT_REF),
	accounts: z.union([z.const(null), z.array(z.object({
		id: z.string(),
		name: z.string(),
		apiKeyEnv: z.string().role("credential-ref"),
		controlKeyEnv: z.string().role("credential-ref"),
		workspaceId: z.string()
	}))]).default(null),
	/** 手动排序覆盖；缺省时沿用派生顺序（顶层 `apiKeyEnv` + `accounts[]`）。 */
	accountOrder: z.array(z.string()),
	/**
	* 自动切换开关：关闭后轮换只试当前账号（固定账号；未固定时是顶层默认账号）。
	*
	* **默认 `false`**，与 Command Code 的 `true` 不同 —— Command Code 那边是为了让
	* 旧插件的既有用户零迁移（它一直允许额度耗尽时回落）。本网关没有那个历史包袱，
	* 按「危险能力默认关」的原则留给用户显式打开（与 `autoSwitchModelOnQuota`、
	* 两个自动继续开关同一条纪律）。
	*/
	autoSwitch: z.boolean().default(false),
	/** 切换策略：手动顺序（只在耗尽时切）或额度优先。 */
	switchStrategy: z.union([
		"order",
		"best-quota",
		"scheduled"
	]).default("best-quota"),
	/** 额度优先模式的评估间隔（分钟）；`0` 表示只在当前耗尽时评估。 */
	switchIntervalMinutes: z.number().default(60),
	/** 是否等回合结束再切（默认 `true`，任务进行中不换号）。 */
	switchAtTurnEnd: z.boolean().default(true),
	/**
	* 侧边栏额度卡片开关（规格 §8.1：**默认关闭，关闭时不后台刷新**）。
	* 与另两行同一个字段名、同一个默认值（页面按厂商声明渲染同一个开关）。
	*/
	showSidebarQuota: z.boolean().default(false),
	/** 侧边栏额度卡片的刷新间隔（分钟）；缺省 1、下限 1、上限 120（与另两行同一档）。 */
	quotaRefreshMinutes: z.number().step(1).min(1).max(120).default(1),
	/**
	* **额度用尽后是否自动切换模型**。
	*
	* 关着时：账号全被限额拒绝就直接报错，不替用户换模型。
	* 打开后按四级优先（同网关同名 → 跨网关同名 → 同网关异名 → 跨网关异名）随机挑一个，
	* 且**只在该账号已勾选的模型里**。
	*/
	autoSwitchModelOnQuota: z.boolean().default(false),
	autoContinue: z.boolean().default(false),
	/**
	* **旧字段**（v1.4.0 之前拆成两个开关），只为升级兼容保留。
	*
	* zod 的 `z.object` 默认**剥掉未知字段** —— 不在 schema 里声明，`document()`
	* 就读不到它们，兼容代码等于没写。所以这里必须显式声明。
	*
	* 这些字段**不给 default** —— 未提供时就是 `undefined`，与「用户关着」区分得开。
	*
	* 不显示在界面上（`settings-cards.ts` 的 `shared` 列表里没有它们），
	* 只在 `autoContinue` 缺失时作为回退依据：任一为 true 就当作开启。
	* 读侧见 `applyAutoContinue` 调用点的注释。
	*/
	autoContinueOnError: z.boolean(),
	autoContinueOnTruncate: z.boolean(),
	autoContinueMaxAttempts: z.number().step(1).min(1).max(20).default(3),
	autoContinueIntervalMs: z.number().step(100).min(500).max(6e4).default(2e3),
	/** 旧单账号文档的工作区回退（多账号只读各自条目；vela 周期额度用）。 */
	workspaceId: z.string().default(""),
	/** 推理网关基地址（Chat Completions）。 */
	baseURL: z.string().default(DEFAULT_BASE_URL),
	/** 额度/账单基地址（控制面）。 */
	walletBase: z.string().default(DEFAULT_WALLET_BASE_URL),
	requestTimeoutMs: z.number(),
	streamIdleTimeoutMs: z.number(),
	/**
	* 出站 `messages[]` 的条数上限；非正数一律回落到默认值（2026-11-06 修）。
	*
	* 网关对条数有硬上限，**且每个模型不一样**、厂商还会调（2026-11-07 复测：
	* `glm-5.3-flash` 是 1000 条，其余大多数模型 ≥200000；一年前的记录里
	* `deepseek-v4.1-flash` 也是 1000，现在已放宽）。实际生效值是
	* `min(这里的配置, 该模型实测上限)`，所以调大它不会让某个模型被放过。
	* `tools[]` 不额外计数。
	*
	* 而宿主只有 token 概念、没有条数概念 —— 条数不会被提前纳入压缩判定。
	*
	* **为什么写了 `.default()`**：`z.number()` 不写默认值时，设置文档很容易把它落成
	* `0`，而旧语义里 `0` 等于「关闭裁剪」—— 于是这一层静默失效，1001 条时收到
	* `context_length_exceeded`，连压缩请求自己都发不出去。默认值写死在这里，
	* 文档里就不会再出现那个要命的 `0`。
	*/
	maxRequestItems: z.number().default(DEFAULT_MAX_REQUEST_ITEMS),
	/**
	* 覆盖宿主计量的**上下文窗口**（全局）；`0`/负数/非整数一律视为未设置。
	*
	* 宿主的自动压缩阈值是 `floor(min(W×0.8, W−O−B))`，`W` 就是这里上报的值。
	* 网关 `metadata` 里 `context_limit`（≈104.8 万，二分实测的真实天花板）与
	* `context_budget`（23~40 万，预算不是能力）语义不同；目录取前者，取错会让阈值
	* 掉一个数量级、会话刚开始就压缩（2026-11-06 事故）。这个字段是**不改代码就能
	* 纠正**的逃生阀。
	*/
	contextWindow: z.number(),
	/** 按模型覆盖上下文窗口（键为模型 id）；优先级高于上面的全局值。 */
	contextWindowOverrides: z.dict(z.number()).default({}),
	/**
	* 待清理凭据引用数组。删除账号只**记录**待清理的 ref（推理槽 + 控制面槽），
	* 真正 `credentials.unset` 留给确认该 ref 不再被引用的清理动作。
	*/
	credentialCleanupRefs: z.array(z.string().role("credential-ref")),
	accountIntents: z.array(z.any()).hidden()
}));
/**
* 装一行 Open Design。
*
* 只做装配与注册，不做 I/O：请求路径上的读取（配置、凭据、环境）都是按需现取的函数。
* @param ctx - 宿主插件上下文。
* @param config - 宿主解析过的 Config，或程序化构造的原始配置（本函数自己过一遍 `Config`）。
* @returns 装配产物（宿主忽略；装配测试使用）。
*/
function apply(ctx, config) {
	const parsed = parseConfig(config);
	const document = () => unwrapVolatileConfig(parsed);
	const warn = (message) => {
		ctx.logger.warn(message);
	};
	const settings = createSettingsPort(ctx, OPENDESIGN_SETTINGS_NS, SETTINGS_ROWS);
	const autoContinueSwitch = createAutoContinueSwitch(settings, OPENDESIGN_SETTINGS_NS, document);
	const credentials = createCredentialsPort(ctx);
	const intents = intentLogFor(OPENDESIGN_SETTINGS_NS, createSettingsIntentStore(settings, OPENDESIGN_SETTINGS_NS, INTENTS_FIELD, warn));
	/**
	* 账号端口外面包一层：**新增账号时自动补上 workspaceId**（需求
	* 「新增账户的时候要自动配置，不能通过你每次修改来配置才可以」）。
	*
	* 为什么必须自动：周期额度（5 小时 / 每周）只来自 `vela billing preflight`，而它需要
	* `workspaceId`。以前只有**网页登录**那条路会探一次工作区；手动填 API Key 添加的账号
	* 永远没有它 → 那部分额度永远不显示，只能靠手改配置。
	*
	* 两条纪律：
	* 1. **已经给了就不动**（`input.workspaceId` 显式优先）；
	* 2. **身份不一致就不写**：`vela team-projects list` 报的是**本机 vela 登录态**的工作区，
	*    把它写给另一个人的账号，后续 preflight 会拿那个工作区查 —— 虽然额度端口还有一道
	*    身份闸门兜着，但**在数据里写错的值本身就是错的**。所以先核对再写。
	*
	* 实现用**原型委托**而不是对象展开：`createOpenDesignAccounts` 返回的是类实例，
	* 方法在原型上，`{ ...base }` 只会拷到自有属性 —— 展开后 `list()` / `remove()` 全没了。
	*/
	const accountsBase = createOpenDesignAccounts({
		settings,
		credentials,
		intents
	});
	/**
	* 包一层只改写 `add`。
	*
	* 为什么用**实例自有的方法**覆盖，而不是 `{ ...base }` 或 `Object.create`：
	* - `{ ...base }` 只拷自有属性，原型上的方法全部丢失（`list()` / `remove()` 变成 undefined）；
	* - `Object.create(proto, desc)` 造出来的对象**不是这个类的实例**，类里用 `#deps` 私有字段的
	*   方法会抛 `Cannot read private member #deps from an object whose class did not declare it`。
	*
	* 实例自有属性优先于原型方法，且对象身份不变 —— 私有字段照常可用。
	*/
	const accounts = accountsBase;
	const baseAdd = accountsBase.add.bind(accountsBase);
	accounts.add = async (input) => {
		if (normalizeKey(input.workspaceId) !== void 0) return await baseAdd(input);
		const discovered = await discoverAccountWorkspace(input);
		return await baseAdd(discovered === void 0 ? input : {
			...input,
			workspaceId: discovered
		});
	};
	/**
	* 给**即将添加的账号**探一次工作区；只有确认是本机 vela 登录态那个人时才返回。
	* @param input - 待添加账号的输入（用它的密钥核对身份）。
	* @returns 工作区 id，或 `undefined`（不写）。
	*/
	async function discoverAccountWorkspace(input) {
		const workspaceId = await discoverWorkspaceId();
		if (workspaceId === void 0) return void 0;
		const accountId = await accountIdentityViaApi(normalizeKey(input.controlKey) ?? normalizeKey(input.key), normalizeKey(document().walletBase) ?? "https://amr-api.open-design.ai/api/v1");
		const velaId = await velaIdentityViaCli();
		if (accountId === void 0 || velaId === void 0 || accountId !== velaId) return void 0;
		return workspaceId;
	}
	const rotation = createRotationAccess(() => accountStateOf(document()));
	/**
	* 能力声明（规格 §7.3 的矩阵）：UI 据此隐藏或置灰控件。**唯一来源在宿主侧**，
	* 经远程 `status()` 发布给页面（客户端不各写一份，否则两边迟早不一致）。
	*
	* `quotaShape: "windows"`：本行的窗口带 `used`/`cap`（美元或百分比口径，`./quota`）；
	* `modelVisibilityWrite: "onSave"`：模型勾选经设置保存落库（与 commandcode 同一档）。
	*/
	const capabilities = {
		reorder: true,
		pin: true,
		browserLogin: true,
		modelAccountRules: true,
		quotaShape: "windows",
		modelVisibilityWrite: "onSave",
		automaticSwitch: true
	};
	/**
	* 取某账号的工作区：只读账号条目；旧单账号文档的顶层回退由
	* {@link opendesignWorkspaceId} 单独收口。
	*
	* 额度读取**不发现、不写设置**：`vela team-projects list` 反映的是本机单例登录态，
	* 不能证明属于当前账号。新增与网页登录仍会在写入账号条目前逐账号核对身份。
	* @param candidate - 账号 ref。
	* @returns 工作区 id，或 `undefined`（该账号没有可信的工作区）。
	*/
	const workspaceFor = async (candidate, signal) => {
		signal?.throwIfAborted();
		return opendesignWorkspaceId(document(), candidate);
	};
	/** 额度端口：每次读数都用当时的配置；`snapshot(ref)` 可读指定账号（切换策略用）。 */
	const quota = { async snapshot(accountRef, signal) {
		const walletBase = normalizeKey(document().walletBase) ?? "https://amr-api.open-design.ai/api/v1";
		const ref = accountRef ?? selectedRefOf(document());
		/** 同一次 snapshot 内共享“密钥 + 类型”，失败诊断不能再次查凭据。 */
		let keyResolution;
		const resolveKey = async (candidate, signal) => {
			signal?.throwIfAborted();
			keyResolution ??= (async () => {
				const control = await resolveAccountKey(ctx, credentials, opendesignControlRef(document(), candidate));
				if (control !== void 0) return {
					key: control,
					kind: "control"
				};
				const inference = await resolveAccountKey(ctx, credentials, candidate);
				return inference === void 0 ? { kind: "none" } : {
					key: inference,
					kind: "inference-only"
				};
			})();
			return keyResolution;
		};
		return createOpenDesignQuota({
			ref: () => ref,
			resolveControlKey: async (candidate, signal) => (await resolveKey(candidate, signal)).key,
			/**
			* 告诉额度端口「这次拿到的是不是真正的控制面密钥」。
			*
			* 两种失败对用户的意义完全不同：
			* - 有 `vela_ctrl_…` 但被拒 = 密钥过期/无权限，**重登一次**应该能好；
			* - 只有 `sk-amr_…`（推理密钥回退）= 这个账号**从来没配过控制面密钥**，
			*   重试一百次也没用，必须走一次**网页登录**把这个账号的 `vela_ctrl_…` 导进来。
			*
			* 早先两种都只报「账单接口返回 HTTP 401」，用户看不出该做什么 —— 这正是
			* 「切到某个账号就看不到额度」最难自查的地方。
			*/
			controlKeyKind: async (candidate, signal) => (await resolveKey(candidate, signal)).kind,
			workspaceIdOf: (candidate, signal) => workspaceFor(candidate, signal),
			reportLiveness: (candidate, verdict) => {
				if (!verdict.decided) return;
				if (verdict.dead === true) {
					rotation.current().markDead(candidate);
					return;
				}
				rotation.current().clearDead(candidate);
			},
			fetchImpl: fetch,
			summaryFallback: (signal) => velaSummary(signal),
			walletBase,
			preflight: (workspaceId, signal) => velaPreflight(workspaceId, signal),
			preflightHttp: async (workspaceId, controlKey, signal) => {
				const base = normalizeKey(document().walletBase) ?? "https://amr-api.open-design.ai/api/v1";
				const requestSignal = signal === void 0 ? AbortSignal.timeout(VELA_PREFLIGHT_TIMEOUT_MS) : AbortSignal.any([signal, AbortSignal.timeout(VELA_PREFLIGHT_TIMEOUT_MS)]);
				const response = await fetch(`${base.replace(/\/+$/, "")}/workspaces/${encodeURIComponent(workspaceId)}/billing/preflight`, {
					headers: {
						Authorization: `Bearer ${controlKey}`,
						...IDENTITY_ENCODING_HEADER
					},
					signal: requestSignal
				});
				if (!response.ok) throw new Error(`HTTP 周期额度接口返回 ${response.status}`);
				return await readBoundedJson(response, 1048576);
			},
			identitiesOf: async (_ref, controlKey, signal) => {
				return identitiesFor(controlKey, normalizeKey(document().walletBase) ?? "https://amr-api.open-design.ai/api/v1", signal);
			}
		}).snapshot(ref, signal);
	} };
	const switching = new SwitchingController({
		accounts,
		quota,
		rotation,
		document,
		pinnedRef: () => pinnedRefOf(document()),
		warn
	});
	const login = createOpenDesignLogin({ storeKey: async (input) => {
		const workspaceId = input.workspaceId ?? await discoverWorkspaceId();
		const views = await accounts.list();
		const existing = views.find((view) => view.ref === input.ref) ?? views.find((view) => view.label === input.label);
		if (existing !== void 0) {
			await credentials.set(existing.ref, input.key);
			if (input.controlKey !== void 0) await credentials.set(opendesignControlRef(document(), existing.ref), input.controlKey);
			if (workspaceId !== void 0) await accounts.setWorkspace(existing.ref, workspaceId);
			return;
		}
		await accounts.add({
			label: input.label,
			key: input.key,
			...input.controlKey === void 0 ? {} : { controlKey: input.controlKey },
			...workspaceId === void 0 ? {} : { workspaceId }
		});
	} });
	ctx.effect(() => () => {
		login.cancel();
	}, "dsh-llm-account: opendesign login port");
	const adapter = createOpenDesignAdapter({
		config: () => adapterConfigOf(document()),
		get rotation() {
			return rotation.current();
		},
		quota,
		accounts,
		fetchImpl: fetch,
		resolveStored: (ref) => credentials.resolve(ref),
		resolveEnvironment: (ref) => environmentValue(ctx, ref),
		beforeRequest: (input) => switching.beforeRequest(input),
		usage: createUsagePort(),
		fallbackCandidates: () => modelCandidates(),
		autoSwitchModel: () => document()["autoSwitchModelOnQuota"] === true,
		resolveImage: (ref, signal) => readImageBytes(ctx, ref, signal),
		/**
		* 一次请求内最多试几个账号 —— 与 `autoContinueMaxAttempts` 共用同一个上限
		* （2026-10-30 统一）。原来适配器内是硬编码 16，与用户设的次数无关。
		*/
		maxTried: () => typeof document()["autoContinueMaxAttempts"] === "number" ? document()["autoContinueMaxAttempts"] : void 0
	});
	registerCatalogSource({
		provider: "opendesign",
		models: () => adapter.listModels(PROVIDER_ID).then(async (rows) => Promise.all(rows.map(async (row) => {
			const meta = await adapter.resolveModel(PROVIDER_ID, row.id).then((info) => ({
				...info.context?.contextWindow === void 0 ? {} : { contextWindow: info.context.contextWindow },
				...info.reasoning?.efforts === void 0 ? {} : { effortCount: info.reasoning.efforts.length }
			})).catch(() => ({}));
			return {
				id: row.id,
				...meta
			};
		}))),
		stream: (options) => adapter.stream(options),
		/**
		* **现读**这个厂商是否启用（2026-11-04 外部审查 U08）。
		*
		* 必须每次现读，不能写成创建时的布尔快照 —— 否则用户后来禁用也拦不住。
		* 缺省（含非布尔值）读作启用，与 `enabled` 字段的既有语义一致。
		*/
		available: () => document().enabled !== false,
		allowsModel: (model) => isModelIdVisible(model, normalizeVisibility(document()))
	});
	/**
	* 当前这次路由注册的句柄；`enabled: false` 时是 `undefined`（行仍然挂载）。
	*
	* 用「释放 + 重新注册」而不是 `handle.replace([])`：与另两行同一形状，也让
	* 撤下与 `ctx.effect` 的释放路径共用同一个句柄。
	*/
	let registration;
	/** 按**现读**的 `enabled` 校准路由：缺省（含非布尔值）读作启用，只有显式的 `false` 撤下。 */
	const applyRoute = () => {
		const enabled = document().enabled !== false;
		if (enabled && registration === void 0) registration = registerRouteOrExplain(ctx, PROVIDER_ID, adapter);
		else if (!enabled && registration !== void 0) {
			registration();
			registration = void 0;
			ctx.logger.info("llm-opendesign: disabled by configuration; the route and its models are withdrawn");
		}
	};
	applyRoute();
	optionalStep("opendesign", "volatile-update 订阅", () => ctx.on("loader/volatile-update", () => {
		invalidateCatalogCandidates();
		autoContinueSwitch.refresh();
		applyRoute();
	}));
	optionalStep("opendesign", "session/event 订阅", () => ctx.on("session/event", (...args) => switching.noteHostEvent(...args)));
	ctx.effect(() => () => {
		registration?.();
		registration = void 0;
	}, "dsh-llm-account: opendesign provider route");
	optionalStep("opendesign", "凭据变更订阅", () => ctx.on("credentials/reference-updated", (ref) => {
		rotation.clearCredentialRejection(ref);
	}));
	optionalStep("opendesign", "用量远程面", () => applyUsageRemote(ctx, {
		vendor: PROVIDER_ID,
		rotation,
		accounts,
		quota,
		pinnedRef: () => pinnedRefOf(document()),
		quotaRef: () => selectedRefOf(document()),
		capabilities,
		login,
		models: () => adapter.catalogModels(true),
		switchState: () => switching.snapshot(),
		switchNow: () => switching.switchNow(),
		accountOrder: () => {
			const order = document().accountOrder;
			return Array.isArray(order) ? order.filter((key) => typeof key === "string") : [];
		},
		setAccountOrder: async (order) => {
			await accounts.setOrder?.(order);
		},
		setSwitchSettings: (input) => writeSwitchSettings(settings, OPENDESIGN_SETTINGS_NS, input),
		modelRules: () => modelRulesOf(document()),
		setAccountModels: (ref, models) => writeModelRules(settings, OPENDESIGN_SETTINGS_NS, (current) => assignModelsToAccount(modelRulesOf(current), ref, models))
	}));
	optionalStep("opendesign", "关闭自动生成设置表单", () => disableSettingsAutoForm(ctx, OPENDESIGN_SETTINGS_NS));
	wireAutoContinue(ctx, () => ({
		enabled: autoContinueSwitch.enabled(),
		maxAttempts: typeof document()["autoContinueMaxAttempts"] === "number" ? document()["autoContinueMaxAttempts"] : 3,
		intervalMs: typeof document()["autoContinueIntervalMs"] === "number" ? document()["autoContinueIntervalMs"] : 2e3
	}), "opendesign");
	return {
		providerId: PROVIDER_ID,
		settingsNs: OPENDESIGN_SETTINGS_NS,
		capabilities,
		adapter,
		rotation,
		intents,
		accounts,
		credentials,
		quota
	};
}
/**
* 解析入口收到的配置。
*
* 宿主交给 `apply` 的是**已解析**的 Config（volatile 引用就是解析产物），重复解析会把活引用
* 当成普通值；程序化构造（装配测试）是普通值，必须自己过一遍 `Config`。
* @param config - `apply` 收到的原始配置。
* @returns 字段表（可能是 volatile 引用，也可能是普通值）。
*/
function parseConfig(config) {
	if (isParsedConfig(config)) return config;
	const parsed = Config(config);
	return isRecord$7(parsed) ? parsed : {};
}
/**
* 入口配置 → 适配器配置。
*
* 只有一处改名：文档字段是 `baseURL`（用户文档里就是它），适配器接口叫 `apiBase`。
* 模型可见性原样交给适配器（形状不可信，适配器自己收窄）。
*/
function adapterConfigOf(document) {
	const baseURL = normalizeKey(document.baseURL);
	const apiBase = normalizeKey(document.apiBase);
	const requestTimeoutMs = positiveNumber(document.requestTimeoutMs);
	const streamIdleTimeoutMs = positiveNumber(document.streamIdleTimeoutMs);
	const defaultMaxTokens = positiveNumber(document.defaultMaxTokens);
	/**
	* 条数上限**只接受正数**（2026-11-06 修：`0` 不再等于「关闭裁剪」）。
	*
	* 旧实现用 `nonNegativeNumber`，把设置文档里的 `0` 原样传下去；适配器那边再把 `0`
	* 解释成「不裁剪」。两层都默认「用户是故意的」，结果为一次真实的整轮失败买了单
	* （1002 > 1000，连压缩请求自己都发不出去）。
	*
	* 现在非正数一律当作**没设**，由适配器回落到 `DEFAULT_MAX_REQUEST_ITEMS`。
	* 想要更宽的上限（别家网关实测 3000）就写一个正数。
	*/
	const maxRequestItems = positiveNumber(document.maxRequestItems);
	/**
	* 上下文窗口覆盖：全局值必须是**正整数秒**……不，是合法窗口（1 ~ 1000 万的安全整数）；
	* 按模型那张表由适配器再清洗一遍（`readContextWindowOverrides`），这里只做形状传递 ——
	* 两层校验是故意的：设置文档可能被手改，程序化装配也可能绕过 schema。
	*/
	const contextWindow = isValidContextWindow(document.contextWindow) ? document.contextWindow : void 0;
	const contextWindowOverrides = readContextWindowOverrides(document.contextWindowOverrides);
	const modelVisibility = booleanMap(document.modelVisibility);
	const visibleModels = stringList(document.visibleModels);
	return {
		...apiBase === void 0 ? {} : { apiBase },
		...baseURL === void 0 ? {} : { apiBase: baseURL },
		...requestTimeoutMs === void 0 ? {} : { requestTimeoutMs },
		...streamIdleTimeoutMs === void 0 ? {} : { streamIdleTimeoutMs },
		...defaultMaxTokens === void 0 ? {} : { defaultMaxTokens },
		...maxRequestItems === void 0 ? {} : { maxRequestItems },
		...contextWindow === void 0 ? {} : { contextWindow },
		...contextWindowOverrides === void 0 ? {} : { contextWindowOverrides },
		...modelVisibility === void 0 ? {} : { modelVisibility },
		...visibleModels === void 0 ? {} : { visibleModels }
	};
}
/** 读一个正有限数（缺省/0/负数/NaN 读作缺省，避免把坏配置变成「立即超时」）。 */
/** 读一个正有限数（缺省/0/负数/NaN 读作缺省，避免把坏配置变成「立即超时」）。 */
function positiveNumber(value) {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : void 0;
}
/** 读一个字符串数组；非数组读作缺省，空数组保留（表示显式清空）。 */
function stringList(value) {
	if (!Array.isArray(value)) return void 0;
	return value.filter((item) => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
}
/** 读一个 id → 布尔 的映射；非对象读作缺省，一个合法项都没有时也读作缺省。 */
function booleanMap(value) {
	if (!isRecord$7(value)) return void 0;
	const map = {};
	for (const [key, flag] of Object.entries(value)) if (typeof flag === "boolean") map[key] = flag;
	return Object.keys(map).length === 0 ? void 0 : map;
}
/** 按模型分配规则；形状不可信时逐条收窄。 */
function modelRulesOf(document) {
	const raw = document.modelAccountRules;
	if (!Array.isArray(raw)) return [];
	const rules = [];
	for (const item of raw) {
		if (!isRecord$7(item)) continue;
		const models = Array.isArray(item.models) ? item.models.filter((model) => typeof model === "string" && model.trim() !== "") : void 0;
		const account = normalizeKey(item.account);
		if (models === void 0 || models.length === 0 || account === void 0) continue;
		rules.push({
			models,
			account
		});
	}
	return rules;
}
/** 账号库状态：顺序、按模型规则与固定账号（`autoSwitch: false` 时候选集只剩当前账号）。 */
function accountStateOf(document) {
	const slot = opendesignAccountSlot(document);
	return {
		order: document.autoSwitch === false ? [slot.ref] : orderOf(document),
		rules: modelRulesOf(document),
		pinned: slot.pinned
	};
}
/** 顶层当前账号的 ref：`apiKeyEnv` 是合法引用名时就是它，否则是内置默认名。 */
function defaultRefOf(document) {
	return opendesignAccountSlot(document).ref;
}
/** `accounts[].apiKeyEnv` 里合法的凭据引用名（合法名才可能是凭据槽；其余条目本期不支持）。 */
function accountRefsOf(document) {
	const accounts = document.accounts;
	if (!Array.isArray(accounts)) return [];
	const refs = [];
	for (const item of accounts) {
		if (!isRecord$7(item)) continue;
		const ref = normalizeKey(item.apiKeyEnv);
		if (ref !== void 0 && CREDENTIAL_REF_PATTERN.test(ref)) refs.push(ref);
	}
	return refs;
}
/**
* 轮换顺序 = 顶层当前账号 + `accounts` 条目（按文档顺序，去重保留第一次出现）。
*
* 顶层 `apiKeyEnv` **必须**进顺序：少了它，只配了顶层密钥的存量用户会让
* `RotationEngine.pick` 返回 `undefined`，适配器直接报 MISSING_CREDENTIAL。
*/
function orderOf(document) {
	const derived = [];
	const seen = /* @__PURE__ */ new Set();
	for (const ref of [defaultRefOf(document), ...accountRefsOf(document)]) {
		if (seen.has(ref)) continue;
		seen.add(ref);
		derived.push(ref);
	}
	return globalOrderOfVendor(derived, document.accountOrder, PROVIDER_ID);
}
/**
* 固定账号：顶层 `apiKeyEnv` 是合法引用名时就是它（`select` 写它，`move` 也把新队首写进去）；
* 字段缺失/空串/非法引用名一律读作自动轮换（判定在账号端口里，两边同一份答案）。
* @param document - 现读的设置文档。
* @returns 固定账号的 ref，或 `null`（自动轮换）。
*/
function pinnedRefOf(document) {
	return opendesignAccountSlot(document).pinned;
}
/** 额度读数报告的账号：固定账号优先，否则顺序里的第一个（下一个请求会用的那个）。 */
function selectedRefOf(document) {
	return pinnedRefOf(document) ?? orderOf(document)[0];
}
/**
* 解析某个账号这一读要用的密钥：按 `stored → environment` 挑第一把。
*
* Open Design 没有 auth.json 兜底（设计 §4.2 的差异表）：密钥只来自凭据库或启动环境。
* @param ctx - 插件上下文（读启动环境）。
* @param credentials - 凭据端口。
* @param ref - 目标账号的凭据引用名（调用方已把控制面槽解析好）。
* @returns 可用的密钥，或 `undefined`。
*/
async function resolveAccountKey(ctx, credentials, ref) {
	const stored = await credentials.resolve(ref);
	if (stored !== void 0) return stored;
	return environmentValue(ctx, ref);
}
/** 启动 vela：三条读取路径共用 login.ts 的 Windows npm shim 兼容规则。 */
function spawnVela(command, args) {
	const { command: executable, options } = spawnOptionsFor(command);
	return spawn(executable, [...args], options);
}
/**
* vela 周期额度查询（Coding Plan）：`vela billing preflight --workspace-id <id> --format json`。
*
* 只在这个账号配了 `workspaceId` 时被调用（`./quota` 的门）；本机找不到 vela 时抛错，
* 由额度端口记成一句人话失败 —— 用户配了工作区却查不到，必须让他知道原因，而不是
* 静悄悄地少一个窗口。
* @param workspaceId - 该账号的工作区 id。
* @returns preflight 的 JSON 负载；输出不是对象时读作「没有数据」。
*/
async function velaPreflight(workspaceId, signal) {
	signal?.throwIfAborted();
	if (!/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(workspaceId)) throw new Error("工作区 id 形状不对（只允许字母、数字、下划线与连字符，且不能以连字符开头）");
	const vela = findVelaBinary();
	if (vela === void 0) throw new Error("本机找不到 vela：安装 Open Design 桌面端，或设置 VELA_BIN 指向 vela 可执行文件");
	let child;
	try {
		child = spawnVela(vela, [
			"billing",
			"preflight",
			"--workspace-id",
			workspaceId,
			"--format",
			"json"
		]);
	} catch (error) {
		throw new Error(`启动 vela 失败：${error instanceof Error ? error.message : String(error)}`);
	}
	try {
		const run = await collectVelaRun(child, VELA_PREFLIGHT_TIMEOUT_MS, signal);
		if (run.aborted) throw new Error("额度读取已取消");
		if (run.code !== 0) throw new Error(`vela billing preflight 失败（退出码 ${run.code ?? "unknown"}）`);
		const parsed = JSON.parse(run.stdout);
		return isRecord$7(parsed) ? parsed : void 0;
	} catch (error) {
		if (error instanceof SyntaxError) throw new Error("vela billing preflight 的输出不是 JSON");
		throw error;
	}
}
/**
* 核对「这个账号」与「本机 vela 登录态」是不是同一个人（多账号兼容的身份闸门）。
*
* 为什么必须核对（「一个网关多个账户」）：
*
* 1. `vela billing preflight` **没有 `--key` 参数** —— 它永远用本机 vela 登录态那份身份
*    去查额度。所以网关下挂了第二个人的账号时，采信它就是**显示别人的用量**。
* 2. `~/.amr/config.json` 是**单例文件**（只有 `profiles.prod`）：第二个账号走网页登录会
*    **覆盖**第一个。于是「vela 登录态 = 最后一次登录的账号」是常态，不能假设它等于当前账号。
*
* 两条身份来源：
* - 账号侧：用它自己的控制面密钥查 `GET /me` 的 `id`；
* - vela 侧：`vela whoami` 的输出里有 `ID: <id>`（实测第二行）。
*
* 任一读不到就缺字段，由调用方判成「不采信」—— 宁可没有这档数字，
* 也不显示一个可能属于别人的数字。
* @param key - 该账号的控制面密钥（装配层解析好传进来）。
* @param base - 控制面基地址。
* @returns 两侧的身份 id；任一缺失时对应字段为 `undefined`。
*/
async function identitiesFor(key, base, signal) {
	const [account, vela] = await Promise.all([accountIdentityViaApi(key, base, signal), velaIdentityViaCli(signal)]);
	if (account === void 0 && vela === void 0) return void 0;
	return {
		...account === void 0 ? {} : { account },
		...vela === void 0 ? {} : { vela }
	};
}
/**
* 账号自己的控制面身份：`GET /me` 的 `id`。失败读作「不知道」。
* @param key - 该账号的控制面密钥（由装配层解析好传进来）。
* @param base - 控制面基地址。
* @returns 身份 id，或 `undefined`。
*/
async function accountIdentityViaApi(key, base, signal) {
	if (key === void 0 || key === "") return void 0;
	try {
		const requestSignal = signal === void 0 ? AbortSignal.timeout(VELA_PREFLIGHT_TIMEOUT_MS) : AbortSignal.any([signal, AbortSignal.timeout(VELA_PREFLIGHT_TIMEOUT_MS)]);
		const response = await fetch(`${base.replace(/\/+$/, "")}/me`, {
			headers: { Authorization: `Bearer ${key}` },
			signal: requestSignal
		});
		if (!response.ok) return void 0;
		const payload = await readBoundedJson(response, 262144);
		return isRecord$7(payload) ? normalizeKey(payload.id) : void 0;
	} catch {
		return;
	}
}
/** 读取 `~/.amr/config.json` 的文件指纹（`mtimeMs:size`）；文件不存在时返回 `undefined`。 */
async function velaProfileStamp() {
	try {
		const info = await stat(defaultProfilePath());
		return `${info.mtimeMs}:${info.size}`;
	} catch {
		return;
	}
}
/** `vela whoami` 按 CLI 路径 + 登录态文件指纹缓存（带 5 分钟 TTL，避免会话吊销后长期复用）。 */
const VELA_WHOAMI_TTL_MS = 3e5;
let velaWhoamiCache;
/** `vela billing summary` 短 TTL + 单飞缓存，按 CLI 路径与登录态指纹自动失效。 */
const VELA_SUMMARY_TTL_MS = 3e4;
let velaSummaryCache;
/** CLI 读取共享飞：子进程只归共享 controller，调用方取消仅退出自己的等待。 */
const velaSharedFlights = /* @__PURE__ */ new Map();
async function sharedVela(key, start, callerSignal) {
	callerSignal?.throwIfAborted();
	let shared = velaSharedFlights.get(key);
	if (shared === void 0) {
		const controller = new AbortController();
		const entry = {
			controller,
			waiters: 0,
			settled: false,
			promise: void 0
		};
		const promise = Promise.resolve().then(() => start(controller.signal)).finally(() => {
			entry.settled = true;
		});
		promise.catch(() => {});
		entry.promise = promise;
		shared = entry;
		velaSharedFlights.set(key, shared);
	}
	shared.waiters += 1;
	const flight = shared;
	let onAbort;
	const cancelled = new Promise((_resolve, reject) => {
		if (callerSignal === void 0) return;
		onAbort = () => reject(callerSignal.reason ?? /* @__PURE__ */ new Error("vela read cancelled"));
		callerSignal.addEventListener("abort", onAbort, { once: true });
	});
	try {
		if (callerSignal?.aborted === true) throw callerSignal.reason ?? /* @__PURE__ */ new Error("vela read cancelled");
		return await Promise.race([flight.promise, cancelled]);
	} finally {
		if (onAbort !== void 0) callerSignal?.removeEventListener("abort", onAbort);
		flight.waiters -= 1;
		if (flight.waiters === 0 && velaSharedFlights.get(key) === flight) {
			velaSharedFlights.delete(key);
			if (!flight.settled) flight.controller.abort(/* @__PURE__ */ new Error("all vela readers left"));
		}
	}
}
/** 本机 vela 登录态的身份：`vela whoami` 输出里 `ID: <id>` 那一行。失败读作「不知道」。 */
async function velaIdentityViaCli(signal) {
	signal?.throwIfAborted();
	const vela = findVelaBinary();
	if (vela === void 0) return void 0;
	const stamp = await velaProfileStamp();
	const key = `${vela}\n${stamp ?? ""}`;
	if (stamp !== void 0 && velaWhoamiCache?.key === key && Date.now() - velaWhoamiCache.at < VELA_WHOAMI_TTL_MS) return velaWhoamiCache.id;
	try {
		return await sharedVela(`whoami\n${key}`, async (sharedSignal) => {
			const run = await collectVelaRun(spawnVela(vela, ["whoami"]), VELA_PREFLIGHT_TIMEOUT_MS, sharedSignal);
			if (run.aborted || run.code !== 0) return void 0;
			const matched = /^ID:\s*(\S+)\s*$/m.exec(run.stdout);
			const id = matched === null ? void 0 : normalizeKey(matched[1]);
			if (stamp !== void 0 && id !== void 0) velaWhoamiCache = {
				key,
				at: Date.now(),
				id
			};
			return id;
		}, signal);
	} catch {
		return;
	}
}
/**
* vela 的账单摘要（`vela billing summary --format json`）：套餐、换算率与订阅周期。
*
* 为什么需要：控制面的 `GET /billing/summary` 在本机对 runtimeKey / controlKey 都回 403，
* 而同一份数据 CLI 能拿到。没有这条回退，界面上的套餐行永远是空的（实际情况「套餐信息也没有」）。
* 失败一律读作「没有数据」：这是**附加**来源，不能把额度读取整块拖垮。
* @returns 摘要负载；找不到 vela / 非零退出 / 输出不是 JSON 时为 `undefined`。
*/
async function velaSummary(signal) {
	signal?.throwIfAborted();
	const vela = findVelaBinary();
	if (vela === void 0) return void 0;
	const key = `${vela}\n${await velaProfileStamp() ?? ""}`;
	if (velaSummaryCache?.key === key && Date.now() - velaSummaryCache.at < VELA_SUMMARY_TTL_MS) return velaSummaryCache.value;
	try {
		return await sharedVela(`summary\n${key}`, async (sharedSignal) => {
			let child;
			try {
				child = spawnVela(vela, [
					"billing",
					"summary",
					"--format",
					"json"
				]);
			} catch {
				return;
			}
			const run = await collectVelaRun(child, VELA_PREFLIGHT_TIMEOUT_MS, sharedSignal);
			if (run.aborted || run.code !== 0) return void 0;
			const parsed = JSON.parse(run.stdout);
			if (!isRecord$7(parsed)) return void 0;
			velaSummaryCache = {
				key,
				at: Date.now(),
				value: parsed
			};
			return parsed;
		}, signal);
	} catch {
		return;
	}
}
//#endregion
export { Config, PROVIDER_ID, apply, inject, name };
