import React, { useEffect, useState } from "react";
import { Check, Copy, RotateCcw, ShieldAlert, ShieldCheck, Terminal, X } from "lucide-react";
import {
  HelperToolRunResult,
  InstalledGameMod,
  SaveBackupSummary,
} from "../types";
import { Pill, normalizeDisplayPath, verdictTone } from "./ui";

function ModalFrame({
  onClose,
  maxWidthClass = "max-w-2xl",
  children,
}: {
  onClose: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#05060A]/80 flex items-center justify-center p-4"
    >
      <div
        className={`${maxWidthClass} w-full rounded-[16px] bg-[#171B27] border border-[#353C52] shadow-[0_24px_64px_rgba(0,0,0,0.67)] max-h-[88vh] flex flex-col overflow-hidden`}
      >
        {children}
      </div>
    </div>
  );
}

export function PeInspectionModal({
  mod,
  onClose,
}: {
  mod: InstalledGameMod | null;
  onClose: () => void;
}) {
  if (!mod) return null;

  const severityBar = (sev: string) => {
    if (sev === "critical" || sev === "high") return "border-l-[#FF6474]";
    if (sev === "medium") return "border-l-[#F5B544]";
    return "border-l-[#9AA2FF]";
  };

  const severityTextColor = (sev: string) => {
    if (sev === "critical" || sev === "high") return "text-[#FF6474]";
    if (sev === "medium") return "text-[#F5B544]";
    return "text-[#9AA2FF]";
  };

  return (
    <ModalFrame onClose={onClose} maxWidthClass="max-w-4xl">
      <div className="px-6 py-4 border-b border-[#272D3E] flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="vd-label">PE Security Inspection</div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-lg font-bold text-[#E8EAF2]">
              {mod.filename}
            </span>
            <Pill tone={verdictTone(mod.pe.verdict)}>
              {mod.pe.verdict} ({mod.pe.riskScore}/100)
            </Pill>
            <Pill tone={mod.kind === "core" ? "pk" : "neutral"}>
              {mod.kind.toUpperCase()}
            </Pill>
          </div>
          <div className="font-mono text-[0.8125rem] text-[#7F869E] break-all">
            {mod.absPath}
          </div>
        </div>
        <button
          type="button"
          aria-label="Close PE inspection modal"
          onClick={onClose}
          className="w-9 h-9 rounded-[8px] bg-[#11141D] hover:bg-[#1E2332] border border-[#353C52] text-[#9AA1B8] hover:text-[#E8EAF2] inline-flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="p-6 overflow-y-auto space-y-5">
        {/* SHA-256 Box */}
        <div className="space-y-1.5">
          <div className="vd-label">SHA-256</div>
          <div className="rounded-[8px] bg-[#11141D] border border-[#272D3E] px-3.5 py-2.5 font-mono text-[0.8125rem] text-[#E8EAF2] break-all">
            {mod.pe.sha256}
          </div>
        </div>

        {/* Findings */}
        <div className="space-y-2">
          <div className="vd-label">Findings · Security &amp; Compatibility</div>
          {mod.pe.findings.length === 0 ? (
            <div className="rounded-[8px] bg-[#11141D] border border-[#272D3E] p-3.5 text-sm text-[#3DDC97]">
              No suspicious API imports or compatibility caveats detected.
            </div>
          ) : (
            <div className="space-y-2">
              {mod.pe.findings.map((f, idx) => (
                <div
                  key={idx}
                  className={`rounded-[8px] bg-[#11141D] border border-[#272D3E] border-l-[3px] ${severityBar(
                    f.severity
                  )} px-3.5 py-3 space-y-1`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`font-mono text-xs font-bold uppercase w-16 shrink-0 ${severityTextColor(
                        f.severity
                      )}`}
                    >
                      {f.severity}
                    </span>
                    <span className="font-mono text-[0.8125rem] font-semibold text-[#E8EAF2]">
                      {f.code}
                    </span>
                  </div>
                  <div className="text-[0.8125rem] text-[#9AA1B8] pl-[74px] leading-snug">
                    {f.message}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Imported DLLs — 3-column grid */}
        <div className="space-y-2">
          <div className="vd-label">Imported DLLs</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {Object.entries(mod.pe.imports).map(([dll, fns]) => (
              <div
                key={dll}
                className="rounded-[8px] bg-[#11141D] border border-[#272D3E] p-3.5 space-y-1.5"
              >
                <div className="font-mono text-[0.8125rem] font-semibold text-[#E8EAF2]">
                  {dll}{" "}
                  <span className="text-[#7F869E] font-normal">({fns.length})</span>
                </div>
                <div className="font-mono text-xs text-[#9AA1B8] space-y-0.5 max-h-44 overflow-y-auto">
                  {fns.map((fn, i) => (
                    <div key={i} className="truncate" title={fn}>
                      {fn}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="px-6 py-3.5 border-t border-[#272D3E] bg-[#11141D] flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="h-10 px-4 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] text-sm font-medium text-[#E8EAF2] cursor-pointer"
        >
          Close
        </button>
      </div>
    </ModalFrame>
  );
}

export function HelperConfirmModal({
  info,
  platform,
  activeWinePrefix,
  onCancel,
  onConfirm,
}: {
  info: {
    modId: string;
    modName: string;
    modVersion: string;
    helperName: string;
    helperRelPath: string;
    helperSha: string;
    workingDir: string;
  } | null;
  platform: string;
  activeWinePrefix?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!info) return null;

  const runsVia =
    platform === "win32"
      ? "Direct Windows process spawn"
      : activeWinePrefix
      ? `Configured Wine/Proton WINEPREFIX (${normalizeDisplayPath(
          activeWinePrefix,
          platform
        )})`
      : "Configured Wine/Proton WINEPREFIX (not set — configure in Paths & Runtime)";

  return (
    <ModalFrame onClose={onCancel} maxWidthClass="max-w-lg">
      <div className="p-6 space-y-5">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-[10px] bg-[#F5B544]/12 border border-[#F5B544]/35 flex items-center justify-center shrink-0">
            <Terminal className="w-5 h-5 text-[#F5B544]" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-[#E8EAF2]">
              Run companion helper tool?
            </h2>
            <p className="text-sm text-[#9AA1B8] mt-1 leading-snug">
              This executable was quarantined when the mod was imported. Play &apos;n&apos; Mod never runs helpers
              on its own: it runs only when you confirm.
            </p>
          </div>
        </div>

        <div className="rounded-[10px] bg-[#11141D] border border-[#272D3E] p-4 space-y-2.5 text-[0.8125rem]">
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="vd-label pt-0.5">Helper</span>
            <span className="font-mono font-semibold text-[#E8EAF2]">
              {info.helperName}
            </span>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="vd-label pt-0.5">From Mod</span>
            <span className="text-[#E8EAF2]">
              {info.modName}{" "}
              <span className="font-mono text-[#7F869E]">v{info.modVersion}</span>
            </span>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="vd-label pt-0.5">Runs Via</span>
            <span className="text-[#E8EAF2] break-words">{runsVia}</span>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="vd-label pt-0.5">Working Dir</span>
            <span className="font-mono text-[#E8EAF2] break-all">
              {normalizeDisplayPath(info.workingDir, platform)}
            </span>
          </div>
        </div>

        <div className="rounded-[8px] bg-[#3DDC97]/10 border border-[#3DDC97]/30 px-3.5 py-2.5 flex items-start gap-2.5 text-[0.8125rem]">
          <ShieldCheck
            className="w-4 h-4 text-[#3DDC97] shrink-0 mt-0.5"
            strokeWidth={1.75}
          />
          <div className="text-[#E8EAF2]/90">
            <strong className="text-[#3DDC97]">SHA-256 verified</strong> against the hash recorded
            at import:{" "}
            <code className="font-mono text-[#E8EAF2]">{info.helperSha.slice(0, 12)}…</code> The
            file hasn&apos;t changed since you added the mod.
          </div>
        </div>

        <p className="text-xs text-[#7F869E] leading-snug">
          It will run with your user permissions, outside the game. Output is captured and shown
          after it exits (120 s timeout).
        </p>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-4 rounded-[8px] bg-transparent hover:bg-[#1E2332] text-sm font-medium text-[#9AA1B8] hover:text-[#E8EAF2] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-10 px-4 rounded-[8px] bg-[#F5B544] hover:brightness-110 text-[#0A0C12] text-sm font-semibold cursor-pointer"
          >
            Run {info.helperName}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function HelperResultModal({
  modal,
  platform,
  onClose,
}: {
  modal: {
    title: string;
    helperName: string;
    error?: string;
    result?: HelperToolRunResult;
  } | null;
  platform: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  if (!modal) return null;

  const r = modal.result;
  const durationLabel =
    r?.durationMs !== undefined ? `${(r.durationMs / 1000).toFixed(2)} s` : "—";
  const stdoutText = r ? r.stdout ?? r.output : "";
  const stderrText = r?.stderr ?? "";

  const handleCopy = async () => {
    if (!r) return;
    const text = [
      `Helper: ${r.helperName}`,
      `Runner: ${r.runner}`,
      `Exit code: ${r.exitCode ?? "null"}`,
      `Working dir: ${r.workingDir}`,
      r.winePrefix ? `WINEPREFIX: ${r.winePrefix}` : "",
      stdoutText ? `\n[STDOUT]\n${stdoutText}` : "",
      stderrText ? `\n[STDERR]\n${stderrText}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors in restricted environments
    }
  };

  return (
    <ModalFrame onClose={onClose} maxWidthClass="max-w-2xl">
      <div className="px-6 py-4 border-b border-[#272D3E] flex items-center justify-between gap-3">
        <div className="font-display text-lg font-semibold text-[#E8EAF2]">
          Helper output · <span className="font-mono">{modal.helperName}</span>
        </div>
        <button
          type="button"
          aria-label="Close helper output modal"
          onClick={onClose}
          className="w-9 h-9 rounded-[8px] bg-[#11141D] hover:bg-[#1E2332] border border-[#353C52] text-[#9AA1B8] hover:text-[#E8EAF2] inline-flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="p-6 overflow-y-auto space-y-4">
        {modal.error ? (
          <div className="rounded-[10px] bg-[#F5B544]/12 border border-[#F5B544]/40 p-4 text-sm text-[#F5B544] leading-relaxed">
            {modal.error}
          </div>
        ) : (
          r && (
            <>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <div className="vd-label">Runner</div>
                  <div className="mt-1.5">
                    <Pill tone="in" mono>
                      {r.runner}
                    </Pill>
                  </div>
                </div>
                <div>
                  <div className="vd-label">Exit Code</div>
                  <div className="mt-1.5">
                    <Pill tone={r.exitCode === 0 && !r.timedOut ? "ok" : "er"} mono>
                      {r.exitCode ?? "null"}
                      {r.timedOut ? " (timed out)" : ""}
                    </Pill>
                  </div>
                </div>
                <div>
                  <div className="vd-label">Duration</div>
                  <div className="font-mono text-sm text-[#E8EAF2] mt-1.5">
                    {durationLabel}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-[0.8125rem]">
                <div className="grid grid-cols-[105px_1fr] gap-2">
                  <span className="vd-label pt-0.5">Working Dir</span>
                  <span className="font-mono text-[#E8EAF2] break-all">
                    {normalizeDisplayPath(r.workingDir, platform)}
                  </span>
                </div>
                {r.winePrefix && (
                  <div className="grid grid-cols-[105px_1fr] gap-2">
                    <span className="vd-label pt-0.5">WINEPREFIX</span>
                    <span className="font-mono text-[#E8EAF2] break-all">
                      {normalizeDisplayPath(r.winePrefix, platform)}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="vd-label">STDOUT</div>
                <pre className="rounded-[8px] bg-[#11141D] border border-[#272D3E] p-3.5 font-mono text-[0.8125rem] leading-relaxed text-[#E8EAF2] max-h-44 overflow-y-auto whitespace-pre-wrap">
                  {stdoutText || "(no stdout output)"}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="vd-label">STDERR</div>
                <pre className="rounded-[8px] bg-[#11141D] border border-[#272D3E] p-3.5 font-mono text-[0.8125rem] leading-relaxed text-[#F5B544] max-h-36 overflow-y-auto whitespace-pre-wrap">
                  {stderrText || "(no stderr output)"}
                </pre>
              </div>
            </>
          )
        )}
      </div>

      <div className="px-6 py-3.5 border-t border-[#272D3E] bg-[#11141D] flex items-center justify-end gap-2">
        {r && (
          <button
            type="button"
            onClick={handleCopy}
            className="h-10 px-3.5 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] text-sm font-medium text-[#E8EAF2] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? (
              <Check className="w-4 h-4 text-[#3DDC97]" />
            ) : (
              <Copy className="w-4 h-4 text-[#9AA1B8]" />
            )}
            {copied ? "Copied" : "Copy output"}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="h-10 px-4 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] text-sm font-medium text-[#E8EAF2] cursor-pointer"
        >
          Close
        </button>
      </div>
    </ModalFrame>
  );
}

export function VetterOverrideModal({
  prompt,
  busy,
  onCancel,
  onConfirm,
}: {
  prompt: {
    label: string;
    error: string;
    findings: Array<{
      severity: "critical" | "high" | "medium" | "info";
      code: string;
      message: string;
      detail?: string;
    }>;
  } | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!prompt) return null;

  const severityTone = (severity: "critical" | "high" | "medium" | "info") => {
    if (severity === "critical" || severity === "high") return "er";
    if (severity === "medium") return "wa";
    return "cy";
  };

  return (
    <ModalFrame onClose={onCancel} maxWidthClass="max-w-xl">
      <div className="p-6 space-y-4">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-[10px] bg-[#F5B544]/15 border border-[#F5B544]/40 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-[#F5B544]" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-semibold text-[#E8EAF2]">
              Security vetter flagged this mod
            </h2>
            <p className="font-mono text-xs text-[#3BE1D0] mt-0.5 break-all">
              {prompt.label}
            </p>
            <p className="text-sm text-[#9AA1B8] mt-1.5 leading-snug">
              Play &apos;n&apos; Mod blocked this binary because of its Windows PE import table.
              Plugins compiled with Rust or MinGW often link{" "}
              <code className="font-mono text-[#E8EAF2]">WS2_32.dll</code> and{" "}
              <code className="font-mono text-[#E8EAF2]">CreateProcessW</code> by default — only
              override if you trust where you downloaded this file.
            </p>
          </div>
        </div>

        <div className="rounded-[10px] bg-[#11141D] border border-[#272D3E] p-3 max-h-60 overflow-y-auto space-y-2">
          {prompt.findings.map((f, idx) => (
            <div
              key={`${f.code}-${idx}`}
              className="rounded-[8px] bg-[#171B27] border border-[#272D3E] px-3 py-2 space-y-1"
            >
              <div className="flex items-center gap-2 flex-wrap">
                <Pill tone={severityTone(f.severity)}>{f.severity.toUpperCase()}</Pill>
                <span className="font-mono text-[0.75rem] text-[#9AA1B8]">{f.code}</span>
              </div>
              <div className="text-[0.8125rem] text-[#E8EAF2] leading-snug">{f.message}</div>
              {f.detail && (
                <div className="font-mono text-[0.75rem] text-[#7F869E] break-words">
                  {f.detail}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="h-10 px-4 rounded-[8px] bg-transparent hover:bg-[#1E2332] text-sm font-medium text-[#9AA1B8] hover:text-[#E8EAF2] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="h-10 px-4 rounded-[8px] bg-[#F5B544] hover:brightness-110 disabled:opacity-45 text-[#0A0C12] text-sm font-semibold cursor-pointer"
          >
            {busy ? "Importing…" : "Import Anyway (Trust)"}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function RestoreBackupModal({
  backup,
  busy,
  onCancel,
  onConfirm,
}: {
  backup: SaveBackupSummary | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!backup) return null;

  return (
    <ModalFrame onClose={onCancel} maxWidthClass="max-w-md">
      <div className="p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-[10px] bg-[#FF4F9A]/12 border border-[#FF4F9A]/35 flex items-center justify-center shrink-0">
            <RotateCcw className="w-5 h-5 text-[#FF4F9A]" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-[#E8EAF2]">
              Restore save backup?
            </h2>
            <p className="text-sm text-[#9AA1B8] mt-1 leading-snug">
              Play &apos;n&apos; Mod automatically snapshots your current saves (<code className="font-mono text-[#E8EAF2]">pre-restore-auto</code>) before overwriting them with this backup.
            </p>
          </div>
        </div>

        <div className="rounded-[8px] bg-[#11141D] border border-[#272D3E] p-3.5 space-y-1">
          <div className="vd-label">Selected Snapshot</div>
          <div className="font-mono text-sm font-semibold text-[#E8EAF2] break-all">
            {backup.name}
          </div>
          <div className="font-mono text-xs text-[#7F869E]">
            {backup.fileCount} files
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="h-10 px-4 rounded-[8px] bg-transparent hover:bg-[#1E2332] text-sm font-medium text-[#9AA1B8] hover:text-[#E8EAF2] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="h-10 px-4 rounded-[8px] bg-[#FF4F9A] hover:brightness-110 disabled:opacity-45 text-[#0A0C12] text-sm font-semibold cursor-pointer"
          >
            {busy ? "Restoring…" : "Restore Backup"}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}
