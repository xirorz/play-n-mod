import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { LayerOverride, ResolvedLayerInfo } from "./layers.js";
import { isSafeRelativePath, normalizeRelPath } from "./manifest.js";
import { vetPeBinary } from "./pe-vetter.js";
import { LibraryModRecord, ViceDockPaths } from "./stager.js";

export type RuntimeId = "scripthook-vi" | "vicehook" | "vise";

export interface RuntimeSpec {
  id: RuntimeId;
  name: string;
  repoSlug: string;
  repoUrl: string;
  releasesUrl: string;
  assetPattern: RegExp;
  checksumAssetPattern: RegExp;
  description: string;
}

export interface ProtonDllOverrideStatus {
  needed: boolean;
  configured: boolean;
  source: "user.reg" | "linux.env" | "env" | "none";
  winePrefix: string;
  userRegPath: string;
}

export interface RuntimeStatus {
  spec: RuntimeSpec;
  installed: boolean;
  installDir: string;
  requiredByModIds: string[];
  requiredByModNames: string[];
  conflictNotes: string[];
  platformNotes: string[];
  managedByViceDock: boolean;
  protonOverride?: ProtonDllOverrideStatus;
}

export interface RuntimeInstallResult {
  runtimeId: RuntimeId;
  version: string;
  assetName: string;
  sha256: string;
  installDir: string;
  installedFiles: string[];
  skippedFiles: string[];
}

export const RUNTIME_REGISTRY: readonly RuntimeSpec[] = [
  {
    id: "scripthook-vi",
    name: "ScriptHook VI",
    repoSlug: "modpapi/scripthook-vi",
    repoUrl: "https://github.com/modpapi/scripthook-vi",
    releasesUrl: "https://github.com/modpapi/scripthook-vi/releases/latest",
    assetPattern: /^scripthook-vi-.*-mods-folder\.zip$/i,
    checksumAssetPattern: /^SHA256SUMS\.txt$/i,
    description:
      "C ABI plugin engine, NativeDB, fiber scheduler, and DXGI/D3D12 overlay (stages ScriptHookVI.dll + shvi/ into your active layer mods folder).",
  },
  {
    id: "vicehook",
    name: "ViceHook",
    repoSlug: "0x000NULL/vicehook",
    repoUrl: "https://github.com/0x000NULL/vicehook",
    releasesUrl: "https://github.com/0x000NULL/vicehook/releases/latest",
    assetPattern: /^ViceHook-.*-windows-x64\.zip$/i,
    checksumAssetPattern: /^ViceHook-.*-windows-x64\.zip\.sha256$/i,
    description:
      "ASI & Lua 5.4 script hook + trainer SDK (installs ViceHook.dll into your active layer mods folder).",
  },
  {
    id: "vise",
    name: "VISE",
    repoSlug: "letilav0/VISE",
    repoUrl: "https://github.com/letilav0/VISE",
    releasesUrl: "https://github.com/letilav0/VISE/releases/latest",
    assetPattern: /^VISE-Runner-Bundle-.*-windows-x64\.zip$/i,
    checksumAssetPattern: /^SHA256SUMS\.txt$/i,
    description:
      "VI Script Extender & Luau runtime (installs vise_core.dll, xinput1_4.dll proxy, profiles, and plugins/vise-luau.asi beside your runner executable).",
  },
];

export function getRuntimeSpec(id: RuntimeId): RuntimeSpec {
  const found = RUNTIME_REGISTRY.find((r) => r.id === id);
  if (!found) {
    throw new Error(`Unknown runtime id '${id}'.`);
  }
  return found;
}

function runtimeReceiptPath(installDir: string, runtimeId: RuntimeId): string {
  return path.join(installDir, `.vicedock-runtime-${runtimeId}.json`);
}

function inferModRuntime(mod: LibraryModRecord): RuntimeId | null {
  if (mod.manifest.loader === "vise") return "vise";
  if (mod.manifest.loader === "vicehook") return "vicehook";
  if (mod.manifest.loader === "scripthook-vi") return "scripthook-vi";
  if (mod.manifest.loader === "universal") return null;

  const targets = mod.manifest.files.map((f) => normalizeRelPath(f.target).toLowerCase());
  if (targets.some((t) => t.startsWith("vise/"))) return "vise";
  if (targets.some((t) => t.startsWith("mods/scripts/") || t.endsWith("vicehook.dll"))) {
    return "vicehook";
  }
  if (targets.some((t) => t.startsWith("shvi/"))) return "scripthook-vi";
  return null;
}

/**
 * Resolves `user.reg` inside a Wine or Proton prefix (handles both `<pfx>/user.reg` and `<root>/pfx/user.reg`).
 */
export function resolveWinePrefixUserRegPath(winePrefix: string): string {
  const trimmed = winePrefix.trim();
  if (!trimmed) return "";
  const direct = path.join(trimmed, "user.reg");
  if (fs.existsSync(direct)) return direct;
  const nestedPfx = path.join(trimmed, "pfx", "user.reg");
  if (fs.existsSync(nestedPfx)) return nestedPfx;
  return "";
}

function parseWineDllOverridesFromEnvString(raw: string, dllName: string): boolean {
  const target = dllName.toLowerCase();
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const namesPart = trimmed.slice(0, eqIdx).toLowerCase();
    const modePart = trimmed.slice(eqIdx + 1).toLowerCase();
    if (!modePart.includes("n")) continue;
    for (const name of namesPart.split(",")) {
      const cleaned = name.trim().replace(/^\*/, "");
      if (cleaned === target || cleaned === `${target}.dll`) {
        return true;
      }
    }
  }
  return false;
}

function parseWineDllOverrideFromUserReg(userRegText: string, dllName: string): boolean {
  const sectionMatch = userRegText.match(
    /^\[Software\\\\Wine\\\\DllOverrides\][^\r\n]*\r?\n([\s\S]*?)(?=^\[|\Z)/m
  );
  if (!sectionMatch) return false;
  const target = dllName.toLowerCase();
  for (const line of sectionMatch[1].split(/\r?\n/)) {
    const m = line.match(/^\s*"([^"]+)"\s*=\s*"([^"]*)"/);
    if (!m) continue;
    const key = m[1].toLowerCase().replace(/^\*/, "");
    const val = m[2].toLowerCase();
    if ((key === target || key === `${target}.dll`) && val.includes("native")) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a Wine/Proton DLL override (e.g. `xinput1_4=native,builtin`) is already active
 * via process env, `linux.env`, or the target prefix's `user.reg`.
 */
export function hasWineDllOverride(opts: {
  winePrefix?: string;
  dllName?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  activeLayer?: ResolvedLayerInfo;
}): {
  configured: boolean;
  source: "user.reg" | "linux.env" | "env" | "none";
  userRegPath: string;
} {
  const dllName = opts.dllName ?? "xinput1_4";
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const userRegPath = opts.winePrefix ? resolveWinePrefixUserRegPath(opts.winePrefix) : "";

  if (env.WINEDLLOVERRIDES && parseWineDllOverridesFromEnvString(env.WINEDLLOVERRIDES, dllName)) {
    return { configured: true, source: "env", userRegPath };
  }

  if (!opts.activeLayer || opts.activeLayer.profile.family === "larp") {
    const linuxEnvPath = path.join(homeDir, ".config", "larp", "linux.env");
    if (fs.existsSync(linuxEnvPath)) {
      try {
        const text = fs.readFileSync(linuxEnvPath, "utf8");
        const m = text.match(/^\s*(?:export\s+)?WINEDLLOVERRIDES=["']?([^"'\r\n#]+)["']?/m);
        if (m?.[1] && parseWineDllOverridesFromEnvString(m[1], dllName)) {
          return { configured: true, source: "linux.env", userRegPath };
        }
      } catch {
        // Ignore unreadable linux.env
      }
    }
  }

  if (userRegPath && fs.existsSync(userRegPath)) {
    try {
      const regText = fs.readFileSync(userRegPath, "utf8");
      if (parseWineDllOverrideFromUserReg(regText, dllName)) {
        return { configured: true, source: "user.reg", userRegPath };
      }
    } catch {
      // Ignore unreadable user.reg
    }
  }

  return { configured: false, source: "none", userRegPath };
}

/**
 * Idempotently adds or updates `"<dllName>"="native,builtin"` inside `[Software\\Wine\\DllOverrides]`
 * of the target prefix's `user.reg`, equivalent to configuring a DLL override in `winecfg`.
 */
export function ensureWineDllOverride(
  winePrefix: string,
  dllName = "xinput1_4",
  mode = "native,builtin"
): { ok: boolean; changed: boolean; userRegPath: string; error?: string } {
  const userRegPath = resolveWinePrefixUserRegPath(winePrefix);
  if (!userRegPath) {
    return {
      ok: false,
      changed: false,
      userRegPath: "",
      error:
        "No Wine/Proton user.reg found. Launch the game once or configure Linux WINEPREFIX in Paths & Runtime.",
    };
  }

  const raw = fs.readFileSync(userRegPath, "utf8");
  if (parseWineDllOverrideFromUserReg(raw, dllName)) {
    return { ok: true, changed: false, userRegPath };
  }

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const entryLine = `"${dllName}"="${mode}"`;
  const sectionHeaderRe = /^\[Software\\\\Wine\\\\DllOverrides\][^\r\n]*\r?\n/m;
  const headerMatch = sectionHeaderRe.exec(raw);

  let updated: string;
  if (headerMatch) {
    const sectionBodyStart = headerMatch.index + headerMatch[0].length;
    const afterStart = raw.slice(sectionBodyStart);
    const nextSectionMatch = /^\[/m.exec(afterStart);
    const sectionEnd = nextSectionMatch
      ? sectionBodyStart + nextSectionMatch.index
      : raw.length;
    const body = raw.slice(sectionBodyStart, sectionEnd);

    const keyRe = new RegExp(`^\\s*"\\*?${dllName}"\\s*=.*$`, "mi");
    let newBody: string;
    if (keyRe.test(body)) {
      newBody = body.replace(keyRe, entryLine);
    } else {
      const trimmedBody = body.replace(/[\r\n]+$/, "");
      newBody =
        (trimmedBody ? `${trimmedBody}${eol}${entryLine}` : entryLine) +
        (nextSectionMatch ? `${eol}${eol}` : eol);
    }
    updated = raw.slice(0, sectionBodyStart) + newBody + raw.slice(sectionEnd);
  } else {
    const trimmedRaw = raw.replace(/[\r\n]+$/, "");
    const epochSec = Math.floor(Date.now() / 1000);
    updated =
      `${trimmedRaw}${eol}${eol}` +
      `[Software\\\\Wine\\\\DllOverrides] ${epochSec}${eol}` +
      `${entryLine}${eol}`;
  }

  const tmp = `${userRegPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, updated, "utf8");
  fs.renameSync(tmp, userRegPath);
  return { ok: true, changed: true, userRegPath };
}

/**
 * Removes an override key added inside `[Software\\Wine\\DllOverrides]` of `user.reg`.
 */
export function removeWineDllOverride(
  winePrefix: string,
  dllName = "xinput1_4"
): { removed: boolean; userRegPath: string } {
  const userRegPath = resolveWinePrefixUserRegPath(winePrefix);
  if (!userRegPath) return { removed: false, userRegPath: "" };

  const raw = fs.readFileSync(userRegPath, "utf8");
  const sectionHeaderRe = /^\[Software\\\\Wine\\\\DllOverrides\][^\r\n]*\r?\n/m;
  const headerMatch = sectionHeaderRe.exec(raw);
  if (!headerMatch) return { removed: false, userRegPath };

  const sectionBodyStart = headerMatch.index + headerMatch[0].length;
  const afterStart = raw.slice(sectionBodyStart);
  const nextSectionMatch = /^\[/m.exec(afterStart);
  const sectionEnd = nextSectionMatch
    ? sectionBodyStart + nextSectionMatch.index
    : raw.length;
  const body = raw.slice(sectionBodyStart, sectionEnd);

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lineRe = new RegExp(`^\\s*"\\*?${dllName}"\\s*=.*(?:\\r?\\n|$)`, "gmi");
  const newBody = body.replace(lineRe, "");
  if (newBody === body) return { removed: false, userRegPath };

  const normalizedBody = newBody.trimEnd()
    ? `${newBody.trimEnd()}${nextSectionMatch ? `${eol}${eol}` : eol}`
    : "";
  const updated = raw.slice(0, sectionBodyStart) + normalizedBody + raw.slice(sectionEnd);
  const tmp = `${userRegPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, updated, "utf8");
  fs.renameSync(tmp, userRegPath);
  return { removed: true, userRegPath };
}

/**
 * Computes live install state, requirement links from enabled mods, and potential
 * multi-hook conflicts for ScriptHook VI, ViceHook, and VISE.
 */
export function evaluateRuntimeRequirements(
  library: LibraryModRecord[],
  activeLayer: ResolvedLayerInfo,
  platform: string = process.platform,
  layerOverride?: LayerOverride,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): RuntimeStatus[] {
  const enabledMods = library.filter((m) => m.enabled);

  return RUNTIME_REGISTRY.map((spec) => {
    const requiredMods = enabledMods.filter((m) => inferModRuntime(m) === spec.id);
    const installDir = spec.id === "vise" ? activeLayer.viseDir : activeLayer.modsDir;

    let installed = false;
    if (spec.id === "vise") installed = activeLayer.hasViseCore;
    else if (spec.id === "vicehook") installed = activeLayer.hasViceHookDll;
    else if (spec.id === "scripthook-vi") installed = activeLayer.hasShviCore;

    const managedByViceDock =
      Boolean(installDir) && fs.existsSync(runtimeReceiptPath(installDir, spec.id));

    const conflictNotes: string[] = [];
    const platformNotes: string[] = [];
    let protonOverride: ProtonDllOverrideStatus | undefined;

    if (spec.id === "vise") {
      if (activeLayer.hasShviCore) {
        conflictNotes.push(
          "ScriptHook VI (shvi_core.dll) is already active. Running both VISE and ScriptHook VI simultaneously hooks DXGI/D3D12 twice and may conflict or crash."
        );
      }
      if (activeLayer.hasViceHookDll) {
        conflictNotes.push(
          "ViceHook.dll is present in your mods folder; avoid mixing two script hooks at once."
        );
      }
      if (installDir && fs.existsSync(path.join(installDir, "xinput1_4.dll")) && !managedByViceDock) {
        conflictNotes.push(
          `Existing non-ViceDock 'xinput1_4.dll' found in '${installDir}'.`
        );
      }
      if (platform === "linux") {
        const winePrefix = resolveLinuxWinePrefix(activeLayer, layerOverride, env, homeDir);
        const overrideState = hasWineDllOverride({
          winePrefix,
          dllName: "xinput1_4",
          env,
          homeDir,
          activeLayer,
        });
        const needed = installed || requiredMods.length > 0;
        protonOverride = {
          needed,
          configured: overrideState.configured,
          source: overrideState.source,
          winePrefix,
          userRegPath: overrideState.userRegPath,
        };
        if (overrideState.configured) {
          platformNotes.push(
            `Linux/Proton: xinput1_4=native,builtin proxy override is active via ${overrideState.source} (Play 'n' Mod invokes your launcher directly without modifying its environment). Some Windows-only VISE plugins (such as WinRT OCR) still require Windows.`
          );
        } else {
          platformNotes.push(
            'Linux/Proton: VISE loads via an xinput1_4.dll proxy. Play \'n\' Mod can enable "xinput1_4"="native,builtin" in your Wine/Proton prefix user.reg automatically without modifying its environment.'
          );
        }
      }
    } else if (spec.id === "scripthook-vi" && activeLayer.hasViseCore) {
      conflictNotes.push(
        "VISE (vise_core.dll) is currently active in this runner; avoid mixing VISE and ScriptHook VI at once."
      );
    }

    return {
      spec,
      installed,
      installDir,
      requiredByModIds: requiredMods.map((m) => m.manifest.id),
      requiredByModNames: requiredMods.map((m) => m.manifest.name),
      conflictNotes,
      platformNotes,
      managedByViceDock,
      ...(protonOverride ? { protonOverride } : {}),
    };
  });
}

export type HelperToolInvocation =
  | {
      ok: true;
      command: string;
      args: string[];
      cwd: string;
      env: NodeJS.ProcessEnv;
      runner: "windows-direct" | "umu-run" | "wine";
      winePrefix?: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface HelperToolRunResult {
  helperName: string;
  helperRelPath: string;
  runner: "windows-direct" | "umu-run" | "wine";
  workingDir: string;
  winePrefix?: string;
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  stdout: string;
  stderr: string;
  durationMs: number;
}

/**
 * Resolves the mod's staged working directory where companion helper tools should run.
 */
export function resolveModStagedWorkingDir(
  mod: LibraryModRecord,
  paths: ViceDockPaths,
  activeLayer: ResolvedLayerInfo
): string {
  const runtime = inferModRuntime(mod);
  if (runtime === "vise") {
    return activeLayer.viseDir || activeLayer.runnerRoot || activeLayer.modsDir || paths.larpDir;
  }
  if (runtime === "scripthook-vi") {
    return path.join(paths.gameDir, "shvi");
  }
  return activeLayer.modsDir || path.join(paths.larpDir, "mods");
}

/**
 * Resolves an explicit Wine/Proton prefix on Linux without guessing non-existent defaults.
 */
export function resolveLinuxWinePrefix(
  activeLayer: ResolvedLayerInfo,
  override?: LayerOverride,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string {
  if (override?.winePrefix?.trim()) {
    return override.winePrefix.trim();
  }
  if (env.WINEPREFIX?.trim()) {
    return env.WINEPREFIX.trim();
  }
  if (activeLayer.source === "proton-prefix" && activeLayer.modsDir) {
    const norm = activeLayer.modsDir.replace(/\\/g, "/");
    const idx = norm.toLowerCase().indexOf("/drive_c/");
    if (idx > 0) {
      const candidate = norm.slice(0, idx);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  if (activeLayer.profile.family === "larp") {
    const linuxEnvPath = path.join(homeDir, ".config", "larp", "linux.env");
    if (fs.existsSync(linuxEnvPath)) {
      try {
        const text = fs.readFileSync(linuxEnvPath, "utf8");
        const wpMatch = text.match(/^\s*(?:export\s+)?WINEPREFIX=["']?([^"'\r\n#]+)["']?/m);
        if (wpMatch?.[1]?.trim() && fs.existsSync(wpMatch[1].trim())) {
          return wpMatch[1].trim();
        }
        const homeMatch = text.match(/^\s*(?:export\s+)?LARP_HOME=["']?([^"'\r\n#]+)["']?/m);
        if (homeMatch?.[1]?.trim()) {
          const pfxCandidate = path.join(homeMatch[1].trim(), "pfx");
          if (fs.existsSync(pfxCandidate)) {
            return pfxCandidate;
          }
        }
      } catch {
        // Ignore unreadable user config
      }
    }
  }
  return "";
}

function findExecutableOnPath(cmd: string): string | null {
  try {
    const out = execFileSync("which", [cmd], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

/**
 * Builds the platform-appropriate spawn invocation for a quarantined standalone .exe helper tool.
 */
export function buildHelperToolInvocation(opts: {
  exePath: string;
  workingDir: string;
  platform: string;
  winePrefix?: string;
  baseEnv?: NodeJS.ProcessEnv;
  availableRunners?: { umuRun?: string | null; wine?: string | null };
}): HelperToolInvocation {
  const baseEnv = opts.baseEnv ?? process.env;
  if (opts.platform === "win32") {
    return {
      ok: true,
      command: opts.exePath,
      args: [],
      cwd: opts.workingDir,
      env: { ...baseEnv },
      runner: "windows-direct",
    };
  }

  const prefix = opts.winePrefix?.trim() ?? "";
  if (!prefix) {
    return {
      ok: false,
      error:
        "No WINEPREFIX is configured for the active layer. Set your Wine/Proton prefix in Paths & Runtime → Multi-Layer Runner Registry (or export WINEPREFIX) before running Windows helper tools on Linux.",
    };
  }

  const wineBin =
    opts.availableRunners !== undefined
      ? opts.availableRunners.wine ?? null
      : findExecutableOnPath("wine");
  const umuBin =
    opts.availableRunners !== undefined
      ? opts.availableRunners.umuRun ?? null
      : findExecutableOnPath("umu-run");

  let runner: "wine" | "umu-run" | null = null;
  let command = "";
  if (baseEnv.PROTONPATH && umuBin) {
    runner = "umu-run";
    command = umuBin;
  } else if (wineBin) {
    runner = "wine";
    command = wineBin;
  } else if (umuBin) {
    runner = "umu-run";
    command = umuBin;
  }

  if (!runner || !command) {
    return {
      ok: false,
      error:
        "Neither 'wine' nor 'umu-run' was found on PATH. Install Wine or umu-launcher to run Windows companion helper tools on Linux.",
    };
  }

  return {
    ok: true,
    command,
    args: [opts.exePath],
    cwd: opts.workingDir,
    env: { ...baseEnv, WINEPREFIX: prefix },
    runner,
    winePrefix: prefix,
  };
}

/**
 * Explicitly executes a user-triggered companion helper .exe inside the quarantined
 * `.vicedock-helpers` store with SHA-256 verification and working directory set to the mod's staged folder.
 */
export async function runCompanionHelperTool(opts: {
  mod: LibraryModRecord;
  helperRelPath: string;
  paths: ViceDockPaths;
  activeLayer: ResolvedLayerInfo;
  layerOverride?: LayerOverride;
  timeoutMs?: number;
}): Promise<HelperToolRunResult> {
  const helper = (opts.mod.manifest.helperTools ?? []).find(
    (h) => normalizeRelPath(h.relPath) === normalizeRelPath(opts.helperRelPath)
  );
  if (!helper) {
    throw new Error(`Helper tool '${opts.helperRelPath}' is not registered on '${opts.mod.manifest.name}'.`);
  }

  const helperRoot = path.resolve(opts.mod.dirPath, ".vicedock-helpers");
  const exePath = path.resolve(helperRoot, normalizeRelPath(helper.relPath));
  if (!exePath.startsWith(helperRoot + path.sep) || !fs.existsSync(exePath)) {
    throw new Error(`Quarantined helper executable '${helper.relPath}' is missing from disk.`);
  }

  const actualSha = createHash("sha256").update(fs.readFileSync(exePath)).digest("hex");
  if (actualSha !== helper.sha256.toLowerCase()) {
    throw new Error(`SHA-256 verification failed for helper tool '${helper.name}'.`);
  }

  const workingDir = resolveModStagedWorkingDir(opts.mod, opts.paths, opts.activeLayer);
  fs.mkdirSync(workingDir, { recursive: true });

  const winePrefix =
    opts.paths.platform === "linux"
      ? resolveLinuxWinePrefix(opts.activeLayer, opts.layerOverride)
      : undefined;

  const inv = buildHelperToolInvocation({
    exePath,
    workingDir,
    platform: opts.paths.platform,
    winePrefix,
  });
  if (!inv.ok) {
    throw new Error(inv.error);
  }

  const maxOutputBytes = 64 * 1024;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const startedAt = Date.now();

  return await new Promise<HelperToolRunResult>((resolve, reject) => {
    const child = spawn(inv.command, inv.args, {
      cwd: inv.cwd,
      env: inv.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const chunks: Buffer[] = [];
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;

    const appendBounded = (list: Buffer[], count: number, chunk: Buffer): number => {
      if (count >= maxOutputBytes) return count;
      const remaining = maxOutputBytes - count;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      list.push(slice);
      return count + slice.length;
    };

    child.stdout?.on("data", (d: Buffer) => {
      const buf = Buffer.isBuffer(d) ? d : Buffer.from(d);
      totalBytes = appendBounded(chunks, totalBytes, buf);
      stdoutBytes = appendBounded(stdoutChunks, stdoutBytes, buf);
    });
    child.stderr?.on("data", (d: Buffer) => {
      const buf = Buffer.isBuffer(d) ? d : Buffer.from(d);
      totalBytes = appendBounded(chunks, totalBytes, buf);
      stderrBytes = appendBounded(stderrChunks, stderrBytes, buf);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    timer.unref();

    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({
        helperName: helper.name,
        helperRelPath: helper.relPath,
        runner: inv.runner,
        workingDir: inv.cwd,
        ...(inv.winePrefix ? { winePrefix: inv.winePrefix } : {}),
        exitCode: code,
        timedOut,
        output: Buffer.concat(chunks).toString("utf8").trim(),
        stdout: Buffer.concat(stdoutChunks).toString("utf8").trim(),
        stderr: Buffer.concat(stderrChunks).toString("utf8").trim(),
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

/**
 * Inspects a library mod's binaries & manifest to identify Windows-only requirements
 * and surface concise Proton compatibility notes on Linux without blocking install/launch.
 */
export function inspectLibraryModPlatformInfo(
  mod: LibraryModRecord,
  platform: string = process.platform
): { windowsOnly: boolean; linuxNotes: string[] } {
  const manifestWindowsOnly =
    Array.isArray(mod.manifest.platforms) &&
    mod.manifest.platforms.length > 0 &&
    !mod.manifest.platforms.includes("linux-proton");

  let usesWinRt = false;
  for (const fileEntry of mod.manifest.files) {
    const lower = fileEntry.src.toLowerCase();
    if (!lower.endsWith(".asi") && !lower.endsWith(".dll")) continue;
    const absPath = path.join(mod.dirPath, fileEntry.src);
    try {
      const raw = fs.readFileSync(absPath);
      const pe = vetPeBinary(raw, path.basename(fileEntry.src));
      if (pe.usesWinRt) {
        usesWinRt = true;
        break;
      }
    } catch {
      // Ignore missing or unreadable files during advisory inspection
    }
  }

  const windowsOnly = manifestWindowsOnly || usesWinRt;
  const linuxNotes: string[] = [];
  if (platform === "linux") {
    if (usesWinRt) {
      linuxNotes.push(
        "Windows Only — uses Windows-native APIs (such as WinRT / Windows OCR) and will not work on Linux/Proton."
      );
    } else if (manifestWindowsOnly) {
      linuxNotes.push(
        "Windows Only — built for Windows only and will not work on Linux/Proton."
      );
    }
    if (inferModRuntime(mod) === "vise" && !windowsOnly) {
      linuxNotes.push(
        "VISE mod on Linux/Proton: ensure your launcher/Proton setup enables xinput1_4=n,b; Windows-targeted VISE plugins may vary on Linux."
      );
    }
  }
  return { windowsOnly, linuxNotes };
}

/**
 * Inspects a library mod's binaries on Linux to surface concise Proton/Windows-API
 * compatibility notes without blocking installation or launch.
 */
export function inspectLibraryModLinuxNotes(
  mod: LibraryModRecord,
  platform: string = process.platform
): string[] {
  return inspectLibraryModPlatformInfo(mod, platform).linuxNotes;
}

/**
 * Extracts the lowercase 64-char SHA-256 hex digest matching `assetName`
 * from GitHub `SHA256SUMS.txt` or single-file `.sha256` contents.
 */
export function parseSha256ForAsset(
  checksumText: string,
  assetName: string
): string | null {
  const lowerAsset = assetName.toLowerCase();
  const lines = checksumText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const match = line.match(/^([a-f0-9]{64})(?:\s+\*?(.+))?$/i);
    if (!match) continue;
    const digest = match[1].toLowerCase();
    const fname = match[2]?.trim().replace(/^.*[\\/]/, "").toLowerCase();
    if (fname && fname === lowerAsset) {
      return digest;
    }
    if (!fname && lines.length === 1) {
      return digest;
    }
  }
  return null;
}

const DEFAULT_VISE_INI = [
  "[vise]",
  "tick_hz = 60",
  "log_level = info",
  "enable_luau_watch = true",
  "enable_overlay = true",
  "",
  "[luau]",
  "max_scripts = 32",
  "",
].join("\r\n");

function writeRuntimeFile(destPath: string, data: Uint8Array): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmp = `${destPath}.vicedock-tmp-${process.pid}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, destPath);
}

/**
 * Verifies SHA-256 (when provided), safely unpacks an official runtime release ZIP,
 * installs only clean runtime components into `installDir`, and writes an uninstall receipt.
 */
export function installRuntimeFromZipBytes(
  runtimeId: RuntimeId,
  zipBytes: Uint8Array,
  installDir: string,
  opts: {
    expectedSha256?: string;
    version?: string;
    assetName?: string;
    includeCompanionMenu?: boolean;
  } = {}
): RuntimeInstallResult {
  if (!installDir) {
    throw new Error("Target runtime installation directory is empty.");
  }

  const buf = zipBytes instanceof Buffer ? zipBytes : Buffer.from(zipBytes);
  const actualSha = createHash("sha256").update(buf).digest("hex");
  if (
    opts.expectedSha256 &&
    opts.expectedSha256.toLowerCase() !== actualSha.toLowerCase()
  ) {
    throw new Error(
      `SHA-256 verification failed for ${runtimeId} (${actualSha} != ${opts.expectedSha256}).`
    );
  }

  const entries = unzipSync(buf);
  const rawNames = Object.keys(entries).filter((k) => !k.endsWith("/"));
  if (rawNames.length === 0) {
    throw new Error(`Runtime archive for '${runtimeId}' is empty.`);
  }

  const normalized = new Map<string, Uint8Array>();
  for (const rawName of rawNames) {
    if (!isSafeRelativePath(rawName)) {
      throw new Error(`Unsafe archive entry path '${rawName}'.`);
    }
    normalized.set(normalizeRelPath(rawName), entries[rawName]);
  }

  // Strip a shared top-level wrapper folder when present
  const firstSegs = new Set([...normalized.keys()].map((k) => k.split("/")[0]));
  const hasSharedRoot =
    firstSegs.size === 1 && [...normalized.keys()].every((k) => k.includes("/"));
  const unwrapped = new Map<string, Uint8Array>();
  if (hasSharedRoot) {
    const prefix = [...firstSegs][0] + "/";
    for (const [k, v] of normalized.entries()) {
      unwrapped.set(k.slice(prefix.length), v);
    }
  } else {
    for (const [k, v] of normalized.entries()) {
      unwrapped.set(k, v);
    }
  }

  const plannedWrites: Array<{ rel: string; data: Uint8Array }> = [];
  const skippedFiles: string[] = [];

  if (runtimeId === "vise") {
    let xinputEntry: { rel: string; data: Uint8Array } | null = null;
    for (const [rel, data] of unwrapped.entries()) {
      const low = rel.toLowerCase();
      if (
        low === "vise_core.dll" ||
        low === "vise-bundle.json" ||
        low === "plugins/vise-luau.asi" ||
        low === "licenses/vise.txt" ||
        low === "licenses/luau.txt" ||
        low.startsWith("profiles/") ||
        low.startsWith("scripts/lib/")
      ) {
        plannedWrites.push({ rel, data });
      } else if (low === "xinput1_4.dll") {
        xinputEntry = { rel: "xinput1_4.dll", data };
      } else {
        skippedFiles.push(rel);
      }
    }

    const iniDest = path.join(installDir, "vise.ini");
    if (!fs.existsSync(iniDest)) {
      plannedWrites.push({
        rel: "vise.ini",
        data: Buffer.from(DEFAULT_VISE_INI, "utf8"),
      });
    }

    // Activate xinput1_4.dll proxy LAST after core files succeed
    if (xinputEntry) {
      plannedWrites.push(xinputEntry);
    }
  } else if (runtimeId === "vicehook") {
    for (const [rel, data] of unwrapped.entries()) {
      const low = rel.toLowerCase();
      if (low === "bin/vicehook.dll" || low === "vicehook.dll") {
        plannedWrites.push({ rel: "ViceHook.dll", data });
      } else if (
        opts.includeCompanionMenu &&
        (low === "bin/vicemenu.asi" || low === "vicemenu.asi")
      ) {
        plannedWrites.push({ rel: "ViceMenu.asi", data });
      } else {
        skippedFiles.push(rel);
      }
    }
  } else if (runtimeId === "scripthook-vi") {
    for (const [rel, data] of unwrapped.entries()) {
      const low = rel.toLowerCase();
      if (low === "scripthookvi.dll") {
        plannedWrites.push({ rel: "ScriptHookVI.dll", data });
      } else if (
        low === "shvi/shvi_core.dll" ||
        low.startsWith("shvi/natives/") ||
        low.startsWith("shvi/lang/") ||
        low.startsWith("shvi/images/")
      ) {
        plannedWrites.push({ rel, data });
      } else {
        skippedFiles.push(rel);
      }
    }
  }

  if (plannedWrites.length === 0) {
    throw new Error(
      `No expected runtime files matched inside archive for '${runtimeId}'.`
    );
  }

  fs.mkdirSync(installDir, { recursive: true });
  if (runtimeId === "vise") {
    fs.mkdirSync(path.join(installDir, "plugins"), { recursive: true });
    fs.mkdirSync(path.join(installDir, "scripts"), { recursive: true });
  }

  const installedFiles: string[] = [];
  for (const w of plannedWrites) {
    const dest = path.resolve(installDir, w.rel);
    if (!dest.startsWith(path.resolve(installDir) + path.sep)) {
      throw new Error(`Unsafe install target '${w.rel}'.`);
    }
    writeRuntimeFile(dest, w.data);
    installedFiles.push(w.rel);
  }

  const result: RuntimeInstallResult = {
    runtimeId,
    version: opts.version ?? "unknown",
    assetName: opts.assetName ?? `${runtimeId}.zip`,
    sha256: actualSha,
    installDir,
    installedFiles,
    skippedFiles,
  };

  writeRuntimeFile(
    runtimeReceiptPath(installDir, runtimeId),
    Buffer.from(
      JSON.stringify(
        {
          ...result,
          installedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf8"
    )
  );

  return result;
}

/**
 * Fetches the latest official release from GitHub, verifies its SHA-256 checksum asset,
 * and installs the runtime cleanly into the resolved target location on `activeLayer`.
 */
export async function fetchAndInstallRuntime(
  runtimeId: RuntimeId,
  activeLayer: ResolvedLayerInfo,
  opts: { includeCompanionMenu?: boolean } = {}
): Promise<RuntimeInstallResult> {
  const spec = getRuntimeSpec(runtimeId);
  const installDir = spec.id === "vise" ? activeLayer.viseDir : activeLayer.modsDir;
  if (!installDir) {
    throw new Error(
      `Active layer '${activeLayer.profile.name}' does not have a resolved directory yet. Set it in Paths & Runtime.`
    );
  }

  const relRes = await fetch(
    `https://api.github.com/repos/${spec.repoSlug}/releases/latest`,
    {
      headers: {
        "User-Agent": "ViceDock-ModManager",
        Accept: "application/vnd.github+json",
      },
    }
  );
  if (!relRes.ok) {
    throw new Error(
      `GitHub API returned HTTP ${relRes.status} for ${spec.repoSlug}.`
    );
  }
  const release = (await relRes.json()) as {
    tag_name?: string;
    assets?: Array<{ name: string; browser_download_url: string }>;
  };

  const assets = release.assets ?? [];
  const mainAsset = assets.find((a) => spec.assetPattern.test(a.name));
  if (!mainAsset) {
    throw new Error(
      `Could not find matching release archive for ${spec.name} in ${release.tag_name ?? "latest"}.`
    );
  }

  let expectedSha256: string | undefined;
  const shaAsset = assets.find((a) => spec.checksumAssetPattern.test(a.name));
  if (shaAsset) {
    const shaRes = await fetch(shaAsset.browser_download_url, {
      headers: { "User-Agent": "ViceDock-ModManager" },
    });
    if (shaRes.ok) {
      const shaText = await shaRes.text();
      expectedSha256 = parseSha256ForAsset(shaText, mainAsset.name) ?? undefined;
    }
  }

  const zipRes = await fetch(mainAsset.browser_download_url, {
    headers: { "User-Agent": "ViceDock-ModManager" },
  });
  if (!zipRes.ok) {
    throw new Error(
      `Failed downloading '${mainAsset.name}' (HTTP ${zipRes.status}).`
    );
  }
  const zipBytes = new Uint8Array(await zipRes.arrayBuffer());

  return installRuntimeFromZipBytes(runtimeId, zipBytes, installDir, {
    expectedSha256,
    version: release.tag_name ?? "latest",
    assetName: mainAsset.name,
    includeCompanionMenu: opts.includeCompanionMenu,
  });
}

/**
 * Cleanly uninstalls a ViceDock-managed runtime using its recorded receipt file,
 * never touching user-added configs or mods.
 */
export function uninstallRuntime(
  runtimeId: RuntimeId,
  installDir: string
): { removed: number } {
  if (!installDir) return { removed: 0 };
  const receiptFile = runtimeReceiptPath(installDir, runtimeId);
  if (!fs.existsSync(receiptFile)) {
    return { removed: 0 };
  }

  const receipt = JSON.parse(
    fs.readFileSync(receiptFile, "utf8")
  ) as RuntimeInstallResult;
  let removed = 0;

  for (const rel of [...(receipt.installedFiles ?? [])].reverse()) {
    const full = path.resolve(installDir, rel);
    if (!full.startsWith(path.resolve(installDir) + path.sep)) continue;
    if (fs.existsSync(full)) {
      fs.rmSync(full, { force: true });
      removed++;
    }
  }

  fs.rmSync(receiptFile, { force: true });
  return { removed };
}
