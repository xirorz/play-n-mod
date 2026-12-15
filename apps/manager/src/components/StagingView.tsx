import React, { useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  HardDriveDownload,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { ManagerState } from "../types";
import {
  Checkbox,
  Pill,
  cleanupActionTone,
  normalizeDisplayPath,
  stagingKindTone,
} from "./ui";

export function StagingView({
  state,
  hooks,
  onChangeStagingMode,
  onApplyStage,
  onRevertStage,
  onToggleAutoRevert,
}: {
  state: ManagerState;
  hooks: { linuxBashSnippet: string; windowsCmdSnippet: string } | null;
  onChangeStagingMode: (mode: "copy" | "symlink") => void;
  onApplyStage: () => void;
  onRevertStage: (preserveCoreLoaders: boolean) => void;
  onToggleAutoRevert: (enabled: boolean) => void;
}) {
  const [expandAllOps, setExpandAllOps] = useState(false);

  const plan = state.stagePlan;
  const allActions = plan.actions;
  const cleanupActions = plan.cleanupActions ?? [];
  const collapsed = !expandAllOps && allActions.length > 20;

  const visibleActions = collapsed
    ? [
        ...allActions.filter((a) => !/\.(png|jpg|jpeg|webp|dds)$/i.test(a.targetRel)),
        ...allActions.filter((a) => /\.(png|jpg|jpeg|webp|dds)$/i.test(a.targetRel)),
      ].slice(0, 14)
    : allActions;

  const hiddenCount = allActions.length - visibleActions.length;

  return (
    <div className="space-y-5 w-full">
      {/* Header / Inspector Controls Card */}
      <div className="vd-card p-5 space-y-4">
        <div>
          <h1 className="font-display text-2xl leading-tight font-semibold text-[#E8EAF2]">
            Staging Inspector
          </h1>
          <p className="text-sm text-[#9AA1B8] mt-1">
            Dry-run preview: every planned write, shown before anything touches the disk.
          </p>
        </div>

        {/* 4-column metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
          <div>
            <div className="vd-label">Active Layer</div>
            <div className="text-[0.9375rem] font-semibold text-[#E8EAF2] mt-1">
              {state.activeLayer?.profile.name ?? state.activeLayerId}
            </div>
          </div>
          <div>
            <div className="vd-label">Active Profile</div>
            <div className="text-[0.9375rem] font-semibold text-[#E8EAF2] mt-1">
              {state.profiles.find((p) => p.id === state.activeProfileId)?.name ??
                state.activeProfileId}
            </div>
          </div>
          <div>
            <div className="vd-label">Queued Ops</div>
            <div className="text-[0.9375rem] font-semibold text-[#E8EAF2] mt-1">
              {allActions.length} stage · {cleanupActions.length} cleanup
            </div>
          </div>
          <div>
            <div className="vd-label">Target Mods Dir</div>
            <div
              className="font-mono text-[0.8125rem] text-[#E8EAF2] mt-1 truncate"
              title={plan.targetModsDir || "Not configured"}
            >
              {plan.targetModsDir
                ? normalizeDisplayPath(plan.targetModsDir, state.paths.platform)
                : "Not configured"}
            </div>
          </div>
        </div>

        {/* Mode + Action buttons */}
        <div className="pt-3 border-t border-[#272D3E] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="vd-label">Staging Mode</span>
            <div className="inline-flex rounded-[8px] bg-[#0A0C12] border border-[#353C52] p-0.5">
              {(["copy", "symlink"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeStagingMode(mode)}
                  className={`h-8 px-3.5 rounded-[6px] text-[0.8125rem] font-semibold transition-colors cursor-pointer ${
                    state.stagingMode === mode
                      ? "bg-[#FF4F9A] text-[#0A0C12]"
                      : "text-[#9AA1B8] hover:text-[#E8EAF2]"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
            <span className="text-[0.8125rem] text-[#9AA1B8]">
              {state.stagingMode === "copy"
                ? "Copies files: safest with Proton and cross-drive libraries."
                : "Symlinks files cleanly without duplicating large asset packs."}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onRevertStage(true)}
              className="h-10 px-4 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] text-sm font-medium text-[#E8EAF2] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 text-[#9AA1B8]" strokeWidth={1.75} />
              Unstage Scripts (Keep Core)
            </button>
            <button
              type="button"
              onClick={() => onRevertStage(false)}
              className="h-10 px-4 rounded-[8px] bg-[#FF6474]/12 hover:bg-[#FF6474]/22 border border-[#FF6474]/35 text-sm font-semibold text-[#FF6474] cursor-pointer"
            >
              Full Revert
            </button>
            <button
              type="button"
              disabled={plan.blocked || allActions.length === 0}
              onClick={onApplyStage}
              className="h-10 px-4 rounded-[8px] bg-[#FF4F9A] hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed text-sm font-semibold text-[#0A0C12] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <HardDriveDownload className="w-4 h-4 stroke-[2]" />
              Stage Enabled Mods Now
            </button>
          </div>
        </div>
      </div>

      {/* Loader Guardrails Warning Banner */}
      {plan.loaderWarnings.length > 0 && (
        <div className="rounded-[12px] bg-[#11141D] border border-[#F5B544]/45 p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#F5B544]">
            <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            Loader guardrails
          </div>
          {plan.loaderWarnings.map((w, i) => (
            <div key={i} className="text-[12.5px] text-[#E8EAF2]/90 pl-6 leading-snug">
              {w}
            </div>
          ))}
        </div>
      )}

      {/* Staging Blocked Banner */}
      {(plan.conflicts.length > 0 || plan.abiWarnings.length > 0) && (
        <div className="rounded-[12px] bg-[#11141D] border border-[#FF6474]/45 p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#FF6474]">
            <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            Staging blocked: {plan.conflicts.length + plan.abiWarnings.length} issue(s). Launch is
            disabled until they&apos;re resolved.
          </div>
          {plan.conflicts.map((c, i) => (
            <div key={`c-${i}`} className="text-[12.5px] text-[#E8EAF2]/90 pl-6 font-mono">
              {c.message}
            </div>
          ))}
          {plan.abiWarnings.map((w, i) => (
            <div key={`a-${i}`} className="text-[12.5px] text-[#E8EAF2]/90 pl-6 font-mono">
              {w}
            </div>
          ))}
        </div>
      )}

      {/* 3 KPI Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div className="vd-card p-4 flex items-center gap-3.5">
          <div className="min-w-[2.75rem] flex items-center justify-center font-display text-2xl font-bold text-[#3BE1D0]">
            {plan.coreSyncActions}
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#E8EAF2]">
              <ShieldCheck className="w-4 h-4 text-[#3DDC97]" strokeWidth={1.75} />
              Core Dual-Path Sync
            </div>
            <div className="text-[0.8125rem] text-[#9AA1B8]">
              Loader DLLs mirrored to game + runner
            </div>
          </div>
        </div>

        <div className="vd-card p-4 flex items-center gap-3.5">
          <div className="min-w-[2.75rem] flex items-center justify-center font-display text-2xl font-bold text-[#9AA2FF]">
            {plan.svgConversions}
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#E8EAF2]">
              <CheckCircle2 className="w-4 h-4 text-[#3BE1D0]" strokeWidth={1.75} />
              Proton SVG→PNG Auto-Raster
            </div>
            <div className="text-[0.8125rem] text-[#9AA1B8]">
              SVGs WebKit-on-Proton can&apos;t decode
            </div>
          </div>
        </div>

        <div className="vd-card p-4 flex items-center gap-3.5">
          <div className="shrink-0">
            <Pill tone={plan.needsSaveBackup ? "ok" : "neutral"}>
              {plan.needsSaveBackup ? "Armed" : "Idle"}
            </Pill>
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#E8EAF2]">
              <Archive className="w-4 h-4 text-[#9AA1B8]" strokeWidth={1.75} />
              Pre-Launch Save Backup
            </div>
            <div className="text-[0.8125rem] text-[#9AA1B8]">
              {plan.needsSaveBackup
                ? "Snapshot before files are written"
                : "All enabled mods save-safe"}
            </div>
          </div>
        </div>
      </div>

      {/* Planned Staging Operations Table */}
      <div className="vd-card overflow-hidden">
        <div className="px-4 py-3.5 border-b border-[#272D3E] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="font-display text-base font-semibold text-[#E8EAF2]">
              Planned Staging Operations
            </span>
            <Pill tone="neutral" mono>
              {allActions.length}
            </Pill>
          </div>
          {allActions.length > 20 && (
            <button
              type="button"
              onClick={() => setExpandAllOps((v) => !v)}
              className="text-[0.8125rem] font-medium text-[#3BE1D0] hover:underline cursor-pointer"
            >
              {collapsed ? `Show all ${allActions.length}` : "Collapse"}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#0A0C12]/60 border-b border-[#272D3E]">
                <th className="px-4 py-3 vd-label">Mod</th>
                <th className="px-4 py-3 vd-label">Action</th>
                <th className="px-4 py-3 vd-label">Target Path</th>
                <th className="px-4 py-3 vd-label text-right">SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#272D3E]">
              {allActions.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-8 text-center text-sm text-[#7F869E]"
                  >
                    No library mods currently enabled in profile &quot;
                    {state.activeProfileId}&quot;.
                  </td>
                </tr>
              ) : (
                <>
                  {visibleActions.map((a, idx) => (
                    <tr key={idx} className="hover:bg-[#1E2332]/60 transition-colors">
                      <td className="px-4 py-3 text-[0.8125rem] font-medium text-[#E8EAF2] whitespace-nowrap">
                        {a.modName}
                      </td>
                      <td className="px-4 py-3">
                        <Pill tone={stagingKindTone(a.kind)} mono>
                          {a.kind}
                        </Pill>
                      </td>
                      <td className="px-4 py-3 font-mono text-[0.8125rem] text-[#9AA1B8] break-all">
                        {a.targetRel}
                      </td>
                      <td className="px-4 py-3 font-mono text-[0.8125rem] text-[#7F869E] text-right whitespace-nowrap">
                        {a.sha256.slice(0, 12)}
                      </td>
                    </tr>
                  ))}
                  {collapsed && hiddenCount > 0 && (
                    <tr className="bg-[#0A0C12]/40">
                      <td colSpan={4} className="px-4 py-3 text-[0.8125rem] text-[#7F869E]">
                        + {hiddenCount} additional assets collapsed (plugins, scripts and configs
                        shown first)
                      </td>
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Planned Cleanup & Preservation Table */}
      {cleanupActions.length > 0 && (
        <div className="vd-card overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[#272D3E]">
            <div className="font-display text-base font-semibold text-[#E8EAF2]">
              Planned Cleanup &amp; Preservation
            </div>
            <div className="text-[0.8125rem] text-[#9AA1B8] mt-0.5">
              Core loaders and your edited <code className="font-mono">.ini</code> files are never
              removed.
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#0A0C12]/60 border-b border-[#272D3E]">
                  <th className="px-4 py-3 vd-label">Action</th>
                  <th className="px-4 py-3 vd-label">Target Path</th>
                  <th className="px-4 py-3 vd-label">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#272D3E]">
                {cleanupActions.map((ca, i) => (
                  <tr key={i} className="hover:bg-[#1E2332]/60 transition-colors">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Pill tone={cleanupActionTone(ca.action)} mono>
                        {ca.action}
                      </Pill>
                    </td>
                    <td className="px-4 py-3 font-mono text-[0.8125rem] text-[#E8EAF2] break-all">
                      {ca.destPath}
                    </td>
                    <td className="px-4 py-3 text-[0.8125rem] text-[#9AA1B8]">{ca.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Apply-on-Launch CLI Card */}
      {hooks && (
        <div className="vd-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-display text-base font-semibold text-[#E8EAF2]">
                Apply-on-Launch CLI
              </div>
              <p className="text-[0.8125rem] text-[#9AA1B8] mt-0.5">
                Use these in Steam launch options or your own scripts. Play &apos;n&apos; Mod stages, runs nothing
                in between, and reverts.
              </p>
            </div>
            <Checkbox
              checked={state.autoRevertOnExit}
              onChange={onToggleAutoRevert}
              label="Auto-revert on exit"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="vd-label">Linux · Bash</div>
              <pre className="rounded-[8px] bg-[#0A0C12] border border-[#272D3E] p-3.5 font-mono text-[0.8125rem] leading-relaxed text-[#9AA1B8] overflow-x-auto">
                {hooks.linuxBashSnippet}
              </pre>
            </div>
            <div className="space-y-1.5">
              <div className="vd-label">Windows · CMD</div>
              <pre className="rounded-[8px] bg-[#0A0C12] border border-[#272D3E] p-3.5 font-mono text-[0.8125rem] leading-relaxed text-[#9AA1B8] overflow-x-auto">
                {hooks.windowsCmdSnippet}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
