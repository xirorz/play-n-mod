import { zipSync } from "fflate";
import {
  ModManifest,
  PackageVettingReport,
  vetZipPackage,
  wrapSingleBinaryAsZip,
} from "@vicedock/core";

function buildCleanSampleAsiBuffer(importDll = "KERNEL32.dll", exportName = "shvi_plugin_load"): Buffer {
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
  buf.writeUInt32LE(0x1200, dataDir + 0);
  buf.writeUInt32LE(64, dataDir + 4);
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
  buf.write(importDll + "\0", 0x460, "ascii");
  buf.writeUInt16LE(0, 0x480);
  buf.write((importDll.toLowerCase() === "vicehook.dll" ? "scriptRegister" : "GetTickCount64") + "\0", 0x482, "ascii");

  buf.writeUInt32LE(1, 0x600 + 24);
  buf.writeUInt32LE(0x1240, 0x600 + 32);
  buf.writeUInt32LE(0x1250, 0x640);
  buf.write(exportName + "\0", 0x650, "ascii");
  return buf;
}

export interface SeededPackage {
  manifest: ModManifest;
  zipBytes: Uint8Array;
  report: PackageVettingReport;
  downloads: number;
}

export function createSeedPackages(): SeededPackage[] {
  const seeds: SeededPackage[] = [];

  const makeDataSeed = (
    manifest: ModManifest,
    files: Record<string, string>,
    downloads: number
  ) => {
    const zipMap: Record<string, Uint8Array> = {
      "vicedock.mod.json": Buffer.from(JSON.stringify(manifest, null, 2)),
    };
    for (const [k, v] of Object.entries(files)) {
      zipMap[k] = Buffer.from(v, "utf8");
    }
    const zipBytes = zipSync(zipMap);
    const report = vetZipPackage(zipBytes);
    seeds.push({ manifest: report.manifest ?? manifest, zipBytes, report, downloads });
  };

  makeDataSeed(
    {
      id: "vice-gps-pack",
      name: "Vice Neon GPS Theme Pack",
      version: "1.2.0",
      author: "ViceDock Community",
      summary: "High-contrast sunset magenta & cyan route styling preset (data-only).",
      description:
        "Pure JSON theme preset adding crisp HDR-safe neon magenta/cyan colors and route width curves for compatible navigation overlays. Zero executable binaries.",
      category: "data-pack",
      gameBuild: "1794606036",
      shviAbi: "1.10",
      platforms: ["windows", "linux-proton"],
      touchesSave: false,
      sourceUrl: "https://github.com/vicedock/vice-gps-pack",
      license: "MIT",
      tags: ["gps", "theme", "hdr-safe", "data-only"],
      files: [{ src: "theme.json", target: "shvi/images/vicedock_gps_theme.json" }],
    },
    {
      "theme.json": JSON.stringify(
        {
          name: "Vice Neon Sunset",
          routePrimary: "#FF3B7F",
          routeSecondary: "#22D3EE",
          chevronGlow: 0.85,
        },
        null,
        2
      ),
    },
    1840
  );

  makeDataSeed(
    {
      id: "safe-house-waypoints",
      name: "Safehouse & Garage Waypoints",
      version: "1.0.4",
      author: "LeonidaCartographer",
      summary: "Curated custom safehouse, workshop, and scenic lookout coordinate presets.",
      description:
        "Original community coordinate list formatted as clean JSON for teleport/GPS tools. Contains no game files and never writes to save slots.",
      category: "data-pack",
      gameBuild: "1794606036",
      shviAbi: "1.10",
      platforms: ["windows", "linux-proton"],
      touchesSave: false,
      sourceUrl: "https://github.com/vicedock/safehouse-waypoints",
      license: "CC0-1.0",
      tags: ["waypoints", "locations", "qol", "data-only"],
      files: [{ src: "waypoints.json", target: "shvi/images/vicedock_waypoints.json" }],
    },
    {
      "waypoints.json": JSON.stringify(
        {
          spots: [
            { label: "Northside Workshop", x: -656.5, y: 1228.8, z: 3.1 },
            { label: "Ocean Overlook", x: 412.2, y: -980.4, z: 12.0 },
          ],
        },
        null,
        2
      ),
    },
    962
  );

  makeDataSeed(
    {
      id: "proton-svg-icon-kit",
      name: "Proton Crisp Icon Kit",
      version: "1.1.0",
      author: "TuxModder",
      summary: "Minimalist vector badges tuned for 128px WIC/Proton auto-conversion.",
      description:
        "Original SVG UI badges tested with ViceDock's Linux/Proton auto-rasterizer (rsvg-convert -> 128x128 RGBA PNG) so menu icons stay sharp across Wine prefixes.",
      category: "visual",
      gameBuild: "1794606036",
      shviAbi: "1.10",
      platforms: ["linux-proton", "windows"],
      touchesSave: false,
      sourceUrl: "https://github.com/vicedock/proton-icon-kit",
      license: "MIT",
      tags: ["icons", "proton", "ui", "svg"],
      files: [{ src: "badge.svg", target: "shvi/images/vicedock_badge.svg" }],
    },
    {
      "badge.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="24" fill="#121420"/><path d="M32 42l32 52 32-52" fill="none" stroke="#FF3B7F" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    },
    745
  );

  const asiBytes = buildCleanSampleAsiBuffer();
  const wrapped = wrapSingleBinaryAsZip("vicedock_clock_hud.asi", asiBytes, {
    id: "example-hud-plugin",
    name: "Minimal Corner Clock HUD",
    version: "0.9.1",
    author: "OpenSHVI",
    summary: "Lightweight read-only corner clock plugin (KERNEL32-only, verified open source).",
    description:
      "Demonstrates a vetted native x64 .asi plugin importing only KERNEL32.dll (GetTickCount64) and exporting shvi_plugin_load. Zero networking, zero disk writes, save-safe.",
    category: "hud",
    gameBuild: "1794606036",
    shviAbi: "1.10",
    platforms: ["windows", "linux-proton"],
    touchesSave: false,
    sourceUrl: "https://github.com/vicedock/example-hud-plugin",
    license: "MIT",
    tags: ["clock", "hud", "open-source", "verified"],
    files: [
      {
        src: "vicedock_clock_hud.asi",
        target: "shvi/plugins/vicedock_clock_hud.asi",
      },
    ],
  });
  const asiReport = vetZipPackage(wrapped.zipBytes);
  seeds.push({
    manifest: asiReport.manifest ?? wrapped.manifest,
    zipBytes: wrapped.zipBytes,
    report: asiReport,
    downloads: 1290,
  });

  makeDataSeed(
    {
      id: "vicehook-garage-lua",
      name: "Quick Garage Camera (ViceHook Lua)",
      version: "1.0.0",
      author: "ViceDock Community",
      summary: "ViceHook 5.4 Lua script adding a free-orbit garage camera preset (save-safe).",
      description:
        "Follows ViceHook's scripts/<mod>/main.lua + manifest.ini convention. Stages directly into the active layer's mods/scripts folder across larp, VIctory, darner, and VODKA.",
      category: "gameplay",
      loader: "vicehook",
      layers: [
        "larp",
        "cnf-larp",
        "larpcity",
        "larp-amd",
        "victory",
        "revictory",
        "foxhound",
        "darner",
        "vodka",
      ],
      gameBuild: "1794606036",
      shviAbi: "n/a",
      platforms: ["windows", "linux-proton"],
      touchesSave: false,
      sourceUrl: "https://github.com/0x000NULL/vicehook",
      license: "MIT",
      tags: ["lua", "vicehook", "camera", "multi-layer"],
      files: [
        { src: "main.lua", target: "mods/scripts/quick-garage-cam/main.lua" },
        { src: "manifest.ini", target: "mods/scripts/quick-garage-cam/manifest.ini" },
      ],
    },
    {
      "main.lua":
        '-- Quick Garage Camera (ViceHook Lua sample)\nfunction on_init()\n  vicehook.log("Quick Garage Camera loaded")\nend\n',
      "manifest.ini": "[mod]\nname=Quick Garage Camera\nversion=1.0.0\n",
    },
    610
  );

  const vhAsiBytes = buildCleanSampleAsiBuffer("ViceHook.dll", "DllMain");
  const vhWrapped = wrapSingleBinaryAsZip("vicedock_speedo.asi", vhAsiBytes, {
    id: "vicehook-sample-asi",
    name: "Minimal Speedometer (ViceHook .asi)",
    version: "1.0.0",
    author: "ViceDock Community",
    summary: "Read-only ViceHook .asi speedometer staged beside ViceHook.dll in layer mods/.",
    description:
      "Clean x64 PE32+ plugin importing ViceHook.dll (scriptRegister) so ViceDock routes it into the active layer's mods/ folder alongside ViceHook.dll.",
    category: "hud",
    loader: "vicehook",
    layers: [
      "larp",
      "cnf-larp",
      "larpcity",
      "larp-amd",
      "victory",
      "revictory",
      "foxhound",
      "darner",
      "vodka",
    ],
    gameBuild: "1794606036",
    shviAbi: "n/a",
    platforms: ["windows", "linux-proton"],
    touchesSave: false,
    sourceUrl: "https://github.com/0x000NULL/vicehook",
    license: "MIT",
    tags: ["vicehook", "hud", "asi", "multi-layer"],
    files: [
      {
        src: "vicedock_speedo.asi",
        target: "mods/vicedock_speedo.asi",
      },
    ],
  });
  const vhReport = vetZipPackage(vhWrapped.zipBytes);
  seeds.push({
    manifest: vhReport.manifest ?? vhWrapped.manifest,
    zipBytes: vhWrapped.zipBytes,
    report: vhReport,
    downloads: 880,
  });

  return seeds;
}
