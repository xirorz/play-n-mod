import React from "react";
import { ExternalLink } from "lucide-react";
import { LayerOverride, ManagerState } from "../types";
import { Checkbox, Pill, normalizeDisplayPath, openExternalUrl } from "./ui";

export function PathsRuntimeView({
  state,
  launcherInput,
  layerDrafts,
  runtimeBusyId,
  overrideBusy,
  onChangeLauncherInput,
  onSaveLauncherCommand,
  onToggleAutoRevert,
  onInstallRuntime,
  onUninstallRuntime,
  onEnableViseOverride,
  onChangeLayerDraft,
  onSelectLayer,
  onSaveLayerOverrides,
}: {
  state: ManagerState;
  launcherInput: string;
  layerDrafts: Record<string, LayerOverride>;
  runtimeBusyId: string | null;
  overrideBusy: boolean;
  onChangeLauncherInput: (val: string) => void;
  onSaveLauncherCommand: () => void;
  onToggleAutoRevert: (enabled: boolean) => void;
  onInstallRuntime: (runtimeId: string, force?: boolean) => void;
  onUninstallRuntime: (runtimeId: string) => void;
  onEnableViseOverride: () => void;
  onChangeLayerDraft: (layerId: string, patch: Partial<LayerOverride>) => void;
  onSelectLayer: (layerId: string) => void;
  onSaveLayerOverrides: () => void;
}) {
  const desktopBinary =
    state.executablePath ||
    (state.paths.platform === "win32" ? "play-n-mod.exe" : "play-n-mod");

  return (
    <div className="space-y-5 w-full">
      <div>
        <h1 className="font-display text-2xl leading-tight font-semibold text-[#E8EAF2]">
          Paths &amp; Runtime
        </h1>
        <p className="text-sm text-[#9AA1B8] mt-1">
          Where Play &apos;n&apos; Mod stages, what it launches, and which loader runtimes are present. Nothing is
          assumed: undetected paths stay undetected until you point to them.
        </p>
      </div>

      {/* Launcher Command & Lifecycle */}
      <div className="vd-card p-5 space-y-3.5">
        <div className="font-display text-base font-semibold text-[#E8EAF2]">
          Launcher Command &amp; Lifecycle
        </div>

        <div className="space-y-1.5">
          <div className="vd-label">Launcher command for {state.activeLayer?.profile.name ?? state.activeLayerId}</div>
          <input
            type="text"
            value={launcherInput}
            onChange={(e) => onChangeLauncherInput(e.target.value)}
            placeholder="/home/.../launch-desktop.sh"
            className="w-full h-10 px-3.5 rounded-[8px] bg-[#171B27] border border-[#353C52] font-mono text-[0.8125rem] text-[#E8EAF2] placeholder:text-[#7F869E]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Checkbox
            checked={state.autoRevertOnExit}
            onChange={onToggleAutoRevert}
            label="Auto-revert staged mods when game closes"
          />
          <button
            type="button"
            onClick={onSaveLauncherCommand}
            className="h-10 px-4 rounded-[8px] bg-[#FF4F9A] hover:brightness-110 text-[#0A0C12] text-sm font-semibold cursor-pointer transition"
          >
            Save for {state.activeLayer?.profile.name ?? state.activeLayerId}
          </button>
        </div>
      </div>

      {/* Loader Runtimes — 3-column grid */}
      <div className="vd-card p-5 space-y-4">
        <div>
          <div className="font-display text-base font-semibold text-[#E8EAF2]">
            Loader Runtimes
          </div>
          <p className="text-[0.8125rem] text-[#9AA1B8] mt-0.5">
            1-click installer from each project&apos;s official GitHub release, SHA-256 verified.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {(state.runtimes ?? []).map((rt) => {
            const missingRequired = !rt.installed && rt.requiredByModIds.length > 0;
            return (
              <div
                key={rt.spec.id}
                className="rounded-[10px] bg-[#171B27] border border-[#353C52] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-base font-semibold text-[#E8EAF2]">
                      {rt.spec.name}
                    </span>
                    <Pill tone={rt.installed ? "ok" : "er"}>
                      {rt.installed ? "Installed" : "Not Installed"}
                    </Pill>
                  </div>

                  {rt.requiredByModNames.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Pill tone="pk" className="whitespace-normal text-left">
                        Needed by {rt.requiredByModNames.join(", ")}
                      </Pill>
                      {rt.protonOverride && (
                        <Pill tone={rt.protonOverride.configured ? "ok" : "wa"}>
                          {rt.protonOverride.configured
                            ? "Proton Override Active"
                            : "Override Needed"}
                        </Pill>
                      )}
                    </div>
                  )}
                  {rt.requiredByModNames.length === 0 && rt.protonOverride && rt.installed && (
                    <div>
                      <Pill tone={rt.protonOverride.configured ? "ok" : "wa"}>
                        {rt.protonOverride.configured
                          ? "Proton Override Active"
                          : "Override Needed"}
                      </Pill>
                    </div>
                  )}

                  <p className="text-[0.8125rem] text-[#9AA1B8] leading-snug">
                    {rt.spec.description}
                  </p>

                  <div className="space-y-1">
                    <div className="vd-label">Install Directory</div>
                    <div className="font-mono text-xs text-[#E8EAF2] break-all leading-relaxed">
                      {rt.installDir
                        ? normalizeDisplayPath(rt.installDir, state.paths.platform)
                        : "Configure active layer first"}
                    </div>
                  </div>

                  {(rt.platformNotes?.length ?? 0) > 0 && (
                    <div className="space-y-1">
                      {rt.platformNotes!.map((note, idx) => (
                        <div
                          key={idx}
                          className="text-xs text-[#9AA2FF] leading-snug"
                        >
                          {note}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#272D3E]">
                  <a
                    href={rt.spec.repoUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => openExternalUrl(e, rt.spec.repoUrl)}
                    className="h-9 px-3 rounded-[8px] bg-[#11141D] hover:bg-[#1E2332] border border-[#353C52] text-[0.8125rem] font-medium text-[#E8EAF2] inline-flex items-center gap-1"
                  >
                    GitHub
                    <ExternalLink className="w-3.5 h-3.5 text-[#9AA1B8]" strokeWidth={1.75} />
                  </a>

                  {rt.managedByViceDock && (
                    <button
                      type="button"
                      disabled={runtimeBusyId === rt.spec.id}
                      onClick={() => onUninstallRuntime(rt.spec.id)}
                      className="h-9 px-3 rounded-[8px] bg-[#FF6474]/12 hover:bg-[#FF6474]/22 border border-[#FF6474]/35 text-[0.8125rem] font-semibold text-[#FF6474] cursor-pointer"
                    >
                      Uninstall
                    </button>
                  )}

                  {rt.protonOverride &&
                    rt.installed &&
                    !rt.protonOverride.configured && (
                      <button
                        type="button"
                        disabled={overrideBusy || !rt.protonOverride.userRegPath}
                        onClick={onEnableViseOverride}
                        className="h-9 px-3 rounded-[8px] bg-[#F5B544] hover:brightness-110 disabled:opacity-45 text-[0.8125rem] font-semibold text-[#0A0C12] cursor-pointer"
                      >
                        {overrideBusy ? "Applying…" : "Enable Override"}
                      </button>
                    )}

                  <button
                    type="button"
                    disabled={!rt.installDir || runtimeBusyId === rt.spec.id}
                    onClick={() => onInstallRuntime(rt.spec.id, false)}
                    className={`h-9 px-3.5 rounded-[8px] disabled:opacity-45 text-[0.8125rem] font-semibold cursor-pointer ${
                      missingRequired
                        ? "bg-[#FF4F9A] hover:brightness-110 text-[#0A0C12]"
                        : "bg-[#11141D] hover:bg-[#1E2332] border border-[#353C52] text-[#E8EAF2]"
                    }`}
                  >
                    {runtimeBusyId === rt.spec.id
                      ? "Downloading…"
                      : rt.installed
                      ? "Reinstall"
                      : "Download & Install"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Default Desktop / Steam Launcher */}
      <div className="vd-card p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-5 space-y-1">
          <div className="font-display text-base font-semibold text-[#E8EAF2]">
            Default Desktop / Steam Launcher
          </div>
          <p className="text-[0.8125rem] text-[#9AA1B8] leading-snug">
            Point a desktop shortcut or Steam non-Steam game here to auto-stage headlessly, run, and
            revert.
          </p>
        </div>
        <div className="lg:col-span-7 space-y-1.5">
          <pre className="rounded-[8px] bg-[#0A0C12] border border-[#272D3E] px-4 py-3 font-mono text-[0.8125rem] text-[#E8EAF2] whitespace-pre-wrap break-all leading-relaxed">
            {desktopBinary}{" "}
            <span className="text-[#FF4F9A]">--launch</span> --profile &quot;
            {state.profiles.find((p) => p.id === state.activeProfileId)?.name ??
              state.activeProfileId}
            &quot;
          </pre>
          <div className="text-xs text-[#7F869E]">
            <code className="font-mono text-[#9AA1B8]">--launch</code> skips the window: stage → run
            launcher → wait → revert. Omit it to open the full Play &apos;n&apos; Mod GUI first.
          </div>
        </div>
      </div>

      {/* Multi-Layer Runner Registry */}
      <div className="vd-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-display text-base font-semibold text-[#E8EAF2]">
              Multi-Layer Runner Registry
            </div>
            <p className="text-[0.8125rem] text-[#9AA1B8] mt-0.5">
              All {state.layers.length} supported compatibility layers. Overrides win over
              auto-detection.
            </p>
          </div>
          <button
            type="button"
            onClick={onSaveLayerOverrides}
            className="h-10 px-4 rounded-[8px] bg-[#FF4F9A] hover:brightness-110 text-[#0A0C12] text-sm font-semibold cursor-pointer transition"
          >
            Save Layer Overrides
          </button>
        </div>

        <div className="space-y-3">
          {state.layers.map((layer) => {
            const draft = layerDrafts[layer.profile.id] ?? {};
            const isActive = layer.profile.id === state.activeLayerId;
            return (
              <div
                key={layer.profile.id}
                className={`rounded-[10px] bg-[#171B27] border p-4 space-y-3 ${
                  isActive ? "border-[#FF4F9A]/50" : "border-[#353C52]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[0.9375rem] font-semibold text-[#E8EAF2]">
                      {layer.profile.name}
                    </span>
                    <Pill tone="neutral" mono>
                      {layer.profile.windowsLocalAppDataRel}
                    </Pill>
                    {isActive && <Pill tone="pk">Active</Pill>}
                    <Pill tone={layer.exists ? "ok" : layer.modsDir ? "cy" : "wa"}>
                      {layer.exists
                        ? "Detected"
                        : layer.modsDir
                        ? "Configured"
                        : "Not detected"}
                    </Pill>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {layer.modsDir ? (
                      <span
                        className="font-mono text-[0.8125rem] text-[#9AA1B8] break-all"
                        title={layer.modsDir}
                      >
                        {normalizeDisplayPath(layer.modsDir, state.paths.platform)}
                      </span>
                    ) : (
                      <span className="text-[0.8125rem] text-[#F5B544]">
                        Not found — point to its launcher or mods folder below
                      </span>
                    )}
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => onSelectLayer(layer.profile.id)}
                        className="h-9 px-3 rounded-[8px] bg-[#11141D] hover:bg-[#1E2332] border border-[#353C52] text-[0.8125rem] font-medium text-[#3BE1D0] cursor-pointer"
                      >
                        Use Layer
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="vd-label">
                      Launcher (.exe / .sh), runner root, or mods dir
                    </div>
                    <input
                      type="text"
                      value={draft.customModsDir ?? ""}
                      onChange={(e) =>
                        onChangeLayerDraft(layer.profile.id, {
                          customModsDir: e.target.value,
                        })
                      }
                      placeholder="Auto-detect"
                      className="w-full h-10 px-3 rounded-[8px] bg-[#11141D] border border-[#353C52] font-mono text-[0.8125rem] text-[#E8EAF2] placeholder:text-[#7F869E]"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="vd-label">Linux WINEPREFIX (optional)</div>
                    <input
                      type="text"
                      value={draft.winePrefix ?? ""}
                      onChange={(e) =>
                        onChangeLayerDraft(layer.profile.id, {
                          winePrefix: e.target.value,
                        })
                      }
                      placeholder="~/.local/share/wineprefixes/..."
                      className="w-full h-10 px-3 rounded-[8px] bg-[#11141D] border border-[#353C52] font-mono text-[0.8125rem] text-[#E8EAF2] placeholder:text-[#7F869E]"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Resolved Paths */}
      <div className="vd-card p-5 space-y-3">
        <div className="font-display text-base font-semibold text-[#E8EAF2]">
          Resolved Paths
        </div>
        <div className="divide-y divide-[#272D3E]">
          {Object.entries(state.paths).map(([k, v]) => (
            <div
              key={k}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4"
            >
              <span className="font-mono text-[0.8125rem] text-[#7F869E] sm:w-44 shrink-0">
                {k}
              </span>
              <span className="font-mono text-[0.8125rem] text-[#E8EAF2] break-all">
                {normalizeDisplayPath(String(v), state.paths.platform)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
