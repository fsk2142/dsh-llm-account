# 厂商适配：端点事实、认证与配额

三家网关（`commandcode`、`dsh-opencode-go`、`opendesign`）的**实测事实**与已知限制。
这里记的是「厂商实际怎么回」，不是「我们希望它怎么回」—— 每条都标注了证据来源。
改适配器之前先读这里，能省掉大量重复探测。

---

## 厂商事实（实现依据）

> **来源**：2026-10-18 OpenDesign 接入时的实测调研，之后各家陆续补充。
> 施工单的分步指令（新文件清单、注册点 diff、测试清单、验收步骤）已于 2026-12-01 删除 ——
> 那些工作在当年就完成了，留着只会让人误以为还要照着做。**本节只保留仍然成立的厂商事实。**

推理（runtime key，`Authorization: Bearer <key>`）：

- `GET  https://amr-link.open-design.ai/v1/models`（OpenAI 形状：`{object:"list",data:[{id,...}]}`）
- `POST https://amr-link.open-design.ai/v1/chat/completions`（OpenAI Chat Completions + SSE；工具调用同 OpenAI 形状）
- 401 = 登录过期；**402 = 上游拒绝（不是密钥过期）**，不要归因成密钥失效。

额度/账单（control key，同一 Bearer 头）：

- `GET https://amr-api.open-design.ai/api/v1/wallet/balance` → `{ balanceUsd }`（也可能包一层 `data`）
- `GET https://amr-api.open-design.ai/api/v1/billing/summary` → `{ membershipTier, subscriptionStatus, subscriptionCurrentPeriodEnd, subscriptionCancelAtPeriodEnd, creditsPerUsd }`

周期额度（Coding Plan，可选）：本机 `vela` CLI

- `vela billing preflight --workspace-id <id> --format json` →
  `{ workspaceId, codingPlan:{eligible?:boolean, windows:[{ usedCredits, limitCredits, remainingCredits, durationSeconds, resetsAt }]} }`
- 只在该账号配置了 `workspaceId` 且本机能解析到 vela 时查询；失败只记 `failures`，不拖垮整体，绝不倒成 0。

本机登录产物：`~/.amr/config.json` → `profiles.<slot>`（默认 `prod`）=
`{ controlKey, runtimeKey, apiUrl, linkUrl, user:{id,email,name,plan} }`。只读导入，**绝不改写该文件**。

网页登录 = 设备授权（浏览器批准），由官方 `vela login` 完成：

- stdout 先出现 `Open this URL to continue:` 下一行是网址（形如 `https://<host>/cli/activate?deviceId=...`），随后 `Code: XXXX`；
- 浏览器批准后 vela 退出 0 并写入 `~/.amr/config.json`（还会打印 `Login successful for <email>.`）。

vela 解析顺序（用于登录）：环境变量 `VELA_BIN` → 桌面端内置
`%LOCALAPPDATA%\Programs\Open Design\resources\open-design\bin\vela.exe` → PATH 上的 `vela.exe` / `vela`。
都找不到 → 登录失败 reason `vela-missing`（文案提示：装 Open Design 桌面端，或 `npm i -g @powerformer/vela-cli`）。

参考实现（只读参考，不要整段抄）：社区插件 `ezdemo/opencode-opendesign-auth`（只做导入）、
`AstroQore/opendesign2api`（读 `profiles.prod.runtimeKey`/`linkUrl`）。

---

## 命名与全局决定

| 项 | 取值 | 现在在哪 |
| --- | --- | --- |
| provider route id（`VendorId`） | `"opendesign"` | `src/core/adapter.ts` 的 `VendorId` |
| 设置命名空间 | `"llm-opendesign"` | `src/vendors/opendesign/index.ts` |
| settings 行候选 | `["opendesign", "llm-opendesign"]`（行 id 在前） | 同上 `SETTINGS_ROWS` |
| 默认 runtime 凭据引用 | `OPENDESIGN_API_KEY` | `opendesign/accounts.ts` 的 `OPENDESIGN_DEFAULT_REF` |
| 默认 control 凭据引用 | `OPENDESIGN_CONTROL_KEY`（账号自带 `controlKeyEnv` 时以账号为准） | 同上 `OPENDESIGN_DEFAULT_CONTROL_REF` |
| host 入口 | `src/vendors/opendesign/index.ts` → `lib/opendesign.js` | `tsdown.config.ts` 的 entry |
| 客户端 tab order | `30`（commandcode 12 / opencode 20 之后） | `src/client/shell.ts` 的 `VENDORS` |
| 中文名 | `Open Design` | `src/client/copy.ts` 的 `vendor.opendesign` |

推理基地址默认 `https://amr-link.open-design.ai/v1`；额度基地址默认 `https://amr-api.open-design.ai/api/v1`。
两者都在 `opendesign/index.ts` 的 `Config` 里可覆盖（`baseURL` / `walletBase`），改成别的值之前先确认上游仍兼容 OpenAI 形状。

---

## 新增一家厂商时要改的地方

> 这不是待办清单，是**结构说明** —— 下次真加第四家时照着走一遍即可。
> 本节原来的「按依赖顺序新建 8 个文件」与「注册点逐行 diff」两种写法都太啰嗦，已合并。

**新建目录** `src/vendors/<vendor>/`，八个文件，顺序不能乱（后面的依赖前面的）：
`failures.ts`（错误→`FailureKind`）→ `protocol.ts`（端点常量 + 请求体 + SSE 解码）→
`catalog.ts`（目录 + 可见性过滤）→ `accounts.ts`（账号端口，写意图→提交→settle）→
`quota.ts`（额度端口，缺失不倒 0）→ `login.ts`（登录端口，依赖全注入便于离线单测）→
`adapter.ts`（`LlmAdapter` + 目录能力）→ `index.ts`（一行装配，顺序照抄相邻那家）。

**注册点**（漏一处就静默失效，逐条核对）：

1. `src/core/adapter.ts` 的 `VendorId`；
2. `src/client/usage-contract.ts` 的 `VENDOR_IDS`（wire 白名单，漏了就 boundary violation）；
3. `src/client/shell.ts` 的 `VENDORS`（卡片字段必须是 Config 里真实存在且 volatile 的）；
4. `src/client/copy.ts` 的 `CopyKey` + `COPY.zh` + `COPY.en`（新文案三处都要）；
5. `tsdown.config.ts` 的 `entry`；
6. `package.json` 的 `exports`；
7. 本仓库的 `cordis.patch.yml`（insert 行用**子路径** `dsh-llm-account/<vendor>`，
   不能让 boot-graph 扫描出第二个 client source）。

**测试**：装配冒烟 + 登录状态机（假 spawn/假时钟）+ 额度（假 fetch，形状不认识 → failures）。
既有断言同步：`registry`（ns 列表）、`boot-graph`（行 id 列表，且「唯一可见行 = opencode-go」必须保持）、
`build.test.ts` 的 `HOST_BUNDLES`（逐文件裸导入精确集合）、`usage-contract`（新 id 通过 `parseVendorId`）、
`assembly`（新增路由）、`fuzz`（新纯函数加进属性测试）。

---

## 纪律（改这个仓库时一直适用）

- 额度三态：缺失 / 真的是 0 / 不限，**绝不造 0**；有单位必须带；`failures` 用人话。
- 界面文案一律中文进 `copy.ts`（en 同键）；原始诊断文本留在 `data-*` 属性，界面显示人话。
- 卡片 = 纯 props → 元素树（无 Hook、无内部状态）。
- 所有新代码风格跟随相邻文件（注释中文、命名同款）。
- 构建与测试用 `pnpm build` / `pnpm typecheck` / `pnpm test`（**不要**直接调 `node_modules/.bin/*`：
  仓库不再常备 `node_modules`，删掉后这些路径不存在）。

---

## 模型额度展示（2026-10-21）

需求：每个模型上显示额度信息，且按订阅套餐获取，不要把不是
本套餐可用的模型也放到模型中」。实现落在 `src/core/model-quota-table.ts`。

**数据全部来自官网 HTML（没有 API）；opendesign 那一行于 2026-11-08 重新抓取**：

| 厂商 | 页面 | 覆盖 |
|---|---|---|
| commandcode | `commandcode.ai/docs/plans/goat` 的 `Monthly credits` 列 | 60 个模型（GOAT） |
| commandcode | `commandcode.ai/pricing` 的 `Usage` 表 | 7 个模型 × 5 档 |
| opendesign | `open-design.ai/pricing` 的 `Design Plan usage` 表 | 14 个模型 × Go/Go Plus/Go Pro/Go Max |
| opencode | `opencode.ai/go` 的 `Monthly usage` 列 | 15 个模型 × Go/Go Plus |

**为什么不能用「套餐总额 × 百分比」算**：GOAT（$70/月）里 Ling 3.1 Flash 的额度是
$100（比总额还高）、Claude Sonnet 5.5 只有 $10 —— 官方按模型计价折算，不是固定比例。

**套餐可用模型过滤**（`COMMANDCODE_PLAN_MODELS`）：官方 `docs/plans/goat` 写着
「Every model below is included on the GOAT plan」，71 个唯一模型；同页
「The rest of the premium lineup needs Pro or Max」说明 Claude Opus 等在 GOAT 下不可用。
网关的 `/provider/v1/models` 返回的是全站目录（98 个），所以过滤只能在客户端做。

**三态语义**（`modelAvailableIn`）：`true` 可用 / `false` **明确不可用**（隐藏）/
`undefined` 没有官方清单（照常显示）。第三态是刻意的：没有依据就藏模型会让用户
以为插件坏了。目前只有 Command Code 的 GOAT 有完整清单。

**模型名归一化**（`normalizeModelKey`）要剥掉官方展示名里的标注后缀
（`(latest)` / `(exp)` / `(preview)`）与目录侧的 `-exp` / `-latest`：官方写
`DeepSeek V4.1 Flash (latest)`，目录 id 是 `deepseek-v4.1-flash`，不剥就永远匹配不上。

**套餐来源的坑（opendesign）**：`billing/summary` 与 `vela billing summary` **都回 403**，
所以套餐名改为在摘要为空时回退到 `billing preflight` 的 `codingPlan.tier`
（实测稳定给 `"go"`，且这份数据本来每次都在读）。注意 `eligible: false` 时不信 tier。
另外 `workspace-snapshot` 的 `billingState: "free"` 只描述钱包计费范围，
**不代表没有订阅** —— 用户实际是 Go 月付、钱包另有 $1 余额，两者并存。

---

## 窗口上限的口径（2026-10-22 定案）

**上限一律采信官方公布的美元值，不按接口字段换算。**

早先的实现把 `/billing/summary` 返回的 `creditsPerUsd`（实测 10000）当作换算率，
于是 Go 套餐的周窗口（`limitCredits = 150000`）显示成 **$15**，而官方
`zh/model-credits` 页明确写的是 **$30**。差了一倍。

问题在于：同一个界面上月度窗口是对的（$120，来自硬编码表），只有 5 小时与周窗口
是错的（$5 / $15，来自换算）——「一对一错」这个对比才是定位病因的关键。

现在的口径：

| 项 | 来源 | 说明 |
| --- | --- | --- |
| `cap`（上限） | `WINDOW_CAP_USD` 硬编码表 | 官方文档原文，Go: 周 $30 / 5 小时 $10 |
| `used`（已用） | `usedCredits ÷ (limitCredits ÷ cap)` | 官方不公布已用金额，只能按比率折 |
| 换算率 | 由上面两者相除得出 | **不再**采信 `creditsPerUsd` |

这样 `used` 与 `cap` 用的是同一个比率，不会出现「已用 $5.28 / 共 $30」这种两个
不同换算率拼出来的读数。

**注意**：接口的 `creditsPerUsd: 10000` 仍然存在于响应里，但它与官方文档不符，
不要再用它做上限换算。它只在完全拿不到官方上限时作为最后的回落。

### 月度窗口已移除（2026-10-23）

上面提到的那个「月度 $120（来自硬编码表）」后来被**整个删掉**了。原因：

1. 这家厂商的 `billing preflight` **只发五小时与每周两档**，从来没有月度窗口；
2. 那个 $120 是本地 `MONTHLY_MAX_USD` 表里的数，厂商从没在接口里说过；
3. 它的 `used` 用本机台账填，**只含这一台机器** —— 其他设备的用量不在里面。

三者凑成一根进度条，看起来像「账户月度总额度」，实际是「本地编的上限 + 本机用量」。
拿它在另一台设备上判断余额会出错，所以去掉。

现在只发布厂商真实返回的窗口。**另外两家不受影响**：

| 网关 | 月度窗口来源 |
| --- | --- |
| OpenCode Go | 厂商 API 的 `usage.monthly` 字段（真实） |
| Command Code | `billing/credits` 的 `monthlyCredits` 余额派生（真实） |
| Open Design | **不存在，不再合成** |

套餐行还会显示一个「每月 $X」—— 那来自 `/billing/summary` 的 `subscriptionCreditsUsd`，
是厂商真实数据（**会随厂商调价自动变**，所以本文档不写死这个数字），与本地产的窗口不同。

**厂商 → 表的映射**改用显式枚举（`quotaTableOf` / `planModelsOf`），
不再用 `vendor.includes(...)` 的子串匹配 —— `opendesign` 与 `opencode` 共享
`openc` 前缀，靠顺序侥幸正确太脆，认错表会静默显示另一家的额度。

---

## 登录成功的判据（2026-10-22 定案）

`~/.amr/config.json` 是 vela 的**固定槽位**文件：不管登录哪个账号，都写
`profiles.prod`。这个事实决定了「怎么判断一次登录成功了」，而且踩过两次坑。

### 判据必须同时满足三条

| 条件 | 为什么 |
| --- | --- |
| 文件内容与**登录前的基线不同** | 固定槽位意味着登录前就有上一个账号的内容；只看「文件存在且能解析」会把旧账号重新存一遍并谎报成功 |
| 内容能解析成 profile | 半截写入不算成功 |
| 或：内容没变但**子进程正常退出（code === 0）** | 重复登录**同一个**账号时，vela 可能写回完全相同的 profile（密钥没刷新）—— 那时「内容没变」不代表没登录 |

### 两次真实故障都在这里

| 版本 | 症状 | 根因 |
| --- | --- | --- |
| v0.8.3 及之前 | 登录第二个账号 → 界面说成功，账号列表没变 | 只判「文件存在且能解析」，读到的是**第一个账号**的旧内容 |
| v0.8.4 | 重复登录同一账号 → 报「没有登录」 | 改成只判「内容不同」，但重复登录时内容真的可能相同 |

**定案的组合判据**：

| 内容 vs 基线 | 子进程 | 结论 |
| --- | --- | --- |
| 不同 | 任意 | 成功（本次写入了新内容） |
| 相同 | 已退出且 code=0 | **成功**（重复登录，同一份内容） |
| 相同 | 已退出但 code≠0 | 失败（异常退出，文件里是旧账号） |
| 相同 | 未退出 | 继续等（还没批准） |

### 对「导入本机登录」的影响

`vela` 不在本机时，`#importWithoutVela` 会直接读那个文件导入。它只能导入
**最后登录过**的那个账号 —— 这是固定槽位的限制，不是我们的 bug。添加第二个账号
必须走网页登录（设备授权）。

### 一次导入 vs 持续读取

登录产物只在**登录时**一次性导入成普通凭据（`DSH_LLM_ACCOUNT_OPENDESIGN_*`），
之后**发请求不再读那个文件**。这条由 `tests/vendors/opendesign-two-accounts.test.ts`
里的源码契约断言守着（`adapter.ts` 里不得出现 `.amr/config.json`）。

否则 vela 覆盖固定槽位后，两个账号会退化成「都用最后一个登录的」。

### 模型键别名与档位回退（2026-11-08 补记）

这两处都是「归一化解决不了、只能显式登记」的地方。**看起来像冗余代码，实际删了就有模型显示「未知」**，所以写在这里。

**1. 模型键别名**（`OPENDESIGN_ID_ALIASES`）：官方表写 `GLM-5.3 Flash-X`，网关模型 id 是
`glm-5.3-flashx` —— 归一化后是 `glm 5.3 flash x` 与 `glm 5.3 flashx`，差一个空格，查不到。
别名表只登记**确实指同一个模型**的写法，**不做模糊匹配**：忽略空格会把
`glm-5.3-flash`（$60）与 `glm-5.3-flashx`（$30）合并，于是其中一个显示对方的额度。
错数字比没有数字更糟，这是这张表的一贯纪律。

同时 `aliased()` **不复写已存在的键**：哪天官方真的同时列出这两个模型，必须让官方数据赢。

**2. 档位回退**（`PLAN_KEY_FALLBACK`）：`planKeyOf` 的输入是厂商原样给的字符串
（`membershipTier` 或 `codingPlan.tier`），我们规定不了它的格式。官方列头是
`Go Plus` / `Go Pro` / `Go Max`，而 Open Design 表里的桶叫 `plus` / `pro` / `max`，
OpenCode 的桶却叫 `goplus`。所以同一个 `planKeyOf` 输出在一张表里对得上、在另一张里对不上。
回退是**先按原键查、查不到才回退**，所以表里真有同名桶时永远用那个桶（OpenCode 不受影响）。

两条都是「整列数据消失」级别的问题：认不出档位 → 该档用户的**每一个模型**都显示「未知」。
