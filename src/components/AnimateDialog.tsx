import React, { useEffect, useState } from "react";
import { Film, Loader2, Sparkles, Zap } from "lucide-react";
import { toAssetUrl } from "@/api";
import type { AnimateImageInput, MotionEngineId } from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface AnimateTarget {
  sourceType: "library" | "studio";
  sourceId: string;
  filePath: string;
  title: string;
}

interface AnimateDialogProps {
  target: AnimateTarget | null;
  isAnimating: boolean;
  progressText: string;
  onClose: () => void;
  onStartAnimate: (input: AnimateImageInput) => Promise<void>;
}

const MOTION_PRESETS = [
  {
    label: "바람 · 머리카락 흔들림",
    prompt:
      "gentle breeze blowing hair and clothes softly, natural subtle blinking and breathing, calm atmospheric motion",
  },
  {
    label: "자연스러운 호흡 · 시선",
    prompt:
      "subtle lifelike breathing, eyes gently blinking and shifting gaze toward viewer, delicate micro-expression",
  },
  {
    label: "천천히 줌인 · 영화 구도",
    prompt:
      "slow smooth cinematic dolly-in camera movement, subtle lighting shimmer, living atmospheric depth",
  },
  {
    label: "빗방울 · 빛 입자",
    prompt:
      "falling rain droplets and drifting glowing light particles, rippling reflections, cinematic ambient motion",
  },
  {
    label: "카메라 패닝 · 웅장한 연출",
    prompt:
      "sweeping smooth cinematic camera pan across the scene, moving clouds and floating dust, dramatic live atmosphere",
  },
  {
    label: "생동감 있는 표정 변화",
    prompt:
      "expressive gentle smile forming naturally, subtle head tilt, soft movement of hands and fabric",
  },
];

export const AnimateDialog: React.FC<AnimateDialogProps> = ({
  target,
  isAnimating,
  progressText,
  onClose,
  onStartAnimate,
}) => {
  const [motionPrompt, setMotionPrompt] = useState(MOTION_PRESETS[0].prompt);
  const [engine, setEngine] = useState<MotionEngineId>("ltxv_fast");
  const [durationSecs, setDurationSecs] = useState<number>(3);

  useEffect(() => {
    if (target) {
      setMotionPrompt(MOTION_PRESETS[0].prompt);
    }
  }, [target]);

  const previewUrl = toAssetUrl(target?.filePath);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || isAnimating) return;
    await onStartAnimate({
      sourceType: target.sourceType,
      sourceId: target.sourceId,
      motionPrompt: motionPrompt.trim(),
      engine,
      durationSecs,
    });
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => !o && !isAnimating && onClose()}>
      {target && (
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Film className="w-4 h-4 text-amber-300 shrink-0" />
              <span>움직이는 이미지로 만들기</span>
            </DialogTitle>
            <DialogDescription>
              선택한 정지 이미지에 자연스러운 모션을 입혀 부드럽게 반복 재생되는 움직이는
              이미지로 변환해요.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
            {/* Source Thumbnail + Summary */}
            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-[#111114] border border-white/[0.07]">
              <div className="w-16 h-20 rounded-lg overflow-hidden bg-black/50 border border-white/[0.08] shrink-0">
                {previewUrl && (
                  <img
                    src={previewUrl}
                    alt={target.title}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-[12.5px] font-semibold text-zinc-100 truncate">
                  {target.title}
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  완성된 움직이는 이미지는 원본을 유지한 채 새 항목으로 저장되며, 채팅·배경·보관함에서 바로 재생돼요.
                </p>
              </div>
            </div>

            {/* Motion Engine Picker */}
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-zinc-300">모션 엔진 선택</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isAnimating}
                  onClick={() => setEngine("ltxv_fast")}
                  className={cn(
                    "p-3 rounded-xl border text-left transition cursor-pointer space-y-1",
                    engine === "ltxv_fast"
                      ? "bg-amber-400/12 border-amber-400/50 text-white"
                      : "bg-[#111114] border-white/[0.08] text-zinc-300 hover:border-white/[0.18]"
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12px] font-semibold flex items-center gap-1">
                      <Zap className="w-3.5 h-3.5 text-amber-300" />
                      빠른 모션
                    </span>
                    <Badge variant="amber" className="text-[9.5px]">
                      추천
                    </Badge>
                  </div>
                  <div className="text-[10.5px] text-zinc-400 leading-snug">
                    LTX-Video 2B · 약 30~60초
                    <br />
                    가볍고 빠른 자연스러운 움직임
                  </div>
                </button>

                <button
                  type="button"
                  disabled={isAnimating}
                  onClick={() => setEngine("wan22_quality")}
                  className={cn(
                    "p-3 rounded-xl border text-left transition cursor-pointer space-y-1",
                    engine === "wan22_quality"
                      ? "bg-amber-400/12 border-amber-400/50 text-white"
                      : "bg-[#111114] border-white/[0.08] text-zinc-300 hover:border-white/[0.18]"
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12px] font-semibold flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-violet-300" />
                      고화질 모션
                    </span>
                    <Badge variant="secondary" className="text-[9.5px]">
                      ~17 GB
                    </Badge>
                  </div>
                  <div className="text-[10.5px] text-zinc-400 leading-snug">
                    Wan 2.2 5B · 약 2~4분
                    <br />
                    높은 디테일·영화 같은 모션
                  </div>
                </button>
              </div>
            </div>

            {/* Duration */}
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-[#111114] border border-white/[0.07]">
              <span className="text-[11.5px] font-medium text-zinc-300">재생 길이</span>
              <div className="flex items-center gap-1.5">
                {[
                  { secs: 3, label: "짧게 (약 2.5초 · 빠름)" },
                  { secs: 4, label: "보통 (약 3.7초)" },
                ].map((d) => (
                  <button
                    key={d.secs}
                    type="button"
                    disabled={isAnimating}
                    onClick={() => setDurationSecs(d.secs)}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[11px] border transition cursor-pointer",
                      durationSecs === d.secs
                        ? "bg-white/[0.14] border-amber-400/50 text-white font-medium"
                        : "bg-transparent border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Motion Prompt Presets + Input */}
            <div className="space-y-2">
              <div className="text-[11.5px] font-medium text-zinc-300">
                원하는 움직임 연출
              </div>
              <div className="flex flex-wrap gap-1.5">
                {MOTION_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={isAnimating}
                    onClick={() => setMotionPrompt(p.prompt)}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[11px] border transition cursor-pointer",
                      motionPrompt === p.prompt
                        ? "bg-amber-400/15 border-amber-400/50 text-amber-100 font-medium"
                        : "bg-[#111114] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <Textarea
                rows={3}
                disabled={isAnimating}
                value={motionPrompt}
                onChange={(e) => setMotionPrompt(e.target.value)}
                placeholder="어떤 움직임을 넣고 싶은지 자유롭게 적어 주세요 (영어 권장)"
                className="text-[12px]"
              />
            </div>

            {isAnimating && (
              <div className="p-3 rounded-xl bg-amber-400/10 border border-amber-400/30 flex items-center gap-2.5 text-[12px] text-amber-100">
                <Loader2 className="w-4 h-4 text-amber-300 animate-spin shrink-0" />
                <span>{progressText || "움직이는 이미지를 만들고 있어요..."}</span>
              </div>
            )}

            <DialogFooter className="px-0 py-0 pt-2 border-t-0 bg-transparent">
              <Button
                type="button"
                variant="ghost"
                disabled={isAnimating}
                onClick={onClose}
              >
                취소
              </Button>
              <Button type="submit" disabled={isAnimating}>
                {isAnimating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>생성 중...</span>
                  </>
                ) : (
                  <>
                    <Film className="w-3.5 h-3.5" />
                    <span>움직이는 이미지 만들기</span>
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
};
