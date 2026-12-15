import React from "react";
import { Bug } from "lucide-react";
import { ManagerState } from "../types";
import { Pill, extractExceptionCode } from "./ui";

export function CrashesView({ state }: { state: ManagerState }) {
  return (
    <div className="space-y-5 w-full">
      <div>
        <h1 className="font-display text-2xl leading-tight font-semibold text-[#E8EAF2]">
          Crash Reports
        </h1>
        <p className="text-sm text-[#9AA1B8] mt-1">
          Live-parsed ScriptHook VI reports from{" "}
          <code className="font-mono text-[#E8EAF2]">shvi/crashes/</code>, newest first.
        </p>
      </div>

      {state.crashes.length === 0 ? (
        <div className="vd-card p-6 flex items-center gap-3 text-sm text-[#9AA1B8]">
          <Bug className="w-5 h-5 text-[#3DDC97] shrink-0" strokeWidth={1.75} />
          No crash reports recorded in{" "}
          <code className="font-mono text-[#E8EAF2]">{state.paths.crashesDir}</code>.
        </div>
      ) : (
        <div className="space-y-4">
          {state.crashes.map((c) => {
            const faultBase = c.faultModule.split("+")[0].toLowerCase();
            return (
              <div key={c.id} className="vd-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="font-display text-[1.0625rem] font-semibold text-[#E8EAF2] truncate">
                      {c.cause || c.id}
                    </span>
                    <Pill tone="er" mono>
                      {c.faultModule}
                    </Pill>
                  </div>
                  <span className="font-mono text-[0.8125rem] text-[#7F869E] shrink-0">
                    {c.timeUtc}
                  </span>
                </div>

                {/* 4-column metadata */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <div className="vd-label">Process</div>
                    <div className="font-mono text-[0.8125rem] text-[#E8EAF2] mt-1">
                      {c.process || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="vd-label">Game Build</div>
                    <div className="font-mono text-[0.8125rem] text-[#E8EAF2] mt-1">
                      {c.build || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="vd-label">Thread ID</div>
                    <div className="font-mono text-[0.8125rem] text-[#E8EAF2] mt-1">
                      {c.thread || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="vd-label">Exception</div>
                    <div className="font-mono text-[0.8125rem] text-[#E8EAF2] mt-1">
                      {extractExceptionCode(c.cause)}
                    </div>
                  </div>
                </div>

                {/* Loaded Plugins */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="vd-label mr-1">Loaded Plugins</span>
                  {c.pluginsLoaded.length === 0 ? (
                    <span className="text-[0.8125rem] font-mono text-[#7F869E]">none</span>
                  ) : (
                    c.pluginsLoaded.map((plug) => {
                      const isFault =
                        Boolean(faultBase) &&
                        plug.toLowerCase().includes(faultBase);
                      return (
                        <Pill key={plug} tone={isFault ? "er" : "neutral"} mono>
                          {plug}
                        </Pill>
                      );
                    })
                  )}
                </div>

                {/* Stack Trace */}
                <pre className="rounded-[8px] bg-[#0A0C12] border border-[#272D3E] p-4 font-mono text-[0.8125rem] leading-relaxed text-[#9AA1B8] overflow-x-auto">
                  {c.stack.length > 0 ? c.stack.join("\n") : "(no stack frames captured)"}
                </pre>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
