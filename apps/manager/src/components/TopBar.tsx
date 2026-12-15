import React from "react";
import { Eye, Monitor, Play, RefreshCw } from "lucide-react";
import { ManagerState } from "../types";

export function TopBar({
  state,
  launching,
  onRefreshScan,
  onDryRun,
  onLaunchGame,
}: {
  state: ManagerState;
  launching: boolean;
  onRefreshScan: () => void;
  onDryRun: () => void;
  onLaunchGame: () => void;
}) {
  const status = state.launchState.status;
  const dotColor =
    status === "running"
      ? "bg-[#3DDC97]"
      : status === "staging"
      ? "bg-[#3BE1D0]"
      : status === "reverting"
      ? "bg-[#9AA2FF]"
      : status === "error"
      ? "bg-[#FF6474]"
      : "bg-[#7F869E]";

  const statusTextColor =
    status === "running"
      ? "text-[#3DDC97]"
      : status === "staging"
      ? "text-[#3BE1D0]"
      : status === "reverting"
      ? "text-[#9AA2FF]"
      : status === "error"
      ? "text-[#FF6474]"
      : "text-[#E8EAF2]";

  const isRunning = status === "running";

  return (
    <header className="min-h-[4.25rem] shrink-0 bg-[#0A0C12] border-b border-[#272D3E] px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
      {/* Left Status Strip */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <div className="h-9 px-3 rounded-[8px] bg-[#171B27] border border-[#353C52] text-[0.8125rem] font-medium text-[#E8EAF2] inline-flex items-center gap-1.5 shrink-0">
          <Monitor className="w-4 h-4 text-[#9AA1B8]" strokeWidth={1.75} />
          {state.paths.platform === "linux" ? "Linux / Proton" : "Windows x64"}
        </div>

        <div className="h-9 px-3 rounded-[8px] bg-[#3BE1D0]/10 border border-[#3BE1D0]/30 text-[0.8125rem] font-medium text-[#3BE1D0] inline-flex items-center shrink-0">
          Layer: {state.activeLayer?.profile.name ?? state.activeLayerId} •{" "}
          {state.stagingMode}
        </div>

        <div className="h-9 rounded-[8px] bg-[#171B27] border border-[#353C52] text-[0.8125rem] inline-flex items-center divide-x divide-[#272D3E] shrink-0">
          <span className="px-3 inline-flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${dotColor}`} />
            <span className="text-[#9AA1B8]">Launcher:</span>
            <span className={`font-mono font-medium ${statusTextColor}`}>
              {status}
              {state.launchState.pid ? ` (PID ${state.launchState.pid})` : ""}
            </span>
          </span>
          <span
            className={`px-3 font-medium ${
              state.autoRevertOnExit ? "text-[#3DDC97]" : "text-[#7F869E]"
            }`}
          >
            {state.autoRevertOnExit ? "Auto-Revert ON" : "Auto-Revert OFF"}
          </span>
        </div>

        <span
          className="text-xs font-mono text-[#7F869E] truncate max-w-[14rem] hidden 2xl:inline ml-1"
          title={state.paths.gameDir}
        >
          {state.paths.gameDir}
        </span>
      </div>

      {/* Right Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onRefreshScan}
          className="h-10 px-3.5 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] text-sm font-medium text-[#E8EAF2] inline-flex items-center gap-2 cursor-pointer transition-colors"
        >
          <RefreshCw className="w-4 h-4 text-[#9AA1B8]" strokeWidth={1.75} />
          Refresh Scan
        </button>

        <button
          type="button"
          disabled={launching}
          onClick={onDryRun}
          className="h-10 px-3.5 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] disabled:opacity-45 text-sm font-medium text-[#E8EAF2] inline-flex items-center gap-2 cursor-pointer transition-colors"
        >
          <Eye className="w-4 h-4 text-[#9AA1B8]" strokeWidth={1.75} />
          Dry-Run
        </button>

        <button
          type="button"
          disabled={launching || state.stagePlan.blocked || isRunning}
          onClick={onLaunchGame}
          className="h-11 px-5 rounded-[8px] bg-[#FF4F9A] hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed text-[0.9375rem] font-semibold text-[#0A0C12] inline-flex items-center gap-2 cursor-pointer transition"
        >
          <Play
            className="w-4 h-4 fill-current text-[#0A0C12]"
            strokeWidth={1.75}
          />
          {isRunning ? "Running…" : "Launch Game"}
        </button>
      </div>
    </header>
  );
}
