import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LayerId,
  ResolvedLayerInfo,
  StagingMode,
  isProtectedCoreLoaderFilename,
  resolveLayerModsDir,
} from "./layers.js";
import { ModManifest, normalizeRelPath } from "./manifest.js";
import { PeVettingResult, vetPeBinary } from "./pe-vetter.js";

export interface ViceDockPaths {
  platform: "linux" | "win32" | "other";
  gameDir: string;
  larpDir: string;
  saveDir: string;
  saveBackupDir: string;
  libraryDir: string;
  crashesDir: string;
}

export interface InstalledGameMod {
  id: string;
  filename: string;
  relPath: string;
  absPath: string;
  kind: "plugin" | "core";
  loader?: "scripthook-vi" | "vicehook" | "vise" | "core-loader" | "unknown";
  protectedCore?: boolean;
  pe: PeVettingResult;
}

export interface LibraryModRecord {
  manifest: ModManifest;
  enabled: boolean;
  installedAt: string;
  source: "hub" | "local-import";
  packageSha256: string;
  trustTier: "data-only" | "verified-source" | "vetted-binary";
  verdict: "PASS" | "REVIEW" | "REJECT";
  dirPath: string;
  windowsOnly?: boolean;
  linuxNotes?: string[];
}

export interface StagingAction {
  modId: string;
  modName: string;
  kind: "copy" | "sync-core" | "svg-to-png" | "preserve-user-ini";
  mode: StagingMode;
  protectedCore: boolean;
  srcPath: string;
  targetRel: string;
  destPath: string;
  sha256: string;
}

export interface StagingCleanupAction {
  destPath: string;
  action: "remove" | "restore" | "preserve-core" | "preserve-user-ini";
  reason: string;
}

export interface StagingConflict {
  targetRel: string;
  modIds: string[];
  message: string;
}

export interface StagingPlan {
  layerId: LayerId;
  targetModsDir: string;
  stagingMode: StagingMode;
  actions: StagingAction[];
  cleanupActions: StagingCleanupAction[];
  conflicts: StagingConflict[];
  abiWarnings: string[];
  loaderWarnings: string[];
  needsSaveBackup: boolean;
  svgConversions: number;
  coreSyncActions: number;
  blocked: boolean;
}

export interface SaveBackupSummary {
  name: string;
  absPath: string;
  fileCount: number;
  totalBytes: number;
  modifiedAt: string;
}

export interface CrashReportSummary {
  id: string;
  reportPath: string;
  timeUtc: string;
  process: string;
  build: string;
  thread: string;
  cause: string;
  faultModule: string;
  stack: string[];
  pluginsLoaded: string[];
}

export interface AppliedStageState {
  appliedAt: string;
  managedFiles: Array<{
    destPath: string;
    backupPath?: string;
    sha256: string;
    protectedCore?: boolean;
    mode?: StagingMode;
  }>;
}

export function detectDefaultPaths(): ViceDockPaths {
  const home = os.homedir();
  const isWin = process.platform === "win32";
  if (isWin) {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const gameDir =
      process.env.VICEDOCK_GAME_DIR ||
      path.join("C:", "Games", "Grand Theft Auto VI", "game");
    const larpDir = process.env.VICEDOCK_LARP_DIR || path.join("C:", "Games", "larp");
    const saveDir =
      process.env.VICEDOCK_SAVE_DIR || path.join(larpDir, "data", "7952987A");
    const saveBackupDir =
      process.env.VICEDOCK_BACKUP_DIR || path.join(appData, "ViceDock", "save-backups");
    return {
      platform: "win32",
      gameDir,
      larpDir,
      saveDir,
      saveBackupDir,
      libraryDir: process.env.VICEDOCK_LIBRARY_DIR || path.join(appData, "ViceDock", "library"),
      crashesDir: path.join(gameDir, "shvi", "crashes"),
    };
  }

  const gameDir =
    process.env.VICEDOCK_GAME_DIR ||
    path.join(home, "Games", "GTAVI", "Grand Theft Auto VI", "game");
  const larpDir =
    process.env.VICEDOCK_LARP_DIR || path.join(home, "Games", "GTAVI", "larp");
  const saveDir =
    process.env.VICEDOCK_SAVE_DIR ||
    path.join(home, "Games", "GTAVI", "larp-data", "data", "7952987A");
  const saveBackupDir =
    process.env.VICEDOCK_BACKUP_DIR ||
    path.join(home, "Games", "GTAVI", "save-backups");
  const libraryDir =
    process.env.VICEDOCK_LIBRARY_DIR ||
    path.join(home, ".local", "share", "vicedock", "library");

  return {
    platform: process.platform === "linux" ? "linux" : "other",
    gameDir,
    larpDir,
    saveDir,
    saveBackupDir,
    libraryDir,
    crashesDir: path.join(gameDir, "shvi", "crashes"),
  };
}

export function resolveTargetDestPath(
  targetRel: string,
  paths: ViceDockPaths,
  layerModsDir?: string,
  viseDirOverride?: string
): string {
  const clean = normalizeRelPath(targetRel);
  if (clean.startsWith("mods/")) {
    if (!layerModsDir) {
      throw new Error("Target layer mods directory is not configured.");
    }
    return path.join(layerModsDir, clean.slice("mods/".length));
  }
  if (clean.startsWith("vise/")) {
    let viseBase = viseDirOverride || "";
    if (!viseBase && layerModsDir) {
      const root =
        path.basename(layerModsDir).toLowerCase() === "mods"
          ? path.dirname(layerModsDir)
          : layerModsDir;
      viseBase = fs.existsSync(path.join(root, "bin"))
        ? path.join(root, "bin")
        : root;
    }
    if (!viseBase) {
      throw new Error("Target runner folder for VISE plugins is not configured.");
    }
    return path.join(viseBase, clean.slice("vise/".length));
  }
  if (clean.startsWith("shvi/")) {
    return path.join(paths.gameDir, clean);
  }
  if (clean.startsWith("larp/")) {
    return path.join(paths.larpDir, clean.slice("larp/".length));
  }
  throw new Error(`Disallowed target prefix for '${targetRel}'.`);
}

export function scanInstalledGameMods(
  paths: ViceDockPaths,
  activeLayer?: ResolvedLayerInfo
): InstalledGameMod[] {
  const results: InstalledGameMod[] = [];
  const seenAbs = new Set<string>();
  const candidates: Array<{ absPath: string; relPath: string; kind: "plugin" | "core" }> = [];

  const pushCandidate = (absPath: string, relPath: string, kind: "plugin" | "core") => {
    const resolved = path.resolve(absPath);
    if (seenAbs.has(resolved)) return;
    seenAbs.add(resolved);
    candidates.push({ absPath, relPath, kind });
  };

  const pluginsDir = path.join(paths.gameDir, "shvi", "plugins");
  if (fs.existsSync(pluginsDir)) {
    for (const name of fs.readdirSync(pluginsDir).sort()) {
      if (!name.toLowerCase().endsWith(".asi")) continue;
      const absPath = path.join(pluginsDir, name);
      if (fs.statSync(absPath).isFile()) {
        pushCandidate(absPath, `shvi/plugins/${name}`, "plugin");
      }
    }
  }

  const gameCore = path.join(paths.gameDir, "shvi", "shvi_core.dll");
  if (fs.existsSync(gameCore) && fs.statSync(gameCore).isFile()) {
    pushCandidate(gameCore, "shvi/shvi_core.dll", "core");
  }

  const larpCore = path.join(paths.larpDir, "mods", "shvi_core.dll");
  if (fs.existsSync(larpCore) && fs.statSync(larpCore).isFile()) {
    pushCandidate(larpCore, "larp/mods/shvi_core.dll", "core");
  }

  const layerModsDir = activeLayer ? activeLayer.modsDir : path.join(paths.larpDir, "mods");
  if (layerModsDir && fs.existsSync(layerModsDir)) {
    for (const name of fs.readdirSync(layerModsDir).sort()) {
      const lower = name.toLowerCase();
      if (!lower.endsWith(".asi") && !lower.endsWith(".dll")) continue;
      const absPath = path.join(layerModsDir, name);
      if (fs.statSync(absPath).isFile()) {
        const isCore = isProtectedCoreLoaderFilename(name);
        pushCandidate(absPath, `mods/${name}`, isCore ? "core" : "plugin");
      }
    }
  }

  const viseScanDir = activeLayer?.viseDir || activeLayer?.runnerRoot;
  if (viseScanDir) {
    const visePluginsDir = path.join(viseScanDir, "plugins");
    if (fs.existsSync(visePluginsDir)) {
      for (const name of fs.readdirSync(visePluginsDir).sort()) {
        const lower = name.toLowerCase();
        if (!lower.endsWith(".asi") && !lower.endsWith(".dll")) continue;
        const absPath = path.join(visePluginsDir, name);
        if (fs.statSync(absPath).isFile()) {
          const isCore = isProtectedCoreLoaderFilename(name);
          pushCandidate(absPath, `vise/plugins/${name}`, isCore ? "core" : "plugin");
        }
      }
    }
  }

  for (const c of candidates) {
    const bytes = fs.readFileSync(c.absPath);
    const pe = vetPeBinary(bytes, path.basename(c.absPath));
    const loader: InstalledGameMod["loader"] =
      pe.isViceHookCore || pe.isShviCore || pe.isViseCore || isProtectedCoreLoaderFilename(c.absPath)
        ? "core-loader"
        : pe.isVisePlugin
        ? "vise"
        : pe.isViceHookPlugin
        ? "vicehook"
        : pe.isShviPlugin
        ? "scripthook-vi"
        : "unknown";
    results.push({
      id: c.relPath.replace(/[^a-z0-9]+/gi, "-").toLowerCase(),
      filename: path.basename(c.absPath),
      relPath: c.relPath,
      absPath: c.absPath,
      kind: c.kind,
      loader,
      protectedCore: isProtectedCoreLoaderFilename(c.absPath),
      pe,
    });
  }

  return results;
}

export interface ComputeStagingOptions {
  layerId?: LayerId;
  layerInfo?: ResolvedLayerInfo;
  stagingMode?: StagingMode;
}

export function computeStagingPlan(
  mods: LibraryModRecord[],
  paths: ViceDockPaths,
  expectedAbi = "1.10",
  opts: ComputeStagingOptions = {}
): StagingPlan {
  const layerInfo =
    opts.layerInfo ??
    resolveLayerModsDir(opts.layerId ?? "larpcity", { paths });
  const layerId = layerInfo.profile.id;
  const stagingMode: StagingMode = opts.stagingMode ?? "copy";

  const prevState = readStageState(paths);
  const prevByDest = new Map<string, AppliedStageState["managedFiles"][number]>();
  for (const prev of prevState?.managedFiles ?? []) {
    prevByDest.set(path.resolve(prev.destPath), prev);
  }

  const actions: StagingAction[] = [];
  const cleanupActions: StagingCleanupAction[] = [];
  const conflicts: StagingConflict[] = [];
  const abiWarnings: string[] = [];
  const loaderWarnings: string[] = [];
  const targetOwners = new Map<string, string[]>();
  const rootModsAsiOwners = new Map<string, string[]>();
  const shviPluginAsiOwners = new Map<string, string[]>();
  let needsSaveBackup = false;
  let svgConversions = 0;
  let coreSyncActions = 0;
  let stagesViceHookMods = false;
  let stagesViceHookDll = false;
  let stagesToLayerMods = false;
  let stagesViseMods = false;
  let stagesViseCore = false;

  for (const mod of mods) {
    if (!mod.enabled) continue;
    if (mod.verdict === "REJECT") {
      conflicts.push({
        targetRel: "(security-gate)",
        modIds: [mod.manifest.id],
        message: `Mod '${mod.manifest.name}' has REJECT vetting verdict and cannot be staged.`,
      });
      continue;
    }
    if (mod.manifest.touchesSave) {
      needsSaveBackup = true;
    }
    if (
      mod.manifest.layers &&
      mod.manifest.layers.length > 0 &&
      !mod.manifest.layers.includes(layerId)
    ) {
      loaderWarnings.push(
        `${mod.manifest.name} declares compatibility for [${mod.manifest.layers.join(
          ", "
        )}], not '${layerInfo.profile.name}'.`
      );
    }
    if (
      mod.manifest.loader !== "vicehook" &&
      mod.manifest.loader !== "vise" &&
      mod.manifest.loader !== "universal" &&
      mod.manifest.shviAbi &&
      mod.manifest.shviAbi !== "n/a" &&
      mod.manifest.shviAbi !== expectedAbi
    ) {
      abiWarnings.push(
        `${mod.manifest.name} targets SHVI ABI ${mod.manifest.shviAbi} (current core is ${expectedAbi}).`
      );
    }

    for (const mapping of mod.manifest.files) {
      const targetRel = normalizeRelPath(mapping.target);
      const targetLower = targetRel.toLowerCase();
      const srcPath = path.join(mod.dirPath, normalizeRelPath(mapping.src));

      let actualSha = "missing";
      if (fs.existsSync(srcPath)) {
        actualSha = createHash("sha256")
          .update(fs.readFileSync(srcPath))
          .digest("hex");
        if (mapping.sha256 && actualSha !== mapping.sha256.toLowerCase()) {
          conflicts.push({
            targetRel,
            modIds: [mod.manifest.id],
            message: `SHA-256 verification failed for library file '${mapping.src}' of '${mod.manifest.name}'.`,
          });
          continue;
        }
      } else {
        conflicts.push({
          targetRel,
          modIds: [mod.manifest.id],
          message: `Missing source file '${mapping.src}' in isolated library for '${mod.manifest.name}'.`,
        });
        continue;
      }

      const owners = targetOwners.get(targetLower) ?? [];
      owners.push(mod.manifest.id);
      targetOwners.set(targetLower, owners);

      const protectedCore = isProtectedCoreLoaderFilename(targetRel);
      const baseLower = path.posix.basename(targetLower);
      if (targetLower.startsWith("mods/")) {
        if (!layerInfo.modsDir) {
          conflicts.push({
            targetRel,
            modIds: [mod.manifest.id],
            message: `Layer '${layerInfo.profile.name}' was not detected automatically. Point ViceDock to its launcher or mods folder in Paths & Runtime before staging.`,
          });
          continue;
        }
        stagesToLayerMods = true;
        if (baseLower === "vicehook.dll") stagesViceHookDll = true;
        else if (
          (targetLower.endsWith(".asi") && !targetLower.startsWith("mods/shvi/plugins/")) ||
          targetLower.startsWith("mods/scripts/")
        ) {
          stagesViceHookMods = true;
        }
      } else if (targetLower.startsWith("vise/")) {
        if (!layerInfo.viseDir) {
          conflicts.push({
            targetRel,
            modIds: [mod.manifest.id],
            message: `Layer '${layerInfo.profile.name}' was not detected automatically. Point ViceDock to its launcher or runner folder in Paths & Runtime before staging VISE plugins.`,
          });
          continue;
        }
        stagesViseMods = true;
        if (baseLower === "vise_core.dll") stagesViseCore = true;
      }

      if (targetLower.endsWith(".asi")) {
        if (
          targetLower.startsWith("shvi/plugins/") ||
          targetLower.startsWith("mods/shvi/plugins/")
        ) {
          const list = shviPluginAsiOwners.get(baseLower) ?? [];
          list.push(mod.manifest.id);
          shviPluginAsiOwners.set(baseLower, list);
        } else if (targetLower.startsWith("mods/") && !targetLower.slice(5).includes("/")) {
          const list = rootModsAsiOwners.get(baseLower) ?? [];
          list.push(mod.manifest.id);
          rootModsAsiOwners.set(baseLower, list);
        }
      }

      const destPath = resolveTargetDestPath(
        targetRel,
        paths,
        layerInfo.modsDir,
        layerInfo.viseDir
      );
      const prevManaged = prevByDest.get(path.resolve(destPath));
      const preserveIni =
        targetLower.endsWith(".ini") &&
        isUserModifiedIni(destPath, prevManaged?.sha256);

      actions.push({
        modId: mod.manifest.id,
        modName: mod.manifest.name,
        kind: preserveIni ? "preserve-user-ini" : "copy",
        mode: stagingMode,
        protectedCore,
        srcPath,
        targetRel,
        destPath,
        sha256: mapping.sha256 ? mapping.sha256.toLowerCase() : actualSha,
      });

      // Keep both game/shvi/shvi_core.dll and larp/mods/shvi_core.dll in sync for larp family
      if (
        targetLower === "shvi/shvi_core.dll" &&
        layerInfo.profile.family === "larp"
      ) {
        const larpCoreDest = resolveTargetDestPath(
          "larp/mods/shvi_core.dll",
          paths,
          layerInfo.modsDir
        );
        coreSyncActions++;
        actions.push({
          modId: mod.manifest.id,
          modName: mod.manifest.name,
          kind: "sync-core",
          mode: stagingMode,
          protectedCore: true,
          srcPath,
          targetRel: "larp/mods/shvi_core.dll",
          destPath: larpCoreDest,
          sha256: actualSha,
        });
      }

      // Under Linux/Proton, auto-render .svg icon assets to .png siblings so WIC decodes cleanly
      if (
        paths.platform === "linux" &&
        targetLower.startsWith("shvi/images/") &&
        targetLower.endsWith(".svg")
      ) {
        const pngRel = targetRel.replace(/\.svg$/i, ".png");
        svgConversions++;
        actions.push({
          modId: mod.manifest.id,
          modName: mod.manifest.name,
          kind: "svg-to-png",
          mode: "copy",
          protectedCore: false,
          srcPath,
          targetRel: pngRel,
          destPath: resolveTargetDestPath(pngRel, paths, layerInfo.modsDir),
          sha256: actualSha,
        });
      }
    }
  }

  for (const [targetLower, owners] of targetOwners.entries()) {
    if (owners.length > 1) {
      conflicts.push({
        targetRel: targetLower,
        modIds: owners,
        message: `Conflict: ${owners.join(" & ")} both write to '${targetLower}'.`,
      });
    }
  }

  // Prevent double-loading the same .asi in both layer root mods/ and shvi/plugins/
  for (const [asiName, rootOwners] of rootModsAsiOwners.entries()) {
    const shviOwners = shviPluginAsiOwners.get(asiName);
    if (shviOwners) {
      conflicts.push({
        targetRel: asiName,
        modIds: [...new Set([...rootOwners, ...shviOwners])],
        message: `Double-load risk: '${asiName}' targets both ${layerInfo.profile.name} mods/ and shvi/plugins/. Keep .asi plugins exclusively with one loader.`,
      });
    }
  }

  if (stagesViceHookMods && !stagesViceHookDll && !layerInfo.hasViceHookDll) {
    loaderWarnings.push(
      `ViceHook.dll not found in '${layerInfo.modsDir}'. Keep .asi/.lua mods alongside ViceHook.dll so ${layerInfo.profile.name} does not double-load or ignore plugins.`
    );
  }

  if (stagesToLayerMods && layerInfo.darnerFlagMissing) {
    loaderWarnings.push(
      `Darner requires DARNER_MODS=1 in darner-settings.txt before mods in '${layerInfo.modsDir}' will load.`
    );
  }

  if (stagesViseMods && !stagesViseCore && !layerInfo.hasViseCore) {
    loaderWarnings.push(
      `VISE runtime (vise_core.dll) not detected in '${layerInfo.viseDir}'. Install VISE 0.5+ before launching VISE plugins.`
    );
  }

  const nextDestSet = new Set(actions.map((a) => path.resolve(a.destPath)));
  for (const prev of prevState?.managedFiles ?? []) {
    const resolvedDest = path.resolve(prev.destPath);
    if (nextDestSet.has(resolvedDest)) continue;
    const isCore = prev.protectedCore ?? isProtectedCoreLoaderFilename(prev.destPath);
    if (isCore) {
      cleanupActions.push({
        destPath: prev.destPath,
        action: "preserve-core",
        reason: "Protected core loader DLL preserved across mod toggles.",
      });
    } else if (isUserModifiedIni(prev.destPath, prev.sha256)) {
      cleanupActions.push({
        destPath: prev.destPath,
        action: "preserve-user-ini",
        reason: "User-edited .ini preserved without overwriting or deleting.",
      });
    } else if (prev.backupPath && fs.existsSync(prev.backupPath)) {
      cleanupActions.push({
        destPath: prev.destPath,
        action: "restore",
        reason: "Restore original pre-staging file from backup.",
      });
    } else {
      try {
        fs.lstatSync(prev.destPath);
        cleanupActions.push({
          destPath: prev.destPath,
          action: "remove",
          reason: "Unstage disabled mod file.",
        });
      } catch {
        // User manually deleted this file already; omit phantom cleanup action
      }
    }
  }

  return {
    layerId,
    targetModsDir: layerInfo.modsDir,
    stagingMode,
    actions,
    cleanupActions,
    conflicts,
    abiWarnings,
    loaderWarnings,
    needsSaveBackup,
    svgConversions,
    coreSyncActions,
    blocked: conflicts.length > 0,
  };
}

export function isUserModifiedIni(
  destPath: string,
  recordedSha256?: string
): boolean {
  if (!destPath.toLowerCase().endsWith(".ini")) return false;
  let st: fs.Stats;
  try {
    st = fs.lstatSync(destPath);
  } catch {
    return false;
  }
  if (st.isSymbolicLink() || !st.isFile()) return false;
  if (!recordedSha256) return true;
  const liveSha = createHash("sha256")
    .update(fs.readFileSync(destPath))
    .digest("hex");
  return liveSha !== recordedSha256.toLowerCase();
}

function writeAtomic(destPath: string, data: Uint8Array): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.vicedock-tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, destPath);
}

export function stageStateFilePath(paths: ViceDockPaths): string {
  return path.join(path.dirname(paths.libraryDir), "vicedock-stage-state.json");
}

function unstageItem(
  item: AppliedStageState["managedFiles"][number]
): "restored" | "removed" | "preserved-ini" | "noop" {
  if (isUserModifiedIni(item.destPath, item.sha256)) {
    return "preserved-ini";
  }
  if (item.backupPath && fs.existsSync(item.backupPath)) {
    fs.mkdirSync(path.dirname(item.destPath), { recursive: true });
    fs.rmSync(item.destPath, { force: true });
    fs.copyFileSync(item.backupPath, item.destPath);
    return "restored";
  }
  let exists = false;
  try {
    fs.lstatSync(item.destPath);
    exists = true;
  } catch {
    exists = false;
  }
  if (!exists) return "noop";

  fs.rmSync(item.destPath, { force: true });
  // Clean empty ViceHook Lua script folder left behind (e.g. mods/scripts/<mod>/)
  const parent = path.dirname(item.destPath);
  if (path.basename(path.dirname(parent)).toLowerCase() === "scripts") {
    try {
      if (fs.readdirSync(parent).length === 0) {
        fs.rmdirSync(parent);
      }
    } catch {
      // ignore cleanup failures
    }
  }
  return "removed";
}

function readStageState(paths: ViceDockPaths): AppliedStageState | null {
  const statePath = stageStateFilePath(paths);
  if (!fs.existsSync(statePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")) as AppliedStageState;
  } catch {
    return null;
  }
}

export function applyStagingPlan(
  plan: StagingPlan,
  paths: ViceDockPaths
): AppliedStageState {
  if (plan.blocked) {
    throw new Error(
      `Cannot apply blocked staging plan: ${plan.conflicts.map((c) => c.message).join("; ")}`
    );
  }

  const prevState = readStageState(paths);
  const nextDestSet = new Set(plan.actions.map((a) => path.resolve(a.destPath)));
  const existingBackupMap = new Map<string, string | undefined>();
  const existingManagedMap = new Map<string, AppliedStageState["managedFiles"][number]>();
  const preservedFiles: AppliedStageState["managedFiles"] = [];

  if (prevState) {
    for (const prev of prevState.managedFiles) {
      const resolvedDest = path.resolve(prev.destPath);
      existingBackupMap.set(resolvedDest, prev.backupPath);
      existingManagedMap.set(resolvedDest, prev);
      if (!nextDestSet.has(resolvedDest)) {
        const isCore = prev.protectedCore ?? isProtectedCoreLoaderFilename(prev.destPath);
        if (isCore || isUserModifiedIni(prev.destPath, prev.sha256)) {
          // Never purge core loader DLLs or user-modified .ini files when toggling mods
          preservedFiles.push(prev);
        } else {
          unstageItem(prev);
        }
      }
    }
  }

  const backupRoot = path.join(path.dirname(paths.libraryDir), "stage-backups");
  const managedFiles: AppliedStageState["managedFiles"] = [...preservedFiles];

  for (const action of plan.actions) {
    if (action.kind === "preserve-user-ini") {
      const prev = existingManagedMap.get(path.resolve(action.destPath));
      if (prev) {
        managedFiles.push(prev);
      }
      continue;
    }
    if (!fs.existsSync(action.srcPath)) {
      throw new Error(`Missing staged source file '${action.srcPath}'.`);
    }

    const resolvedDest = path.resolve(action.destPath);
    let backupPath = existingBackupMap.get(resolvedDest);
    if (!backupPath && fs.existsSync(action.destPath)) {
      const destStat = fs.lstatSync(action.destPath);
      if (!destStat.isSymbolicLink()) {
        backupPath = path.join(backupRoot, normalizeRelPath(action.targetRel));
        fs.mkdirSync(path.dirname(backupPath), { recursive: true });
        fs.copyFileSync(action.destPath, backupPath);
      }
    }

    if (action.kind === "svg-to-png") {
      try {
        fs.mkdirSync(path.dirname(action.destPath), { recursive: true });
        execFileSync("rsvg-convert", [
          "-w",
          "128",
          "-h",
          "128",
          action.srcPath,
          "-o",
          action.destPath,
        ]);
        const pngBytes = fs.readFileSync(action.destPath);
        managedFiles.push({
          destPath: action.destPath,
          backupPath,
          sha256: createHash("sha256").update(pngBytes).digest("hex"),
          protectedCore: action.protectedCore,
          mode: "copy",
        });
      } catch {
        // Fallback silently if rsvg-convert is absent
      }
      continue;
    }

    let usedMode: StagingMode = action.mode;
    if (action.mode === "symlink") {
      try {
        fs.mkdirSync(path.dirname(action.destPath), { recursive: true });
        fs.rmSync(action.destPath, { force: true });
        fs.symlinkSync(action.srcPath, action.destPath);
      } catch {
        // Fallback cleanly to atomic copy when symlink creation isn't permitted
        usedMode = "copy";
        const bytes = fs.readFileSync(action.srcPath);
        writeAtomic(action.destPath, bytes);
      }
    } else {
      const bytes = fs.readFileSync(action.srcPath);
      writeAtomic(action.destPath, bytes);
    }

    managedFiles.push({
      destPath: action.destPath,
      backupPath,
      sha256: action.sha256,
      protectedCore: action.protectedCore,
      mode: usedMode,
    });
  }

  const state: AppliedStageState = {
    appliedAt: new Date().toISOString(),
    managedFiles,
  };
  writeAtomic(
    stageStateFilePath(paths),
    Buffer.from(JSON.stringify(state, null, 2))
  );
  return state;
}

export function revertStagingPlan(
  paths: ViceDockPaths,
  opts: { preserveCoreLoaders?: boolean } = {}
): {
  removed: number;
  restored: number;
  preservedCore?: number;
  preservedIni?: number;
} {
  const statePath = stageStateFilePath(paths);
  if (!fs.existsSync(statePath)) {
    return { removed: 0, restored: 0, preservedCore: 0, preservedIni: 0 };
  }
  const state = JSON.parse(fs.readFileSync(statePath, "utf8")) as AppliedStageState;
  let removed = 0;
  let restored = 0;
  let preservedCore = 0;
  let preservedIni = 0;
  const remaining: AppliedStageState["managedFiles"] = [];

  for (const item of [...state.managedFiles].reverse()) {
    const isCore = item.protectedCore ?? isProtectedCoreLoaderFilename(item.destPath);
    if (opts.preserveCoreLoaders && isCore) {
      preservedCore++;
      remaining.push(item);
      continue;
    }
    const outcome = unstageItem(item);
    if (outcome === "restored") restored++;
    else if (outcome === "removed") removed++;
    else if (outcome === "preserved-ini") {
      preservedIni++;
      remaining.push(item);
    }
  }

  if (remaining.length > 0) {
    remaining.reverse();
    writeAtomic(
      statePath,
      Buffer.from(JSON.stringify({ appliedAt: state.appliedAt, managedFiles: remaining }, null, 2))
    );
  } else {
    fs.rmSync(statePath, { force: true });
  }
  return { removed, restored, preservedCore, preservedIni };
}

/**
 * Reconciles recorded staging state against manual filesystem edits/deletions
 * during Refresh/Scan without touching or overwriting user-modified .ini files.
 */
export function reconcileStageState(paths: ViceDockPaths): {
  prunedMissing: number;
  preservedUserInis: number;
  activeManaged: number;
} {
  const statePath = stageStateFilePath(paths);
  const prev = readStageState(paths);
  if (!prev) {
    return { prunedMissing: 0, preservedUserInis: 0, activeManaged: 0 };
  }

  let prunedMissing = 0;
  let preservedUserInis = 0;
  const kept: AppliedStageState["managedFiles"] = [];

  for (const item of prev.managedFiles) {
    let existsOnDisk = false;
    try {
      fs.lstatSync(item.destPath);
      existsOnDisk = true;
    } catch {
      existsOnDisk = false;
    }
    const hasBackup = Boolean(item.backupPath && fs.existsSync(item.backupPath));
    if (!existsOnDisk && !hasBackup) {
      prunedMissing++;
      continue;
    }
    if (existsOnDisk && isUserModifiedIni(item.destPath, item.sha256)) {
      preservedUserInis++;
    }
    kept.push(item);
  }

  if (prunedMissing > 0) {
    if (kept.length > 0) {
      writeAtomic(
        statePath,
        Buffer.from(JSON.stringify({ appliedAt: prev.appliedAt, managedFiles: kept }, null, 2))
      );
    } else {
      fs.rmSync(statePath, { force: true });
    }
  }

  return {
    prunedMissing,
    preservedUserInis,
    activeManaged: kept.length,
  };
}

function folderStats(dir: string): { fileCount: number; totalBytes: number } {
  let fileCount = 0;
  let totalBytes = 0;
  const walk = (cur: string): void => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        fileCount++;
        totalBytes += fs.statSync(full).size;
      }
    }
  };
  walk(dir);
  return { fileCount, totalBytes };
}

export function listSaveBackups(backupRoot: string): SaveBackupSummary[] {
  if (!fs.existsSync(backupRoot)) return [];
  const rows: SaveBackupSummary[] = [];
  for (const ent of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const absPath = path.join(backupRoot, ent.name);
    const st = fs.statSync(absPath);
    const { fileCount, totalBytes } = folderStats(absPath);
    rows.push({
      name: ent.name,
      absPath,
      fileCount,
      totalBytes,
      modifiedAt: st.mtime.toISOString(),
    });
  }
  return rows.sort((a, b) => b.name.localeCompare(a.name));
}

export function createSaveBackup(
  saveDir: string,
  backupRoot: string,
  label = "vicedock-auto"
): SaveBackupSummary {
  if (!fs.existsSync(saveDir)) {
    throw new Error(`Save directory '${saveDir}' does not exist.`);
  }
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const safeLabel = label.replace(/[^a-zA-Z0-9-_]+/g, "-").replace(/^-|-$/g, "");
  const name = `${stamp}-${safeLabel || "backup"}`;
  const dest = path.join(backupRoot, name);
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(saveDir, dest, { recursive: true });
  const { fileCount, totalBytes } = folderStats(dest);
  return {
    name,
    absPath: dest,
    fileCount,
    totalBytes,
    modifiedAt: new Date().toISOString(),
  };
}

/**
 * Safely restores a saved snapshot back into `saveDir` after creating a `pre-restore-auto` backup.
 */
export function restoreSaveBackup(
  backupName: string,
  saveDir: string,
  backupRoot: string
): { restoredFrom: SaveBackupSummary; safetyBackup: SaveBackupSummary | null } {
  const trimmed = backupName.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") {
    throw new Error("Invalid backup name.");
  }
  const resolvedRoot = path.resolve(backupRoot);
  const backupDir = path.resolve(resolvedRoot, trimmed);
  if (
    !backupDir.startsWith(resolvedRoot + path.sep) ||
    path.dirname(backupDir) !== resolvedRoot ||
    !fs.existsSync(backupDir) ||
    !fs.statSync(backupDir).isDirectory()
  ) {
    throw new Error(`Save backup '${trimmed}' was not found.`);
  }

  let safetyBackup: SaveBackupSummary | null = null;
  if (fs.existsSync(saveDir)) {
    safetyBackup = createSaveBackup(saveDir, backupRoot, "pre-restore-auto");
  }

  fs.mkdirSync(saveDir, { recursive: true });
  for (const ent of fs.readdirSync(saveDir)) {
    fs.rmSync(path.join(saveDir, ent), { recursive: true, force: true });
  }
  fs.cpSync(backupDir, saveDir, { recursive: true });

  const st = fs.statSync(backupDir);
  const { fileCount, totalBytes } = folderStats(backupDir);
  return {
    restoredFrom: {
      name: trimmed,
      absPath: backupDir,
      fileCount,
      totalBytes,
      modifiedAt: st.mtime.toISOString(),
    },
    safetyBackup,
  };
}

export function parseCrashReports(crashesDir: string): CrashReportSummary[] {
  if (!fs.existsSync(crashesDir)) return [];
  const summaries: CrashReportSummary[] = [];

  for (const ent of fs.readdirSync(crashesDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const reportPath = path.join(crashesDir, ent.name, "report.txt");
    if (!fs.existsSync(reportPath)) continue;
    const text = fs.readFileSync(reportPath, "utf8");

    const grab = (prefix: string): string => {
      const m = text.match(new RegExp(`^${prefix}:\\s*(.+)$`, "m"));
      return m ? m[1].trim() : "";
    };

    const cause = grab("Cause");
    const faultMatch = cause.match(/at\s+([^\s(]+)/);
    const stack: string[] = [];
    const stackMatch = text.match(/^Stack:\s*\n([\s\S]*?)(?:\n\n|\nPlugins loaded:)/m);
    if (stackMatch) {
      for (const line of stackMatch[1].split("\n")) {
        const t = line.trim();
        if (t) stack.push(t);
      }
    }

    const pluginsLoaded: string[] = [];
    const plugMatch = text.match(/^Plugins loaded:\s*\n([\s\S]*?)(?:\n\n|\nLogs copied:)/m);
    if (plugMatch) {
      for (const line of plugMatch[1].split("\n")) {
        const t = line.trim();
        if (t) pluginsLoaded.push(t);
      }
    }

    summaries.push({
      id: ent.name,
      reportPath,
      timeUtc: grab("Time"),
      process: grab("Process"),
      build: grab("Game"),
      thread: grab("Thread"),
      cause,
      faultModule: faultMatch ? faultMatch[1] : "unknown",
      stack,
      pluginsLoaded,
    });
  }

  return summaries.sort((a, b) => b.id.localeCompare(a.id));
}
