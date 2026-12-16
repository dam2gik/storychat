import React, { useEffect, useRef, useState } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import { SanctumWebGLCanvas } from "./MysticWelcomeStage";

export type StepStatus = "pending" | "loading" | "done" | "skipped";

export interface StartupStepState {
  library: StepStatus;
  writer: StepStatus;
  artEngine: StepStatus;
}

interface OpeningSplashProps {
  progress: number;
  statusText: string;
  steps: StartupStepState;
  isReady: boolean;
  onBeginReveal: () => void;
  onComplete: () => void;
}

export const OpeningSplash: React.FC<OpeningSplashProps> = ({
  progress,
  statusText,
  steps,
  isReady,
  onBeginReveal,
  onComplete,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<"loading" | "igniting" | "revealing">("loading");
  const [showSkip, setShowSkip] = useState(false);
  const startedRef = useRef(false);

  // Show a gentle skip option if engine warm-up takes longer than ~2.8s
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setShowSkip(true);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, []);

  const triggerOpening = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    // Loading is done — NOW ignite the flame and illuminate the dark temple!
    setPhase("igniting");

    // Let the newly lit fire bloom & light up the columns, then part the veil into the app
    window.setTimeout(() => {
      onBeginReveal();
      setPhase("revealing");
    }, 1150);

    window.setTimeout(() => {
      onComplete();
    }, 1900);
  };

  useEffect(() => {
    if (isReady) {
      triggerOpening();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);

  const clampedProgress = Math.max(0, Math.min(100, phase === "loading" ? progress : 100));
  // Stay a dark, quiet smoldering ember during loading (0.02 -> 0.18); ignite to full flame (1.0) ONLY when ready!
  const ignitionLevel =
    phase === "loading" ? 0.02 + (clampedProgress / 100) * 0.16 : 1.0;
  const textLightOpacity =
    phase !== "loading" ? 1 : 0.32 + 0.28 * (clampedProgress / 100);

  const stepItems: Array<{ key: keyof StartupStepState; label: string }> = [
    { key: "library", label: "서재 · 기록" },
    { key: "writer", label: "AI 작가" },
    { key: "artEngine", label: "화풍 엔진" },
  ];

  return (
    <div
      ref={containerRef}
      className={`group/stage absolute inset-0 z-40 flex items-center justify-center overflow-hidden bg-[#060504] select-none transition-all duration-700 ease-out ${
        phase === "revealing"
          ? "opacity-0 scale-[1.045] pointer-events-none"
          : "opacity-100 scale-100"
      }`}
    >
      {/* Classical Marble Colonnade + Dormant Ember -> Full Ignition WebGL */}
      <SanctumWebGLCanvas
        containerRef={containerRef}
        ignition={ignitionLevel}
      />

      {/* Warm Obsidian Vignette */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,transparent_24%,rgba(5,4,3,0.78)_100%)]" />

      {/* Opening Center Content */}
      <div className="relative z-10 max-w-2xl w-full px-6 text-center flex flex-col items-center">
        {/* Clean focal space for the centered golden flame */}
        <div className="h-28 sm:h-32 w-full pointer-events-none" aria-hidden="true" />

        {/* Brand Eyebrow (emerges as the flame kindles) */}
        <div
          style={{ opacity: textLightOpacity }}
          className="flex items-center gap-3 text-[10px] tracking-[0.38em] uppercase text-amber-200/70 font-medium mb-3.5 transition-opacity duration-700"
        >
          <span
            className={`h-px bg-gradient-to-r from-transparent to-amber-300/60 transition-all duration-700 ${
              phase !== "loading" ? "w-16 to-amber-200/95" : "w-10"
            }`}
          />
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3 h-3 text-amber-300/85" />
            StoryChat
          </span>
          <span
            className={`h-px bg-gradient-to-l from-transparent to-amber-300/60 transition-all duration-700 ${
              phase !== "loading" ? "w-16 to-amber-200/95" : "w-10"
            }`}
          />
        </div>

        {/* Single-Line Grand Serif Headline */}
        <h1
          style={{ opacity: textLightOpacity }}
          className={`font-serif text-[24px] sm:text-[29px] md:text-[32px] font-semibold tracking-tight leading-tight whitespace-nowrap bg-gradient-to-b from-[#FFFDF7] via-[#F3E5C8] to-[#BEA374] bg-clip-text text-transparent drop-shadow-[0_6px_28px_rgba(0,0,0,0.92)] transition-all duration-1000 ${
            phase === "igniting" ? "brightness-110" : ""
          }`}
        >
          당신의 대화가 한 권의 책이 됩니다
        </h1>

        {/* Loading / Opening Status Block */}
        <div className="mt-7 w-full max-w-xs flex flex-col items-center">
          {/* Hairline Golden Progress Bar */}
          <div className="relative w-full h-[2px] rounded-full bg-white/[0.08] overflow-visible">
            <div
              className="relative h-full rounded-full bg-gradient-to-r from-amber-500/70 via-amber-300 to-amber-100 transition-all duration-500 ease-out"
              style={{ width: `${clampedProgress}%` }}
            >
              {/* Leading Ember Spark Tip */}
              <span className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-200 blur-[3px] opacity-90" />
              <span className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#FFFDF4]" />
            </div>
          </div>

          {/* Live Status Copy */}
          <p
            className={`mt-3.5 text-[12.5px] tracking-wide transition-all duration-500 ${
              phase !== "loading"
                ? "text-amber-100/95 tracking-[0.12em]"
                : "text-zinc-300/80"
            }`}
          >
            {phase !== "loading" ? "이야기의 문이 열립니다" : statusText}
          </p>

          {/* Subtle Engine Readiness Strip */}
          <div className="mt-4 flex items-center justify-center gap-4 text-[11px]">
            {stepItems.map(({ key, label }) => {
              const st = phase !== "loading" ? "done" : steps[key];
              const isDone = st === "done" || st === "skipped";
              const isLoading = st === "loading";
              return (
                <div
                  key={key}
                  className={`flex items-center gap-1.5 transition-colors duration-300 ${
                    isDone
                      ? "text-amber-200/85"
                      : isLoading
                        ? "text-zinc-200/90"
                        : "text-zinc-500/80"
                  }`}
                >
                  {isDone ? (
                    <Check className="w-3 h-3 text-amber-300" />
                  ) : isLoading ? (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-300/80" />
                  ) : (
                    <span className="w-1.5 h-1.5 rounded-full bg-zinc-600/80" />
                  )}
                  <span>{label}</span>
                </div>
              );
            })}
          </div>

          {/* Gentle Skip Option if ComfyUI warm-up takes a few seconds */}
          <div className="mt-6 h-7 flex items-center justify-center">
            {showSkip && phase === "loading" && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerOpening();
                }}
                className="text-[11.5px] text-amber-200/60 hover:text-amber-100 px-3 py-1 rounded-full border border-amber-200/15 hover:border-amber-200/35 bg-black/25 backdrop-blur-sm transition-all duration-300 cursor-pointer"
              >
                먼저 입장하기
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
