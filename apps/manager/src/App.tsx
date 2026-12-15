import React, { useEffect, useState } from "react";
import { BackupsView } from "./components/BackupsView";
import { CrashesView } from "./components/CrashesView";
import {
  HelperConfirmModal,
  HelperResultModal,
  PeInspectionModal,
  RestoreBackupModal,
} from "./components/Modals";
import { MyModsView } from "./components/MyModsView";
import { PathsRuntimeView } from "./components/PathsRuntimeView";
import { Sidebar } from "./components/Sidebar";
import { StagingView } from "./components/StagingView";
import { TopBar } from "./components/TopBar";
import { NavTab, ToastBanner, ToastMessage } from "./components/ui";
import {
  HelperToolRunResult,
  InstalledGameMod,
  LaunchState,
  LayerOverride,
  LibraryModRecord,
  ManagerState,
  RuntimeStatus,
  SaveBackupSummary,
} from "./types";

export function App() {
  const [tab, setTab] = useState<NavTab>("mods");
  const [state, setState] = useState<ManagerState | null>(null);
  const [hooks, setHooks] = useState<{
    linuxBashSnippet: string;
    windowsCmdSnippet: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [inspectPe, setInspectPe] = useState<InstalledGameMod | null>(null);
  const [launcherInput, setLauncherInput] = useState<string>("");
  const [launching, setLaunching] = useState(false);
  const [uiScale, setUiScale] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("playnmod.uiScale"));
      if (Number.isFinite(saved) && saved >= 90 && saved <= 140) {
        return Math.round(saved / 10) * 10;
      }
    } catch {
      // ignore storage errors
    }
    return 100;
  });
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState<SaveBackupSummary | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [layerDrafts, setLayerDrafts] = useState<Record<string, LayerOverride>>({});
  const [runtimeBusyId, setRuntimeBusyId] = useState<string | null>(null);
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [runtimeConflictPrompt, setRuntimeConflictPrompt] = useState<{
    runtime: RuntimeStatus;
    warning: string;
  } | null>(null);
  const [helperBusyKey, setHelperBusyKey] = useState<string | null>(null);
  const [helperConfirm, setHelperConfirm] = useState<{
    modId: string;
    modName: string;
    modVersion: string;
    helperName: string;
    helperRelPath: string;
    helperSha: string;
    workingDir: string;
  } | null>(null);
  const [helperResultModal, setHelperResultModal] = useState<{
    title: string;
    helperName: string;
    error?: string;
    result?: HelperToolRunResult;
  } | null>(null);

  const showToast = (
    title: string,
    detail?: string,
    tone: ToastMessage["tone"] = "ok"
  ) => {
    const id = Date.now();
    setToast({ id, title, detail, tone });
    setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 5500);
  };

  const fetchState = async () => {
    const res = await fetch("/api/state");
    const data = (await res.json()) as ManagerState;
    setState(data);
    setLauncherInput(data.launcherCommand);
    setLayerDrafts(data.layerOverrides ?? {});
    return data;
  };

  useEffect(() => {
    document.documentElement.style.fontSize = `${(16 * uiScale) / 100}px`;
    try {
      localStorage.setItem("playnmod.uiScale", String(uiScale));
    } catch {
      // ignore storage errors
    }
  }, [uiScale]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        setUiScale((s) => Math.min(140, s + 10));
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setUiScale((s) => Math.max(90, s - 10));
      } else if (e.key === "0") {
        e.preventDefault();
        setUiScale(100);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    fetchState();
    fetch("/api/launcher-hook")
      .then((r) => r.json())
      .then(setHooks)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const status = state?.launchState?.status;
    if (status !== "staging" && status !== "running" && status !== "reverting") {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/launch/status");
        const data = (await res.json()) as { launchState: LaunchState };
        setState((prev) =>
          prev ? { ...prev, launchState: data.launchState } : prev
        );
        if (
          data.launchState.status === "idle" ||
          data.launchState.status === "error"
        ) {
          fetchState();
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [state?.launchState?.status]);

  const selectProfile = async (profileId: string) => {
    const res = await fetch("/api/profiles/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId }),
    });
    const data = await res.json();
    if (data.state) setState(data.state);
    showToast(`Switched profile to "${profileId}"`, undefined, "cy");
  };

  const toggleMod = async (modId: string, enabled: boolean) => {
    const res = await fetch(`/api/mods/${modId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast("Cannot enable mod", data.error || "Action blocked", "er");
      return;
    }
    if (data.state) setState(data.state);
  };

  const removeMod = async (modId: string) => {
    const res = await fetch(`/api/mods/${modId}`, { method: "DELETE" });
    const data = await res.json();
    if (data.state) setState(data.state);
    showToast("Removed from library", modId, "cy");
  };

  const handleLocalImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    showToast(`Inspecting & vetting '${file.name}'…`, undefined, "cy");
    const res = await fetch("/api/mods/import-raw", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-ViceDock-Filename": encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(
        "Import blocked by vetter",
        data.error || "Security vetter rejected this package.",
        "er"
      );
      return;
    }
    setState(data.state);
    const mod = data.mod as LibraryModRecord;
    const helpers = Array.isArray(mod?.manifest?.excludedHelpers)
      ? mod.manifest.excludedHelpers
      : [];
    const parts = [
      `Vetting: ${mod.verdict}`,
      `${mod.manifest.files.length} file(s)`,
      mod.manifest.touchesSave ? "Auto-backup armed" : "",
      helpers.length > 0 ? `Helper excluded: ${helpers.join(", ")}` : "",
    ].filter(Boolean);
    showToast(
      `Imported ${mod.manifest.name} v${mod.manifest.version}`,
      parts.join(" · "),
      mod.verdict === "PASS" ? "ok" : "wa"
    );
  };

  const applyStage = async () => {
    const res = await fetch("/api/stage/apply", { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      showToast("Staging failed", data.error || "Unknown staging error", "er");
      return;
    }
    setState(data.state);
    showToast(
      `Staged ${data.applied.managedFiles.length} file(s) safely`,
      data.autoBackup ? `Auto-backup: ${data.autoBackup.name}` : undefined,
      "ok"
    );
  };

  const revertStage = async (preserveCoreLoaders = false) => {
    const res = await fetch("/api/stage/revert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preserveCoreLoaders }),
    });
    const data = await res.json();
    if (data.state) setState(data.state);
    showToast(
      preserveCoreLoaders ? "Unstaged script mods" : "Full revert complete",
      preserveCoreLoaders
        ? `Removed ${data.result.removed} · Core preserved ${data.result.preservedCore ?? 0}`
        : `Removed ${data.result.removed} · Restored ${data.result.restored}`,
      "ok"
    );
  };

  const createBackup = async (customLabel: string) => {
    setCreatingBackup(true);
    try {
      const res = await fetch("/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: customLabel || "manual" }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("Backup failed", data.error || "Unable to create backup", "er");
        return;
      }
      setState(data.state);
      showToast("Save backup created", data.backup.name, "ok");
    } finally {
      setCreatingBackup(false);
    }
  };

  const openBackupFolder = async (name: string) => {
    const res = await fetch("/api/backups/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      showToast("Could not open folder", data.error || name, "er");
    }
  };

  const confirmRestoreBackup = async () => {
    if (!restoreConfirm) return;
    setRestoringBackup(true);
    try {
      const res = await fetch("/api/backups/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: restoreConfirm.name }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("Restore failed", data.error || "Unable to restore backup", "er");
        return;
      }
      if (data.state) setState(data.state);
      showToast(
        "Save backup restored",
        data.safetyBackup
          ? `Safety snapshot saved: ${data.safetyBackup.name}`
          : restoreConfirm.name,
        "ok"
      );
      setRestoreConfirm(null);
    } finally {
      setRestoringBackup(false);
    }
  };

  const saveLauncherConfig = async (patch: {
    launcherCommand?: string;
    autoRevertOnExit?: boolean;
    activeLayerId?: string;
    stagingMode?: "copy" | "symlink";
    layerOverrides?: Record<string, LayerOverride | null>;
  }) => {
    const res = await fetch("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast("Configuration error", data.error || "Failed to update config.", "er");
      return;
    }
    setState(data.state);
    setLauncherInput(data.state.launcherCommand);
    setLayerDrafts(data.state.layerOverrides ?? {});
    showToast("Saved Play 'n' Mod runtime configuration", undefined, "ok");
  };

  const triggerLaunch = async (dryRun: boolean) => {
    setLaunching(true);
    try {
      const res = await fetch("/api/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          "Launch blocked or failed",
          data.error || "Check Staging & Launch for details.",
          "er"
        );
        return;
      }
      if (data.state) setState(data.state);
      if (dryRun) {
        setTab("staging");
        showToast(
          "Dry-run inspection ready",
          `${data.plan.actions.length} planned op(s) · no disk changes`,
          "cy"
        );
      } else {
        showToast(
          `Launched game (PID ${data.pid ?? "?"})`,
          `${data.stagedCount} staged file(s)`,
          "ok"
        );
      }
    } finally {
      setLaunching(false);
    }
  };

  const installRuntime = async (runtimeId: string, force = false) => {
    setRuntimeBusyId(runtimeId);
    try {
      const res = await fetch("/api/runtimes/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runtimeId, force }),
      });
      const data = await res.json();
      if (res.status === 409 && data.conflict) {
        setRuntimeConflictPrompt({
          runtime: data.runtime,
          warning: data.warning,
        });
        return;
      }
      if (!res.ok) {
        showToast("Runtime install failed", data.error || "Unknown error", "er");
        return;
      }
      setRuntimeConflictPrompt(null);
      if (data.state) setState(data.state);
      showToast(
        `Installed ${data.installed.runtimeId} ${data.installed.version}`,
        "SHA-256 verified from official release",
        "ok"
      );
    } finally {
      setRuntimeBusyId(null);
    }
  };

  const enableViseOverride = async () => {
    setOverrideBusy(true);
    try {
      const res = await fetch("/api/runtimes/vise-override", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("Proton override not applied", data.error || "Configure WINEPREFIX first", "er");
        return;
      }
      if (data.state) setState(data.state);
      showToast(
        "Enabled Wine/Proton xinput1_4 override",
        data.override?.userRegPath || "Updated prefix user.reg",
        "ok"
      );
    } finally {
      setOverrideBusy(false);
    }
  };

  const uninstallRuntime = async (runtimeId: string) => {
    setRuntimeBusyId(runtimeId);
    try {
      const res = await fetch("/api/runtimes/uninstall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runtimeId }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("Runtime uninstall failed", data.error || "Unknown error", "er");
        return;
      }
      if (data.state) setState(data.state);
      showToast(
        "Uninstalled Play 'n' Mod-managed runtime",
        `${data.removed.removed} file(s) removed`,
        "cy"
      );
    } finally {
      setRuntimeBusyId(null);
    }
  };

  const refreshScan = async () => {
    const res = await fetch("/api/scan/refresh", { method: "POST" });
    const data = await res.json();
    if (data.state) {
      setState(data.state);
      setLauncherInput(data.state.launcherCommand);
      setLayerDrafts(data.state.layerOverrides ?? {});
    }
    const rec = data.reconciled as
      | { prunedMissing: number; preservedUserInis: number }
      | undefined;
    if (rec && (rec.prunedMissing > 0 || rec.preservedUserInis > 0)) {
      showToast(
        "Refreshed scan & reconciled",
        `${rec.prunedMissing} manual removal(s), ${rec.preservedUserInis} user .ini preserved`,
        "ok"
      );
    } else {
      showToast("Refreshed target directory scan", undefined, "cy");
    }
  };

  const executeHelperTool = async (
    modId: string,
    modName: string,
    helperName: string,
    helperRelPath: string
  ) => {
    const busyKey = `${modId}:${helperRelPath}`;
    setHelperBusyKey(busyKey);
    setHelperConfirm(null);
    try {
      const res = await fetch(`/api/mods/${modId}/run-helper`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ helperRelPath }),
      });
      const data = await res.json();
      if (data.state) setState(data.state);
      if (!res.ok) {
        setHelperResultModal({
          title: `${modName} — ${helperName}`,
          helperName,
          error: data.error || "Failed running companion helper tool.",
        });
        return;
      }
      setHelperResultModal({
        title: `${modName} — ${helperName}`,
        helperName,
        result: data.result,
      });
    } finally {
      setHelperBusyKey(null);
    }
  };

  if (!state) {
    return (
      <div className="min-h-screen bg-[#0A0C12] flex items-center justify-center text-[13.5px] text-[#9AA1B8]">
        Connecting to Play &apos;n&apos; Mod local daemon…
      </div>
    );
  }

  return (
    <div className="h-screen overflow-hidden flex bg-[#0A0C12] text-[#E8EAF2]">
      <Sidebar
        tab={tab}
        onSelectTab={setTab}
        state={state}
        onSelectLayer={(layerId) => saveLauncherConfig({ activeLayerId: layerId })}
        onSelectProfile={selectProfile}
        uiScale={uiScale}
        onChangeUiScale={setUiScale}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <TopBar
          state={state}
          launching={launching}
          onRefreshScan={refreshScan}
          onDryRun={() => triggerLaunch(true)}
          onLaunchGame={() => triggerLaunch(false)}
        />

        <main className="flex-1 p-6 max-[1100px]:p-4 overflow-y-auto">
          {tab === "mods" && (
            <MyModsView
              state={state}
              runtimeBusyId={runtimeBusyId}
              runtimeConflictPrompt={runtimeConflictPrompt}
              helperBusyKey={helperBusyKey}
              overrideBusy={overrideBusy}
              onImportFile={handleLocalImport}
              onToggleMod={toggleMod}
              onRemoveMod={removeMod}
              onInstallRuntime={installRuntime}
              onEnableViseOverride={enableViseOverride}
              onCancelConflict={() => setRuntimeConflictPrompt(null)}
              onOpenHelperConfirm={(mod, helperName, helperRelPath, helperSha) =>
                setHelperConfirm({
                  modId: mod.manifest.id,
                  modName: mod.manifest.name,
                  modVersion: mod.manifest.version,
                  helperName,
                  helperRelPath,
                  helperSha,
                  workingDir:
                    mod.stagedWorkingDir ||
                    state.activeLayer?.modsDir ||
                    state.paths.larpDir,
                })
              }
              onInspectPe={setInspectPe}
            />
          )}

          {tab === "staging" && (
            <StagingView
              state={state}
              hooks={hooks}
              onChangeStagingMode={(mode) =>
                saveLauncherConfig({ stagingMode: mode })
              }
              onApplyStage={applyStage}
              onRevertStage={revertStage}
              onToggleAutoRevert={(enabled) =>
                saveLauncherConfig({ autoRevertOnExit: enabled })
              }
            />
          )}

          {tab === "backups" && (
            <BackupsView
              state={state}
              creating={creatingBackup}
              onCreateBackup={createBackup}
              onOpenFolder={openBackupFolder}
              onRequestRestore={setRestoreConfirm}
            />
          )}

          {tab === "crashes" && <CrashesView state={state} />}

          {tab === "settings" && (
            <PathsRuntimeView
              state={state}
              launcherInput={launcherInput}
              layerDrafts={layerDrafts}
              runtimeBusyId={runtimeBusyId}
              overrideBusy={overrideBusy}
              onChangeLauncherInput={setLauncherInput}
              onSaveLauncherCommand={() =>
                saveLauncherConfig({ launcherCommand: launcherInput })
              }
              onToggleAutoRevert={(enabled) =>
                saveLauncherConfig({ autoRevertOnExit: enabled })
              }
              onInstallRuntime={installRuntime}
              onUninstallRuntime={uninstallRuntime}
              onEnableViseOverride={enableViseOverride}
              onChangeLayerDraft={(layerId, patch) =>
                setLayerDrafts((prev) => ({
                  ...prev,
                  [layerId]: { ...(prev[layerId] ?? {}), ...patch },
                }))
              }
              onSelectLayer={(layerId) =>
                saveLauncherConfig({ activeLayerId: layerId })
              }
              onSaveLayerOverrides={() =>
                saveLauncherConfig({ layerOverrides: layerDrafts })
              }
            />
          )}
        </main>
      </div>

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

      <HelperConfirmModal
        info={helperConfirm}
        platform={state.paths.platform}
        activeWinePrefix={state.activeWinePrefix}
        onCancel={() => setHelperConfirm(null)}
        onConfirm={() => {
          if (!helperConfirm) return;
          executeHelperTool(
            helperConfirm.modId,
            helperConfirm.modName,
            helperConfirm.helperName,
            helperConfirm.helperRelPath
          );
        }}
      />

      <HelperResultModal
        modal={helperResultModal}
        platform={state.paths.platform}
        onClose={() => setHelperResultModal(null)}
      />

      <PeInspectionModal mod={inspectPe} onClose={() => setInspectPe(null)} />

      <RestoreBackupModal
        backup={restoreConfirm}
        busy={restoringBackup}
        onCancel={() => setRestoreConfirm(null)}
        onConfirm={confirmRestoreBackup}
      />
    </div>
  );
}

export default App;
