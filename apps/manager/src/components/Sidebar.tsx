import React from "react";
import {
  Archive,
  Box,
  Bug,
  ExternalLink,
  Heart,
  Layers,
  Minus,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { ManagerState } from "../types";
import { NavTab, ViceDockMark, normalizeDisplayPath, openExternalUrl } from "./ui";

const SCALE_STEPS = [90, 100, 110, 120, 130, 140] as const;

export function Sidebar({
  tab,
  onSelectTab,
  state,
  onSelectLayer,
  onSelectProfile,
  uiScale,
  onChangeUiScale,
}: {
  tab: NavTab;
  onSelectTab: (next: NavTab) => void;
  state: ManagerState;
  onSelectLayer: (layerId: string) => void;
  onSelectProfile: (profileId: string) => void;
  uiScale: number;
  onChangeUiScale: (next: number) => void;
}) {
  const modsBadge = `${state.library.length} · ${state.installedGameMods.length}`;
  const stagingCount = state.stagePlan.actions.length;
  const backupsCount = state.backups.length;
  const crashesCount = state.crashes.length;

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    badge?: string | number;
    attention?: boolean;
  }> = [
    {
      id: "mods",
      label: "My Mods",
      icon: Box,
      badge: modsBadge,
      attention: false,
    },
    {
      id: "staging",
      label: "Staging & Launch",
      icon: Layers,
      badge: stagingCount,
      attention: stagingCount > 0,
    },
    {
      id: "backups",
      label: "Save Backups",
      icon: Archive,
      badge: backupsCount,
      attention: false,
    },
    {
      id: "crashes",
      label: "Crash Reports",
      icon: Bug,
      badge: crashesCount,
      attention: crashesCount > 0,
    },
    {
      id: "settings",
      label: "Paths & Runtime",
      icon: SlidersHorizontal,
    },
  ];

  const layerResolved = Boolean(state.activeLayer?.modsDir);
  const resolvedLabel = state.activeLayer?.modsDir
    ? normalizeDisplayPath(
        state.activeLayer.runnerRoot || state.activeLayer.modsDir,
        state.paths.platform
      )
    : "";

  const currentIdx = SCALE_STEPS.indexOf(
    (SCALE_STEPS.find((s) => s === uiScale) ?? 100) as (typeof SCALE_STEPS)[number]
  );

  return (
    <aside className="w-[16.5rem] shrink-0 h-full overflow-y-auto bg-[#11141D] border-r border-[#272D3E] flex flex-col select-none">
      {/* Brand header */}
      <div className="px-4 pt-5 pb-4 flex items-center gap-3">
        <ViceDockMark />
        <div className="min-w-0">
          <div className="font-display font-bold text-[1.125rem] leading-tight text-[#E8EAF2]">
            Play &apos;n&apos; Mod
          </div>
          <div className="font-mono text-xs text-[#7F869E] truncate">
            v0.1.4 · local mod manager
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="px-3 space-y-1">
        {navItems.map(({ id, label, icon: Icon, badge, attention }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className={`relative w-full h-10 px-3 rounded-[8px] flex items-center justify-between text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? "bg-[#1E2332] text-[#E8EAF2]"
                  : "text-[#9AA1B8] hover:text-[#E8EAF2] hover:bg-[#1E2332]/60"
              }`}
            >
              {active && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[#FF4F9A]" />
              )}
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-[1.125rem] h-[1.125rem] shrink-0 ${
                    active ? "text-[#E8EAF2]" : "text-[#7F869E]"
                  }`}
                  strokeWidth={1.75}
                />
                <span className="truncate">{label}</span>
              </span>
              {badge !== undefined && (
                <span
                  className={`px-2 py-0.5 rounded-[6px] font-mono text-xs leading-4 font-semibold ${
                    attention
                      ? "bg-[#FF4F9A] text-[#0A0C12]"
                      : "bg-[#171B27] text-[#9AA1B8] border border-[#353C52]"
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Layer & Profile selectors */}
      <div className="mt-5 mx-3 pt-4 border-t border-[#272D3E] space-y-4">
        <div className="space-y-1.5">
          <div className="vd-label">Compatibility Layer</div>
          <select
            aria-label="Compatibility Layer"
            value={state.activeLayerId}
            onChange={(e) => onSelectLayer(e.target.value)}
            style={{ colorScheme: "dark" }}
            className="w-full h-10 px-3 rounded-[8px] bg-[#171B27] border border-[#353C52] text-sm text-[#E8EAF2] font-medium cursor-pointer"
          >
            {state.layers.map((l) => (
              <option
                key={l.profile.id}
                value={l.profile.id}
                className="bg-[#171B27] text-[#E8EAF2]"
              >
                {l.profile.name}
              </option>
            ))}
          </select>
          <div
            className={`flex items-center gap-1.5 text-xs font-mono truncate ${
              layerResolved ? "text-[#3DDC97]" : "text-[#F5B544]"
            }`}
            title={state.activeLayer?.modsDir || "Not detected"}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                layerResolved ? "bg-[#3DDC97]" : "bg-[#F5B544]"
              }`}
            />
            <span className="truncate">
              {layerResolved
                ? `Resolved · ${resolvedLabel}`
                : "Not detected — configure path"}
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="vd-label">Active Profile</div>
          <select
            aria-label="Active Profile"
            value={state.activeProfileId}
            onChange={(e) => onSelectProfile(e.target.value)}
            style={{ colorScheme: "dark" }}
            className="w-full h-10 px-3 rounded-[8px] bg-[#171B27] border border-[#353C52] text-sm text-[#E8EAF2] font-medium cursor-pointer"
          >
            {state.profiles.map((p) => (
              <option
                key={p.id}
                value={p.id}
                className="bg-[#171B27] text-[#E8EAF2]"
              >
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Sidebar Footer: UI Scale Stepper + Build metadata */}
      <div className="mt-auto px-4 pt-3 pb-3.5 border-t border-[#272D3E] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="vd-label">UI Scale</span>
          <div className="inline-flex items-center rounded-[8px] bg-[#171B27] border border-[#353C52] p-0.5">
            <button
              type="button"
              aria-label="Decrease UI scale"
              disabled={currentIdx <= 0}
              onClick={() =>
                onChangeUiScale(SCALE_STEPS[Math.max(0, currentIdx - 1)])
              }
              className="w-7 h-7 rounded-[6px] text-[#9AA1B8] hover:text-[#E8EAF2] hover:bg-[#1E2332] disabled:opacity-35 inline-flex items-center justify-center cursor-pointer"
              title="Zoom out (Ctrl + -)"
            >
              <Minus className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={() => onChangeUiScale(100)}
              className="px-2 h-7 rounded-[6px] font-mono text-xs font-semibold text-[#E8EAF2] hover:bg-[#1E2332] cursor-pointer"
              title="Reset scale to 100% (Ctrl + 0)"
            >
              {uiScale}%
            </button>
            <button
              type="button"
              aria-label="Increase UI scale"
              disabled={currentIdx >= SCALE_STEPS.length - 1}
              onClick={() =>
                onChangeUiScale(
                  SCALE_STEPS[Math.min(SCALE_STEPS.length - 1, currentIdx + 1)]
                )
              }
              className="w-7 h-7 rounded-[6px] text-[#9AA1B8] hover:text-[#E8EAF2] hover:bg-[#1E2332] disabled:opacity-35 inline-flex items-center justify-center cursor-pointer"
              title="Zoom in (Ctrl + +)"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          </div>
        </div>
        <a
          href="https://ko-fi.com/xirorz"
          target="_blank"
          rel="noreferrer"
          onClick={(e) => openExternalUrl(e, "https://ko-fi.com/xirorz")}
          className="w-full h-9 px-3 rounded-[8px] bg-[#171B27] hover:bg-[#1E2332] border border-[#353C52] hover:border-[#FF4F9A]/60 text-xs font-medium text-[#E8EAF2] flex items-center justify-between gap-2 transition-colors cursor-pointer"
          title="Support Play 'n' Mod on Ko-fi"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Heart className="w-3.5 h-3.5 text-[#FF4F9A] shrink-0" strokeWidth={2} />
            <span className="truncate">Support on Ko-fi</span>
          </span>
          <ExternalLink className="w-3.5 h-3.5 text-[#7F869E] shrink-0" strokeWidth={1.75} />
        </a>
        <div className="text-xs text-[#7F869E] font-mono">
          Build 1794606036 · ABI 1.10
        </div>
      </div>
    </aside>
  );
}
