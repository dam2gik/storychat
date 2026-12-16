import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  X,
} from "lucide-react";
import {
  downloadStore,
  useBackgroundDownloads,
} from "@/lib/downloadStore";
import { cn } from "@/lib/utils";

export const DownloadDock: React.FC = () => {
  const tasks = useBackgroundDownloads();
  const [collapsed, setCollapsed] = useState(false);

  if (tasks.length === 0) return null;

  const runningCount = tasks.filter((t) => t.status === "running").length;

  return (
    <div className="fixed bottom-4 right-4 z-[60] w-[320px] max-w-[calc(100vw-2rem)] rounded-xl bg-[#141418]/95 backdrop-blur-xl border border-white/[0.12] shadow-2xl overflow-hidden">
      {/* Dock Header */}
      <div
        onClick={() => setCollapsed((v) => !v)}
        className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[#1A1A20] border-b border-white/[0.07] cursor-pointer select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          {runningCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 text-amber-300 animate-spin shrink-0" />
          ) : (
            <Download className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          )}
          <span className="text-[12px] font-semibold text-zinc-100 truncate">
            {runningCount > 0
              ? `백그라운드 설치 진행 중 (${runningCount})`
              : "설치 알림"}
          </span>
        </div>
        <span className="text-zinc-400 hover:text-zinc-200 transition">
          {collapsed ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </span>
      </div>

      {/* Task List */}
      {!collapsed && (
        <div className="p-3 space-y-2.5 max-h-[260px] overflow-y-auto">
          {tasks.map((task) => {
            const pct = task.percent;
            return (
              <div
                key={task.id}
                className={cn(
                  "p-2.5 rounded-lg border space-y-1.5",
                  task.status === "error"
                    ? "bg-rose-950/35 border-rose-500/30"
                    : task.status === "done"
                    ? "bg-emerald-950/30 border-emerald-500/25"
                    : "bg-[#111114] border-white/[0.08]"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {task.status === "running" && (
                      <Loader2 className="w-3.5 h-3.5 text-amber-300 animate-spin shrink-0" />
                    )}
                    {task.status === "done" && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    {task.status === "error" && (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    )}
                    <span className="text-[11.5px] font-semibold text-zinc-100 truncate">
                      {task.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {task.status === "running" && pct !== null && (
                      <span className="text-[11px] font-medium text-amber-200 tabular-nums">
                        {pct}%
                      </span>
                    )}
                    {task.status !== "running" && (
                      <button
                        type="button"
                        onClick={() => downloadStore.dismiss(task.id)}
                        className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                        title="닫기"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">
                  {task.detail}
                </p>

                {task.status === "running" && (
                  <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className={cn(
                        "h-full bg-amber-400 transition-all duration-300",
                        pct === null && "w-1/2 animate-pulse"
                      )}
                      style={
                        pct !== null
                          ? { width: `${Math.max(pct, 4)}%` }
                          : undefined
                      }
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
