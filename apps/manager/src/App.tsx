import React, { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { BackupsView } from "./components/BackupsView";
import { CrashesView } from "./components/CrashesView";
import {
  HelperConfirmModal,
  HelperResultModal,
  PeInspectionModal,
  RestoreBackupModal,
  VetterOverrideModal,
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
  const [importing, setImporting] = useState(false);
  const importingRef = useRef(false);
  const dragDepthRef = useRef(0);
  const [dragOverlay, setDragOverlay] = useState<{
    active: boolean;
    count: number;
    names: string[];
  }>({ active: false, count: 0, names: [] });
  const [vetterOverridePrompt, setVetterOverridePrompt] = useState<{
    label: string;
    error: string;
    findings: Array<{
      severity: "critical" | "high" | "medium" | "info";
      code: string;
      message: string;
      detail?: string;
    }>;
    retry: () => Promise<void>;
  } | null>(null);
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

  const formatSingleImportSuccess = (mod: LibraryModRecord) => {
    const helpers = Array.isArray(mod?.manifest?.excludedHelpers)
      ? mod.manifest.excludedHelpers
      : [];
    const parts = [
      `Vetting: ${mod.verdict}`,
      `${mod.manifest.files.length} file(s)`,
      mod.manifest.touchesSave ? "Auto-backup armed" : "",
      helpers.length > 0 ? `Helper excluded: ${helpers.join(", ")}` : "",
    ].filter(Boolean);
    return {
      title: `Imported ${mod.manifest.name} v${mod.manifest.version}`,
      detail: parts.join(" · "),
      tone: (mod.verdict === "PASS" ? "ok" : "wa") as ToastMessage["tone"],
    };
  };

  const runBatchImport = async <T,>(
    items: T[],
    getLabel: (item: T) => string,
    sendOne: (item: T, allowOverride: boolean) => Promise<Response>,
    allowOverride = false
  ) => {
    if (items.length === 0) return;
    if (importingRef.current) {
      showToast("Import already in progress", "Wait for the current import to finish.", "wa");
      return;
    }
    importingRef.current = true;
    setImporting(true);
    let okCount = 0;
    let firstMod: LibraryModRecord | null = null;
    let firstError: string | null = null;
    let anyWarn = false;
    let pendingOverride: {
      item: T;
      label: string;
      error: string;
      findings: Array<{
        severity: "critical" | "high" | "medium" | "info";
        code: string;
        message: string;
        detail?: string;
      }>;
    } | null = null;
    try {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const label = getLabel(item);
        showToast(
          items.length === 1
            ? `Inspecting & vetting '${label}'…`
            : `Importing ${i + 1}/${items.length}: ${label}…`,
          undefined,
          "cy"
        );
        try {
          const res = await sendOne(item, allowOverride);
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            const errMsg =
              data.error || "Security vetter rejected this package.";
            if (
              res.status === 422 &&
              data.overridable === true &&
              !allowOverride &&
              !pendingOverride
            ) {
              pendingOverride = {
                item,
                label,
                error: errMsg,
                findings: Array.isArray(data.findings) ? data.findings : [],
              };
            }
            firstError = firstError ?? `${label}: ${errMsg}`;
            continue;
          }
          if (data.state) setState(data.state);
          const mod = data.mod as LibraryModRecord;
          if (!firstMod) firstMod = mod;
          if (mod?.verdict && mod.verdict !== "PASS") anyWarn = true;
          okCount++;
        } catch (err) {
          firstError =
            firstError ??
            `${label}: ${err instanceof Error ? err.message : "Network error during import."}`;
        }
      }

      if (okCount > 0) {
        setTab("mods");
      }

      if (pendingOverride) {
        const target = pendingOverride;
        setVetterOverridePrompt({
          label: target.label,
          error: target.error,
          findings: target.findings,
          retry: async () => {
            setVetterOverridePrompt(null);
            await runBatchImport([target.item], getLabel, sendOne, true);
          },
        });
      }

      if (items.length === 1) {
        if (okCount === 1 && firstMod) {
          const msg = formatSingleImportSuccess(firstMod);
          showToast(msg.title, msg.detail, msg.tone);
        } else if (!pendingOverride) {
          showToast(
            "Import blocked by vetter",
            firstError || "Security vetter rejected this package.",
            "er"
          );
        }
      } else if (okCount === items.length) {
        showToast(
          `Imported ${okCount} mod(s)`,
          anyWarn ? "Review vetting warnings on imported items." : "Ready to stage & launch.",
          anyWarn ? "wa" : "ok"
        );
      } else if (okCount > 0) {
        showToast(
          `Imported ${okCount}/${items.length} mod(s)`,
          firstError || "One or more files could not be imported.",
          "wa"
        );
      } else if (!pendingOverride) {
        showToast(
          "Import failed",
          firstError || "No files could be imported.",
          "er"
        );
      }
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  const importFiles = async (files: File[]) => {
    await runBatchImport(
      files,
      (file) => file.name,
      (file, allowOverride) =>
        fetch("/api/mods/import-raw", {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-ViceDock-Filename": encodeURIComponent(file.name),
            ...(allowOverride ? { "X-ViceDock-Allow-Override": "true" } : {}),
          },
          body: file,
        })
    );
  };

  const importLocalPaths = async (paths: string[]) => {
    await runBatchImport(
      paths,
      (filePath) => filePath.split(/[\\/]/).pop() || filePath,
      (filePath, allowOverride) =>
        fetch("/api/mods/import-path", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filePath,
            ...(allowOverride ? { allowOverride: true } : {}),
          }),
        })
    );
  };

  const importFilesRef = useRef(importFiles);
  importFilesRef.current = importFiles;
  const importLocalPathsRef = useRef(importLocalPaths);
  importLocalPathsRef.current = importLocalPaths;

  useEffect(() => {
    const clearOverlay = () => {
      dragDepthRef.current = 0;
      setDragOverlay({ active: false, count: 0, names: [] });
    };

    const onTauriEnter = (e: Event) => {
      const detail = (e as CustomEvent<{ count?: number; names?: string[] }>).detail;
      const names = Array.isArray(detail?.names) ? detail.names : [];
      const count =
        typeof detail?.count === "number" && detail.count > 0
          ? detail.count
          : names.length;
      setDragOverlay({ active: true, count, names });
    };
    const onTauriLeave = () => {
      clearOverlay();
    };
    const onTauriDrop = (e: Event) => {
      const detail = (e as CustomEvent<{ paths?: string[] }>).detail;
      clearOverlay();
      const paths = Array.isArray(detail?.paths) ? detail.paths.filter(Boolean) : [];
      if (paths.length > 0) {
        void importLocalPathsRef.current(paths);
      }
    };

    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      const count = e.dataTransfer?.items?.length ?? e.dataTransfer?.files?.length ?? 0;
      setDragOverlay({ active: true, count, names: [] });
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
    };
    const onDragLeave = (e: DragEvent) => {
      if (dragDepthRef.current <= 0) return;
      e.preventDefault();
      dragDepthRef.current -= 1;
      if (dragDepthRef.current === 0) {
        clearOverlay();
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e) && !e.dataTransfer?.files?.length) return;
      e.preventDefault();
      clearOverlay();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) {
        void importFilesRef.current(files);
      }
    };

    window.addEventListener("playnmod:drag-enter", onTauriEnter);
    window.addEventListener("playnmod:drag-leave", onTauriLeave);
    window.addEventListener("playnmod:drag-drop", onTauriDrop);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("playnmod:drag-enter", onTauriEnter);
      window.removeEventListener("playnmod:drag-leave", onTauriLeave);
      window.removeEventListener("playnmod:drag-drop", onTauriDrop);
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const handleLocalImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    await importFiles(files);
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

  const [offer, setOffer] = useState<{
    from: string; to: string; token: string; updated: number; existing: number; count: number;
    source: string; destination: string;
  } | null>(null);
  const [saveBackup, setSaveBackup] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const transfer = async () => {
    if (!offer || copying) return;
    setCopying(true);
    try {
      const res = await fetch("/api/save-transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PNM-Transfer": "confirm" },
        body: JSON.stringify({ token: offer.token }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Check the save folders.");
      if (data.backup) setSaveBackup(data.backup);
      else showToast("Story saves copied");
    } catch (err) {
      showToast("Transfer failed", String(err), "er");
    } finally {
      setCopying(false);
      setOffer(null);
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
      body: JSON.stringify({ ...patch, expectedLayerId: state?.activeLayerId }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast("Configuration error", data.error || "Failed to update config.", "er");
      return;
    }
    setState(data.state);
    setLauncherInput(data.state.launcherCommand);
    setLayerDrafts(data.state.layerOverrides ?? {});
    if (data.offer) return setOffer(data.offer);
    if (data.transferError) return showToast("Layer changed", data.transferError, "er");
    showToast("Saved Play 'n' Mod runtime configuration", undefined, "ok");
  };

  const triggerLaunch = async (dryRun: boolean) => {
    setLaunching(true);
    try {
      const res = await fetch("/api/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun, expectedLayerId: state?.activeLayerId }),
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
      {saveBackup && (
        <dialog ref={el => { if (el && !el.open) el.showModal(); }}
          onCancel={() => setSaveBackup(null)} aria-label="Story saves copied"
          className="m-auto w-[460px] max-w-[95vw] rounded-xl bg-[#151926] p-6 text-white backdrop:bg-black/70">
          <h2 className="text-lg font-semibold">Story saves copied</h2>
          <p className="mt-3 text-sm">Your previous saves are backed up here.</p>
          <code className="my-3 block break-all select-all text-xs">{saveBackup}</code>
          <button className="rounded-lg px-3 py-2 bg-indigo-600" onClick={() => setSaveBackup(null)}>Done</button>
        </dialog>
      )}
      {offer && (
        <dialog ref={el => { if (el && !el.open) el.showModal(); }}
          onCancel={e => { e.preventDefault(); if (!copying) setOffer(null); }}
          aria-labelledby="transfer-title"
          className="m-auto w-[460px] max-w-[95vw] rounded-xl border border-white/10 bg-[#151926] p-6 text-sm text-white backdrop:bg-black/70">
          <h2 id="transfer-title" className="text-lg font-semibold">Continue from {offer.from}?</h2>
          <p className="my-3">Copy {offer.count} story save slots to {offer.to}? Close the game first.
            Your {offer.from} saves and {offer.to} settings will stay in place.</p>
          <div className="rounded-lg bg-black/25 p-3">
            <p>{offer.from} · {new Date(offer.updated).toLocaleString()}</p>
            <p>{offer.to} · {offer.existing ? new Date(offer.existing).toLocaleString() : "No story saves"}</p>
          </div>
          {offer.existing > 0 && <p className="mt-3 text-amber-300">
            {offer.existing > offer.updated && "The destination has newer saves. "}
            All {offer.to} story slots will be backed up and replaced.</p>}
          <details className="my-3 text-xs text-slate-300 break-all">
            <summary>Save folders</summary><p>From {offer.source}</p><p>To {offer.destination}</p>
          </details>
          <div className="flex justify-end gap-3">
            <button autoFocus disabled={copying} className="rounded-lg px-3 py-2 bg-white/10"
              onClick={() => setOffer(null)}>Switch without copying</button>
            <button disabled={copying} className="rounded-lg px-3 py-2 bg-indigo-600"
              onClick={transfer}>{copying ? "Copying…" : "Copy saves"}</button>
          </div>
        </dialog>
      )}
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
              importing={importing}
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

      {dragOverlay.active && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-[#0A0C12]/80 backdrop-blur-sm p-6">
          <div className="border-2 border-dashed border-[#FF4F9A] bg-[#11141D]/95 rounded-[16px] px-10 py-9 max-w-lg w-full text-center shadow-2xl space-y-3">
            <div className="mx-auto w-14 h-14 rounded-[14px] bg-[#FF4F9A]/15 border border-[#FF4F9A]/40 flex items-center justify-center text-[#FF4F9A]">
              <Upload className="w-7 h-7 stroke-[2]" />
            </div>
            <div className="font-display text-xl font-semibold text-[#E8EAF2]">
              {dragOverlay.count > 0
                ? `Drop ${dragOverlay.count} file(s) to import`
                : "Drop mod files to import"}
            </div>
            <div className="text-xs font-mono text-[#3BE1D0]">
              .zip · .asi · .dll · .lua · .luau · .ini · .json
            </div>
            {dragOverlay.names.length > 0 && (
              <div className="pt-1 space-y-1 text-xs text-[#9AA1B8]">
                {dragOverlay.names.slice(0, 3).map((name, idx) => (
                  <div key={`${name}-${idx}`} className="font-mono text-[#E8EAF2] truncate">
                    {name}
                  </div>
                ))}
                {dragOverlay.names.length > 3 && (
                  <div className="text-[#9AA1B8]">
                    +{dragOverlay.names.length - 3} more
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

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

      <VetterOverrideModal
        prompt={vetterOverridePrompt}
        busy={importing}
        onCancel={() => setVetterOverridePrompt(null)}
        onConfirm={() => {
          if (!vetterOverridePrompt) return;
          void vetterOverridePrompt.retry();
        }}
      />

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
