import React, { useState } from "react";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  ShieldAlert,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import {
  InstalledGameMod,
  LibraryModRecord,
  ManagerState,
  RuntimeStatus,
} from "../types";
import {
  Checkbox,
  Pill,
  formatBytes,
  formatModTargetSummary,
  verdictTone,
} from "./ui";

export function MyModsView({
  state,
  runtimeBusyId,
  runtimeConflictPrompt,
  helperBusyKey,
  overrideBusy,
  importing = false,
  onImportFile,
  onToggleMod,
  onRemoveMod,
  onInstallRuntime,
  onEnableViseOverride,
  onCancelConflict,
  onOpenHelperConfirm,
  onInspectPe,
}: {
  state: ManagerState;
  runtimeBusyId: string | null;
  runtimeConflictPrompt: { runtime: RuntimeStatus; warning: string } | null;
  helperBusyKey: string | null;
  overrideBusy: boolean;
  importing?: boolean;
  onImportFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onToggleMod: (modId: string, enabled: boolean) => void;
  onRemoveMod: (modId: string) => void;
  onInstallRuntime: (runtimeId: string, force?: boolean) => void;
  onEnableViseOverride: () => void;
  onCancelConflict: () => void;
  onOpenHelperConfirm: (mod: LibraryModRecord, helperName: string, helperRelPath: string, helperSha: string) => void;
  onInspectPe: (mod: InstalledGameMod) => void;
}) {
  const [expandedModFiles, setExpandedModFiles] = useState<Record<string, boolean>>({});

  const missingRuntimes = (state.runtimes ?? []).filter(
    (r) => !r.installed && r.requiredByModIds.length > 0
  );
  const viseRuntime = (state.runtimes ?? []).find((r) => r.spec.id === "vise");
  const needsViseOverrideBanner =
    state.paths.platform === "linux" &&
    Boolean(viseRuntime?.installed) &&
    (viseRuntime?.requiredByModIds.length ?? 0) > 0 &&
    viseRuntime?.protonOverride?.configured === false;
  const viseOverrideActive =
    state.paths.platform === "linux" && viseRuntime?.protonOverride?.configured === true;

  const renderLoaderLabel = (loader?: string) => {
    if (loader === "vise") return "VISE";
    if (loader === "vicehook") return "ViceHook";
    if (loader === "universal") return "Universal";
    return "ScriptHook VI";
  };

  return (
    <div className="space-y-8 w-full">
      {/* Section 1: Managed Mod Library */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl leading-tight font-semibold text-[#E8EAF2]">
              Managed Mod Library
            </h1>
            <p className="text-sm text-[#9AA1B8] mt-1">
              Isolated staging: mods live in your library and are copied or linked into the layer
              only at launch. Drag &amp; drop{" "}
              <code className="font-mono text-[#3BE1D0]">.zip</code>,{" "}
              <code className="font-mono text-[#3BE1D0]">.asi</code>,{" "}
              <code className="font-mono text-[#3BE1D0]">.lua</code>, or{" "}
              <code className="font-mono text-[#3BE1D0]">.luau</code> files anywhere in this window
              to import.
            </p>
          </div>
          <label
            className={`h-11 px-5 rounded-[8px] bg-[#FF4F9A] text-[#0A0C12] text-sm font-semibold inline-flex items-center gap-2 transition shrink-0 ${
              importing ? "opacity-60 pointer-events-none" : "hover:brightness-110 cursor-pointer"
            }`}
          >
            <Upload className="w-4 h-4 stroke-[2]" />
            {importing ? "Importing…" : "Import .zip / .asi / .lua / .luau"}
            <input
              type="file"
              multiple
              disabled={importing}
              accept=".zip,.asi,.dll,.lua,.luau,.ini,.json"
              onChange={onImportFile}
              className="hidden"
            />
          </label>
        </div>

        {/* Missing Required Runtime Banner(s) */}
        {missingRuntimes.map((rt) => (
          <div
            key={rt.spec.id}
            className="rounded-[12px] bg-[#11141D] border border-[#FF6474]/45 p-4 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <AlertTriangle
                className="w-5 h-5 text-[#FF6474] shrink-0 mt-0.5"
                strokeWidth={1.75}
              />
              <div className="space-y-1 min-w-0">
                <div className="text-[0.9375rem] font-semibold text-[#E8EAF2]">
                  {rt.spec.name} is required but not installed
                </div>
                <div className="text-[0.8125rem] text-[#9AA1B8]">
                  Needed by{" "}
                  <span className="text-[#E8EAF2] font-semibold">
                    {rt.requiredByModNames.join(" and ")}
                  </span>
                  . Installs to{" "}
                  <span className="font-mono text-[#E8EAF2]">
                    {rt.installDir || "Configure active layer first"}
                  </span>
                </div>
                {(rt.platformNotes?.length ?? 0) > 0 && (
                  <div className="space-y-0.5 pt-0.5">
                    {rt.platformNotes!.map((note, idx) => (
                      <div key={idx} className="text-[0.8125rem] text-[#FF4F9A]/90 leading-snug">
                        {note}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={rt.spec.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="h-9 px-3.5 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] text-[0.8125rem] font-medium text-[#E8EAF2] inline-flex items-center gap-1.5"
              >
                GitHub {rt.spec.repoSlug}
                <ExternalLink className="w-3.5 h-3.5 text-[#9AA1B8]" strokeWidth={1.75} />
              </a>
              <button
                type="button"
                disabled={!rt.installDir || runtimeBusyId === rt.spec.id}
                onClick={() => onInstallRuntime(rt.spec.id, false)}
                className="h-9 px-4 rounded-[8px] bg-[#FF6474] hover:brightness-110 disabled:opacity-45 text-[#0A0C12] text-[0.8125rem] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 stroke-[2]" />
                {runtimeBusyId === rt.spec.id
                  ? "Downloading…"
                  : `Download & Install ${rt.spec.name}`}
              </button>
            </div>
          </div>
        ))}

        {/* Linux VISE Proton DLL Override Banner */}
        {needsViseOverrideBanner && (
          <div className="rounded-[12px] bg-[#11141D] border border-[#F5B544]/45 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <AlertTriangle
                className="w-5 h-5 text-[#F5B544] shrink-0 mt-0.5"
                strokeWidth={1.75}
              />
              <div className="space-y-1 min-w-0">
                <div className="text-[0.9375rem] font-semibold text-[#E8EAF2]">
                  VISE needs the Wine/Proton <code className="font-mono">xinput1_4</code> override on Linux
                </div>
                <div className="text-[0.8125rem] text-[#9AA1B8] leading-snug">
                  Proton ignores VISE&apos;s <code className="font-mono text-[#E8EAF2]">xinput1_4.dll</code> proxy until{" "}
                  <code className="font-mono text-[#E8EAF2]">&quot;xinput1_4&quot;=&quot;native,builtin&quot;</code> is enabled in your prefix{" "}
                  <code className="font-mono text-[#E8EAF2]">user.reg</code> (also applied automatically on launch).
                  {!viseRuntime?.protonOverride?.userRegPath && (
                    <span className="text-[#F5B544]">
                      {" "}Set Linux WINEPREFIX in Paths &amp; Runtime or launch the game once first.
                    </span>
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={overrideBusy || !viseRuntime?.protonOverride?.userRegPath}
              onClick={onEnableViseOverride}
              className="h-9 px-4 rounded-[8px] bg-[#F5B544] hover:brightness-110 disabled:opacity-45 text-[#0A0C12] text-[0.8125rem] font-semibold cursor-pointer shrink-0"
            >
              {overrideBusy ? "Applying…" : "Enable Proton Override"}
            </button>
          </div>
        )}

        {/* Hook Conflict Banner */}
        {runtimeConflictPrompt && (
          <div className="rounded-[12px] bg-[#11141D] border border-[#F5B544]/45 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <ShieldAlert
                className="w-5 h-5 text-[#F5B544] shrink-0 mt-0.5"
                strokeWidth={1.75}
              />
              <div className="space-y-1 min-w-0">
                <div className="text-[13.5px] font-semibold text-[#F5B544]">
                  Hook conflict ({runtimeConflictPrompt.runtime.spec.name})
                </div>
                <div className="text-[12.5px] text-[#E8EAF2]/90 leading-relaxed">
                  {runtimeConflictPrompt.warning}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onCancelConflict}
                className="h-8 px-3 rounded-[8px] bg-transparent hover:bg-[#1E2332] text-[12.5px] font-medium text-[#9AA1B8] hover:text-[#E8EAF2] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={runtimeBusyId === runtimeConflictPrompt.runtime.spec.id}
                onClick={() =>
                  onInstallRuntime(runtimeConflictPrompt.runtime.spec.id, true)
                }
                className="h-8 px-3.5 rounded-[8px] bg-[#F5B544]/15 hover:bg-[#F5B544]/25 border border-[#F5B544]/45 text-[12.5px] font-semibold text-[#F5B544] cursor-pointer"
              >
                {runtimeBusyId === runtimeConflictPrompt.runtime.spec.id
                  ? "Installing…"
                  : "Install Anyway"}
              </button>
            </div>
          </div>
        )}

        {/* Mod Cards List */}
        {state.library.length === 0 ? (
          <div className="vd-card border-dashed border-[#353C52] p-8 text-center text-sm text-[#9AA1B8] space-y-2">
            <div className="inline-flex items-center justify-center w-10 h-10 rounded-[10px] bg-[#FF4F9A]/15 text-[#FF4F9A] mb-1">
              <Upload className="w-5 h-5 stroke-[1.75]" />
            </div>
            <div className="text-[#E8EAF2] font-semibold">
              Your isolated library is empty
            </div>
            <div>
              Drag &amp; drop local{" "}
              <code className="font-mono text-[#3BE1D0]">.zip</code>,{" "}
              <code className="font-mono text-[#3BE1D0]">.asi</code>,{" "}
              <code className="font-mono text-[#3BE1D0]">.lua</code>, or{" "}
              <code className="font-mono text-[#3BE1D0]">.luau</code> mod files anywhere in this
              window, or click the <strong className="text-[#E8EAF2]">Import</strong> button above.
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            {state.library.map((mod) => {
              const isExpanded = Boolean(expandedModFiles[mod.manifest.id]);
              const hasManyFiles = mod.manifest.files.length > 1;
              const isRejected = mod.verdict === "REJECT";
              const rawLinuxNotes =
                state.paths.platform === "linux" ? mod.linuxNotes ?? [] : [];
              const linuxNotes =
                mod.manifest.loader === "vise" && viseOverrideActive
                  ? rawLinuxNotes.filter((n) => !n.includes("ensure your launcher/Proton setup enables"))
                  : rawLinuxNotes;
              const excludedHelpers = mod.manifest.excludedHelpers ?? [];
              const helperTools = mod.manifest.helperTools ?? [];
              const isWindowsOnly =
                Boolean(mod.windowsOnly) ||
                (Array.isArray(mod.manifest.platforms) &&
                  mod.manifest.platforms.length > 0 &&
                  !mod.manifest.platforms.includes("linux-proton"));
              const isMissingRuntime =
                mod.enabled &&
                (state.runtimes ?? []).some(
                  (r) => !r.installed && r.requiredByModIds.includes(mod.manifest.id)
                );
              const hasIniFile = mod.manifest.files.some((f) =>
                f.target.toLowerCase().endsWith(".ini")
              );

              return (
                <div key={mod.manifest.id} className="vd-card p-5 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <div className="pt-0.5">
                        <Checkbox
                          checked={mod.enabled && !isRejected}
                          disabled={isRejected}
                          ariaLabel={`Enable ${mod.manifest.name}`}
                          onChange={(checked) => onToggleMod(mod.manifest.id, checked)}
                        />
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Title + Badges */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-base font-semibold text-[#E8EAF2]">
                            {mod.manifest.name}
                          </span>
                          <span className="font-mono text-[0.8125rem] text-[#7F869E]">
                            v{mod.manifest.version}
                          </span>
                          <Pill tone={verdictTone(mod.verdict)}>{mod.verdict}</Pill>
                          <Pill tone="neutral">{renderLoaderLabel(mod.manifest.loader)}</Pill>
                          {isWindowsOnly && <Pill tone="wa">Windows Only</Pill>}
                          {!isWindowsOnly && rawLinuxNotes.length > 0 && (
                            <Pill tone="in">Linux: Proton Proxy</Pill>
                          )}
                          {!isWindowsOnly && mod.manifest.loader === "vise" && viseOverrideActive && (
                            <Pill tone="ok">Proton Override Active</Pill>
                          )}
                          {mod.manifest.category === "core" && (
                            <Pill tone="ok">Core Protected</Pill>
                          )}
                          {mod.manifest.touchesSave && (
                            <Pill tone="cy">Auto-Backup On Stage</Pill>
                          )}
                          {excludedHelpers.length > 0 && (
                            <Pill tone="neutral">Optional Helper Excluded</Pill>
                          )}
                          {isMissingRuntime && <Pill tone="er">Runtime Missing</Pill>}
                        </div>

                        {/* Summary */}
                        <div className="text-sm text-[#9AA1B8] leading-snug">
                          {mod.manifest.summary}
                        </div>

                        {/* Target Path + Toggle Files */}
                        <div className="flex flex-wrap items-center gap-2.5 text-[0.8125rem]">
                          <span className="font-mono text-[#E8EAF2] break-all">
                            {formatModTargetSummary(mod.manifest.files)}
                          </span>
                          {hasManyFiles && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedModFiles((prev) => ({
                                  ...prev,
                                  [mod.manifest.id]: !prev[mod.manifest.id],
                                }))
                              }
                              className="text-[0.8125rem] font-medium text-[#3BE1D0] hover:underline cursor-pointer"
                            >
                              {isExpanded ? "Hide files" : "Show files"}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right actions + SHA */}
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <div className="flex items-center gap-2">
                        {helperTools.map((ht) => {
                          const busyKey = `${mod.manifest.id}:${ht.relPath}`;
                          return (
                            <button
                              key={ht.relPath}
                              type="button"
                              disabled={helperBusyKey === busyKey}
                              onClick={() =>
                                onOpenHelperConfirm(mod, ht.name, ht.relPath, ht.sha256)
                              }
                              className="h-9 px-3 rounded-[8px] bg-[#F5B544]/10 hover:bg-[#F5B544]/20 border border-[#F5B544]/40 text-[0.8125rem] font-semibold text-[#F5B544] inline-flex items-center gap-1.5 cursor-pointer"
                              title={`Explicitly run companion tool ${ht.name} in staged mod folder`}
                            >
                              <Terminal className="w-4 h-4" strokeWidth={1.75} />
                              {helperBusyKey === busyKey
                                ? "Running…"
                                : `Run Helper Tool ( ${ht.name} )`}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          aria-label={`Remove ${mod.manifest.name}`}
                          onClick={() => onRemoveMod(mod.manifest.id)}
                          className="w-9 h-9 rounded-[8px] bg-transparent hover:bg-[#FF6474]/15 text-[#7F869E] hover:text-[#FF6474] inline-flex items-center justify-center transition-colors cursor-pointer"
                          title="Remove from library"
                        >
                          <Trash2 className="w-[1.125rem] h-[1.125rem]" strokeWidth={1.75} />
                        </button>
                      </div>
                      <span className="font-mono text-xs text-[#7F869E]">
                        {mod.packageSha256.slice(0, 12)}…
                      </span>
                    </div>
                  </div>

                  {/* Expanded File Tree */}
                  {isExpanded && hasManyFiles && (
                    <div className="ml-8 rounded-[8px] bg-[#0A0C12] border border-[#272D3E] p-3.5 max-h-48 overflow-y-auto font-mono text-[0.8125rem] text-[#9AA1B8] space-y-0.5">
                      {mod.manifest.files.map((f, i) => (
                        <div key={i} className="truncate">
                          {f.target}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Advisory lines (chevron-prefixed) */}
                  {(linuxNotes.length > 0 ||
                    excludedHelpers.length > 0 ||
                    hasIniFile ||
                    isRejected) && (
                    <div className="ml-8 space-y-1 pt-0.5 text-[0.8125rem] leading-snug">
                      {linuxNotes.length > 0 && (
                        <div className="text-[#F5B544]">› {linuxNotes.join(" · ")}</div>
                      )}
                      {excludedHelpers.length > 0 && (
                        <div className="text-[#9AA1B8]">
                          › Optional helper excluded by security filter (
                          <span className="font-mono text-[#E8EAF2]">
                            {excludedHelpers.join(", ")}
                          </span>
                          ) — core mod files are staged; check the mod&apos;s original README if
                          you want optional extras.
                        </div>
                      )}
                      {hasIniFile && !isRejected && (
                        <div className="text-[#7F869E]">
                          › Your edits to staged <code className="font-mono">.ini</code> config
                          files are kept on every rescan and restage.
                        </div>
                      )}
                      {isRejected && (
                        <div className="text-[#7F869E]">
                          › Rejected mods stay in the library for inspection but can&apos;t be
                          enabled.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Detected in Active Game Folder */}
      <section className="space-y-3.5">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#E8EAF2]">
            Detected in Active Game Folder
          </h2>
          <p className="text-sm text-[#9AA1B8] mt-0.5">
            Live read-only PE scan of <code className="font-mono">.asi</code> plugins and loader
            DLLs already in the game and runner directories. Nothing here is changed by Play &apos;n&apos; Mod.
          </p>
        </div>

        {state.installedGameMods.length === 0 ? (
          <div className="vd-card p-5 text-sm text-[#9AA1B8]">
            No active plugins or loader DLLs detected in the configured game/runner directories.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {state.installedGameMods.map((m) => (
              <div
                key={m.absPath}
                className="vd-card p-5 flex flex-col justify-between gap-3.5"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[0.9375rem] font-semibold text-[#E8EAF2] truncate">
                          {m.filename}
                        </span>
                        <Pill tone={m.kind === "core" ? "pk" : "neutral"}>
                          {m.kind.toUpperCase()}
                        </Pill>
                      </div>
                      <div className="font-mono text-[0.8125rem] text-[#9AA1B8] mt-0.5 truncate">
                        {m.relPath}
                      </div>
                    </div>

                    <Pill tone={verdictTone(m.pe.verdict)}>
                      {m.pe.verdict} ({m.pe.riskScore}/100)
                    </Pill>
                  </div>

                  <div className="space-y-1.5 text-[0.8125rem]">
                    <div className="flex items-baseline gap-3">
                      <span className="vd-label w-16 shrink-0">Exports</span>
                      <span className="font-mono text-[#E8EAF2] truncate">
                        {m.pe.exports.join(", ") || "none"}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-3">
                      <span className="vd-label w-16 shrink-0">Imports</span>
                      <span className="font-mono text-[#9AA1B8] truncate">
                        {Object.keys(m.pe.imports).join(", ") || "none"}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#272D3E] flex items-center justify-between gap-2 text-[0.8125rem]">
                  <span className="font-mono text-[#7F869E]">
                    {formatBytes(m.pe.sizeBytes)} · {m.pe.sha256.slice(0, 12)}…
                  </span>
                  <button
                    type="button"
                    onClick={() => onInspectPe(m)}
                    className="text-[#3BE1D0] hover:underline font-medium cursor-pointer"
                  >
                    Inspect Imports &amp; Findings →
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
