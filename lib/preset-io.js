/**
 * dsh-purge preset-io — 桌面端模型与中转网关配置导入/导出模块。
 *
 * 安全红线：
 *   导出时强制剥离任何明文 apiKey / authorization / token 字段，
 *   仅保留 apiKeyEnv 环境变量引用、baseURL、模型列表与默认模型配置。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

function loadYaml() {
  const req = createRequire(import.meta.url);
  const candidates = [
    "yaml",
    path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "profiles", "desktop", "node_modules", "yaml"),
    path.join(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"), "profiles", "web", "node_modules", "yaml"),
  ];
  for (const c of candidates) {
    try { return req(c); } catch { /* try next */ }
  }
  throw new Error("无法加载 yaml 依赖（请确认已在 DSH profile 中安装依赖）");
}
const YAML = loadYaml();

const MANAGED_IDS = new Set(["llm-pi-ai", "agent-default-model"]);
const SECRET_KEYS = new Set(["apikey", "api_key", "authorization", "token", "secret", "password"]);

function sanitizeNode(value) {
  if (Array.isArray(value)) return value.map(sanitizeNode);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.has(k.toLowerCase())) continue;
      out[k] = sanitizeNode(v);
    }
    return out;
  }
  return value;
}

export function profilePatchPath(dshHome, profile = "desktop") {
  return path.join(dshHome, "profiles", profile, "cordis.patch.yml");
}

/**
 * 从指定 profile 的 cordis.patch.yml 导出脱敏后的模型配置预设。
 * @param {string} dshHome
 * @param {string} outPath
 * @param {{ profile?: string }} [options]
 */
export function exportModelPreset(dshHome, outPath, options = {}) {
  const profile = options.profile || "desktop";
  const srcPath = profilePatchPath(dshHome, profile);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`找不到配置文件: ${srcPath}`);
  }
  const raw = fs.readFileSync(srcPath, "utf8");
  const parsed = YAML.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`cordis.patch.yml 顶层不是列表: ${srcPath}`);
  }

  const entries = parsed
    .filter((item) => item && typeof item === "object" && MANAGED_IDS.has(item.id))
    .map(sanitizeNode);

  const payload = {
    schema: "dsh-purge-model-preset/v1",
    exportedAt: new Date().toISOString(),
    sourceProfile: profile,
    entries,
  };

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const text = outPath.endsWith(".yml") || outPath.endsWith(".yaml")
    ? YAML.stringify(payload)
    : JSON.stringify(payload, null, 2) + "\n";
  fs.writeFileSync(outPath, text, "utf8");

  const providers = Object.keys(entries.find((e) => e.id === "llm-pi-ai")?.config?.providers || {});
  const defaultModel = entries.find((e) => e.id === "agent-default-model")?.config || null;
  return { outPath: path.resolve(outPath), count: entries.length, providers, defaultModel };
}

/**
 * 将脱敏模型预设合并导入到指定 profile 的 cordis.patch.yml（不覆盖 MCP / 表情包 / UI 等其他配置）。
 * @param {string} dshHome
 * @param {string} inPath
 * @param {{ profile?: string, dryRun?: boolean }} [options]
 */
export function importModelPreset(dshHome, inPath, options = {}) {
  const profile = options.profile || "desktop";
  const dryRun = Boolean(options.dryRun);
  if (!fs.existsSync(inPath)) {
    throw new Error(`找不到预设文件: ${inPath}`);
  }
  const rawPreset = fs.readFileSync(inPath, "utf8");
  const preset = inPath.endsWith(".yml") || inPath.endsWith(".yaml")
    ? YAML.parse(rawPreset)
    : JSON.parse(rawPreset);

  if (!preset || preset.schema !== "dsh-purge-model-preset/v1" || !Array.isArray(preset.entries)) {
    throw new Error("无效的模型预设文件（缺少 schema: dsh-purge-model-preset/v1 或 entries 列表）");
  }

  const incoming = preset.entries
    .filter((e) => e && typeof e === "object" && MANAGED_IDS.has(e.id))
    .map(sanitizeNode);
  if (incoming.length === 0) {
    throw new Error("预设文件中没有可导入的 llm-pi-ai / agent-default-model 条目");
  }

  const targetPath = profilePatchPath(dshHome, profile);
  const existing = fs.existsSync(targetPath) ? YAML.parse(fs.readFileSync(targetPath, "utf8")) : [];
  const next = Array.isArray(existing) ? existing.slice() : [];

  const updatedIds = [];
  for (const entry of incoming) {
    const idx = next.findIndex((item) => item && typeof item === "object" && item.id === entry.id);
    if (idx >= 0) next[idx] = entry;
    else next.push(entry);
    updatedIds.push(entry.id);
  }

  let backupPath = "";
  if (!dryRun) {
    if (fs.existsSync(targetPath)) {
      const backupsDir = path.join(dshHome, "backups");
      fs.mkdirSync(backupsDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      backupPath = path.join(backupsDir, `cordis.patch.yml.${stamp}`);
      fs.copyFileSync(targetPath, backupPath);
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, YAML.stringify(next), "utf8");
  }

  return { targetPath, dryRun, updatedIds, backupPath };
}
