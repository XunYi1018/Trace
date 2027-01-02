/**
 * dsh-purge doctor — 宿主健康检查与补丁锚点诊断模块。
 *
 * 能力：
 *   1. 检查桌面宿主版本、app.asar 解包完整性、原生 .node 绑定合并状态与 runtime 挂载
 *   2. 逐项检查 ALL_PATCHES 命中情况，区分 applied / partial / pending / skipped / na
 *   3. 对每个 skipped / partial 补丁输出缺失 marker 与目标文件路径，便于官方发版后快速定位适配点
 */

import fs from "node:fs";
import path from "node:path";
import * as core from "./core.js";

function readJsonSafe(fp) {
  try {
    return JSON.parse(fs.readFileSync(fp, "utf8"));
  } catch {
    return null;
  }
}

function locateAppDirFromAiBase(aiBase) {
  if (!aiBase) return "";
  // .../resources/app/dsh/node_modules/@deepseek-ai -> .../resources/app
  const candidate = path.resolve(aiBase, "..", "..", "..");
  if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
  return "";
}

function checkNativeBindings(appDir) {
  if (!appDir) return { ok: true, detail: "not desktop unpacked layout" };
  const resourcesDir = path.dirname(appDir);
  const unpackedDir = path.join(resourcesDir, "app.asar.unpacked");
  if (!fs.existsSync(unpackedDir)) return { ok: true, detail: "no app.asar.unpacked" };

  // 检查 unpacked 中的 .node 文件是否已全部合并进 resources/app
  const missing = [];
  function walk(rel) {
    const src = path.join(unpackedDir, rel);
    let entries = [];
    try { entries = fs.readdirSync(src, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const childRel = rel ? path.join(rel, ent.name) : ent.name;
      if (ent.isDirectory()) {
        walk(childRel);
      } else if (ent.name.endsWith(".node")) {
        const dst = path.join(appDir, childRel);
        if (!fs.existsSync(dst)) missing.push(childRel);
      }
    }
  }
  walk("");
  return {
    ok: missing.length === 0,
    missingCount: missing.length,
    missingSample: missing.slice(0, 5),
    detail: missing.length === 0
      ? "all native .node bindings present in resources/app"
      : `${missing.length} native .node binding(s) missing from resources/app (merge app.asar.unpacked to fix)`,
  };
}

function inspectPatchMarkers(patch, files) {
  const markers = Array.isArray(patch.markers) ? patch.markers : [];
  if (markers.length === 0 || files.length === 0) {
    return { present: [], missing: markers.slice(), partial: false };
  }
  let combined = "";
  for (const fp of files) {
    try { combined += "\n" + fs.readFileSync(fp, "utf8"); } catch { /* ignore */ }
  }
  const present = [];
  const missing = [];
  for (const m of markers) {
    if (combined.includes(m)) present.push(m);
    else missing.push(m);
  }
  const partial = present.length > 0 && missing.length > 0;
  return { present, missing, partial };
}

/**
 * 对当前宿主执行全面健康与补丁锚点诊断。
 * @param {{ aiBase?: string, dshHome?: string, surface?: string }} [options]
 */
export async function diagnoseHost(options = {}) {
  const state = await core.gatherState();
  const aiBase = options.aiBase || state.ai_base || "";
  const dshHome = options.dshHome || state.dsh_home || core.findDshHome();
  const appDir = locateAppDirFromAiBase(aiBase);
  const appPkg = appDir ? readJsonSafe(path.join(appDir, "package.json")) : null;
  const hostVersion = appPkg?.version || "unknown";

  const surface = options.surface || state.surface || "desktop";
  const nativeBindings = checkNativeBindings(appDir);
  const runtimeDir = appDir ? path.join(appDir, "runtime") : "";
  const runtimeOk = !appDir || fs.existsSync(runtimeDir);
  const asarSealed =
    typeof options.asarSealed === "boolean"
      ? options.asarSealed
      : surface === "desktop"
        ? Boolean(core.desktopAsarStillSealed({ surface, resourcesPath: appDir ? path.dirname(appDir) : undefined }))
        : false;

  const rawStatus = aiBase ? await core.patchStatus(aiBase, core.ALL_PATCHES) : {};
  const counts = { applied: 0, partial: 0, pending: 0, skipped: 0, na: 0, missing_file: 0 };
  const diagnostics = [];

  for (const patch of core.ALL_PATCHES) {
    const st = rawStatus[patch.id] || "unknown";
    if (st === "applied") {
      counts.applied += 1;
      continue;
    }
    if (st === "na") {
      counts.na += 1;
      continue;
    }
    const targetKeys = Array.isArray(patch.file) ? patch.file : [patch.file];
    const resolvedFiles = [];
    for (const k of targetKeys) {
      const f = state.files?.[k];
      if (typeof f === "string" && f && fs.existsSync(f)) resolvedFiles.push(f);
      else if (Array.isArray(f)) {
        for (const item of f) if (item && fs.existsSync(item)) resolvedFiles.push(item);
      }
    }
    const markerInfo = inspectPatchMarkers(patch, resolvedFiles);
    const effectiveStatus = markerInfo.partial ? "partial" : st;
    if (effectiveStatus in counts) counts[effectiveStatus] += 1;

    diagnostics.push({
      id: patch.id,
      name: patch.name,
      layer: patch.layer,
      status: effectiveStatus,
      rawStatus: st,
      optional: Boolean(patch.optional),
      targetKeys,
      files: resolvedFiles,
      presentMarkers: markerInfo.present,
      missingMarkers: markerInfo.missing,
    });
  }

  const healthy =
    Boolean(aiBase) &&
    !asarSealed &&
    nativeBindings.ok &&
    runtimeOk &&
    counts.pending === 0 &&
    counts.missing_file === 0 &&
    diagnostics.filter((d) => !d.optional && (d.status === "skipped" || d.status === "partial")).length === 0;

  return {
    ok: healthy,
    surface,
    dshHome,
    aiBase,
    appDir,
    hostVersion,
    asarSealed,
    nativeBindings,
    runtimeOk,
    totalPatches: core.ALL_PATCHES.length,
    counts,
    diagnostics,
  };
}

/** 将诊断结果格式化为人类可读终端报告。 */
export function formatDoctorReport(report) {
  const lines = [];
  lines.push(`dsh-purge 诊断报告 / Doctor (${report.ok ? "HEALTHY" : "NEEDS ATTENTION"})`);
  lines.push(`  宿主版本 / Host:   ${report.hostVersion} (${report.surface})`);
  lines.push(`  DSH_HOME:          ${report.dshHome}`);
  lines.push(`  插件根 / aiBase:   ${report.aiBase || "(未定位)"}`);
  if (report.surface === "desktop") {
    lines.push(`  App.asar 状态:     ${report.asarSealed ? "✗ app.asar 仍存在，当前进程未加载解包补丁（需应用并重启桌面端完成交接）" : "✓ 已切换至解包目录"}`);
  }
  lines.push(`  原生绑定 / Native: ${report.nativeBindings.ok ? "✓ OK" : "✗ " + report.nativeBindings.detail}`);
  lines.push(`  Runtime 目录:      ${report.runtimeOk ? "✓ OK" : "✗ resources/app/runtime 缺失"}`);
  const c = report.counts;
  lines.push(
    `  补丁统计 (${report.totalPatches}): applied=${c.applied}  partial=${c.partial}  pending=${c.pending}  skipped=${c.skipped}  na=${c.na}  missing_file=${c.missing_file}`
  );
  if (report.diagnostics.length > 0) {
    lines.push("");
    lines.push("  需关注项 / Diagnostics:");
    for (const d of report.diagnostics) {
      const opt = d.optional ? " [optional]" : " [REQUIRED]";
      lines.push(`    · [#${d.id}] ${d.name} => ${d.status}${opt} (${d.targetKeys.join(", ")})`);
      if (d.missingMarkers.length > 0) {
        lines.push(`        缺失标记: ${d.missingMarkers.join(" | ")}`);
      }
      if (d.files.length > 0) {
        lines.push(`        目标文件: ${d.files[0]}`);
      }
    }
  }
  return lines.join("\n");
}
