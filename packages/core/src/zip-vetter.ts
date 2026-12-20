import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { unzipSync, zipSync } from "fflate";
import { LayerId, LoaderKind } from "./layers.js";
import {
  ModHelperTool,
  ModManifest,
  createManifestForSingleBinary,
  createManifestForSingleModFile,
  isAllowedTargetPath,
  isSafeRelativePath,
  normalizeRelPath,
  validateManifest,
} from "./manifest.js";
import { PeVettingResult, VettingFinding, VettingVerdict, vetPeBinary } from "./pe-vetter.js";

export type TrustTier = "data-only" | "verified-source" | "vetted-binary";

export interface ArchiveFileSummary {
  path: string;
  sizeBytes: number;
  sha256: string;
  mappedTarget?: string;
}

export interface PackageVettingReport {
  packageSha256: string;
  packageSizeBytes: number;
  manifest: ModManifest | null;
  verdict: VettingVerdict;
  trustTier: TrustTier;
  riskScore: number;
  binaryCount: number;
  files: ArchiveFileSummary[];
  peReports: PeVettingResult[];
  findings: VettingFinding[];
}

const MAX_ARCHIVE_FILES = 2500;
const MAX_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;
const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  ".exe",
  ".bat",
  ".cmd",
  ".ps1",
  ".vbs",
  ".js",
  ".jse",
  ".wsf",
  ".scr",
  ".msi",
  ".com",
  ".pif",
  ".hta",
  ".lnk",
  ".reg",
]);

function fileExtLower(p: string): string {
  const m = p.match(/(\.[^./\\]+)$/);
  return m ? m[1].toLowerCase() : "";
}

export function vetZipPackage(
  zipBytes: Uint8Array,
  manifestOverride?: ModManifest
): PackageVettingReport {
  const buf = zipBytes instanceof Buffer ? zipBytes : Buffer.from(zipBytes);
  const packageSha256 = createHash("sha256").update(buf).digest("hex");
  const findings: VettingFinding[] = [];
  const files: ArchiveFileSummary[] = [];
  const peReports: PeVettingResult[] = [];

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(buf);
  } catch (err) {
    findings.push({
      severity: "critical",
      code: "ZIP_INVALID",
      message: "Failed to unpack ZIP archive.",
      detail: err instanceof Error ? err.message : String(err),
    });
    return {
      packageSha256,
      packageSizeBytes: buf.length,
      manifest: null,
      verdict: "REJECT",
      trustTier: "vetted-binary",
      riskScore: 100,
      binaryCount: 0,
      files: [],
      peReports: [],
      findings,
    };
  }

  const rawNames = Object.keys(entries).filter((k) => !k.endsWith("/") && !k.endsWith("\\"));
  if (rawNames.length === 0) {
    findings.push({
      severity: "critical",
      code: "ZIP_EMPTY",
      message: "Archive contains zero files.",
    });
  }
  if (rawNames.length > MAX_ARCHIVE_FILES) {
    findings.push({
      severity: "critical",
      code: "ZIP_TOO_MANY_FILES",
      message: `Archive exceeds maximum of ${MAX_ARCHIVE_FILES} files (${rawNames.length} found).`,
    });
  }

  let totalUncompressed = 0;
  const entryMap = new Map<string, Uint8Array>();

  for (const rawName of rawNames) {
    if (!isSafeRelativePath(rawName)) {
      findings.push({
        severity: "critical",
        code: "ZIP_PATH_TRAVERSAL",
        message: `Unsafe archive entry path '${rawName}'.`,
      });
      continue;
    }
    const clean = normalizeRelPath(rawName);
    const data = entries[rawName];
    totalUncompressed += data.length;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      findings.push({
        severity: "critical",
        code: "ZIP_TOO_LARGE",
        message: "Archive exceeds 250 MB uncompressed safety cap.",
      });
      break;
    }
    entryMap.set(clean, data);

    const ext = fileExtLower(clean);
    if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
      findings.push({
        severity: "critical",
        code: "BLOCKED_EXECUTABLE_EXT",
        message: `Disallowed executable/script file '${clean}' (${ext}) inside archive.`,
      });
    }

    const sha = createHash("sha256").update(data).digest("hex");
    files.push({ path: clean, sizeBytes: data.length, sha256: sha });
  }

  let manifest: ModManifest | null = manifestOverride ?? null;
  if (!manifest) {
    const mBytes = entryMap.get("vicedock.mod.json");
    if (!mBytes) {
      findings.push({
        severity: "critical",
        code: "MANIFEST_MISSING",
        message: "Missing required 'vicedock.mod.json' at archive root.",
      });
    } else {
      try {
        const parsed = JSON.parse(Buffer.from(mBytes).toString("utf8"));
        const res = validateManifest(parsed);
        if (!res.valid || !res.manifest) {
          for (const e of res.errors) {
            findings.push({
              severity: "critical",
              code: "MANIFEST_INVALID",
              message: e,
            });
          }
        } else {
          manifest = res.manifest;
        }
      } catch (err) {
        findings.push({
          severity: "critical",
          code: "MANIFEST_PARSE_ERROR",
          message: "Failed to parse vicedock.mod.json as JSON.",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } else {
    const res = validateManifest(manifest);
    if (!res.valid || !res.manifest) {
      for (const e of res.errors) {
        findings.push({
          severity: "critical",
          code: "MANIFEST_INVALID",
          message: e,
        });
      }
      manifest = null;
    } else {
      manifest = res.manifest;
    }
  }

  const mappedTargetsBySrc = new Map<string, string>();
  if (manifest) {
    for (const mapping of manifest.files) {
      const srcClean = normalizeRelPath(mapping.src);
      const targetClean = normalizeRelPath(mapping.target);
      mappedTargetsBySrc.set(srcClean, targetClean);

      const fileData = entryMap.get(srcClean);
      if (!fileData) {
        findings.push({
          severity: "critical",
          code: "MAPPED_FILE_MISSING",
          message: `Manifest maps missing file '${srcClean}' -> '${targetClean}'.`,
        });
        continue;
      }
      if (!isAllowedTargetPath(targetClean)) {
        findings.push({
          severity: "critical",
          code: "TARGET_NOT_ALLOWED",
          message: `Target path '${targetClean}' is outside allowlisted mod folders.`,
        });
      }
      if (mapping.sha256) {
        const actualSha = createHash("sha256").update(fileData).digest("hex");
        if (actualSha !== mapping.sha256.toLowerCase()) {
          findings.push({
            severity: "critical",
            code: "FILE_SHA256_MISMATCH",
            message: `Checksum mismatch for '${srcClean}' (manifest vs archive).`,
          });
        }
      }
    }
    for (const mf of manifest.files) {
      if (!mf.sha256) {
        const hit = files.find((af) => af.path === normalizeRelPath(mf.src));
        if (hit) mf.sha256 = hit.sha256;
      }
    }
  }

  for (const f of files) {
    const mapped = mappedTargetsBySrc.get(f.path);
    if (mapped) f.mappedTarget = mapped;

    const ext = fileExtLower(f.path);
    if (ext === ".asi" || ext === ".dll") {
      const pe = vetPeBinary(entryMap.get(f.path)!, f.path);
      peReports.push(pe);
      for (const pf of pe.findings) {
        findings.push({
          ...pf,
          message: `[${f.path}] ${pf.message}`,
        });
      }
    }
  }

  // Score calculation
  let riskScore = 0;
  let hasCritical = false;
  let hasWarn = false;
  for (const f of findings) {
    if (f.severity === "critical") {
      hasCritical = true;
      riskScore += 70;
    } else if (f.severity === "high") {
      hasWarn = true;
      riskScore += 35;
    } else if (f.severity === "medium") {
      hasWarn = true;
      riskScore += 20;
    }
  }
  riskScore = Math.min(100, riskScore);

  let verdict: VettingVerdict = "PASS";
  if (hasCritical || riskScore >= 60) verdict = "REJECT";
  else if (hasWarn || riskScore >= 25) verdict = "REVIEW";

  let trustTier: TrustTier = "vetted-binary";
  if (peReports.length === 0) {
    trustTier = "data-only";
  } else if (verdict === "PASS" && manifest?.sourceUrl) {
    trustTier = "verified-source";
  }

  return {
    packageSha256,
    packageSizeBytes: buf.length,
    manifest,
    verdict,
    trustTier,
    riskScore,
    binaryCount: peReports.length,
    files,
    peReports,
    findings,
  };
}

export function wrapSingleBinaryAsZip(
  filename: string,
  binaryBytes: Uint8Array,
  overrides: Partial<ModManifest> = {}
): { zipBytes: Uint8Array; manifest: ModManifest } {
  const baseName = filename.replace(/^.*[\\/]/, "");
  const resolvedOverrides = { ...overrides };
  const pe = vetPeBinary(binaryBytes, baseName);
  if (!resolvedOverrides.loader) {
    if (pe.isViceHookPlugin || pe.isViceHookCore) {
      resolvedOverrides.loader = "vicehook";
    } else if (pe.isVisePlugin || pe.isViseCore) {
      resolvedOverrides.loader = "vise";
    }
  }
  if (pe.usesWinRt && !resolvedOverrides.platforms) {
    resolvedOverrides.platforms = ["windows"];
    const baseTags = resolvedOverrides.tags ?? [];
    if (!baseTags.includes("windows-only")) {
      resolvedOverrides.tags = [...baseTags, "windows-only"];
    }
  }
  const manifest = createManifestForSingleBinary(baseName, resolvedOverrides);
  const sha = createHash("sha256").update(binaryBytes).digest("hex");
  manifest.files = manifest.files.map((f) => ({ ...f, sha256: sha }));

  const zipBytes = zipSync({
    "vicedock.mod.json": Buffer.from(JSON.stringify(manifest, null, 2)),
    [baseName]: binaryBytes,
  });
  return { zipBytes, manifest };
}

export interface QuarantinedHelperFile {
  relPath: string;
  sha256: string;
  data: Uint8Array;
}

export interface PreparedThirdPartyZip {
  zipBytes: Uint8Array;
  manifest: ModManifest | null;
  report: PackageVettingReport;
  autoGeneratedManifest: boolean;
  skippedFiles: string[];
  excludedHelpers: string[];
  quarantinedHelperFiles: QuarantinedHelperFile[];
}

const HELPER_EXECUTABLE_EXTS = new Set([".exe", ".bat", ".cmd", ".ps1", ".msi"]);
const HELPER_OMIT_PREFIXES = ["source/", "src/", "installer/", "docs/", "doc/"];
const HELPER_COMPANION_EXTS = new Set([".tsv", ".csv"]);

const SKIPPED_TOP_DIRS = new Set([
  "source",
  "src",
  "installer",
  "docs",
  "doc",
  "tests",
  "test",
  "third_party",
  ".github",
  ".git",
  "__macosx",
]);

const SKIPPED_NON_MOD_EXTS = new Set([
  ".tsv",
  ".md",
  ".cs",
  ".cpp",
  ".c",
  ".h",
  ".hpp",
  ".pdb",
  ".lib",
  ".exp",
  ".sln",
  ".csproj",
  ".sh",
]);

const SKIPPED_ROOT_BASENAMES = new Set([
  "readme.txt",
  "readme.md",
  "license.txt",
  "license",
  "notice.txt",
  "changelog.md",
  "changelog.txt",
]);

function makeRejectedReport(
  packageSha256: string,
  packageSizeBytes: number,
  findings: VettingFinding[],
  files: ArchiveFileSummary[] = [],
  peReports: PeVettingResult[] = []
): PackageVettingReport {
  return {
    packageSha256,
    packageSizeBytes,
    manifest: null,
    verdict: "REJECT",
    trustTier: "vetted-binary",
    riskScore: 100,
    binaryCount: peReports.length,
    files,
    peReports,
    findings,
  };
}

export function isOverridablePeRejection(findings: VettingFinding[]): boolean {
  if (!Array.isArray(findings) || findings.length === 0) return false;
  const hasPeBlocker = findings.some(
    (f) => f.code.startsWith("PE_") && (f.severity === "critical" || f.severity === "high")
  );
  if (!hasPeBlocker) return false;
  const hasNonPeCritical = findings.some(
    (f) => f.severity === "critical" && !f.code.startsWith("PE_")
  );
  return !hasNonPeCritical;
}

/**
 * Accepts either a native ViceDock archive (containing `vicedock.mod.json`) or
 * a raw third-party community `.zip`. For raw archives, helper/source/build files
 * (.exe/.cmd/.ps1/source/installer/docs) are stripped before static PE vetting
 * and auto-generating a verified `vicedock.mod.json` manifest.
 */
export function prepareThirdPartyZipPackage(
  zipBytes: Uint8Array,
  originalFilename: string,
  overrides: Partial<ModManifest> = {},
  options?: { allowPeOverride?: boolean }
): PreparedThirdPartyZip {
  const buf = zipBytes instanceof Buffer ? zipBytes : Buffer.from(zipBytes);
  const rawSha = createHash("sha256").update(buf).digest("hex");

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(buf);
  } catch (err) {
    return {
      zipBytes: buf,
      manifest: null,
      report: makeRejectedReport(rawSha, buf.length, [
        {
          severity: "critical",
          code: "ZIP_INVALID",
          message: "Failed to unpack ZIP archive.",
          detail: err instanceof Error ? err.message : String(err),
        },
      ]),
      autoGeneratedManifest: false,
      skippedFiles: [],
      excludedHelpers: [],
      quarantinedHelperFiles: [],
    };
  }

  const rawNames = Object.keys(entries).filter((k) => !k.endsWith("/") && !k.endsWith("\\"));
  if (rawNames.length === 0) {
    return {
      zipBytes: buf,
      manifest: null,
      report: makeRejectedReport(rawSha, buf.length, [
        {
          severity: "critical",
          code: "ZIP_EMPTY",
          message: "Archive contains zero files.",
        },
      ]),
      autoGeneratedManifest: false,
      skippedFiles: [],
      excludedHelpers: [],
      quarantinedHelperFiles: [],
    };
  }
  if (rawNames.length > MAX_ARCHIVE_FILES) {
    return {
      zipBytes: buf,
      manifest: null,
      report: makeRejectedReport(rawSha, buf.length, [
        {
          severity: "critical",
          code: "ZIP_TOO_MANY_FILES",
          message: `Archive exceeds maximum of ${MAX_ARCHIVE_FILES} files (${rawNames.length} found).`,
        },
      ]),
      autoGeneratedManifest: false,
      skippedFiles: [],
      excludedHelpers: [],
      quarantinedHelperFiles: [],
    };
  }

  // Validate paths and check uncompressed size first
  let totalUncompressed = 0;
  const normalizedEntries = new Map<string, Uint8Array>();
  for (const rawName of rawNames) {
    if (!isSafeRelativePath(rawName)) {
      return {
        zipBytes: buf,
        manifest: null,
        report: makeRejectedReport(rawSha, buf.length, [
          {
            severity: "critical",
            code: "ZIP_PATH_TRAVERSAL",
            message: `Unsafe archive entry path '${rawName}'.`,
          },
        ]),
        autoGeneratedManifest: false,
        skippedFiles: [],
        excludedHelpers: [],
        quarantinedHelperFiles: [],
      };
    }
    const clean = normalizeRelPath(rawName);
    const data = entries[rawName];
    totalUncompressed += data.length;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      return {
        zipBytes: buf,
        manifest: null,
        report: makeRejectedReport(rawSha, buf.length, [
          {
            severity: "critical",
            code: "ZIP_TOO_LARGE",
            message: "Archive exceeds 250 MB uncompressed safety cap.",
          },
        ]),
        autoGeneratedManifest: false,
        skippedFiles: [],
        excludedHelpers: [],
        quarantinedHelperFiles: [],
      };
    }
    normalizedEntries.set(clean, data);
  }

  // Strip a single wrapping folder if all files live under it
  const firstSegments = new Set(
    [...normalizedEntries.keys()].map((k) => k.split("/")[0])
  );
  const hasSharedRoot =
    firstSegments.size === 1 &&
    [...normalizedEntries.keys()].every((k) => k.includes("/"));
  const unwrapped = new Map<string, Uint8Array>();
  if (hasSharedRoot) {
    const prefix = [...firstSegments][0] + "/";
    for (const [k, v] of normalizedEntries.entries()) {
      unwrapped.set(k.slice(prefix.length), v);
    }
  } else {
    for (const [k, v] of normalizedEntries.entries()) {
      unwrapped.set(k, v);
    }
  }

  // Native ViceDock archive: vet directly with explicit manifest
  if (unwrapped.has("vicedock.mod.json")) {
    const nativeZip = hasSharedRoot ? zipSync(Object.fromEntries(unwrapped), { level: 0 }) : buf;
    const report = vetZipPackage(nativeZip);
    return {
      zipBytes: nativeZip,
      manifest: report.manifest,
      report,
      autoGeneratedManifest: false,
      skippedFiles: [],
      excludedHelpers: report.manifest?.excludedHelpers ?? [],
      quarantinedHelperFiles: [],
    };
  }

  // Raw third-party archive: filter non-mod helpers/source/docs and keep loadable mod payload
  const keptEntries = new Map<string, Uint8Array>();
  const skippedFiles: string[] = [];

  for (const [clean, data] of unwrapped.entries()) {
    const lower = clean.toLowerCase();
    const topDir = lower.split("/")[0];
    const ext = fileExtLower(lower);

    if (
      (clean.includes("/") && SKIPPED_TOP_DIRS.has(topDir)) ||
      BLOCKED_EXECUTABLE_EXTENSIONS.has(ext) ||
      SKIPPED_NON_MOD_EXTS.has(ext) ||
      (!clean.includes("/") && SKIPPED_ROOT_BASENAMES.has(lower))
    ) {
      skippedFiles.push(clean);
      continue;
    }

    keptEntries.set(clean, data);
  }

  const excludedHelpers = skippedFiles.filter((filePath) => {
    const low = filePath.toLowerCase();
    const ext = fileExtLower(low);
    if (!HELPER_EXECUTABLE_EXTS.has(ext)) return false;
    return !HELPER_OMIT_PREFIXES.some((prefix) => low.startsWith(prefix));
  });

  const quarantinedHelperFiles: QuarantinedHelperFile[] = [];
  const quarantinedSet = new Set<string>();
  const helperTools: ModHelperTool[] = [];

  for (const relPath of excludedHelpers) {
    if (!relPath.toLowerCase().endsWith(".exe")) continue;
    const data = unwrapped.get(relPath);
    if (!data) continue;
    const sha256 = createHash("sha256").update(data).digest("hex");
    if (!quarantinedSet.has(relPath)) {
      quarantinedSet.add(relPath);
      quarantinedHelperFiles.push({ relPath, sha256, data });
    }
    helperTools.push({
      name: path.posix.basename(relPath),
      relPath,
      sha256,
    });
  }

  if (helperTools.length > 0) {
    const companionRels: string[] = [];
    for (const relPath of skippedFiles) {
      const low = relPath.toLowerCase();
      if (HELPER_OMIT_PREFIXES.some((prefix) => low.startsWith(prefix))) continue;
      if (!HELPER_COMPANION_EXTS.has(fileExtLower(low))) continue;
      const data = unwrapped.get(relPath);
      if (!data) continue;
      const sha256 = createHash("sha256").update(data).digest("hex");
      if (!quarantinedSet.has(relPath)) {
        quarantinedSet.add(relPath);
        quarantinedHelperFiles.push({ relPath, sha256, data });
      }
      companionRels.push(relPath);
    }
    if (companionRels.length > 0) {
      for (const tool of helperTools) {
        tool.companionFiles = companionRels;
      }
    }
  }

  if (keptEntries.size === 0) {
    return {
      zipBytes: buf,
      manifest: null,
      report: makeRejectedReport(rawSha, buf.length, [
        {
          severity: "critical",
          code: "ZIP_NO_MOD_FILES",
          message:
            "Archive contains no loadable mod plugins, scripts, or asset files after filtering helper installers/docs.",
        },
      ]),
      autoGeneratedManifest: true,
      skippedFiles,
      excludedHelpers,
      quarantinedHelperFiles: [],
    };
  }

  // Strictly vet every kept .asi/.dll BEFORE accepting or repackaging
  const peReports: PeVettingResult[] = [];
  const findings: VettingFinding[] = [];
  const fileSummaries: ArchiveFileSummary[] = [];
  for (const [clean, data] of keptEntries.entries()) {
    const sha = createHash("sha256").update(data).digest("hex");
    fileSummaries.push({ path: clean, sizeBytes: data.length, sha256: sha });
    const ext = fileExtLower(clean);
    if (ext === ".asi" || ext === ".dll") {
      const pe = vetPeBinary(data, clean);
      peReports.push(pe);
      for (const pf of pe.findings) {
        findings.push({ ...pf, message: `[${clean}] ${pf.message}` });
      }
    }
  }

  if (peReports.some((p) => p.verdict === "REJECT") && !options?.allowPeOverride) {
    return {
      zipBytes: buf,
      manifest: null,
      report: makeRejectedReport(rawSha, buf.length, findings, fileSummaries, peReports),
      autoGeneratedManifest: true,
      skippedFiles,
      excludedHelpers,
      quarantinedHelperFiles: [],
    };
  }

  // Detect target loader
  const keptPathsLower = [...keptEntries.keys()].map((k) => k.toLowerCase());
  let detectedLoader: LoaderKind = overrides.loader ?? "universal";
  if (!overrides.loader) {
    if (
      peReports.some((p) => p.isVisePlugin || p.isViseCore) ||
      keptPathsLower.some((p) => p.endsWith(".luau")) ||
      (keptPathsLower.some((p) => p.startsWith("plugins/")) &&
        !keptPathsLower.some((p) => p.startsWith("shvi/")))
    ) {
      detectedLoader = "vise";
    } else if (
      peReports.some((p) => p.isShviPlugin || p.isShviCore) ||
      keptPathsLower.some((p) => p.startsWith("shvi/"))
    ) {
      detectedLoader = "scripthook-vi";
    } else if (
      peReports.some((p) => p.isViceHookPlugin || p.isViceHookCore) ||
      keptPathsLower.some((p) => p.startsWith("mods/") || p.endsWith(".lua"))
    ) {
      detectedLoader = "vicehook";
    }
  }

  const baseZipName = originalFilename
    .replace(/^.*[\\/]/, "")
    .replace(/\.zip$/i, "");
  const cleanSlug = (
    overrides.id ??
    (baseZipName
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) ||
      "community-pack")
  );

  let inferredTitle = "";
  for (const [entryName, entryData] of unwrapped.entries()) {
    const lowName = entryName.toLowerCase();
    if (lowName === "readme.md" || lowName === "readme.txt") {
      const text = Buffer.from(entryData).toString("utf8").slice(0, 1024);
      const heading = text.match(/^#\s+([^\r\n]{2,64})/m);
      if (heading) {
        inferredTitle = heading[1].replace(/[`*_#]/g, "").trim();
      }
      break;
    }
  }
  if (!inferredTitle) {
    const primaryBin = [...keptEntries.keys()].find((k) => /\.(asi|dll)$/i.test(k));
    if (primaryBin) {
      inferredTitle = path.posix.basename(primaryBin).replace(/\.(asi|dll)$/i, "");
    } else {
      inferredTitle = baseZipName
        .replace(/(?:[-_]v?\d{5,})+$/i, "")
        .replace(/[_-]+/g, " ")
        .trim()
        .slice(0, 72);
    }
  }

  const displayName = overrides.name ?? (inferredTitle || cleanSlug);

  // Map every kept file to an allowlisted ViceDock target
  const mappings: ModManifest["files"] = [];
  const usedTargets = new Set<string>();
  const mapTarget = (clean: string): string => {
    const lower = clean.toLowerCase();
    if (lower.endsWith(".luau")) {
      if (lower.startsWith("vise/scripts/")) return clean;
      if (lower.startsWith("scripts/")) return `vise/${clean}`;
      return `vise/scripts/${path.posix.basename(clean)}`;
    }
    if (
      lower.startsWith("mods/") ||
      lower.startsWith("shvi/") ||
      lower.startsWith("larp/") ||
      lower.startsWith("vise/")
    ) {
      return clean;
    }
    if (detectedLoader === "vise") {
      if (lower.startsWith("plugins/") || lower.startsWith("scripts/")) {
        return `vise/${clean}`;
      }
      if (
        lower === "vise_core.dll" ||
        lower === "vise.ini" ||
        lower === "vise-bundle.json"
      ) {
        return `vise/${clean}`;
      }
      return `vise/plugins/${clean}`;
    }
    if (detectedLoader === "scripthook-vi") {
      if (lower.startsWith("plugins/")) return `shvi/${clean}`;
      if (lower === "shvi_core.dll") return "shvi/shvi_core.dll";
      if (lower === "scripthookvi.dll") return "mods/ScriptHookVI.dll";
      if (lower.endsWith(".asi")) return `shvi/plugins/${path.posix.basename(clean)}`;
      return `shvi/images/${clean}`;
    }
    if (lower.startsWith("scripts/")) return `mods/${clean}`;
    if (!clean.includes("/") && lower.endsWith(".lua")) {
      return `mods/scripts/${cleanSlug}/main.lua`;
    }
    return `mods/${clean}`;
  };

  for (const [clean, data] of keptEntries.entries()) {
    const target = mapTarget(clean);
    if (!isAllowedTargetPath(target)) continue;
    const tLow = target.toLowerCase();
    if (usedTargets.has(tLow)) continue;
    usedTargets.add(tLow);
    mappings.push({
      src: clean,
      target,
      sha256: createHash("sha256").update(data).digest("hex"),
    });
  }

  const loaderLabel =
    detectedLoader === "vise"
      ? "VISE"
      : detectedLoader === "scripthook-vi"
      ? "ScriptHook VI"
      : detectedLoader === "vicehook"
      ? "ViceHook"
      : "Universal";

  const isWindowsOnly = peReports.some((p) => p.usesWinRt);

  const manifest: ModManifest = {
    id: cleanSlug,
    name: displayName,
    version: overrides.version ?? "1.0.0",
    author: overrides.author ?? "Community Archive",
    summary:
      overrides.summary ??
      `Auto-imported ${loaderLabel} pack (${mappings.length} files${
        skippedFiles.length > 0 ? `, ${skippedFiles.length} helper/doc files excluded` : ""
      }).`,
    description:
      overrides.description ??
      `Third-party community archive imported and verified by ViceDock. Bundled executables, build scripts, and docs were stripped automatically prior to checksummed staging.`,
    category:
      overrides.category ??
      (peReports.length > 0 ? "hud" : "data-pack"),
    loader: detectedLoader,
    ...(overrides.layers ? { layers: overrides.layers as LayerId[] } : {}),
    gameBuild: overrides.gameBuild ?? "1794606036",
    shviAbi:
      overrides.shviAbi ??
      (detectedLoader === "scripthook-vi" ? "1.10" : "n/a"),
    platforms: overrides.platforms ?? (isWindowsOnly ? ["windows"] : ["windows", "linux-proton"]),
    touchesSave: overrides.touchesSave ?? false,
    ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
    license: overrides.license ?? "Unknown",
    tags:
      overrides.tags ??
      (isWindowsOnly
        ? [detectedLoader, "imported-zip", "windows-only"]
        : [detectedLoader, "imported-zip"]),
    ...(excludedHelpers.length > 0 ? { excludedHelpers } : {}),
    ...(helperTools.length > 0 ? { helperTools } : {}),
    files: mappings,
  };

  const repackMap: Record<string, Uint8Array> = {
    "vicedock.mod.json": Buffer.from(JSON.stringify(manifest, null, 2)),
  };
  for (const [k, v] of keptEntries.entries()) {
    repackMap[k] = v;
  }

  const repackedZip = zipSync(repackMap, { level: 0 });
  const finalReport = vetZipPackage(repackedZip);
  return {
    zipBytes: repackedZip,
    manifest: finalReport.manifest,
    report: finalReport,
    autoGeneratedManifest: true,
    skippedFiles,
    excludedHelpers,
    quarantinedHelperFiles,
  };
}

export function wrapSingleModFileAsZip(
  filename: string,
  fileBytes: Uint8Array,
  overrides: Partial<ModManifest> = {}
): { zipBytes: Uint8Array; manifest: ModManifest } {
  const baseName = filename.replace(/^.*[\\/]/, "");
  const lower = baseName.toLowerCase();
  if (lower.endsWith(".asi") || lower.endsWith(".dll")) {
    return wrapSingleBinaryAsZip(baseName, fileBytes, overrides);
  }
  const manifest = createManifestForSingleModFile(baseName, overrides);
  const sha = createHash("sha256").update(fileBytes).digest("hex");
  manifest.files = manifest.files.map((f) => ({ ...f, sha256: sha }));

  const zipBytes = zipSync({
    "vicedock.mod.json": Buffer.from(JSON.stringify(manifest, null, 2)),
    [baseName]: fileBytes,
  });
  return { zipBytes, manifest };
}

export function extractVerifiedZip(
  zipBytes: Uint8Array,
  destDir: string,
  options?: { allowPeOverride?: boolean }
): PackageVettingReport {
  const report = vetZipPackage(zipBytes);
  const allowBypass =
    Boolean(options?.allowPeOverride) &&
    Boolean(report.manifest) &&
    isOverridablePeRejection(report.findings);
  if (!report.manifest || (report.verdict === "REJECT" && !allowBypass)) {
    return report;
  }

  const entries = unzipSync(
    zipBytes instanceof Buffer ? zipBytes : Buffer.from(zipBytes)
  );
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  for (const [rawName, data] of Object.entries(entries)) {
    if (rawName.endsWith("/") || rawName.endsWith("\\")) continue;
    if (!isSafeRelativePath(rawName)) continue;
    const clean = normalizeRelPath(rawName);
    const outPath = path.resolve(destDir, clean);
    if (!outPath.startsWith(path.resolve(destDir) + path.sep) && outPath !== path.resolve(destDir)) {
      throw new Error(`Refusing unsafe extract target '${clean}'.`);
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, data);
  }

  return report;
}
