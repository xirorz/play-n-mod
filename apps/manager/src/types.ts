export interface PeVettingResult {
  filename: string;
  sha256: string;
  sizeBytes: number;
  validPe64Dll: boolean;
  isShviPlugin: boolean;
  isShviCore: boolean;
  isViceHookPlugin: boolean;
  isViceHookCore: boolean;
  isVisePlugin: boolean;
  isViseCore: boolean;
  usesWinRt?: boolean;
  exports: string[];
  imports: Record<string, string[]>;
  sections: Array<{
    name: string;
    executable: boolean;
    entropy: number;
    rawDataSize: number;
  }>;
  findings: Array<{
    severity: "critical" | "high" | "medium" | "info";
    code: string;
    message: string;
    detail?: string;
  }>;
  riskScore: number;
  verdict: "PASS" | "REVIEW" | "REJECT";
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

export interface LayerProfile {
  id: string;
  name: string;
  family: "larp" | "victory" | "darner" | "vodka";
  executableNames: string[];
  windowsLocalAppDataRel: string;
  envModsVar?: "LARP_MODS_DIR" | "DARNER_HOME";
  supportsPortableModsDir: boolean;
  shviSupported: boolean;
  viceHookSupported: boolean;
  requiresDarnerModsFlag?: boolean;
  notes: string;
}

export interface LayerOverride {
  customModsDir?: string;
  winePrefix?: string;
  launcherCommand?: string;
}

export interface ResolvedLayerInfo {
  profile: LayerProfile;
  modsDir: string;
  runnerRoot: string;
  viseDir: string;
  windowsDefaultPath: string;
  source:
    | "custom-override"
    | "env"
    | "portable"
    | "proton-prefix"
    | "windows-localappdata"
    | "not-detected";
  exists: boolean;
  hasViceHookDll: boolean;
  hasShviCore: boolean;
  hasViseCore: boolean;
  darnerFlagMissing: boolean;
}

export interface ProtonDllOverrideStatus {
  needed: boolean;
  configured: boolean;
  source: "user.reg" | "linux.env" | "env" | "none";
  winePrefix: string;
  userRegPath: string;
}

export interface RuntimeStatus {
  spec: {
    id: "scripthook-vi" | "vicehook" | "vise";
    name: string;
    repoSlug: string;
    repoUrl: string;
    releasesUrl: string;
    description: string;
  };
  installed: boolean;
  installDir: string;
  requiredByModIds: string[];
  requiredByModNames: string[];
  conflictNotes: string[];
  platformNotes?: string[];
  managedByViceDock: boolean;
  protonOverride?: ProtonDllOverrideStatus;
}

export interface ModHelperTool {
  name: string;
  relPath: string;
  sha256: string;
  companionFiles?: string[];
}

export interface LibraryModRecord {
  manifest: {
    id: string;
    name: string;
    version: string;
    author: string;
    summary: string;
    category: string;
    loader?: "scripthook-vi" | "vicehook" | "vise" | "universal";
    layers?: string[];
    gameBuild: string;
    shviAbi: string;
    platforms?: string[];
    touchesSave: boolean;
    sourceUrl?: string;
    excludedHelpers?: string[];
    helperTools?: ModHelperTool[];
    files: Array<{ src: string; target: string; sha256?: string }>;
  };
  enabled: boolean;
  installedAt: string;
  source: "hub" | "local-import";
  packageSha256: string;
  trustTier: "data-only" | "verified-source" | "vetted-binary";
  verdict: "PASS" | "REVIEW" | "REJECT";
  dirPath: string;
  windowsOnly?: boolean;
  linuxNotes?: string[];
  stagedWorkingDir?: string;
}

export interface StagingCleanupAction {
  destPath: string;
  action: "remove" | "restore" | "preserve-core" | "preserve-user-ini";
  reason: string;
}

export interface StagingPlan {
  layerId: string;
  targetModsDir: string;
  stagingMode: "copy" | "symlink";
  actions: Array<{
    modId: string;
    modName: string;
    kind: "copy" | "sync-core" | "svg-to-png" | "preserve-user-ini";
    mode: "copy" | "symlink";
    protectedCore: boolean;
    srcPath: string;
    targetRel: string;
    destPath: string;
    sha256: string;
  }>;
  cleanupActions: StagingCleanupAction[];
  conflicts: Array<{ targetRel: string; modIds: string[]; message: string }>;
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

export interface ManagerState {
  executablePath?: string;
  paths: {
    platform: string;
    gameDir: string;
    larpDir: string;
    saveDir: string;
    saveBackupDir: string;
    libraryDir: string;
    crashesDir: string;
  };
  hubUrl: string;
  profiles: Array<{ id: string; name: string; enabledModIds: string[] }>;
  activeProfileId: string;
  activeLayerId: string;
  stagingMode: "copy" | "symlink";
  layerOverrides: Record<string, LayerOverride>;
  layers: ResolvedLayerInfo[];
  activeLayer: ResolvedLayerInfo;
  activeWinePrefix?: string;
  runtimes: RuntimeStatus[];
  launcherCommand: string;
  autoRevertOnExit: boolean;
  launchState: LaunchState;
  library: LibraryModRecord[];
  installedGameMods: InstalledGameMod[];
  stagePlan: StagingPlan;
  backups: SaveBackupSummary[];
  crashes: CrashReportSummary[];
}

export interface HelperToolRunResult {
  helperName: string;
  helperRelPath: string;
  runner: "windows-direct" | "umu-run" | "wine";
  workingDir: string;
  winePrefix?: string;
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  stdout?: string;
  stderr?: string;
  durationMs?: number;
}

export interface HubModSummary {
  id: string;
  manifest: LibraryModRecord["manifest"] & { tags: string[] };
  verdict: "PASS" | "REVIEW" | "REJECT";
  trustTier: "data-only" | "verified-source" | "vetted-binary";
  downloads: number;
  packageSha256: string;
}
