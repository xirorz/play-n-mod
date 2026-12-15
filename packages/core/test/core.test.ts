import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import {
  applyStagingPlan,
  computeStagingPlan,
  createSaveBackup,
  detectDefaultPaths,
  parseCrashReports,
  restoreSaveBackup,
  revertStagingPlan,
  scanInstalledGameMods,
  validateManifest,
  vetPeBinary,
  vetZipPackage,
  wrapSingleBinaryAsZip,
  LibraryModRecord,
  ViceDockPaths,
} from "../src/index.js";

/**
 * Construct a minimal valid PE32+ x86_64 DLL buffer in memory with custom sections,
 * import descriptors, and trailing payload strings to exercise the PE vetter deterministically.
 */
function buildSyntheticPe64Dll(opts: {
  dllName: string;
  funcName: string;
  sectionName?: string;
  extraPayload?: string;
  exportName?: string;
}): Buffer {
  const buf = Buffer.alloc(0x1000, 0);
  // DOS header
  buf.writeUInt16LE(0x5a4d, 0); // MZ
  buf.writeUInt32LE(0x80, 0x3c); // e_lfanew = 0x80

  // PE\0\0 + COFF
  const pe = 0x80;
  buf.writeUInt32LE(0x00004550, pe);
  const coff = pe + 4;
  buf.writeUInt16LE(0x8664, coff); // AMD64
  buf.writeUInt16LE(1, coff + 2); // 1 section
  buf.writeUInt32LE(0x6b1e0000, coff + 4);
  buf.writeUInt16LE(240, coff + 16); // SizeOfOptionalHeader
  buf.writeUInt16LE(0x2022, coff + 18); // DLL | EXECUTABLE

  // Optional header PE32+
  const opt = coff + 20;
  buf.writeUInt16LE(0x020b, opt);
  buf.writeUInt32LE(0x400, opt + 60); // SizeOfHeaders
  buf.writeUInt32LE(16, opt + 108); // NumberOfRvaAndSizes
  const dataDir = opt + 112;
  // Import dir at RVA 0x1000, size 40
  buf.writeUInt32LE(0x1000, dataDir + 8);
  buf.writeUInt32LE(40, dataDir + 12);
  if (opts.exportName) {
    // Export dir at RVA 0x1200, size 64
    buf.writeUInt32LE(0x1200, dataDir + 0);
    buf.writeUInt32LE(64, dataDir + 4);
  }

  // Section header at opt + 240 (.rdata / custom)
  const sec = opt + 240;
  const secName = (opts.sectionName ?? ".rdata").slice(0, 8);
  buf.write(secName, sec, "ascii");
  buf.writeUInt32LE(0x800, sec + 8); // VirtualSize
  buf.writeUInt32LE(0x1000, sec + 12); // VirtualAddress
  buf.writeUInt32LE(0x800, sec + 16); // SizeOfRawData
  buf.writeUInt32LE(0x400, sec + 20); // PointerToRawData
  buf.writeUInt32LE(0x60000020, sec + 36); // code+exec

  // Layout inside raw section 0x400 (RVA 0x1000):
  // +0x000 (RVA 0x1000): IMAGE_IMPORT_DESCRIPTOR (20B) + 20B null
  // +0x040 (RVA 0x1040): ILT[0] -> 0x1080, ILT[1] = 0
  // +0x060 (RVA 0x1060): DLL name
  // +0x080 (RVA 0x1080): Hint(2B) + func name
  buf.writeUInt32LE(0x1040, 0x400 + 0); // OriginalFirstThunk
  buf.writeUInt32LE(0x1060, 0x400 + 12); // Name
  buf.writeUInt32LE(0x1040, 0x400 + 16); // FirstThunk
  buf.writeBigUInt64LE(0x1080n, 0x440);
  buf.write(opts.dllName + "\0", 0x460, "ascii");
  buf.writeUInt16LE(0, 0x480);
  buf.write(opts.funcName + "\0", 0x482, "ascii");

  if (opts.exportName) {
    // RVA 0x1200 -> offset 0x600
    buf.writeUInt32LE(1, 0x600 + 24); // NumberOfNames
    buf.writeUInt32LE(0x1240, 0x600 + 32); // AddressOfNames
    buf.writeUInt32LE(0x1250, 0x640);
    buf.write(opts.exportName + "\0", 0x650, "ascii");
  }

  if (opts.extraPayload) {
    buf.write(opts.extraPayload, 0x700, "ascii");
  }
  return buf;
}

describe("@vicedock/core manifest", () => {
  it("accepts a valid manifest and rejects traversal/outside targets", () => {
    const ok = validateManifest({
      id: "road-theme",
      name: "Vice GPS Theme",
      version: "1.0.0",
      author: "xirorz",
      summary: "Custom neon GPS colors.",
      description: "Pure JSON theme pack.",
      category: "data-pack",
      gameBuild: "1794606036",
      shviAbi: "1.10",
      platforms: ["windows", "linux-proton"],
      touchesSave: false,
      license: "MIT",
      tags: ["gps", "theme"],
      files: [{ src: "theme.json", target: "shvi/images/theme.json" }],
    });
    expect(ok.valid).toBe(true);

    const bad = validateManifest({
      id: "bad-mod",
      name: "Bad Mod",
      version: "1.0.0",
      author: "mallory",
      summary: "Tries to escape game dir.",
      category: "tools",
      gameBuild: "1794606036",
      shviAbi: "1.10",
      platforms: ["windows"],
      touchesSave: false,
      license: "MIT",
      files: [{ src: "../secret.txt", target: "Windows/System32/evil.dll" }],
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThanOrEqual(2);
  });
});

describe("@vicedock/core pe-vetter", () => {
  it("flags malicious networking + shell + packer + webhook PE32+ binary as REJECT", () => {
    const evilPe = buildSyntheticPe64Dll({
      dllName: "WS2_32.dll",
      funcName: "connect",
      sectionName: "UPX0",
      extraPayload: "https://discord.com/api/webhooks/12345/abcdef",
      exportName: "shvi_plugin_load",
    });
    const res = vetPeBinary(evilPe, "evil.asi");
    expect(res.validPe64Dll).toBe(true);
    expect(res.verdict).toBe("REJECT");
    expect(res.riskScore).toBe(100);
    expect(res.imports["WS2_32.dll"]).toContain("connect");
    expect(res.findings.some((f) => f.code === "PE_DANGEROUS_DLL")).toBe(true);
    expect(res.findings.some((f) => f.code === "PE_PACKER_SECTION")).toBe(true);
    expect(res.findings.some((f) => f.code === "IOC_DISCORD_WEBHOOK")).toBe(true);
  });

  it("verifies real installed SHVI plugins on disk (read-only)", () => {
    const paths = detectDefaultPaths();
    const installed = scanInstalledGameMods(paths);
    if (installed.length === 0) return;

    const trainer = installed.find((m) => m.filename === "trainer.asi");
    const roadgps = installed.find((m) => m.filename === "roadgps.asi");
    const core = installed.find((m) => m.filename === "shvi_core.dll");

    if (roadgps) {
      expect(roadgps.pe.validPe64Dll).toBe(true);
      expect(roadgps.pe.isShviPlugin).toBe(true);
      expect(roadgps.pe.verdict).toBe("PASS");
    }
    if (trainer) {
      expect(trainer.pe.validPe64Dll).toBe(true);
      expect(trainer.pe.isShviPlugin).toBe(true);
      expect(trainer.pe.verdict).toBe("PASS");
    }
    if (core) {
      expect(core.pe.validPe64Dll).toBe(true);
      expect(core.pe.isShviCore).toBe(true);
      expect(["PASS", "REVIEW"]).toContain(core.pe.verdict);
      expect(core.pe.verdict).not.toBe("REJECT");
    }
  });
});

describe("@vicedock/core zip-vetter", () => {
  it("accepts clean data-only ZIP and rejects .exe or zip-slip payloads", () => {
    const manifest = {
      id: "clean-pack",
      name: "Clean Waypoints",
      version: "1.0.0",
      author: "xirorz",
      summary: "Safe JSON preset pack.",
      description: "Data only.",
      category: "data-pack",
      gameBuild: "1794606036",
      shviAbi: "1.10",
      platforms: ["windows", "linux-proton"],
      touchesSave: false,
      license: "MIT",
      tags: ["waypoints"],
      files: [{ src: "presets.json", target: "shvi/images/presets.json" }],
    };
    const goodZip = zipSync({
      "vicedock.mod.json": Buffer.from(JSON.stringify(manifest)),
      "presets.json": Buffer.from('{"spots":[]}'),
    });
    const okReport = vetZipPackage(goodZip);
    expect(okReport.verdict).toBe("PASS");
    expect(okReport.trustTier).toBe("data-only");

    const exeZip = zipSync({
      "vicedock.mod.json": Buffer.from(JSON.stringify(manifest)),
      "presets.json": Buffer.from('{"spots":[]}'),
      "dropper.exe": Buffer.from("MZfake"),
    });
    const badReport = vetZipPackage(exeZip);
    expect(badReport.verdict).toBe("REJECT");
    expect(badReport.findings.some((f) => f.code === "BLOCKED_EXECUTABLE_EXT")).toBe(true);

    const slipZip = zipSync({
      "vicedock.mod.json": Buffer.from(JSON.stringify(manifest)),
      "presets.json": Buffer.from('{"spots":[]}'),
      "../outside.txt": Buffer.from("nope"),
    });
    const slipReport = vetZipPackage(slipZip);
    expect(slipReport.verdict).toBe("REJECT");
    expect(slipReport.findings.some((f) => f.code === "ZIP_PATH_TRAVERSAL")).toBe(true);
  });

  it("wraps a clean standalone PE32+ .asi into a PASS package", () => {
    const cleanPe = buildSyntheticPe64Dll({
      dllName: "KERNEL32.dll",
      funcName: "GetTickCount64",
      exportName: "shvi_plugin_load",
    });
    const { zipBytes } = wrapSingleBinaryAsZip("clean_hud.asi", cleanPe, {
      sourceUrl: "https://github.com/example/clean-hud",
    });
    const report = vetZipPackage(zipBytes);
    expect(report.verdict).toBe("PASS");
    expect(report.trustTier).toBe("verified-source");
    expect(report.binaryCount).toBe(1);
  });
});

describe("@vicedock/core stager", () => {
  it("computes staging plan, detects conflicts, applies atomically, reverts cleanly, and backs up saves", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vicedock-stage-test-"));
    try {
      const paths: ViceDockPaths = {
        platform: "win32",
        gameDir: path.join(tmpRoot, "game"),
        larpDir: path.join(tmpRoot, "larp"),
        saveDir: path.join(tmpRoot, "save"),
        saveBackupDir: path.join(tmpRoot, "save-backups"),
        libraryDir: path.join(tmpRoot, "vicedock", "library"),
        crashesDir: path.join(tmpRoot, "game", "shvi", "crashes"),
      };
      fs.mkdirSync(paths.saveDir, { recursive: true });
      fs.writeFileSync(path.join(paths.saveDir, "slot1.sav"), "save-bytes");

      const modADir = path.join(paths.libraryDir, "mod-a");
      fs.mkdirSync(modADir, { recursive: true });
      fs.writeFileSync(path.join(modADir, "shvi_core.dll"), "core-dll-v2");

      const modA: LibraryModRecord = {
        manifest: {
          id: "mod-a",
          name: "Core Mod",
          version: "1.0.0",
          author: "tester",
          summary: "Core DLL",
          description: "Test",
          category: "core",
          gameBuild: "1794606036",
          shviAbi: "1.10",
          platforms: ["windows", "linux-proton"],
          touchesSave: true,
          license: "MIT",
          tags: [],
          files: [{ src: "shvi_core.dll", target: "shvi/shvi_core.dll" }],
        },
        enabled: true,
        installedAt: new Date().toISOString(),
        source: "local-import",
        packageSha256: "a".repeat(64),
        trustTier: "vetted-binary",
        verdict: "PASS",
        dirPath: modADir,
      };

      const plan = computeStagingPlan([modA], paths);
      expect(plan.blocked).toBe(false);
      expect(plan.needsSaveBackup).toBe(true);
      expect(plan.coreSyncActions).toBe(1);
      expect(plan.actions.map((a) => a.targetRel)).toEqual([
        "shvi/shvi_core.dll",
        "larp/mods/shvi_core.dll",
      ]);

      applyStagingPlan(plan, paths);
      expect(
        fs.readFileSync(path.join(paths.gameDir, "shvi", "shvi_core.dll"), "utf8")
      ).toBe("core-dll-v2");
      expect(
        fs.readFileSync(path.join(paths.larpDir, "mods", "shvi_core.dll"), "utf8")
      ).toBe("core-dll-v2");

      const rev = revertStagingPlan(paths);
      expect(rev.removed).toBe(2);
      expect(fs.existsSync(path.join(paths.gameDir, "shvi", "shvi_core.dll"))).toBe(false);

      const bk = createSaveBackup(paths.saveDir, paths.saveBackupDir, "pre-mod");
      expect(bk.fileCount).toBe(1);
      expect(fs.existsSync(path.join(bk.absPath, "slot1.sav"))).toBe(true);

      // Modify save, restore snapshot, and confirm pre-restore-auto backup is created first
      fs.writeFileSync(path.join(paths.saveDir, "slot1.sav"), "modified-bytes");
      const restored = restoreSaveBackup(bk.name, paths.saveDir, paths.saveBackupDir);
      expect(restored.safetyBackup?.name).toContain("pre-restore-auto");
      expect(fs.readFileSync(path.join(paths.saveDir, "slot1.sav"), "utf8")).toBe("save-bytes");
      expect(() =>
        restoreSaveBackup("../escape", paths.saveDir, paths.saveBackupDir)
      ).toThrow();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("parses real SHVI crash reports if present on disk (read-only)", () => {
    const paths = detectDefaultPaths();
    const crashes = parseCrashReports(paths.crashesDir);
    if (crashes.length > 0) {
      expect(crashes[0].cause.length).toBeGreaterThan(0);
      expect(crashes[0].stack.length).toBeGreaterThan(0);
    }
  });
});
