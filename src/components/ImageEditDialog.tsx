import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Eraser,
  Layers,
  Loader2,
  Paintbrush,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { toAssetUrl } from "@/api";
import type { EditImageInput } from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Slider } from "@/components/ui/slider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface ImageEditTarget {
  sourceType: "library" | "studio";
  sourceId: string;
  filePath: string;
  title: string;
  initialPrompt: string;
  initialNegativePrompt?: string;
  modelName?: string;
  width?: number;
  height?: number;
}

interface ImageEditDialogProps {
  target: ImageEditTarget | null;
  isEditing: boolean;
  progressText: string;
  onClose: () => void;
  onRunEdit: (input: EditImageInput) => Promise<void>;
}

type EditMode = "img2img" | "inpaint" | "upscale";

export const ImageEditDialog: React.FC<ImageEditDialogProps> = ({
  target,
  isEditing,
  progressText,
  onClose,
  onRunEdit,
}) => {
  const [mode, setMode] = useState<EditMode>("inpaint");
  const [prompt, setPrompt] = useState("");
  const [denoise, setDenoise] = useState(0.68);
  const [scaleFactor, setScaleFactor] = useState<1.5 | 2.0>(2.0);
  const [brushSize, setBrushSize] = useState(42);
  const [erasing, setErasing] = useState(false);
  const [hasMaskStrokes, setHasMaskStrokes] = useState(false);
  const [imgNaturalSize, setImgNaturalSize] = useState<{ w: number; h: number }>({
    w: 768,
    h: 1024,
  });

  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!target) return;
    setMode("inpaint");
    setPrompt(target.initialPrompt || "");
    setDenoise(0.68);
    setScaleFactor(2.0);
    setErasing(false);
    setHasMaskStrokes(false);
    if (target.width && target.height) {
      setImgNaturalSize({ w: target.width, h: target.height });
    }
  }, [target]);

  const handleModeChange = (next: EditMode) => {
    setMode(next);
    if (next === "img2img") setDenoise(0.55);
    else if (next === "inpaint") setDenoise(0.68);
    else setDenoise(0.30);
  };

  const resetMaskCanvases = (w: number, h: number) => {
    const ov = overlayCanvasRef.current;
    const mk = maskCanvasRef.current;
    if (ov) {
      ov.width = w;
      ov.height = h;
      const octx = ov.getContext("2d");
      octx?.clearRect(0, 0, w, h);
    }
    if (mk) {
      mk.width = w;
      mk.height = h;
      const mctx = mk.getContext("2d");
      if (mctx) {
        mctx.fillStyle = "#000000";
        mctx.fillRect(0, 0, w, h);
      }
    }
    setHasMaskStrokes(false);
  };

  useEffect(() => {
    if (!target || mode !== "inpaint") return;
    // Wait one frame for canvas mount
    const id = window.requestAnimationFrame(() => {
      resetMaskCanvases(imgNaturalSize.w, imgNaturalSize.h);
    });
    return () => window.cancelAnimationFrame(id);
  }, [target, mode, imgNaturalSize.w, imgNaturalSize.h]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const paintStroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const ov = overlayCanvasRef.current;
    const mk = maskCanvasRef.current;
    if (!ov || !mk) return;
    const octx = ov.getContext("2d");
    const mctx = mk.getContext("2d");
    if (!octx || !mctx) return;

    const scaleFactorPx = Math.max(1, imgNaturalSize.w / 512);
    const radius = brushSize * scaleFactorPx;

    // 1. Visible translucent amber/rose brush overlay
    octx.save();
    octx.lineCap = "round";
    octx.lineJoin = "round";
    octx.lineWidth = radius;
    if (erasing) {
      octx.globalCompositeOperation = "destination-out";
      octx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      octx.globalCompositeOperation = "source-over";
      octx.strokeStyle = "rgba(251, 191, 36, 0.55)";
    }
    octx.beginPath();
    octx.moveTo(from.x, from.y);
    octx.lineTo(to.x, to.y);
    octx.stroke();
    octx.restore();

    // 2. Hidden crisp white-on-black mask canvas sent to ComfyUI
    mctx.save();
    mctx.lineCap = "round";
    mctx.lineJoin = "round";
    mctx.lineWidth = radius;
    mctx.strokeStyle = erasing ? "#000000" : "#FFFFFF";
    mctx.beginPath();
    mctx.moveTo(from.x, from.y);
    mctx.lineTo(to.x, to.y);
    mctx.stroke();
    mctx.restore();

    if (!erasing) setHasMaskStrokes(true);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isEditing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;
    paintStroke(pt, { x: pt.x + 0.1, y: pt.y + 0.1 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || isEditing) return;
    const pt = getCanvasPoint(e);
    const prev = lastPtRef.current ?? pt;
    paintStroke(prev, pt);
    lastPtRef.current = pt;
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  if (!target) return null;

  const imgUrl = toAssetUrl(target.filePath);
  const upscalePreviewW = Math.min(2048, Math.round((imgNaturalSize.w * scaleFactor) / 8) * 8);
  const upscalePreviewH = Math.min(2048, Math.round((imgNaturalSize.h * scaleFactor) / 8) * 8);

  const handleSubmit = async () => {
    if (isEditing) return;
    let maskDataUrl: string | undefined;
    if (mode === "inpaint") {
      if (!hasMaskStrokes || !maskCanvasRef.current) return;
      maskDataUrl = maskCanvasRef.current.toDataURL("image/png");
    }
    await onRunEdit({
      sourceType: target.sourceType,
      sourceId: target.sourceId,
      mode,
      prompt: prompt.trim(),
      negativePrompt: target.initialNegativePrompt,
      denoise,
      maskDataUrl,
      scaleFactor: mode === "upscale" ? scaleFactor : undefined,
      modelName: target.modelName,
    });
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => !o && !isEditing && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Paintbrush className="w-4 h-4 text-amber-300" />
            <span>이미지 편집 · 부분 수정 · 고화질 업스케일</span>
          </DialogTitle>
          <DialogDescription>
            원본 이미지는 그대로 유지되고, 수정·업스케일된 결과가 새 이미지로 추가돼요. (SDXL 모델 사용)
          </DialogDescription>
        </DialogHeader>

        <div className="px-5 pt-2 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "inpaint", label: "브러시 부분 수정", icon: Paintbrush },
              { id: "img2img", label: "Img2Img 변형", icon: Layers },
              { id: "upscale", label: "2배 고화질 업스케일", icon: ArrowUpRight },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={isEditing}
                onClick={() => handleModeChange(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border transition cursor-pointer",
                  active
                    ? "bg-amber-400/20 border-amber-400/50 text-amber-100"
                    : "bg-[#151519] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-[1.2fr_1fr] gap-5 items-start">
          {/* Left: Image / Interactive Brush Mask Canvas */}
          <div className="space-y-2.5">
            <div className="relative rounded-xl overflow-hidden border border-white/[0.1] bg-[#0B0B0E] flex items-center justify-center">
              {imgUrl && (
                <div className="relative inline-block max-w-full">
                  <img
                    src={imgUrl}
                    alt={target.title}
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                        setImgNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                      }
                    }}
                    className="block max-h-[54vh] w-auto object-contain select-none pointer-events-none"
                  />
                  {mode === "inpaint" && (
                    <canvas
                      ref={overlayCanvasRef}
                      onPointerDown={handlePointerDown}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerUp}
                      onPointerCancel={handlePointerUp}
                      className="absolute inset-0 w-full h-full touch-none cursor-crosshair"
                    />
                  )}
                </div>
              )}
              {/* Hidden mask canvas at natural image resolution */}
              <canvas ref={maskCanvasRef} className="hidden" />
            </div>

            {mode === "inpaint" && (
              <div className="p-2.5 rounded-xl bg-[#121216] border border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-[160px]">
                  <span className="text-[11px] text-zinc-400 shrink-0">
                    브러시 {brushSize}px
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={110}
                    step={2}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="flex-1 accent-amber-400 cursor-pointer"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant={!erasing ? "amber" : "secondary"}
                    onClick={() => setErasing(false)}
                    className="h-7 px-2"
                  >
                    <Paintbrush className="w-3 h-3" />
                    <span>칠하기</span>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={erasing ? "amber" : "secondary"}
                    onClick={() => setErasing(true)}
                    className="h-7 px-2"
                  >
                    <Eraser className="w-3 h-3" />
                    <span>지우개</span>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => resetMaskCanvases(imgNaturalSize.w, imgNaturalSize.h)}
                    className="h-7 px-2 text-zinc-400"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>초기화</span>
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Controls */}
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-[#121216] border border-white/[0.07] text-[11.5px] text-zinc-300 leading-relaxed">
              {mode === "inpaint" ? (
                <span>
                  왼쪽 이미지에서 <b>바꾸고 싶은 부분(옷, 배경, 머리, 소품 등)</b>을 브러시로 칠한 뒤 아래에 바꿀 내용을 적어주세요.
                </span>
              ) : mode === "img2img" ? (
                <span>
                  원본 이미지의 구도와 색감을 유지하면서 분위기·의상·스타일을 새롭게 변형합니다.
                </span>
              ) : (
                <span>
                  원본 해상도({imgNaturalSize.w}×{imgNaturalSize.h})를{" "}
                  <b className="text-amber-200">
                    {upscalePreviewW}×{upscalePreviewH}
                  </b>
                  로 키우면서 피부·옷감·배경 디테일을 선명하게 다듬어요.
                </span>
              )}
            </div>

            {mode === "upscale" && (
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-zinc-300 block">
                  확대 배율
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {([1.5, 2.0] as const).map((f) => (
                    <Button
                      key={f}
                      type="button"
                      size="sm"
                      variant={scaleFactor === f ? "amber" : "outline"}
                      onClick={() => setScaleFactor(f)}
                    >
                      {f}× 고화질 확대
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">
                {mode === "inpaint"
                  ? "칠한 영역에 새로 그릴 내용 (영어 권장)"
                  : mode === "upscale"
                  ? "디테일 보강 설명 (비워두면 원본 설명 유지)"
                  : "변형 방향 설명 (영어 권장)"}
              </label>
              <Textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  mode === "inpaint"
                    ? "예: wearing a black leather jacket, silver necklace"
                    : "예: warm golden hour lighting, sharper details"
                }
                className="bg-[#18181D] text-[12px]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-zinc-300 font-medium">
                  {mode === "upscale" ? "디테일 재해석 강도" : "변화 강도 (Denoise)"}
                </span>
                <Badge variant="amber" className="tabular-nums">
                  {denoise.toFixed(2)}
                </Badge>
              </div>
              <Slider
                min={mode === "upscale" ? 0.15 : 0.2}
                max={mode === "upscale" ? 0.45 : 0.9}
                step={0.05}
                value={[denoise]}
                onValueChange={([v]) => setDenoise(v)}
              />
              <div className="flex justify-between text-[10px] text-zinc-500">
                <span>원본 유지</span>
                <span>크게 변화</span>
              </div>
            </div>

            {isEditing && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 flex items-center gap-2 text-[11.5px] text-amber-200">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{progressText || "ComfyUI에서 이미지를 처리하고 있어요..."}</span>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" disabled={isEditing} onClick={onClose}>
            닫기
          </Button>
          <Button
            size="sm"
            variant="amber"
            disabled={isEditing || (mode === "inpaint" && !hasMaskStrokes)}
            onClick={() => void handleSubmit()}
          >
            {isEditing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>처리 중...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {mode === "inpaint"
                    ? "칠한 영역 수정 실행"
                    : mode === "upscale"
                    ? `${scaleFactor}× 업스케일 실행`
                    : "Img2Img 변형 실행"}
                </span>
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
