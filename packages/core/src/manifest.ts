import { LAYER_IDS, LayerId, LoaderKind } from "./layers.js";

export type ModCategory =
  | "gameplay"
  | "hud"
  | "tools"
  | "core"
  | "data-pack"
  | "visual";

export type ModPlatform = "windows" | "linux-proton";

export interface ModFileMapping {
  src: string;
  target: string;
  sha256?: string;
}

export interface ModHelperTool {
  name: string;
  relPath: string;
  sha256: string;
  companionFiles?: string[];
}

export interface ModManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  summary: string;
  description: string;
  category: ModCategory;
  loader?: LoaderKind;
  layers?: LayerId[];
  gameBuild: string;
  shviAbi: string;
  platforms: ModPlatform[];
  touchesSave: boolean;
  sourceUrl?: string;
  license: string;
  tags: string[];
  excludedHelpers?: string[];
  helperTools?: ModHelperTool[];
  files: ModFileMapping[];
}

export const ALLOWED_TARGET_PREFIXES = [
  "mods/",
  "vise/plugins/",
  "vise/scripts/",
  "vise/",
  "shvi/plugins/",
  "shvi/images/",
  "shvi/lang/",
  "shvi/natives/",
  "shvi/shvi_core.dll",
  "shvi/ScriptHookVI.dll",
  "larp/mods/",
  "larp/bin/shader-replace/",
] as const;

export const ALLOWED_LOADERS: readonly LoaderKind[] = [
  "scripthook-vi",
  "vicehook",
  "vise",
  "universal",
];

export const ALLOWED_CATEGORIES: readonly ModCategory[] = [
  "gameplay",
  "hud",
  "tools",
  "core",
  "data-pack",
  "visual",
];

export const ALLOWED_PLATFORMS: readonly ModPlatform[] = [
  "windows",
  "linux-proton",
];

const SLUG_RE = /^[a-z0-9][a-z0-9-_]{1,48}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;

export function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function isSafeRelativePath(raw: string): boolean {
  if (!raw || typeof raw !== "string") return false;
  if (/[\x00-\x1f]/.test(raw)) return false;
  const p = normalizeRelPath(raw);
  if (!p || p.startsWith("/") || p.endsWith("/")) return false;
  if (/^[a-zA-Z]:/.test(p)) return false;
  const parts = p.split("/");
  return parts.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

export function isAllowedTargetPath(rawTarget: string): boolean {
  if (!isSafeRelativePath(rawTarget)) return false;
  const normalized = normalizeRelPath(rawTarget);
  return ALLOWED_TARGET_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export interface ManifestValidationResult {
  valid: boolean;
  errors: string[];
  manifest?: ModManifest;
}

export function validateManifest(input: unknown): ManifestValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, errors: ["Manifest must be a JSON object."] };
  }

  const obj = input as Record<string, unknown>;

  const reqStr = (key: string, min = 1, max = 200): string => {
    const v = obj[key];
    if (typeof v !== "string" || v.trim().length < min || v.trim().length > max) {
      errors.push(`Field '${key}' must be a string (${min}..${max} chars).`);
      return "";
    }
    return v.trim();
  };

  const id = reqStr("id", 2, 49);
  if (id && !SLUG_RE.test(id)) {
    errors.push("Field 'id' must match ^[a-z0-9][a-z0-9-_]{1,48}$.");
  }

  const name = reqStr("name", 2, 80);
  const version = reqStr("version", 5, 32);
  if (version && !SEMVER_RE.test(version)) {
    errors.push("Field 'version' must follow semver (e.g. 1.0.0).");
  }

  const author = reqStr("author", 2, 60);
  const summary = reqStr("summary", 4, 180);
  const description =
    typeof obj.description === "string" && obj.description.trim().length > 0
      ? obj.description.trim().slice(0, 4000)
      : summary;

  const category = obj.category as ModCategory;
  if (!ALLOWED_CATEGORIES.includes(category)) {
    errors.push(
      `Field 'category' must be one of: ${ALLOWED_CATEGORIES.join(", ")}.`
    );
  }

  const loaderRaw = obj.loader;
  let loader: LoaderKind | undefined;
  if (loaderRaw !== undefined && loaderRaw !== "") {
    if (!ALLOWED_LOADERS.includes(loaderRaw as LoaderKind)) {
      errors.push(`Field 'loader' must be one of: ${ALLOWED_LOADERS.join(", ")}.`);
    } else {
      loader = loaderRaw as LoaderKind;
    }
  }

  const layers = Array.isArray(obj.layers)
    ? obj.layers.filter((l): l is LayerId =>
        LAYER_IDS.includes(l as LayerId)
      )
    : undefined;

  const gameBuild = reqStr("gameBuild", 3, 32);
  let shviAbi =
    typeof obj.shviAbi === "string" ? obj.shviAbi.trim() : "";
  if (!shviAbi) {
    if (loader === "vicehook" || loader === "vise" || loader === "universal") {
      shviAbi = "n/a";
    } else {
      errors.push("Field 'shviAbi' must be a string (3..16 chars).");
    }
  } else if (shviAbi.length < 3 || shviAbi.length > 16) {
    errors.push("Field 'shviAbi' must be a string (3..16 chars).");
  }

  const platformsRaw = Array.isArray(obj.platforms) ? obj.platforms : [];
  const platforms = platformsRaw.filter((p): p is ModPlatform =>
    ALLOWED_PLATFORMS.includes(p as ModPlatform)
  );
  if (platforms.length === 0) {
    errors.push("Field 'platforms' must include 'windows' and/or 'linux-proton'.");
  }

  if (typeof obj.touchesSave !== "boolean") {
    errors.push("Field 'touchesSave' must be a boolean.");
  }

  let sourceUrl: string | undefined;
  if (obj.sourceUrl !== undefined && obj.sourceUrl !== "") {
    if (typeof obj.sourceUrl !== "string" || !obj.sourceUrl.startsWith("https://")) {
      errors.push("Optional field 'sourceUrl' must be an https:// URL.");
    } else {
      sourceUrl = obj.sourceUrl.trim();
    }
  }

  const license = reqStr("license", 2, 48);
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        .map((t) => t.trim().toLowerCase())
        .slice(0, 12)
    : [];

  const excludedHelpers = Array.isArray(obj.excludedHelpers)
    ? obj.excludedHelpers
        .filter(
          (x): x is string =>
            typeof x === "string" &&
            x.trim().length > 0 &&
            isSafeRelativePath(x.trim())
        )
        .map((x) => normalizeRelPath(x.trim()))
        .slice(0, 20)
    : [];

  const helperTools: ModHelperTool[] = [];
  if (obj.helperTools !== undefined) {
    if (!Array.isArray(obj.helperTools)) {
      errors.push("Optional field 'helperTools' must be an array.");
    } else {
      for (let i = 0; i < Math.min(obj.helperTools.length, 20); i++) {
        const row = obj.helperTools[i] as Record<string, unknown> | null;
        if (!row || typeof row !== "object") {
          errors.push(`helperTools[${i}] must be an object.`);
          continue;
        }
        const name = typeof row.name === "string" ? row.name.trim() : "";
        const relPath =
          typeof row.relPath === "string" ? normalizeRelPath(row.relPath.trim()) : "";
        const sha256 = typeof row.sha256 === "string" ? row.sha256.trim().toLowerCase() : "";
        if (!name || name.length > 80) {
          errors.push(`helperTools[${i}].name must be 1..80 chars.`);
        }
        if (!isSafeRelativePath(relPath) || !relPath.toLowerCase().endsWith(".exe")) {
          errors.push(`helperTools[${i}].relPath must be a safe relative .exe path.`);
        }
        if (!SHA256_RE.test(sha256)) {
          errors.push(`helperTools[${i}].sha256 must be a 64-char hex digest.`);
        }
        const companionFiles = Array.isArray(row.companionFiles)
          ? row.companionFiles
              .filter(
                (c): c is string =>
                  typeof c === "string" &&
                  c.trim().length > 0 &&
                  isSafeRelativePath(c.trim())
              )
              .map((c) => normalizeRelPath(c.trim()))
              .slice(0, 30)
          : undefined;
        helperTools.push({
          name,
          relPath,
          sha256,
          ...(companionFiles && companionFiles.length > 0 ? { companionFiles } : {}),
        });
      }
    }
  }

  const filesRaw = Array.isArray(obj.files) ? obj.files : [];
  if (filesRaw.length === 0) {
    errors.push("Field 'files' must contain at least one src -> target mapping.");
  }

  const files: ModFileMapping[] = [];
  const seenTargets = new Set<string>();
  for (let i = 0; i < filesRaw.length; i++) {
    const row = filesRaw[i] as Record<string, unknown> | null;
    if (!row || typeof row !== "object") {
      errors.push(`files[${i}] must be an object.`);
      continue;
    }
    const src = typeof row.src === "string" ? normalizeRelPath(row.src) : "";
    const target =
      typeof row.target === "string" ? normalizeRelPath(row.target) : "";
    if (!isSafeRelativePath(src)) {
      errors.push(`files[${i}].src ('${String(row.src)}') is not a safe relative path.`);
    }
    if (!isAllowedTargetPath(target)) {
      errors.push(
        `files[${i}].target ('${String(row.target)}') must start with an allowed directory (${ALLOWED_TARGET_PREFIXES.join(", ")}).`
      );
    }
    if (seenTargets.has(target.toLowerCase())) {
      errors.push(`Duplicate target path '${target}' in manifest.`);
    }
    seenTargets.add(target.toLowerCase());

    let sha256: string | undefined;
    if (row.sha256 !== undefined && row.sha256 !== "") {
      if (typeof row.sha256 !== "string" || !SHA256_RE.test(row.sha256)) {
        errors.push(`files[${i}].sha256 must be a 64-char hex digest.`);
      } else {
        sha256 = row.sha256.toLowerCase();
      }
    }
    files.push({ src, target, ...(sha256 ? { sha256 } : {}) });
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    manifest: {
      id,
      name,
      version,
      author,
      summary,
      description,
      category,
      ...(loader ? { loader } : {}),
      ...(layers && layers.length > 0 ? { layers } : {}),
      gameBuild,
      shviAbi,
      platforms,
      touchesSave: Boolean(obj.touchesSave),
      ...(sourceUrl ? { sourceUrl } : {}),
      license,
      tags,
      ...(excludedHelpers.length > 0 ? { excludedHelpers } : {}),
      ...(helperTools.length > 0 ? { helperTools } : {}),
      files,
    },
  };
}

export function createManifestForSingleModFile(
  filename: string,
  overrides: Partial<ModManifest> = {}
): ModManifest {
  const baseName = filename.replace(/^.*[\\/]/, "");
  const lower = baseName.toLowerCase();
  const slug =
    baseName
      .replace(/\.(asi|dll|luau|lua|ini|json)$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "") || "community-mod";

  if (lower === "vicehook.dll") {
    return {
      id: overrides.id ?? "vicehook-core",
      name: overrides.name ?? "ViceHook Loader (ViceHook.dll)",
      version: overrides.version ?? "1.0.0",
      author: overrides.author ?? "Community",
      summary:
        overrides.summary ??
        "Core ViceHook script hook & .asi/.lua loader (kept protected across mod toggles).",
      description:
        overrides.description ??
        "ViceHook core loader DLL staged to the active layer mods/ directory alongside .asi plugins.",
      category: overrides.category ?? "core",
      loader: overrides.loader ?? "vicehook",
      gameBuild: overrides.gameBuild ?? "1794606036",
      shviAbi: overrides.shviAbi ?? "n/a",
      platforms: overrides.platforms ?? ["windows", "linux-proton"],
      touchesSave: overrides.touchesSave ?? false,
      ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
      license: overrides.license ?? "MIT",
      tags: overrides.tags ?? ["core-loader", "vicehook"],
      files: overrides.files ?? [{ src: baseName, target: `mods/${baseName}` }],
    };
  }

  if (lower === "scripthookvi.dll" || lower === "shvi_core.dll") {
    const isShviModsDll = lower === "scripthookvi.dll";
    return {
      id: overrides.id ?? slug.slice(0, 48),
      name: overrides.name ?? (isShviModsDll ? "ScriptHook VI Loader" : "ScriptHook VI Core"),
      version: overrides.version ?? "1.10.0",
      author: overrides.author ?? "OpenSHVI",
      summary:
        overrides.summary ??
        `ScriptHook VI core loader (${baseName}).`,
      description:
        overrides.description ??
        `Core ScriptHook VI runtime (${baseName}) protected from accidental script-toggle purges.`,
      category: overrides.category ?? "core",
      loader: overrides.loader ?? "scripthook-vi",
      gameBuild: overrides.gameBuild ?? "1794606036",
      shviAbi: overrides.shviAbi ?? "1.10",
      platforms: overrides.platforms ?? ["windows", "linux-proton"],
      touchesSave: overrides.touchesSave ?? false,
      ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
      license: overrides.license ?? "MIT",
      tags: overrides.tags ?? ["core-loader", "shvi"],
      files: overrides.files ?? [
        {
          src: baseName,
          target: isShviModsDll ? `mods/${baseName}` : "shvi/shvi_core.dll",
        },
      ],
    };
  }

  if (lower === "vise_core.dll") {
    return {
      id: overrides.id ?? "vise-core",
      name: overrides.name ?? "VISE Core Loader (vise_core.dll)",
      version: overrides.version ?? "0.5.0",
      author: overrides.author ?? "Community",
      summary: overrides.summary ?? "Core VISE plugin & Luau loader runtime.",
      description:
        overrides.description ??
        "Core VISE runtime DLL staged to the runner root and protected from script-toggle purges.",
      category: overrides.category ?? "core",
      loader: overrides.loader ?? "vise",
      gameBuild: overrides.gameBuild ?? "1794606036",
      shviAbi: overrides.shviAbi ?? "n/a",
      platforms: overrides.platforms ?? ["windows", "linux-proton"],
      touchesSave: overrides.touchesSave ?? false,
      ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
      license: overrides.license ?? "MIT",
      tags: overrides.tags ?? ["core-loader", "vise"],
      files: overrides.files ?? [{ src: baseName, target: `vise/${baseName}` }],
    };
  }

  if (lower.endsWith(".luau")) {
    return {
      id: overrides.id ?? slug.slice(0, 48),
      name: overrides.name ?? baseName.replace(/\.luau$/i, ""),
      version: overrides.version ?? "1.0.0",
      author: overrides.author ?? "Community Creator",
      summary: overrides.summary ?? `VISE Luau script mod (${baseName}).`,
      description:
        overrides.description ??
        `Luau script packaged by ViceDock for VISE's scripts/ directory.`,
      category: overrides.category ?? "gameplay",
      loader: overrides.loader ?? "vise",
      gameBuild: overrides.gameBuild ?? "1794606036",
      shviAbi: overrides.shviAbi ?? "n/a",
      platforms: overrides.platforms ?? ["windows", "linux-proton"],
      touchesSave: overrides.touchesSave ?? false,
      ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
      license: overrides.license ?? "MIT",
      tags: overrides.tags ?? ["luau", "vise"],
      files: overrides.files ?? [{ src: baseName, target: `vise/scripts/${baseName}` }],
    };
  }

  if (lower.endsWith(".lua")) {
    return {
      id: overrides.id ?? slug.slice(0, 48),
      name: overrides.name ?? baseName.replace(/\.lua$/i, ""),
      version: overrides.version ?? "1.0.0",
      author: overrides.author ?? "Community Creator",
      summary: overrides.summary ?? `ViceHook Lua script mod (${baseName}).`,
      description:
        overrides.description ??
        `Lua script packaged by ViceDock for ViceHook's scripts/<mod>/main.lua layout.`,
      category: overrides.category ?? "gameplay",
      loader: overrides.loader ?? "vicehook",
      gameBuild: overrides.gameBuild ?? "1794606036",
      shviAbi: overrides.shviAbi ?? "n/a",
      platforms: overrides.platforms ?? ["windows", "linux-proton"],
      touchesSave: overrides.touchesSave ?? false,
      ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
      license: overrides.license ?? "MIT",
      tags: overrides.tags ?? ["lua", "vicehook"],
      files: overrides.files ?? [
        { src: baseName, target: `mods/scripts/${slug}/main.lua` },
      ],
    };
  }

  if (lower.endsWith(".ini") || lower.endsWith(".json")) {
    return {
      id: overrides.id ?? slug.slice(0, 48),
      name: overrides.name ?? baseName,
      version: overrides.version ?? "1.0.0",
      author: overrides.author ?? "Community Creator",
      summary: overrides.summary ?? `Layer config/data file (${baseName}).`,
      description:
        overrides.description ??
        `Configuration/preset file staged into the active layer mods directory.`,
      category: overrides.category ?? "data-pack",
      loader: overrides.loader ?? "universal",
      gameBuild: overrides.gameBuild ?? "1794606036",
      shviAbi: overrides.shviAbi ?? "n/a",
      platforms: overrides.platforms ?? ["windows", "linux-proton"],
      touchesSave: overrides.touchesSave ?? false,
      ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
      license: overrides.license ?? "MIT",
      tags: overrides.tags ?? ["config", "data-only"],
      files: overrides.files ?? [{ src: baseName, target: `mods/${baseName}` }],
    };
  }

  const loader = overrides.loader ?? "scripthook-vi";
  const targetPath =
    loader === "vise"
      ? `vise/plugins/${baseName}`
      : loader === "vicehook" || lower.endsWith(".dll")
      ? `mods/${baseName}`
      : `shvi/plugins/${baseName}`;

  const loaderLabel =
    loader === "vise" ? "VISE" : loader === "vicehook" ? "ViceHook" : "SHVI";

  return {
    id: overrides.id ?? slug.slice(0, 48),
    name: overrides.name ?? baseName.replace(/\.(asi|dll)$/i, ""),
    version: overrides.version ?? "1.0.0",
    author: overrides.author ?? "Community Creator",
    summary:
      overrides.summary ??
      `Standalone ${loaderLabel} plugin (${baseName}).`,
    description:
      overrides.description ??
      `Packaged by ViceDock for ${baseName}. Static PE imports and exports are verified prior to staging.`,
    category: overrides.category ?? "tools",
    loader,
    gameBuild: overrides.gameBuild ?? "1794606036",
    shviAbi:
      overrides.shviAbi ??
      (loader === "vicehook" || loader === "vise" ? "n/a" : "1.10"),
    platforms: overrides.platforms ?? ["windows", "linux-proton"],
    touchesSave: overrides.touchesSave ?? false,
    ...(overrides.sourceUrl ? { sourceUrl: overrides.sourceUrl } : {}),
    license: overrides.license ?? "MIT",
    tags: overrides.tags ?? [loader === "scripthook-vi" ? "plugin" : loader],
    files: overrides.files ?? [
      {
        src: baseName,
        target: targetPath,
      },
    ],
  };
}

export function createManifestForSingleBinary(
  filename: string,
  overrides: Partial<ModManifest> = {}
): ModManifest {
  return createManifestForSingleModFile(filename, overrides);
}
