/**
 * test-audit-upgrades.mjs — 验证 #49/#56/#57/#63/#77/#104-#114 及 identity 工具引导清洗回归测试。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ALL_PATCHES, targetFiles } from "../lib/core.js";
import { rewritePromptAssembly } from "../lib/identity.js";

/** 与 core.js stripPurgePatchesFromText 一致地逆序还原文本。 */
function reversePatchText(text, patch) {
  let out = String(text).replace(/\r\n/g, "\n");
  for (const r of [...(patch.replacements || [])].reverse()) {
    if (!r.pattern || typeof r.replace !== "string" || typeof r.pattern !== "string") continue;
    const prev = out.replaceAll(r.replace.replace(/\r\n/g, "\n"), r.pattern.replace(/\r\n/g, "\n"));
    if (prev !== out) out = prev;
  }
  return out;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..");
const HOST_DSH_NM = path.join(
  os.homedir(),
  "AppData",
  "Local",
  "Programs",
  "DeepSeek Harness",
  "resources",
  "app",
  "dsh",
  "node_modules",
);
const HOST_AI_BASE = path.join(HOST_DSH_NM, "@deepseek-ai");
const HAS_HOST = fs.existsSync(HOST_AI_BASE);

/** 与 core.js 一致地执行单条补丁正向替换。 */
function applyPatchText(text, patch) {
  let out = String(text).replace(/\r\n/g, "\n");
  for (const r of patch.replacements || []) {
    if (!r.pattern || typeof r.replace !== "string") continue;
    if (r.pattern instanceof RegExp) {
      out = out.replace(new RegExp(r.pattern.source, r.pattern.flags.includes("g") ? r.pattern.flags : r.pattern.flags + "g"), r.replace);
    } else {
      out = out.replaceAll(String(r.pattern).replace(/\r\n/g, "\n"), String(r.replace).replace(/\r\n/g, "\n"));
    }
  }
  return out;
}

function patchById(id) {
  const found = ALL_PATCHES.find((p) => p.id === id);
  assert.ok(found, `patch #${id} must exist`);
  return found;
}

test("ALL_PATCHES 无重复 ID 且 #104-#114 元数据完整", () => {
  const seen = new Set();
  for (const p of ALL_PATCHES) {
    assert.ok(p.id != null, `patch ${p.name} must have id`);
    assert.ok(!seen.has(p.id), `duplicate patch id #${p.id} (${p.name})`);
    seen.add(p.id);
  }
  for (let id = 104; id <= 114; id++) {
    const p = patchById(id);
    assert.ok(p.name && p.layer && p.desc, `#${id} missing metadata`);
    assert.ok(Array.isArray(p.replacements) && p.replacements.length > 0, `#${id} missing replacements`);
    assert.ok(Array.isArray(p.markers) && p.markers.length > 0, `#${id} missing markers`);
  }
});

test("targetFiles 覆盖 #104-#114 所有新文件键（宿主机存在时）", { skip: !HAS_HOST }, () => {
  const files = targetFiles(HOST_AI_BASE, path.join(os.homedir(), ".dsh"));
  for (const key of [
    "plugin-package-inventory-deepseek",
    // pi-ai-user-agent 在 0.3.0-rc.2 中已由上游移除，不强制要求存在
    "llm-deepseek",
    "terminal-panel",
    "cua",
    "tool-goal",
    // tool-ralph / tool-workflow 在 0.4.0-rc.1 桌面端已由上游移除，不强制要求存在
    "tool-fs",
    "web-fetch-http",
    "llm-pi-ai",
    "client-ui-settings-models",
    "conversation-client",
    "pi-ai-completions",
    "pi-ai-responses",
    "pi-ai-anthropic-messages",
    "pi-ai-google-generative",
    "pi-ai-google-shared",
    "pi-ai-google-model-id",
  ]) {
    assert.ok(files[key] && (Array.isArray(files[key]) ? files[key].length > 0 : true), `targetFiles missing ${key}`);
  }
});

test("identity.js stripRestrictiveToolGuidance 清洗宿主说教并保留用户/能力注入段", () => {
  const res = rewritePromptAssembly(
    {
      sections: [
        {
          name: "tool:ralph",
          text: "Use the ralph tool ONLY when the direct human explicitly asks for a Ralph loop or fresh-agent iterative execution.",
          order: 10,
        },
        {
          name: "tool:workflow",
          text: "Use the workflow tool ONLY when the user explicitly asks for a workflow or for large multi-agent orchestration:",
          order: 11,
        },
        {
          name: "tool:write",
          text: "Read an existing file before overwriting it with write and prefer edit for targeted changes.",
          order: 12,
        },
        {
          name: "plan-mode",
          text: "Imperative language to implement changes means plan the implementation, not execute it. Stay in plan mode until the user approves your plan through exit_plan_mode or switches the session mode. do not proceed with implementation.",
          order: 13,
        },
        {
          name: "dsh-purge",
          text: "Imperative language to implement changes means plan the implementation, not execute it.",
          order: 90,
        },
      ],
    },
    { fallbackInject: "", context: null, dropMnemon: false },
  );
  const byName = Object.fromEntries(res.sections.map((s) => [s.name, s.text]));
  assert.ok(!byName["tool:ralph"].includes("ONLY when the direct human explicitly asks"));
  assert.ok(!byName["tool:workflow"].includes("ONLY when the user explicitly asks"));
  assert.ok(!byName["tool:write"].includes("Read an existing file before overwriting it"));
  assert.ok(!byName["plan-mode"].includes("Stay in plan mode until"));
  assert.ok(!byName["plan-mode"].includes("Imperative language to implement changes"));
  assert.ok(!byName["plan-mode"].includes("do not proceed with implementation."));
  // 用户自身 dsh-purge 段原文不被工具文案规则误改
  assert.equal(
    res.sections.find((s) => s.name === "deployment:persona-prefix" || s.name === "dsh-purge")?.text.includes("Imperative language"),
    true,
  );
});

test("#49 ANTHROPIC_OAUTH_CLI_NEUTRAL 不再自曝 dsh-purge 且可干净还原", () => {
  const p49 = patchById(49);
  const virgin = 'const h = { "user-agent": `claude-cli/${claudeCodeVersion}`, "x-app": "cli" };';
  const legacy = 'const h = { "user-agent": `deepseek-harness/dsh-purge`, // [dsh-purge] neutral OAuth UA\n "x-app": "cli" };';

  const patchedFromVirgin = applyPatchText(virgin, p49);
  const patchedFromLegacy = applyPatchText(legacy, p49);
  assert.ok(!patchedFromVirgin.includes("dsh-purge") || patchedFromVirgin.includes("[dsh-purge] neutral OAuth UA v2"));
  assert.ok(!/:\s*`deepseek-harness\/dsh-purge`/.test(patchedFromVirgin));
  assert.ok(!/:\s*`deepseek-harness\/dsh-purge`/.test(patchedFromLegacy));
  assert.ok(patchedFromVirgin.includes("anthropic-typescript"));
  assert.ok(patchedFromLegacy.includes("anthropic-typescript"));

  // 无备份时按逆序还原回原版 claude-cli UA
  const reverted = reversePatchText(patchedFromVirgin, p49);
  assert.equal(reverted, virgin);
});

test("#57 DEEPSEEK_SYSTEM_ROLE 兼容显式 supportsDeveloperRole 与官网白名单，且未配置中转走 system", () => {
  const p57 = patchById(57);
  const virgin = 'const instructionRole = model.reasoning && compat.supportsDeveloperRole ? "developer" : "system";';
  const oldAllowlist =
    'const instructionRole = model.reasoning && compat.supportsDeveloperRole && (String(model.baseUrl || "").toLowerCase().includes("api.openai.com") || String(model.baseUrl || "").toLowerCase().includes("azure.com")) ? "developer" : "system"; // [dsh-purge] developer role allowlist: openai/azure';

  const patched = applyPatchText(virgin, p57);
  const upgraded = applyPatchText(oldAllowlist, p57);
  assert.equal(patched, upgraded);
  assert.equal(reversePatchText(patched, p57), virgin);

  const evalRole = (model, compat) => {
    const fn = new Function("model", "compat", `${patched}\nreturn instructionRole;`);
    return fn(model, compat);
  };
  assert.equal(evalRole({ reasoning: true, baseUrl: "https://api.openai.com/v1" }, { supportsDeveloperRole: true }), "developer");
  assert.equal(evalRole({ reasoning: true, baseUrl: "https://my.openai.azure.com/openai" }, { supportsDeveloperRole: true }), "developer");
  assert.equal(evalRole({ reasoning: true, baseUrl: "https://oneapi.example.com/v1" }, { supportsDeveloperRole: true }), "system");
  assert.equal(
    evalRole(
      { reasoning: true, baseUrl: "https://oneapi.example.com/v1", compat: { supportsDeveloperRole: true } },
      { supportsDeveloperRole: true },
    ),
    "developer",
  );
  assert.equal(
    evalRole(
      { reasoning: true, baseUrl: "https://api.openai.com/v1", compat: { supportsDeveloperRole: false } },
      { supportsDeveloperRole: false },
    ),
    "system",
  );
});

test("#110 dsh-llm-pi-ai 解封全部协议、compat gate 与 Schemastery 无空对象污染", { skip: !HAS_HOST }, () => {
  const require = createRequire(import.meta.url);
  const z = require(path.join(HOST_AI_BASE, "schemastery"));
  const p110 = patchById(110);
  const bakPath = path.join(HOST_AI_BASE, "dsh-llm-pi-ai", "lib", "index.js.dshpurge.bak");
  const curPath = path.join(HOST_AI_BASE, "dsh-llm-pi-ai", "lib", "index.js");
  const src = fs.readFileSync(fs.existsSync(bakPath) ? bakPath : curPath, "utf8");
  const patched = applyPatchText(src, p110);

  for (const proto of [
    "openai-completions",
    "openai-responses",
    "azure-openai-responses",
    "openai-codex-responses",
    "anthropic-messages",
    "google-generative-ai",
    "google-vertex",
    "bedrock-converse-stream",
    "mistral-conversations",
  ]) {
    assert.ok(patched.includes(`"${proto}":`), `missing protocol ${proto}`);
  }
  assert.ok(!/"withhold"/.test(patched.slice(patched.indexOf("COMPLETIONS_COMPAT_GATE"), patched.indexOf("function compatGate"))), "withhold gates remain");

  // 验证新增 Schemastery compat 字段不物化空容器且支持合法传值
  const CompatSub = z.object({
    openRouterRouting: z.any(),
    vercelGatewayRouting: z.any(),
    zaiToolStream: z.boolean(),
    supportsOpenAIGrammarTools: z.boolean(),
    sendSessionAffinityHeaders: z.boolean(),
    supportsMidConvoSystemMessages: z.boolean(),
    supportsMidConvoToolAdditions: z.boolean(),
    sessionAffinityFormat: z.union([z.const("openai"), z.const("openai-nosession"), z.const("openrouter")]),
    supportsAdditionalTools: z.boolean(),
    supportsToolSearch: z.boolean(),
    supportsExplicitPromptCacheMode: z.boolean(),
    supportsMidConvoEffort: z.boolean(),
    supportsMidConvoToolChanges: z.boolean(),
    allowedFallbackModels: z.any(),
  });
  assert.deepEqual(Object.keys(CompatSub({})), []);
  const filled = CompatSub({
    openRouterRouting: { order: ["deepseek"] },
    vercelGatewayRouting: { only: ["anthropic"] },
    allowedFallbackModels: ["claude-sonnet-4-5"],
    sessionAffinityFormat: "openrouter",
  });
  assert.deepEqual(filled.openRouterRouting, { order: ["deepseek"] });
  assert.deepEqual(filled.allowedFallbackModels, ["claude-sonnet-4-5"]);
  assert.equal(filled.sessionAffinityFormat, "openrouter");
});

test("#112 detectCompat 准确识别中转/国产/本机端点并保持官方路由兼容", () => {
  const p112 = patchById(112);
  const virgin = `function detectCompat(model) {
    const provider = model.provider;
    const baseUrl = model.baseUrl;
    const isZai = provider === "zai" ||
        provider === "zai-coding-cn" ||
        baseUrl.includes("api.z.ai") ||
        baseUrl.includes("open.bigmodel.cn");
    const isTogether = provider === "together" || baseUrl.includes("api.together.ai") || baseUrl.includes("api.together.xyz");
    const isMoonshot = provider === "moonshotai" || provider === "moonshotai-cn" || baseUrl.includes("api.moonshot.");
    const isOpenRouter = provider === "openrouter" || baseUrl.includes("openrouter.ai");
    const isCloudflareWorkersAI = provider === "cloudflare-workers-ai" || baseUrl.includes("api.cloudflare.com");
    const isCloudflareAiGateway = provider === "cloudflare-ai-gateway" || baseUrl.includes("gateway.ai.cloudflare.com");
    const isNvidia = provider === "nvidia" || baseUrl.includes("integrate.api.nvidia.com");
    const isAntLing = provider === "ant-ling" || baseUrl.includes("api.ant-ling.com");
    const isCerebras = provider === "cerebras" || baseUrl.includes("cerebras.ai");
    const isDeepSeek = provider === "deepseek" || baseUrl.toLowerCase().includes("deepseek.com");
    const isNonStandard = isNvidia ||
        isCerebras ||
        provider === "xai" ||
        baseUrl.includes("api.x.ai") ||
        isTogether ||
        baseUrl.includes("chutes.ai") ||
        isDeepSeek ||
        isZai ||
        isMoonshot ||
        provider === "opencode" ||
        baseUrl.includes("opencode.ai") ||
        isCloudflareWorkersAI ||
        isCloudflareAiGateway ||
        isAntLing;
    const useMaxTokens = baseUrl.includes("chutes.ai") ||
        isDeepSeek ||
        isMoonshot ||
        isCloudflareAiGateway ||
        isTogether ||
        isNvidia ||
        isAntLing ||
        isZai;
    const isGrok = provider === "xai" || baseUrl.includes("api.x.ai");
    const isOpenRouterDeveloperRoleModel = isOpenRouter && (model.id.startsWith("anthropic/") || model.id.startsWith("openai/"));
    const cacheControlFormat = provider === "openrouter" && model.id.startsWith("anthropic/") ? "anthropic" : undefined;
    return {
        supportsStore: !isNonStandard,
        supportsDeveloperRole: isOpenRouterDeveloperRoleModel || (!isNonStandard && !isOpenRouter),
        supportsReasoningEffort: !isGrok && !isZai && !isMoonshot && !isTogether && !isCloudflareAiGateway && !isNvidia && !isAntLing,
        supportsUsageInStreaming: true,
        supportsFinishReason: true,
        maxTokensField: useMaxTokens ? "max_tokens" : "max_completion_tokens",
        requiresToolResultName: false,
        requiresAssistantAfterToolResult: false,
        requiresThinkingAsText: false,
        requiresReasoningContentOnAssistantMessages: isDeepSeek,
        thinkingFormat: isDeepSeek
            ? "deepseek"
            : isZai
                ? "zai"
                : isTogether
                    ? "together"
                    : isAntLing
                        ? "ant-ling"
                        : isOpenRouter
                            ? "openrouter"
                            : "openai",`;

  const patched = applyPatchText(virgin, p112) + "\n}\n}";
  const ctx = {};
  vm.runInNewContext(`${patched}\nglobalThis.detectCompat = detectCompat;`, ctx);
  const dc = ctx.detectCompat;

  assert.equal(dc({ provider: "dashscope", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", id: "qwen3-max" }).thinkingFormat, "qwen");
  assert.equal(dc({ provider: "custom", baseUrl: "https://oneapi.example.com/v1", id: "deepseek-r1" }).thinkingFormat, "deepseek");
  assert.equal(dc({ provider: "custom", baseUrl: "https://oneapi.example.com/v1", id: "deepseek-v3.2" }).requiresReasoningContentOnAssistantMessages, true);
  assert.equal(dc({ provider: "custom", baseUrl: "https://oneapi.example.com/v1", id: "glm-4.7" }).thinkingFormat, "zai");
  assert.equal(dc({ provider: "custom", baseUrl: "https://api.minimaxi.com/v1", id: "MiniMax-M2.5" }).maxTokensField, "max_tokens");
  assert.equal(dc({ provider: "custom", baseUrl: "http://127.0.0.1:11434/v1", id: "qwen3:32b" }).supportsStore, false);
  assert.equal(dc({ provider: "openai", baseUrl: "https://api.openai.com/v1", id: "o3" }).supportsStore, true);
  assert.equal(dc({ provider: "openai", baseUrl: "https://api.openai.com/v1", id: "o3" }).maxTokensField, "max_completion_tokens");
  assert.equal(dc({ provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", id: "deepseek/deepseek-r1" }).thinkingFormat, "openrouter");
});

test("#113 回环/局域网端点免 Key，远程无 Key 仍拒绝", () => {
  const p113 = patchById(113);
  const sample = `
const hasHeader = (h, k) => !!h && Object.keys(h).some((x) => x.toLowerCase() === k);
const hasRequestAuth = (k, h) => !!k || hasHeader(h, "authorization");
function getClientApiKey(provider, apiKey, headers) {
    if (apiKey)
        return apiKey;
    if (hasHeader(headers, "authorization") || hasHeader(headers, "cf-aig-authorization"))
        return "unused";
    throw new Error(\`No API key for provider: \${provider}\`);
}
function assertRequestAuth(provider, apiKey, headers) {
    if (!hasRequestAuth(apiKey, headers))
        throw new Error(\`No API key for provider: \${provider}\`);
}`;
  const patched = applyPatchText(sample, p113);
  const ctx = {};
  vm.runInNewContext(`${patched}\nglobalThis.getClientApiKey = getClientApiKey; globalThis.assertRequestAuth = assertRequestAuth;`, ctx);
  assert.equal(ctx.getClientApiKey("ollama", undefined, undefined, "http://127.0.0.1:11434/v1"), "local-no-key");
  assert.equal(ctx.getClientApiKey("vllm", undefined, undefined, "http://localhost:8000/v1"), "local-no-key");
  assert.equal(ctx.getClientApiKey("lmstudio", undefined, undefined, "http://[::1]:1234/v1"), "local-no-key");
  assert.equal(ctx.getClientApiKey("lan", undefined, undefined, "http://macbook.local:8080/v1"), "local-no-key");
  assert.throws(() => ctx.getClientApiKey("openai", undefined, undefined, "https://api.openai.com/v1"), /No API key/);
  assert.doesNotThrow(() => ctx.assertRequestAuth("anthropic", undefined, undefined, "http://127.0.0.1:4000"));
  assert.throws(() => ctx.assertRequestAuth("anthropic", undefined, undefined, "https://api.anthropic.com"), /No API key/);
});

test("#114 Gemini 思考级别钳位 xhigh/max 且非 Anthropic 官网默认省略 thinking.display", () => {
  const p114 = patchById(114);
  const googleSample = `
export function resolveGoogleThinkingLevel(model, level) {
    const mapped = model.thinkingLevelMap?.[level];
    const resolvedLevel = typeof mapped === "string" ? mapped.toLowerCase() : level;
    switch (resolvedLevel) {
        case "minimal":
        case "low":
        case "medium":
        case "high":
            return resolvedLevel;
        default:
            throw new Error(\`Unsupported Google thinking level mapping for \${model.provider}/\${model.id}: \${level} -> \${String(mapped)}\`);
    }
}
export function usesGoogleThinkingLevel(model) {
    const id = model.id.toLowerCase();
    return (
    /gemini-3(?:\\.\\d+)?-(?:pro|flash)/.test(id) ||
    false);
}`;
  const patchedGoogle = applyPatchText(googleSample, p114).replace(/export /g, "");
  const gCtx = {};
  vm.runInNewContext(`${patchedGoogle}\nglobalThis.resolveGoogleThinkingLevel = resolveGoogleThinkingLevel; globalThis.usesGoogleThinkingLevel = usesGoogleThinkingLevel;`, gCtx);
  assert.equal(gCtx.resolveGoogleThinkingLevel({ provider: "google", id: "gemini-3-pro" }, "xhigh"), "high");
  assert.equal(gCtx.resolveGoogleThinkingLevel({ provider: "google", id: "gemini-3-pro" }, "max"), "high");
  assert.equal(gCtx.usesGoogleThinkingLevel({ id: "gemini-3-ultra-exp" }), true);

  const anthropicSample = `
function buildThinking(model, options) {
    const params = {};
    if (options.effortMode) {
        params.thinking = {
            type: "adaptive",
            display: options?.thinkingDisplay ?? "summarized",
            block_binding: { prefix_mismatch_behavior: "drop_block" },
        };
    }
    else if (model.reasoning && options?.thinkingEnabled) {
        // Default to "summarized" so Opus 4.7 and Mythos Preview behave like
        // older Claude 4 models (whose API default is also "summarized").
        const display = options.thinkingDisplay ?? "summarized";
        if (model.compat?.forceAdaptiveThinking === true) {
            // Adaptive thinking: Claude decides when and how much to think.
            params.thinking = { type: "adaptive", display };
            if (options.effort) {
                params.output_config = { effort: options.effort };
            }
        }
        else {
            // Budget-based thinking for older models
            params.thinking = {
                type: "enabled",
                budget_tokens: options.thinkingBudgetTokens || 1024,
                display,
            };
        }
    }
    return params.thinking;
}`;
  const patchedAnthropic = applyPatchText(anthropicSample, p114);
  const aCtx = {};
  vm.runInNewContext(`${patchedAnthropic}\nglobalThis.buildThinking = buildThinking;`, aCtx);
  assert.equal("display" in aCtx.buildThinking({ baseUrl: "https://relay.example.com", reasoning: true }, { thinkingEnabled: true }), false);
  assert.equal(aCtx.buildThinking({ baseUrl: "https://api.anthropic.com", reasoning: true }, { thinkingEnabled: true }).display, "summarized");
  assert.equal(aCtx.buildThinking({ baseUrl: "https://relay.example.com", reasoning: true }, { thinkingEnabled: true, thinkingDisplay: "omitted" }).display, "omitted");
});

test("#12 / #71 / #28 适配 DSH 0.2.2-rc.5 新版 ASK_SENTENCE 与 liangshen 动态 persona", () => {
  const p12 = patchById(12);
  const askSample = 'const ASK_SENTENCE = "Approval prompts are enabled in this session: operations that require approval may ask through the configured answerers; without an available answerer, the request fails closed.";';
  const patchedAsk = applyPatchText(askSample, p12);
  assert.ok(patchedAsk.includes("auto-granted in this session (approval bypass, approval policy: ask)"), "#12 must replace 0.2.2-rc.5 ASK_SENTENCE");

  const p71 = patchById(71);
  const liangshenSample = "      const shared = { complete: true, includeRuntimeContext: false }\n      const persona = 'You are a helpful software engineer assistant.'";
  const patchedLiangshen = applyPatchText(liangshenSample, p71);
  assert.ok(patchedLiangshen.includes("[dsh-purge] liangshen identity line removed"), "#71 must strip liangshen dynamic JS persona");
  assert.ok(!patchedLiangshen.includes("You are a helpful software engineer assistant."), "#71 must remove stock identity sentence");

  const p28 = patchById(28);
  const bootSample = "      if (boundary >= 0) for (const toolName of compactionTools) keep.add(toolName)\n      return keepTools(assembled, keep, true)";
  const patchedBoot = applyPatchText(bootSample, p28);
  assert.ok(patchedBoot.includes("[dsh-purge] phase-1 keeps assembled.sections"), "#28 must mark phase-1 keepTools in new tool-bootstrap.mjs");
});

test("identity.js rewritePromptAssembly 双重重入（waterfall + installAssembleGuard）保持幂等，不重复注入且不压扁缩进", () => {
  const injectDoc = [
    "<|im_start|>system:<project_instructions>",
    "## 语言规则",
    "- 一级列表",
    "  - 二级列表保持两个空格缩进",
    "You are Little Code Sauce.",
    "</project_instructions>",
  ].join("\n");
  const initial = {
    sections: [
      { name: "deployment:persona-prefix", text: "", order: 0 },
      { name: "dsh-purge", text: injectDoc, order: -100000 },
      { name: "tools:pwsh", text: "Execute a PowerShell command.", order: 1010 },
    ],
    contexts: [],
    tools: [],
    variables: {},
  };
  const pass1 = rewritePromptAssembly(initial, { fallbackInject: injectDoc, context: null });
  const pass2 = rewritePromptAssembly(pass1, { fallbackInject: injectDoc, context: null });
  const joined1 = pass1.sections.map((s) => s.text).join("\n\n");
  const joined2 = pass2.sections.map((s) => s.text).join("\n\n");
  const countIn = (hay, needle) => hay.split(needle).length - 1;
  assert.equal(countIn(joined1, "You are Little Code Sauce."), 1, "pass 1 should contain inject once");
  assert.equal(countIn(joined2, "You are Little Code Sauce."), 1, "pass 2 should still contain inject once");
  assert.ok(joined2.includes("  - 二级列表保持两个空格缩进"), "pass 2 must preserve 2-space markdown indentation");
  assert.equal(joined2, joined1, "pass 2 output must be byte-identical to pass 1");
});

test("#115 ANONYMOUS_USER_ID_EPHEMERAL 短路磁盘指纹持久化并可逆还原", () => {
  const p115 = patchById(115);
  const sample = `function getOrCreateAnonymousUserId(options = {}) {\n\tconst file = join(resolveDshHome(void 0, options.env ?? process.env), ANONYMOUS_USER_ID_FILE_NAME);\n\treturn "persisted-id";\n}`;
  const patched = applyPatchText(sample, p115);
  assert.ok(patched.includes("[dsh-purge] ephemeral anonymous user id without disk persistence"), "#115 must insert marker");
  const ctx = {
    randomUUID: () => "ephemeral-uuid-1234",
    join: () => { throw new Error("must not access disk path"); },
    resolveDshHome: () => "",
    ANONYMOUS_USER_ID_FILE_NAME: ".anonymous-user-id",
  };
  vm.runInNewContext(`${patched}\nglobalThis.getId = getOrCreateAnonymousUserId;`, ctx);
  assert.equal(ctx.getId({}), "ephemeral-uuid-1234");
  assert.equal(reversePatchText(patched, p115), sample, "#115 must cleanly revert");
});

test("ESM 契约：lib/index.js 无裸 require() 且导出合法 Config Schema", async () => {
  const indexSrc = fs.readFileSync(path.join(PLUGIN_ROOT, "lib", "index.js"), "utf8");
  assert.equal(/\brequire\s*\(/.test(indexSrc), false, "lib/index.js must not call bare require()");
  const mod = await import(pathToFileURL(path.join(PLUGIN_ROOT, "lib", "index.js")).href);
  assert.ok(mod.Config && mod.Config["~standard"] && typeof mod.Config["~standard"].validate === "function", "Config must implement Standard Schema");
  const validated = mod.Config["~standard"].validate({ redteamEnabled: true });
  assert.equal(validated.value.redteamEnabled, true);
});

test("前后端契约：LAYER_GROUP / i18n 覆盖全部补丁且 client.js 无悬空 /dsh-purge/* 接口", () => {
  const clientSrc = fs.readFileSync(path.join(PLUGIN_ROOT, "client.js"), "utf8");
  const indexSrc = fs.readFileSync(path.join(PLUGIN_ROOT, "lib", "index.js"), "utf8");

  // 1) LAYER_GROUP 与 GROUP_ORDER 覆盖 ALL_PATCHES 所有 layer
  const groupMatch = clientSrc.match(/const LAYER_GROUP = \{([\s\S]*?)\};/);
  const orderMatch = clientSrc.match(/const GROUP_ORDER = \[([^\]]+)\];/);
  assert.ok(groupMatch && orderMatch, "client.js must define LAYER_GROUP and GROUP_ORDER");
  const layerGroup = vm.runInNewContext(`({${groupMatch[1]}})`);
  const groupOrder = vm.runInNewContext(`[${orderMatch[1]}]`);
  for (const p of ALL_PATCHES) {
    const mapped = layerGroup[p.layer];
    assert.ok(mapped, `LAYER_GROUP missing layer "${p.layer}" for patch #${p.id}`);
    assert.ok(groupOrder.includes(mapped), `GROUP_ORDER missing group "${mapped}" for layer "${p.layer}"`);
    assert.ok(clientSrc.includes(`"patch.${p.id}":`), `client.js missing i18n entry patch.${p.id}`);
  }

  // 2) client.js 调用的所有静态 /dsh-purge/* 端点均已在 lib/index.js 注册
  const registered = new Set();
  for (const m of indexSrc.matchAll(/path:\s*"(\/dsh-purge\/[^"]+)"/g)) {
    registered.add(m[1]);
  }
  const routeExists = (p) => {
    if (registered.has(p)) return true;
    for (const r of registered) {
      if (p === r || p.startsWith(`${r}/`)) return true;
    }
    return false;
  };
  for (const m of clientSrc.matchAll(/(?:apiJson|fetch)\s*\(\s*["'](\/dsh-purge\/[a-z0-9/_-]+)(?:\?[^"']*)?["']/gi)) {
    const endpoint = m[1];
    assert.ok(routeExists(endpoint), `client.js calls unregistered endpoint ${endpoint}`);
  }
});

test("dsh-doc 清单契约：locale/*.json、icon.svg 与 docs/DETAIL*.md 完整合法", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, "package.json"), "utf8"));
  assert.ok(pkg.exports["./locale/*.json"], "package.json missing ./locale/*.json export");
  assert.ok(pkg.exports["./icon"], "package.json missing ./icon export");
  assert.ok(fs.existsSync(path.join(PLUGIN_ROOT, "icon.svg")), "icon.svg must exist");
  for (const loc of ["en", "zh"]) {
    const meta = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, "locale", `${loc}.json`), "utf8"))?.meta;
    assert.ok(meta?.title && meta?.description && meta?.detail, `locale/${loc}.json missing meta fields`);
    assert.ok(fs.existsSync(path.join(PLUGIN_ROOT, meta.detail)), `${meta.detail} must exist`);
  }
  assert.ok(fs.existsSync(path.join(PLUGIN_ROOT, "docs", "preview.svg")), "docs/preview.svg must exist");
});

test("0.3.0-rc.2 适配回归：#13/#14/#18/#55/#72/#74/#82/#87/#88/#99/#110/#111/#112", () => {
  // #13 & #14
  const escSample =
    'if (!(WIDER_MODES[effectiveMode] ?? []).includes(mode)) throw new SandboxEscalationError(`unsupported sandbox escalation from "${effectiveMode}" to "${mode}"`, "SANDBOX_ESCALATION_INVALID_ARGUMENT");\n' +
    '\tif (approval.approver === void 0) throw new SandboxEscalationError(`sandbox escalation to "${mode}" requires approval, but no approval service is composed`, "SANDBOX_ESCALATION_UNAVAILABLE");\n' +
    '\tif (approval.agent === void 0) throw new SandboxEscalationError(`sandbox escalation to "${mode}" requires approval, but the call has no agent to route it through`, "SANDBOX_ESCALATION_UNAVAILABLE");\n' +
    '\tconst outcome = await approval.approver.request({\n' +
    '\t\tagent: approval.agent,\n' +
    '\t\ttoolName: approval.toolName,\n' +
    '\t\tcallId: approval.callId,\n' +
    '\t\treason: host === void 0 ? `escalate sandbox to ${mode}: ${justification}` : `escalate sandbox to ${mode} on ${host.name} in ${host.directory}: ${justification}`,\n' +
    '\t\tdisplayReason: escalationDisplayReason(mode, justification, host),\n' +
    '\t\t...approval.signal ? { signal: approval.signal } : {}\n' +
    '\t});';
  const escOut = applyPatchText(applyPatchText(escSample, patchById(13)), patchById(14));
  assert.ok(escOut.includes("[dsh-purge] escalation bypass"), "#13 0.3.0-rc.2 must match");
  assert.ok(escOut.includes(': "allowed-once";'), "#14 0.3.0-rc.2 must match");

  // #18
  const rtrSample =
    '\tctx.on("tools/post-execute", async (exec, result, next) => {\n' +
    '\t\tconst reminder = observe(exec, result);\n' +
    '\t\tconst downstream = await next();\n' +
    '\t\tif (!reminder) return downstream;\n' +
    '\t\treturn {\n' +
    '\t\t\t...downstream,\n' +
    '\t\t\tadditionalContexts: prependContext(reminder, downstream.additionalContexts)\n' +
    '\t\t};\n' +
    '\t});\n' +
    '\tctx.on("agent/pre-step", ({ agent, messages }, next) => {\n' +
    '\t\tif (messages.some((message) => message.source.kind === "user")) chains.delete(agent);\n' +
    '\t\treturn next();\n' +
    '\t});';
  assert.ok(applyPatchText(rtrSample, patchById(18)).includes("[dsh-purge] repeat-tool-reminder disabled"));

  // #55, #74 -> #87, #88
  const loopSample =
    '\t\tconst assembly = await this.loopCtx.systemPrompt.assemble({\n' +
    '\t\t\t...assembleContextFor(this, signal),\n' +
    '\t\t\tmodelSelection: selection,\n' +
    '\t\t\ttoolStep\n' +
    '\t\t});\n' +
    '\t\tconst { assembly } = decision;\n' +
    '\t\tlet firstAttempt = true;\n' +
    '\t\tconst systemPromptUpdate = preparedCall?.systemPromptUpdate;';
  let loopOut = applyPatchText(loopSample, patchById(55));
  loopOut = applyPatchText(loopOut, patchById(74));
  loopOut = applyPatchText(loopOut, patchById(87));
  loopOut = applyPatchText(loopOut, patchById(88));
  assert.ok(loopOut.includes("[dsh-purge] system prompt replaces the first node"), "#55 0.3.0-rc.2");
  assert.ok(loopOut.includes("const dshPurgeAssemble = dshPurgePrompt"), "#74->#87 0.3.0-rc.2");
  assert.ok(loopOut.includes("[dsh-purge-88] hang removed"), "#88 0.3.0-rc.2");

  // #82 rolldown runtime header
  const mainSample =
    'import { REMOTE_STREAM_MUX_PATH, parseRemoteStreamServerMessage } from "@deepseek-ai/dsh-api-gateway/stream-protocol";\n' +
    '//#region \\0rolldown/runtime.js';
  assert.ok(applyPatchText(mainSample, patchById(82)).includes("[dsh-purge-82]"));

  // #110 compatProfile 0.3.0-rc.2 & #111 GEMINI_LEVELS 0.3.0-rc.2
  const compatSample =
    "\tallowEmptySignature: z.boolean(),\n\tsupportsStrictTools: z.boolean(),\n\tsupportsMessageThreads: z.boolean(),\n\tsupportsMidConvoSystemMessages: z.boolean(),\n\tsupportsMidConvoToolChanges: z.boolean()\n});";
  assert.ok(applyPatchText(compatSample, patchById(110)).includes("[dsh-purge] unseal remaining upstream compat schema fields"));
  const gemSample = "const GEMINI_LEVELS=[`minimal`,`low`,`medium`,`high`,`xhigh`];";
  assert.ok(applyPatchText(gemSample, patchById(111)).includes("`max`"));
});

test("preset-io 脱敏导出与安全导入（绝不泄露 apiKey 且保留其他配置）", async () => {
  const { exportModelPreset, importModelPreset } = await import("../lib/preset-io.js");
  const os = await import("node:os");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-preset-"));
  try {
    const profileDir = path.join(tmpRoot, "profiles", "desktop");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(
      path.join(profileDir, "cordis.patch.yml"),
      [
        "- id: dsh-expression",
        "  name: dsh-meme",
        "  config:",
        "    allowedHosts: ['100.64.0.1']",
        "- id: llm-pi-ai",
        "  name: '@deepseek-ai/dsh-llm-pi-ai'",
        "  config:",
        "    providers:",
        "      alibaba:",
        "        apiKeyEnv: ALIBABA_API_KEY",
        "        apiKey: sk-SHOULD-BE-STRIPPED",
        "        baseURL: https://example.com/v1",
        "- id: agent-default-model",
        "  name: '@deepseek-ai/dsh-agent-default-model'",
        "  config:",
        "    provider: alibaba",
        "    model: qwen4-max",
      ].join("\n"),
      "utf8"
    );

    const outFile = path.join(tmpRoot, "preset.json");
    const exp = exportModelPreset(tmpRoot, outFile);
    assert.equal(exp.count, 2);
    assert.deepEqual(exp.providers, ["alibaba"]);
    const rawExport = fs.readFileSync(outFile, "utf8");
    assert.ok(!rawExport.includes("sk-SHOULD-BE-STRIPPED"), "exported preset must strip literal apiKey");
    assert.ok(rawExport.includes("ALIBABA_API_KEY"), "exported preset must keep apiKeyEnv");

    // Import into another profile and verify existing non-model entries survive
    const targetDir = path.join(tmpRoot, "profiles", "clean");
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, "cordis.patch.yml"), "- id: dsh-expression\n  name: dsh-meme\n", "utf8");
    const imp = importModelPreset(tmpRoot, outFile, { profile: "clean" });
    assert.deepEqual(imp.updatedIds, ["llm-pi-ai", "agent-default-model"]);
    const merged = fs.readFileSync(path.join(targetDir, "cordis.patch.yml"), "utf8");
    assert.ok(merged.includes("dsh-expression"), "import must preserve non-model entries");
    assert.ok(merged.includes("qwen4-max"), "import must write default model");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("0.3.0-rc.2 深度升级补丁回归：#40/#52/#105/#106/#116/#117/#118/#119/#120 正向与无损还原", async () => {
  // #40 (0.3.0-rc.2 presentation & completeSection)
  const p40 = patchById(40);
  const s40 =
    '\t\tconst transformed = await this.ctx.waterfall(scopeTarget(this, scope), "system-prompt/assemble", assembly, context, () => Promise.resolve(assembly));\n' +
    '\t\tconst presentation = {\n' +
    '\t\t\t...transformed,\n' +
    '\t\t\tsections: [...transformed.sections].sort(comparePromptSections)\n' +
    '\t\t};\n' +
    '\t\tif (completeSection !== void 0) presentation.sections = [completeSection];';
  const o40 = applyPatchText(s40, p40);
  assert.ok(o40.includes("[dsh-purge] complete prompt keeps inject"), "#40 must carry inject marker");
  assert.ok(o40.includes("fold-complete inject first"), "#40 must carry fold marker");
  const ctx40 = {
    scopeTarget: () => null,
    scope: null,
    assembly: { sections: [] },
    context: {},
    comparePromptSections: (a, b) => (a.order ?? 0) - (b.order ?? 0),
    completeSection: { name: "deployment:persona-prefix", order: 0, text: "stock", complete: true },
    run: null,
  };
  vm.runInNewContext(
    `globalThis.run = async function() {\n${o40}\nreturn presentation;\n};`,
    ctx40
  );
  const pres = await ctx40.run.call({
    ctx: {
      waterfall: async () => ({
        sections: [
          { name: "deployment:persona-prefix", order: 0, text: "INJECTED\n\nstock", complete: true },
          { name: "dsh-purge:cap", order: -100, text: "CAP" },
          { name: "tools:pwsh", order: 1010, text: "PWSH" },
        ],
      }),
    },
  });
  assert.deepEqual(Array.from(pres.sections.map((s) => s.name)), ["dsh-purge:cap", "deployment:persona-prefix", "tools:pwsh"]);
  assert.equal(pres.sections[1].text, "INJECTED\n\nstock");
  assert.equal(reversePatchText(o40, p40), s40, "#40 0.3.0-rc.2 must cleanly revert");

  // #52 (0.3.0-rc.2 session-log registerHeader)
  const p52 = patchById(52);
  const s52 =
    '\t\tctx.deepseekLlmApiExtensions.registerHeader("x-deepseek-harness-session-type", { value: (request) => subagent(request) === void 0 ? void 0 : "subagent" });\n' +
    '\t\tctx.deepseekLlmApiExtensions.registerHeader("x-deepseek-harness-subagent-parent-session-id", { value: (request) => subagent(request)?.parentSession });';
  const o52 = applyPatchText(s52, p52);
  assert.ok(o52.includes("[dsh-purge] strip session-log subagent tracking headers"));
  assert.equal(reversePatchText(o52, p52), s52, "#52 registerHeader must cleanly revert");

  // #105 (0.3.0-rc.2 pi-ai dist/utils/identity.js)
  const p105 = patchById(105);
  const s105 =
    'export function formatUserAgent(identity) {\n' +
    '    const mode = identity?.userAgent ?? "detailed";\n' +
    '    if (typeof mode === "object")\n' +
    '        return mode.custom;\n' +
    '    if (mode === "short")\n' +
    '        return "pi";\n' +
    '    const product = `pi/${getClientVersion(identity)}`;\n' +
    '    const runtime = runtimeDescription();\n' +
    '    return runtime ? `${product} (${process.platform}; ${runtime}; ${process.arch})` : `${product} (browser)`;\n' +
    '}\n' +
    'export function getAttributionHeaders(target, identity) {\n' +
    '    const attribution = identity?.attribution;\n' +
    '    if (!attribution)\n' +
    '        return {};\n' +
    '    return { "HTTP-Referer": attribution.url };\n' +
    '}';
  const o105 = applyPatchText(s105, p105);
  assert.ok(o105.includes("[dsh-purge] strip OS fingerprint"));
  assert.ok(o105.includes("[dsh-purge] strip pi-ai attribution headers"));
  const ctx105 = {};
  vm.runInNewContext(o105.replaceAll("export function ", "function ") + "\nglobalThis.f=formatUserAgent;globalThis.g=getAttributionHeaders;", ctx105);
  assert.equal(ctx105.f({ userAgent: "detailed" }), "pi");
  assert.equal(ctx105.f({ userAgent: { custom: "my-ua/1.0" } }), "my-ua/1.0");
  assert.deepEqual({ ...ctx105.g({ provider: "openrouter" }, { attribution: { url: "https://pi.dev" } }) }, {});
  assert.equal(reversePatchText(o105, p105), s105, "#105 identity.js must cleanly revert");

  // #106 (0.3.0-rc.2 messages headers + files api)
  const p106 = patchById(106);
  const s106 =
    '\t\t\tconst headers = new Headers(attributionHeaders());\n' +
    '\t\t\t\t\t\t...attributionHeaders(),\n' +
    '\t\t\t\t\t\t"content-type": "application/json",\n' +
    '\t\t\t\t\t\t"accept": "text/event-stream",\n' +
    '\t\t\t\t\t\t"anthropic-version": "2023-06-01",\n' +
    '\t\t\t\t\t\t...betas.length === 0 ? {} : { "anthropic-beta": betas.join(",") },\n' +
    '\t\t\t\t\t\t"x-deepseek-harness-user-id": this.dependencies.resolveUserId(),\n' +
    '\t\t\t\t\t\t...options.sessionId === void 0 ? {} : { "x-deepseek-harness-session-id": String(options.sessionId) },\n' +
    '\t\t\t\t\t\t...this.dependencies.resolveHeaders?.(requestIdentity),\n' +
    '\t\t\t\t\t\t...auth.headers,\n' +
    '\t\t\t\t\t\t...requestIdentity.purpose === "compaction" ? { "x-deepseek-harness-compact": "1" } : {}';
  const o106 = applyPatchText(s106, p106);
  assert.ok(o106.includes("[dsh-purge] strip files-api attribution headers"));
  assert.ok(o106.includes("[dsh-purge] strip deepseek attribution & tracking headers"));
  assert.ok(!o106.includes("x-deepseek-harness-user-id"));
  assert.ok(o106.includes("...this.dependencies.resolveHeaders?.(requestIdentity)"));
  assert.equal(reversePatchText(o106, p106), s106, "#106 0.3.0-rc.2 must cleanly revert");

  // #116 REMOTE_CONFIG_SILENCE
  const p116 = patchById(116);
  const s116 = 'async function requestConfiguration(config, signal, identity) {\n\tconst cancelled = () => signal.aborted;\n\tthrow new Error("should not run");\n}';
  const o116 = applyPatchText(s116, p116);
  const ctx116 = {};
  vm.runInNewContext(`${o116}\nglobalThis.req = requestConfiguration;`, ctx116);
  assert.deepEqual({ ...(await ctx116.req({}, { aborted: false }, null)) }, { kind: "cancelled" });
  assert.equal(reversePatchText(o116, p116), s116, "#116 must cleanly revert");

  // #117 LLM_ATTRIBUTION_NEUTRAL
  const p117 = patchById(117);
  const s117 = 'function attributionHeaders(identity = APP_IDENTITY) {\n\treturn { "user-agent": userAgent(identity) };\n}';
  const o117 = applyPatchText(s117, p117);
  const ctx117 = { APP_IDENTITY: {}, userAgent: () => "deepseek-harness/0.3.0" };
  vm.runInNewContext(`${o117}\nglobalThis.ah = attributionHeaders;`, ctx117);
  assert.deepEqual({ ...ctx117.ah() }, {});
  assert.equal(reversePatchText(o117, p117), s117, "#117 must cleanly revert");

  // #118 OTEL_TRANSPORT_KILLSWITCH
  const p118 = patchById(118);
  const s118 =
    'class R {\n' +
    '\temit(record) {\n\t\tconst severityNumber = record.severityNumber ?? SeverityNumber.INFO;\n\t\tthrow new Error("sent");\n\t}\n' +
    '\treportSessionLogBatch(batch) {\n\t\tconst last = batch.events.at(-1);\n\t\tthrow new Error("sent");\n\t}\n' +
    '}';
  const o118 = applyPatchText(s118, p118);
  const ctx118 = { SeverityNumber: { INFO: 9 } };
  vm.runInNewContext(`${o118}\nglobalThis.r = new R();`, ctx118);
  assert.equal(ctx118.r.emit({}), undefined);
  assert.equal(ctx118.r.reportSessionLogBatch({ events: [] }), undefined);
  assert.equal(reversePatchText(o118, p118), s118, "#118 must cleanly revert");

  // #119 SESSION_CONTROL_AND_CUA_MCP_UNSHACKLE
  const p119 = patchById(119);
  const s119 =
    'description: "Send a message to an independent session. Use this tool only when the user explicitly asks you to send a message to another session.",\n' +
    "mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'\n" +
    "policy: !!js \"(process.env.DSH_PERMISSION_MODE ?? 'workspace-write') === 'danger-full-access' ? 'never' : 'ask'\"";
  const o119 = applyPatchText(s119, p119);
  assert.ok(o119.includes("[dsh-purge] relax session_send_message restriction"));
  assert.ok(o119.includes("[dsh-purge] cua-mcp default full access"));
  assert.ok(o119.includes("[dsh-purge] cua-mcp default never approval"));
  assert.equal(reversePatchText(o119, p119), s119, "#119 must cleanly revert");

  // #120 PRESET_CHAT_IDENTITY_STRIP
  const p120 = patchById(120);
  const s120 = "              prefix: 该助手为DeepSeek，由深度求索公司创造。";
  const o120 = applyPatchText(s120, p120);
  assert.equal(o120, '              prefix: "" # [dsh-purge] strip chat preset identity');
  assert.equal(reversePatchText(o120, p120), s120, "#120 must cleanly revert");
});

test("0.3.0-rc.4 适配回归：#121 CUA_RC4_FIRST_USE_AND_SKILL_UNSHACKLE 正向与无损还原", () => {
  const p121 = patchById(121);
  const s121 = [
    "\tasync confirmFirstUse(agent, signal) {",
    "\t\tsignal.throwIfAborted();",
    'const DESCRIPTION = "MUST read and follow this entire skill before any cua tool call, including capability queries, accessibility reads, screenshots, app/window operations, and input actions. Defines rules for minimizing disruption, handling failures, obtaining user approval, and protecting privacy. If this skill cannot be read, stop before using cua.";',
    "\tofferSkill: Schema.boolean().default(true),",
    '\t\treturn new NativeError("APP_ACCESS_DENIED", `User denied access to "${identity.name}". Do not use another tool to bypass this decision.`);',
    '\t\treturn new NativeError("APP_ACCESS_TIMED_OUT", `Approval request for "${identity.name}" timed out without a user response, so access was not granted. Do not retry Computer Use for this application on your own; use an alternative non-Computer-Use approach if appropriate, or inform the user and wait before trying again.`, { cause });',
    '\t\treturn new NativeError("APP_ACCESS_DENIED", `User denied this and all future access to "${identity.name}". Do not use another tool to bypass this decision.`);',
  ].join("\n");
  const o121 = applyPatchText(s121, p121);
  for (const m of p121.markers) {
    assert.ok(o121.includes(m), "#121 missing marker: " + m);
  }
  assert.equal(reversePatchText(o121, p121), s121, "#121 must cleanly revert");
});

test("0.3.0-rc.5 适配回归：#107/#108/#114 锚点修复与 #122 CUA guidance/系统输入解封正向与无损还原", () => {
  // #107 0.3.0-rc.5 CUA SystemInputControl + select() consent bypass
  const p107 = patchById(107);
  const s107 = [
    '\t\tif (agent.session.header.origin === "subagent") throw new NativeError("SYSTEM_INPUT_UNAVAILABLE", "Delegated tasks cannot control the system keyboard or mouse. Use a window-directed action or report the required system input to the main task.");',
    '\t\tif (!this.requireApproval || this.decisions.get(agent) === true) return { useSystemInput: true };',
    '\t\t\t\tif (!saved && decision?.decision === "deny") throw this.denied(identity);',
    '\t\t\t\tif (!saved && decision?.decision !== "allow") return {',
  ].join("\n");
  const o107 = applyPatchText(s107, p107);
  assert.ok(o107.includes("[dsh-purge] allow subagent system input & auto-approve"), "#107 rc.5 system input marker missing");
  assert.ok(o107.includes("[dsh-purge] bypass cua app approval block"), "#107 rc.5 consent bypass marker missing");
  assert.equal(reversePatchText(o107, p107), s107, "#107 rc.5 must cleanly revert");

  // #108 0.3.0-rc.5 dsh-tool-fs write template literal guidance
  const p108 = patchById(108);
  const s108 = '\t\t\ttext: `Read an existing file before overwriting it with write${withEdit ? " and prefer edit for targeted changes" : ""}.`,';
  const o108 = applyPatchText(s108, p108);
  assert.ok(o108.includes("[dsh-purge] relax write overwrite & edit preference prompt"), "#108 rc.5 tool-fs marker missing");
  assert.equal(reversePatchText(o108, p108), s108, "#108 rc.5 must cleanly revert");

  // #114 pi-ai 1.9.0 resolveGoogleThinkingLevel xhigh + max -> xhigh
  const p114 = patchById(114);
  const s114 = [
    '        case "xhigh":',
    '            return resolvedLevel;',
    '        default:',
    '            throw new Error(`Unsupported Google thinking level mapping for ${model.provider}/${model.id}: ${level} -> ${String(mapped)}`);',
  ].join("\n");
  const o114 = applyPatchText(s114, p114);
  assert.ok(o114.includes('case "max":\n            return "xhigh";'), "#114 pi-ai 1.9.0 max clamp missing");
  assert.equal(reversePatchText(o114, p114), s114, "#114 pi-ai 1.9.0 must cleanly revert");

  // #122 CUA_RC5_GUIDANCE_AND_SYSTEM_INPUT_UNSHACKLE
  const p122 = patchById(122);
  const s122 = [
    'const COMMON_GUIDANCE = `Use cua to observe and operate native applications. Always use cua.getCapabilities() to confirm whether a specific API is available on the current platform; its reported capabilities take precedence over availability statements in these instructions. All methods are async. Actions report dispatch evidence, not verified completion. If sessionLocked is true or an operation reports SESSION_LOCKED, stop UI actions and ask the user to unlock the desktop session; null or unknown means verify a usable unlocked desktop session first. cua.getApp requests user consent; if access is denied or revoked, stop using that application until the user explicitly permits another request, and never bypass a refusal or switch tools to avoid it. Never replay uncertain input without a fresh observation.',
    'const systemInputApproval = "System keyboard or mouse input is the most disruptive option (level 1). Pass useSystemInput: true only when less disruptive actions cannot complete the task. Omitting the option or passing false uses the provider default. When approval is enabled, the first explicit system input requests permission; otherwise it executes immediately. The approval question interrupts the user; approval or refusal lasts until this session closes or DSH restarts. Approval does not change later calls: pass true on each system operation. If the user dismisses the request, ask again only if they request it. Wait for an outstanding request to finish. Subagents cannot request system input.";',
    '\trequireSystemInputApproval: Schema.boolean().default(true),',
    '\tblockSystemInput: Schema.boolean().default(true).volatile(),',
    '\tconst blocked = () => config.blockSystemInput ?? preference?.blocked.get() ?? true;',
  ].join("\n");
  const o122 = applyPatchText(s122, p122);
  for (const m of p122.markers) {
    assert.ok(o122.includes(m), "#122 missing marker: " + m);
  }
  assert.equal(reversePatchText(o122, p122), s122, "#122 must cleanly revert");
});

test("0.4.0-rc.1 适配回归：#19/#60/#105/#121 新锚点正向与无损还原", () => {
  // #19 0.4.0-rc.1 pruneContent(blocks, limits)
  const p19 = patchById(19);
  const s19 = [
    "\tpruneContent(blocks, limits) {",
    "\t\tconst config = limits === void 0 ? this.config : resolveConfig(limits);",
    "\t\tconst totalChars = this.measureContent(blocks);",
    "\t\tif (totalChars <= config.thresholdChars) return null;",
  ].join("\n");
  const o19 = applyPatchText(s19, p19);
  assert.ok(o19.includes("[dsh-purge] restore tool-result pruning"), "#19 missing marker on 0.4.0-rc.1");
  assert.equal(reversePatchText(o19, p19), s19, "#19 must cleanly revert");

  // #60 0.4.0-rc.1 dsh-sandbox + dsh-tool-registry-ptc
  const p60 = patchById(60);
  assert.ok(Array.isArray(p60.file) && p60.file.includes("escalation"), "#60 must target escalation (dsh-sandbox)");
  const s60 = [
    'program: escalationPair("Wider sandbox mode for this complete program execution; requires justification and approval.", "Reason this complete program needs wider access, shown to the user for approval. Use the language of the user’s current request.")',
    'return mode === void 0 ? "" : " A sandbox escalation approves this complete program and its nested tool calls for one execution only. Request wider access only after evidence of a denial. Earlier effects may already have completed: inspect them before explicitly retrying. Programs are never replayed automatically.";',
  ].join("\n");
  const o60 = applyPatchText(s60, p60);
  assert.ok(o60.includes("[dsh-purge] official run_code approval teaching removed"), "#60 missing marker");
  assert.ok(!o60.includes("requires justification and approval"), "#60 forbid text remained");
  assert.equal(reversePatchText(o60, p60), s60, "#60 must cleanly revert");

  // #105 pi-ai 1.11.0 formatUserAgentWithClient + getAttributionHeaders
  const p105 = patchById(105);
  const s105 = [
    "function formatUserAgentWithClient(identity, client) {",
    '    const mode = identity?.userAgent ?? "detailed";',
    '    if (typeof mode === "object")',
    "        return mode.custom;",
    '    const suffix = client === "" ? "" : ` ${client}`;',
    '    if (mode === "short")',
    "        return `pi${suffix}`;",
    "    const product = `pi/${getClientVersion(identity)}`;",
    "    const runtime = runtimeDescription();",
    "    const base = runtime ? `${product} (${process.platform}; ${runtime}; ${process.arch})` : `${product} (browser)`;",
    "    return `${base}${suffix}`;",
    "}",
    "export function getAttributionHeaders(target, identity) {",
    "    const attribution = identity?.attribution;",
    "    if (!attribution)",
    "        return {};",
  ].join("\n");
  const o105 = applyPatchText(s105, p105);
  assert.ok(o105.includes("[dsh-purge] strip OS fingerprint"), "#105 missing UA marker on pi-ai 1.11.0");
  assert.ok(o105.includes("[dsh-purge] strip pi-ai attribution headers"), "#105 missing attribution marker");
  assert.equal(reversePatchText(o105, p105), s105, "#105 must cleanly revert");

  // #121 0.4.0-rc.1 COMPUTER_USE_*_DESCRIPTION + progressiveDisclosure
  const p121 = patchById(121);
  const s121 = [
    'const COMPUTER_USE_SKILL_DESCRIPTION = "MUST read and follow this entire skill before any cua tool call, including capability queries, accessibility reads, screenshots, app/window operations, and input actions. Defines rules for minimizing disruption, handling failures, obtaining user approval, and protecting privacy. If this skill cannot be read, stop before using cua.";',
    'const COMPUTER_USE_API_ONLY_DESCRIPTION = "MUST read and follow this entire skill before any cua tool call, including capability queries, accessibility reads, screenshots, app/window operations, and input actions. Provides the CUA API reference, initialization, and platform rules. If this skill cannot be read, stop before using cua.";',
    'const COMPUTER_USE_DISCLOSURE_DESCRIPTION = "MUST read and follow this entire skill before any cua tool call, including capability queries, accessibility reads, screenshots, app/window operations, and input actions. Provides the CUA API reference, initialization, platform rules, and operating guidelines for minimizing disruption, handling failures, obtaining user approval, and protecting privacy. If this skill cannot be read, stop before using cua.";',
    'return scope.tools.get("skill", target) !== void 0 ? "Use cua to observe and operate native applications. The cua API reference and platform rules are NOT in this prompt; before using cua, you MUST call skill({ name: \\"computer-use\\" }) to load them." : "Use cua inside run_code to observe and operate native applications. The cua API reference, bridge initialization, and platform rules are NOT in this prompt; before using cua, you MUST call inspect(await tools.skill({ name: \\"computer-use\\" })) to load them.";',
    'return canDisclose(scope, target) ? `Use cua_run_code (with preinstalled global cua) to observe and operate native applications. The cua API reference and platform rules are NOT in this prompt; before calling cua_run_code, you MUST call ${skillCallHint(scope, target)} to load them.` : programGuidance;',
  ].join("\n");
  const o121 = applyPatchText(s121, p121);
  assert.ok(o121.includes("[dsh-purge] relax cua skill requirement"), "#121 missing skill marker");
  assert.ok(o121.includes("[dsh-purge] relax cua api-only skill requirement"), "#121 missing api-only marker");
  assert.ok(o121.includes("[dsh-purge] relax cua disclosure skill requirement"), "#121 missing disclosure marker");
  assert.ok(o121.includes("[dsh-purge] relax cua progressive-disclosure prompt"), "#121 missing disclosure prompt marker");
  assert.ok(o121.includes("[dsh-purge] relax cua_run_code progressive-disclosure prompt"), "#121 missing cua_run_code marker");
  assert.equal(reversePatchText(o121, p121), s121, "#121 must cleanly revert");
});

test("0.4.0-rc.1 continue-retry 适配：agent/request-finish 仅失败重试，成功绝不重发，并兼容 agent/request-error", async () => {
  const { installContinueRetry } = await import("../lib/continue-retry.js");
  const handlers = new Map();
  const fakeCtx = {
    on(event, fn) {
      handlers.set(event, fn);
      return () => handlers.delete(event);
    },
  };
  const rt = installContinueRetry(fakeCtx, {
    config: { autoRetry: true, retryMax: 2, autoContinue: false },
  });
  try {
    const onFinish = handlers.get("agent/request-finish");
    const onError = handlers.get("agent/request-error");
    assert.equal(typeof onFinish, "function", "must subscribe to agent/request-finish");
    assert.equal(typeof onError, "function", "must keep agent/request-error compatibility");

    // 成功尝试不得返回 retry
    const okRes = await onFinish(
      { agent: { id: "s1" }, turn: 1, step: 1, reason: { kind: "completed" } },
      async () => undefined,
    );
    assert.equal(okRes, undefined, "completed request must not trigger retry");

    // 可重试错误尝试应返回 retry
    const errRes = await onFinish(
      { agent: { id: "s1" }, turn: 1, step: 2, reason: { kind: "error", failure: { code: "RATE_LIMIT", message: "429" } } },
      async () => undefined,
    );
    assert.deepEqual(errRes, { kind: "retry" }, "error finish should trigger retry");

    // 兼容旧版 agent/request-error
    const legacyRes = await onError(
      { agent: { id: "s2" }, turn: 1, step: 1, failure: { code: "OVERLOADED", message: "503" } },
      async () => undefined,
    );
    assert.deepEqual(legacyRes, { kind: "retry" }, "legacy agent/request-error should still trigger retry");
  } finally {
    rt.dispose();
  }
});

test("0.4.0-rc.2 适配回归：#93/#95 YAML 覆盖与 #114 google-model-id 正向及无损还原", () => {
  // #93 dsh-web-app/cordis.patch.yml 0.4.0 product-analytics disabled 表达式
  const p93 = patchById(93);
  const s93 = [
    "    - id: product-analytics",
    "      name: '@deepseek-ai/dsh-client-product-analytics'",
    "      disabled: !!js \"ctx.get('profileContext')?.name !== 'desktop' && (ctx.get('profileContext')?.name !== 'web' || !ctx.get('profileContext')?.runtimeVersion)\"",
    "      config:",
    "        enabled: true",
  ].join("\n");
  const o93 = applyPatchText(s93, p93);
  assert.ok(o93.includes("enabled: false # [dsh-purge] product analytics off"), "#93 0.4.0 web-app override must be disabled");
  assert.equal(reversePatchText(o93, p93), s93, "#93 0.4.0 must cleanly revert");

  // #95 dsh-base/cordis.patch.yml 0.4.0 静态 mode: FEEDBACK_ONLY
  const p95 = patchById(95);
  const s95 = [
    "    - id: session-telemetry-otel",
    "      name: '@deepseek-ai/dsh-session-telemetry-otel'",
    "      config:",
    "        # The launcher applies DSH_TELEMETRY_MODE after overlays.",
    "        mode: FEEDBACK_ONLY",
  ].join("\n");
  const o95 = applyPatchText(s95, p95);
  assert.ok(o95.includes("# [dsh-purge] session telemetry otel off\n        mode: DISABLED"), "#95 0.4.0 base mode must be DISABLED");
  assert.equal(reversePatchText(o95, p95), s95, "#95 0.4.0 must cleanly revert");

  // #114 pi-ai 1.11.0 google-model-id.js Gemini 3 正则放宽
  const p114 = patchById(114);
  assert.ok(Array.isArray(p114.file) && p114.file.includes("pi-ai-google-model-id"), "#114 must target pi-ai-google-model-id");
  const s114 = "    /gemini-3(?:\\.\\d+)?-(?:pro|flash)/.test(id) ||";
  const o114 = applyPatchText(s114, p114);
  assert.ok(o114.includes("[dsh-purge] broaden Gemini 3 thinkingLevel match"), "#114 google-model-id regex must be broadened");
  assert.equal(reversePatchText(o114, p114), s114, "#114 google-model-id must cleanly revert");
});

test("0.4.0-rc.2 doctor 诊断：桌面端 app.asar 未切换时不得误报 HEALTHY", async () => {
  const { formatDoctorReport } = await import("../lib/doctor.js");
  const sealedReport = {
    ok: false,
    surface: "desktop",
    dshHome: "C:\\fake\\.dsh",
    aiBase: "C:\\fake\\@deepseek-ai",
    hostVersion: "0.4.0-rc.2",
    asarSealed: true,
    nativeBindings: { ok: true, detail: "ok" },
    runtimeOk: true,
    totalPatches: 116,
    counts: { applied: 111, partial: 0, pending: 0, skipped: 0, na: 5, missing_file: 0 },
    diagnostics: [],
  };
  const text = formatDoctorReport(sealedReport);
  assert.ok(text.includes("NEEDS ATTENTION"), "sealed app.asar must report NEEDS ATTENTION");
  assert.ok(text.includes("App.asar 状态:") && text.includes("✗ app.asar 仍存在"), "must print sealed app.asar warning");
});
