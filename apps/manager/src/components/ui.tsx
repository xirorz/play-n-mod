import React from "react";
import { Check, X } from "lucide-react";

export type NavTab = "mods" | "staging" | "backups" | "crashes" | "settings";

export type Tone = "ok" | "wa" | "er" | "cy" | "pk" | "in" | "neutral";

const TONE_CLASSES: Record<Tone, string> = {
  ok: "bg-[#3DDC97]/12 text-[#3DDC97] border-[#3DDC97]/30",
  wa: "bg-[#F5B544]/12 text-[#F5B544] border-[#F5B544]/35",
  er: "bg-[#FF6474]/12 text-[#FF6474] border-[#FF6474]/35",
  cy: "bg-[#3BE1D0]/12 text-[#3BE1D0] border-[#3BE1D0]/30",
  pk: "bg-[#FF4F9A]/14 text-[#FF4F9A] border-[#FF4F9A]/35",
  in: "bg-[#9AA2FF]/12 text-[#9AA2FF] border-[#9AA2FF]/35",
  neutral: "bg-[#171B27] text-[#9AA1B8] border-[#353C52]",
};

export function Pill({
  tone = "neutral",
  mono = false,
  className = "",
  children,
}: {
  tone?: Tone;
  mono?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-0.5 text-xs leading-4 font-medium whitespace-nowrap ${
        mono ? "font-mono" : ""
      } ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function ViceDockMark() {
  return (
    <div className="w-9 h-9 rounded-[8px] bg-[#171B27] border border-[#FF4F9A]/55 flex items-center justify-center shrink-0">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M4.5 6.5L12 19.5L19.5 6.5H4.5Z"
          stroke="#FF4F9A"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M9 9.5L12 14.5L15 9.5H9Z"
          stroke="#3BE1D0"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function Checkbox({
  checked,
  disabled = false,
  onChange,
  label,
  ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel || label || "Toggle option"}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`inline-flex items-center gap-2 text-left select-none ${
        disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer"
      }`}
    >
      <span
        className={`w-[1.125rem] h-[1.125rem] rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
          checked
            ? "bg-[#FF4F9A] border-[#FF4F9A] text-[#0A0C12]"
            : "bg-[#171B27] border-[#353C52] hover:border-[#7F869E]"
        }`}
      >
        {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
      </span>
      {label && <span className="text-sm text-[#E8EAF2]">{label}</span>}
    </button>
  );
}

export interface ToastMessage {
  id: number;
  title: string;
  detail?: string;
  tone: "ok" | "wa" | "er" | "cy";
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const dotColor =
    toast.tone === "ok"
      ? "bg-[#3DDC97]"
      : toast.tone === "wa"
      ? "bg-[#F5B544]"
      : toast.tone === "er"
      ? "bg-[#FF6474]"
      : "bg-[#3BE1D0]";

  return (
    <div
      role="status"
      className="fixed bottom-5 right-5 z-50 w-[23rem] max-w-[calc(100vw-2rem)] rounded-[12px] bg-[#171B27] border border-[#353C52] px-4 py-3.5 shadow-[0_18px_40px_rgba(0,0,0,0.6)] flex items-start justify-between gap-3"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <span className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${dotColor}`} />
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#E8EAF2] leading-snug break-words">
            {toast.title}
          </div>
          {toast.detail && (
            <div className="text-[0.8125rem] text-[#9AA1B8] mt-0.5 leading-snug break-words">
              {toast.detail}
            </div>
          )}
        </div>
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={onDismiss}
        className="w-6 h-6 rounded-[6px] text-[#7F869E] hover:text-[#E8EAF2] hover:bg-[#1E2332] flex items-center justify-center shrink-0 cursor-pointer"
      >
        <X className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatUtcShort(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function formatModTargetSummary(files: Array<{ target: string }>): string {
  if (files.length === 0) return "";
  if (files.length === 1) return files[0].target;
  const primary =
    files.find((f) => /\.(asi|dll|luau|lua)$/i.test(f.target)) ?? files[0];
  return `${primary.target} (+${files.length - 1} more files)`;
}

export function verdictTone(v: string): Tone {
  if (v === "PASS") return "ok";
  if (v === "REVIEW") return "wa";
  return "er";
}

export function stagingKindTone(kind: string): Tone {
  if (kind === "sync-core") return "cy";
  if (kind === "svg-to-png") return "in";
  if (kind === "preserve-user-ini") return "pk";
  return "neutral";
}

export function cleanupActionTone(action: string): Tone {
  if (action === "remove") return "er";
  if (action === "restore") return "ok";
  if (action === "preserve-core") return "cy";
  return "pk";
}

export function extractExceptionCode(cause: string): string {
  const m = cause.match(/0x[0-9A-Fa-f]{6,16}/);
  return m ? m[0].toUpperCase() : "FATAL";
}

export function normalizeDisplayPath(p: string, platform?: string): string {
  if (!p) return "";
  if (platform === "linux" && p.startsWith("/home/")) {
    const parts = p.split("/");
    if (parts.length >= 3) {
      return `~/${parts.slice(3).join("/")}`;
    }
  }
  return p;
}

export function openExternalUrl(
  e: React.MouseEvent<HTMLAnchorElement>,
  url: string
): void {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    e.preventDefault();
    fetch("/api/open-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  }
}
