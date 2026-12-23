import { copyProgress, preview, saveRoot } from "./save-transfer.js";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  LAYER_IDS,
  LayerId,
  LayerOverride,
  LibraryModRecord,
  ModManifest,
  ResolvedLayerInfo,
  RuntimeId,
  StagingMode,
  StagingPlan,
  ViceDockPaths,
  applyStagingPlan,
  computeStagingPlan,
  createSaveBackup,
  detectDefaultPaths,
  ensureWineDllOverride,
  evaluateRuntimeRequirements,
  extractVerifiedZip,
  fetchAndInstallRuntime,
  hasWineDllOverride,
  inspectLibraryModPlatformInfo,
  isOverridablePeRejection,
  listSaveBackups,
  parseCrashReports,
  prepareThirdPartyZipPackage,
  reconcileStageState,
  resolveAllLayers,
  resolveLayerModsDir,
  resolveLinuxWinePrefix,
  resolveModStagedWorkingDir,
  restoreSaveBackup,
  revertStagingPlan,
  runCompanionHelperTool,
  scanInstalledGameMods,
  uninstallRuntime,
  vetPeBinary,
  vetZipPackage,
  wrapSingleModFileAsZip,
} from "@vicedock/core";

export interface ModProfile {
  id: string;
  name: string;
  enabledModIds: string[];
}

export interface ManagerConfig {
  hubUrl: string;
  activeProfileId: string;
  activeLayerId: LayerId;
  stagingMode: StagingMode;
  layerOverrides: Partial<Record<LayerId, LayerOverride>>;
  profiles: ModProfile[];
  paths: ViceDockPaths;
  launcherCommand: string;
  autoRevertOnExit: boolean;
}

export interface LaunchState {
  status: "idle" | "staging" | "running" | "reverting" | "error";
  pid: number | null;
  startedAt: string | null;
  lastExitCode: number | null;
  lastExitAt: string | null;
  lastBackupName: string | null;
  stagedCount: number;
  revertedOnExit: boolean | null;
  error: string | null;
}

export function defaultLauncherCommandForPlatform(paths: ViceDockPaths): string {
  if (paths.platform === "linux") {
    return path.join(paths.larpDir, "linux", "launch-desktop.sh");
  }
  return `"${path.join(paths.larpDir, "bin", "larp.exe")}" run "${path.join(
    paths.gameDir,
    "game_scarlett_master.exe"
  )}" --execute`;
}

// The old global default points to LarpCity. Never borrow that command
// for another layer, even if the previous launch used it successfully.
export function selectedLauncher(
  cfg: Pick<ManagerConfig, "activeLayerId" | "layerOverrides" | "launcherCommand">
): string {
  const id = cfg.activeLayerId;
  return cfg.layerOverrides[id]?.launcherCommand?.trim() ||
    (id === "larpcity" ? cfg.launcherCommand.trim() : "");
}

function setSelectedLauncher(cfg: ManagerConfig, value: string) {
  const id = cfg.activeLayerId;
  const next = { ...cfg.layerOverrides[id] };
  const command = value.trim();
  if (command) next.launcherCommand = command;
  else delete next.launcherCommand;
  if (Object.keys(next).length) cfg.layerOverrides[id] = next;
  else delete cfg.layerOverrides[id];
  if (id === "larpcity") cfg.launcherCommand = command || defaultLauncherCommandForPlatform(cfg.paths);
}

export function createIdleLaunchState(): LaunchState {
  return {
    status: "idle",
    pid: null,
    startedAt: null,
    lastExitCode: null,
    lastExitAt: null,
    lastBackupName: null,
    stagedCount: 0,
    revertedOnExit: null,
    error: null,
  };
}

const PORT = Number(process.env.VICEDOCK_MANAGER_PORT ?? 4175);
const DEFAULT_DATA_DIR =
  process.env.VICEDOCK_DATA_DIR ||
  (process.platform === "win32"
    ? path.join(process.env.APPDATA || os.homedir(), "ViceDock")
    : path.join(os.homedir(), ".local", "share", "vicedock"));

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(DEFAULT_DATA_DIR, "config.json");
const LIBRARY_INDEX_PATH = path.join(DEFAULT_DATA_DIR, "library.json");
const DIST_DIR = process.env.PLAYNMOD_DIST_DIR
  ? path.resolve(process.env.PLAYNMOD_DIST_DIR)
  : path.resolve(THIS_DIR, "../dist");

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

export function loadOrCreateConfig(): ManagerConfig {
  fs.mkdirSync(DEFAULT_DATA_DIR, { recursive: true });
  if (fs.existsSync(CONFIG_PATH)) {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as Partial<ManagerConfig>;
    const paths = parsed.paths ?? detectDefaultPaths();
    const activeLayerId: LayerId =
      parsed.activeLayerId && LAYER_IDS.includes(parsed.activeLayerId)
        ? parsed.activeLayerId
        : "larpcity";
    const stagingMode: StagingMode =
      parsed.stagingMode === "symlink" ? "symlink" : "copy";
    const normalized: ManagerConfig = {
      hubUrl: parsed.hubUrl || process.env.VICEDOCK_HUB_URL || "http://127.0.0.1:4170",
      activeProfileId: parsed.activeProfileId || "full-modded",
      activeLayerId,
      stagingMode,
      layerOverrides: parsed.layerOverrides ?? {},
      profiles: parsed.profiles ?? [
        { id: "full-modded", name: "Full Modded", enabledModIds: [] },
        { id: "qol-only", name: "QoL Only", enabledModIds: [] },
        { id: "vanilla", name: "Vanilla (Unmodded)", enabledModIds: [] },
      ],
      paths,
      launcherCommand: parsed.launcherCommand || defaultLauncherCommandForPlatform(paths),
      autoRevertOnExit: parsed.autoRevertOnExit ?? true,
    };
    if (
      !parsed.launcherCommand ||
      parsed.autoRevertOnExit === undefined ||
      !parsed.activeLayerId ||
      !parsed.stagingMode ||
      !parsed.layerOverrides
    ) {
      writeJsonAtomic(CONFIG_PATH, normalized);
    }
    return normalized;
  }
  const paths = detectDefaultPaths();
  const defaults: ManagerConfig = {
    hubUrl: process.env.VICEDOCK_HUB_URL || "http://127.0.0.1:4170",
    activeProfileId: "full-modded",
    activeLayerId: "larpcity",
    stagingMode: "copy",
    layerOverrides: {},
    profiles: [
      { id: "full-modded", name: "Full Modded", enabledModIds: [] },
      { id: "qol-only", name: "QoL Only", enabledModIds: [] },
      { id: "vanilla", name: "Vanilla (Unmodded)", enabledModIds: [] },
    ],
    paths,
    launcherCommand: defaultLauncherCommandForPlatform(paths),
    autoRevertOnExit: true,
  };
  writeJsonAtomic(CONFIG_PATH, defaults);
  return defaults;
}

function loadLibrary(config: ManagerConfig): LibraryModRecord[] {
  fs.mkdirSync(config.paths.libraryDir, { recursive: true });
  if (!fs.existsSync(LIBRARY_INDEX_PATH)) {
    writeJsonAtomic(LIBRARY_INDEX_PATH, []);
    return [];
  }
  const rows = JSON.parse(
    fs.readFileSync(LIBRARY_INDEX_PATH, "utf8")
  ) as LibraryModRecord[];
  const activeProfile = config.profiles.find(
    (p) => p.id === config.activeProfileId
  );
  const enabledSet = new Set(activeProfile?.enabledModIds ?? []);
  return rows.map((r) => ({ ...r, enabled: enabledSet.has(r.manifest.id) }));
}

let config = loadOrCreateConfig();
let library = loadLibrary(config);
let launchState: LaunchState = createIdleLaunchState();

function syncProfileEnabledFlags(): void {
  const activeProfile = config.profiles.find(
    (p) => p.id === config.activeProfileId
  );
  const enabledSet = new Set(activeProfile?.enabledModIds ?? []);
  library = library.map((m) => ({ ...m, enabled: enabledSet.has(m.manifest.id) }));
  writeJsonAtomic(LIBRARY_INDEX_PATH, library);
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown
): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-ViceDock-Filename",
  });
  res.end(JSON.stringify(body));
}

async function readRawBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`Request body too large (max ${Math.round(maxBytes / 1024 / 1024)} MB).`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const buf = await readRawBody(req, 64 * 1024 * 1024);
  const text = buf.toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

function tryServeStatic(reqPath: string, res: http.ServerResponse): boolean {
  if (!fs.existsSync(DIST_DIR)) return false;
  const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  let target = path.join(DIST_DIR, rel);
  if (!target.startsWith(DIST_DIR)) return false;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(DIST_DIR, "index.html");
  }
  if (!fs.existsSync(target)) return false;
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_MAP[ext] ?? "application/octet-stream",
  });
  fs.createReadStream(target).pipe(res);
  return true;
}

function getActiveLayerInfo(): ResolvedLayerInfo {
  return resolveLayerModsDir(config.activeLayerId, {
    paths: config.paths,
    override: config.layerOverrides[config.activeLayerId],
  });
}

const platformInfoCache = new Map<string, { windowsOnly: boolean; linuxNotes: string[] }>();

function getLibraryModPlatformInfo(
  mod: LibraryModRecord,
  platform: string
): { windowsOnly: boolean; linuxNotes: string[] } {
  const key = `${platform}:${mod.packageSha256}:${(mod.manifest.platforms ?? []).join(",")}`;
  let cached = platformInfoCache.get(key);
  if (!cached) {
    cached = inspectLibraryModPlatformInfo(mod, platform);
    platformInfoCache.set(key, cached);
  }
  return cached;
}

function buildStateSnapshot() {
  const layers = resolveAllLayers(config.paths, config.layerOverrides);
  const activeLayer =
    layers.find((l) => l.profile.id === config.activeLayerId) ?? layers[0];
  const installedGameMods = scanInstalledGameMods(config.paths, activeLayer);
  const stagePlan = computeStagingPlan(library, config.paths, "1.10", {
    layerId: config.activeLayerId,
    layerInfo: activeLayer,
    stagingMode: config.stagingMode,
  });
  const backups = listSaveBackups(config.paths.saveBackupDir);
  const crashes = parseCrashReports(config.paths.crashesDir);
  const runtimes = evaluateRuntimeRequirements(
    library,
    activeLayer,
    config.paths.platform,
    config.layerOverrides[config.activeLayerId]
  );
  const activeWinePrefix =
    config.paths.platform === "linux"
      ? resolveLinuxWinePrefix(activeLayer, config.layerOverrides[config.activeLayerId])
      : "";
  const annotatedLibrary = library.map((mod) => {
    const info = getLibraryModPlatformInfo(mod, config.paths.platform);
    return {
      ...mod,
      windowsOnly: info.windowsOnly,
      linuxNotes: info.linuxNotes,
      stagedWorkingDir: resolveModStagedWorkingDir(mod, config.paths, activeLayer),
    };
  });
  return {
    paths: config.paths,
    executablePath: process.env.PLAYNMOD_EXE_PATH || "",
    hubUrl: config.hubUrl,
    profiles: config.profiles,
    activeProfileId: config.activeProfileId,
    activeLayerId: config.activeLayerId,
    stagingMode: config.stagingMode,
    layerOverrides: config.layerOverrides,
    layers,
    activeLayer,
    activeWinePrefix,
    runtimes,
    launcherCommand: selectedLauncher(config),
    autoRevertOnExit: config.autoRevertOnExit,
    launchState,
    library: annotatedLibrary,
    installedGameMods,
    stagePlan,
    backups,
    crashes,
  };
}

export interface LaunchLifecycleOptions {
  library: LibraryModRecord[];
  paths: ViceDockPaths;
  launcherCommand: string;
  autoRevertOnExit: boolean;
  layerId?: LayerId;
  layerInfo?: ResolvedLayerInfo;
  layerOverride?: LayerOverride;
  stagingMode?: StagingMode;
  dryRun?: boolean;
  expectedAbi?: string;
  waitForExit?: boolean;
  onStateChange?: (next: LaunchState) => void;
}

export interface LaunchLifecycleResult {
  dryRun: boolean;
  blocked: boolean;
  plan: StagingPlan;
  command: string;
  autoRevertOnExit: boolean;
  backupName: string | null;
  stagedCount: number;
  pid: number | null;
  exitCode: number | null;
  reverted: { removed: number; restored: number } | null;
}

const APPIMAGE_POISON_KEYS = [
  "PYTHONHOME",
  "PYTHONPATH",
  "PERLLIB",
  "GSETTINGS_SCHEMA_DIR",
  "GDK_PIXBUF_MODULE_FILE",
  "GIO_MODULE_DIR",
  "GTK_DATA_PREFIX",
  "GTK_EXE_PREFIX",
  "GTK_IM_MODULE_FILE",
  "GTK_PATH",
  "QT_PLUGIN_PATH",
  "QML2_IMPORT_PATH",
  "GST_PLUGIN_SYSTEM_PATH",
];

function isAppImageMountValue(value: string | undefined, appDir: string): boolean {
  if (!value) return false;
  if (value.includes("/tmp/.mount_")) return true;
  if (appDir && value.includes(appDir)) return true;
  return false;
}

export function buildCleanChildEnv(
  baseEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...baseEnv };
  const appDir = (clean.APPDIR ?? "").trim();

  delete clean.APPDIR;
  delete clean.APPIMAGE;
  delete clean.OWD;
  delete clean.ARGV0;
  delete clean.PYTHONDONTWRITEBYTECODE;

  for (const key of APPIMAGE_POISON_KEYS) {
    if (isAppImageMountValue(clean[key], appDir)) {
      delete clean[key];
    }
  }

  for (const listKey of ["LD_LIBRARY_PATH", "PATH", "XDG_DATA_DIRS"]) {
    const raw = clean[listKey];
    if (!raw) continue;
    const filtered = raw
      .split(path.delimiter)
      .filter((entry) => entry && !isAppImageMountValue(entry, appDir));
    if (filtered.length === 0) {
      delete clean[listKey];
    } else {
      clean[listKey] = filtered.join(path.delimiter);
    }
  }

  return clean;
}

export async function executeLaunchLifecycle(
  opts: LaunchLifecycleOptions
): Promise<LaunchLifecycleResult> {
  const layerId = opts.layerId ?? "larpcity";
  const command = opts.layerOverride?.launcherCommand?.trim() || opts.launcherCommand.trim();
  if (!command) throw new Error("No launcher configured for " + layerId);
  const layerInfo =
    opts.layerInfo ?? resolveLayerModsDir(layerId, { paths: opts.paths });
  const plan = computeStagingPlan(
    opts.library,
    opts.paths,
    opts.expectedAbi ?? "1.10",
    {
      layerId,
      layerInfo,
      stagingMode: opts.stagingMode ?? "copy",
    }
  );
  if (plan.blocked) {
    return {
      dryRun: Boolean(opts.dryRun),
      blocked: true,
      plan,
      command,
      autoRevertOnExit: opts.autoRevertOnExit,
      backupName: null,
      stagedCount: 0,
      pid: null,
      exitCode: null,
      reverted: null,
    };
  }

  if (opts.dryRun) {
    return {
      dryRun: true,
      blocked: false,
      plan,
      command,
      autoRevertOnExit: opts.autoRevertOnExit,
      backupName: null,
      stagedCount: 0,
      pid: null,
      exitCode: null,
      reverted: null,
    };
  }

  let state: LaunchState = {
    status: "staging",
    pid: null,
    startedAt: new Date().toISOString(),
    lastExitCode: null,
    lastExitAt: null,
    lastBackupName: null,
    stagedCount: 0,
    revertedOnExit: null,
    error: null,
  };
  opts.onStateChange?.(state);

  let backupName: string | null = null;
  if (plan.needsSaveBackup && fs.existsSync(opts.paths.saveDir)) {
    const bk = createSaveBackup(
      opts.paths.saveDir,
      opts.paths.saveBackupDir,
      "pre-launch-auto"
    );
    backupName = bk.name;
    state = { ...state, lastBackupName: backupName };
    opts.onStateChange?.(state);
  }

  const applied = applyStagingPlan(plan, opts.paths);
  state = { ...state, stagedCount: applied.managedFiles.length };

  // On Linux/Proton, ensure Wine/Proton user.reg has xinput1_4=native,builtin when VISE mods are active
  if (
    opts.paths.platform === "linux" &&
    layerInfo.hasViseCore &&
    opts.library.some(
      (m) =>
        m.enabled &&
        (m.manifest.loader === "vise" ||
          m.manifest.files.some((f) => f.target.toLowerCase().startsWith("vise/")))
    )
  ) {
    const winePrefix = resolveLinuxWinePrefix(layerInfo, opts.layerOverride);
    if (winePrefix) {
      const check = hasWineDllOverride({
        winePrefix,
        dllName: "xinput1_4",
        activeLayer: layerInfo,
      });
      if (!check.configured && check.userRegPath) {
        ensureWineDllOverride(winePrefix, "xinput1_4", "native,builtin");
      }
    }
  }

  const child = spawn(command, {
    shell: true,
    detached: false,
    stdio: "ignore",
    env: buildCleanChildEnv(),
  });

  state = {
    ...state,
    status: "running",
    pid: child.pid ?? null,
  };
  opts.onStateChange?.(state);

  const completionPromise = new Promise<{
    exitCode: number | null;
    reverted: { removed: number; restored: number } | null;
  }>((resolve) => {
    let settled = false;
    const finalize = (code: number | null, errMsg?: string) => {
      if (settled) return;
      settled = true;
      state = { ...state, status: "reverting" };
      opts.onStateChange?.(state);

      let reverted: { removed: number; restored: number } | null = null;
      if (opts.autoRevertOnExit) {
        reverted = revertStagingPlan(opts.paths);
      }

      const failed = Boolean(errMsg) || (code !== null && code !== 0);
      state = {
        ...state,
        status: failed ? "error" : "idle",
        pid: null,
        lastExitCode: code,
        lastExitAt: new Date().toISOString(),
        revertedOnExit: opts.autoRevertOnExit,
        error: errMsg ?? (failed ? `Launcher exited with code ${code}` : null),
      };
      opts.onStateChange?.(state);
      resolve({ exitCode: code, reverted });
    };

    child.once("error", (err) => {
      finalize(1, err.message);
    });
    child.once("exit", (code) => {
      finalize(code);
    });
  });

  if (opts.waitForExit) {
    const done = await completionPromise;
    return {
      dryRun: false,
      blocked: false,
      plan,
      command,
      autoRevertOnExit: opts.autoRevertOnExit,
      backupName,
      stagedCount: applied.managedFiles.length,
      pid: child.pid ?? null,
      exitCode: done.exitCode,
      reverted: done.reverted,
    };
  }

  return {
    dryRun: false,
    blocked: false,
    plan,
    command,
    autoRevertOnExit: opts.autoRevertOnExit,
    backupName,
    stagedCount: applied.managedFiles.length,
    pid: child.pid ?? null,
    exitCode: null,
    reverted: null,
  };
}

function installModFromZipBytes(
  zipBytes: Uint8Array,
  source: "hub" | "local-import",
  allowPeOverride = false
): {
  record?: LibraryModRecord;
  error?: string;
  overridable?: boolean;
  report: ReturnType<typeof vetZipPackage>;
} {
  const preReport = vetZipPackage(zipBytes);
  const canOverride =
    Boolean(preReport.manifest) && isOverridablePeRejection(preReport.findings);
  if (!preReport.manifest || (preReport.verdict === "REJECT" && !(allowPeOverride && canOverride))) {
    return {
      error: "Blocked by Play 'n' Mod local security vetter (verdict: REJECT).",
      overridable: canOverride,
      report: preReport,
    };
  }
  const id = preReport.manifest.id;
  const modDir = path.join(config.paths.libraryDir, id);
  const report = extractVerifiedZip(zipBytes, modDir, { allowPeOverride });

  const activeProfile = config.profiles.find(
    (p) => p.id === config.activeProfileId
  );
  if (activeProfile && activeProfile.id !== "vanilla") {
    if (!activeProfile.enabledModIds.includes(id)) {
      activeProfile.enabledModIds.push(id);
    }
    writeJsonAtomic(CONFIG_PATH, config);
  }

  const effectiveVerdict =
    allowPeOverride && report.verdict === "REJECT" ? "REVIEW" : report.verdict;

  const record: LibraryModRecord = {
    manifest: report.manifest!,
    enabled: activeProfile ? activeProfile.enabledModIds.includes(id) : false,
    installedAt: new Date().toISOString(),
    source,
    packageSha256: report.packageSha256,
    trustTier: report.trustTier,
    verdict: effectiveVerdict,
    dirPath: modDir,
  };

  library = [record, ...library.filter((m) => m.manifest.id !== id)];
  writeJsonAtomic(LIBRARY_INDEX_PATH, library);
  return { record, report };
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

// CLI one-shot hooks for Apply-on-Launch & Steam Default Launcher mode
async function runCliHooksIfRequested(): Promise<boolean> {
  if (!isEntrypoint) return false;
  if (process.argv.includes("--apply")) {
    const plan = computeStagingPlan(library, config.paths, "1.10", {
      layerId: config.activeLayerId,
      layerInfo: getActiveLayerInfo(),
      stagingMode: config.stagingMode,
    });
    if (plan.blocked) {
      console.error("Staging blocked:", plan.conflicts);
      process.exit(1);
    }
    if (plan.needsSaveBackup && fs.existsSync(config.paths.saveDir)) {
      const bk = createSaveBackup(
        config.paths.saveDir,
        config.paths.saveBackupDir,
        "pre-launch-auto"
      );
      console.log("Created pre-launch save backup:", bk.name);
    }
    const applied = applyStagingPlan(plan, config.paths);
    console.log(`Staged ${applied.managedFiles.length} file(s) for launch (${config.activeLayerId}).`);
    process.exit(0);
  }

  if (process.argv.includes("--revert")) {
    const rev = revertStagingPlan(config.paths);
    console.log(`Reverted staged mods (removed=${rev.removed}, restored=${rev.restored}).`);
    process.exit(0);
  }

  if (process.argv.includes("--launch")) {
    if (!selectedLauncher(config)) {
      console.error("Set a launcher for " + config.activeLayerId + " in Paths & Runtime.");
      process.exit(1);
    }
    const res = await executeLaunchLifecycle({
      library,
      paths: config.paths,
      launcherCommand: selectedLauncher(config),
      autoRevertOnExit: config.autoRevertOnExit,
      layerId: config.activeLayerId,
      layerInfo: getActiveLayerInfo(),
      layerOverride: config.layerOverrides[config.activeLayerId],
      stagingMode: config.stagingMode,
      waitForExit: true,
    });
    if (res.blocked) {
      console.error("Launch staging blocked:", res.plan.conflicts);
      process.exit(1);
    }
    console.log(
      `Play 'n' Mod --launch complete (staged=${res.stagedCount}, exitCode=${res.exitCode}, reverted=${
        res.reverted ? `${res.reverted.removed} removed` : "disabled"
      }).`
    );
    process.exit(res.exitCode ?? 0);
  }

  return false;
}

function transferOffer(from: LayerId) {
  if (from === config.activeLayerId) return;
  const layers = resolveAllLayers(config.paths, config.layerOverrides);
  const a = layers.find(l => l.profile.id === from);
  const b = layers.find(l => l.profile.id === config.activeLayerId);
  if (!a || !b) return;
  const source = saveRoot(config.paths, a);
  const destination = saveRoot(config.paths, b);
  if (!source || !destination) return;
  const plan = preview(source, destination);
  if (plan) return { ...plan, from: a.profile.name, to: b.profile.name };
}

let pendingTransfer: { from: LayerId; to: LayerId; token: string } | undefined;

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, X-ViceDock-Filename, X-ViceDock-Allow-Override",
    });
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const p = url.pathname;

  try {
    if (req.method === "GET" && p === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "vicedock-manager",
        platform: config.paths.platform,
        libraryCount: library.length,
      });
      return;
    }

    if (req.method === "GET" && p === "/api/state") {
      sendJson(res, 200, buildStateSnapshot());
      return;
    }

    if (req.method === "GET" && p === "/api/local-scan") {
      sendJson(res, 200, {
        mods: scanInstalledGameMods(config.paths, getActiveLayerInfo()),
      });
      return;
    }

    if (req.method === "GET" && p === "/api/layers") {
      sendJson(res, 200, {
        activeLayerId: config.activeLayerId,
        stagingMode: config.stagingMode,
        layerOverrides: config.layerOverrides,
        layers: resolveAllLayers(config.paths, config.layerOverrides),
      });
      return;
    }

    if (req.method === "GET" && p === "/api/runtimes") {
      const activeLayer = getActiveLayerInfo();
      sendJson(res, 200, {
        activeLayerId: config.activeLayerId,
        runtimes: evaluateRuntimeRequirements(
          library,
          activeLayer,
          config.paths.platform,
          config.layerOverrides[config.activeLayerId]
        ),
      });
      return;
    }

    if (req.method === "POST" && p === "/api/runtimes/vise-override") {
      if (config.paths.platform !== "linux") {
        sendJson(res, 200, {
          override: { ok: true, changed: false, userRegPath: "" },
          state: buildStateSnapshot(),
        });
        return;
      }
      const body = await readJsonBody(req);
      const activeLayer = getActiveLayerInfo();
      const winePrefix =
        (typeof body.winePrefix === "string" && body.winePrefix.trim()) ||
        resolveLinuxWinePrefix(activeLayer, config.layerOverrides[config.activeLayerId]);
      if (!winePrefix) {
        sendJson(res, 400, {
          error:
            "No Wine/Proton WINEPREFIX was detected. Launch the game once or set Linux WINEPREFIX in Paths & Runtime first.",
        });
        return;
      }
      const override = ensureWineDllOverride(winePrefix, "xinput1_4", "native,builtin");
      if (!override.ok) {
        sendJson(res, 400, { error: override.error || "Unable to update Proton user.reg." });
        return;
      }
      sendJson(res, 200, { override, state: buildStateSnapshot() });
      return;
    }

    if (req.method === "POST" && p === "/api/runtimes/install") {
      const body = await readJsonBody(req);
      const runtimeId = String(body.runtimeId || "") as RuntimeId;
      if (
        runtimeId !== "scripthook-vi" &&
        runtimeId !== "vicehook" &&
        runtimeId !== "vise"
      ) {
        sendJson(res, 400, { error: "Invalid runtimeId." });
        return;
      }
      const activeLayer = getActiveLayerInfo();
      const runtimes = evaluateRuntimeRequirements(
        library,
        activeLayer,
        config.paths.platform,
        config.layerOverrides[config.activeLayerId]
      );
      const targetRt = runtimes.find((r) => r.spec.id === runtimeId)!;
      if (!targetRt.installDir) {
        sendJson(res, 400, {
          error: "Configure your active layer path in Paths & Runtime first.",
        });
        return;
      }
      const force = body.force === true;
      if (targetRt.conflictNotes.length > 0 && !force) {
        sendJson(res, 409, {
          conflict: true,
          warning: targetRt.conflictNotes.join(" "),
          runtime: targetRt,
        });
        return;
      }
      const includeCompanionMenu = body.includeCompanionMenu === true;
      const installed = await fetchAndInstallRuntime(runtimeId, activeLayer, {
        includeCompanionMenu,
      });
      let protonOverride: ReturnType<typeof ensureWineDllOverride> | undefined;
      if (runtimeId === "vise" && config.paths.platform === "linux") {
        const winePrefix = resolveLinuxWinePrefix(
          activeLayer,
          config.layerOverrides[config.activeLayerId]
        );
        if (winePrefix) {
          protonOverride = ensureWineDllOverride(winePrefix, "xinput1_4", "native,builtin");
        }
      }
      sendJson(res, 200, {
        installed,
        ...(protonOverride ? { protonOverride } : {}),
        state: buildStateSnapshot(),
      });
      return;
    }

    if (req.method === "POST" && p === "/api/runtimes/uninstall") {
      const body = await readJsonBody(req);
      const runtimeId = String(body.runtimeId || "") as RuntimeId;
      if (
        runtimeId !== "scripthook-vi" &&
        runtimeId !== "vicehook" &&
        runtimeId !== "vise"
      ) {
        sendJson(res, 400, { error: "Invalid runtimeId." });
        return;
      }
      const activeLayer = getActiveLayerInfo();
      const installDir =
        runtimeId === "vise" ? activeLayer.viseDir : activeLayer.modsDir;
      const removed = uninstallRuntime(runtimeId, installDir);
      sendJson(res, 200, { removed, state: buildStateSnapshot() });
      return;
    }

    if (req.method === "POST" && p === "/api/mods/install-from-hub") {
      const body = await readJsonBody(req);
      const hubUrl = String(body.hubUrl || config.hubUrl).replace(/\/+$/, "");
      const modId = String(body.modId || "").trim();
      if (!modId) {
        sendJson(res, 400, { error: "Missing modId." });
        return;
      }
      const dlRes = await fetch(`${hubUrl}/api/mods/${encodeURIComponent(modId)}/download`);
      if (!dlRes.ok) {
        sendJson(res, 502, {
          error: `Hub returned HTTP ${dlRes.status} for '${modId}'.`,
        });
        return;
      }
      const expectedSha = dlRes.headers.get("x-vicedock-sha256");
      const zipBytes = Buffer.from(await dlRes.arrayBuffer());
      const actualSha = createHash("sha256").update(zipBytes).digest("hex");
      if (expectedSha && expectedSha.toLowerCase() !== actualSha) {
        sendJson(res, 422, {
          error: `SHA-256 verification failed after download (${actualSha} != ${expectedSha}).`,
        });
        return;
      }
      const resInstall = installModFromZipBytes(zipBytes, "hub");
      if (resInstall.error || !resInstall.record) {
        sendJson(res, 422, { error: resInstall.error, report: resInstall.report });
        return;
      }
      sendJson(res, 201, {
        mod: resInstall.record,
        report: resInstall.report,
        state: buildStateSnapshot(),
      });
      return;
    }

    const handleImportedModBytes = (
      filename: string,
      raw: Buffer,
      manifestOverride?: Partial<ModManifest>,
      allowPeOverride = false
    ): {
      status: number;
      payload: Record<string, unknown>;
    } => {
      const lower = filename.toLowerCase();
      let zipBytes: Uint8Array = raw;
      let autoGeneratedManifest = false;
      let skippedFiles: string[] = [];
      let quarantinedHelperFiles: Array<{ relPath: string; sha256: string; data: Uint8Array }> = [];

      if (lower.endsWith(".zip")) {
        const prepared = prepareThirdPartyZipPackage(
          raw,
          filename,
          manifestOverride ?? {},
          { allowPeOverride }
        );
        if (
          !prepared.manifest ||
          (!allowPeOverride && prepared.report.verdict === "REJECT")
        ) {
          return {
            status: 422,
            payload: {
              error:
                prepared.report.findings[0]?.message ||
                "Archive blocked by local security vetter (verdict: REJECT).",
              report: prepared.report,
              findings: prepared.report.findings,
              skippedFiles: prepared.skippedFiles,
              overridable: isOverridablePeRejection(prepared.report.findings),
            },
          };
        }
        zipBytes = prepared.zipBytes;
        autoGeneratedManifest = prepared.autoGeneratedManifest;
        skippedFiles = prepared.skippedFiles;
        quarantinedHelperFiles = prepared.quarantinedHelperFiles;
      } else if (lower.endsWith(".asi") || lower.endsWith(".dll")) {
        const peCheck = vetPeBinary(raw, filename);
        if (peCheck.verdict === "REJECT" && !allowPeOverride) {
          return {
            status: 422,
            payload: {
              error:
                peCheck.findings[0]?.message ||
                "Binary blocked by local PE vetter (verdict: REJECT).",
              pe: peCheck,
              findings: peCheck.findings,
              overridable: isOverridablePeRejection(peCheck.findings),
            },
          };
        }
        zipBytes = wrapSingleModFileAsZip(
          filename,
          raw,
          manifestOverride ?? {}
        ).zipBytes;
      } else if (
        lower.endsWith(".lua") ||
        lower.endsWith(".luau") ||
        lower.endsWith(".ini") ||
        lower.endsWith(".json")
      ) {
        zipBytes = wrapSingleModFileAsZip(
          filename,
          raw,
          manifestOverride ?? {}
        ).zipBytes;
      } else {
        return {
          status: 400,
          payload: {
            error: `Unsupported file type '${filename}'. Import .zip, .asi, .dll, .lua, .luau, .ini, or .json.`,
          },
        };
      }

      const resInstall = installModFromZipBytes(
        zipBytes,
        "local-import",
        allowPeOverride
      );
      if (resInstall.error || !resInstall.record) {
        return {
          status: 422,
          payload: {
            error: resInstall.error,
            report: resInstall.report,
            findings: resInstall.report.findings,
            overridable: Boolean(resInstall.overridable),
          },
        };
      }
      if (quarantinedHelperFiles.length > 0) {
        const helperRoot = path.resolve(resInstall.record.dirPath, ".vicedock-helpers");
        for (const hf of quarantinedHelperFiles) {
          const outPath = path.resolve(helperRoot, hf.relPath);
          if (!outPath.startsWith(helperRoot + path.sep)) continue;
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, hf.data);
        }
      }
      return {
        status: 201,
        payload: {
          mod: resInstall.record,
          report: resInstall.report,
          autoGeneratedManifest,
          skippedFiles,
          state: buildStateSnapshot(),
        },
      };
    };

    if (req.method === "POST" && p === "/api/mods/import-raw") {
      const headerName = String(req.headers["x-vicedock-filename"] || "mod.zip");
      let filename = "mod.zip";
      try {
        filename = decodeURIComponent(headerName);
      } catch {
        filename = headerName;
      }
      const raw = await readRawBody(req, 250 * 1024 * 1024);
      if (raw.length === 0) {
        sendJson(res, 400, { error: "Empty upload body." });
        return;
      }
      const allowOverride =
        String(req.headers["x-vicedock-allow-override"] || "").toLowerCase() ===
        "true";
      const outcome = handleImportedModBytes(filename, raw, undefined, allowOverride);
      sendJson(res, outcome.status, outcome.payload);
      return;
    }

    if (req.method === "POST" && p === "/api/mods/import-path") {
      const body = await readJsonBody(req);
      const rawPath = typeof body.filePath === "string" ? body.filePath.trim() : "";
      if (!rawPath) {
        sendJson(res, 400, { error: "Missing filePath." });
        return;
      }
      const resolved = path.resolve(rawPath);
      if (!fs.existsSync(resolved)) {
        sendJson(res, 404, { error: "File not found on disk." });
        return;
      }
      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolved);
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : "Unable to inspect file.",
        });
        return;
      }
      if (!stat.isFile()) {
        sendJson(res, 400, {
          error:
            "Drop mod files (.zip, .asi, .dll, .lua, .luau, .ini, .json), not folders.",
        });
        return;
      }
      if (stat.size === 0) {
        sendJson(res, 400, { error: "File is empty." });
        return;
      }
      if (stat.size > 250 * 1024 * 1024) {
        sendJson(res, 413, { error: "File exceeds 250 MB import limit." });
        return;
      }
      const allowOverride = body.allowOverride === true;
      const raw = fs.readFileSync(resolved);
      const outcome = handleImportedModBytes(
        path.basename(resolved),
        raw,
        undefined,
        allowOverride
      );
      sendJson(res, outcome.status, outcome.payload);
      return;
    }

    if (req.method === "POST" && p === "/api/mods/import") {
      const body = await readJsonBody(req);
      const filename = String(body.filename ?? "mod.zip");
      const base64Bytes = String(body.base64Bytes ?? "");
      if (!base64Bytes) {
        sendJson(res, 400, { error: "Missing base64Bytes." });
        return;
      }
      const allowOverride = body.allowOverride === true;
      const raw = Buffer.from(base64Bytes, "base64");
      const outcome = handleImportedModBytes(
        filename,
        raw,
        (body.manifestOverride ?? {}) as Partial<ModManifest>,
        allowOverride
      );
      sendJson(res, outcome.status, outcome.payload);
      return;
    }

    const runHelperMatch = p.match(/^\/api\/mods\/([a-z0-9-_]+)\/run-helper$/);
    if (req.method === "POST" && runHelperMatch) {
      const modId = runHelperMatch[1];
      const mod = library.find((m) => m.manifest.id === modId);
      if (!mod) {
        sendJson(res, 404, { error: "Mod not found." });
        return;
      }
      const body = await readJsonBody(req);
      const helperRelPath = String(
        body.helperRelPath || mod.manifest.helperTools?.[0]?.relPath || ""
      );
      if (!helperRelPath) {
        sendJson(res, 400, { error: "Missing helperRelPath." });
        return;
      }
      try {
        const result = await runCompanionHelperTool({
          mod,
          helperRelPath,
          paths: config.paths,
          activeLayer: getActiveLayerInfo(),
          layerOverride: config.layerOverrides[config.activeLayerId],
        });
        sendJson(res, 200, { result, state: buildStateSnapshot() });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (req.method === "POST" && p === "/api/scan/refresh") {
      const reconciled = reconcileStageState(config.paths);
      sendJson(res, 200, { reconciled, state: buildStateSnapshot() });
      return;
    }

    const modMatch = p.match(/^\/api\/mods\/([a-z0-9-_]+)$/);
    if (req.method === "PATCH" && modMatch) {
      const modId = modMatch[1];
      const body = await readJsonBody(req);
      const enabled = Boolean(body.enabled);
      const targetMod = library.find((m) => m.manifest.id === modId);
      if (enabled && targetMod?.verdict === "REJECT") {
        sendJson(res, 422, { error: "Rejected mods cannot be enabled." });
        return;
      }
      const activeProfile = config.profiles.find(
        (pr) => pr.id === config.activeProfileId
      );
      if (activeProfile) {
        if (enabled && !activeProfile.enabledModIds.includes(modId)) {
          activeProfile.enabledModIds.push(modId);
        } else if (!enabled) {
          activeProfile.enabledModIds = activeProfile.enabledModIds.filter(
            (x) => x !== modId
          );
        }
        writeJsonAtomic(CONFIG_PATH, config);
      }
      syncProfileEnabledFlags();
      sendJson(res, 200, { state: buildStateSnapshot() });
      return;
    }

    if (req.method === "DELETE" && modMatch) {
      const modId = modMatch[1];
      const existing = library.find((m) => m.manifest.id === modId);
      if (existing && fs.existsSync(existing.dirPath)) {
        fs.rmSync(existing.dirPath, { recursive: true, force: true });
      }
      for (const pr of config.profiles) {
        pr.enabledModIds = pr.enabledModIds.filter((x) => x !== modId);
      }
      library = library.filter((m) => m.manifest.id !== modId);
      writeJsonAtomic(CONFIG_PATH, config);
      writeJsonAtomic(LIBRARY_INDEX_PATH, library);
      sendJson(res, 200, { state: buildStateSnapshot() });
      return;
    }

    if (req.method === "POST" && p === "/api/profiles/select") {
      const body = await readJsonBody(req);
      const profileId = String(body.profileId || "");
      const found = config.profiles.find((pr) => pr.id === profileId);
      if (!found) {
        sendJson(res, 404, { error: "Profile not found." });
        return;
      }
      config.activeProfileId = profileId;
      writeJsonAtomic(CONFIG_PATH, config);
      syncProfileEnabledFlags();
      sendJson(res, 200, { state: buildStateSnapshot() });
      return;
    }

    if (req.method === "GET" && p === "/api/stage/preview") {
      sendJson(res, 200, {
        plan: computeStagingPlan(library, config.paths, "1.10", {
          layerId: config.activeLayerId,
          layerInfo: getActiveLayerInfo(),
          stagingMode: config.stagingMode,
        }),
      });
      return;
    }

    if (req.method === "POST" && p === "/api/stage/apply") {
      const plan = computeStagingPlan(library, config.paths, "1.10", {
        layerId: config.activeLayerId,
        layerInfo: getActiveLayerInfo(),
        stagingMode: config.stagingMode,
      });
      if (plan.blocked) {
        sendJson(res, 422, {
          error: "Staging blocked by conflict or REJECT verdict.",
          plan,
        });
        return;
      }
      let autoBackup = null;
      if (plan.needsSaveBackup && fs.existsSync(config.paths.saveDir)) {
        autoBackup = createSaveBackup(
          config.paths.saveDir,
          config.paths.saveBackupDir,
          "vicedock-pre-stage"
        );
      }
      const applied = applyStagingPlan(plan, config.paths);
      sendJson(res, 200, {
        applied,
        autoBackup,
        state: buildStateSnapshot(),
      });
      return;
    }

    if (req.method === "POST" && p === "/api/stage/revert") {
      const body = await readJsonBody(req);
      const preserveCoreLoaders = body.preserveCoreLoaders === true;
      const result = revertStagingPlan(config.paths, { preserveCoreLoaders });
      sendJson(res, 200, { result, state: buildStateSnapshot() });
      return;
    }

    if (req.method === "GET" && p === "/api/backups") {
      sendJson(res, 200, { backups: listSaveBackups(config.paths.saveBackupDir) });
      return;
    }

    if (req.method === "POST" && p === "/api/backups") {
      const body = await readJsonBody(req);
      const label = String(body.label || "manual-vicedock");
      const backup = createSaveBackup(
        config.paths.saveDir,
        config.paths.saveBackupDir,
        label
      );
      sendJson(res, 201, { backup, state: buildStateSnapshot() });
      return;
    }

    if (req.method === "POST" && p === "/api/backups/restore") {
      const body = await readJsonBody(req);
      const name = String(body.name || "").trim();
      const restored = restoreSaveBackup(
        name,
        config.paths.saveDir,
        config.paths.saveBackupDir
      );
      sendJson(res, 200, { ...restored, state: buildStateSnapshot() });
      return;
    }

    if (req.method === "POST" && p === "/api/backups/open") {
      const body = await readJsonBody(req);
      const name = String(body.name || "").trim();
      if (!name || name === "." || name === "..") {
        sendJson(res, 400, { error: "Invalid backup name." });
        return;
      }
      const root = path.resolve(config.paths.saveBackupDir);
      const targetDir = path.resolve(root, name);
      if (
        !targetDir.startsWith(root + path.sep) ||
        path.dirname(targetDir) !== root ||
        !fs.existsSync(targetDir) ||
        !fs.statSync(targetDir).isDirectory()
      ) {
        sendJson(res, 404, { error: `Save backup folder '${name}' not found.` });
        return;
      }
      const opener = process.platform === "win32" ? "explorer" : "xdg-open";
      const child = spawn(opener, [targetDir], {
        detached: true,
        stdio: "ignore",
        env: buildCleanChildEnv(),
      });
      child.unref();
      sendJson(res, 200, { ok: true, opened: targetDir });
      return;
    }

    if (req.method === "POST" && p === "/api/open-url") {
      const body = await readJsonBody(req);
      const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        sendJson(res, 400, { error: "Only https:// URLs are allowed." });
        return;
      }
      if (parsed.protocol !== "https:") {
        sendJson(res, 400, { error: "Only https:// URLs are allowed." });
        return;
      }
      const opener =
        process.platform === "win32"
          ? "explorer"
          : process.platform === "darwin"
          ? "open"
          : "xdg-open";
      const child = spawn(opener, [parsed.href], {
        shell: false,
        detached: true,
        stdio: "ignore",
        env: buildCleanChildEnv(),
      });
      child.unref();
      sendJson(res, 200, { ok: true, url: parsed.href });
      return;
    }

    if (req.method === "GET" && p === "/api/crashes") {
      sendJson(res, 200, { crashes: parseCrashReports(config.paths.crashesDir) });
      return;
    }

    if (req.method === "GET" && p === "/api/launcher-hook") {
      sendJson(res, 200, {
        linuxBashSnippet: [
          "# Add inside launch-desktop.sh right before running run.sh:",
          `play-n-mod --apply`,
          `trap 'play-n-mod --revert' EXIT`,
        ].join("\n"),
        windowsCmdSnippet: [
          "@echo off",
          "REM Play 'n' Mod Windows apply-on-launch wrapper",
          `play-n-mod.exe --apply || exit /b 1`,
          `larp.exe run "C:\\Games\\Grand Theft Auto VI\\game\\game_scarlett_master.exe" --execute`,
          `play-n-mod.exe --revert`,
        ].join("\n"),
      });
      return;
    }

    if (req.method === "GET" && p === "/api/launch/status") {
      sendJson(res, 200, {
        launchState,
        launcherCommand: selectedLauncher(config),
        autoRevertOnExit: config.autoRevertOnExit,
      });
      return;
    }

    if (req.method === "POST" && p === "/api/save-transfer") {
      const body = await readJsonBody(req);
      const pending = pendingTransfer;
      if (req.headers["x-pnm-transfer"] !== "confirm" || !pending ||
          pending.to !== config.activeLayerId || pending.token !== body.token ||
          !["idle", "error"].includes(launchState.status)) {
        sendJson(res, 409, { error: "Close the game and switch layers again." });
        return;
      }
      pendingTransfer = undefined;
      const plan = transferOffer(pending.from);
      if (!plan || plan.token !== pending.token) {
        sendJson(res, 409, { error: "Saves changed. Switch layers again." });
        return;
      }
      const backup = copyProgress(plan.source, plan.destination, plan.token);
      sendJson(res, 200, { backup });
      return;
    }

    if (req.method === "PATCH" && p === "/api/config") {
      const before = config.activeLayerId;
      const body = await readJsonBody(req);
      if (body.activeLayerId !== undefined && !LAYER_IDS.includes(body.activeLayerId as LayerId)) {
        sendJson(res, 400, { error: "Unknown compatibility layer." });
        return;
      }
      if (body.expectedLayerId !== undefined && body.expectedLayerId !== config.activeLayerId) {
        sendJson(res, 409, { error: "The active layer changed. Refresh and try again." });
        return;
      }
      if (
        typeof body.activeLayerId === "string" &&
        LAYER_IDS.includes(body.activeLayerId as LayerId)
      ) {
        config.activeLayerId = body.activeLayerId as LayerId;
      }
      if (body.stagingMode === "copy" || body.stagingMode === "symlink") {
        config.stagingMode = body.stagingMode;
      }
      if (body.layerOverrides && typeof body.layerOverrides === "object") {
        const nextOverrides = { ...config.layerOverrides };
        for (const [k, v] of Object.entries(
          body.layerOverrides as Record<string, LayerOverride | null>
        )) {
          if (!LAYER_IDS.includes(k as LayerId)) continue;
          const lid = k as LayerId;
          if (!v || (!v.customModsDir?.trim() && !v.winePrefix?.trim() && !v.launcherCommand?.trim())) {
            delete nextOverrides[lid];
          } else {
            nextOverrides[lid] = {
              ...(v.customModsDir?.trim() ? { customModsDir: v.customModsDir.trim() } : {}),
              ...(v.winePrefix?.trim() ? { winePrefix: v.winePrefix.trim() } : {}),
              ...(v.launcherCommand?.trim() ? { launcherCommand: v.launcherCommand.trim() } : {}),
            };
          }
        }
        config.layerOverrides = nextOverrides;
      }
      if (typeof body.launcherCommand === "string") {
        setSelectedLauncher(config, body.launcherCommand);
      }
      if (typeof body.autoRevertOnExit === "boolean") {
        config.autoRevertOnExit = body.autoRevertOnExit;
      }
      if (typeof body.hubUrl === "string" && body.hubUrl.trim()) {
        config.hubUrl = body.hubUrl.trim();
      }
      if (body.paths && typeof body.paths === "object") {
        config.paths = { ...config.paths, ...(body.paths as Partial<ViceDockPaths>) };
      }
      writeJsonAtomic(CONFIG_PATH, config);
      pendingTransfer = undefined;
      let offer;
      let transferError;
      if (before !== config.activeLayerId && ["idle", "error"].includes(launchState.status)) {
        try {
          offer = transferOffer(before);
          if (offer) pendingTransfer = { from: before, to: config.activeLayerId, token: offer.token };
        } catch {
          transferError = "Could not verify the save folders. No progress was copied.";
        }
      }
      sendJson(res, 200, { config, state: buildStateSnapshot(), offer, transferError });
      return;
    }

    if (req.method === "POST" && p === "/api/launch") {
      const body = await readJsonBody(req);
      const dryRun = body.dryRun === true;
      if (body.expectedLayerId !== undefined && body.expectedLayerId !== config.activeLayerId) {
        sendJson(res, 409, { error: "The active layer changed. Refresh before launching." });
        return;
      }
      if (!dryRun && (launchState.status === "running" || launchState.status === "staging")) {
        sendJson(res, 409, {
          error: "Game launcher process is already running.",
          launchState,
        });
        return;
      }
      if (!selectedLauncher(config)) {
        sendJson(res, 400, {
          error: "Set a launcher for the selected layer in Paths & Runtime before launching.",
        });
        return;
      }
      const result = await executeLaunchLifecycle({
        library,
        paths: config.paths,
        launcherCommand: selectedLauncher(config),
        autoRevertOnExit: config.autoRevertOnExit,
        layerId: config.activeLayerId,
        layerInfo: getActiveLayerInfo(),
        layerOverride: config.layerOverrides[config.activeLayerId],
        stagingMode: config.stagingMode,
        dryRun,
        waitForExit: false,
        onStateChange: (next) => {
          launchState = next;
        },
      });
      if (result.blocked) {
        sendJson(res, 422, {
          error: "Staging blocked by file conflicts or ABI mismatch.",
          plan: result.plan,
        });
        return;
      }
      sendJson(res, 200, {
        ...result,
        launchState,
        state: buildStateSnapshot(),
      });
      return;
    }

    if (req.method === "POST" && p === "/api/shutdown") {
      sendJson(res, 200, { ok: true, shuttingDown: true });
      const timer = setTimeout(() => process.exit(0), 300);
      timer.unref();
      server.close(() => {
        clearTimeout(timer);
        process.exit(0);
      });
      return;
    }

    if (req.method === "GET" && tryServeStatic(p, res)) {
      return;
    }

    sendJson(res, 404, { error: "Not found." });
  } catch (err) {
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

if (isEntrypoint && process.env.VICEDOCK_NO_LISTEN !== "1") {
  runCliHooksIfRequested().then((handled) => {
    if (!handled) {
      server.listen(PORT, "127.0.0.1", () => {
        console.log(`Play 'n' Mod Manager listening at http://127.0.0.1:${PORT}`);
      });
    }
  });
}
