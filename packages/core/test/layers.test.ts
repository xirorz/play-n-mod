import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import {
  LAYER_REGISTRY,
  LibraryModRecord,
  ViceDockPaths,
  applyStagingPlan,
  buildHelperToolInvocation,
  computeStagingPlan,
  discoverWineProtonPrefixes,
  ensureWineDllOverride,
  evaluateRuntimeRequirements,
  extractVerifiedZip,
  hasWineDllOverride,
  inspectLibraryModPlatformInfo,
  installRuntimeFromZipBytes,
  isProtectedCoreLoaderFilename,
  parseSha256ForAsset,
  prepareThirdPartyZipPackage,
  reconcileStageState,
  removeWineDllOverride,
  resolveAllLayers,
  resolveLayerModsDir,
  resolveUserProvidedLayerPath,
  revertStagingPlan,
  uninstallRuntime,
  vetPeBinary,
  wrapSingleModFileAsZip,
} from "../src/index.js";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vicedock-layers-test-"));

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function buildPe64Dll(opts: {
  dllName: string;
  funcName: string;
  exportName?: string;
}): Buffer {
  const buf = Buffer.alloc(0x1000, 0);
  buf.writeUInt16LE(0x5a4d, 0);
  buf.writeUInt32LE(0x80, 0x3c);
  const pe = 0x80;
  buf.writeUInt32LE(0x00004550, pe);
  const coff = pe + 4;
  buf.writeUInt16LE(0x8664, coff);
  buf.writeUInt16LE(1, coff + 2);
  buf.writeUInt32LE(0x6b1e0200, coff + 4);
  buf.writeUInt16LE(240, coff + 16);
  buf.writeUInt16LE(0x2022, coff + 18);

  const opt = coff + 20;
  buf.writeUInt16LE(0x020b, opt);
  buf.writeUInt32LE(0x400, opt + 60);
  buf.writeUInt32LE(16, opt + 108);
  const dataDir = opt + 112;
  if (opts.exportName) {
    buf.writeUInt32LE(0x1200, dataDir + 0);
    buf.writeUInt32LE(64, dataDir + 4);
  }
  buf.writeUInt32LE(0x1000, dataDir + 8);
  buf.writeUInt32LE(40, dataDir + 12);

  const sec = opt + 240;
  buf.write(".rdata", sec, "ascii");
  buf.writeUInt32LE(0x800, sec + 8);
  buf.writeUInt32LE(0x1000, sec + 12);
  buf.writeUInt32LE(0x800, sec + 16);
  buf.writeUInt32LE(0x400, sec + 20);
  buf.writeUInt32LE(0x40000040, sec + 36);

  buf.writeUInt32LE(0x1040, 0x400 + 0);
  buf.writeUInt32LE(0x1060, 0x400 + 12);
  buf.writeUInt32LE(0x1040, 0x400 + 16);
  buf.writeBigUInt64LE(0x1080n, 0x440);
  buf.write(opts.dllName + "\0", 0x460, "ascii");
  buf.writeUInt16LE(0, 0x480);
  buf.write(opts.funcName + "\0", 0x482, "ascii");

  if (opts.exportName) {
    buf.writeUInt32LE(1, 0x600 + 24);
    buf.writeUInt32LE(0x1240, 0x600 + 32);
    buf.writeUInt32LE(0x1250, 0x640);
    buf.write(opts.exportName + "\0", 0x650, "ascii");
  }
  return buf;
}

describe("@vicedock/core multi-layer registry", () => {
  it("does not assume paths for uninstalled layers and resolves existing Windows LOCALAPPDATA + user launcher pointers", () => {
    expect(LAYER_REGISTRY.map((l) => l.id)).toEqual([
      "larp",
      "cnf-larp",
      "larpcity",
      "larp-amd",
      "victory",
      "revictory",
      "foxhound",
      "darner",
      "vodka",
    ]);

    // 1. When nothing is installed locally, nothing is assumed
    const missingLocalAppData = path.join(tmpRoot, "win-missing-localappdata");
    const uninstalledWin = resolveAllLayers(
      {
        platform: "win32",
        gameDir: path.join(tmpRoot, "missing-game"),
        larpDir: path.join(tmpRoot, "missing-larp"),
      },
      {},
      { LOCALAPPDATA: missingLocalAppData },
      tmpRoot
    );
    for (const info of uninstalledWin) {
      expect(info.modsDir).toBe("");
      expect(info.source).toBe("not-detected");
      expect(info.exists).toBe(false);
    }

    // 2. When runner folders exist under Windows %LOCALAPPDATA%, upstream conventions resolve cleanly
    const fakeWinLocalAppData = path.join(tmpRoot, "win-existing-localappdata");
    for (const folder of ["victory", "CNF-Larp", "CNF-Larp-AMD", "darner", "VODKA"]) {
      fs.mkdirSync(path.join(fakeWinLocalAppData, folder, "mods"), { recursive: true });
    }
    const resolved = resolveAllLayers(
      {
        platform: "win32",
        gameDir: path.join(tmpRoot, "missing-game"),
        larpDir: path.join(tmpRoot, "missing-larp"),
      },
      {},
      { LOCALAPPDATA: fakeWinLocalAppData },
      tmpRoot
    );
    const byId = Object.fromEntries(resolved.map((r) => [r.profile.id, r]));

    expect(byId.victory.modsDir).toBe(path.join(fakeWinLocalAppData, "victory", "mods"));
    expect(byId.revictory.modsDir).toBe(path.join(fakeWinLocalAppData, "victory", "mods"));
    expect(byId.foxhound.modsDir).toBe(path.join(fakeWinLocalAppData, "victory", "mods"));
    expect(byId["cnf-larp"].modsDir).toBe(path.join(fakeWinLocalAppData, "CNF-Larp", "mods"));
    expect(byId["larp-amd"].modsDir).toBe(path.join(fakeWinLocalAppData, "CNF-Larp-AMD", "mods"));
    expect(byId.darner.modsDir).toBe(path.join(fakeWinLocalAppData, "darner", "mods"));
    expect(byId.vodka.modsDir).toBe(path.join(fakeWinLocalAppData, "VODKA", "mods"));

    // 3. Pointing to a launcher executable, runner root folder, or direct mods folder resolves accurately
    expect(resolveUserProvidedLayerPath("/opt/my-larp/bin/larp.exe")).toBe(
      path.resolve("/opt/my-larp/mods")
    );
    expect(resolveUserProvidedLayerPath("/opt/my-larp/linux/launch-desktop.sh")).toBe(
      path.resolve("/opt/my-larp/mods")
    );
    expect(resolveUserProvidedLayerPath("/opt/my-vodka/vodka.exe")).toBe(
      path.resolve("/opt/my-vodka/mods")
    );
    expect(resolveUserProvidedLayerPath("C:\\Games\\larp\\bin\\larp.exe")).toBe("C:\\Games\\larp\\mods");
    expect(resolveUserProvidedLayerPath("/opt/custom/mods")).toBe(
      path.resolve("/opt/custom/mods")
    );

    const runnerRoot = path.join(tmpRoot, "runner-dir-marker");
    fs.mkdirSync(path.join(runnerRoot, "bin"), { recursive: true });
    expect(resolveUserProvidedLayerPath(runnerRoot)).toBe(path.join(runnerRoot, "mods"));
  });

  it("auto-detects Wine/Proton prefixes, env vars, and custom portable overrides on Linux", () => {
    const fakeHome = path.join(tmpRoot, "fake-home");
    const steamPrefix = path.join(fakeHome, ".local", "share", "Steam", "steamapps", "compatdata", "987654321", "pfx");
    const victoryProtonMods = path.join(steamPrefix, "drive_c", "users", "steamuser", "AppData", "Local", "victory", "mods");
    fs.mkdirSync(victoryProtonMods, { recursive: true });
    fs.writeFileSync(path.join(victoryProtonMods, "ViceHook.dll"), "placeholder");

    const discovered = discoverWineProtonPrefixes(fakeHome);
    expect(discovered).toContain(path.resolve(steamPrefix));

    const linuxPaths = {
      platform: "linux" as const,
      gameDir: path.join(tmpRoot, "none-game"),
      larpDir: path.join(tmpRoot, "none-larp"),
    };

    const victoryInfo = resolveLayerModsDir("victory", {
      paths: linuxPaths,
      env: {},
      homeDir: fakeHome,
      prefixes: discovered,
    });
    expect(victoryInfo.source).toBe("proton-prefix");
    expect(victoryInfo.modsDir).toBe(victoryProtonMods);
    expect(victoryInfo.exists).toBe(true);
    expect(victoryInfo.hasViceHookDll).toBe(true);

    // Env overrides: LARP_MODS_DIR & DARNER_HOME
    const customVodkaDir = path.join(tmpRoot, "env-vodka-mods");
    const customDarnerHome = path.join(tmpRoot, "env-darner-home");
    const vodkaEnv = resolveLayerModsDir("vodka", {
      paths: linuxPaths,
      env: { LARP_MODS_DIR: customVodkaDir },
      homeDir: fakeHome,
      prefixes: [],
    });
    expect(vodkaEnv.source).toBe("env");
    expect(vodkaEnv.modsDir).toBe(customVodkaDir);

    const darnerEnv = resolveLayerModsDir("darner", {
      paths: linuxPaths,
      env: { DARNER_HOME: customDarnerHome },
      homeDir: fakeHome,
      prefixes: [],
    });
    expect(darnerEnv.source).toBe("env");
    expect(darnerEnv.modsDir).toBe(path.join(customDarnerHome, "mods"));

    // Explicit portable customModsDir override
    const portableDir = path.join(tmpRoot, "portable-mods");
    const overrideInfo = resolveLayerModsDir("foxhound", {
      paths: linuxPaths,
      override: { customModsDir: portableDir },
      homeDir: fakeHome,
    });
    expect(overrideInfo.source).toBe("custom-override");
    expect(overrideInfo.modsDir).toBe(portableDir);
  });
});

describe("@vicedock/core dual-loader vetting & toggle staging", () => {
  it("vets ViceHook .asi/.lua and protected core DLLs cleanly", () => {
    const vhAsi = buildPe64Dll({ dllName: "ViceHook.dll", funcName: "scriptRegister" });
    const peRes = vetPeBinary(vhAsi, "ViceMenu.asi");
    expect(peRes.validPe64Dll).toBe(true);
    expect(peRes.isViceHookPlugin).toBe(true);
    expect(peRes.verdict).toBe("PASS");
    expect(peRes.riskScore).toBe(0);

    const wrappedAsi = wrapSingleModFileAsZip("ViceMenu.asi", vhAsi);
    expect(wrappedAsi.manifest.loader).toBe("vicehook");
    expect(wrappedAsi.manifest.files[0].target).toBe("mods/ViceMenu.asi");
    expect(wrappedAsi.manifest.files[0].sha256).toHaveLength(64);

    const luaWrapped = wrapSingleModFileAsZip(
      "garage_cam.lua",
      Buffer.from("print('hello lua')\n", "utf8")
    );
    expect(luaWrapped.manifest.loader).toBe("vicehook");
    expect(luaWrapped.manifest.files[0].target).toBe("mods/scripts/garage_cam/main.lua");

    expect(isProtectedCoreLoaderFilename("mods/ViceHook.dll")).toBe(true);
    expect(isProtectedCoreLoaderFilename("mods/ScriptHookVI.dll")).toBe(true);
    expect(isProtectedCoreLoaderFilename("shvi/shvi_core.dll")).toBe(true);
    expect(isProtectedCoreLoaderFilename("mods/scripts/foo/main.lua")).toBe(false);
  });

  it("supports copy & symlink toggle staging while preserving ViceHook.dll and catching double-load + tamper", () => {
    const base = path.join(tmpRoot, "staging-env");
    const victoryModsDir = path.join(base, "victory", "mods");
    const gameDir = path.join(base, "game");
    const libraryDir = path.join(base, "appdata", "library");
    fs.mkdirSync(victoryModsDir, { recursive: true });
    fs.mkdirSync(path.join(gameDir, "shvi", "plugins"), { recursive: true });
    fs.mkdirSync(libraryDir, { recursive: true });

    const paths: ViceDockPaths = {
      platform: "linux",
      gameDir,
      larpDir: path.join(base, "larp"),
      saveDir: path.join(base, "saves"),
      saveBackupDir: path.join(base, "backups"),
      libraryDir,
      crashesDir: path.join(base, "crashes"),
    };

    const installWrapped = (wrapped: ReturnType<typeof wrapSingleModFileAsZip>, enabled = true): LibraryModRecord => {
      const modDir = path.join(libraryDir, wrapped.manifest.id);
      const rep = extractVerifiedZip(wrapped.zipBytes, modDir);
      expect(rep.verdict).not.toBe("REJECT");
      return {
        manifest: rep.manifest!,
        enabled,
        installedAt: new Date().toISOString(),
        source: "local-import",
        packageSha256: rep.packageSha256,
        trustTier: rep.trustTier,
        verdict: rep.verdict,
        dirPath: modDir,
      };
    };

    const vhCore = buildPe64Dll({
      dllName: "KERNEL32.dll",
      funcName: "GetTickCount64",
      exportName: "scriptRegister",
    });
    const coreMod = installWrapped(wrapSingleModFileAsZip("ViceHook.dll", vhCore), true);
    const luaMod1 = installWrapped(
      wrapSingleModFileAsZip("mod_one.lua", Buffer.from("-- mod 1\n", "utf8")),
      true
    );
    const luaMod2 = installWrapped(
      wrapSingleModFileAsZip("mod_two.lua", Buffer.from("-- mod 2\n", "utf8")),
      true
    );

    const victoryInfo = resolveLayerModsDir("victory", {
      paths,
      override: { customModsDir: victoryModsDir },
    });

    // 1. Apply in symlink mode with core + both scripts enabled
    const planAll = computeStagingPlan([coreMod, luaMod1, luaMod2], paths, "1.10", {
      layerId: "victory",
      layerInfo: victoryInfo,
      stagingMode: "symlink",
    });
    expect(planAll.blocked).toBe(false);
    expect(planAll.loaderWarnings).toHaveLength(0);
    applyStagingPlan(planAll, paths);

    const coreDest = path.join(victoryModsDir, "ViceHook.dll");
    const lua1Dest = path.join(victoryModsDir, "scripts", "mod_one", "main.lua");
    const lua2Dest = path.join(victoryModsDir, "scripts", "mod_two", "main.lua");
    expect(fs.lstatSync(coreDest).isSymbolicLink()).toBe(true);
    expect(fs.lstatSync(lua1Dest).isSymbolicLink()).toBe(true);
    expect(fs.lstatSync(lua2Dest).isSymbolicLink()).toBe(true);

    // 2. Toggle mod_two AND coreMod entry off -> core loader DLL MUST stay preserved in place!
    luaMod2.enabled = false;
    coreMod.enabled = false;
    const planToggle = computeStagingPlan([coreMod, luaMod1, luaMod2], paths, "1.10", {
      layerId: "victory",
      layerInfo: victoryInfo,
      stagingMode: "copy",
    });
    applyStagingPlan(planToggle, paths);

    expect(fs.existsSync(coreDest)).toBe(true); // ViceHook.dll preserved!
    expect(fs.existsSync(lua1Dest)).toBe(true); // enabled mod updated to copy cleanly
    expect(fs.lstatSync(lua1Dest).isSymbolicLink()).toBe(false);
    expect(fs.existsSync(lua2Dest)).toBe(false); // disabled mod unstaged!

    // 3. Revert scripts while preserving core loader DLLs
    const partialRev = revertStagingPlan(paths, { preserveCoreLoaders: true });
    expect(partialRev.removed).toBe(1);
    expect(partialRev.preservedCore).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(coreDest)).toBe(true);
    expect(fs.existsSync(lua1Dest)).toBe(false);

    // 4. Full revert removes ViceDock-managed core DLL too
    const fullRev = revertStagingPlan(paths, { preserveCoreLoaders: false });
    expect(fullRev.removed).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(coreDest)).toBe(false);

    // 5. Warnings when ViceHook.dll is absent or darner-settings.txt lacks DARNER_MODS=1
    const darnerDir = path.join(base, "darner-home");
    const darnerMods = path.join(darnerDir, "mods");
    fs.mkdirSync(darnerMods, { recursive: true });
    fs.writeFileSync(path.join(darnerDir, "darner-settings.txt"), "VSYNC=1\n");
    const darnerInfo = resolveLayerModsDir("darner", {
      paths,
      override: { customModsDir: darnerMods },
    });
    expect(darnerInfo.darnerFlagMissing).toBe(true);
    const warnPlan = computeStagingPlan([luaMod1], paths, "1.10", {
      layerId: "darner",
      layerInfo: darnerInfo,
    });
    expect(warnPlan.loaderWarnings.some((w) => w.includes("ViceHook.dll"))).toBe(true);
    expect(warnPlan.loaderWarnings.some((w) => w.includes("DARNER_MODS=1"))).toBe(true);

    // 6. Double-load block when same .asi filename targets both mods/ and shvi/plugins/
    const asiBytes = buildPe64Dll({
      dllName: "KERNEL32.dll",
      funcName: "GetTickCount64",
      exportName: "shvi_plugin_load",
    });
    const shviAsi = installWrapped(
      wrapSingleModFileAsZip("same_plugin.asi", asiBytes, { id: "same-shvi", loader: "scripthook-vi" }),
      true
    );
    const vhSameAsi = installWrapped(
      wrapSingleModFileAsZip("same_plugin.asi", asiBytes, { id: "same-vh", loader: "vicehook" }),
      true
    );
    const dupePlan = computeStagingPlan([shviAsi, vhSameAsi], paths, "1.10", {
      layerId: "victory",
      layerInfo: victoryInfo,
    });
    expect(dupePlan.blocked).toBe(true);
    expect(dupePlan.conflicts.some((c) => c.message.includes("Double-load risk"))).toBe(true);

    // 7. SHA-256 verification blocks staging if library file is tampered
    const tamperedFile = path.join(luaMod1.dirPath, "mod_one.lua");
    const origContent = fs.readFileSync(tamperedFile);
    const origHash = createHash("sha256").update(origContent).digest("hex");
    expect(luaMod1.manifest.files[0].sha256).toBe(origHash);
    fs.writeFileSync(tamperedFile, "-- tampered payload\n");
    const tamperPlan = computeStagingPlan([luaMod1], paths, "1.10", {
      layerId: "victory",
      layerInfo: victoryInfo,
    });
    expect(tamperPlan.blocked).toBe(true);
    expect(tamperPlan.conflicts.some((c) => c.message.includes("SHA-256"))).toBe(true);

    // 8. Blocking prompt when staging to an undetected layer without user override
    fs.writeFileSync(tamperedFile, origContent);
    const undetectedInfo = resolveLayerModsDir("darner", {
      paths: { ...paths, platform: "linux", larpDir: path.join(tmpRoot, "missing-larp-dir") },
      env: {},
      homeDir: path.join(tmpRoot, "empty-home"),
      prefixes: [],
    });
    expect(undetectedInfo.source).toBe("not-detected");
    expect(undetectedInfo.modsDir).toBe("");
    const blockedPlan = computeStagingPlan([luaMod1], paths, "1.10", {
      layerId: "darner",
      layerInfo: undetectedInfo,
    });
    expect(blockedPlan.blocked).toBe(true);
    expect(blockedPlan.conflicts.some((c) => c.message.includes("not detected"))).toBe(true);
  });

  it("auto-imports third-party VISE .zip packs, strips helper executables, stages cleanly, and blocks malicious binaries", () => {
    const viseAsi = buildPe64Dll({
      dllName: "gdiplus.dll",
      funcName: "GdipFlush",
      exportName: "vise_plugin_init",
    });

    const thirdPartyZip = zipSync({
      "MyPack/README.md": Buffer.from("# My VISE Pack\n"),
      "MyPack/Get_Images.exe": Buffer.from("MZ-fake-helper"),
      "MyPack/images.tsv": Buffer.from("elegy\thttps://example.invalid\t" + "A".repeat(64) + "\n"),
      "MyPack/source/build.cmd": Buffer.from("@echo off\n"),
      "MyPack/installer/build.ps1": Buffer.from("Write-Host hi\n"),
      "MyPack/docs/preview.png": Buffer.from("PNG"),
      "MyPack/plugins/Demo.asi": viseAsi,
      "MyPack/plugins/Demo/portraits/car.png": Buffer.from("PNGDATA"),
      "MyPack/scripts/Demo.luau": Buffer.from("print('ok')\n"),
    });

    const prepared = prepareThirdPartyZipPackage(thirdPartyZip, "my_vise_pack.zip");
    expect(prepared.autoGeneratedManifest).toBe(true);
    expect(prepared.report.verdict).toBe("PASS");
    expect(prepared.manifest?.loader).toBe("vise");
    expect(prepared.manifest?.excludedHelpers).toEqual(["Get_Images.exe"]);
    expect(prepared.excludedHelpers).toEqual(["Get_Images.exe"]);
    expect(prepared.manifest?.helperTools).toHaveLength(1);
    expect(prepared.manifest?.helperTools?.[0].name).toBe("Get_Images.exe");
    expect(prepared.manifest?.helperTools?.[0].companionFiles).toEqual(["images.tsv"]);
    expect(prepared.quarantinedHelperFiles.map((h) => h.relPath)).toEqual([
      "Get_Images.exe",
      "images.tsv",
    ]);
    expect(prepared.manifest?.files.some((f) => f.target.endsWith(".exe"))).toBe(false);
    expect(prepared.skippedFiles).toContain("Get_Images.exe");
    expect(prepared.skippedFiles).toContain("source/build.cmd");
    expect(prepared.skippedFiles).toContain("installer/build.ps1");
    expect(prepared.skippedFiles).toContain("README.md");

    const targets = prepared.manifest?.files.map((f) => f.target) ?? [];
    expect(targets).toContain("vise/plugins/Demo.asi");
    expect(targets).toContain("vise/plugins/Demo/portraits/car.png");
    expect(targets).toContain("vise/scripts/Demo.luau");

    // Stage & revert VISE pack inside isolated tmpdir
    const viseBase = path.join(tmpRoot, "vise-stage-test");
    const runnerRoot = path.join(viseBase, "larp-runner");
    const libraryDir = path.join(viseBase, "library");
    const modDir = path.join(libraryDir, prepared.manifest!.id);
    fs.mkdirSync(path.join(runnerRoot, "mods"), { recursive: true });

    const rep = extractVerifiedZip(prepared.zipBytes, modDir);
    expect(rep.verdict).toBe("PASS");

    const paths: ViceDockPaths = {
      platform: "linux",
      gameDir: path.join(viseBase, "game"),
      larpDir: runnerRoot,
      saveDir: path.join(viseBase, "saves"),
      saveBackupDir: path.join(viseBase, "backups"),
      libraryDir,
      crashesDir: path.join(viseBase, "crashes"),
    };
    const viseRec: LibraryModRecord = {
      manifest: rep.manifest!,
      enabled: true,
      installedAt: new Date().toISOString(),
      source: "local-import",
      packageSha256: rep.packageSha256,
      trustTier: rep.trustTier,
      verdict: rep.verdict,
      dirPath: modDir,
    };

    const layerInfo = resolveLayerModsDir("larpcity", {
      paths,
      override: { customModsDir: path.join(runnerRoot, "mods") },
    });
    const plan = computeStagingPlan([viseRec], paths, "1.10", {
      layerId: "larpcity",
      layerInfo,
      stagingMode: "copy",
    });
    expect(plan.blocked).toBe(false);
    expect(plan.loaderWarnings.some((w) => w.includes("vise_core.dll"))).toBe(true);

    applyStagingPlan(plan, paths);
    expect(fs.existsSync(path.join(runnerRoot, "plugins", "Demo.asi"))).toBe(true);
    expect(fs.existsSync(path.join(runnerRoot, "scripts", "Demo.luau"))).toBe(true);

    revertStagingPlan(paths);
    expect(fs.existsSync(path.join(runnerRoot, "plugins", "Demo.asi"))).toBe(false);
    expect(fs.existsSync(path.join(runnerRoot, "scripts", "Demo.luau"))).toBe(false);

    // Malicious binary inside third-party zip MUST still REJECT strictly
    const evilDll = buildPe64Dll({ dllName: "WS2_32.dll", funcName: "connect" });
    const evilZip = zipSync({ "plugins/Evil.asi": evilDll });
    const evilPrep = prepareThirdPartyZipPackage(evilZip, "evil_pack.zip");
    expect(evilPrep.report.verdict).toBe("REJECT");
    expect(evilPrep.manifest).toBeNull();
  });

  it("accepts Windows-packed ZIPs with backslash directory entries and skips third_party docs", () => {
    const winZip = zipSync({
      "scripts\\phone_kit\\": new Uint8Array(0),
      "scripts\\phone_kit\\apps\\": new Uint8Array(0),
      "scripts\\real_garages.luau": Buffer.from("print('rg')\n"),
      "scripts\\phone_kit\\apps\\sunshine\\index.html": Buffer.from("<html></html>"),
      "third_party\\LICENSE.txt": Buffer.from("MIT"),
      "README.md": Buffer.from("# Real Garages VI\n"),
    });

    const prep = prepareThirdPartyZipPackage(winZip, "real-garages-vi.zip");
    expect(prep.autoGeneratedManifest).toBe(true);
    expect(prep.report.verdict).toBe("PASS");
    expect(prep.manifest?.loader).toBe("vise");
    expect(prep.manifest?.name).toBe("Real Garages VI");
    expect(prep.skippedFiles).toContain("third_party/LICENSE.txt");
    expect(prep.skippedFiles).toContain("README.md");

    const targets = prep.manifest?.files.map((f) => f.target) ?? [];
    expect(targets).toContain("vise/scripts/real_garages.luau");
    expect(targets).toContain("vise/scripts/phone_kit/apps/sunshine/index.html");
    expect(targets.some((t) => t.includes("third_party"))).toBe(false);
  });

  it("validates real Garage Lens archive end-to-end when present in ~/Downloads", () => {
    const garageZip = path.join(
      os.homedir(),
      "Downloads",
      "garage-lens-kartinki-mashin-v_1797206720_345908.zip"
    );
    if (!fs.existsSync(garageZip)) return;

    const raw = fs.readFileSync(garageZip);
    const prep = prepareThirdPartyZipPackage(raw, path.basename(garageZip));
    expect(prep.autoGeneratedManifest).toBe(true);
    expect(prep.report.verdict).toBe("PASS");
    expect(prep.report.riskScore).toBe(0);
    expect(prep.manifest?.name).toBe("Garage Lens");
    expect(prep.manifest?.loader).toBe("vise");
    expect(prep.manifest?.platforms).toEqual(["windows"]);
    expect(prep.manifest?.tags).toContain("windows-only");
    expect(prep.manifest?.excludedHelpers).toEqual(["Get_Images.exe"]);
    expect(prep.skippedFiles).toContain("Get_Images.exe");
    expect(prep.skippedFiles).toContain("source/build.cmd");
    expect(prep.skippedFiles).toContain("installer/build.ps1");

    const targets = prep.manifest?.files.map((f) => f.target) ?? [];
    expect(targets).toContain("vise/plugins/GarageLens.asi");
    expect(targets).toContain("vise/plugins/GarageLens/GarageLens.ini");
    expect(targets).toContain("vise/plugins/GarageLens/studio.png");
    expect(targets).toContain("vise/plugins/GarageLens/variants.txt");
    expect(targets).toContain("vise/plugins/GarageLens/aliases.txt");
    expect(targets).toContain("vise/scripts/GarageLens.luau");
    expect(targets.some((t) => t.startsWith("vise/plugins/GarageLens/portraits/"))).toBe(true);

    const tmpExtract = path.join(tmpRoot, "garage-lens-extract");
    const extReport = extractVerifiedZip(prep.zipBytes, tmpExtract);
    expect(extReport.verdict).toBe("PASS");
    expect(fs.existsSync(path.join(tmpExtract, "plugins", "GarageLens.asi"))).toBe(true);
    const glPe = extReport.peReports.find((r) =>
      r.filename.toLowerCase().endsWith("garagelens.asi")
    );
    expect(glPe?.usesWinRt).toBe(true);
    expect(
      glPe?.findings.some(
        (f) => f.severity === "info" && f.code === "PE_LINUX_WINRT_CAVEAT"
      )
    ).toBe(true);
  });
});

describe("@vicedock/core runtime dependency manager", () => {
  it("parses checksum manifests, flags missing required runtimes + hook conflicts, and installs/uninstalls cleanly", () => {
    const sums = [
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  VISE-Developer-SDK-0.5.2-windows-x64.zip",
      "715c8f97e31bfd4db2ae50a44c9996ab4cdf128b8e2601503694243ea89fef4e  VISE-Runner-Bundle-0.5.2-windows-x64.zip",
    ].join("\n");
    expect(parseSha256ForAsset(sums, "VISE-Runner-Bundle-0.5.2-windows-x64.zip")).toBe(
      "715c8f97e31bfd4db2ae50a44c9996ab4cdf128b8e2601503694243ea89fef4e"
    );
    expect(
      parseSha256ForAsset(
        "0b6c9c6c129ca954ed0a4e02f0c4e2cb16fc832214a157d0a21dc8a090c149a6 *ViceHook-0.9.1-windows-x64.zip\n",
        "ViceHook-0.9.1-windows-x64.zip"
      )
    ).toBe("0b6c9c6c129ca954ed0a4e02f0c4e2cb16fc832214a157d0a21dc8a090c149a6");

    const rtRoot = path.join(tmpRoot, "runtime-mgr-test");
    const runnerBin = path.join(rtRoot, "larp", "bin");
    const runnerMods = path.join(rtRoot, "larp", "mods");
    fs.mkdirSync(runnerBin, { recursive: true });
    fs.mkdirSync(runnerMods, { recursive: true });
    fs.writeFileSync(path.join(runnerMods, "shvi_core.dll"), "fake-shvi");

    const paths: ViceDockPaths = {
      platform: "linux",
      gameDir: path.join(rtRoot, "game"),
      larpDir: path.join(rtRoot, "larp"),
      saveDir: path.join(rtRoot, "saves"),
      saveBackupDir: path.join(rtRoot, "backups"),
      libraryDir: path.join(rtRoot, "library"),
      crashesDir: path.join(rtRoot, "crashes"),
    };

    const layerInfo = resolveLayerModsDir("larpcity", { paths });
    expect(layerInfo.viseDir).toBe(runnerBin);
    expect(layerInfo.hasShviCore).toBe(true);
    expect(layerInfo.hasViseCore).toBe(false);

    const viseMod: LibraryModRecord = {
      manifest: {
        id: "garage-lens",
        name: "Garage Lens",
        version: "1.0.0",
        author: "Community",
        summary: "VISE car preview mod",
        description: "VISE mod",
        category: "hud",
        loader: "vise",
        gameBuild: "1794606036",
        shviAbi: "n/a",
        platforms: ["windows"],
        touchesSave: false,
        license: "MIT",
        tags: ["vise"],
        files: [{ src: "GarageLens.asi", target: "vise/plugins/GarageLens.asi" }],
      },
      enabled: true,
      installedAt: new Date().toISOString(),
      source: "local-import",
      packageSha256: "b".repeat(64),
      trustTier: "vetted-binary",
      verdict: "PASS",
      dirPath: path.join(rtRoot, "library", "garage-lens"),
    };

    const statusesBefore = evaluateRuntimeRequirements([viseMod], layerInfo);
    const viseStatus = statusesBefore.find((r) => r.spec.id === "vise")!;
    expect(viseStatus.installed).toBe(false);
    expect(viseStatus.requiredByModNames).toEqual(["Garage Lens"]);
    expect(viseStatus.installDir).toBe(runnerBin);
    expect(viseStatus.conflictNotes.some((n) => n.includes("shvi_core.dll"))).toBe(true);

    // Synthetic official-shaped VISE ZIP
    const fakeViseZip = zipSync({
      "VISE-Runner-Bundle-0.5.2-windows-x64/Install-VISE.cmd": Buffer.from("@echo off\n"),
      "VISE-Runner-Bundle-0.5.2-windows-x64/scripts/examples/chaos.luau": Buffer.from("-- ex\n"),
      "VISE-Runner-Bundle-0.5.2-windows-x64/vise_core.dll": Buffer.from("vise-core"),
      "VISE-Runner-Bundle-0.5.2-windows-x64/xinput1_4.dll": Buffer.from("xinput-proxy"),
      "VISE-Runner-Bundle-0.5.2-windows-x64/vise-bundle.json": Buffer.from("{}"),
      "VISE-Runner-Bundle-0.5.2-windows-x64/plugins/vise-luau.asi": Buffer.from("luau"),
      "VISE-Runner-Bundle-0.5.2-windows-x64/profiles/1.0.2.1.json": Buffer.from("{}"),
    });
    const viseZipSha = createHash("sha256").update(fakeViseZip).digest("hex");

    // Checksum mismatch MUST reject cleanly
    expect(() =>
      installRuntimeFromZipBytes("vise", fakeViseZip, runnerBin, {
        expectedSha256: "0".repeat(64),
      })
    ).toThrow(/SHA-256 verification failed/);

    // Matching checksum installs cleanly & omits installers/examples
    const inst = installRuntimeFromZipBytes("vise", fakeViseZip, runnerBin, {
      expectedSha256: viseZipSha,
      version: "v0.5.2",
      assetName: "VISE-Runner-Bundle-0.5.2-windows-x64.zip",
    });
    expect(inst.installedFiles).toContain("vise_core.dll");
    expect(inst.installedFiles).toContain("xinput1_4.dll");
    expect(inst.installedFiles).toContain("plugins/vise-luau.asi");
    expect(inst.installedFiles).toContain("vise.ini");
    expect(fs.existsSync(path.join(runnerBin, "Install-VISE.cmd"))).toBe(false);
    expect(fs.existsSync(path.join(runnerBin, "scripts", "examples", "chaos.luau"))).toBe(false);
    expect(fs.readFileSync(path.join(runnerBin, "vise.ini"), "utf8")).toContain("enable_overlay = true");

    // Clean uninstall removes ViceDock-installed runtime files
    const removed = uninstallRuntime("vise", runnerBin);
    expect(removed.removed).toBe(inst.installedFiles.length);
    expect(fs.existsSync(path.join(runnerBin, "vise_core.dll"))).toBe(false);
    expect(fs.existsSync(path.join(runnerBin, "xinput1_4.dll"))).toBe(false);

    // Synthetic ViceHook bundle install & uninstall
    const fakeVhZip = zipSync({
      "install.bat": Buffer.from("@echo off\n"),
      "bin/ViceHook.dll": Buffer.from("vh-core"),
      "bin/ViceMenu.asi": Buffer.from("vh-menu"),
    });
    const vhRes = installRuntimeFromZipBytes("vicehook", fakeVhZip, runnerMods, {
      version: "v0.9.1",
      includeCompanionMenu: false,
    });
    expect(vhRes.installedFiles).toEqual(["ViceHook.dll"]);
    expect(fs.existsSync(path.join(runnerMods, "ViceHook.dll"))).toBe(true);
    expect(fs.existsSync(path.join(runnerMods, "ViceMenu.asi"))).toBe(false);
    uninstallRuntime("vicehook", runnerMods);
    expect(fs.existsSync(path.join(runnerMods, "ViceHook.dll"))).toBe(false);
  });

  it("surfaces advisory platformNotes on Linux only, routes .luau cleanly, preserves user .ini edits, previews dry-run cleanup, and builds cross-platform helper invocations", () => {
    const luauWrap = wrapSingleModFileAsZip("my_script.luau", Buffer.from("print('hi')\n"));
    expect(luauWrap.manifest.id).toBe("my_script");
    expect(luauWrap.manifest.loader).toBe("vise");
    expect(luauWrap.manifest.files[0].target).toBe("vise/scripts/my_script.luau");

    const rtRoot = path.join(tmpRoot, "linux-compat-env");
    const runnerBin = path.join(rtRoot, "larp", "bin");
    const runnerMods = path.join(rtRoot, "larp", "mods");
    fs.mkdirSync(runnerBin, { recursive: true });
    fs.mkdirSync(runnerMods, { recursive: true });
    fs.writeFileSync(path.join(runnerBin, "vise_core.dll"), "vise-core");

    const paths: ViceDockPaths = {
      platform: "linux",
      gameDir: path.join(rtRoot, "game"),
      larpDir: path.join(rtRoot, "larp"),
      saveDir: path.join(rtRoot, "saves"),
      saveBackupDir: path.join(rtRoot, "backups"),
      libraryDir: path.join(rtRoot, "library"),
      crashesDir: path.join(rtRoot, "crashes"),
    };
    const layerInfo = resolveLayerModsDir("larpcity", { paths });
    expect(layerInfo.hasViseCore).toBe(true);

    const modDir = path.join(rtRoot, "library", "vise-test-mod");
    fs.mkdirSync(modDir, { recursive: true });
    fs.writeFileSync(path.join(modDir, "Demo.ini"), "enabled=1\n");
    fs.writeFileSync(path.join(modDir, "Demo.luau"), "print('demo')\n");

    const viseMod: LibraryModRecord = {
      manifest: {
        id: "vise-test-mod",
        name: "VISE Test",
        version: "1.0.0",
        author: "Community",
        summary: "VISE test",
        description: "VISE test",
        category: "hud",
        loader: "vise",
        gameBuild: "1794606036",
        shviAbi: "n/a",
        platforms: ["windows"],
        touchesSave: false,
        license: "MIT",
        tags: ["vise"],
        files: [
          { src: "Demo.ini", target: "vise/plugins/Demo.ini" },
          { src: "Demo.luau", target: "vise/scripts/Demo.luau" },
        ],
      },
      enabled: true,
      installedAt: new Date().toISOString(),
      source: "local-import",
      packageSha256: "c".repeat(64),
      trustTier: "vetted-binary",
      verdict: "PASS",
      dirPath: modDir,
    };

    const linuxStatuses = evaluateRuntimeRequirements([viseMod], layerInfo, "linux");
    const viseLinux = linuxStatuses.find((r) => r.spec.id === "vise")!;
    expect(viseLinux.platformNotes.some((n) => n.includes("without modifying its environment"))).toBe(true);

    const winStatuses = evaluateRuntimeRequirements([viseMod], layerInfo, "win32");
    const viseWin = winStatuses.find((r) => r.spec.id === "vise")!;
    expect(viseWin.platformNotes).toEqual([]);

    // 1. Stage initially
    const initialPlan = computeStagingPlan([viseMod], paths, "1.10", {
      layerId: "larpcity",
      layerInfo,
    });
    expect(initialPlan.cleanupActions).toEqual([]);
    applyStagingPlan(initialPlan, paths);

    const stagedIni = path.join(runnerBin, "plugins", "Demo.ini");
    const stagedLuau = path.join(runnerBin, "scripts", "Demo.luau");
    expect(fs.readFileSync(stagedIni, "utf8")).toBe("enabled=1\n");
    expect(fs.existsSync(stagedLuau)).toBe(true);

    // 2. Simulate user editing .ini + manually deleting .luau
    fs.writeFileSync(stagedIni, "enabled=1\nuser_custom=99\n");
    fs.unlinkSync(stagedLuau);
    const reconciled = reconcileStageState(paths);
    expect(reconciled.prunedMissing).toBe(1);
    expect(reconciled.preservedUserInis).toBe(1);

    // 3. Re-compute staging plan (Dry Run) -> must mark user .ini as preserve-user-ini and not overwrite on apply
    fs.writeFileSync(stagedLuau, "print('demo')\n");
    const updatePlan = computeStagingPlan([viseMod], paths, "1.10", {
      layerId: "larpcity",
      layerInfo,
    });
    const iniAction = updatePlan.actions.find((a) => a.targetRel === "vise/plugins/Demo.ini");
    expect(iniAction?.kind).toBe("preserve-user-ini");
    applyStagingPlan(updatePlan, paths);
    expect(fs.readFileSync(stagedIni, "utf8")).toBe("enabled=1\nuser_custom=99\n");

    // 4. Disable mod -> Dry Run previews preserve-user-ini cleanup; apply & revert never delete user .ini
    const disablePlan = computeStagingPlan([{ ...viseMod, enabled: false }], paths, "1.10", {
      layerId: "larpcity",
      layerInfo,
    });
    expect(disablePlan.cleanupActions.some((c) => c.action === "preserve-user-ini")).toBe(true);
    const rev = revertStagingPlan(paths);
    expect(rev.preservedIni).toBe(1);
    expect(fs.readFileSync(stagedIni, "utf8")).toBe("enabled=1\nuser_custom=99\n");

    // 5. Companion helper tool cross-platform invocations
    const winInv = buildHelperToolInvocation({
      exePath: "C:\\ViceDock\\lib\\.vicedock-helpers\\Get_Images.exe",
      workingDir: "C:\\Games\\larp\\bin",
      platform: "win32",
    });
    expect(winInv).toMatchObject({
      ok: true,
      command: "C:\\ViceDock\\lib\\.vicedock-helpers\\Get_Images.exe",
      args: [],
      cwd: "C:\\Games\\larp\\bin",
      runner: "windows-direct",
    });

    const linuxNoPfx = buildHelperToolInvocation({
      exePath: "/home/u/.local/share/vicedock/lib/.vicedock-helpers/Get_Images.exe",
      workingDir: "/home/u/larp/bin",
      platform: "linux",
      winePrefix: "",
    });
    expect(linuxNoPfx.ok).toBe(false);
    if (!linuxNoPfx.ok) {
      expect(linuxNoPfx.error).toContain("No WINEPREFIX is configured");
    }

    const linuxWine = buildHelperToolInvocation({
      exePath: "/home/u/.local/share/vicedock/lib/.vicedock-helpers/Get_Images.exe",
      workingDir: "/home/u/larp/bin",
      platform: "linux",
      winePrefix: "/home/u/larp-data/pfx",
      baseEnv: {},
      availableRunners: { wine: "/usr/bin/wine", umuRun: null },
    });
    expect(linuxWine).toMatchObject({
      ok: true,
      command: "/usr/bin/wine",
      args: ["/home/u/.local/share/vicedock/lib/.vicedock-helpers/Get_Images.exe"],
      cwd: "/home/u/larp/bin",
      runner: "wine",
      winePrefix: "/home/u/larp-data/pfx",
    });

    // 6. Synthetic WinRT .asi detection marks mod Windows Only on both wrap and runtime inspection
    const winrtAsi = buildPe64Dll({
      dllName: "api-ms-win-core-winrt-l1-1-0.dll",
      funcName: "RoInitialize",
      exportName: "vise_plugin_init",
    });
    const winrtWrapped = wrapSingleModFileAsZip("winrt_hud.asi", winrtAsi);
    expect(winrtWrapped.manifest.platforms).toEqual(["windows"]);
    expect(winrtWrapped.manifest.tags).toContain("windows-only");

    const winrtDir = path.join(rtRoot, "library", "winrt-hud");
    fs.mkdirSync(winrtDir, { recursive: true });
    fs.writeFileSync(path.join(winrtDir, "winrt_hud.asi"), winrtAsi);
    const winrtRec: LibraryModRecord = {
      manifest: winrtWrapped.manifest,
      enabled: true,
      installedAt: new Date().toISOString(),
      source: "local-import",
      packageSha256: "d".repeat(64),
      trustTier: "vetted-binary",
      verdict: "PASS",
      dirPath: winrtDir,
    };
    const infoLinux = inspectLibraryModPlatformInfo(winrtRec, "linux");
    expect(infoLinux.windowsOnly).toBe(true);
    expect(infoLinux.linuxNotes.some((n) => n.includes("will not work on Linux/Proton"))).toBe(true);
    const infoWin = inspectLibraryModPlatformInfo(winrtRec, "win32");
    expect(infoWin.windowsOnly).toBe(true);
    expect(infoWin.linuxNotes).toEqual([]);

    // 7. Wine/Proton user.reg xinput1_4 override management
    const pfxRoot = path.join(rtRoot, "wine-pfx");
    fs.mkdirSync(path.join(pfxRoot, "pfx"), { recursive: true });
    const regPath = path.join(pfxRoot, "pfx", "user.reg");
    fs.writeFileSync(
      regPath,
      [
        "WINE REGISTRY Version 2",
        "",
        "[Software\\\\Wine\\\\DllOverrides] 1700000000",
        '"*d3dcompiler_47"="native"',
        "",
        "[Software\\\\Wine\\\\Debug] 1700000000",
        '"RelayExclude"="ntdll"',
        "",
      ].join("\n")
    );
    expect(
      hasWineDllOverride({ winePrefix: pfxRoot, dllName: "xinput1_4", env: {} }).configured
    ).toBe(false);

    const ensured = ensureWineDllOverride(pfxRoot, "xinput1_4", "native,builtin");
    expect(ensured.ok).toBe(true);
    expect(ensured.changed).toBe(true);
    expect(ensured.userRegPath).toBe(regPath);
    expect(
      hasWineDllOverride({ winePrefix: pfxRoot, dllName: "xinput1_4", env: {} })
    ).toMatchObject({ configured: true, source: "user.reg" });
    expect(fs.readFileSync(regPath, "utf8")).toContain('"*d3dcompiler_47"="native"');
    expect(fs.readFileSync(regPath, "utf8")).toContain('"xinput1_4"="native,builtin"');

    // Idempotent second call
    expect(ensureWineDllOverride(pfxRoot, "xinput1_4", "native,builtin").changed).toBe(false);

    // Removal preserves sibling entries
    expect(removeWineDllOverride(pfxRoot, "xinput1_4").removed).toBe(true);
    expect(fs.readFileSync(regPath, "utf8")).toContain('"*d3dcompiler_47"="native"');
    expect(
      hasWineDllOverride({ winePrefix: pfxRoot, dllName: "xinput1_4", env: {} }).configured
    ).toBe(false);
  });
});
