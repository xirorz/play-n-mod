import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type LayerId =
  | "larp"
  | "cnf-larp"
  | "larpcity"
  | "larp-amd"
  | "victory"
  | "revictory"
  | "foxhound"
  | "darner"
  | "vodka";

export type LayerFamily = "larp" | "victory" | "darner" | "vodka";

export type LoaderKind = "scripthook-vi" | "vicehook" | "vise" | "universal";

export type StagingMode = "copy" | "symlink";

export interface LayerOverride {
  customModsDir?: string;
  winePrefix?: string;
  launcherCommand?: string;
}

export interface LayerProfile {
  id: LayerId;
  name: string;
  family: LayerFamily;
  executableNames: string[];
  windowsLocalAppDataRel: string;
  envModsVar?: "LARP_MODS_DIR" | "DARNER_HOME";
  supportsPortableModsDir: boolean;
  shviSupported: boolean;
  viceHookSupported: boolean;
  requiresDarnerModsFlag?: boolean;
  notes: string;
}

export interface LayerPathPathsInput {
  platform: "linux" | "win32" | "other";
  gameDir: string;
  larpDir: string;
}

export type LayerResolutionSource =
  | "custom-override"
  | "env"
  | "portable"
  | "proton-prefix"
  | "windows-localappdata"
  | "not-detected";

export interface ResolvedLayerInfo {
  profile: LayerProfile;
  modsDir: string;
  runnerRoot: string;
  viseDir: string;
  windowsDefaultPath: string;
  source: LayerResolutionSource;
  exists: boolean;
  hasViceHookDll: boolean;
  hasShviCore: boolean;
  hasViseCore: boolean;
  darnerFlagMissing: boolean;
}

export const LAYER_REGISTRY: readonly LayerProfile[] = [
  {
    id: "larp",
    name: "larp",
    family: "larp",
    executableNames: ["larp.exe"],
    windowsLocalAppDataRel: "larp/mods",
    envModsVar: "LARP_MODS_DIR",
    supportsPortableModsDir: true,
    shviSupported: true,
    viceHookSupported: true,
    notes: "Loads mods beside larp.exe/bin (<larp>/mods) or %LOCALAPPDATA%\\larp\\mods; leave .asi plugins beside ViceHook.dll to avoid double-loading.",
  },
  {
    id: "cnf-larp",
    name: "CNF-Larp",
    family: "larp",
    executableNames: ["larp.exe"],
    windowsLocalAppDataRel: "CNF-Larp/mods",
    envModsVar: "LARP_MODS_DIR",
    supportsPortableModsDir: true,
    shviSupported: true,
    viceHookSupported: true,
    notes: "CNF larp build supporting portable mods/ or %LOCALAPPDATA%\\CNF-Larp\\mods; supports LARP_MODS_DIR override.",
  },
  {
    id: "larpcity",
    name: "LarpCity",
    family: "larp",
    executableNames: ["larp.exe"],
    windowsLocalAppDataRel: "larp/mods",
    envModsVar: "LARP_MODS_DIR",
    supportsPortableModsDir: true,
    shviSupported: true,
    viceHookSupported: true,
    notes: "LarpCity fork supporting <larp>/mods, %LOCALAPPDATA%\\larp\\mods, LARP_MODS_DIR, and both ScriptHook VI + ViceHook.",
  },
  {
    id: "larp-amd",
    name: "Larp-AMD",
    family: "larp",
    executableNames: ["larp.exe"],
    windowsLocalAppDataRel: "CNF-Larp-AMD/mods",
    envModsVar: "LARP_MODS_DIR",
    supportsPortableModsDir: true,
    shviSupported: true,
    viceHookSupported: true,
    notes: "Radeon-tuned larp fork using <larp>/mods or %LOCALAPPDATA%\\CNF-Larp-AMD\\mods.",
  },
  {
    id: "victory",
    name: "VIctory",
    family: "victory",
    executableNames: ["victory.exe"],
    windowsLocalAppDataRel: "victory/mods",
    supportsPortableModsDir: false,
    shviSupported: true,
    viceHookSupported: true,
    notes: "Uses %LOCALAPPDATA%\\victory\\mods (or Wine/Proton prefix AppData\\Local\\victory\\mods) and optional VICTORY_LOAD_DLLS host hook.",
  },
  {
    id: "revictory",
    name: "ReVIctory",
    family: "victory",
    executableNames: ["victory.exe"],
    windowsLocalAppDataRel: "victory/mods",
    supportsPortableModsDir: false,
    shviSupported: true,
    viceHookSupported: true,
    notes: "ReVIctory runner branch sharing VIctory's %LOCALAPPDATA%\\victory\\mods convention.",
  },
  {
    id: "foxhound",
    name: "FoxHound",
    family: "victory",
    executableNames: ["foxhound.exe"],
    windowsLocalAppDataRel: "victory/mods",
    supportsPortableModsDir: false,
    shviSupported: true,
    viceHookSupported: true,
    notes: "VIctory-derived FoxHound runner loading DLLs and ViceHook mods from %LOCALAPPDATA%\\victory\\mods.",
  },
  {
    id: "darner",
    name: "darner",
    family: "darner",
    executableNames: ["darner.exe"],
    windowsLocalAppDataRel: "darner/mods",
    envModsVar: "DARNER_HOME",
    supportsPortableModsDir: false,
    shviSupported: true,
    viceHookSupported: true,
    requiresDarnerModsFlag: true,
    notes: "Uses %DARNER_HOME%\\mods or %LOCALAPPDATA%\\darner\\mods; requires DARNER_MODS=1 in darner-settings.txt.",
  },
  {
    id: "vodka",
    name: "VODKA",
    family: "vodka",
    executableNames: ["vodka.exe"],
    windowsLocalAppDataRel: "VODKA/mods",
    envModsVar: "LARP_MODS_DIR",
    supportsPortableModsDir: true,
    shviSupported: true,
    viceHookSupported: true,
    notes: "Uses <vodka>/mods beside vodka.exe, %LOCALAPPDATA%\\VODKA\\mods, or LARP_MODS_DIR.",
  },
];

export const LAYER_IDS: readonly LayerId[] = LAYER_REGISTRY.map((l) => l.id);

export const PROTECTED_CORE_LOADERS = new Set([
  "vicehook.dll",
  "scripthookvi.dll",
  "shvi_core.dll",
  "vise_core.dll",
  "vise-luau.asi",
  "xinput1_4.dll",
  "dinput8.dll",
  "version.dll",
  "vicerpf_mods.dll",
]);

/**
 * Returns true when a target file is a protected core loader DLL that must not
 * be purged when toggling individual script mods on or off.
 */
export function isProtectedCoreLoaderFilename(filePath: string): boolean {
  const base = filePath.replace(/^.*[\\/]/, "").toLowerCase();
  return PROTECTED_CORE_LOADERS.has(base);
}

export function getLayerProfile(layerId: string): LayerProfile {
  const found = LAYER_REGISTRY.find((l) => l.id === layerId);
  if (!found) {
    return LAYER_REGISTRY[2]; // default to LarpCity
  }
  return found;
}

/**
 * Discovers candidate Wine/Proton prefix directories under standard Steam, Flatpak Steam,
 * and system Wine roots without requiring any specific runner to be installed.
 */
export function discoverWineProtonPrefixes(homeDir = os.homedir()): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (dir: string) => {
    const resolved = path.resolve(dir);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      found.push(resolved);
    }
  };

  const compatRoots = [
    path.join(homeDir, ".local", "share", "Steam", "steamapps", "compatdata"),
    path.join(homeDir, ".steam", "steam", "steamapps", "compatdata"),
    path.join(
      homeDir,
      ".var",
      "app",
      "com.valvesoftware.Steam",
      ".local",
      "share",
      "Steam",
      "steamapps",
      "compatdata"
    ),
  ];

  for (const root of compatRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const pfx = path.join(root, ent.name, "pfx");
        if (fs.existsSync(pfx)) pushUnique(pfx);
      }
    } catch {
      // Ignore unreadable directories
    }
  }

  const defaultWine = path.join(homeDir, ".wine");
  if (fs.existsSync(defaultWine)) {
    pushUnique(defaultWine);
  }

  return found;
}

/**
 * Maps a Wine/Proton prefix root to an AppData\Local relative layer subpath.
 */
export function resolveWinePrefixLocalAppData(
  prefixPath: string,
  relSubpath: string,
  username?: string
): string {
  const cleanRel = relSubpath.replace(/\\/g, "/").split("/").filter(Boolean);
  const directDriveC = fs.existsSync(path.join(prefixPath, "pfx", "drive_c"))
    ? path.join(prefixPath, "pfx", "drive_c")
    : path.join(prefixPath, "drive_c");

  const candidateUsers = ["steamuser"];
  if (username) candidateUsers.push(username);
  try {
    const osUser = os.userInfo().username;
    if (osUser && !candidateUsers.includes(osUser)) {
      candidateUsers.push(osUser);
    }
  } catch {
    // Ignore when userInfo unavailable
  }

  for (const user of candidateUsers) {
    const candidate = path.join(directDriveC, "users", user, "AppData", "Local", ...cleanRel);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return path.join(directDriveC, "users", "steamuser", "AppData", "Local", ...cleanRel);
}

function hasCaseInsensitiveFile(dirPath: string, targetLower: string): boolean {
  if (!fs.existsSync(dirPath)) return false;
  try {
    for (const entry of fs.readdirSync(dirPath)) {
      if (entry.toLowerCase() === targetLower) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function checkDarnerFlagMissing(modsDir: string, profile: LayerProfile): boolean {
  if (!profile.requiresDarnerModsFlag) return false;
  const parentDir = path.dirname(modsDir);
  const candidates = [
    path.join(parentDir, "darner-settings.txt"),
    path.join(modsDir, "darner-settings.txt"),
  ];
  for (const cfgPath of candidates) {
    if (fs.existsSync(cfgPath)) {
      try {
        const text = fs.readFileSync(cfgPath, "utf8");
        return !/^\s*DARNER_MODS\s*=\s*1\b/m.test(text);
      } catch {
        return true;
      }
    }
  }
  return false;
}

export interface ResolveLayerOptions {
  paths: LayerPathPathsInput;
  override?: LayerOverride;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  prefixes?: string[];
}

/**
 * Resolves a user-supplied launcher executable (.exe/.sh/.cmd/.bat), runner root folder,
 * or explicit `mods` folder into its target `mods` directory.
 */
export function resolveUserProvidedLayerPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";

  const isWinLiteral = /^[a-zA-Z]:[\\/]/.test(trimmed) || (trimmed.includes("\\") && !trimmed.startsWith("/"));
  const p = isWinLiteral ? path.win32 : path;
  const expanded =
    !isWinLiteral && trimmed.startsWith("~/")
      ? path.join(os.homedir(), trimmed.slice(2))
      : trimmed;
  const resolved = isWinLiteral ? path.win32.normalize(expanded) : path.resolve(expanded);
  const lower = resolved.toLowerCase();

  if (p.basename(lower) === "mods") {
    return resolved;
  }

  if (
    lower.endsWith(".exe") ||
    lower.endsWith(".sh") ||
    lower.endsWith(".cmd") ||
    lower.endsWith(".bat")
  ) {
    const parent = p.dirname(resolved);
    const parentBase = p.basename(parent).toLowerCase();
    const runnerRoot =
      parentBase === "bin" || parentBase === "linux" ? p.dirname(parent) : parent;
    return p.join(runnerRoot, "mods");
  }

  const canInspectDisk = !isWinLiteral || process.platform === "win32";
  if (canInspectDisk && fs.existsSync(resolved)) {
    try {
      if (fs.statSync(resolved).isDirectory()) {
        const entries = fs.readdirSync(resolved);
        const hasRunnerMarkers = entries.some((entry) => {
          const el = entry.toLowerCase();
          return el === "mods" || el === "bin" || el.endsWith(".exe");
        });
        if (hasRunnerMarkers) {
          return p.join(resolved, "mods");
        }
      }
    } catch {
      // Ignore unreadable directory and return resolved path as provided
    }
  }

  return resolved;
}

/**
 * Resolves the target mods folder for any supported compatibility layer
 * using explicit overrides, environment variables, existing native LOCALAPPDATA,
 * existing portable runner folders, or existing Wine/Proton compatdata prefixes.
 * Returns empty modsDir (`source: "not-detected"`) if nothing is detected locally.
 */
export function resolveLayerModsDir(
  layerId: LayerId,
  opts: ResolveLayerOptions
): ResolvedLayerInfo {
  const profile = getLayerProfile(layerId);
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const relSegments = profile.windowsLocalAppDataRel.split("/").filter(Boolean);
  const windowsDefaultPath = `%LOCALAPPDATA%\\${relSegments.join("\\")}`;
  const isWin = opts.paths.platform === "win32";

  let modsDir = "";
  let source: LayerResolutionSource = "not-detected";

  if (opts.override?.customModsDir?.trim()) {
    modsDir = resolveUserProvidedLayerPath(opts.override.customModsDir);
    source = "custom-override";
  } else if (opts.override?.winePrefix?.trim()) {
    modsDir = resolveWinePrefixLocalAppData(
      opts.override.winePrefix.trim(),
      profile.windowsLocalAppDataRel
    );
    source = "proton-prefix";
  } else if (profile.envModsVar === "LARP_MODS_DIR" && env.LARP_MODS_DIR?.trim()) {
    modsDir = path.resolve(env.LARP_MODS_DIR.trim());
    source = "env";
  } else if (profile.envModsVar === "DARNER_HOME" && env.DARNER_HOME?.trim()) {
    modsDir = path.join(path.resolve(env.DARNER_HOME.trim()), "mods");
    source = "env";
  } else if (isWin) {
    const localAppData =
      env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    const winCandidate = path.join(localAppData, ...relSegments);
    if (
      profile.family === "larp" &&
      opts.paths.larpDir &&
      fs.existsSync(path.join(opts.paths.larpDir, "mods"))
    ) {
      modsDir = path.join(opts.paths.larpDir, "mods");
      source = "portable";
    } else if (fs.existsSync(winCandidate) || fs.existsSync(path.dirname(winCandidate))) {
      modsDir = winCandidate;
      source = "windows-localappdata";
    }
  } else {
    // Linux / Proton resolution (only use detected locations; never assume uninstalled paths)
    const portableCandidate = path.join(opts.paths.larpDir, "mods");
    if (
      profile.family === "larp" &&
      opts.paths.larpDir &&
      fs.existsSync(opts.paths.larpDir)
    ) {
      modsDir = portableCandidate;
      source = "portable";
    } else {
      const prefixes = opts.prefixes ?? discoverWineProtonPrefixes(homeDir);
      for (const pfx of prefixes) {
        const candidate = resolveWinePrefixLocalAppData(
          pfx,
          profile.windowsLocalAppDataRel
        );
        if (fs.existsSync(candidate) || fs.existsSync(path.dirname(candidate))) {
          modsDir = candidate;
          source = "proton-prefix";
          break;
        }
      }
    }
  }

  const exists = Boolean(modsDir) && fs.existsSync(modsDir);
  const runnerRoot = modsDir
    ? path.basename(modsDir).toLowerCase() === "mods"
      ? path.dirname(modsDir)
      : modsDir
    : "";
  const viseDir = runnerRoot
    ? fs.existsSync(path.join(runnerRoot, "bin"))
      ? path.join(runnerRoot, "bin")
      : runnerRoot
    : "";
  const hasViceHookDll = Boolean(modsDir) && hasCaseInsensitiveFile(modsDir, "vicehook.dll");
  const hasShviCore =
    (Boolean(modsDir) &&
      (hasCaseInsensitiveFile(modsDir, "scripthookvi.dll") ||
        hasCaseInsensitiveFile(modsDir, "shvi_core.dll"))) ||
    hasCaseInsensitiveFile(path.join(opts.paths.gameDir, "shvi"), "shvi_core.dll");
  const hasViseCore =
    Boolean(viseDir) &&
    (hasCaseInsensitiveFile(viseDir, "vise_core.dll") ||
      hasCaseInsensitiveFile(runnerRoot, "vise_core.dll") ||
      hasCaseInsensitiveFile(modsDir, "vise_core.dll"));
  const darnerFlagMissing = Boolean(modsDir) && checkDarnerFlagMissing(modsDir, profile);

  return {
    profile,
    modsDir,
    runnerRoot,
    viseDir,
    windowsDefaultPath,
    source,
    exists,
    hasViceHookDll,
    hasShviCore,
    hasViseCore,
    darnerFlagMissing,
  };
}

export function resolveAllLayers(
  paths: LayerPathPathsInput,
  overrides: Partial<Record<LayerId, LayerOverride>> = {},
  env: NodeJS.ProcessEnv = process.env,
  homeDir = os.homedir()
): ResolvedLayerInfo[] {
  const prefixes = discoverWineProtonPrefixes(homeDir);
  return LAYER_REGISTRY.map((profile) =>
    resolveLayerModsDir(profile.id, {
      paths,
      override: overrides[profile.id],
      env,
      homeDir,
      prefixes,
    })
  );
}
