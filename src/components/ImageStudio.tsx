import React, { useEffect, useState } from "react";
import {
  Copy,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Palette,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { toAssetUrl } from "../api";
import { ThumbImg } from "./ThumbImg";
import { ModelGalleryPicker } from "./ModelGalleryPicker";
import { LoraPicker } from "./LoraPicker";
import {
  isAnimatedImagePath,
  type AppSettings,
  type GenerateStudioImageInput,
  type StudioImage,
} from "../types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ImageStudioProps {
  settings: AppSettings | null;
  images: StudioImage[];
  isGenerating: boolean;
  progressText: string;
  blurMedia: boolean;
  onToggleBlurMedia: (next: boolean) => void;
  onGenerate: (input: GenerateStudioImageInput) => Promise<void>;
  onAnimateImage: (img: StudioImage) => void;
  onDelete: (imageId: string) => Promise<void>;
  onOpenInExplorer: (path: string) => Promise<void>;
}

const SIZE_PRESETS = [
  { label: "세로 768×1024", w: 768, h: 1024 },
  { label: "세로 832×1216", w: 832, h: 1216 },
  { label: "정사각형 1024×1024", w: 1024, h: 1024 },
  { label: "가로 1152×768", w: 1152, h: 768 },
];

const QUICK_TAG_CHIPS = [
  { label: "자연광 인물 사진", tag: "photorealistic DSLR natural daylight portrait, clean neutral tones, 50mm lens" },
  { label: "한국 드라마 스틸", tag: "modern Korean drama film still, soft natural light, 35mm cinema lens" },
  { label: "패션 화보", tag: "high-fashion editorial studio photography, crisp clean lighting, sharp focus" },
  { label: "35mm 필름 스냅", tag: "candid 35mm analog film photo, airy Fuji tones, subtle grain" },
  { label: "청량한 2D 애니", tag: "crisp vibrant Japanese anime illustration, clear blue sky, bright sunlight, clean cel shading" },
  { label: "현대 로맨스 웹툰", tag: "clean modern Korean romance webtoon art, soft pastel daylight, sharp lineart" },
  { label: "투명 수채화", tag: "airy translucent watercolor and ink illustration, fresh botanical palette" },
  { label: "파스텔 감성", tag: "dreamy soft pastel illustration, gentle sky blue and lavender tones" },
  { label: "흑백 망가 펜화", tag: "monochrome black and white manga art, crisp ink hatching, screentones" },
  { label: "3D 게임 CG", tag: "AAA 3D game render, Unreal Engine 5 shaders, crisp studio rim light" },
  { label: "사이버펑크 블루", tag: "futuristic cyberpunk concept art, electric cyan and violet rain reflections" },
  { label: "다크 판타지", tag: "dark fantasy illustration, cold silver moonlight, dramatic composition" },
];

export const ImageStudio: React.FC<ImageStudioProps> = ({
  settings,
  images,
  isGenerating,
  progressText,
  blurMedia,
  onToggleBlurMedia,
  onGenerate,
  onAnimateImage,
  onDelete,
  onOpenInExplorer,
}) => {
  const [provider, setProvider] = useState<"agy" | "comfyui">("comfyui");
  const [modelName, setModelName] = useState("");
  const [loraName, setLoraName] = useState("");
  const [loraStrength, setLoraStrength] = useState(0.75);
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState(
    "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality"
  );
  const [width, setWidth] = useState(768);
  const [height, setHeight] = useState(1024);
  const [steps, setSteps] = useState(24);
  const [cfg, setCfg] = useState(6.5);

  const [preview, setPreview] = useState<StudioImage | null>(null);

  useEffect(() => {
    if (!settings) return;
    setProvider(settings.imageProvider === "comfyui" ? "comfyui" : "agy");
    setModelName(settings.comfyuiCheckpoint || "");
    setLoraName(settings.comfyuiLora || "");
    setLoraStrength(settings.comfyuiLoraStrength ?? 0.75);
    setWidth(settings.comfyuiWidth || 768);
    setHeight(settings.comfyuiHeight || 1024);
    setSteps(settings.comfyuiSteps || 24);
    setCfg(settings.comfyuiCfg || 6.5);
    if (settings.comfyuiNegativePrompt) {
      setNegativePrompt(settings.comfyuiNegativePrompt);
    }
  }, [settings]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!prompt.trim() || isGenerating) return;
    await onGenerate({
      prompt: prompt.trim(),
      negativePrompt: negativePrompt.trim(),
      provider,
      modelName: provider === "comfyui" ? modelName : undefined,
      loraName: provider === "comfyui" ? loraName : undefined,
      loraStrength: provider === "comfyui" && loraName ? loraStrength : undefined,
      width,
      height,
      steps,
      cfg,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const appendTag = (tag: string) => {
    setPrompt((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return tag;
      if (trimmed.toLowerCase().includes(tag.toLowerCase())) return prev;
      return `${trimmed}, ${tag}`;
    });
  };

  const loadFromImage = (img: StudioImage) => {
    setPrompt(img.prompt);
    if (img.negativePrompt) setNegativePrompt(img.negativePrompt);
    setProvider(img.provider === "comfyui" ? "comfyui" : "agy");
    if (img.provider === "comfyui" && img.modelName) {
      setModelName(img.modelName);
    }
    if (img.width && img.height) {
      setWidth(img.width);
      setHeight(img.height);
    }
    setPreview(null);
  };

  const activeModelLabel =
    provider === "comfyui"
      ? modelName
        ? modelName.replace(/\.(safetensors|ckpt)$/i, "")
        : "로컬 화풍 모델 (자동)"
      : "기본 일러스트";

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#0F0F11]">
      {/* Left Generator Controls */}
      <aside className="w-[360px] shrink-0 border-r border-white/[0.07] bg-[#121214] flex flex-col overflow-hidden">
        <form
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4"
        >
          <div>
            <h2 className="text-[15px] font-semibold text-zinc-100 flex items-center gap-1.5">
              <Palette className="w-4 h-4 text-amber-300" />
              <span>이미지 스튜디오</span>
            </h2>
            <p className="text-[11.5px] text-zinc-400 mt-0.5">
              이야기 없이도 원하는 모델과 설명으로 자유롭게 이미지를 만들어 보세요.
            </p>
          </div>

          {/* Model Switcher Accordion */}
          <Accordion type="single" collapsible>
            <AccordionItem value="model">
              <AccordionTrigger className="py-2.5">
                <div className="min-w-0 text-left">
                  <div className="text-[10.5px] font-normal text-zinc-500">
                    선택된 화풍 모델
                  </div>
                  <div className="text-[12.5px] font-semibold text-amber-200 truncate mt-0.5">
                    {activeModelLabel}
                  </div>
                </div>
              </AccordionTrigger>
              <AccordionContent className="p-2.5 bg-[#111114] max-h-[360px] overflow-y-auto">
                <ModelGalleryPicker
                  compact
                  narrow
                  selectedProvider={provider}
                  selectedModel={modelName}
                  onSelect={(prov, file) => {
                    setProvider(prov);
                    setModelName(file);
                  }}
                />
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {/* Prompt Textarea */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[12px] font-medium text-zinc-300">
                그림 설명
              </label>
              <span className="text-[10px] text-zinc-500">Ctrl+Enter로 바로 생성</span>
            </div>
            <Textarea
              rows={5}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="예: 1girl, silver long hair, crimson evening dress, moonlit gothic balcony, candlelight, intense gaze..."
              className="bg-[#18181D] rounded-xl"
            />
            {/* Quick Style Tags */}
            <div className="flex flex-wrap gap-1 mt-2">
              {QUICK_TAG_CHIPS.map((c) => (
                <Button
                  key={c.label}
                  size="xs"
                  variant="secondary"
                  onClick={() => appendTag(c.tag)}
                  className="h-6 px-2 text-[10.5px] font-normal"
                >
                  + {c.label}
                </Button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio / Size Presets */}
          {provider === "comfyui" && (
            <LoraPicker
              loraName={loraName}
              loraStrength={loraStrength}
              onChangeLora={setLoraName}
              onChangeStrength={setLoraStrength}
            />
          )}

          {provider === "comfyui" && (
            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">
                비율 · 크기
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {SIZE_PRESETS.map((sz) => {
                  const active = width === sz.w && height === sz.h;
                  return (
                    <Button
                      key={sz.label}
                      size="sm"
                      variant={active ? "secondary" : "outline"}
                      onClick={() => {
                        setWidth(sz.w);
                        setHeight(sz.h);
                      }}
                      className={cn(
                        "text-[11.5px]",
                        active && "bg-white/[0.12] border-white/[0.28] text-white"
                      )}
                    >
                      {sz.label}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Collapsible Fine-Tune */}
          {provider === "comfyui" && (
            <Accordion type="single" collapsible>
              <AccordionItem value="advanced">
                <AccordionTrigger className="py-2 text-[11.5px] text-zinc-300">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400" />
                  <span>세부 화질 조절</span>
                </AccordionTrigger>
                <AccordionContent className="pt-3 space-y-3.5 bg-[#141418]">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium text-zinc-300">
                        그리기 정밀도
                      </label>
                      <Badge variant="amber" className="tabular-nums">
                        {steps}
                      </Badge>
                    </div>
                    <Slider
                      min={10}
                      max={50}
                      step={1}
                      value={[steps]}
                      onValueChange={([v]) => setSteps(v)}
                    />
                    <div className="flex justify-between text-[10px] text-zinc-500">
                      <span>빠른 생성</span>
                      <span>추천 24~28</span>
                      <span>세밀한 묘사</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium text-zinc-300">
                        설명 반영 강도
                      </label>
                      <Badge variant="amber" className="tabular-nums">
                        {cfg.toFixed(1)}
                      </Badge>
                    </div>
                    <Slider
                      min={2}
                      max={12}
                      step={0.5}
                      value={[cfg]}
                      onValueChange={([v]) => setCfg(v)}
                    />
                    <div className="flex justify-between text-[10px] text-zinc-500">
                      <span>부드러운 선화</span>
                      <span>추천 5.0~6.5</span>
                      <span>강한 대비</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-300 mb-1">
                      피하고 싶은 요소
                    </label>
                    <Textarea
                      rows={2}
                      value={negativePrompt}
                      onChange={(e) => setNegativePrompt(e.target.value)}
                      className="text-[11.5px] text-zinc-300"
                    />
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          )}

          <Button
            type="submit"
            size="lg"
            disabled={isGenerating || !prompt.trim()}
            className="w-full"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>그리는 중...</span>
              </>
            ) : (
              <>
                <Wand2 className="w-4 h-4" />
                <span>이미지 만들기</span>
              </>
            )}
          </Button>
        </form>
      </aside>

      {/* Right Gallery Canvas */}
      <div className="flex-1 min-w-0 overflow-y-auto p-6">
        <div className="max-w-5xl mx-auto space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] text-zinc-400">
              <span>만든 이미지</span>
              <Badge variant="secondary">{images.length}장</Badge>
            </div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#17171B] border border-white/[0.08] text-[11.5px] text-zinc-300 select-none">
              {blurMedia ? (
                <EyeOff className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <Eye className="w-3.5 h-3.5 text-zinc-400" />
              )}
              <span>이미지 블러 처리</span>
              <Switch checked={blurMedia} onCheckedChange={onToggleBlurMedia} />
            </div>
          </div>

          {/* Live Generating Placeholder */}
          {isGenerating && (
            <div className="p-5 rounded-xl border border-amber-400/25 atelier-shimmer flex items-center gap-3">
              <Loader2 className="w-5 h-5 text-amber-300 animate-spin shrink-0" />
              <div>
                <div className="text-[13px] font-medium text-zinc-100">
                  {progressText || "이미지를 정성스럽게 그리는 중이에요..."}
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5 truncate max-w-xl">
                  {prompt}
                </div>
              </div>
            </div>
          )}

          {images.length === 0 && !isGenerating ? (
            <div className="my-16 p-12 rounded-2xl border border-dashed border-white/[0.08] bg-[#141417] text-center">
              <ImageIcon className="w-9 h-9 text-zinc-600 mx-auto mb-3" />
              <h3 className="text-[15px] font-semibold text-zinc-200">
                아직 만든 이미지가 없어요
              </h3>
              <p className="text-[12px] text-zinc-500 mt-1.5 max-w-sm mx-auto leading-relaxed">
                왼쪽에서 원하는 화풍 모델을 고르고 그림 설명을 입력한 뒤
                <strong className="text-zinc-300"> 이미지 만들기</strong>를 눌러 보세요.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {images.map((img) => {
                const url = toAssetUrl(img.filePath);
                const shortModel = img.modelName
                  ? img.modelName.replace(/\.(safetensors|ckpt)$/i, "")
                  : "기본 일러스트";
                return (
                  <div
                    key={img.id}
                    onClick={() => setPreview(img)}
                    className="group rounded-xl overflow-hidden bg-[#151518] border border-white/[0.08] hover:border-white/[0.22] transition cursor-pointer flex flex-col"
                  >
                    <div className="relative aspect-[3/4] bg-[#0C0C0E] overflow-hidden">
                      {url && (
                        <ThumbImg
                          filePath={img.filePath}
                          alt={img.prompt}
                          className={cn(
                            "w-full h-full object-cover group-hover:scale-[1.02] transition duration-300",
                            blurMedia && "blur-lg group-hover:blur-none"
                          )}
                        />
                      )}
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 backdrop-blur-sm border border-white/[0.1] text-[10px] text-zinc-200 max-w-[80%] truncate">
                        {shortModel}
                      </span>
                      {isAnimatedImagePath(img.filePath) && (
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-emerald-500/85 text-zinc-950 font-bold text-[10px] flex items-center gap-1 shadow">
                          <Film className="w-3 h-3" />
                          <span>모션</span>
                        </span>
                      )}
                    </div>
                    <div className="p-3 flex items-center justify-between gap-1.5">
                      <p className="text-[11.5px] text-zinc-300 line-clamp-2 flex-1 leading-snug">
                        {img.prompt}
                      </p>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {!isAnimatedImagePath(img.filePath) && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAnimateImage(img);
                            }}
                            title="움직이는 이미지로 만들기"
                            className="text-amber-300 hover:text-amber-200"
                          >
                            <Film className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button
                          size="icon-sm"
                          variant="destructive-ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDelete(img.id);
                          }}
                          title="삭제"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Lightbox Dialog */}
      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && setPreview(null)}>
        {preview && (
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                <span className="truncate">
                  {preview.modelName
                    ? preview.modelName.replace(/\.(safetensors|ckpt)$/i, "")
                    : "기본 일러스트"}
                </span>
                <Badge variant="secondary" className="shrink-0 font-normal">
                  {preview.width}×{preview.height}
                </Badge>
              </DialogTitle>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto p-5 flex flex-col items-center gap-3.5">
              {toAssetUrl(preview.filePath) && (
                <img
                  src={toAssetUrl(preview.filePath)!}
                  alt={preview.prompt}
                  className="max-h-[58vh] rounded-lg object-contain"
                />
              )}
              <div className="w-full p-3 rounded-lg bg-[#101012] border border-white/[0.06] text-[12px] text-zinc-300 leading-relaxed">
                <div className="text-[10px] text-zinc-500 mb-0.5">그림 설명</div>
                {preview.prompt}
              </div>
            </div>

            <DialogFooter className="justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                {!isAnimatedImagePath(preview.filePath) && (
                  <Button
                    size="sm"
                    variant="amber"
                    onClick={() => {
                      const target = preview;
                      setPreview(null);
                      onAnimateImage(target);
                    }}
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>움직이게 만들기</span>
                  </Button>
                )}
                <Button size="sm" onClick={() => loadFromImage(preview)}>
                  <Copy className="w-3.5 h-3.5" />
                  <span>이 설정 불러오기</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const target = preview;
                    setPreview(null);
                    void onGenerate({
                      prompt: target.prompt,
                      negativePrompt: target.negativePrompt,
                      provider: target.provider === "comfyui" ? "comfyui" : "agy",
                      modelName: target.modelName,
                      width: target.width,
                      height: target.height,
                      steps,
                      cfg,
                    });
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>다시 그리기</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void onOpenInExplorer(preview.filePath)}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>폴더에서 보기</span>
                </Button>
              </div>
              <Button
                size="sm"
                variant="destructive-ghost"
                onClick={() => {
                  const id = preview.id;
                  setPreview(null);
                  void onDelete(id);
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>삭제</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
};
