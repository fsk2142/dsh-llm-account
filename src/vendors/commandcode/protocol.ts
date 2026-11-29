/**
 * Command Code 线协议：端点、请求头、传输选择与回退、请求体构造、SSE 解码。
 *
 * 一切形状逐条对照旧插件 `@mars-sea/dsh-commandcode-provider/lib/index.js`
 * （行号写在各定义上方）。本模块**只**做线协议：不认识账号、额度、设置，也不做
 * 时间预算（那是 `src/core/transport.ts` 的 `runStream`）。
 *
 * 传输回退顺序（旧插件 `stream()` 第 7506-7519 行）：
 * 1. 按模型选初始协议（`claude-*` 强制 Messages，其余 Chat Completions）；
 * 2. 403 且正文是 `upgrade_required` 一类的套餐网关拒绝时，同一账号改用 CLI 传输重发一次；
 * 3. 其余失败交给适配器的失败分类（不在这里换账号）。
 * @module dsh-llm-account/src/vendors/commandcode/protocol
 */
import { CONTEXT_WINDOW_EXCEEDED_CODE, isContextWindowExceededError, EMPTY_RESPONSE_CODE, ToolCallId, attributionHeaders, LlmError } from "@deepseek-ai/dsh-llm";
import type {
  ContentBlock,
  FinishReason,
  GenerateOptions,
  RequestMessage,
  StreamChunk,
  TokenUsage,
  ToolSchema,
} from "@deepseek-ai/dsh-llm";
import { createHash, randomUUID } from "node:crypto";
import { truncatedReason } from "../../core/stream-truncation";
import {
  assertProjectableContent,
  assistantImageText,
  base64Of,
  dataUrlOf,
  fileBlockText,
  missingImagePlaceholder,
  projectImageBudget,
  type RequestImageBytes,
} from "../../core/image-projection";

/** 网关默认基地址（旧插件第 5361 行）。 */
export const DEFAULT_API_BASE = "https://api.commandcode.ai";

/** CLI 版本头 `x-command-code-version` 的取值（旧插件第 5360 行）。 */
export const COMMAND_CODE_CLI_VERSION = "1.79.2";

/** 目录端点路径（旧插件第 6788 行）。 */
export const MODELS_PATH = "/provider/v1/models";

/** CLI 传输端点路径（旧插件 `protocolEndpoint` 第 6651 行）。 */
export const CLI_GENERATE_PATH = "/alpha/generate";

/** Messages 传输端点路径。 */
export const MESSAGES_PATH = "/provider/v1/messages";

/** Chat Completions 传输端点路径。 */
export const CHAT_COMPLETIONS_PATH = "/provider/v1/chat/completions";

/** 默认整请求 deadline（旧插件配置默认值 `requestTimeoutMs` 第 10096 行）。 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 300_000;

/** 默认流空闲看门狗（旧插件配置默认值 `streamIdleTimeoutMs` 第 10097 行）。 */
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000;

/** 默认输出上限（旧插件 `DEFAULT_GENERATE_MAX_TOKENS` 第 5390 行）。 */
export const DEFAULT_GENERATE_MAX_TOKENS = 131_072;

/** 身份传输头：中间压缩会破坏 SSE 的逐字节时间语义（旧插件第 2915 行）。 */
export const IDENTITY_ENCODING_HEADER: Readonly<Record<string, string>> = { "accept-encoding": "identity" };

/** 三条线协议。`openai` 即 `/provider/v1/chat/completions`（旧插件同名）。 */
export type CommandCodeProtocol = "openai" | "messages" | "cli";

/**
 * 线上只接受 Messages 端点的模型（旧插件 `MESSAGES_ONLY_MODELS` 第 673-684 行）。
 * 目录声明了 `supported_endpoints` 时以目录为准，这里是兜底。
 */
const MESSAGES_ONLY_MODELS: ReadonlySet<string> = new Set([
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
  "claude-fable-5-1",
  "claude-fable-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-opus-4-8",
  "claude-opus-4-7",
  "claude-haiku-4-5-20251001",
]);

/** 一次线请求：URL、请求头与已序列化的请求体。 */
export interface WireRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** 判定一个值是否为「普通对象」（排除 `null` 与数组）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 读取非空字符串。 */
function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** 读取有限数字。 */
function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** 去掉基地址末尾的斜杠（旧插件在搜索路径上做同样的归一化，第 9438 行）。 */
function trimBase(base: string): string {
  return base.replace(/\/+$/, "");
}

/**
 * 一条协议对应的端点（旧插件 `protocolEndpoint` 第 6650-6653 行）。
 * @param protocol - 线协议。
 * @param base - 网关基地址。
 * @returns 绝对端点 URL。
 */
export function protocolEndpoint(protocol: CommandCodeProtocol, base: string): string {
  const root = trimBase(base);
  if (protocol === "cli") return `${root}${CLI_GENERATE_PATH}`;
  return protocol === "messages" ? `${root}${MESSAGES_PATH}` : `${root}${CHAT_COMPLETIONS_PATH}`;
}

/**
 * 该模型是否只能走 Messages 端点（旧插件第 686-688 行：目录声明的
 * `supported_endpoints` 优先，`claude-*` 兜底）。
 * @param model - 模型 id。
 * @param supportedEndpoints - 目录为该模型声明的端点；缺省表示目录没说。
 * @returns 是否必须走 Messages。
 */
export function requiresMessagesEndpoint(model: string, supportedEndpoints?: readonly string[]): boolean {
  if (supportedEndpoints !== undefined && supportedEndpoints.length > 0) {
    return supportedEndpoints.includes("/messages") && !supportedEndpoints.includes("/chat/completions");
  }
  return MESSAGES_ONLY_MODELS.has(model) || model.startsWith("claude-");
}

/**
 * 选择本次请求的初始协议（旧插件 `resolveProtocol` 第 7176-7188 行的模型与强制项
 * 部分；按账号缓存的账单分层（Go 套餐 → CLI）需要额度数据，属于 Task 10）。
 * @param input - 模型、可选强制协议与目录声明的端点。
 * @returns 初始协议。
 */
export function resolveProtocol(input: {
  model: string;
  forced?: CommandCodeProtocol;
  supportedEndpoints?: readonly string[];
}): CommandCodeProtocol {
  /**
   * **强制值优先，三种协议都要认**（2026-11-04 外部审查 U12）。
   *
   * 原来只处理 `forced === "cli"`，然后直接落到「模型要不要 messages 端点」与
   * 「默认 openai」两个分支 —— 于是用户在设置里选了 `messages`，
   * 非 Claude 模型仍然发 `/chat/completions`：**设置项形同虚设**。
   *
   * 这里把 `messages` / `openai` 一并交给强制分支，只有 `forced` 缺省时才走推断。
   */
  if (input.forced === "cli" || input.forced === "messages" || input.forced === "openai") {
    return input.forced;
  }
  if (requiresMessagesEndpoint(input.model, input.supportedEndpoints)) return "messages";
  // 未知账号默认 Chat Completions：只有 403 upgrade_required 才回退到 CLI 传输
  // （Go 套餐账单分层那条捷径需要额度数据，属 Task 10）。
  return "openai";
}

/**
 * 该拒绝是否是「Go 套餐没有 Provider API 访问权」的网关闸门 —— 唯一应当回退到
 * CLI 传输的拒绝类别（旧插件 `isUpgradeRequiredError` 第 3774-3784 行）。
 * @param status - HTTP 状态。
 * @param body - 已解析的正文，或原始文本。
 * @returns 是否回退到 CLI 传输。
 */
export function isUpgradeRequired(status: number, body: unknown): boolean {
  if (status !== 403) return false;
  let text: string;
  if (typeof body === "string") text = body;
  else {
    try {
      text = JSON.stringify(body ?? "");
    } catch {
      text = "";
    }
  }
  const lower = text.toLowerCase();
  if (lower.includes("upgrade_required")) return true;
  if (lower.includes("go plan") && lower.includes("api access")) return true;
  if (lower.includes("only plan without api access")) return true;
  return lower.includes("upgrade to goat or higher");
}

/**
 * 由工作目录推导 CLI 传输的 `x-project-slug`（旧插件 `projectSlugFromPath` 第 5715-5717 行）。
 * @param pathName - 工作目录。
 * @returns 小写、以连字符分隔的 slug；无法推导时为 `"project"`。
 */
export function projectSlugFromPath(pathName: string): string {
  const slug = pathName
    .toLowerCase()
    .replace(/^[a-z]:/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");
  return slug === "" ? "project" : slug;
}

/**
 * 目录请求（旧插件 `GatewayFacts` 第 6788-6792 行）：不带 Authorization，
 * 只带 `accept`、身份编码与 attribution 头。
 * @param base - 网关基地址。
 * @returns URL 与请求头。
 */
export function catalogRequest(base: string): { url: string; headers: Record<string, string> } {
  return {
    url: `${trimBase(base)}${MODELS_PATH}`,
    headers: {
      accept: "application/json",
      ...IDENTITY_ENCODING_HEADER,
      ...attributionHeaders(),
    },
  };
}

/**
 * 生成请求的头与 URL（旧插件 `connectGenerate` 第 6720-6737 行）：共享头是
 * `Content-Type` + 身份编码 + `Authorization` + attribution；CLI 传输额外带版本、
 * 环境、项目 slug、体验开关；另两条传输带 `Accept: text/event-stream`。
 * @param input - 协议、基地址、密钥、已序列化请求体与可选工作目录。
 * @returns 可直接交给 `fetch` 的 URL、请求头与请求体。
 */
export function generateRequest(input: {
  protocol: CommandCodeProtocol;
  base: string;
  key: string;
  body: string;
  workingDir?: string;
}): WireRequest {
  const shared: Record<string, string> = {
    "Content-Type": "application/json",
    ...IDENTITY_ENCODING_HEADER,
    Authorization: `Bearer ${input.key}`,
    ...attributionHeaders(),
  };
  if (input.protocol === "cli") {
    return {
      url: protocolEndpoint("cli", input.base),
      headers: {
        ...shared,
        "x-command-code-version": COMMAND_CODE_CLI_VERSION,
        "x-cli-environment": "production",
        "x-project-slug": projectSlugFromPath(input.workingDir ?? process.cwd()),
        "x-taste-learning": "false",
        "x-co-flag": "false",
      },
      body: input.body,
    };
  }
  return {
    url: protocolEndpoint(input.protocol, input.base),
    headers: { ...shared, Accept: "text/event-stream" },
    body: input.body,
  };
}

/** 请求体构造所需的请求事实（由适配器算好后传进来，协议层不再读配置）。 */
export interface BodyFacts {
  /** 本次请求的输出上限（已按模型上限收紧）。 */
  maxTokens: number;
  /** 已折叠的系统提示文本；空串表示没有。 */
  systemText: string;
  /** 已选定的推理档位 id（已按静态档位表收口）。 */
  reasoningEffort?: string;
  /**
   * 该模型有可选推理档位。Messages 传输据此打开自适应思考（`thinking.type.adaptive`，
   * 旧插件第 6624 行）：那个端点只认这一种写法，且不开就没有 `output_config.effort` 可谈。
   */
  selectableEffort?: boolean;
  /** CLI 传输的 `config.workingDir`。 */
  workingDir?: string;
  /** 会话身份，用于 CLI 传输的 threadId。 */
  sessionId?: string;
}

/** Keep text and the host file handle when this message position needs plain text. */
function textOf(content: readonly ContentBlock[], assistantImages = false): string {
  const parts: string[] = [];
  for (const block of content) {
    if (block.type === "text") parts.push(block.text);
    else if (block.type === "file") parts.push(fileBlockText(block));
    else if (block.type === "image" && assistantImages) parts.push(assistantImageText(block));
  }
  return parts.join("");
}

/** 把 `tool.parameters` 包成对象（宿主已保证它是对象）。 */
function toolSchema(parameters: Record<string, unknown>): Record<string, unknown> {
  return { type: "object", properties: {}, additionalProperties: true, ...parameters };
}

/**
 * OpenAI 形状的 user content：**文本 + 图片**（2026-11-04 外部审查 U07）。
 *
 * 原来只发 `textOf(content)`，图片被静默丢弃 —— 目录宣称 image 能力、模型却收不到图，
 * 而且流正常完成，用户完全无法察觉。
 *
 * 三类图分开处理：`offloaded` 只发占位（不读字节）、取到字节发 `image_url`、
 * 取不到也发占位 —— **都不静默丢**。
 * @param content - 消息内容块。
 * @param images - 已取到字节的图片（按 attachment id）。
 * @returns 纯字符串（无图）或内容数组。
 */
type OpenAiUserPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

function openAiUserContent(
  content: readonly ContentBlock[],
  images?: ReadonlyMap<string, RequestImageBytes>,
): string | OpenAiUserPart[] {
  if (!content.some((block) => block.type === "image")) return textOf(content);
  const parts: OpenAiUserPart[] = [];
  for (const block of content) {
    if (block.type === "text") {
      if (block.text !== "") parts.push({ type: "text", text: block.text });
      continue;
    }
    if (block.type === "file") {
      parts.push({ type: "text", text: fileBlockText(block) });
      continue;
    }
    if (block.type !== "image") continue;
    const id = (block.attachment as { attachmentId?: string } | undefined)?.attachmentId;
    if (block.offloaded === true) {
      parts.push({ type: "text", text: offloadedImagePlaceholder(id) });
      continue;
    }
    const bytes = typeof id === "string" ? images?.get(id) : undefined;
    if (bytes === undefined) {
      parts.push({ type: "text", text: missingImagePlaceholder(id) });
      continue;
    }
    parts.push({ type: "image_url", image_url: { url: dataUrlOf(bytes) } });
  }
  return parts.length === 0 ? "" : parts;
}

/**
 * Anthropic Messages 形状的 user content：**文本 + 图片**（审查 U07）。
 *
 * 这条路我们自己拼正文，所以直接写 Anthropic 的 `source` 形状
 * （与 pi-ai 内部一致：`{ type: "image", source: { type: "base64", media_type, data } }`）。
 * @param content - 消息内容块。
 * @param images - 已取到字节的图片。
 * @returns 内容块数组（至少一个空文本块，避免空数组被网关拒）。
 */
function messagesUserContent(
  content: readonly ContentBlock[],
  images?: ReadonlyMap<string, RequestImageBytes>,
): MessagesBlock[] {
  const blocks: MessagesBlock[] = [];
  for (const block of content) {
    if (block.type === "text") {
      if (block.text !== "") blocks.push({ type: "text", text: block.text });
      continue;
    }
    if (block.type === "file") {
      blocks.push({ type: "text", text: fileBlockText(block) });
      continue;
    }
    if (block.type !== "image") continue;
    const id = (block.attachment as { attachmentId?: string } | undefined)?.attachmentId;
    if (block.offloaded === true) {
      blocks.push({ type: "text", text: offloadedImagePlaceholder(id) });
      continue;
    }
    const bytes = typeof id === "string" ? images?.get(id) : undefined;
    if (bytes === undefined) {
      blocks.push({ type: "text", text: missingImagePlaceholder(id) });
      continue;
    }
    blocks.push({
      type: "image",
      source: { type: "base64", media_type: bytes.mediaType, data: base64Of(bytes) },
    });
  }
  return blocks.length === 0 ? [{ type: "text", text: "" }] : blocks;
}

/** 已 offloaded 的图片占位（宿主契约：只发占位，不发字节）。 */
function offloadedImagePlaceholder(attachmentId: string | undefined): string {
  return `[图片已卸载：${attachmentId ?? "未知附件"}（原图不在本次请求中）]`;
}

/** Chat Completions 的 messages 数组（旧插件 `buildOpenAIBody` 第 6564-6586 行）。 */
function openAiMessages(
  messages: readonly RequestMessage[],
  images?: ReadonlyMap<string, RequestImageBytes>,
): unknown[] {
  const out: unknown[] = [];
  const toolImages: OpenAiUserPart[] = [];
  const flushToolImages = (): void => {
    if (toolImages.length === 0) return;
    out.push({ role: "user", content: [...toolImages] });
    toolImages.length = 0;
  };
  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") continue;
    // Match the SDK: all tool results must precede the supplementary user images.
    if (message.role !== "tool") flushToolImages();
    if (message.role === "user") {
      // 图片必须真的发出去（审查 U07）。
      out.push({ role: "user", content: openAiUserContent(message.content, images) });
      continue;
    }
    if (message.role === "assistant") {
      const calls = message.content.filter((block) => block.type === "tool-call");
      const text = textOf(message.content, true);
      out.push({
        role: "assistant",
        content: text,
        ...(calls.length === 0
          ? {}
          : {
              tool_calls: calls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: call.arguments },
              })),
            }),
      });
      continue;
    }
    const projected = openAiUserContent(message.content, images);
    const text = typeof projected === "string" ? projected : projected
      .filter((part): part is Extract<OpenAiUserPart, { type: "text" }> => part.type === "text")
      .map((part) => part.text).join("");
    const imageParts = typeof projected === "string" ? [] : projected.filter((part) => part.type === "image_url");
    out.push({
      role: "tool", tool_call_id: message.toolCallId,
      content: text || (imageParts.length > 0 ? "(see attached image)" : "(no tool output)"),
    });
    if (imageParts.length > 0) {
      toolImages.push({ type: "text", text: `Image(s) from tool result ${message.toolCallId}:` }, ...imageParts);
    }
  }
  flushToolImages();
  return out;
}

/** Messages 的 content 数组块。 */
type MessagesBlock = Record<string, unknown>;

/**
 * Messages 的 messages 数组（旧插件 `buildMessagesBody` 第 6617-6641 行的消息部分）。
 * 相邻同角色消息合并，避免上游对连续 user 消息的校验失败。
 */
function anthropicMessages(
  messages: readonly RequestMessage[],
  images?: ReadonlyMap<string, RequestImageBytes>,
): unknown[] {
  const out: { role: string; content: MessagesBlock[] }[] = [];
  const push = (role: string, blocks: MessagesBlock[]): void => {
    const last = out.at(-1);
    if (last !== undefined && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") continue;
    if (message.role === "user") {
      // 图片必须真的发出去（审查 U07）。
      push("user", messagesUserContent(message.content, images));
      continue;
    }
    if (message.role === "assistant") {
      const blocks: MessagesBlock[] = [];
      const text = textOf(message.content, true);
      if (text !== "") blocks.push({ type: "text", text });
      for (const block of message.content) {
        if (block.type !== "tool-call") continue;
        blocks.push({ type: "tool_use", id: block.id, name: block.name, input: parseToolArguments(block.arguments) });
      }
      if (blocks.length > 0) push("assistant", blocks);
      continue;
    }
    push("user", [
      { type: "tool_result", tool_use_id: message.toolCallId, content: messagesUserContent(message.content, images), is_error: message.isError === true },
    ]);
  }
  return out;
}

/** 工具的 arguments 是原始 JSON 字符串，Messages 线上要对象（旧插件第 6261-6268 行）。 */
function parseToolArguments(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** CLI 传输的 system 段形状（旧插件 `cliSystem` 第 6475-6482 行）。 */
function cliSystem(systemText: string): string | MessagesBlock[] {
  if (systemText === "") return "";
  return [{ type: "text", text: systemText, cache_control: { type: "ephemeral" } }];
}

/**
 * 辅助调用（无 sessionId）的派生种子：**进程级常量**。
 *
 * 必须是常量 —— 每次请求现生成等于「又回到了随机 UUID」，那正是 F09 的症状。
 */
const PROCESS_THREAD_SEED = `dsh-llm-account/commandcode-cli/${process.pid}/${process.platform}`;

/**
 * CLI 传输的 `threadId`：**从 sessionId 稳定派生**。
 *
 * ## 为什么不再用 `randomUUID()`（2026-11-05 外部审查 F09，实测确认）
 *
 * 上一版只在 sessionId 是纯 UUID 时直接用它，否则每次调用生成一个随机 UUID。
 * 审查当时把它列为「条件性风险：需先确认宿主 ID 格式」—— 现在确认了：
 *
 * 本机 240 个会话目录里，**85 个是 `session-<uuid>` 前缀形态**（含最新的主会话），
 * 155 个纯 UUID 全部是 `origin: subagent` 派生会话。也就是说**主会话 id 不是纯 UUID**，
 * 上面那个分支永远走不到，`threadId` 每次请求都变。
 *
 * 后果正是审查猜的那种：服务端会话无法复用、prompt cache 命中率下降、token 白烧。
 *
 * ## 为什么不直接透传 sessionId
 *
 * 审查明确提醒「不要直接改成任意字符串透传」—— CLI 端点的 `threadId` 是它自己的
 * 标识空间，任意字符（含中文、斜杠）未必被接受。所以用 **sha1 派生的稳定短串**：
 *
 * - 同一会话的每次请求得到同一个值（可复用、可缓存）；
 * - 不同会话几乎不可能碰撞（sha1 前 32 hex = 128 bit）；
 * - 字符集是 `[0-9a-f]`，任何端点都接受；
 * - 与 `opencode/session.ts` 的「清洗后透传」互补而不是冲突：那边把 id 放进 HTTP 头
 *   （需要可读性），这里放进 JSON body 的标识字段（只需要稳定性）。
 *
 * 这是旧插件 `cliThreadId` 的同一思路（sha1 派生），不再是「第 2 期再对齐」的半成品。
 * @param sessionId - 宿主给的会话 id（可能缺省：标题生成、compaction 等辅助调用）。
 * @returns 稳定的 32 位十六进制 threadId。
 */
function cliThreadId(sessionId: string | undefined): string {
  const raw = typeof sessionId === "string" ? sessionId.trim() : "";
  if (raw === "") {
    // 辅助调用（标题/压缩）没有会话身份：仍然给一个进程级稳定值，
    // 而不是每次随机 —— 随机等于把同一类辅助请求打散到无数 thread。
    return createHash("sha1").update(PROCESS_THREAD_SEED).digest("hex").slice(0, 32);
  }
  return createHash("sha1").update(raw).digest("hex").slice(0, 32);
}

/**
 * 构造一次请求的请求体（三条传输各自的线上形状）。
 *
 * **本期范围**：文本、工具声明与工具调用/结果；图片与文件投影、缓存断点、
 * `max_tokens` 自学习收紧属于第 2/3 期（设计 §15）。
 * @param protocol - 目标传输。
 * @param options - 宿主的完整请求。
 * @param facts - 由适配器算出的请求事实。
 * @returns 可 `JSON.stringify` 的请求体。
 */
export function buildRequestBody(
  protocol: CommandCodeProtocol,
  options: GenerateOptions,
  facts: BodyFacts,
  images?: ReadonlyMap<string, RequestImageBytes>,
): unknown {
  assertProjectableContent(options.messages);
  const messages = projectImageBudget(options.messages, images);
  // The adapter folds system text; raw files still need their explicit handles.
  const systemFiles = options.messages
    .filter((message) => message.role === "system" || message.role === "developer")
    .flatMap((message) => message.content.filter((block) => block.type === "file"))
    .map((block) => fileBlockText(block));
  const systemText = [facts.systemText, ...systemFiles].filter((part) => part !== "").join("\n\n");
  const tools: readonly ToolSchema[] = options.tools ?? [];
  if (protocol === "openai") {
    return {
      model: options.model,
      messages: [...(systemText === "" ? [] : [{ role: "system", content: systemText }]), ...openAiMessages(messages, images)],
      ...(tools.length === 0
        ? {}
        : {
            tools: tools.map((tool) => ({
              type: "function",
              function: { name: tool.name, description: tool.description, parameters: toolSchema(tool.parameters) },
            })),
          }),
      max_tokens: facts.maxTokens,
      temperature: options.temperature ?? 0.3,
      stream: true,
      // **停止序列**（2026-10-20 对齐官方）：宿主在 `LlmCallConfig.stop` 里传下来，
      // OpenAI 形状叫 `stop`，Anthropic Messages 叫 `stop_sequences` —— 两个都要传。
      ...(options.stop === undefined || options.stop.length === 0 ? {} : { stop: [...options.stop] }),
      ...(facts.reasoningEffort === undefined ? {} : { reasoning_effort: facts.reasoningEffort }),
    };
  }
  if (protocol === "messages") {
    return {
      model: options.model,
      max_tokens: facts.maxTokens,
      stream: true,
      ...(options.stop === undefined || options.stop.length === 0 ? {} : { stop_sequences: [...options.stop] }),
      // 这个端点只认 `{ type: "adaptive" }`（`enabled` / `disabled` 都会被拒，旧插件第
      // 6593-6597 行的线上实测），而档位（`output_config.effort`）只有开了它才起作用。
      ...(facts.selectableEffort === true ? { thinking: { type: "adaptive" } } : {}),
      messages: anthropicMessages(messages, images),
      ...(systemText === "" ? {} : { system: [{ type: "text", text: systemText, cache_control: { type: "ephemeral" } }] }),
      ...(facts.reasoningEffort === undefined ? {} : { output_config: { effort: facts.reasoningEffort } }),
      ...(tools.length === 0
        ? {}
        : {
            tools: tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              input_schema: toolSchema(tool.parameters),
            })),
          }),
    };
  }
  // CLI 传输（旧插件 `buildCliBody` 第 6527-6562 行）：消息与工具沿用 Chat Completions 形状。
  return {
    config: {
      workingDir: facts.workingDir ?? process.cwd(),
      date: new Date().toISOString().slice(0, 10),
      environment: `${process.platform}-${process.arch}, Node.js ${process.version}`,
      structure: [],
      isGitRepo: false,
      currentBranch: "",
      mainBranch: "",
      gitStatus: "",
      recentCommits: [],
    },
    memory: null,
    taste: null,
    skills: null,
    permissionMode: "standard",
    params: {
      model: options.model,
      messages: openAiMessages(messages, images),
      tools: tools.map((tool) => ({
        type: "function",
        name: tool.name,
        description: tool.description,
        input_schema: toolSchema(tool.parameters),
      })),
      system: cliSystem(systemText),
      max_tokens: facts.maxTokens,
      temperature: options.temperature ?? 0.3,
      stream: true,
      ...(facts.reasoningEffort === undefined ? {} : { reasoning_effort: facts.reasoningEffort }),
    },
    threadId: cliThreadId(facts.sessionId),
  };
}

/**
 * 流中途报告的拒绝（SSE `error` 事件或非 2xx 响应）。
 *
 * 刻意不是 `LlmError`：它承载的是「厂商原始状态 + 原始正文」，由适配器用
 * {@link classifyCommandCodeFailure} 统一分类；直接抛给宿主会丢掉分类所需的证据。
 */
export class CommandCodeStreamFailure extends LlmError {
  /** 厂商给出的 HTTP 状态；流中途事件未带状态时为 `0`。 */
  readonly status: number;
  /** 厂商给出的原始错误正文。 */
  readonly body: unknown;

  /**
   * @param status - HTTP 状态；`0` 表示事件里没带。
   * @param body - 原始错误正文。
   */
  constructor(status: number, body: unknown) {
    const detail = typeof body === "string" ? body : JSON.stringify(body) ?? "";
    const overflow = isContextWindowExceededError(detail);
    super(`Command Code stream error (status ${status})${overflow ? `: ${detail}` : ""}`,
      overflow ? CONTEXT_WINDOW_EXCEEDED_CODE : "PROVIDER_HTTP_ERROR",
      status >= 100 ? { status } : undefined);
    this.name = "CommandCodeStreamFailure";
    this.status = status;
    this.body = body;
  }
}

/** 把一次 SSE `error` 事件/正文转成 {@link CommandCodeStreamFailure}。 */
function streamFailure(body: unknown): CommandCodeStreamFailure {
  const status = isRecord(body) ? (numberValue(body.statusCode) ?? numberValue(body.status) ?? 0) : 0;
  return new CommandCodeStreamFailure(status, body);
}

/**
 * Chat Completions 的 usage 形状 → 宿主计数（缓存命中要从 prompt 里减出来）。
 *
 * `prompt_tokens` 缺失时返回 `undefined`，**不补 0**（2026-11-10，与 opendesign 同一修）：
 * 宿主把上下文压力定义成「未命中输入 + 缓存读 + 缓存写」，一条伪造的 0 读数会把界面上
 * 的「上下文占用」按到 0，下一次正常请求再跳回去 —— 用户看到的就是占用忽大忽小。
 * 官方适配器对缺失字段是跳过不写，这里对齐那个口径。
 */
function openAiUsage(raw: unknown): TokenUsage | undefined {
  if (!isRecord(raw)) return undefined;
  const prompt = numberValue(raw.prompt_tokens);
  if (prompt === undefined) return undefined;
  const cached = numberValue((isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : undefined)?.cached_tokens) ?? 0;
  const completion = numberValue(raw.completion_tokens) ?? 0;
  const usage: TokenUsage = {
    inputTokens: Math.max(0, prompt - cached),
    outputTokens: completion,
    cacheReadTokens: cached,
  };
  const total = numberValue(raw.total_tokens);
  if (total !== undefined) usage.totalTokens = total;
  return usage;
}

/**
 * Messages 的 usage 形状 → 宿主计数（Anthropic 的 input 已不含缓存读写）。
 *
 * 每个字段先看本次负载，缺失则沿用 `previous`（旧插件 `mapMessagesUsage` 第 4655-4669 行）：
 * 网关实测的 `message_delta.usage` 可能**只有输出计数**，输入/缓存计数只出现在
 * `message_start.message.usage`；不合并就会把已知的输入计数读成 0（项目约束：
 * 缺失字段绝不能被当成 0）。
 * @param raw - 本次事件的 usage 负载。
 * @param previous - 同一响应里此前已见过的 usage（`message_start` 的）。
 * @returns 宿主计数字段；本次负载不是对象时为 `undefined`。
 */
function messagesUsage(raw: unknown, previous?: TokenUsage): TokenUsage | undefined {
  if (!isRecord(raw)) return undefined;
  const input = numberValue(raw.input_tokens) ?? previous?.inputTokens ?? 0;
  const output = numberValue(raw.output_tokens) ?? previous?.outputTokens ?? 0;
  const cacheRead = numberValue(raw.cache_read_input_tokens) ?? previous?.cacheReadTokens ?? 0;
  const cacheWrite = numberValue(raw.cache_creation_input_tokens) ?? previous?.cacheWriteTokens ?? 0;
  const usage: TokenUsage = { inputTokens: Math.max(0, input), outputTokens: output, cacheReadTokens: cacheRead };
  if (cacheWrite > 0) usage.cacheWriteTokens = cacheWrite;
  const reasoning =
    numberValue((isRecord(raw.output_tokens_details) ? raw.output_tokens_details : undefined)?.thinking_tokens) ??
    previous?.reasoningTokens;
  if (reasoning !== undefined) usage.reasoningTokens = reasoning;
  return usage;
}

/** CLI 传输的 totalUsage 形状 → 宿主计数（旧插件第 4521-4536 行）。 */
function cliUsage(raw: unknown): TokenUsage | undefined {
  if (!isRecord(raw)) return undefined;
  const details = isRecord(raw.inputTokenDetails) ? raw.inputTokenDetails : undefined;
  const totalInput = numberValue(raw.inputTokens) ?? 0;
  const cacheRead = numberValue(details?.cacheReadTokens) ?? 0;
  const cacheWrite = numberValue(details?.cacheWriteTokens) ?? 0;
  const usage: TokenUsage = {
    inputTokens: numberValue(details?.noCacheTokens) ?? Math.max(0, totalInput - cacheRead - cacheWrite),
    outputTokens: numberValue(raw.outputTokens) ?? 0,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
  };
  const reasoning = numberValue((isRecord(raw.outputTokenDetails) ? raw.outputTokenDetails : undefined)?.reasoningTokens) ?? numberValue(raw.reasoningTokens);
  if (reasoning !== undefined) usage.reasoningTokens = reasoning;
  return usage;
}

/**
 * 线上的结束原因 → 宿主结束原因（两套词汇表共用）。
 *
 * `length` / `max_tokens` 的特殊处理（与 opencode 的 `toHostFinishReason` 对齐）：打到输出上限
 * **却一个字都没产出**时，不能伪装成正常的 `max-tokens` 收尾 —— 空响应会让这一轮什么都不说地
 * 结束，且多半是提示词/上下文把回答空间挤没了，重试续写无济于事。此时报 `INVALID_REQUEST`
 * （带可执行建议），宿主不重试、不换账号。
 * @param raw - 线上原始结束原因（大小写敏感，按厂商原样传）。
 * @param producedContent - 本流是否真的产出过内容（文本/推理/工具调用）；`finish` 调用前由
 *   装配器据累计状态判定，调用方无需自己算。
 */
function mapFinishReason(raw: string | undefined, producedContent: boolean): FinishReason {
  switch (raw) {
    case "tool_calls":
    case "function_call":
    case "tool_use":
      return { kind: "tool-calls" };
    case "length":
    case "max_tokens":
      if (!producedContent) {
        return {
          kind: "error",
          failure: {
            message:
              'the model produced no content at its output cap (finish_reason "length"). The prompt may leave too little room for an answer. Compact the context or raise this model\'s max output, then retry',
            code: "INVALID_REQUEST",
          },
        };
      }
      return { kind: "max-tokens" };
    default:
      return { kind: "stop" };
  }
}

/** 一次 usage 计入的 token 总数（缺 `totalTokens` 时按分项相加，缺分项按 0）。 */
function usageTotalOf(usage: TokenUsage): number {
  return (
    usage.totalTokens ??
    usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
  );
}

/**
 * 一条 chunk 是否代表「流真的产出了东西」。
 *
 * 口径 = 旧插件 `asm.sawContent`（文本/推理/工具调用，第 4405-4800 行）+ 非零 usage：
 * 用来在**没有任何终止事件**的情况下区分「空响应」（必须报可重试错误）与
 * 「有内容但被截断」（补一条 finish）。
 * @param chunk - 已装配好、即将交给宿主的 chunk。
 * @returns 是否算作内容。
 */
function chunkIsContent(chunk: StreamChunk): boolean {
  switch (chunk.type) {
    case "text-delta":
    case "reasoning-delta":
      return chunk.text !== "";
    case "tool-call-delta":
      return chunk.argumentsDelta !== "" || chunk.name !== "";
    case "block-end":
      return chunk.block.type === "tool-call";
    case "usage":
      return usageTotalOf(chunk.usage) > 0;
    default:
      return false;
  }
}

/** Chat Completions 流里缓冲中的一个工具调用片段。 */
interface OpenAiToolCall {
  index: number;
  id: string;
  name: string;
  arguments: string;
}

/** Messages 流里一个原生内容块到宿主 chunk 的映射。 */
interface MessagesBlockState {
  kind: "text" | "reasoning" | "tool";
  index: number;
  id?: ToolCallId;
  name?: string;
  arguments: string;
}

/**
 * 块装配器：把一个响应的增量拼成宿主的分块事件流（`block-start` / `*-delta` /
 * `block-end`），并保证同一时间只有一个文本块与一个推理块处于打开状态。
 */
class StreamAssembler {
  #nextIndex = 0;
  #textIndex = -1;
  #text = "";
  #reasoningIndex = -1;
  #reasoning = "";
  #openAiTools: OpenAiToolCall[] = [];
  readonly #messagesBlocks = new Map<number, MessagesBlockState>();
  /** `message_start` 的 usage：`message_delta` 只带输出计数时靠它补齐输入/缓存计数。 */
  #messagesUsage: TokenUsage | undefined;
  /** usage 已交出的标志：宿主拒绝第二条 usage chunk（`dsh-llm` 的流不变式）。 */
  #messagesUsageEmitted = false;
  /** `message_delta` 记下的结束原因；真正的 finish 由 `message_stop` 发出。 */
  #messagesFinishReason: string | undefined;
  /** 是否已经交出过终止 finish：EOF 兜底不得再补第二条。 */
  #finished = false;
  /**
   * 本流是否真的产出过内容（文本/推理/工具调用）。`length`/`max_tokens` 结束原因且本值为
   * `false` 时，表示打到输出上限却一个字都没产出 —— 此时不能伪装成正常的 `max-tokens` 收尾。
   */
  #producedContent = false;

  #openText(): StreamChunk[] {
    if (this.#textIndex >= 0) return [];
    this.#textIndex = this.#nextIndex;
    this.#nextIndex += 1;
    return [{ type: "block-start", index: this.#textIndex, blockType: "text" }];
  }

  #openReasoning(): StreamChunk[] {
    if (this.#reasoningIndex >= 0) return [];
    this.#reasoningIndex = this.#nextIndex;
    this.#nextIndex += 1;
    return [{ type: "block-start", index: this.#reasoningIndex, blockType: "reasoning" }];
  }

  /** 关闭文本块并交出装配好的内容。 */
  closeText(): StreamChunk[] {
    if (this.#textIndex < 0) return [];
    const chunk: StreamChunk = {
      type: "block-end",
      index: this.#textIndex,
      block: { type: "text", text: this.#text },
    };
    this.#textIndex = -1;
    this.#text = "";
    return [chunk];
  }

  /** 关闭推理块并交出装配好的内容。 */
  closeReasoning(): StreamChunk[] {
    if (this.#reasoningIndex < 0) return [];
    const chunk: StreamChunk = {
      type: "block-end",
      index: this.#reasoningIndex,
      block: { type: "reasoning", text: this.#reasoning },
    };
    this.#reasoningIndex = -1;
    this.#reasoning = "";
    return [chunk];
  }

  /** 追加一段可见文本（顺带关闭推理块）。 */
  textDelta(text: string): StreamChunk[] {
    if (text === "") return [];
    const chunks = [...this.closeReasoning(), ...this.#openText()];
    this.#text += text;
    this.#producedContent = true;
    chunks.push({ type: "text-delta", index: this.#textIndex, text });
    return chunks;
  }

  /** 追加一段推理文本（顺带关闭文本块）。 */
  reasoningDelta(text: string): StreamChunk[] {
    if (text === "") return [];
    const chunks = [...this.closeText(), ...this.#openReasoning()];
    this.#reasoning += text;
    this.#producedContent = true;
    chunks.push({ type: "reasoning-delta", index: this.#reasoningIndex, text });
    return chunks;
  }

  /** 合并一个 Chat Completions 工具调用片段。 */
  addOpenAiToolCall(fragment: { index: number; id?: string; name?: string; arguments?: string }): void {
    this.#producedContent = true;
    let existing = this.#openAiTools.find((call) => call.index === fragment.index);
    if (existing === undefined) {
      existing = { index: fragment.index, id: fragment.id ?? "", name: fragment.name ?? "", arguments: "" };
      this.#openAiTools.push(existing);
    } else {
      if (fragment.id !== undefined && existing.id === "") existing.id = fragment.id;
      if (fragment.name !== undefined && existing.name === "") existing.name = fragment.name;
    }
    if (fragment.arguments !== undefined) existing.arguments += fragment.arguments;
  }

  /**
   * 是否还缓冲着尚未交出的 OpenAI 工具调用片段。
   *
   * 它已经是「有内容」的证据（旧插件在收到 `delta.tool_calls` 的当刻就置 `sawContent`，第 4610 行），
   * 但这些片段要到 {@link flushOpenAiToolCalls} 才变成 chunk —— 只看已产出的 chunk 会在流末把
   * 它误判成空响应，并连带丢掉一个真实的工具调用。
   */
  get hasBufferedToolCall(): boolean {
    return this.#openAiTools.length > 0;
  }

  /**
   * 本流是否真的产出过内容（文本/推理/工具调用）。供结束原因映射判定「打到输出上限却一个字
   * 都没产出」的失败模式（`finish` 调用前读取，反映的是截至此刻的累计状态）。
   */
  get producedOutput(): boolean {
    return this.#producedContent;
  }

  /** 交出所有缓冲的 Chat Completions 工具调用（在 finish 之前调用）。 */
  flushOpenAiToolCalls(): StreamChunk[] {
    const chunks: StreamChunk[] = [];
    for (const call of this.#openAiTools) {
      const index = this.#nextIndex;
      this.#nextIndex += 1;
      const id = ToolCallId(call.id === "" ? randomUUID() : call.id);
      chunks.push({ type: "block-start", index, blockType: "tool-call" });
      chunks.push({ type: "tool-call-delta", index, id, name: call.name, argumentsDelta: call.arguments });
      chunks.push({ type: "block-end", index, block: { type: "tool-call", id, name: call.name, arguments: call.arguments } });
    }
    this.#openAiTools = [];
    return chunks;
  }

  /**
   * 开出一个内容已经完整的一次性工具调用块（CLI 传输的 `tool-call` 事件）。
   * @param id - 工具调用 id。
   * @param name - 工具名。
   * @param args - 已序列化的参数对象。
   * @returns 该块的三个 chunk。
   */
  openToolCall(id: ReturnType<typeof ToolCallId>, name: string, args: string): StreamChunk[] {
    this.#producedContent = true;
    const index = this.#nextIndex;
    this.#nextIndex += 1;
    return [
      { type: "block-start", index, blockType: "tool-call" },
      { type: "tool-call-delta", index, id, name, argumentsDelta: args },
      { type: "block-end", index, block: { type: "tool-call", id, name, arguments: args } },
    ];
  }

  /** Messages 的 `content_block_start`。 */
  messagesBlockStart(nativeIndex: number, block: Record<string, unknown>): StreamChunk[] {
    const nativeType = stringValue(block.type);
    if (nativeType === "text") {
      this.#messagesBlocks.set(nativeIndex, { kind: "text", index: -1, arguments: "" });
      return this.#openText();
    }
    if (nativeType === "thinking" || nativeType === "redacted_thinking") {
      this.#messagesBlocks.set(nativeIndex, { kind: "reasoning", index: -1, arguments: "" });
      return this.#openReasoning();
    }
    if (nativeType !== "tool_use") return [];
    const id = ToolCallId(stringValue(block.id) ?? randomUUID());
    const name = stringValue(block.name) ?? "";
    const index = this.#nextIndex;
    this.#nextIndex += 1;
    this.#messagesBlocks.set(nativeIndex, { kind: "tool", index, id, name, arguments: "" });
    return [
      { type: "block-start", index, blockType: "tool-call" },
      { type: "tool-call-delta", index, id, name, argumentsDelta: "" },
    ];
  }

  /** Messages 的 `content_block_delta`。 */
  messagesBlockDelta(nativeIndex: number, delta: Record<string, unknown>): StreamChunk[] {
    const deltaType = stringValue(delta.type);
    if (deltaType === "text_delta") return this.textDelta(stringValue(delta.text) ?? "");
    if (deltaType === "thinking_delta") return this.reasoningDelta(stringValue(delta.thinking) ?? "");
    if (deltaType !== "input_json_delta") return [];
    const block = this.#messagesBlocks.get(nativeIndex);
    if (block === undefined || block.kind !== "tool" || block.id === undefined) return [];
    const partial = stringValue(delta.partial_json) ?? "";
    if (partial === "") return [];
    block.arguments += partial;
    this.#producedContent = true;
    return [{ type: "tool-call-delta", index: block.index, id: block.id, argumentsDelta: partial }];
  }

  /** Messages 的 `content_block_stop`。 */
  messagesBlockStop(nativeIndex: number): StreamChunk[] {
    const block = this.#messagesBlocks.get(nativeIndex);
    if (block === undefined) return [];
    this.#messagesBlocks.delete(nativeIndex);
    if (block.kind === "text") return this.closeText();
    if (block.kind === "reasoning") return this.closeReasoning();
    if (block.id === undefined) return [];
    return [
      {
        type: "block-end",
        index: block.index,
        block: { type: "tool-call", id: block.id, name: block.name ?? "", arguments: block.arguments },
      },
    ];
  }

  /**
   * 关闭所有仍打开的块（Messages 的原生块、文本、推理、缓冲的 OpenAI 工具调用），
   * 并以 finish 收尾。
   *
   * **幂等**：已经交出过 finish 时返回 `[]`。每条流恰好一条 finish（宿主保留最后一条，多发的
   * 会覆盖结束原因，且 `max-tokens` 截断时本该丢弃的半装工具块会被留下）；一个畸形网关连发
   * 两个终止事件（两个 `finish` / `finish_reason`，或先 `message_stop` 再 `finish`）时，
   * 第二个事件不能凭空再造一条 finish。
   * @param reason - 结束原因。
   * @returns 关闭块与唯一一条 finish；已有 finish 时为 `[]`。
   */
  finish(reason: FinishReason): StreamChunk[] {
    if (this.#finished) return [];
    this.#finished = true;
    return [
      ...this.closeMessagesBlocks(),
      ...this.closeText(),
      ...this.closeReasoning(),
      ...this.flushOpenAiToolCalls(),
      { type: "finish", reason },
    ];
  }

  /**
   * 关闭所有仍打开的 Messages 原生块（等价于补发它们的 `content_block_stop`）。
   *
   * `messagesBlockStop` 会对文本/推理块交出 `block-end`、对工具块交出带累计参数的
   * `block-end`；不排空就会留下宿主账本里的**打开块**，让随后的 finish 被
   * `dsh-llm` 的不变式拒绝（`LLM stream finished with N open block(s)`）。
   * @returns 每个仍打开的原生块的关闭 chunk；没有打开块时为 `[]`。
   */
  closeMessagesBlocks(): StreamChunk[] {
    const chunks: StreamChunk[] = [];
    for (const nativeIndex of [...this.#messagesBlocks.keys()]) {
      chunks.push(...this.messagesBlockStop(nativeIndex));
    }
    return chunks;
  }

  /** Messages 的 `message_start`：只记下 usage，不在此时交出（全流只发一条 usage）。 */
  setMessagesUsage(usage: TokenUsage): void {
    this.#messagesUsage = usage;
  }

  /**
   * Messages 的 `message_delta`：把本次 usage 与此前 `message_start` 的合并后交出。
   *
   * 本次负载缺失时（`event.usage` 不是对象）**不**交出任何 chunk —— usage 会留到
   * `message_stop` 由 {@link messagesStop} 发出，绝不把组件重复交给宿主。
   * @param raw - `message_delta.usage` 的原始负载。
   * @returns 至多一条 usage chunk。
   */
  mergeMessagesUsage(raw: unknown): StreamChunk[] {
    const merged = messagesUsage(raw, this.#messagesUsage);
    if (merged === undefined) return [];
    this.#messagesUsage = merged;
    return this.#emitMessagesUsage();
  }

  /** Messages 的 `message_delta`：记住 `stop_reason`，finish 留给 `message_stop`。 */
  setMessagesFinishReason(raw: string | undefined): void {
    if (raw !== undefined) this.#messagesFinishReason = raw;
  }

  /**
   * Messages 的 `message_stop`：先补发（若尚未发出的）usage，再交出**唯一**的 finish。
   *
   * 网关实测序列是 `message_delta`（带 `stop_reason` 与最终 usage）→ `message_stop`
   * （旧插件第 4680-4686 行注释）；finish 只在这里发出一次，否则宿主会拿到两条
   * finish chunk 并只保留最后一条 —— 结束原因被覆盖，且 `max-tokens` 截断时本该丢弃的
   * 半装工具块会被留下（旧插件第 4814-4832 行）。**幂等**：已经交出过 finish 时返回 `[]`
   * （畸形网关连发两个 `message_stop` 时，第二条不能再造一条 finish）。
   * @returns usage chunk（有且仅在尚未交出时）+ 一条 finish chunk；已有 finish 时为 `[]`。
   */
  messagesStop(): StreamChunk[] {
    if (this.#finished) return [];
    this.#finished = true;
    return [...this.#emitMessagesUsage(), { type: "finish", reason: mapFinishReason(this.#messagesFinishReason, this.producedOutput) }];
  }

  /**
   * 流在**没有任何终止事件**的情况下干净结束时的兜底（正文被截断、`message_stop` /
   * `finish_reason` / `finish` 事件缺席）。
   *
   * 三条判据（旧插件第 4209-4222 行的同一处分支）：
   * - 已经交出过 finish（正常的 `message_stop` / `finish_reason` / `finish` 路径）→ 返回 `[]`：
   *   每条流**恰好一条** finish，绝不补第二条。
   * - 没交出过 finish 且**什么内容都没产出** → 抛可重试的 {@link EMPTY_RESPONSE_CODE}：
   *   空响应/被截断的空响应不能伪装成 `{kind:"stop"}` 的正常收尾（旧插件第 4221 行；
   *   该码在本适配器的 `providerRetryPolicy` 白名单里，宿主会重试）。
   * - 有内容但缺终止事件（旧插件第 4222 行的 `STREAM_CLOSED` 场景）→ 补一条 finish：
   *   Messages 用 `message_delta` 记下的 {@link #messagesFinishReason}（没有则 `stop`），
   *   另外两条传输补 `stop`。补发走 {@link finish}，因此仍打开的 Messages 原生块、文本/推理块与
   *   缓冲的 OpenAI 工具调用都会被关闭/交出（否则宿主的 `finished with N open block(s)` 会拒）。
   *
   * 说明：宿主 `FinishReason` 的取值只有 `stop` / `tool-calls` / `max-tokens` /
   * `aborted` / `error`（后两者要求 `failure` 负载，是宿主自己表达**失败回合**的通道，见
   * `dsh-llm` 的 `adapterFailureChunk`），没有「截断/流被关闭」这一类，故截断情形保持 `stop`。
   * @param sawContent - 本流是否产出过内容（文本/推理/工具调用 chunk、非零 usage，或
   *   仍缓冲在装配器里、要到 finish 才交出的 OpenAI 工具调用）。
   * @returns 尚未交出的 usage（若有）+ 唯一一条兜底 finish；已有 finish 时为 `[]`。
   * @throws {LlmError} `EMPTY_RESPONSE`：没有终止事件且毫无内容。
   */
  endOfStream(sawContent: boolean): StreamChunk[] {
    if (this.#finished) return [];
    if (!sawContent) {
      throw new LlmError(
        "Command Code API returned an empty response: the stream produced no content and ended without a terminal event",
        EMPTY_RESPONSE_CODE,
      );
    }
    /*
     * **断流 = 失败，不是正常收尾**（2026-11-12 审查 A03，用户选 A）。
     *
     * 旧行为按 `#messagesFinishReason` 映射一个 finish —— 命令行与 OpenAI 协议多半落到
     * `stop`，于是界面看起来一切正常、而回答只写了一半，**不会**触发续写。
     *
     * 现在一律交出 `finish: error`：
     * - 宿主把这一轮标记为失败（不再假装成功）；
     * - 已流出去的正文仍然留在对话里（用户明确要求保留）；
     * - 用 `PROVIDER_STREAM_TRUNCATED`（**不在** RETRYABLE_CODES 里）——
     *   半截回答不能自动重放，那会让已执行的工具调用重跑一遍。
     *
     * usage 仍然照常先交：那些 token 是真花掉的，不该因为断流就吞掉计数。
     */
    return [...this.#emitMessagesUsage(), ...this.finish(truncatedReason("Command Code"))];
  }

  /** 交出尚未发出的 Messages usage；已经交过或根本没有时为 `[]`。 */
  #emitMessagesUsage(): StreamChunk[] {
    if (this.#messagesUsage === undefined || this.#messagesUsageEmitted) return [];
    this.#messagesUsageEmitted = true;
    return [{ type: "usage", usage: this.#messagesUsage }];
  }
}

/** Chat Completions 的一行事件（旧插件 `handleOpenAIEvent` 第 4557-4644 行）。 */
function openAiChunks(assembler: StreamAssembler, event: Record<string, unknown>): StreamChunk[] {
  if (event.error !== undefined) throw streamFailure(event.error);
  const chunks: StreamChunk[] = [];
  const choices = event.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    const usage = openAiUsage(event.usage);
    if (usage !== undefined) chunks.push({ type: "usage", usage });
    return chunks;
  }
  const choice = isRecord(choices[0]) ? choices[0] : {};
  const delta = isRecord(choice.delta) ? choice.delta : {};
  const reasoning = stringValue(delta.reasoning) ?? stringValue(delta.reasoning_content);
  if (reasoning !== undefined) chunks.push(...assembler.reasoningDelta(reasoning));
  const content = stringValue(delta.content);
  if (content !== undefined) chunks.push(...assembler.textDelta(content));
  if (Array.isArray(delta.tool_calls)) {
    for (const raw of delta.tool_calls) {
      if (!isRecord(raw)) continue;
      const fn = isRecord(raw.function) ? raw.function : {};
      const id = stringValue(raw.id);
      const name = stringValue(fn.name);
      const args = stringValue(fn.arguments);
      assembler.addOpenAiToolCall({
        index: numberValue(raw.index) ?? 0,
        ...(id === undefined ? {} : { id }),
        ...(name === undefined ? {} : { name }),
        ...(args === undefined ? {} : { arguments: args }),
      });
    }
  }
  if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
    const usage = openAiUsage(event.usage);
    if (usage !== undefined) chunks.push({ type: "usage", usage });
    chunks.push(...assembler.finish(mapFinishReason(stringValue(choice.finish_reason), assembler.producedOutput)));
  }
  return chunks;
}

/** Messages 的一行事件（旧插件第 4678 行起的处理器）。 */
function messagesChunks(assembler: StreamAssembler, event: Record<string, unknown>): StreamChunk[] {
  switch (stringValue(event.type)) {
    case "message_start": {
      // 输入/缓存计数只在这里出现：先记进装配器，等 message_delta 合并后统一交出。
      const message = isRecord(event.message) ? event.message : {};
      const usage = messagesUsage(message.usage);
      if (usage !== undefined) assembler.setMessagesUsage(usage);
      return [];
    }
    case "content_block_start": {
      const index = numberValue(event.index) ?? 0;
      const block = isRecord(event.content_block) ? event.content_block : {};
      return assembler.messagesBlockStart(index, block);
    }
    case "content_block_delta": {
      const index = numberValue(event.index) ?? 0;
      const delta = isRecord(event.delta) ? event.delta : {};
      return assembler.messagesBlockDelta(index, delta);
    }
    case "content_block_stop":
      return assembler.messagesBlockStop(numberValue(event.index) ?? 0);
    case "message_delta": {
      // 只交出合并后的 usage；finish 归 message_stop，避免一条响应两条终止 chunk。
      const chunks = assembler.mergeMessagesUsage(event.usage);
      const delta = isRecord(event.delta) ? event.delta : {};
      assembler.setMessagesFinishReason(stringValue(delta.stop_reason));
      return chunks;
    }
    case "message_stop":
      return assembler.messagesStop();
    case "error":
      throw streamFailure(event.error ?? event);
    default:
      return [];
  }
}

/** CLI 传输的一行事件（旧插件 `handleCliEvent` 第 4435-4550 行）。 */
function cliChunks(assembler: StreamAssembler, event: Record<string, unknown>): StreamChunk[] {
  switch (stringValue(event.type)) {
    case "text-delta":
      return assembler.textDelta(stringValue(event.text) ?? "");
    case "reasoning-delta":
      return assembler.reasoningDelta(stringValue(event.text) ?? "");
    case "reasoning-start":
      return assembler.closeText();
    case "reasoning-end":
      return assembler.closeReasoning();
    case "tool-call": {
      const id = ToolCallId(stringValue(event.toolCallId) ?? randomUUID());
      const name = stringValue(event.toolName) ?? "";
      const input = event.input ?? event.args ?? event.arguments;
      const args = JSON.stringify(isRecord(input) ? input : {});
      return assembler.openToolCall(id, name, args);
    }
    case "finish": {
      const chunks: StreamChunk[] = [];
      const usage = cliUsage(event.totalUsage);
      if (usage !== undefined) chunks.push({ type: "usage", usage });
      chunks.push(...assembler.finish(mapFinishReason(stringValue(event.finishReason), assembler.producedOutput)));
      return chunks;
    }
    case "error":
      throw streamFailure(event.error ?? event);
    default:
      return [];
  }
}

/** 按协议把一行解析成 chunk。 */
function decodeLine(assembler: StreamAssembler, protocol: CommandCodeProtocol, line: string): StreamChunk[] {
  const trimmed = line.trim();
  // 空行、注释与非 `data:` 字段（`event:` 等）都不是事件（旧插件第 4345-4355 行）。
  if (trimmed === "" || trimmed.startsWith(":") || trimmed.startsWith("event:")) return [];
  const payload = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
  if (payload === "" || payload === "[DONE]") return [];
  let event: unknown;
  try {
    event = JSON.parse(payload);
  } catch {
    // 坏行跳过：一条解析不了的诊断行不该终结整条流（与旧插件一致）。
    return [];
  }
  if (!isRecord(event)) return [];
  if (protocol === "openai") return openAiChunks(assembler, event);
  if (protocol === "messages") return messagesChunks(assembler, event);
  return cliChunks(assembler, event);
}

/**
 * 把 HTTP 响应体解码成宿主的 chunk 流。
 *
 * 行级解析（与旧插件一致）：逐行 trim，跳过空行/注释/`event:` 行，去掉 `data:` 前缀，
 * 忽略 `[DONE]`，其余按 JSON 解析，解析失败的坏行跳过。调用方负责用
 * `runStream` 套上时间预算。
 *
 * 正文在终止事件之前结束时（缺 `message_stop` / `finish_reason` / `finish`，即断流）由
 * {@link StreamAssembler.endOfStream} 收尾：有内容就补一条 finish，**毫无内容**则抛可重试的
 * `EMPTY_RESPONSE`（空响应不能伪装成正常收尾）。补发/报错只发生在正常读完整个正文之后；
 * 调用方提前 `return()`/中止时生成器直接走 `finally`，不会补出假 finish。
 * @param protocol - 该响应对应的线协议。
 * @param body - 响应体；`null`（无响应体）时抛协议错误。
 * @returns 与线上事件同序的 chunk 流。
 */
export async function* decodeStream(
  protocol: CommandCodeProtocol,
  body: ReadableStream<Uint8Array> | null,
): AsyncGenerator<StreamChunk> {
  if (body === null) throw new LlmError("Command Code API returned no response body", "PROVIDER_PROTOCOL_ERROR");
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const assembler = new StreamAssembler();
  let buffer = "";
  // 三条传输共用一个「产出过内容」账本，供流末兜底区分「空响应」与「截断」。
  let sawContent = false;
  const produced = (chunks: readonly StreamChunk[]): readonly StreamChunk[] => {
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
        for (const chunk of produced(decodeLine(assembler, protocol, line))) yield chunk;
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    for (const chunk of produced(decodeLine(assembler, protocol, buffer))) yield chunk;
    // 还没交出的缓冲工具调用同样算内容（它要到 finish 才会变成 chunk）。
    for (const chunk of assembler.endOfStream(sawContent || assembler.hasBufferedToolCall)) yield chunk;
  } finally {
    // 尽力而为：不等取消完成（`runStream` 的超时/中止路径正是靠这一点不被拖住）。
    void reader.cancel().catch(() => {});
  }
}
