import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  Cpu,
  FileCode2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { PackageVettingReport, VettingVerdict } from "../types";

export function verdictBadgeClass(v: VettingVerdict): string {
  if (v === "PASS") {
    return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
  }
  if (v === "REVIEW") {
    return "bg-amber-500/15 text-amber-300 border-amber-500/35";
  }
  return "bg-rose-500/15 text-rose-300 border-rose-500/40";
}

export function trustTierLabel(tier: string): {
  label: string;
  cls: string;
} {
  if (tier === "data-only") {
    return {
      label: "Data-Only (Zero Code)",
      cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    };
  }
  if (tier === "verified-source") {
    return {
      label: "Verified Open Source",
      cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    };
  }
  return {
    label: "Vetted Binary (.asi/.dll)",
    cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  };
}

export function VettingReportView({ report }: { report: PackageVettingReport }) {
  const [copied, setCopied] = useState(false);

  const copySha = async () => {
    try {
      await navigator.clipboard.writeText(report.packageSha256);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-5">
      {/* Verdict Summary Banner */}
      <div className="rounded-xl border border-white/10 bg-black/40 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {report.verdict === "PASS" ? (
            <ShieldCheck className="w-7 h-7 text-emerald-400 shrink-0" />
          ) : report.verdict === "REVIEW" ? (
            <AlertTriangle className="w-7 h-7 text-amber-400 shrink-0" />
          ) : (
            <ShieldAlert className="w-7 h-7 text-rose-400 shrink-0" />
          )}
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${verdictBadgeClass(
                  report.verdict
                )}`}
              >
                {report.verdict}
              </span>
              <span className="text-sm font-medium text-slate-200">
                Risk Score: {report.riskScore}/100
              </span>
              <span className="text-xs text-slate-400">
                • {report.binaryCount} binary(s), {report.files.length} file(s)
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-slate-400 font-mono">
              <span>SHA-256: {report.packageSha256.slice(0, 24)}…</span>
              <button
                type="button"
                onClick={copySha}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-slate-300 transition"
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" /> Copy Full
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
        <div className="w-40">
          <div className="flex justify-between text-[11px] text-slate-400 mb-1">
            <span>Static Risk</span>
            <span>{report.riskScore}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all ${
                report.riskScore >= 60
                  ? "bg-rose-500"
                  : report.riskScore >= 25
                  ? "bg-amber-400"
                  : "bg-emerald-400"
              }`}
              style={{ width: `${Math.max(4, report.riskScore)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Findings */}
      <div>
        <h4 className="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-2">
          Security Findings ({report.findings.length})
        </h4>
        {report.findings.length === 0 ? (
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            Zero suspicious imports, packers, path escapes, or IOC payloads detected.
          </div>
        ) : (
          <div className="space-y-2">
            {report.findings.map((f, idx) => (
              <div
                key={idx}
                className={`rounded-lg border p-3 text-xs ${
                  f.severity === "critical"
                    ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                    : f.severity === "high" || f.severity === "medium"
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                    : "border-white/10 bg-white/5 text-slate-300"
                }`}
              >
                <div className="font-semibold flex items-center gap-2">
                  <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-black/30">
                    {f.severity}
                  </span>
                  <span className="font-mono text-[11px] opacity-80">{f.code}</span>
                </div>
                <p className="mt-1 text-sm">{f.message}</p>
                {f.detail && (
                  <p className="mt-1 font-mono text-[11px] opacity-80 break-all">
                    {f.detail}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Target File Mapping */}
      <div>
        <h4 className="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-2">
          Archive Contents & Allowed Target Mapping
        </h4>
        <div className="rounded-xl border border-white/10 overflow-hidden bg-black/30">
          <table className="w-full text-left text-xs">
            <thead className="bg-white/5 text-slate-400">
              <tr>
                <th className="px-3 py-2">Archive File</th>
                <th className="px-3 py-2">Mapped Target</th>
                <th className="px-3 py-2 text-right">Size</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono">
              {report.files.map((f) => (
                <tr key={f.path}>
                  <td className="px-3 py-2 text-slate-200">{f.path}</td>
                  <td className="px-3 py-2 text-cyan-300">
                    {f.mappedTarget ?? (
                      <span className="text-slate-500">(metadata)</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-400">
                    {f.sizeBytes.toLocaleString()} B
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* PE32+ Reports */}
      {report.peReports.map((pe) => (
        <div
          key={pe.filename}
          className="rounded-xl border border-white/10 bg-black/30 p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#FF3B7F]" />
              <span className="font-mono text-sm font-semibold text-white">
                {pe.filename}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-white/5 text-slate-300 font-mono">
                {pe.validPe64Dll ? "PE32+ x86_64 DLL" : "Invalid PE"}
              </span>
            </div>
            <div className="text-xs text-slate-400 font-mono">
              Exports: {pe.exports.join(", ") || "none"}
            </div>
          </div>

          {/* Section Entropy Bars */}
          {pe.sections.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                PE Sections & Shannon Entropy
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {pe.sections.map((s, i) => (
                  <div
                    key={`${s.name}-${i}`}
                    className="rounded-lg bg-white/5 px-3 py-2 text-xs flex items-center justify-between gap-3"
                  >
                    <div>
                      <span className="font-mono text-slate-200 font-semibold">
                        {s.name || "(unnamed)"}
                      </span>
                      {s.executable && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[#FF3B7F]/20 text-[#FF3B7F]">
                          EXEC
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full ${
                            s.entropy > 7.4 ? "bg-rose-400" : "bg-cyan-400"
                          }`}
                          style={{ width: `${(s.entropy / 8) * 100}%` }}
                        />
                      </div>
                      <span className="font-mono text-[11px] text-slate-300 w-10 text-right">
                        {s.entropy.toFixed(2)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Imported DLLs */}
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
              Imported Windows DLLs & APIs
            </div>
            <div className="space-y-1.5">
              {Object.entries(pe.imports).map(([dll, funcs]) => (
                <div
                  key={dll}
                  className="rounded-lg bg-white/5 px-3 py-2 text-xs"
                >
                  <div className="font-mono font-semibold text-cyan-300 flex items-center gap-1.5">
                    <FileCode2 className="w-3.5 h-3.5" />
                    {dll}{" "}
                    <span className="text-slate-400 font-normal">
                      ({funcs.length} symbols)
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-300 break-words">
                    {funcs.slice(0, 18).join(", ")}
                    {funcs.length > 18 ? `, +${funcs.length - 18} more` : ""}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
