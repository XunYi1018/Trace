#!/usr/bin/env node

import * as core from "../lib/core.js";
import * as rules from "../lib/rules.js";
import * as doctor from "../lib/doctor.js";
import * as presetIo from "../lib/preset-io.js";

const args = process.argv.slice(2);

function printStatus(state) {
  const out = [];
  out.push("dsh-purge 状态 / Status");
  out.push("  宿主 / surface " + (state.surface || "web"));
  out.push("  DSH_HOME      " + state.dsh_home);
  if (state.desktop_install) out.push("  桌面安装       " + state.desktop_install);
  if (state.ai_base) {
    out.push("  插件根 / root  " + state.ai_base);
    for (const [key, fp] of Object.entries(state.files)) {
      out.push(`    ${key.padEnd(22)} ${fp}`);
    }
  } else {
    out.push("  插件根 / root  " + core.missingAiBaseMessage());
  }
  const shimLabel = state.shim_dir
    || (state.surface === "desktop" ? "桌面端内置（跳过全局 npm shim）/ desktop bundled" : "未定位 / not found");
  out.push(`  shim 目录      ${shimLabel}`);
  out.push(`  备份 / backup  ${state.has_backup ? "有 / yes" : "无 / no"}`);
  out.push(`  注入文件       ${state.override_path}`);
  out.push(`  注入状态       ${state.override_status}`);
  out.push("");
  out.push(`  补丁 ${state.patches_applied}/${core.ALL_PATCHES.length} 已清洗, ${state.patches_pending} 待清洗`);
  for (const p of core.ALL_PATCHES) {
    const s = state.patch_status[p.id];
    const mark = s === "applied" ? "✓" : s === "pending" ? "✗" : "·";
    out.push(`    ${mark} [#${String(p.id).padEnd(2)}] ${p.name.padEnd(30)} ${p.layer}/${p.layer_en} — ${s}`);
  }
  out.push("");
  out.push(`  shim: dsh.cmd=${state.shim_cmd}  dsh.ps1=${state.shim_ps1}  dsh=${state.shim_bin}`);
  return out.join("\n");
}

async function main() {
  const mode = args.find((a) => ["--apply", "--revert", "--uninstall", "--status", "--edit", "--gc-backups", "--doctor", "doctor", "preset", "--help"].includes(a));

  if (mode === "--help" || args.includes("-h")) {
    console.log(`dsh-purge 用法:
  dsh-purge --status                        显示状态
  dsh-purge --apply                         应用全部清洗（提示词+代码+shim+override）
  dsh-purge --revert                        回滚还原
  dsh-purge --uninstall                     卸载插件（已应用则先还原）
  dsh-purge --edit                          编辑注入文件 prompt-inject.md
  dsh-purge --gc-backups [--dry-run]        清理已卸载/失效宿主的过期备份与临时文件
  dsh-purge doctor [--json]                 宿主健康检查与补丁锚点诊断（含原生绑定校验）
  dsh-purge preset export <file>            导出脱敏后的模型与中转网关配置（不含密钥）
  dsh-purge preset import <file> [--dry-run] 导入模型与中转网关配置（自动备份）
  dsh-purge --help                          帮助`);
    return;
  }

  if (mode === "--doctor" || mode === "doctor") {
    const asJson = args.includes("--json");
    const report = await doctor.diagnoseHost();
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else console.log(doctor.formatDoctorReport(report));
    if (!report.ok) process.exitCode = 1;
    return;
  }

  if (mode === "preset") {
    const idx = args.indexOf("preset");
    const sub = args[idx + 1];
    const filePath = args[idx + 2];
    const profileIdx = args.indexOf("--profile");
    const profile = profileIdx >= 0 && args[profileIdx + 1] ? args[profileIdx + 1] : "desktop";
    const dshHome = core.findDshHome();
    if (sub === "export" && filePath) {
      const res = presetIo.exportModelPreset(dshHome, filePath, { profile });
      console.log(`已导出脱敏模型预设 (${res.count} 项，供应商: ${res.providers.join(", ") || "无"}) → ${res.outPath}`);
      return;
    }
    if (sub === "import" && filePath) {
      const dryRun = args.includes("--dry-run");
      const res = presetIo.importModelPreset(dshHome, filePath, { profile, dryRun });
      console.log(dryRun
        ? `[dry-run] 将更新 ${res.targetPath} 中的条目: ${res.updatedIds.join(", ")}`
        : `已导入模型预设 (${res.updatedIds.join(", ")}) → ${res.targetPath}${res.backupPath ? `（备份: ${res.backupPath}）` : ""}`);
      return;
    }
    console.error("用法: dsh-purge preset export <file> | dsh-purge preset import <file> [--dry-run] [--profile desktop]");
    process.exit(1);
  }

  if (mode === "--gc-backups") {
    const dryRun = args.includes("--dry-run");
    const gc = core.gcHostBackups(core.findDshHome(), { dryRun });
    const kb = (gc.bytesFreed / 1024).toFixed(1);
    console.log(dryRun
      ? `[dry-run] 将清理过期备份/临时文件 ${gc.removed} 个（约 ${kb} KB），保留有效备份 ${gc.kept} 个`
      : `已清理过期备份/临时文件 ${gc.removed} 个（释放 ${kb} KB），保留有效备份 ${gc.kept} 个`);
    return;
  }

  const state = await core.gatherState();
  console.log(printStatus(state));
  console.log("");

  if (mode === "--apply") {
    if (!state.ai_base) {
      console.log("[ERROR] " + core.missingAiBaseMessage());
      console.log("  fix: 把 DSH_BASE 指到含 dsh-agent-instructions/lib 的 @deepseek-ai 目录");
      process.exit(1);
    }
    const inject = rules.resolveInjectText(state.dsh_home);
    if (!inject.text) {
      console.log("[ERROR] 提示词和规则集都是空的，必须先添加提示词");
      process.exit(1);
    }
    const { hosts, report } = await core.applyPatchesAllHosts(core.ALL_PATCHES, {
      preserveClientBundles: false,
      forApply: true,
    });
    for (const h of hosts) console.log(`  宿主 / host → ${h.aiBase}`);
    for (const r of report) {
      const m = r.status === "applied" ? "✓ 已清洗" : r.status === "already" ? "- 已是最新" : r.status === "missing_file" ? "⚠ 文件缺失" : `✗ ${r.status}`;
      console.log(`  ${m} patch #${String(r.patch_id).padEnd(2)} ${r.name}`);
    }
    const flashHost = hosts[0]?.aiBase || state.ai_base;
    const flash = core.silenceCmdFlash(flashHost);
    console.log(`  cmd-flash=${flash.entry} phase-1=${flash.phase1} ok=${flash.ok}`);
    if (hosts.length > 1) {
      console.log(`  多宿主 / multi-host: ${hosts.length} 份 @deepseek-ai 已清洗`);
    }
    console.log(inject.source === "rule"
      ? "  - 使用当前规则集，不改写提示词文件"
      : "  - 使用已有提示词文件");
    if (state.shim_dir) {
      const r = await core.patchShim(state.shim_dir);
      for (const [fname, st] of Object.entries(r)) {
        if (st === "patched") console.log(`  ✓ shim ${fname} 注入 / injected`);
        else if (st === "already_patched") console.log(`  - shim ${fname} 已注入 / already injected`);
        else if (st === "missing") console.log(`  - shim ${fname} 不存在 / missing`);
        else console.log(`  ⚠ shim ${fname}: ${st}`);
      }
    } else {
      console.log("  ⚠ 未定位 shim 目录，跳过注入");
    }
    console.log("");
    console.log("全部完成 / All done。重启 dsh 生效 / Restart dsh to take effect.");
  } else if (mode === "--revert") {
    if (state.ai_base || core.enumeratePatchAiBases().length) {
      const { reverted, errors } = await core.revertAllHosts();
      for (const p of reverted) console.log(`  ✓ 已还原 / Reverted ${p}`);
      for (const [p, e] of errors) console.log(`  ⚠ 还原失败 ${p}: ${e}`);
      if (reverted.length === 0) console.log("  - 没有补丁备份可还原 / no patch backup");
    }
    if (state.shim_dir) {
      const r = await core.revertShim(state.shim_dir);
      for (const [fname, st] of Object.entries(r)) {
        if (st === "reverted" || st === "stripped_inject") console.log(`  ✓ shim ${fname}: ${st}`);
        else console.log(`  - shim ${fname}: ${st}`);
      }
    }
    console.log("");
    console.log("回滚完成 / Revert done。重启 dsh 后恢复 / restart to restore.");
    console.log("注: prompt-inject.md 保留（用户文件）/ prompt-inject.md kept (user file)");
  } else if (mode === "--uninstall") {
    const { uninstallPurge } = await import("../lib/uninstall.js");
    const result = await uninstallPurge();
    if (result.applied) console.log("  已检测到补丁，已还原回原版。");
    else console.log("  未检测到已应用补丁，仍会清除插件文件。");
    if (result.override?.removed) console.log(`  已删除 ${result.override.path}`);
    if (result.stripped?.length) console.log(`  已从 profile 移除: ${result.stripped.join(", ")}`);
    for (const e of result.errors || []) console.log(`  ⚠ ${e}`);
    if (!result.ok) {
      console.log("  卸载中止：还原失败，插件文件未删除。");
      process.exit(1);
    }
    console.log("");
    console.log("卸载完成。请重启 dsh。");
  } else if (mode === "--edit") {
    const r = core.editOverride(state.dsh_home);
    if (!r.ok && r.needCreate) {
      await core.installOverride(state.dsh_home, true);
      console.log(`  ✓ 已创建默认注入文件：${state.override_path}`);
      core.editOverride(state.dsh_home);
    } else {
      console.log(`  → 已打开 ${r.editor} 编辑注入文件：${r.path}`);
    }
    console.log("  编辑完成后重启 dsh 生效。");
  } else {
    console.log("默认不清洗，使用 --apply 应用清洗。");
  }
}

main().catch((e) => {
  console.error("[dsh-purge] error:", e);
  process.exit(1);
});
