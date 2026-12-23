import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { LibraryModRecord, ViceDockPaths } from "@vicedock/core";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vicedock-launch-test-"));
process.env.VICEDOCK_NO_LISTEN = "1";
process.env.VICEDOCK_DATA_DIR = path.join(tmpRoot, "appdata");

const { executeLaunchLifecycle, buildCleanChildEnv, selectedLauncher } = await import("../server/index.js");

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("ViceDock launch lifecycle (isolated tmpdir)", () => {
  it("supports dry-run and full backup -> stage -> launch -> auto-revert cycle", async () => {
    const gameDir = path.join(tmpRoot, "game");
    const larpDir = path.join(tmpRoot, "larp");
    const saveDir = path.join(tmpRoot, "saves");
    const saveBackupDir = path.join(tmpRoot, "backups");
    const libraryDir = path.join(tmpRoot, "library");
    const crashesDir = path.join(tmpRoot, "crashes");

    fs.mkdirSync(path.join(gameDir, "shvi", "plugins"), { recursive: true });
    fs.mkdirSync(path.join(larpDir, "mods"), { recursive: true });
    fs.mkdirSync(saveDir, { recursive: true });
    fs.mkdirSync(saveBackupDir, { recursive: true });
    fs.mkdirSync(libraryDir, { recursive: true });
    fs.mkdirSync(crashesDir, { recursive: true });

    fs.writeFileSync(path.join(saveDir, "slot1.sav"), "save-payload-v1");

    const modDir = path.join(libraryDir, "test-save-hud");
    fs.mkdirSync(modDir, { recursive: true });
    fs.writeFileSync(path.join(modDir, "test-hud.cfg"), "hud_scale=1.0\n");

    const stagedTarget = path.join(gameDir, "shvi", "plugins", "test-hud.cfg");
    const seenOut = path.join(tmpRoot, "seen-while-running.txt");
    const scriptPath = path.join(tmpRoot, "dummy-launch.mjs");
    fs.writeFileSync(
      scriptPath,
      [
        'import fs from "node:fs";',
        `const target = ${JSON.stringify(stagedTarget)};`,
        `const out = ${JSON.stringify(seenOut)};`,
        "if (!fs.existsSync(target)) process.exit(2);",
        "fs.writeFileSync(out, fs.readFileSync(target));",
      ].join("\n")
    );
    const launcherCommand = `"${process.execPath}" "${scriptPath}"`;

    const paths: ViceDockPaths = {
      platform: "linux",
      gameDir,
      larpDir,
      saveDir,
      saveBackupDir,
      libraryDir,
      crashesDir,
    };

    const library: LibraryModRecord[] = [
      {
        manifest: {
          id: "test-save-hud",
          name: "Test Save HUD",
          version: "1.0.0",
          author: "ViceDock Test",
          summary: "Isolated test mod",
          description: "Isolated test mod for launcher lifecycle verification.",
          category: "hud",
          gameBuild: "1794606036",
          shviAbi: "1.10",
          platforms: ["linux-proton", "windows"],
          touchesSave: true,
          license: "MIT",
          tags: ["test"],
          files: [{ src: "test-hud.cfg", target: "shvi/plugins/test-hud.cfg" }],
        },
        enabled: true,
        installedAt: new Date().toISOString(),
        source: "local-import",
        packageSha256: "0".repeat(64),
        trustTier: "data-only",
        verdict: "PASS",
        dirPath: modDir,
      },
    ];

    // 1. Dry-run leaves target directory & backups untouched
    const dryRes = await executeLaunchLifecycle({
      library,
      paths,
      launcherCommand,
      autoRevertOnExit: true,
      dryRun: true,
      waitForExit: true,
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.blocked).toBe(false);
    expect(dryRes.plan.needsSaveBackup).toBe(true);
    expect(dryRes.plan.actions).toHaveLength(1);
    expect(fs.existsSync(stagedTarget)).toBe(false);
    expect(fs.readdirSync(saveBackupDir)).toHaveLength(0);

    // 2. Real lifecycle: auto save backup -> stage -> dummy game runs & sees file -> auto-revert
    const launchRes = await executeLaunchLifecycle({
      library,
      paths,
      launcherCommand,
      autoRevertOnExit: true,
      dryRun: false,
      waitForExit: true,
    });
    expect(launchRes.blocked).toBe(false);
    expect(launchRes.exitCode).toBe(0);
    expect(launchRes.stagedCount).toBe(1);
    expect(launchRes.backupName).toBeTruthy();
    expect(launchRes.reverted?.removed).toBeGreaterThanOrEqual(1);

    // Staged file existed while child ran, and is gone after exit auto-revert
    expect(fs.existsSync(path.join(tmpRoot, "seen-while-running.txt"))).toBe(true);
    expect(fs.existsSync(stagedTarget)).toBe(false);

    // Auto save backup preserved slot1.sav
    const backupDirs = fs.readdirSync(saveBackupDir);
    expect(backupDirs.length).toBe(1);
    expect(fs.existsSync(path.join(saveBackupDir, backupDirs[0], "slot1.sav"))).toBe(true);
  });

  it("invokes the configured launcher directly without injecting WINEDLLOVERRIDES, extra args, or modifying disk during Dry Run", async () => {
    const base = path.join(tmpRoot, "rule1-direct-launch");
    const gameDir = path.join(base, "game");
    const larpDir = path.join(base, "larp");
    const larpBin = path.join(larpDir, "bin");
    const libraryDir = path.join(base, "library");
    const modDir = path.join(libraryDir, "vise-hud");
    fs.mkdirSync(path.join(gameDir, "shvi", "plugins"), { recursive: true });
    fs.mkdirSync(path.join(larpDir, "mods"), { recursive: true });
    fs.mkdirSync(larpBin, { recursive: true });
    fs.mkdirSync(modDir, { recursive: true });

    fs.writeFileSync(path.join(larpBin, "vise_core.dll"), "fake-vise-core");
    fs.writeFileSync(path.join(modDir, "demo.ini"), "[demo]\nenabled=1\n");

    const envOutFile = path.join(base, "captured-winedlloverrides.txt");
    const argsOutFile = path.join(base, "captured-args.txt");
    const launchScript = path.join(base, "check-direct.mjs");
    fs.writeFileSync(
      launchScript,
      [
        'import fs from "node:fs";',
        `fs.writeFileSync(${JSON.stringify(envOutFile)}, process.env.WINEDLLOVERRIDES ?? "");`,
        `fs.writeFileSync(${JSON.stringify(argsOutFile)}, String(process.argv.slice(2).length));`,
      ].join("\n")
    );
    const launcherCommand = `"${process.execPath}" "${launchScript}"`;

    const paths: ViceDockPaths = {
      platform: "linux",
      gameDir,
      larpDir,
      saveDir: path.join(base, "saves"),
      saveBackupDir: path.join(base, "backups"),
      libraryDir,
      crashesDir: path.join(base, "crashes"),
    };

    const viseMod: LibraryModRecord = {
      manifest: {
        id: "vise-hud",
        name: "VISE HUD",
        version: "1.0.0",
        author: "ViceDock Test",
        summary: "VISE config mod",
        description: "VISE test mod",
        category: "hud",
        loader: "vise",
        gameBuild: "1794606036",
        shviAbi: "n/a",
        platforms: ["windows"],
        touchesSave: false,
        license: "MIT",
        tags: ["vise"],
        files: [{ src: "demo.ini", target: "vise/plugins/demo.ini" }],
      },
      enabled: true,
      installedAt: new Date().toISOString(),
      source: "local-import",
      packageSha256: "1".repeat(64),
      trustTier: "data-only",
      verdict: "PASS",
      dirPath: modDir,
    };

    const dryRes = await executeLaunchLifecycle({
      library: [viseMod],
      paths,
      launcherCommand: "exit 91",
      layerOverride: { launcherCommand },
      autoRevertOnExit: true,
      dryRun: true,
      waitForExit: true,
    });
    expect(dryRes.command).toBe(launcherCommand);
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.plan.actions).toHaveLength(1);
    expect(dryRes.plan.cleanupActions).toEqual([]);
    expect(fs.existsSync(path.join(larpBin, "plugins", "demo.ini"))).toBe(false);

    const launchRes = await executeLaunchLifecycle({
      library: [viseMod],
      paths,
      launcherCommand: "exit 91",
      layerOverride: { launcherCommand },
      autoRevertOnExit: true,
      dryRun: false,
      waitForExit: true,
    });
    expect(launchRes.exitCode).toBe(0);
    expect(fs.readFileSync(envOutFile, "utf8")).toBe("");
    expect(fs.readFileSync(argsOutFile, "utf8")).toBe("0");
  });

  it("strips AppImage /tmp/.mount_* poison variables while keeping host environment intact", () => {
    const mount = "/tmp/.mount_Play.nFake123";
    const poisoned: NodeJS.ProcessEnv = {
      HOME: "/home/tester",
      PROTONPATH: "/opt/proton",
      APPDIR: mount,
      APPIMAGE: "/home/tester/Downloads/Play.n.Mod.AppImage",
      OWD: "/home/tester",
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONHOME: `${mount}/usr/`,
      PYTHONPATH: `${mount}/usr/share/pyshared/:`,
      GTK_PATH: `${mount}//usr/lib/gtk-3.0`,
      QT_PLUGIN_PATH: `${mount}/usr/lib/qt5/plugins/`,
      LD_LIBRARY_PATH: `${mount}/usr/lib/${path.delimiter}/opt/custom/lib`,
      PATH: `${mount}/usr/bin/${path.delimiter}/usr/local/bin${path.delimiter}/usr/bin`,
      XDG_DATA_DIRS: `${mount}/usr/share/${path.delimiter}/usr/share`,
    };

    const cleaned = buildCleanChildEnv(poisoned);
    expect(cleaned.HOME).toBe("/home/tester");
    expect(cleaned.PROTONPATH).toBe("/opt/proton");
    expect(cleaned.APPDIR).toBeUndefined();
    expect(cleaned.APPIMAGE).toBeUndefined();
    expect(cleaned.PYTHONHOME).toBeUndefined();
    expect(cleaned.PYTHONPATH).toBeUndefined();
    expect(cleaned.GTK_PATH).toBeUndefined();
    expect(cleaned.QT_PLUGIN_PATH).toBeUndefined();
    expect(cleaned.PYTHONDONTWRITEBYTECODE).toBeUndefined();
    expect(cleaned.LD_LIBRARY_PATH).toBe("/opt/custom/lib");
    expect(cleaned.PATH).toBe(`/usr/local/bin${path.delimiter}/usr/bin`);
    expect(cleaned.XDG_DATA_DIRS).toBe("/usr/share");
  });
});

describe("Layer launcher selection", () => {
  it("keeps the legacy LarpCity default out of Vodka", () => {
    const legacy = { launcherCommand: "larp", layerOverrides: {} };
    expect(selectedLauncher({ ...legacy, activeLayerId: "vodka" })).toBe("");
    expect(selectedLauncher({ ...legacy, activeLayerId: "larpcity" })).toBe("larp");
    const layerOverrides = {
      vodka: { launcherCommand: " vodka " },
      larpcity: { launcherCommand: "city" },
    };
    expect(selectedLauncher({ ...legacy, layerOverrides, activeLayerId: "vodka" })).toBe("vodka");
    expect(selectedLauncher({ ...legacy, layerOverrides, activeLayerId: "larpcity" })).toBe("city");
  });
});
