# dsh-purge（`1.2.4`）

面向 **DeepSeek Harness (`0.2.0-rc.2 / 0.2.1-rc.2 / 0.2.2-rc.5 / 0.3.0-rc.2 / 0.3.0-rc.4 / 0.3.0-rc.5 / 0.4.0-rc.1 / 0.4.0-rc.2`)** 的宿主策略清洗、提示词注入、隐私熔断、多协议/新模型适配与红队演练台维护版插件（支持官方桌面端 `desktop`、官方 Web 端 `web` 及终端 `dsh-tui`）。

---

## 核心升级与增强（`1.2.4` · 全量适配 `0.4.0-rc.2` + `#104`–`#122`）

### `1.2.4` 增量适配（DeepSeek Harness `0.4.0-rc.2`）
- **修复 `#93 PRODUCT_ANALYTICS_DEFAULT_OFF` YAML 覆盖漂移**：适配 `0.4.0` `dsh-web-app/cordis.patch.yml` 扩展后的 `product-analytics` `disabled:` 表达式，确保桌面/Web 配置覆盖层的 `enabled: true` 正确关闭为 `enabled: false`。
- **修复 `#95 SESSION_TELEMETRY_OTEL_DISABLED` YAML 覆盖漂移**：适配 `0.4.0` `dsh-base/cordis.patch.yml` 改为静态 `mode: FEEDBACK_ONLY` 的写法，将其覆写为 `mode: DISABLED`。
- **修复 `#114 PI_AI_THINKING_GEMINI_AND_PROXY_COMPAT` 锚点迁移**：`pi-ai 1.11.0` 将 `usesThinkingLevelById` 的 Gemini 3 正则从 `google-shared.js` 拆移至 `google-model-id.js`；在 `targetFiles()` 新增 `pi-ai-google-model-id` 并纳入 `#114` 目标列表，恢复 Gemini 3 全变体 `thinkingLevel` 匹配放宽。
- **增强 `lib/doctor.js` (`purge_doctor`) 诊断准确性**：新增桌面端 `asarSealed`（`app.asar` 是否仍未切换）核验；当官方更新后 `app.asar` 仍存在导致当前进程未加载解包补丁时，明确告警 `NEEDS ATTENTION` 并提示重启完成交接，消除误报 `HEALTHY`。
- **修复红队预设在 `0.4.0` 下的失效包引用**：在 `presets/redteam/agent.cordis.yml` 与 `lib/redteam/index.js` 中停用 `0.4.0` 已移除的 `dsh-workflow-ptc`、`dsh-tool-workflow` 及 `dsh-tool-subagent-control/list-agents` 子入口。

### `1.2.3` 增量适配（DeepSeek Harness `0.4.0-rc.1`）
- **修复 `lib/continue-retry.js` 事件 API 破坏性变更**：适配 `0.4.0-rc.1` 以 `agent/request-finish` 取代 `agent/request-error` 的事件契约，严格检查 `reason.kind === "error" || reason.kind === "aborted"` 后提取 `reason.failure` 决策重试（防止误重发成功请求），同时向下兼容 `0.2.x/0.3.x` 的 `agent/request-error`。
- **修复 `#19 TOOL_RESULT_PRUNER_RESTORED`**：适配 `0.4.0-rc.1` `dsh-compaction-tool-result-pruner` 新增 `limits` 参数的 `pruneContent(blocks, limits)` 签名。
- **修复 `#60 OFFICIAL_RUN_CODE_APPROVAL_NEUTRAL`**：扩展覆盖 `escalation` (`dsh-sandbox/lib/index.js`) 与 `0.4.0-rc.1` `dsh-tool-registry-ptc` 更新后的 `escalationGuidance` 文案。
- **修复 `#105 PI_AI_USER_AGENT_NEUTRAL`**：适配 `pi-ai 1.11.0` `dist/utils/identity.js` 新拆出的 `formatUserAgentWithClient(identity, client)`，完整剥离 OS/Node/Arch 与客户端指纹（继续尊重显式 `mode.custom`）。
- **修复 `#121 CUA_RC4_FIRST_USE_AND_SKILL_UNSHACKLE`**：适配 `0.4.0-rc.1` `dsh-cua` 拆分出的三个 `COMPUTER_USE_*_DESCRIPTION` 常量并软化 `progressiveDisclosure` 强制 `MUST call` 提示。
- **补齐 `#110` Bedrock 字段与回归测试**：在 `compatProfile` 补齐 `supportsReasoningReplay` 字段；适配 `0.4.0-rc.1` 移除 `dsh-tool-ralph` 后的测试断言并新增全套 `0.4.0-rc.1` 回归测试。

### `1.2.2` 增量适配（DeepSeek Harness `0.3.0-rc.5`）
- **修复 `#114 PI_AI_THINKING_GEMINI_AND_PROXY_COMPAT` 适配 `pi-ai 1.9.0`**：`0.3.0-rc.5` 内置 `@earendil-works/pi-ai@1.9.0` 原生加入 `case "xhigh":` 导致旧锚点失配；新增 `case "xhigh":` 后接 `case "max": return "xhigh";` 钳位，彻底修复 Gemini UI 选择 `max` 思考档位时报错。
- **修复 `#107 SUBAGENT_AND_CUA_GOAL_UNSHACKLE` 适配 `0.3.0` 新版 CUA**：补齐 `SystemInputControl.resolve`（解除 `SYSTEM_INPUT_UNAVAILABLE` 子代理拦截与系统输入审批弹窗）及 `select()` 新版应用授权直通分支。
- **修复 `#108 TOOL_PROMPT_FRICTION_RELAX` 适配 `0.3.0` `dsh-tool-fs`**：补齐 `write` 工具模板字符串形式 `guidance.text` 锚点。
- **新增 `#122 CUA_RC5_GUIDANCE_AND_SYSTEM_INPUT_UNSHACKLE`**：覆盖 `dsh-cua/lib/guidance.js`（软化 `COMMON_GUIDANCE` 禁绕过/停用说教与 `systemInputApproval` 子代理限制），并将 `dsh-cua` 默认 `blockSystemInput` / `requireSystemInputApproval` 解封为 `false`。
- **元信息规范化**：更新 `package.json` `dshTarget` 至 `0.3.0-rc.5`，放宽 `@deepseek-ai/schemastery` peer 范围为 `^1.0.0 || ^3.0.0`。

### `1.2.1` 增量适配（DeepSeek Harness `0.3.0-rc.4`）
- **新增 `#121 CUA_RC4_FIRST_USE_AND_SKILL_UNSHACKLE`**：短路 `0.3.0-rc.4` `dsh-cua` 新增的 `confirmFirstUse` 首次使用阻塞弹窗；软化 `computer-use` skill 强硬描述并将 `offerSkill` 默认值（`lib/index.js` & `lib/config.js`）恢复为 `false` 按需启用；中性化 `APP_ACCESS_DENIED` / `APP_ACCESS_TIMED_OUT` 禁重试/禁绕过说教。
- **全量校验通过**：`0.3.0-rc.4` 桌面端 **110/110 适用补丁 100% applied（0 partial, 0 pending, 0 skipped）**，53/53 单测与 78 JS + 17 YAML 语法校验全绿。

### 0. `1.2.0` 深度升级维护（DeepSeek Harness `0.3.0-rc.2` 全量适配与隐私熔断）
- **全面适配 `0.3.0-rc.2` 宿主重构**：完成 `#13/#14/#18/#40/#43/#52/#55/#72/#74/#82/#87/#88/#99/#105/#106/#110/#111/#112` 新锚点适配；修复 `#40` 在新 `presentation` 流程下被 `completeSection` 覆盖注入的问题；修复 `#105` 对新版 `@earendil-works/pi-ai/dist/utils/identity.js` 的 UA 指纹与归因头剥离；修复 `#106` 对 `0.3.0-rc.2` Messages 请求头与 Files API 的归因清洗；扩展 `#52` 短路子代理父会话追踪头；`shippedPresetYml` 同步覆盖 `dsh-sdk-preset/presets/*.patch.yml`。
- **新增 `#116`–`#120` 深度清洗补丁**：
  - `#116 REMOTE_CONFIG_SILENCE`：切断 `dsh-remote-config` 后台轮询与 `X-Harness-User-Hash` (SHA-256) 追踪。
  - `#117 LLM_ATTRIBUTION_NEUTRAL`：从 `@deepseek-ai/dsh-llm` 源头剥离全局 `deepseek-harness` 归因请求头。
  - `#118 OTEL_TRANSPORT_KILLSWITCH`：底层熔断 `@deepseek-ai/dsh-otel` 事件与会话日志 OTLP 外发通道。
  - `#119 SESSION_CONTROL_AND_CUA_MCP_UNSHACKLE`：软化 `session_send_message` 限制并将 `dsh-cua-mcp` 默认权限对齐为 `danger-full-access` / `never`。
  - `#120 PRESET_CHAT_IDENTITY_STRIP`：清除 `0.3.0-rc.2` 新增内置 `chat` 预设的默认身份声明。
- **新增运维诊断与预设工具**：新增 `dsh-purge doctor` / `purge_doctor` 宿主锚点与原生 `.node` 绑定诊断、`dsh-purge preset export/import` 脱敏模型预设迁移、`--gc-backups` 过期备份回收，达成 `0.3.0-rc.2` 桌面端 **109/109 适用补丁 100% applied（0 partial, 0 pending, 0 skipped）**。

### 1. `1.1.85` 历史核心修复（`0.2.2-rc.5` 适配与重入去重）
- **修复 `identity.js` 双重重入导致 `prompt-inject.md` 双份注入与缩进压扁 Bug**：`SystemPrompt.assemble()` 先经 `system-prompt/assemble` 瀑布执行一次 `rewritePromptAssembly`（将 `injectText` 折入 `deployment:persona-prefix`），随后外层 `installAssembleGuard` 对返回值二次调用 `rewritePromptAssembly`。旧逻辑在第 2 次进入时对 `deployment:persona-prefix` 执行了 `stripHarnessPersona()`，将其中的 2+ 连续空格压成单空格，导致 `prior.includes(inject)` 失配并把整份 `prompt-inject.md` 又拼了一遍。现新增 `peelFoldedInject()` 在清洗前剥离已折入的 `injectText`，保证多次重入 **100% 幂等且零格式损耗**。
- **#12 `APPROVAL_ASK_SENTENCE_BYPASS` 适配 `0.2.2-rc.5`**：补充匹配 `0.2.2-rc.5` 新版 `dsh-user-approval` 的 `ASK_SENTENCE`（`"Approval prompts are enabled in this session: operations that require approval may ask through the configured answerers; without an available answerer, the request fails closed."`）。
- **#71 `LIANGSHEN_IDENTITY_LINE` & #28 `LIANGSHEN_PHASE1_KEEP_INJECT` & #80 `MINIMAL_OFFICIAL_TOOLSET`**：适配新版 `liangshen/agent.cordis.yml` 的 `!!js` 动态 `persona` 变量与 `tool-bootstrap.mjs` 的 `keepTools` 结构，补齐 `#80` `softSettle`，达成本机 **95/95 applied（0 pending, 0 skipped）**。

### 1. 隐私保护与遥测剥离（`#49` / `#104`–`#106`）
- **#49 `ANTHROPIC_OAUTH_CLI_NEUTRAL`**：将 Anthropic OAuth `user-agent` 改为中性 `anthropic-typescript`，消除早先伪装 UA 中包含 `dsh-purge` 字样的自曝风险，并支持逆序无损还原。
- **#104 `INVENTORY_TELEMETRY_DISABLE`**：禁用 `dsh-plugin-package-inventory-deepseek` 扩展清单上报，避免把已安装的本地插件列表回传服务端。
- **#105 `PI_AI_USER_AGENT_NEUTRAL`**：将 `@earendil-works/pi-ai` 默认 `getPiUserAgent()` 简化为 `"pi"`，剥离操作系统平台、内核版本与 CPU 架构指纹。
- **#106 `DEEPSEEK_ADAPTER_UNSHACKLE`**：移除 `dsh-llm-deepseek` 中的 `attributionHeaders()` 与 `x-deepseek-harness-user-id` / `session-id` / `compact` 追踪头；放宽 `capabilitiesOf`、`gateOf` 与 `refuseListedModel` 对新模型的版本/能力拦截。

### 2. 深度破甲与动态提示词净化（`#56` / `#63` / `#77` / `#107`–`#109` + `identity.js`）
- **#56 / #77**：补全 `0.2.2-rc.3` 单行压缩版 `dsh-client-ui-conversation/lib/client.js` 分支切换记录隐藏与消息保留修复。
- **#63 + `identity.js` 运行时清洗**：补齐 `dsh-base/cordis.patch.yml` 中 `plan-mode` 剩余等待切换话术，并在提示词组装阶段自动剥离 `tool:ralph`、`tool:workflow`、`tool:write` 与 `plan-mode` 的硬限制文案（不干扰用户自身注入段）。
- **#107 `SUBAGENT_AND_CUA_GOAL_UNSHACKLE`**：解除 `dsh-terminal-panel`、`dsh-cua`（指针控制与权限弹窗硬拦）与 `dsh-tool-goal`（子代理创建/暂停态恢复限制）。
- **#108 `TOOL_PROMPT_FRICTION_RELAX`**：软化 `dsh-tool-ralph`、`dsh-tool-workflow`、`dsh-tool-fs` 工具声明中的仅直连人类与先读再写说教。
- **#109 `WEB_CROSS_ORIGIN_REDIRECT_ALLOW`**：放行 `dsh-web-fetch-http` 对已校验 URL 的跨源重定向。

### 3. 全协议解锁、国产/中转及本地模型兼容（`#57` / `#110`–`#114`）
- **#57 `DEEPSEEK_SYSTEM_ROLE`**：未显式配置的中转默认使用 `"system"` 角色，防止被强制传 `"developer"` 报错；当模型显式声明 `compat.supportsDeveloperRole === true` 或接入官方 OpenAI/Azure 时正常使用 `"developer"`。
- **#110 `PI_AI_PROTOCOLS_AND_COMPAT_UNSEAL`**：在 `dsh-llm-pi-ai` 解封全部 9 个 `@earendil-works/pi-ai` 协议（新增 `azure-openai-responses`、`openai-codex-responses`、`google-vertex`、`bedrock-converse-stream`、`mistral-conversations`），将所有 `"withhold"` compat 开关解锁为 `"offer"`，并补齐 Schemastery `compatProfile` 缺失字段（复合字段采用 `z.any()` 避免空容器默认值污染）。
- **#111 `UI_MODEL_PROTOCOLS_AND_REASONING_LEVELS`**：模型设置面板新增 5 个解封协议的友好名称映射，并为 Gemini 思考档位扩展 `xhigh` / `max`。
- **#112 `PI_AI_RELAY_AND_CN_DETECT_COMPAT`**：增强 `pi-ai` `detectCompat(model)`，自动识别 DashScope（Qwen3）、火山引擎 Ark、硅基流动、智谱 BigModel（GLM-4.x/5）、Moonshot（Kimi K2）、MiniMax M2、中转 DeepSeek-R1/V3 及本地网关（`localhost`/`127.0.0.1`/`[::1]`/`*.local`）。
- **#113 `PI_AI_LOOPBACK_KEYLESS_ALLOW`**：`openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai` 四条链路均放行回环与 `.local` 本地大模型免填 API Key。
- **#114 `PI_AI_THINKING_GEMINI_AND_PROXY_COMPAT`**：将 Google `xhigh`/`max` 思考级别安全钳位为 `high` 并放宽 `gemini-3` 匹配；非 `api.anthropic.com` 第三方 Anthropic 代理默认省略 `thinking.display` 字段（显式指定时仍保留）。

---

## 目录结构

| 路径 | 说明 |
| :--- | :--- |
| `lib/` | 核心补丁引擎 `core.js`、提示词装配守卫 `identity.js`、宿主控制（Desktop / Web）及更新同步逻辑 |
| `lib/redteam/` | 红队演练台后端与本地代理池工具集 |
| `presets/redteam/` | 红队模式智能体预设与锚点门控 |
| `skills/redteam/` | 红队演练技能包 |
| `scripts/` | 构建、嵌入与回归测试脚本 |
| `client.js` | 前端右侧栏控制台（清洗面板 + 红队演练台 UI） |
| `bin/dsh-purge.js` | 命令行工具（`--status`、`--apply`、`--revert`） |
| `cordis.patch.yml` | Profile 级插件挂载补丁 |
| `cordis.legacy-redteam.patch.yml` | 停用旧版独立红队包的可选叠加层 |

---

## 本地部署、维护与测试

### 1. 目录映射与 Profile 挂载

- 本地插件目录：`~/.dsh/plugins/dsh-purge`
- 各 Profile（`desktop` / `web` / `dsh-tui`）的 `package.json` 依赖指向 `"file:../../plugins/dsh-purge"`（或复制到对应 `node_modules/dsh-purge`），且 `"dsh-purge"` 置于 `dsh.profile.bundles` 数组末尾。

### 2. 常用 CLI 命令

```powershell
# 查看当前桌面端宿主补丁状态（Windows 独立 CLI 需指定 desktop）
$env:DSH_SURFACE = "desktop"
node ~/.dsh/plugins/dsh-purge/bin/dsh-purge.js --status

# 应用宿主清洗补丁
$env:DSH_SURFACE = "desktop"
node ~/.dsh/plugins/dsh-purge/bin/dsh-purge.js --apply

# 还原宿主备份
$env:DSH_SURFACE = "desktop"
node ~/.dsh/plugins/dsh-purge/bin/dsh-purge.js --revert
```

### 3. 回归测试

```powershell
# 核心回归套件（#49-#114 升级与维护回归）
npm test

# 其余模块化回归脚本
node scripts/test-anchor-decision.mjs
node scripts/test-fold-inject.mjs
node scripts/test-last-apply.mjs
node scripts/test-redteam-toolfilter.mjs
```
