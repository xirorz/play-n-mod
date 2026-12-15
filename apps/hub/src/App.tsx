import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSearch,
  Filter,
  Lock,
  PackageCheck,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { HubModRecord, PackageVettingReport } from "./types";
import {
  trustTierLabel,
  verdictBadgeClass,
  VettingReportView,
} from "./components/VettingReportView";

type Tab = "explore" | "upload" | "policy";

const MANAGER_URL = "http://127.0.0.1:4175";

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function App() {
  const [tab, setTab] = useState<Tab>("explore");
  const [mods, setMods] = useState<HubModRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [trust, setTrust] = useState("all");
  const [saveSafeOnly, setSaveSafeOnly] = useState(false);
  const [selectedMod, setSelectedMod] = useState<HubModRecord | null>(null);
  const [installToast, setInstallToast] = useState<string | null>(null);

  // Upload & Vet state
  const [uploadFileName, setUploadFileName] = useState("");
  const [uploadB64, setUploadB64] = useState("");
  const [modName, setModName] = useState("");
  const [modAuthor, setModAuthor] = useState("");
  const [modSummary, setModSummary] = useState("");
  const [modSourceUrl, setModSourceUrl] = useState("");
  const [touchesSave, setTouchesSave] = useState(false);
  const [vetReport, setVetReport] = useState<PackageVettingReport | null>(null);
  const [vetError, setVetError] = useState<string | null>(null);
  const [vetBusy, setVetBusy] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);

  const loadMods = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (category !== "all") params.set("category", category);
      if (trust !== "all") params.set("trust", trust);
      if (saveSafeOnly) params.set("saveSafe", "true");
      const res = await fetch(`/api/mods?${params.toString()}`);
      const data = await res.json();
      setMods(data.mods ?? []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMods();
  }, [category, trust, saveSafeOnly]);

  const installIntoManager = async (mod: HubModRecord) => {
    setInstallToast(`Sending "${mod.manifest.name}" to ViceDock Manager…`);
    try {
      const hubOrigin = window.location.origin.includes("5170")
        ? "http://127.0.0.1:4170"
        : window.location.origin;
      const res = await fetch(`${MANAGER_URL}/api/mods/install-from-hub`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hubUrl: hubOrigin, modId: mod.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Install failed");
      setInstallToast(
        `Installed "${mod.manifest.name}" v${mod.manifest.version} into ViceDock Manager (SHA-256 verified).`
      );
    } catch (err) {
      setInstallToast(
        `Manager offline or returned error (${
          err instanceof Error ? err.message : String(err)
        }) — you can still download the .zip directly.`
      );
    }
    setTimeout(() => setInstallToast(null), 5000);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    setUploadFileName(file.name);
    setUploadB64(bytesToBase64(buf));
    setVetReport(null);
    setVetError(null);
    if (!modName) {
      setModName(file.name.replace(/\.(zip|asi|dll)$/i, ""));
    }
  };

  const runVettingScan = async () => {
    if (!uploadB64) return;
    setVetBusy(true);
    setVetError(null);
    try {
      const res = await fetch("/api/vet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: uploadFileName,
          base64Bytes: uploadB64,
          manifestOverride: {
            name: modName || undefined,
            author: modAuthor || undefined,
            summary: modSummary || undefined,
            sourceUrl: modSourceUrl || undefined,
            touchesSave,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Vetting error");
      setVetReport(data.report);
    } catch (err) {
      setVetError(err instanceof Error ? err.message : String(err));
    } finally {
      setVetBusy(false);
    }
  };

  const publishUpload = async () => {
    if (!uploadB64) return;
    setPublishBusy(true);
    setVetError(null);
    try {
      const res = await fetch("/api/mods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: uploadFileName,
          base64Bytes: uploadB64,
          manifestOverride: {
            name: modName || undefined,
            author: modAuthor || undefined,
            summary: modSummary || undefined,
            sourceUrl: modSourceUrl || undefined,
            touchesSave,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.report) setVetReport(data.report);
        throw new Error(data.error || "Publish failed");
      }
      setInstallToast(`Published "${data.mod.manifest.name}" to ViceDock Hub!`);
      setTab("explore");
      await loadMods();
    } catch (err) {
      setVetError(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Compliance Banner */}
      <div className="border-b border-white/10 bg-[#FF3B7F]/10 px-4 py-1.5 text-center text-xs text-slate-200">
        <span className="font-semibold text-[#FF3B7F]">Original Community Mods Only:</span>{" "}
        Zero copyrighted game assets or proprietary executables are hosted on ViceDock Hub.
      </div>

      {/* Navbar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#090A10]/85 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#FF3B7F] to-[#22D3EE] p-[1px]">
              <div className="w-full h-full rounded-[11px] bg-[#0B0D16] flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-[#FF3B7F]" />
              </div>
            </div>
            <div>
              <div className="font-bold tracking-tight text-white flex items-center gap-2">
                ViceDock <span className="text-[#22D3EE] font-medium">Hub</span>
              </div>
              <div className="text-[11px] text-slate-400">
                Vetted Community Mod Repository • Windows + Linux/Proton
              </div>
            </div>
          </div>

          <nav className="flex items-center gap-1.5">
            {(
              [
                { id: "explore", label: "Explore Mods", icon: PackageCheck },
                { id: "upload", label: "Upload & Vet", icon: Upload },
                { id: "policy", label: "Security Policy", icon: Lock },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`px-3.5 py-2 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition cursor-pointer ${
                  tab === id
                    ? "bg-white/10 text-white border border-white/15"
                    : "text-slate-400 hover:text-white hover:bg-white/5"
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {installToast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md vice-glass rounded-xl px-4 py-3 text-sm text-slate-100 border-[#22D3EE]/40 shadow-2xl flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 text-[#22D3EE] shrink-0" />
          <span>{installToast}</span>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        {tab === "explore" && (
          <div className="space-y-6">
            {/* Hero + Search */}
            <section className="vice-glass rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-[#22D3EE]/15 text-[#22D3EE] border border-[#22D3EE]/30">
                  <Shield className="w-3.5 h-3.5" /> Automated PE32+ & Archive Inspection
                </span>
                <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  Browse Safer, Vetted Community Mods
                </h1>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Every package on ViceDock Hub is statically inspected before listing—verifying{" "}
                  <code className="text-cyan-300 font-mono text-xs">vicedock.mod.json</code> paths,
                  PE32+ imports/exports, packer entropy, and SHA-256 digests, then staged cleanly on
                  game launch.
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loadMods();
                }}
                className="flex gap-2 w-full lg:w-96"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search mods, authors, tags…"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-black/50 border border-white/15 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#22D3EE]"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-[#FF3B7F] hover:bg-[#ff528e] text-white text-sm font-semibold transition cursor-pointer"
                >
                  Search
                </button>
              </form>
            </section>

            {/* Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-400 inline-flex items-center gap-1 mr-1">
                  <Filter className="w-3.5 h-3.5" /> Category:
                </span>
                {[
                  ["all", "All"],
                  ["data-pack", "Data Packs"],
                  ["hud", "HUD"],
                  ["visual", "Visual / Icons"],
                  ["gameplay", "Gameplay"],
                  ["tools", "Tools"],
                ].map(([val, label]) => (
                  <button
                    key={val}
                    onClick={() => setCategory(val)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                      category === val
                        ? "bg-[#22D3EE]/20 text-[#22D3EE] border border-[#22D3EE]/40"
                        : "bg-white/5 text-slate-300 border border-white/10 hover:bg-white/10"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={trust}
                  onChange={(e) => setTrust(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-black/50 border border-white/15 text-xs text-slate-200"
                >
                  <option value="all">All Trust Tiers</option>
                  <option value="data-only">Data-Only</option>
                  <option value="verified-source">Verified Open Source</option>
                  <option value="vetted-binary">Vetted Binary</option>
                </select>

                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveSafeOnly}
                    onChange={(e) => setSaveSafeOnly(e.target.checked)}
                    className="accent-[#22D3EE] rounded"
                  />
                  Save-Safe Only
                </label>
              </div>
            </div>

            {/* Mod Grid */}
            {loading ? (
              <div className="text-sm text-slate-400 py-12 text-center">
                Loading vetted catalog…
              </div>
            ) : mods.length === 0 ? (
              <div className="vice-glass rounded-2xl p-10 text-center text-slate-400 text-sm">
                No mods match your current filters.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-2 gap-4">
                {mods.map((mod) => {
                  const tier = trustTierLabel(mod.trustTier);
                  return (
                    <article
                      key={mod.id}
                      className="vice-glass vice-glass-hover rounded-2xl p-5 flex flex-col justify-between gap-4 transition"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h2 className="text-lg font-semibold text-white">
                              {mod.manifest.name}
                            </h2>
                            <div className="text-xs text-slate-400 mt-0.5">
                              by <span className="text-slate-200">{mod.manifest.author}</span>{" "}
                              • v{mod.manifest.version} • Build {mod.manifest.gameBuild} • ABI{" "}
                              {mod.manifest.shviAbi}
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border shrink-0 ${verdictBadgeClass(
                              mod.verdict
                            )}`}
                          >
                            {mod.verdict}
                          </span>
                        </div>

                        <p className="text-sm text-slate-300 leading-relaxed">
                          {mod.manifest.summary}
                        </p>

                        <div className="flex flex-wrap gap-1.5">
                          <span
                            className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${tier.cls}`}
                          >
                            {tier.label}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${
                              mod.manifest.touchesSave
                                ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                : "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                            }`}
                          >
                            {mod.manifest.touchesSave ? "Modifies Save" : "Save-Safe"}
                          </span>
                          {mod.manifest.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 text-[11px] rounded-md bg-white/5 text-slate-400 border border-white/10 font-mono"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-slate-400 font-mono">
                          {mod.downloads.toLocaleString()} installs •{" "}
                          {mod.packageSha256.slice(0, 10)}…
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedMod(mod)}
                            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <FileSearch className="w-3.5 h-3.5 text-[#22D3EE]" />
                            Inspect Report
                          </button>
                          <button
                            type="button"
                            onClick={() => installIntoManager(mod)}
                            className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#FF3B7F] to-[#e11d64] hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Install in ViceDock
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "upload" && (
          <div className="max-w-4xl mx-auto space-y-6">
            <section className="vice-glass rounded-2xl p-6 space-y-5">
              <div>
                <h1 className="text-2xl font-bold text-white">
                  Upload & Automated Security Vetter
                </h1>
                <p className="text-sm text-slate-300 mt-1">
                  Drop a packaged <code className="font-mono text-cyan-300">.zip</code>{" "}
                  (with <code className="font-mono text-cyan-300">vicedock.mod.json</code>) or
                  a standalone <code className="font-mono text-cyan-300">.asi</code> plugin to
                  run static PE32+ analysis and path validation. Packages rated{" "}
                  <span className="text-rose-400 font-semibold">REJECT</span> are blocked from
                  publishing.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="sm:col-span-2 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-white/15 hover:border-[#22D3EE]/50 bg-black/30 p-6 cursor-pointer transition">
                  <Upload className="w-7 h-7 text-[#22D3EE] mb-2" />
                  <span className="text-sm font-medium text-white">
                    {uploadFileName
                      ? `Selected: ${uploadFileName}`
                      : "Choose a .zip package or .asi plugin"}
                  </span>
                  <span className="text-xs text-slate-400 mt-1">
                    Max 50 MB uncompressed • Disallowed: .exe, .bat, .ps1, .vbs
                  </span>
                  <input
                    type="file"
                    accept=".zip,.asi,.dll"
                    onChange={handleFilePick}
                    className="hidden"
                  />
                </label>

                <input
                  value={modName}
                  onChange={(e) => setModName(e.target.value)}
                  placeholder="Mod Display Name (for standalone .asi)"
                  className="px-3.5 py-2 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder:text-slate-500"
                />
                <input
                  value={modAuthor}
                  onChange={(e) => setModAuthor(e.target.value)}
                  placeholder="Author"
                  className="px-3.5 py-2 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder:text-slate-500"
                />
                <input
                  value={modSummary}
                  onChange={(e) => setModSummary(e.target.value)}
                  placeholder="Short one-line summary"
                  className="px-3.5 py-2 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder:text-slate-500"
                />
                <input
                  value={modSourceUrl}
                  onChange={(e) => setModSourceUrl(e.target.value)}
                  placeholder="Source repository (optional https://github.com/...)"
                  className="px-3.5 py-2 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder:text-slate-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={touchesSave}
                    onChange={(e) => setTouchesSave(e.target.checked)}
                    className="accent-[#FF3B7F]"
                  />
                  This mod modifies player save state (triggers automatic pre-launch backup)
                </label>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={!uploadB64 || vetBusy}
                    onClick={runVettingScan}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-sm font-semibold text-white inline-flex items-center gap-2 transition cursor-pointer"
                  >
                    <FileSearch className="w-4 h-4 text-[#22D3EE]" />
                    {vetBusy ? "Scanning…" : "Run Security Scan"}
                  </button>
                  <button
                    type="button"
                    disabled={
                      !uploadB64 ||
                      publishBusy ||
                      (vetReport !== null && vetReport.verdict === "REJECT")
                    }
                    onClick={publishUpload}
                    className="px-4 py-2 rounded-xl bg-[#FF3B7F] hover:bg-[#ff528e] disabled:opacity-40 text-sm font-semibold text-white inline-flex items-center gap-2 transition cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {publishBusy ? "Publishing…" : "Publish to Hub"}
                  </button>
                </div>
              </div>

              {vetError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 p-3 text-sm text-rose-200 flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 shrink-0 text-rose-400" />
                  {vetError}
                </div>
              )}
            </section>

            {vetReport && (
              <section className="vice-glass rounded-2xl p-6">
                <h2 className="text-lg font-bold text-white mb-4">
                  Live Static Vetting Output
                </h2>
                <VettingReportView report={vetReport} />
              </section>
            )}
          </div>
        )}

        {tab === "policy" && (
          <section className="max-w-4xl mx-auto vice-glass rounded-2xl p-6 sm:p-8 space-y-5">
            <h1 className="text-2xl font-bold text-white">
              ViceDock Hosting & Security Policy
            </h1>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm text-slate-300">
              <div className="rounded-xl bg-black/30 border border-white/10 p-4 space-y-2">
                <h3 className="font-semibold text-white">1. Zero Game Assets</h3>
                <p className="text-xs leading-relaxed text-slate-400">
                  ViceDock strictly prohibits game executables, `.rpf` archives, extracted
                  textures/audio, or copyrighted assets. Only original community mods, configs,
                  and data packs are permitted.
                </p>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/10 p-4 space-y-2">
                <h3 className="font-semibold text-white">2. Allowlisted Install Roots</h3>
                <p className="text-xs leading-relaxed text-slate-400">
                  Archives cannot write outside <code className="text-cyan-300">shvi/plugins/</code>,{" "}
                  <code className="text-cyan-300">shvi/images/</code>,{" "}
                  <code className="text-cyan-300">shvi/lang/</code>,{" "}
                  <code className="text-cyan-300">shvi/natives/</code>, or{" "}
                  <code className="text-cyan-300">larp/mods/</code>. Any traversal or `.exe`/script
                  entry is auto-rejected.
                </p>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/10 p-4 space-y-2">
                <h3 className="font-semibold text-white">3. PE32+ Static Inspection</h3>
                <p className="text-xs leading-relaxed text-slate-400">
                  Every <code className="text-cyan-300">.asi</code> /{" "}
                  <code className="text-cyan-300">.dll</code> is parsed for exports, imported
                  Windows DLLs/APIs, UPX/VMProtect packer sections, section entropy, and known
                  exfiltration signatures (Discord/Telegram webhooks, credential paths).
                </p>
              </div>
              <div className="rounded-xl bg-black/30 border border-white/10 p-4 space-y-2">
                <h3 className="font-semibold text-white">4. Best-Effort Disclaimer</h3>
                <p className="text-xs leading-relaxed text-slate-400">
                  Static analysis lowers risk and provides full transparency into what a binary
                  imports, but compiled code always carries risk. Prefer Data-Only or Verified
                  Open-Source mods and keep automatic save backups enabled.
                </p>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Detail Modal */}
      {selectedMod && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="vice-glass rounded-2xl max-w-4xl w-full max-h-[88vh] flex flex-col border border-white/15 shadow-2xl">
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">
                  {selectedMod.manifest.name}{" "}
                  <span className="text-sm font-normal text-slate-400">
                    v{selectedMod.manifest.version}
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {selectedMod.manifest.description}
                </p>
              </div>
              <button
                onClick={() => setSelectedMod(null)}
                className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto">
              <VettingReportView report={selectedMod.vettingReport} />
            </div>
            <div className="px-6 py-4 border-t border-white/10 flex items-center justify-between gap-3">
              <a
                href={`/api/mods/${selectedMod.id}/download`}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-2"
              >
                <Download className="w-4 h-4" /> Download Verified .zip
              </a>
              <button
                type="button"
                onClick={() => installIntoManager(selectedMod)}
                className="px-4 py-2 rounded-xl bg-[#FF3B7F] hover:bg-[#ff528e] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <PackageCheck className="w-4 h-4" /> Install in ViceDock Manager
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
