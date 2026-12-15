import React, { useState } from "react";
import { Archive, FolderOpen, RotateCcw } from "lucide-react";
import { ManagerState, SaveBackupSummary } from "../types";
import { Pill, formatBytes, formatUtcShort, normalizeDisplayPath } from "./ui";

export function BackupsView({
  state,
  creating,
  onCreateBackup,
  onOpenFolder,
  onRequestRestore,
}: {
  state: ManagerState;
  creating: boolean;
  onCreateBackup: (label: string) => void;
  onOpenFolder: (backupName: string) => void;
  onRequestRestore: (backup: SaveBackupSummary) => void;
}) {
  const [label, setLabel] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateBackup(label.trim());
    setLabel("");
  };

  return (
    <div className="space-y-5 w-full">
      <div>
        <h1 className="font-display text-2xl leading-tight font-semibold text-[#E8EAF2]">
          Save Backups
        </h1>
        <p className="text-sm text-[#9AA1B8] mt-1">
          Snapshots of{" "}
          <span className="font-mono text-[#E8EAF2]">
            {normalizeDisplayPath(state.paths.saveDir, state.paths.platform)}
          </span>
          . One is taken automatically before every staged launch.
        </p>
      </div>

      {/* Inline toolbar */}
      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label (optional) — blank uses a timestamp"
          className="h-10 w-96 max-w-full px-3.5 rounded-[8px] bg-[#171B27] border border-[#353C52] text-sm text-[#E8EAF2] placeholder:text-[#7F869E]"
        />
        <button
          type="submit"
          disabled={creating}
          className="h-10 px-4 rounded-[8px] bg-[#FF4F9A] hover:brightness-110 disabled:opacity-45 text-[#0A0C12] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition"
        >
          <Archive className="w-4 h-4 stroke-[2]" />
          {creating ? "Creating Snapshot…" : "Create Save Backup Now"}
        </button>
      </form>

      {/* Backups list */}
      {state.backups.length === 0 ? (
        <div className="vd-card p-6 text-sm text-[#9AA1B8]">
          No save backups found yet in{" "}
          <code className="font-mono text-[#E8EAF2]">{state.paths.saveBackupDir}</code>.
        </div>
      ) : (
        <div className="space-y-3">
          {state.backups.map((b) => {
            const isPreLaunch = /pre-launch/i.test(b.name);
            return (
              <div
                key={b.name}
                className="vd-card px-5 py-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-[8px] bg-[#171B27] border border-[#353C52] flex items-center justify-center shrink-0 mt-0.5">
                    <Archive className="w-4 h-4 text-[#9AA1B8]" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[0.9375rem] font-semibold text-[#E8EAF2] truncate">
                        {b.name}
                      </span>
                      {isPreLaunch && <Pill tone="cy">Pre-launch auto</Pill>}
                    </div>
                    <div className="font-mono text-[0.8125rem] text-[#7F869E] mt-0.5 truncate">
                      {normalizeDisplayPath(b.absPath, state.paths.platform)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-5 shrink-0">
                  <div className="flex items-center gap-4 font-mono text-[0.8125rem] text-[#9AA1B8]">
                    <span>{formatUtcShort(b.modifiedAt)}</span>
                    <span>{b.fileCount} files</span>
                    <span className="text-[#E8EAF2]">{formatBytes(b.totalBytes)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenFolder(b.name)}
                      className="h-9 px-3 rounded-[8px] bg-transparent hover:bg-[#1E2332] text-[0.8125rem] font-medium text-[#9AA1B8] hover:text-[#E8EAF2] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-4 h-4" strokeWidth={1.75} />
                      Open folder
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestRestore(b)}
                      className="h-9 px-3.5 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] text-[0.8125rem] font-medium text-[#E8EAF2] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4 text-[#9AA1B8]" strokeWidth={1.75} />
                      Restore…
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
