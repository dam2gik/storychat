import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Shield,
  Sparkles,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api";
import { downloadStore, useBackgroundDownloads } from "@/lib/downloadStore";
import {
  CURATED_IMAGE_MODELS,
  CURATED_LOCAL_CHAT_MODELS,
  PERFORMANCE_PRESETS,
  evaluateLocalModelFit,
  pickBestLocalModelForPreset,
  type AppSettings,
  type CharacterGender,
  type EmbeddedPromptEngineStatus,
  type HardwareProfile,
  type LocalArtEngineStatus,
  type PerformancePreset,
  type SaveSettingsInput,
} from "../types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

interface SetupWizardProps {
  open: boolean;
  settings: AppSettings;
  agyAvailable?: boolean;
  blurMedia: boolean;
  onSaveSettings: (input: SaveSettingsInput) => Promise<void>;
  onChangeBlurMedia: (next: boolean) => void;
  onClose: () => void;
}

const STEPS = [
  { id: 0, label: "기본 취향", icon: Shield },
  { id: 1, label: "이야기 작가", icon: MessageSquareText },
  { id: 2, label: "이미지 화풍", icon: ImageIcon },
  { id: 3, label: "준비 완료", icon: Sparkles },
] as const;

const FEATURED_LLM_IDS = [
  "amadeus-4b",
  "fallen-gemma3-12b-fast",
  "qwen3-4b",
  "exaone-35-78b",
];

const LLM_FIT_HINTS: Record<string, string> = {
  "fallen-gemma3-12b-fast": "8GB GPU에 권장하는 12B Q3 역할극 모델",
  "fallen-gemma3-12b": "8GB+ GPU 추천 · 12B 고정밀 Q4 무검열 RP 파인튜닝",
  "qwen3-30b-a3b-erotic": "32GB RAM 전용 · 30B 최강 지능 + 성인 픽션 특화 (응답은 다소 느림)",
  "qwen3-30b-a3b-abliterated": "32GB RAM 범용 30B MoE · 탄탄한 장편 전개와 추론력",
  "gemma3-12b-abliterated": "부드러운 한국어 감성 묘사 · 12B abliterated 버전",
  "amadeus-4b": "6GB GPU 권장 · 거절 완화 4B Q6",
  "exaone-35-78b": "한국어 특화 · 7.8B Q4",
  "qwen3-14b-abliterated": "14B 고지능 밀집 모델 · 복잡한 세계관 설정 유지에 강함",
  "gemma2-9b-abliterated": "9B 경량 무검열 · 빠른 응답과 무난한 표현력",
};

const FEATURED_IMAGE_MODEL_IDS = [
  "realvis-xl-5",
  "krea-2-turbo",
  "hassaku-xl",
  "wai-illustrious",
];

function matchInstalledCheckpoint(
  installedModels: string[],
  model: (typeof CURATED_IMAGE_MODELS)[number]
): string | null {
  if (!installedModels.length) return null;
  if (model.fileName) {
    const exact = installedModels.find(
      (f) => f.toLowerCase() === model.fileName!.toLowerCase()
    );
    if (exact) return exact;
  }
  if (model.matchKeywords?.length) {
    const kw = installedModels.find((f) => {
      const lower = f.toLowerCase();
      return model.matchKeywords!.some((k) => lower.includes(k.toLowerCase()));
    });
    if (kw) return kw;
  }
  return null;
}

export const SetupWizard: React.FC<SetupWizardProps> = ({
  open,
  settings,
  agyAvailable = false,
  blurMedia,
  onSaveSettings,
  onChangeBlurMedia,
  onClose,
}) => {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [liveAgyAvailable, setLiveAgyAvailable] = useState<boolean>(agyAvailable);

  // Step 1 state
  const [playerGender, setPlayerGender] = useState<CharacterGender>(
    settings.playerGender || ""
  );
  const [localBlur, setLocalBlur] = useState<boolean>(blurMedia);
  const [llmModelsDir, setLlmModelsDir] = useState<string>(settings.llmModelsDir || "");

  // Step 2 state (Writer)
  const [chatProvider, setChatProvider] = useState<"agy" | "embedded" | "openai_compat">(
    settings.chatProvider === "embedded"
      ? "embedded"
      : settings.chatProvider === "openai_compat"
      ? "openai_compat"
      : "embedded"
  );
  const [embeddedChatModel, setEmbeddedChatModel] = useState<string>(
    settings.embeddedChatModel || ""
  );
  const [embeddedLlmGpu, setEmbeddedLlmGpu] = useState<boolean>(
    settings.embeddedLlmGpu ?? true
  );
  const [geminiSupportEnabled, setGeminiSupportEnabled] = useState<boolean>(
    settings.geminiSupportEnabled ?? true
  );
  const [showAllLlms, setShowAllLlms] = useState(false);
  const [embeddedStatus, setEmbeddedStatus] = useState<EmbeddedPromptEngineStatus | null>(
    null
  );
  const [hwProfile, setHwProfile] = useState<HardwareProfile | null>(null);
  const [performancePreset, setPerformancePreset] = useState<PerformancePreset>(
    (settings.performancePreset as PerformancePreset) || "auto"
  );
  const [llmError, setLlmError] = useState<string | null>(null);

  // Step 3 state (Image Engine)
  const [imageProvider, setImageProvider] = useState<"agy" | "comfyui">(
    settings.imageProvider === "comfyui" ? "comfyui" : "comfyui"
  );
  const [comfyuiCheckpoint, setComfyuiCheckpoint] = useState<string>(
    settings.comfyuiCheckpoint || ""
  );
  const [artEngineStatus, setArtEngineStatus] = useState<LocalArtEngineStatus | null>(null);
  const [artError, setArtError] = useState<string | null>(null);

  const backgroundTasks = useBackgroundDownloads();
  const runningTasks = useMemo(
    () => backgroundTasks.filter((t) => t.status === "running"),
    [backgroundTasks]
  );
  const artEngineTask = backgroundTasks.find((t) => t.id === "art-engine");
  const artEngineInstalling = artEngineTask?.status === "running";

  // Refresh local engine statuses & hardware profile when wizard opens or downloads complete
  const refreshStatuses = async () => {
    try {
      const [emb, art, hw, agy] = await Promise.all([
        api.getEmbeddedPromptEngineStatus().catch(() => null),
        api.getLocalArtEngineStatus().catch(() => null),
        api.getHardwareProfile().catch(() => null),
        api.checkAgyStatus().catch(() => null),
      ]);
      if (agy) {
        setLiveAgyAvailable(agy.available);
        if (!agy.available && !settings.setupCompleted) {
          setGeminiSupportEnabled(false);
          setChatProvider((prev) => (prev === "agy" ? "embedded" : prev));
          setImageProvider("comfyui");
        }
      }
      if (hw) {
        setHwProfile(hw);
      }
      if (emb) {
        setEmbeddedStatus(emb);
        if (!embeddedChatModel && emb.installedModels.length > 0) {
          setEmbeddedChatModel(emb.installedModels.slice(-1)[0] || "");
        }
      }
      if (art) {
        setArtEngineStatus(art);
        if (!comfyuiCheckpoint && art.installedModels.length > 0) {
          setComfyuiCheckpoint(art.installedModels[0]);
        }
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setPlayerGender(settings.playerGender || "");
    setLocalBlur(blurMedia);
    setLlmModelsDir(settings.llmModelsDir || "");
    setLiveAgyAvailable(agyAvailable);
    setChatProvider(
      settings.chatProvider === "openai_compat"
        ? "openai_compat"
        : settings.chatProvider === "agy" && agyAvailable
        ? "agy"
        : "embedded"
    );
    setEmbeddedChatModel(settings.embeddedChatModel || "");
    setEmbeddedLlmGpu(settings.embeddedLlmGpu ?? true);
    setGeminiSupportEnabled(agyAvailable ? settings.geminiSupportEnabled ?? true : false);
    setPerformancePreset(
      (["auto", "low", "balanced", "high"].includes(settings.performancePreset)
        ? settings.performancePreset
        : "auto") as PerformancePreset
    );
    setImageProvider(settings.imageProvider === "agy" && agyAvailable ? "agy" : "comfyui");
    setComfyuiCheckpoint(settings.comfyuiCheckpoint || "");
    setLlmError(null);
    setArtError(null);
    void refreshStatuses();
  }, [open]);

  // Refresh installed lists whenever a background task finishes
  const doneCount = backgroundTasks.filter((t) => t.status === "done").length;
  useEffect(() => {
    if (open && doneCount > 0) {
      void refreshStatuses();
    }
  }, [open, doneCount]);

  if (!open) return null;

  const buildSettingsPayload = (markCompleted: boolean): SaveSettingsInput => ({
    agyPath: settings.agyPath || "agy",
    defaultModel: settings.defaultModel || "",
    defaultEffort: settings.defaultEffort || "medium",
    playerGender,
    chatProvider,
    llmBaseUrl: settings.llmBaseUrl || "http://127.0.0.1:11434/v1",
    llmApiKey: settings.llmApiKey || "",
    llmModel: settings.llmModel || "",
    llmTemperature: settings.llmTemperature ?? 0.85,
    embeddedChatModel,
    embeddedLlmGpu,
    geminiSupportEnabled,
    llmModelsDir: llmModelsDir.trim(),
    imagePromptProvider:
      (settings.imagePromptProvider as "same" | "embedded" | "openai_compat") || "same",
    imagePromptBaseUrl: settings.imagePromptBaseUrl || "http://127.0.0.1:11434/v1",
    imagePromptApiKey: settings.imagePromptApiKey || "",
    imagePromptModel: settings.imagePromptModel || "",
    imageProvider,
    comfyuiUrl: settings.comfyuiUrl || "http://127.0.0.1:8188",
    comfyuiCheckpoint,
    comfyuiLora: settings.comfyuiLora || "",
    comfyuiLoraStrength: settings.comfyuiLoraStrength ?? 0.75,
    comfyuiWidth: settings.comfyuiWidth || 768,
    comfyuiHeight: settings.comfyuiHeight || 1024,
    comfyuiSteps: settings.comfyuiSteps || 24,
    comfyuiCfg: settings.comfyuiCfg || 6.5,
    comfyuiNegativePrompt:
      settings.comfyuiNegativePrompt ||
      "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality",
    setupCompleted: markCompleted,
    blurMedia: localBlur,
    useImageBackground: settings.useImageBackground ?? false,
    performancePreset,
  });

  const persistLlmDirIfChanged = async () => {
    if (llmModelsDir.trim() !== (settings.llmModelsDir || "").trim()) {
      await onSaveSettings(buildSettingsPayload(settings.setupCompleted));
      await refreshStatuses();
    }
  };

  const handleNextStep = async () => {
    if (step === 0) {
      await persistLlmDirIfChanged();
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const handleDownloadLlmModel = async (
    model: (typeof CURATED_LOCAL_CHAT_MODELS)[number]
  ) => {
    setLlmError(null);
    await persistLlmDirIfChanged();
    setChatProvider("embedded");
    setEmbeddedChatModel(model.fileName);

    downloadStore.upsert({
      id: `model:${model.id}`,
      kind: "model",
      modelId: model.id,
      title: model.name,
      detail: "다운로드를 시작하고 있어요... (다음 단계로 넘어가도 계속 진행돼요)",
      percent: 0,
      status: "running",
    });

    // Fire in background so user can continue clicking Next immediately!
    void api
      .downloadEmbeddedLlmModel({
        modelId: model.id,
        downloadUrl: model.downloadUrl,
        fileName: model.fileName,
      })
      .then(async (savedFile) => {
        setEmbeddedChatModel(savedFile);
        await refreshStatuses();
      })
      .catch((e) => {
        const msg =
          typeof e === "string" ? e : `${model.name} 다운로드 중 문제가 생겼어요.`;
        setLlmError(msg);
        downloadStore.upsert({
          id: `model:${model.id}`,
          kind: "model",
          modelId: model.id,
          title: model.name,
          detail: msg,
          percent: null,
          status: "error",
        });
      });
  };

  const handleInstallComfyUi = () => {
    setArtError(null);
    setImageProvider("comfyui");
    downloadStore.upsert({
      id: "art-engine",
      kind: "art-engine",
      title: "로컬 화풍 엔진 (ComfyUI)",
      detail: "설치를 시작하고 있어요... (다음 단계로 넘어가도 계속 진행돼요)",
      percent: null,
      status: "running",
    });
    void api
      .installLocalArtEngine()
      .then((st) => {
        setArtEngineStatus(st);
        if (st.installed) {
          downloadStore.upsert({
            id: "art-engine",
            kind: "art-engine",
            title: "로컬 화풍 엔진 (ComfyUI)",
            detail: st.running
              ? "설치 및 실행 완료! 이제 아래에서 화풍 모델을 내려받아 바로 쓸 수 있어요."
              : "설치가 완료되었어요! 아래에서 화풍 모델을 내려받아 바로 쓸 수 있어요.",
            percent: 100,
            status: "done",
          });
        } else {
          setArtError("엔진 설치가 완전히 끝나지 않았어요. 잠시 후 다시 시도하거나 새로고침해 주세요.");
          downloadStore.upsert({
            id: "art-engine",
            kind: "art-engine",
            title: "로컬 화풍 엔진 (ComfyUI)",
            detail: "설치 상태를 확인하지 못했어요.",
            percent: null,
            status: "error",
          });
        }
      })
      .catch((e) => {
        const msg =
          typeof e === "string" ? e : "로컬 화풍 엔진 설치 중 문제가 생겼어요.";
        setArtError(msg);
        downloadStore.upsert({
          id: "art-engine",
          kind: "art-engine",
          title: "로컬 화풍 엔진 (ComfyUI)",
          detail: msg,
          percent: null,
          status: "error",
        });
      });
  };

  const handleDownloadImageModel = (
    model: (typeof CURATED_IMAGE_MODELS)[number]
  ) => {
    if (!model.directDownloadUrl || !model.fileName) return;
    setArtError(null);
    setImageProvider("comfyui");
    setComfyuiCheckpoint(model.fileName);

    downloadStore.upsert({
      id: `model:${model.id}`,
      kind: "model",
      modelId: model.id,
      title: model.name,
      detail: "다운로드를 시작하고 있어요... (완료 후 바로 사용할 수 있어요)",
      percent: 0,
      status: "running",
    });

    void api
      .downloadComfyuiModel({
        modelId: model.id,
        downloadUrl: model.directDownloadUrl,
        fileName: model.fileName,
      })
      .then(async (savedFile) => {
        setComfyuiCheckpoint(savedFile);
        await refreshStatuses();
      })
      .catch((e) => {
        const msg =
          typeof e === "string" ? e : `${model.name} 다운로드 중 문제가 생겼어요.`;
        setArtError(msg);
        downloadStore.upsert({
          id: `model:${model.id}`,
          kind: "model",
          modelId: model.id,
          title: model.name,
          detail: msg,
          percent: null,
          status: "error",
        });
      });
  };

  const handleFinish = async () => {
    setSaving(true);
    try {
      onChangeBlurMedia(localBlur);
      await onSaveSettings(buildSettingsPayload(true));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    setSaving(true);
    try {
      // Keep user's current settings, just mark setupCompleted = true so it won't pop up every launch
      await onSaveSettings({
        ...buildSettingsPayload(true),
        chatProvider:
          (settings.chatProvider as "agy" | "embedded" | "openai_compat") || "agy",
        imageProvider: (settings.imageProvider as "agy" | "comfyui") || "agy",
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const bestModelIdForPc = pickBestLocalModelForPreset(hwProfile, performancePreset);
  const displayedLlms = showAllLlms
    ? CURATED_LOCAL_CHAT_MODELS
    : CURATED_LOCAL_CHAT_MODELS.filter(
        (m) => FEATURED_LLM_IDS.includes(m.id) || m.id === bestModelIdForPc
      );

  const featuredImageModels = CURATED_IMAGE_MODELS.filter((m) =>
    FEATURED_IMAGE_MODEL_IDS.includes(m.id)
  );

  const selectedLlmLabel = (() => {
    if (chatProvider === "agy") return "기본 Gemini 작가 (설치 불필요)";
    if (chatProvider === "openai_compat")
      return `외부 서버 (${settings.llmModel || "설정에서 모델 선택"})`;
    const match = CURATED_LOCAL_CHAT_MODELS.find(
      (m) => m.fileName.toLowerCase() === embeddedChatModel.toLowerCase()
    );
    return match
      ? `${match.name}${geminiSupportEnabled ? " + Gemini 서포트" : ""}`
      : embeddedChatModel
      ? `${embeddedChatModel}${geminiSupportEnabled ? " + Gemini 서포트" : ""}`
      : "로컬 무검열 작가 (모델 설치 필요)";
  })();

  const selectedImageLabel = (() => {
    if (imageProvider === "agy") return "기본 AI 일러스트 (설치 불필요)";
    const match = CURATED_IMAGE_MODELS.find(
      (m) =>
        m.fileName && m.fileName.toLowerCase() === comfyuiCheckpoint.toLowerCase()
    );
    return match
      ? `로컬 고화질 화풍 · ${match.name}`
      : comfyuiCheckpoint
      ? `로컬 고화질 화풍 · ${comfyuiCheckpoint}`
      : "로컬 고화질 화풍 (ComfyUI)";
  })();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-amber-300/15 bg-[#121216] shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden">
        {/* Top Header + Step Indicator */}
        <div className="px-6 pt-5 pb-4 border-b border-white/[0.07] bg-gradient-to-b from-amber-500/[0.06] to-transparent">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-300/25 flex items-center justify-center shrink-0">
                <Wand2 className="w-4.5 h-4.5 text-amber-300" />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold tracking-tight text-zinc-100">
                  StoryChat 초기 설정 마법사
                </h2>
                <p className="text-[12px] text-zinc-400 mt-0.5">
                  취향과 PC 사양에 맞는 이야기 작가·화풍 모델을 차근차근 골라 보세요. 나중에 언제든 바꿀 수 있어요.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSkip()}
              disabled={saving}
              className="flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-zinc-200 px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition cursor-pointer shrink-0"
            >
              <span>건너뛰고 바로 시작</span>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 4-Step Progress Bar */}
          <div className="grid grid-cols-4 gap-2 mt-4">
            {STEPS.map((s) => {
              const Icon = s.icon;
              const isActive = step === s.id;
              const isDone = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStep(s.id)}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition cursor-pointer",
                    isActive
                      ? "bg-amber-400/12 border-amber-300/40 text-amber-100"
                      : isDone
                      ? "bg-emerald-500/[0.08] border-emerald-400/25 text-emerald-200"
                      : "bg-white/[0.02] border-white/[0.06] text-zinc-400 hover:border-white/[0.14]"
                  )}
                >
                  <div
                    className={cn(
                      "w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0",
                      isActive
                        ? "bg-amber-300 text-zinc-950"
                        : isDone
                        ? "bg-emerald-400/25 text-emerald-200"
                        : "bg-white/[0.07] text-zinc-400"
                    )}
                  >
                    {isDone ? <Check className="w-3 h-3" /> : s.id + 1}
                  </div>
                  <div className="min-w-0 flex items-center gap-1.5">
                    <Icon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    <span className="text-[12px] font-medium truncate">{s.label}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Step Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5">
          {/* STEP 1: 기본 취향 & 저장 위치 */}
          {step === 0 && (
            <>
              <div>
                <h3 className="text-[14px] font-semibold text-zinc-100">
                  1. 내 기본 취향과 모델 저장 위치 정하기
                </h3>
                <p className="text-[12px] text-zinc-400 mt-1">
                  모든 설정은 앱 데이터 폴더의{" "}
                  <code className="px-1.5 py-0.5 rounded bg-white/[0.06] text-amber-200/90 text-[11px]">
                    settings.json
                  </code>{" "}
                  파일 하나에 깔끔하게 저장돼요.
                </p>
              </div>

              {/* Player Gender */}
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    주인공(나) 기본 성별
                  </div>
                  <p className="text-[11.5px] text-zinc-400 mt-0.5">
                    이야기 추천과 대화 속 호칭·주인공 프로필이 내 성별에 맞게 자연스럽게 설정돼요.
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      { value: "male", label: "남성", desc: "남성 시점으로 진행" },
                      { value: "female", label: "여성", desc: "여성 시점으로 진행" },
                      { value: "", label: "매번 다르게", desc: "책마다 직접 선택" },
                    ] as const
                  ).map((opt) => {
                    const active = playerGender === opt.value;
                    return (
                      <button
                        key={opt.value || "any"}
                        type="button"
                        onClick={() => setPlayerGender(opt.value)}
                        className={cn(
                          "p-3 rounded-xl border text-left transition cursor-pointer",
                          active
                            ? "bg-amber-400/12 border-amber-300/45 text-amber-100"
                            : "bg-black/25 border-white/[0.07] text-zinc-300 hover:border-white/[0.16]"
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[13px] font-medium">{opt.label}</span>
                          {active && <CheckCircle2 className="w-4 h-4 text-amber-300" />}
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Blur Protection */}
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="text-[13px] font-medium text-zinc-100">
                    민감한 이미지 기본 블러 보호
                  </div>
                  <p className="text-[11.5px] text-zinc-400">
                    켜두면 주변 사람이 화면을 봐도 안심할 수 있도록 이미지가 흐리게 표시돼요. (사이드바에서 언제든 끄고 켤 수 있어요)
                  </p>
                </div>
                <Switch checked={localBlur} onCheckedChange={setLocalBlur} />
              </div>

              {/* Custom Models Folder */}
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100 flex items-center gap-1.5">
                      <FolderOpen className="w-4 h-4 text-amber-300" />
                      로컬 대화 모델 저장 폴더 (선택)
                    </div>
                    <p className="text-[11.5px] text-zinc-400 mt-0.5">
                      로컬 모델은 약 2.5~14GB 용량이 필요해요. C: 드라이브가 부족하면{" "}
                      <span className="text-zinc-300">D:\StoryChatModels</span> 처럼 여유 드라이브 경로를 적어주세요.
                    </p>
                  </div>
                </div>
                <Input
                  value={llmModelsDir}
                  onChange={(e) => setLlmModelsDir(e.target.value)}
                  placeholder={`비워두면 기본 폴더 사용 (${settings.dataDir}\\engines\\llama)`}
                  className="bg-black/35 border-white/[0.1] text-[12.5px]"
                />
              </div>
            </>
          )}

          {/* STEP 2: 이야기 작가 & 무검열 모델 설치 */}
          {step === 1 && (
            <>
              <div>
                <h3 className="text-[14px] font-semibold text-zinc-100">
                  2. 이야기를 써 줄 AI 작가 고르기
                </h3>
                <p className="text-[12px] text-zinc-400 mt-1">
                  자유로운 무검열 전개를 원한다면 <strong className="text-amber-200">로컬 무검열 작가 + Gemini 서포트</strong> 조합을 추천해요.
                </p>
              </div>

              {/* Writer Mode Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {[
                  {
                    id: "embedded" as const,
                    title: liveAgyAvailable
                      ? "로컬 무검열 + Gemini 서포트"
                      : "내장 로컬 무검열 작가",
                    badge: "추천 · 무료",
                    desc: liveAgyAvailable
                      ? "본문 대화는 내 PC에서 검열 없이 쓰고, Gemini가 장기 기억·선택지를 도와줘요."
                      : "별도 프로그램 없이 내 PC에서 무료·무검열로 이야기를 써요. (가장 안정적)",
                  },
                  {
                    id: "agy" as const,
                    title: "기본 Gemini 작가",
                    badge: liveAgyAvailable ? "연결됨" : "CLI 미설치",
                    desc: liveAgyAvailable
                      ? "용량 다운로드 없이 바로 시작! 일상·판타지·일반 로맨스에 가장 똑똑해요."
                      : "이 PC에 Gemini CLI(agy)가 없어 바로 사용할 수 없어요. 로컬 작가를 추천해요.",
                  },
                  {
                    id: "openai_compat" as const,
                    title: "외부 서버 연결",
                    badge: "고급",
                    desc: "Ollama, LM Studio, OpenRouter 등 직접 쓰는 서버가 있을 때 선택해요.",
                  },
                ].map((opt) => {
                  const active = chatProvider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setChatProvider(opt.id)}
                      className={cn(
                        "p-3.5 rounded-xl border text-left transition cursor-pointer flex flex-col gap-1.5",
                        active
                          ? "bg-amber-400/12 border-amber-300/45"
                          : "bg-white/[0.02] border-white/[0.08] hover:border-white/[0.16]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-zinc-100">
                          {opt.title}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px] px-1.5 py-0 border",
                            active
                              ? "border-amber-300/40 text-amber-200 bg-amber-400/10"
                              : "border-white/15 text-zinc-400"
                          )}
                        >
                          {opt.badge}
                        </Badge>
                      </div>
                      <p className="text-[11.5px] text-zinc-400 leading-relaxed">
                        {opt.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              {chatProvider === "embedded" && (
                <div className="space-y-3">
                  {/* Auto-Detected PC Hardware Profile & Performance Tier Selector */}
                  <div className="rounded-xl border border-amber-300/25 bg-amber-400/[0.05] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Cpu className="w-4 h-4 text-amber-300 shrink-0" />
                        <span className="text-[12.5px] font-semibold text-zinc-100 truncate">
                          {hwProfile
                            ? `내 PC 자동 감지: ${hwProfile.gpuName}`
                            : "내 PC 사양을 자동으로 확인하고 있어요..."}
                        </span>
                      </div>
                      {hwProfile && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {hwProfile.vramMb > 0 && (
                            <Badge
                              variant="outline"
                              className="text-[10px] border-emerald-400/35 text-emerald-200 bg-emerald-500/10"
                            >
                              VRAM {(hwProfile.vramMb / 1024).toFixed(1)} GB
                            </Badge>
                          )}
                          <Badge
                            variant="outline"
                            className="text-[10px] border-white/15 text-zinc-200"
                          >
                            RAM {hwProfile.ramGb} GB
                          </Badge>
                        </div>
                      )}
                    </div>
                    {hwProfile?.summary && (
                      <p className="text-[11.5px] text-amber-100/85 leading-relaxed">
                        {hwProfile.summary}
                      </p>
                    )}

                    {/* Performance Preset Picker (Auto / Low / Balanced / High) */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-zinc-300">
                        실행 성능 모드 (저사양 · 균형 · 최고사양 직접 선택 가능)
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {PERFORMANCE_PRESETS.map((p) => {
                          const active = performancePreset === p.id;
                          const isHwMatch = hwProfile?.recommendedTier === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setPerformancePreset(p.id)}
                              className={cn(
                                "px-2.5 py-2 rounded-lg border text-left transition cursor-pointer",
                                active
                                  ? "bg-amber-400/18 border-amber-300/55 text-amber-100"
                                  : "bg-black/30 border-white/[0.08] text-zinc-300 hover:border-white/[0.18]"
                              )}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[11.5px] font-semibold truncate">
                                  {p.shortLabel}
                                </span>
                                {isHwMatch && (
                                  <span className="text-[9.5px] px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                                    추천
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-zinc-400 mt-0.5 line-clamp-1">
                                {p.id === "auto"
                                  ? "내 사양 자동"
                                  : p.id === "low"
                                  ? "4K · 초쾌적"
                                  : p.id === "balanced"
                                  ? "6K · 균형"
                                  : "8K · 장편"}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* GPU + Gemini Support toggles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[12.5px] font-medium text-zinc-100 flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-amber-300" />
                          GPU 가속 사용 (Vulkan)
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          그래픽카드를 함께 써서 대화 속도를 크게 높여요.
                        </p>
                      </div>
                      <Switch
                        checked={embeddedLlmGpu}
                        onCheckedChange={setEmbeddedLlmGpu}
                      />
                    </div>
                    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[12.5px] font-medium text-zinc-100 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                          Gemini 기억·선택지 서포트
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          {liveAgyAvailable
                            ? "긴 이야기도 잊지 않게 뒤에서 요약·선택지를 챙겨요."
                            : "이 PC엔 Gemini CLI가 없어 로컬 모델 단독 모드로 자동 설정되었어요."}
                        </p>
                      </div>
                      <Switch
                        disabled={!liveAgyAvailable}
                        checked={liveAgyAvailable && geminiSupportEnabled}
                        onCheckedChange={setGeminiSupportEnabled}
                      />
                    </div>
                  </div>

                  {/* Curated Local Models with Plain Guides */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-zinc-200 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-amber-300" />
                        추천 무검열 대화 모델 (클릭하면 백그라운드로 설치돼요)
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAllLlms((v) => !v)}
                        className="text-[11.5px] text-amber-300/90 hover:text-amber-200 cursor-pointer"
                      >
                        {showAllLlms
                          ? "추천 3종만 보기"
                          : `전체 ${CURATED_LOCAL_CHAT_MODELS.length}종 모두 보기`}
                      </button>
                    </div>

                    {llmError && (
                      <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-500/30 text-[11.5px] text-rose-200">
                        {llmError}
                      </div>
                    )}

                    <div className="space-y-2">
                      {displayedLlms.map((model) => {
                        const isInstalled = Boolean(
                          embeddedStatus?.installedModels.some(
                            (f) => f.toLowerCase() === model.fileName.toLowerCase()
                          )
                        );
                        const isSelected =
                          embeddedChatModel.toLowerCase() ===
                          model.fileName.toLowerCase();
                        const dlTask = backgroundTasks.find(
                          (t) => t.id === `model:${model.id}` && t.status === "running"
                        );
                        const fit = evaluateLocalModelFit(model, hwProfile);
                        const isTopPick = model.id === bestModelIdForPc;

                        return (
                          <div
                            key={model.id}
                            className={cn(
                              "rounded-xl border p-3.5 transition",
                              isSelected
                                ? "bg-amber-400/[0.09] border-amber-300/45"
                                : isTopPick
                                ? "bg-emerald-500/[0.05] border-emerald-400/35"
                                : "bg-black/25 border-white/[0.08] hover:border-white/[0.15]"
                            )}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[13px] font-semibold text-zinc-100">
                                    {model.name}
                                  </span>
                                  {isTopPick && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] border-emerald-400/45 text-emerald-200 bg-emerald-500/15"
                                    >
                                      ★ 내 PC 1순위 추천
                                    </Badge>
                                  )}
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[10px]",
                                      fit.level === "fast"
                                        ? "border-emerald-400/35 text-emerald-300 bg-emerald-500/10"
                                        : fit.level === "slow"
                                        ? "border-rose-400/35 text-rose-300 bg-rose-500/10"
                                        : "border-amber-300/30 text-amber-200 bg-amber-400/10"
                                    )}
                                  >
                                    {fit.badge}
                                  </Badge>
                                  <span className="text-[11px] text-zinc-400">
                                    {model.sizeLabel}
                                  </span>
                                  {isInstalled && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] border-sky-400/35 text-sky-300 bg-sky-500/10"
                                    >
                                      설치됨
                                    </Badge>
                                  )}
                                </div>
                                <p className="text-[11.5px] text-zinc-300/90">
                                  {LLM_FIT_HINTS[model.id] || model.summary}
                                </p>
                                {hwProfile && (
                                  <p className="text-[10.5px] text-zinc-400">
                                    {fit.reason}
                                  </p>
                                )}
                              </div>

                              <div className="shrink-0">
                                {dlTask ? (
                                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-400/15 border border-amber-300/30 text-[11.5px] text-amber-200">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>
                                      {dlTask.percent != null
                                        ? `${dlTask.percent}%`
                                        : "설치 중"}
                                    </span>
                                  </div>
                                ) : isInstalled ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={isSelected ? "default" : "outline"}
                                    onClick={() => setEmbeddedChatModel(model.fileName)}
                                    className="h-8 text-[12px]"
                                  >
                                    {isSelected ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 mr-1" />
                                        선택됨
                                      </>
                                    ) : (
                                      "이 모델 쓰기"
                                    )}
                                  </Button>
                                ) : (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void handleDownloadLlmModel(model)}
                                    className="h-8 text-[12px] border-amber-300/35 text-amber-100 hover:bg-amber-400/15"
                                  >
                                    <Download className="w-3.5 h-3.5 mr-1" />
                                    설치하고 선택
                                  </Button>
                                )}
                              </div>
                            </div>

                            {dlTask && (
                              <div className="mt-2.5 space-y-1">
                                <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                  <div
                                    className="h-full bg-amber-300 transition-all duration-300"
                                    style={{ width: `${dlTask.percent ?? 8}%` }}
                                  />
                                </div>
                                <div className="text-[11px] text-zinc-400 truncate">
                                  {dlTask.detail}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <p className="text-[11px] text-zinc-400">
                      💡 모델을 내려받는 동안 기다리지 않고 바로 <strong className="text-zinc-200">다음 단계</strong>로 넘어가셔도 백그라운드에서 계속 설치돼요.
                    </p>
                  </div>
                </div>
              )}

              {chatProvider === "agy" && (
                <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/[0.07] p-4 text-[12.5px] text-emerald-100/90 space-y-1">
                  <div className="font-medium flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                    별도 다운로드 없이 바로 이야기할 수 있어요!
                  </div>
                  <p className="text-[11.5px] text-emerald-200/75">
                    나중에 무검열 로컬 모델이 필요해지면 환경 설정 → 이야기·도우미 탭에서 언제든 추가할 수 있어요.
                  </p>
                </div>
              )}

              {chatProvider === "openai_compat" && (
                <div className="rounded-xl border border-white/[0.1] bg-white/[0.03] p-4 text-[12px] text-zinc-300 space-y-1">
                  <div className="font-medium">외부 LLM 서버를 사용할게요</div>
                  <p className="text-[11.5px] text-zinc-400">
                    초기 마법사를 마친 뒤 환경 설정 → 이야기·도우미 탭에서 서버 주소(Ollama / LM Studio / OpenRouter)와 모델명을 입력해 주세요.
                  </p>
                </div>
              )}
            </>
          )}

          {/* STEP 3: 이미지 화풍 엔진 & 화풍 모델 선택 */}
          {step === 2 && (
            <>
              <div>
                <h3 className="text-[14px] font-semibold text-zinc-100">
                  3. 장면 일러스트를 그려 줄 화풍 엔진 고르기
                </h3>
                <p className="text-[12px] text-zinc-400 mt-1">
                  실사·2D 애니·웹툰 등 원하는 화풍을 무료·무검열로 그리려면 <strong className="text-amber-200">로컬 고화질 화풍(ComfyUI)</strong>을 추천해요.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  {
                    id: "comfyui" as const,
                    title: "로컬 고화질 화풍 (ComfyUI)",
                    badge: "추천 · 무료 · 무검열",
                    desc: "내 PC 그래픽카드로 실사·애니 모델을 원하는 대로 골라 무제한 생성해요.",
                  },
                  {
                    id: "agy" as const,
                    title: "기본 AI 일러스트",
                    badge: liveAgyAvailable ? "연결됨" : "CLI 미설치",
                    desc: liveAgyAvailable
                      ? "무거운 화풍 모델 설치 없이 바로 장면에 어울리는 이미지를 만들어줘요."
                      : "이 PC에 Gemini CLI(agy)가 없어 로컬 화풍(ComfyUI) 사용을 권장해요.",
                  },
                ].map((opt) => {
                  const active = imageProvider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setImageProvider(opt.id)}
                      className={cn(
                        "p-3.5 rounded-xl border text-left transition cursor-pointer space-y-1.5",
                        active
                          ? "bg-amber-400/12 border-amber-300/45"
                          : "bg-white/[0.02] border-white/[0.08] hover:border-white/[0.16]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-zinc-100">
                          {opt.title}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px]",
                            active
                              ? "border-amber-300/40 text-amber-200 bg-amber-400/10"
                              : "border-white/15 text-zinc-400"
                          )}
                        >
                          {opt.badge}
                        </Badge>
                      </div>
                      <p className="text-[11.5px] text-zinc-400 leading-relaxed">
                        {opt.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              {imageProvider === "comfyui" && (
                <div className="space-y-3">
                  {/* ComfyUI Engine status banner */}
                  <div className="rounded-xl border border-white/[0.09] bg-black/30 p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-zinc-100 flex items-center gap-2">
                        <span
                          className={cn(
                            "w-2 h-2 rounded-full",
                            artEngineStatus?.installed
                              ? "bg-emerald-400"
                              : artEngineInstalling
                              ? "bg-amber-300 animate-pulse"
                              : "bg-zinc-500"
                          )}
                        />
                        {artEngineStatus?.installed
                          ? `로컬 화풍 엔진 준비 완료${artEngineStatus.running ? " (실행 중)" : ""} · 화풍 모델 ${artEngineStatus.installedModels.length}개`
                          : artEngineInstalling
                          ? "독립 화풍 엔진(ComfyUI)을 자동 설치하고 있어요..."
                          : "로컬 화풍 엔진(ComfyUI)이 아직 설치되지 않았어요"}
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        {artEngineInstalling && artEngineTask?.detail
                          ? artEngineTask.detail
                          : artEngineStatus?.installed
                          ? "아래에서 기본으로 쓸 화풍 모델을 고르거나 원하는 모델을 바로 추가할 수 있어요."
                          : "별도 프로그램(Git·Python·Desktop 앱) 없이 앱 안에서 독립 엔진이 한 번에 자동 설치돼요."}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        title="설치 상태 새로고침"
                        onClick={() => void refreshStatuses()}
                        className="h-8 w-8 text-zinc-400 hover:text-zinc-100"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </Button>
                      {!artEngineStatus?.installed && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={artEngineInstalling}
                          onClick={handleInstallComfyUi}
                          className="shrink-0 h-8 text-[12px]"
                        >
                          {artEngineInstalling ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                              설치 중
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5 mr-1" />
                              독립 엔진 자동 설치
                            </>
                          )}
                        </Button>
                      )}
                    </div>
                  </div>

                  {artError && (
                    <div className="px-3 py-2 rounded-lg bg-rose-950/60 border border-rose-500/30 text-[11.5px] text-rose-200">
                      {artError}
                    </div>
                  )}

                  {/* Curated Image Models Preview Grid */}
                  <div className="space-y-2">
                    <div className="text-[12.5px] font-medium text-zinc-200">
                      대표 화풍 모델 추천 (실사 · 2D 애니)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {featuredImageModels.map((model) => {
                        const installedFile = matchInstalledCheckpoint(
                          artEngineStatus?.installedModels ?? [],
                          model
                        );
                        const isSelected = Boolean(
                          installedFile
                            ? comfyuiCheckpoint.toLowerCase() ===
                                installedFile.toLowerCase()
                            : model.fileName &&
                                comfyuiCheckpoint.toLowerCase() ===
                                  model.fileName.toLowerCase()
                        );
                        const dlTask = backgroundTasks.find(
                          (t) => t.id === `model:${model.id}` && t.status === "running"
                        );

                        return (
                          <div
                            key={model.id}
                            className={cn(
                              "rounded-xl border overflow-hidden transition flex flex-col",
                              isSelected
                                ? "border-amber-300/50 bg-amber-400/[0.08]"
                                : "border-white/[0.08] bg-black/25 hover:border-white/[0.16]"
                            )}
                          >
                            <div className="flex gap-3 p-3">
                              <img
                                src={model.previewImage}
                                alt={model.name}
                                className="w-16 h-20 rounded-lg object-cover shrink-0 border border-white/10"
                              />
                              <div className="min-w-0 flex-1 flex flex-col justify-between">
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[12.5px] font-semibold text-zinc-100 truncate">
                                      {model.name}
                                    </span>
                                    {installedFile && (
                                      <Badge
                                        variant="outline"
                                        className="text-[9.5px] px-1.5 py-0 border-emerald-400/35 text-emerald-300 bg-emerald-500/10"
                                      >
                                        설치됨
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="text-[10.5px] text-amber-200/85 mt-0.5">
                                    {model.styleTag} · {model.sizeLabel}
                                  </div>
                                  <p className="text-[11px] text-zinc-400 line-clamp-2 mt-1">
                                    {model.summary}
                                  </p>
                                </div>
                              </div>
                            </div>

                            <div className="px-3 pb-3 pt-0.5 flex items-center justify-between gap-2">
                              {dlTask ? (
                                <div className="w-full space-y-1">
                                  <div className="flex items-center justify-between text-[11px] text-amber-200">
                                    <span className="flex items-center gap-1">
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      설치 중...
                                    </span>
                                    <span>{dlTask.percent ?? 0}%</span>
                                  </div>
                                  <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                                    <div
                                      className="h-full bg-amber-300 transition-all"
                                      style={{ width: `${dlTask.percent ?? 8}%` }}
                                    />
                                  </div>
                                </div>
                              ) : installedFile ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={isSelected ? "default" : "outline"}
                                  onClick={() => setComfyuiCheckpoint(installedFile)}
                                  className="w-full h-7.5 text-[11.5px]"
                                >
                                  {isSelected ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 mr-1" />
                                      기본 화풍으로 선택됨
                                    </>
                                  ) : (
                                    "기본 화풍으로 선택"
                                  )}
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={!artEngineStatus?.installed}
                                  onClick={() => handleDownloadImageModel(model)}
                                  className="w-full h-7.5 text-[11.5px] border-amber-300/30 text-amber-100 hover:bg-amber-400/15"
                                >
                                  <Download className="w-3.5 h-3.5 mr-1" />
                                  {artEngineStatus?.installed
                                    ? "앱에서 바로 설치"
                                    : "엔진 설치 후 다운로드 가능"}
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      💡 더 많은 화풍 모델(Animagine, Blue Pencil, Kohaku, DreamShaper 등)은 환경 설정 → 이미지·화풍 탭에서 언제든 추가할 수 있어요.
                    </p>
                  </div>
                </div>
              )}

              {imageProvider === "agy" && (
                <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/[0.07] p-4 text-[12.5px] text-emerald-100/90 space-y-1">
                  <div className="font-medium flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                    기본 AI 일러스트로 바로 시작할게요!
                  </div>
                  <p className="text-[11.5px] text-emerald-200/75">
                    나중에 고화질 로컬 화풍(ComfyUI)을 써보고 싶을 때 환경 설정 → 이미지·화풍 탭에서 원클릭으로 설치할 수 있어요.
                  </p>
                </div>
              )}
            </>
          )}

          {/* STEP 4: 준비 완료 요약 */}
          {step === 3 && (
            <>
              <div className="text-center py-2 space-y-1.5">
                <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-300/35 flex items-center justify-center mx-auto">
                  <Sparkles className="w-6 h-6 text-amber-300" />
                </div>
                <h3 className="text-[16px] font-semibold text-zinc-100">
                  모든 준비가 끝났어요!
                </h3>
                <p className="text-[12.5px] text-zinc-400">
                  아래 설정으로 <code className="text-amber-200/90">settings.json</code>에 저장하고 바로 첫 이야기를 시작할게요.
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.09] bg-black/30 divide-y divide-white/[0.06] text-[12.5px]">
                <div className="px-4 py-3 flex items-center justify-between gap-4">
                  <span className="text-zinc-400">주인공(나) 기본 성별</span>
                  <span className="font-medium text-zinc-100">
                    {playerGender === "male"
                      ? "남성"
                      : playerGender === "female"
                      ? "여성"
                      : "매번 다르게"}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-4">
                  <span className="text-zinc-400">민감한 이미지 블러 보호</span>
                  <span className="font-medium text-zinc-100">
                    {localBlur ? "켜짐 (안심 보호)" : "꺼짐"}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-4">
                  <span className="text-zinc-400">이야기 작가</span>
                  <span className="font-medium text-amber-200 text-right">
                    {selectedLlmLabel}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-4">
                  <span className="text-zinc-400">실행 성능 모드</span>
                  <span className="font-medium text-zinc-100">
                    {PERFORMANCE_PRESETS.find((p) => p.id === performancePreset)
                      ?.label || "자동 (내 PC 맞춤)"}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-4">
                  <span className="text-zinc-400">이미지 화풍 엔진</span>
                  <span className="font-medium text-amber-200 text-right">
                    {selectedImageLabel}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-4">
                  <span className="text-zinc-400">로컬 모델 저장 폴더</span>
                  <span className="font-mono text-[11.5px] text-zinc-300 truncate max-w-[360px]">
                    {llmModelsDir.trim() || `${settings.dataDir}\\engines\\llama`}
                  </span>
                </div>
              </div>

              {runningTasks.length > 0 && (
                <div className="rounded-xl border border-amber-300/30 bg-amber-400/[0.08] p-3.5 space-y-1.5">
                  <div className="text-[12.5px] font-medium text-amber-100 flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                    백그라운드에서 {runningTasks.length}개 항목을 설치하고 있어요
                  </div>
                  <p className="text-[11.5px] text-amber-200/80">
                    지금 바로 StoryChat을 시작해도 화면 우측 하단 진행 창에서 설치가 끝까지 이어져요.
                  </p>
                </div>
              )}

              <p className="text-[11.5px] text-zinc-500 text-center">
                이 초기 설정 마법사는 환경 설정 → 일반 탭에서 언제든 다시 열 수 있어요.
              </p>
            </>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="px-6 py-4 border-t border-white/[0.07] bg-black/35 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="ghost"
            disabled={step === 0 || saving}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="text-zinc-300 hover:text-zinc-100"
          >
            <ChevronLeft className="w-4 h-4 mr-1" />
            이전
          </Button>

          <div className="flex items-center gap-2">
            {step < STEPS.length - 1 ? (
              <Button
                type="button"
                onClick={() => void handleNextStep()}
                className="bg-amber-300 text-zinc-950 hover:bg-amber-200 font-medium px-5"
              >
                다음 단계
                <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            ) : (
              <Button
                type="button"
                disabled={saving}
                onClick={() => void handleFinish()}
                className="bg-amber-300 text-zinc-950 hover:bg-amber-200 font-semibold px-6"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                    저장 중...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 mr-1.5" />
                    StoryChat 시작하기
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
