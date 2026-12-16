import React, { useEffect, useState } from "react";
import {
  ArrowDownCircle,
  CheckCircle2,
  FolderOpen,
  MessageSquareText,
  RefreshCw,
  Server,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { ModelGalleryPicker } from "./ModelGalleryPicker";
import { LoraPicker } from "./LoraPicker";
import type {
  AgyStatus,
  AppSettings,
  LlmStatus,
  SaveSettingsInput,
  UpdateInfo,
} from "../types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings | null;
  agyStatus: AgyStatus | null;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  onClose: () => void;
  onSave: (input: SaveSettingsInput) => Promise<void>;
  onRecheckAgy: () => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  onOpenUpdateModal: () => void;
  onOpenDataDir: (dir: string) => Promise<void>;
}

const SIZE_PRESETS = [
  { label: "세로 표지 (추천)", w: 768, h: 1024 },
  { label: "세로 큰 화면", w: 832, h: 1216 },
  { label: "정사각형", w: 1024, h: 1024 },
  { label: "가로 장면", w: 1152, h: 768 },
];

const LLM_ENDPOINT_PRESETS = [
  { label: "Ollama", url: "http://127.0.0.1:11434/v1" },
  { label: "LM Studio", url: "http://127.0.0.1:1234/v1" },
  { label: "KoboldCpp", url: "http://127.0.0.1:5001/v1" },
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1" },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  agyStatus,
  updateInfo,
  checkingUpdate,
  onClose,
  onSave,
  onRecheckAgy,
  onCheckUpdate,
  onOpenUpdateModal,
  onOpenDataDir,
}) => {
  const [agyPath, setAgyPath] = useState("agy");
  const [defaultModel, setDefaultModel] = useState("");
  const [defaultEffort, setDefaultEffort] = useState("medium");

  const [chatProvider, setChatProvider] = useState<"agy" | "openai_compat">("agy");
  const [llmBaseUrl, setLlmBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [llmApiKey, setLlmApiKey] = useState("");
  const [llmModel, setLlmModel] = useState("");
  const [llmTemperature, setLlmTemperature] = useState(0.85);
  const [llmStatus, setLlmStatus] = useState<LlmStatus | null>(null);
  const [checkingLlm, setCheckingLlm] = useState(false);

  const [imageProvider, setImageProvider] = useState<"agy" | "comfyui">("agy");
  const [comfyuiUrl, setComfyuiUrl] = useState("http://127.0.0.1:8188");
  const [comfyuiCheckpoint, setComfyuiCheckpoint] = useState("");
  const [comfyuiLora, setComfyuiLora] = useState("");
  const [comfyuiLoraStrength, setComfyuiLoraStrength] = useState(0.75);
  const [comfyuiWidth, setComfyuiWidth] = useState(768);
  const [comfyuiHeight, setComfyuiHeight] = useState(1024);
  const [comfyuiSteps, setComfyuiSteps] = useState(24);
  const [comfyuiCfg, setComfyuiCfg] = useState(6.5);
  const [comfyuiNegativePrompt, setComfyuiNegativePrompt] = useState(
    "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality"
  );

  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (open && settings) {
      setAgyPath(settings.agyPath);
      setDefaultModel(settings.defaultModel);
      setDefaultEffort(settings.defaultEffort || "medium");
      setChatProvider(
        settings.chatProvider === "openai_compat" ? "openai_compat" : "agy"
      );
      setLlmBaseUrl(settings.llmBaseUrl || "http://127.0.0.1:11434/v1");
      setLlmApiKey(settings.llmApiKey || "");
      setLlmModel(settings.llmModel || "");
      setLlmTemperature(settings.llmTemperature ?? 0.85);
      setLlmStatus(null);
      setImageProvider(settings.imageProvider === "comfyui" ? "comfyui" : "agy");
      setComfyuiUrl(settings.comfyuiUrl || "http://127.0.0.1:8188");
      setComfyuiCheckpoint(settings.comfyuiCheckpoint || "");
      setComfyuiLora(settings.comfyuiLora || "");
      setComfyuiLoraStrength(settings.comfyuiLoraStrength ?? 0.75);
      setComfyuiWidth(settings.comfyuiWidth || 768);
      setComfyuiHeight(settings.comfyuiHeight || 1024);
      setComfyuiSteps(settings.comfyuiSteps || 24);
      setComfyuiCfg(settings.comfyuiCfg || 6.5);
      setComfyuiNegativePrompt(
        settings.comfyuiNegativePrompt ||
          "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality"
      );
    }
  }, [open, settings]);

  const handleCheckLlm = async () => {
    setCheckingLlm(true);
    try {
      const res = await api.checkLlmStatus(llmBaseUrl, llmApiKey);
      setLlmStatus(res);
      if (res.available && res.models.length > 0 && !llmModel.trim()) {
        setLlmModel(res.models[0]);
      }
    } catch {
      setLlmStatus({
        available: false,
        baseUrl: llmBaseUrl,
        message: "연결 확인 중 문제가 생겼어요.",
        models: [],
      });
    } finally {
      setCheckingLlm(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        agyPath,
        defaultModel,
        defaultEffort,
        chatProvider,
        llmBaseUrl,
        llmApiKey,
        llmModel,
        llmTemperature,
        imageProvider,
        comfyuiUrl,
        comfyuiCheckpoint,
        comfyuiLora,
        comfyuiLoraStrength,
        comfyuiWidth,
        comfyuiHeight,
        comfyuiSteps,
        comfyuiCfg,
        comfyuiNegativePrompt,
      });
      await onRecheckAgy();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRecheckAgy();
    } finally {
      setChecking(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-zinc-300" />
            <span>환경 설정</span>
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSave} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* App Version & Auto Update Card */}
            <div className="p-3.5 rounded-lg bg-[#111114] border border-white/[0.08]">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-zinc-100 flex items-center gap-2">
                    <span>StoryChat 버전</span>
                    <Badge variant="default">
                      v{updateInfo?.currentVersion || "0.1.0"}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                    {updateInfo?.message || "새 버전이 있는지 확인해 보세요."}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {updateInfo?.hasUpdate && (
                    <Button
                      size="xs"
                      variant="amber-solid"
                      onClick={() => {
                        onClose();
                        onOpenUpdateModal();
                      }}
                      className="h-7 px-2.5"
                    >
                      <ArrowDownCircle className="w-3.5 h-3.5" />
                      <span>지금 업데이트</span>
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={checkingUpdate}
                    onClick={() => void onCheckUpdate()}
                    className="h-7 px-2.5"
                  >
                    <RefreshCw
                      className={cn("w-3 h-3", checkingUpdate && "animate-spin")}
                    />
                    <span>업데이트 확인</span>
                  </Button>
                </div>
              </div>
            </div>

            {/* Storyteller Connection Status */}
            <div
              className={cn(
                "p-3 rounded-lg border flex items-center justify-between gap-3",
                agyStatus?.available
                  ? "bg-emerald-950/30 border-emerald-500/25"
                  : "bg-rose-950/30 border-rose-500/25"
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {agyStatus?.available ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-zinc-100">
                    {agyStatus?.available ? "이야기 작가 준비됨" : "연결 확인이 필요해요"}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate">
                    {agyStatus?.message || "상태를 확인하는 중이에요..."}
                  </div>
                </div>
              </div>
              <Button
                size="xs"
                variant="secondary"
                onClick={handleCheck}
                disabled={checking}
                className="h-7 px-2.5 shrink-0"
              >
                <RefreshCw className={cn("w-3 h-3", checking && "animate-spin")} />
                <span>다시 확인</span>
              </Button>
            </div>

            {/* Chat Model Provider Section */}
            <div className="space-y-2.5">
              <label className="block text-[12px] font-medium text-zinc-300">
                기본 이야기 작가 (채팅 모델)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setChatProvider("agy")}
                  className={cn(
                    "p-3 rounded-lg border text-left transition cursor-pointer",
                    chatProvider === "agy"
                      ? "bg-white/[0.1] border-amber-400/50 text-white"
                      : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  <div className="text-[12.5px] font-semibold flex items-center gap-1.5">
                    <MessageSquareText className="w-3.5 h-3.5 text-amber-300" />
                    <span>기본 작가</span>
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-1">
                    따로 설치하지 않고 바로 이야기 전개
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setChatProvider("openai_compat")}
                  className={cn(
                    "p-3 rounded-lg border text-left transition cursor-pointer",
                    chatProvider === "openai_compat"
                      ? "bg-white/[0.1] border-amber-400/50 text-white"
                      : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  <div className="text-[12.5px] font-semibold flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-sky-300" />
                    <span>내 채팅 모델 (Ollama · LM Studio 등)</span>
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-1">
                    로컬 모델이나 외부 호환 서버로 자유롭게 대화
                  </div>
                </button>
              </div>

              {chatProvider === "openai_compat" && (
                <div className="p-3.5 rounded-lg bg-[#111114] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {LLM_ENDPOINT_PRESETS.map((p) => (
                      <Button
                        key={p.label}
                        size="xs"
                        variant={llmBaseUrl === p.url ? "secondary" : "outline"}
                        onClick={() => setLlmBaseUrl(p.url)}
                        className={cn(
                          llmBaseUrl === p.url &&
                            "bg-white/[0.12] border-white/[0.28] text-white"
                        )}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      연결 주소
                    </label>
                    <div className="flex gap-1.5">
                      <Input
                        type="text"
                        value={llmBaseUrl}
                        onChange={(e) => setLlmBaseUrl(e.target.value)}
                        placeholder="http://127.0.0.1:11434/v1"
                        className="flex-1 h-8 bg-[#18181C] text-[12px]"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={checkingLlm}
                        onClick={() => void handleCheckLlm()}
                        className="shrink-0"
                      >
                        <RefreshCw
                          className={cn("w-3 h-3", checkingLlm && "animate-spin")}
                        />
                        <span>모델 불러오기</span>
                      </Button>
                    </div>

                    {llmStatus && (
                      <div
                        className={cn(
                          "mt-2 px-2.5 py-1.5 rounded-md text-[11px] flex items-center gap-1.5",
                          llmStatus.available
                            ? "bg-emerald-950/40 text-emerald-300 border border-emerald-500/25"
                            : "bg-rose-950/40 text-rose-300 border border-rose-500/25"
                        )}
                      >
                        {llmStatus.available ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{llmStatus.message}</span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        사용할 채팅 모델
                      </label>
                      {llmStatus && llmStatus.models.length > 0 ? (
                        <Select value={llmModel} onValueChange={setLlmModel}>
                          <SelectTrigger>
                            <SelectValue placeholder="채팅 모델 선택" />
                          </SelectTrigger>
                          <SelectContent>
                            {llmStatus.models.map((m) => (
                              <SelectItem key={m} value={m}>
                                {m}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          type="text"
                          value={llmModel}
                          onChange={(e) => setLlmModel(e.target.value)}
                          placeholder="예: llama3.1, gemma3, mistral-nemo"
                          className="h-8 bg-[#18181C] text-[12px]"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        API 키 (로컬 실행 시 비워두기)
                      </label>
                      <Input
                        type="password"
                        value={llmApiKey}
                        onChange={(e) => setLlmApiKey(e.target.value)}
                        placeholder="선택 사항"
                        className="h-8 bg-[#18181C] text-[12px]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>표현 자유도 (창의성)</span>
                      <Badge variant="amber" className="tabular-nums">
                        {llmTemperature.toFixed(2)}
                      </Badge>
                    </div>
                    <Slider
                      min={0.2}
                      max={1.3}
                      step={0.05}
                      value={[llmTemperature]}
                      onValueChange={([v]) => setLlmTemperature(v)}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Visual Card Gallery for Default Illustration Model */}
            <div className="space-y-3">
              <label className="block text-[12px] font-medium text-zinc-300">
                기본 이미지 모델 선택 & 설치
              </label>
              <ModelGalleryPicker
                selectedProvider={imageProvider}
                selectedModel={comfyuiCheckpoint}
                onSelect={(prov, modelFile) => {
                  setImageProvider(prov);
                  setComfyuiCheckpoint(modelFile);
                }}
              />

              {imageProvider === "comfyui" && (
                <LoraPicker
                  label="기본 보조 스타일 (LoRA)"
                  loraName={comfyuiLora}
                  loraStrength={comfyuiLoraStrength}
                  onChangeLora={setComfyuiLora}
                  onChangeStrength={setComfyuiLoraStrength}
                />
              )}

              {imageProvider === "comfyui" && (
                <div className="p-3 rounded-lg bg-[#111114] border border-white/[0.07] space-y-3">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      이미지 비율 · 크기
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {SIZE_PRESETS.map((sz) => {
                        const active = comfyuiWidth === sz.w && comfyuiHeight === sz.h;
                        return (
                          <Button
                            key={sz.label}
                            size="xs"
                            variant={active ? "secondary" : "outline"}
                            onClick={() => {
                              setComfyuiWidth(sz.w);
                              setComfyuiHeight(sz.h);
                            }}
                            className={cn(
                              active && "bg-white/[0.12] border-white/[0.28] text-white"
                            )}
                          >
                            {sz.label}
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  <Accordion type="single" collapsible>
                    <AccordionItem value="fine-tune" className="bg-[#151519]">
                      <AccordionTrigger className="py-2 text-[11px] text-zinc-400">
                        <span>세부 화질 · 연결 주소 조절</span>
                      </AccordionTrigger>
                      <AccordionContent className="pt-2.5 space-y-2.5">
                        <div>
                          <label className="block text-[11px] text-zinc-400 mb-1">
                            로컬 연결 주소
                          </label>
                          <Input
                            type="text"
                            value={comfyuiUrl}
                            onChange={(e) => setComfyuiUrl(e.target.value)}
                            placeholder="http://127.0.0.1:8188"
                            className="h-8 bg-[#18181C] text-[12px]"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <label className="text-[11px] text-zinc-400">
                                그리기 정밀도
                              </label>
                              <Badge variant="amber" className="tabular-nums">
                                {comfyuiSteps}
                              </Badge>
                            </div>
                            <Slider
                              min={10}
                              max={50}
                              step={1}
                              value={[comfyuiSteps]}
                              onValueChange={([v]) => setComfyuiSteps(v)}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <label className="text-[11px] text-zinc-400">
                                설명 반영 강도
                              </label>
                              <Badge variant="amber" className="tabular-nums">
                                {comfyuiCfg.toFixed(1)}
                              </Badge>
                            </div>
                            <Slider
                              min={2}
                              max={12}
                              step={0.5}
                              value={[comfyuiCfg]}
                              onValueChange={([v]) => setComfyuiCfg(v)}
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] text-zinc-400 mb-1">
                            피하고 싶은 요소
                          </label>
                          <Textarea
                            rows={2}
                            value={comfyuiNegativePrompt}
                            onChange={(e) => setComfyuiNegativePrompt(e.target.value)}
                            className="bg-[#18181C] text-[11.5px] text-zinc-300"
                          />
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </div>
              )}
            </div>

            {/* Writing Depth */}
            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">
                글쓰기 스타일
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: "low", label: "빠른 전개", desc: "경쾌한 속도" },
                  { id: "medium", label: "균형 잡힌 서사", desc: "추천 기본값" },
                  { id: "high", label: "깊이 있는 묘사", desc: "풍부한 문장" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDefaultEffort(opt.id)}
                    className={cn(
                      "p-2.5 rounded-lg border text-left transition cursor-pointer",
                      defaultEffort === opt.id
                        ? "bg-white/[0.1] border-white/[0.25] text-white"
                        : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    <div className="text-[12px] font-medium">{opt.label}</div>
                    <div className="text-[10px] text-zinc-500 mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Local Storage Folder */}
            {settings?.dataDir && (
              <div className="p-3 rounded-lg bg-[#111114] border border-white/[0.07] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-zinc-300">
                    내 책 & 이미지 저장 폴더
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                    {settings.dataDir}
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => onOpenDataDir(settings.dataDir)}
                  className="h-7 px-2.5 shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
                  <span>열기</span>
                </Button>
              </div>
            )}

            {/* Collapsible Advanced Settings */}
            <Accordion type="single" collapsible>
              <AccordionItem value="advanced" className="bg-[#111114]">
                <AccordionTrigger className="py-2 text-[11.5px] text-zinc-400">
                  <span>고급 연결 설정</span>
                </AccordionTrigger>
                <AccordionContent className="pt-2.5 space-y-3">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      연결 프로그램 경로
                    </label>
                    <Input
                      type="text"
                      value={agyPath}
                      onChange={(e) => setAgyPath(e.target.value)}
                      placeholder="기본값"
                      className="h-8 bg-[#18181C] text-[12px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      선호 작가 모델 (비우면 자동)
                    </label>
                    <Input
                      type="text"
                      value={defaultModel}
                      onChange={(e) => setDefaultModel(e.target.value)}
                      placeholder="자동 선택"
                      className="h-8 bg-[#18181C] text-[12px]"
                    />
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>

          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={onClose}>
              닫기
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "저장 중..." : "저장"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
