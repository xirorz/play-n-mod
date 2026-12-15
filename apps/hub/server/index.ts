import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  ModManifest,
  PackageVettingReport,
  TrustTier,
  VettingVerdict,
  vetZipPackage,
  wrapSingleBinaryAsZip,
} from "@vicedock/core";
import { createSeedPackages } from "./seed.js";

export interface HubModRecord {
  id: string;
  manifest: ModManifest;
  verdict: VettingVerdict;
  trustTier: TrustTier;
  riskScore: number;
  packageSha256: string;
  packageSizeBytes: number;
  downloads: number;
  publishedAt: string;
  vettingReport: PackageVettingReport;
}

const PORT = Number(process.env.VICEDOCK_HUB_PORT ?? 4170);
const DATA_DIR =
  process.env.VICEDOCK_HUB_DATA_DIR ||
  path.resolve(import.meta.dirname, "../../../data/hub");
const PACKAGES_DIR = path.join(DATA_DIR, "packages");
const CATALOG_PATH = path.join(DATA_DIR, "catalog.json");
const DIST_DIR = path.resolve(import.meta.dirname, "../dist");

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

function loadOrSeedCatalog(): HubModRecord[] {
  fs.mkdirSync(PACKAGES_DIR, { recursive: true });
  const seeded = createSeedPackages();
  let existing: HubModRecord[] = [];
  if (fs.existsSync(CATALOG_PATH)) {
    existing = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8")) as HubModRecord[];
  }

  const existingIds = new Set(existing.map((r) => r.id));
  const records: HubModRecord[] = [...existing];
  let added = false;
  for (const s of seeded) {
    if (existingIds.has(s.manifest.id)) continue;
    const pkgPath = path.join(PACKAGES_DIR, `${s.manifest.id}.zip`);
    fs.writeFileSync(pkgPath, s.zipBytes);
    records.push({
      id: s.manifest.id,
      manifest: s.manifest,
      verdict: s.report.verdict,
      trustTier: s.report.trustTier,
      riskScore: s.report.riskScore,
      packageSha256: s.report.packageSha256,
      packageSizeBytes: s.report.packageSizeBytes,
      downloads: s.downloads,
      publishedAt: new Date("2026-12-14T10:00:00Z").toISOString(),
      vettingReport: s.report,
    });
    added = true;
  }
  if (added || !fs.existsSync(CATALOG_PATH)) {
    writeJsonAtomic(CATALOG_PATH, records);
  }
  return records;
}

let catalog: HubModRecord[] = loadOrSeedCatalog();

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown
): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 25 * 1024 * 1024) {
      throw new Error("Request body too large (max 25 MB).");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function vetUploadedPayload(body: Record<string, unknown>): {
  zipBytes: Uint8Array;
  report: PackageVettingReport;
} {
  const filename = String(body.filename ?? "upload.zip");
  const base64Bytes = String(body.base64Bytes ?? "");
  if (!base64Bytes) {
    throw new Error("Missing 'base64Bytes' upload payload.");
  }
  const rawBytes = Buffer.from(base64Bytes, "base64");
  const lower = filename.toLowerCase();
  const overrides = (body.manifestOverride ?? {}) as Partial<ModManifest>;

  if (lower.endsWith(".asi") || lower.endsWith(".dll")) {
    const { zipBytes } = wrapSingleBinaryAsZip(filename, rawBytes, overrides);
    return { zipBytes, report: vetZipPackage(zipBytes) };
  }

  return { zipBytes: rawBytes, report: vetZipPackage(rawBytes) };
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

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const p = url.pathname;

  try {
    if (req.method === "GET" && p === "/api/health") {
      sendJson(res, 200, { ok: true, service: "vicedock-hub", modCount: catalog.length });
      return;
    }

    if (req.method === "GET" && p === "/api/mods") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const cat = url.searchParams.get("category") ?? "";
      const trust = url.searchParams.get("trust") ?? "";
      const saveSafe = url.searchParams.get("saveSafe") === "true";

      const filtered = catalog.filter((m) => {
        if (cat && cat !== "all" && m.manifest.category !== cat) return false;
        if (trust && trust !== "all" && m.trustTier !== trust) return false;
        if (saveSafe && m.manifest.touchesSave) return false;
        if (q) {
          const hay = `${m.manifest.id} ${m.manifest.name} ${m.manifest.author} ${m.manifest.summary} ${m.manifest.tags.join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      sendJson(res, 200, { mods: filtered });
      return;
    }

    const modMatch = p.match(/^\/api\/mods\/([a-z0-9-_]+)$/);
    if (req.method === "GET" && modMatch) {
      const item = catalog.find((m) => m.id === modMatch[1]);
      if (!item) {
        sendJson(res, 404, { error: "Mod not found." });
        return;
      }
      sendJson(res, 200, { mod: item });
      return;
    }

    const dlMatch = p.match(/^\/api\/mods\/([a-z0-9-_]+)\/download$/);
    if (req.method === "GET" && dlMatch) {
      const item = catalog.find((m) => m.id === dlMatch[1]);
      if (!item) {
        sendJson(res, 404, { error: "Mod not found." });
        return;
      }
      const pkgPath = path.join(PACKAGES_DIR, `${item.id}.zip`);
      if (!fs.existsSync(pkgPath)) {
        sendJson(res, 404, { error: "Package file missing on server." });
        return;
      }
      item.downloads++;
      writeJsonAtomic(CATALOG_PATH, catalog);
      const bytes = fs.readFileSync(pkgPath);
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${item.id}-${item.manifest.version}.zip"`,
        "X-ViceDock-SHA256": item.packageSha256,
        "Access-Control-Allow-Origin": "*",
      });
      res.end(bytes);
      return;
    }

    if (req.method === "POST" && p === "/api/vet") {
      const body = await readJsonBody(req);
      const { report } = vetUploadedPayload(body);
      sendJson(res, 200, { report });
      return;
    }

    if (req.method === "POST" && p === "/api/mods") {
      const body = await readJsonBody(req);
      const { zipBytes, report } = vetUploadedPayload(body);

      if (!report.manifest) {
        sendJson(res, 422, {
          error: "Missing or invalid vicedock.mod.json manifest.",
          report,
        });
        return;
      }
      if (report.verdict === "REJECT") {
        sendJson(res, 422, {
          error: "Upload blocked by ViceDock security vetter (verdict: REJECT).",
          report,
        });
        return;
      }

      const id = report.manifest.id;
      const pkgPath = path.join(PACKAGES_DIR, `${id}.zip`);
      const tmpPkg = `${pkgPath}.tmp-${process.pid}`;
      fs.writeFileSync(tmpPkg, zipBytes);
      fs.renameSync(tmpPkg, pkgPath);

      const record: HubModRecord = {
        id,
        manifest: report.manifest,
        verdict: report.verdict,
        trustTier: report.trustTier,
        riskScore: report.riskScore,
        packageSha256: report.packageSha256,
        packageSizeBytes: report.packageSizeBytes,
        downloads: 0,
        publishedAt: new Date().toISOString(),
        vettingReport: report,
      };
      catalog = [record, ...catalog.filter((m) => m.id !== id)];
      writeJsonAtomic(CATALOG_PATH, catalog);
      sendJson(res, 201, { mod: record });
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

server.listen(PORT, "127.0.0.1", () => {
  console.log(`ViceDock Hub listening at http://127.0.0.1:${PORT}`);
});
