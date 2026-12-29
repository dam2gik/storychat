import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowDownCircle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileDown,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserRound,
  Wand2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "../api";
import { downloadStore, useBackgroundDownloads } from "@/lib/downloadStore";
import { ModelGalleryPicker } from "./ModelGalleryPicker";
import { LoraPicker } from "./LoraPicker";
import { GoogleDriveSyncCard } from "./GoogleDriveSyncCard";
import {
  CURATED_LOCAL_CHAT_MODELS,
  PERFORMANCE_PRESETS,
  evaluateLocalModelFit,
  pickBestLocalModelForPreset,
  type AgyStatus,
  type AppSettings,
  type BackupEntry,
  type CharacterGender,
  type EmbeddedPromptEngineStatus,
  type EngineDiagnostics,
  type FaceLockStatus,
  type HardwareProfile,
  type LlmStatus,
  type PerformancePreset,
  type PlayerPersonaPreset,
  type SaveSettingsInput,
  type UpdateInfo,
} from "../types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  onReloadSettings: (next: AppSettings) => void;
  onOpenSetupWizard: () => void;
  onRecheckAgy: () => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  onOpenUpdateModal: () => void;
  onOpenDataDir: (dir: string) => Promise<void>;
  onDataRestored?: () => Promise<void>;
}

const SIZE_PRESETS = [
  { label: "가로 경량", w: 896, h: 640 },
  { label: "세로 표지 (추천)", w: 768, h: 1024 },
  { label: "세로 큰 화면", w: 832, h: 1216 },
  { label: "정사각형", w: 1024, h: 1024 },
  { label: "가로 장면", w: 1152, h: 768 },
];

const LLM_ENDPOINT_PRESETS = [
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1" },
  { label: "LM Studio", url: "http://127.0.0.1:1234/v1" },
  { label: "Ollama", url: "http://127.0.0.1:11434/v1" },
  { label: "KoboldCpp", url: "http://127.0.0.1:5001/v1" },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  agyStatus,
  updateInfo,
  checkingUpdate,
  onClose,
  onSave,
  onReloadSettings,
  onOpenSetupWizard,
  onRecheckAgy,
  onCheckUpdate,
  onOpenUpdateModal,
  onOpenDataDir,
  onDataRestored,
}) => {
  const [activeTab, setActiveTab] = useState<"general" | "story" | "image">("general");

  const [agyPath, setAgyPath] = useState("agy");
  const [defaultModel, setDefaultModel] = useState("");
  const [defaultEffort, setDefaultEffort] = useState("medium");
  const [playerGender, setPlayerGender] = useState<CharacterGender>("");
  const [playerName, setPlayerName] = useState("");
  const [playerPersona, setPlayerPersona] = useState("");
  const [savedPersonas, setSavedPersonas] = useState<PlayerPersonaPreset[]>([]);

  const [chatProvider, setChatProvider] = useState<"agy" | "embedded" | "openai_compat">(
    "agy"
  );
  const [llmBaseUrl, setLlmBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [llmApiKey, setLlmApiKey] = useState("");
  const [llmModel, setLlmModel] = useState("");
  const [llmTemperature, setLlmTemperature] = useState(0.85);
  const [llmStatus, setLlmStatus] = useState<LlmStatus | null>(null);
  const [checkingLlm, setCheckingLlm] = useState(false);

  const [imagePromptProvider, setImagePromptProvider] = useState<
    "same" | "embedded" | "openai_compat"
  >("same");
  const [imagePromptBaseUrl, setImagePromptBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [imagePromptApiKey, setImagePromptApiKey] = useState("");
  const [imagePromptModel, setImagePromptModel] = useState("");
  const [imgPromptLlmStatus, setImgPromptLlmStatus] = useState<LlmStatus | null>(null);
  const [checkingImgPromptLlm, setCheckingImgPromptLlm] = useState(false);

  const [embeddedStatus, setEmbeddedStatus] = useState<EmbeddedPromptEngineStatus | null>(null);
  const [hwProfile, setHwProfile] = useState<HardwareProfile | null>(null);
  const [diagnostics, setDiagnostics] = useState<EngineDiagnostics | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [performancePreset, setPerformancePreset] = useState<PerformancePreset>("auto");
  const [embeddedChatModel, setEmbeddedChatModel] = useState("");
  const [embeddedLlmGpu, setEmbeddedLlmGpu] = useState(true);
  const [geminiSupportEnabled, setGeminiSupportEnabled] = useState(true);
  const [llmModelsDir, setLlmModelsDir] = useState("");
  const [embeddedError, setEmbeddedError] = useState<string | null>(null);
  const [settingsIoNote, setSettingsIoNote] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [backupBusy, setBackupBusy] = useState<"backup" | "restore" | null>(null);
  const [backupNote, setBackupNote] = useState<{
    kind: "ok" | "err";
    text: string;
    path?: string;
  } | null>(null);
  const importInputRef = React.useRef<HTMLInputElement | null>(null);
  const [customGgufOpen, setCustomGgufOpen] = useState(false);
  const [customGgufUrl, setCustomGgufUrl] = useState("");
  const [customGgufName, setCustomGgufName] = useState("");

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
  const [faceLockEnabled, setFaceLockEnabled] = useState(true);
  const [faceLockStrength, setFaceLockStrength] = useState(0.65);
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [gdriveSyncEnabled, setGdriveSyncEnabled] = useState(false);
  const [gdriveSyncMode, setGdriveSyncMode] = useState<"folder" | "oauth">("folder");
  const [gdriveSyncFolder, setGdriveSyncFolder] = useState("");
  const [gdriveRemoteFolderId, setGdriveRemoteFolderId] = useState("");
  const [gdriveRemoteFolderName, setGdriveRemoteFolderName] = useState("");
  const [gdriveSyncIntervalMins, setGdriveSyncIntervalMins] = useState(5);
  const [gdriveOauthClientId, setGdriveOauthClientId] = useState("");
  const [gdriveOauthClientSecret, setGdriveOauthClientSecret] = useState("");
  const [gdriveAccountEmail, setGdriveAccountEmail] = useState("");
  const [gdriveLastSyncedAt, setGdriveLastSyncedAt] = useState("");
  const [faceLockStatus, setFaceLockStatus] = useState<FaceLockStatus | null>(null);
  const [installingFaceLock, setInstallingFaceLock] = useState(false);
  const [faceLockErr, setFaceLockErr] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  const backgroundTasks = useBackgroundDownloads();
  const activeEmbeddedTask = backgroundTasks.find(
    (t) => t.id === "embedded-llm" && t.status === "running"
  );

  useEffect(() => {
    if (open && settings) {
      setAgyPath(settings.agyPath);
      setDefaultModel(settings.defaultModel);
      setDefaultEffort(settings.defaultEffort || "medium");
      setPlayerGender(settings.playerGender || "");
      setPlayerName(settings.playerName || "");
      setPlayerPersona(settings.playerPersona || "");
      setSavedPersonas(settings.savedPersonas || []);
      setChatProvider(
        settings.chatProvider === "openai_compat"
          ? "openai_compat"
          : settings.chatProvider === "embedded"
          ? "embedded"
          : "agy"
      );
      setLlmBaseUrl(settings.llmBaseUrl || "https://openrouter.ai/api/v1");
      setLlmApiKey(settings.llmApiKey || "");
      setLlmModel(settings.llmModel || "");
      setLlmTemperature(settings.llmTemperature ?? 0.85);
      setEmbeddedChatModel(settings.embeddedChatModel || "");
      setEmbeddedLlmGpu(settings.embeddedLlmGpu ?? true);
      setGeminiSupportEnabled(settings.geminiSupportEnabled ?? true);
      setLlmModelsDir(settings.llmModelsDir || "");
      setPerformancePreset(
        (["auto", "low", "balanced", "high"].includes(settings.performancePreset)
          ? settings.performancePreset
          : "auto") as PerformancePreset
      );
      setSettingsIoNote(null);
      void api
        .getHardwareProfile()
        .then(setHwProfile)
        .catch(() => {});
      void api
        .getEngineDiagnostics()
        .then(setDiagnostics)
        .catch(() => {});
      void api
        .listBackups()
        .then(setBackups)
        .catch(() => {});
      setBackupNote(null);
      setLlmStatus(null);
      setImagePromptProvider(
        settings.imagePromptProvider === "embedded"
          ? "embedded"
          : settings.imagePromptProvider === "openai_compat"
          ? "openai_compat"
          : "same"
      );
      setImagePromptBaseUrl(settings.imagePromptBaseUrl || "https://openrouter.ai/api/v1");
      setImagePromptApiKey(settings.imagePromptApiKey || "");
      setImagePromptModel(settings.imagePromptModel || "");
      setImgPromptLlmStatus(null);
      setEmbeddedError(null);
      void api
        .getEmbeddedPromptEngineStatus()
        .then(setEmbeddedStatus)
        .catch(() => {});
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
      setFaceLockEnabled(settings.faceLockEnabled ?? true);
      setFaceLockStrength(settings.faceLockStrength ?? 0.65);
      setMinimizeToTray(settings.minimizeToTray ?? true);
      setGdriveSyncEnabled(settings.gdriveSyncEnabled ?? false);
      setGdriveSyncMode(settings.gdriveSyncMode === "oauth" ? "oauth" : "folder");
      setGdriveSyncFolder(settings.gdriveSyncFolder || "");
      setGdriveRemoteFolderId(settings.gdriveRemoteFolderId || "");
      setGdriveRemoteFolderName(settings.gdriveRemoteFolderName || "");
      setGdriveSyncIntervalMins(settings.gdriveSyncIntervalMins || 5);
      setGdriveOauthClientId(settings.gdriveOauthClientId || "");
      setGdriveOauthClientSecret(settings.gdriveOauthClientSecret || "");
      setGdriveAccountEmail(settings.gdriveAccountEmail || "");
      setGdriveLastSyncedAt(settings.gdriveLastSyncedAt || "");
      setFaceLockErr(null);
      void api
        .getFaceLockStatus()
        .then(setFaceLockStatus)
        .catch(() => {});
    }
  }, [open, settings]);

  // Refresh embedded status when background installation or GGUF model download completes
  useEffect(() => {
    if (!open) return;
    let unlisten: (() => void) | undefined;
    let unlistenModel: (() => void) | undefined;
    const refreshEmb = () => {
      void api
        .getEmbeddedPromptEngineStatus()
        .then(setEmbeddedStatus)
        .catch(() => {});
    };
    void api
      .onEmbeddedLlmProgress((p) => {
        if (p.status === "done") {
          refreshEmb();
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    void api
      .onModelDownloadProgress((p) => {
        if (p.status === "done" && p.fileName.toLowerCase().endsWith(".gguf")) {
          refreshEmb();
        }
      })
      .then((fn) => {
        unlistenModel = fn;
      });
    return () => {
      unlisten?.();
      unlistenModel?.();
    };
  }, [open]);

  const handleDownloadLocalChatModel = async (
    modelId: string,
    downloadUrl: string,
    fileName: string,
    displayName: string,
    selectForChat = true
  ) => {
    setEmbeddedError(null);
    downloadStore.upsert({
      id: `model:${modelId}`,
      kind: "model",
      modelId,
      title: displayName,
      detail: "다운로드를 준비하고 있어요... (창을 닫아도 계속 진행돼요)",
      percent: 0,
      status: "running",
    });
    try {
      const savedFile = await api.downloadEmbeddedLlmModel({
        modelId,
        downloadUrl,
        fileName,
      });
      const st = await api.getEmbeddedPromptEngineStatus();
      setEmbeddedStatus(st);
      if (selectForChat) {
        setEmbeddedChatModel(savedFile);
        setChatProvider("embedded");
      }
      setCustomGgufOpen(false);
      setCustomGgufUrl("");
      setCustomGgufName("");
    } catch (e) {
      const msg =
        typeof e === "string" ? e : `${displayName} 다운로드 중 문제가 생겼어요.`;
      setEmbeddedError(msg);
      downloadStore.upsert({
        id: `model:${modelId}`,
        kind: "model",
        modelId,
        title: displayName,
        detail: msg,
        percent: null,
        status: "error",
      });
    }
  };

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

  const handleCheckImgPromptLlm = async () => {
    setCheckingImgPromptLlm(true);
    try {
      const res = await api.checkLlmStatus(imagePromptBaseUrl, imagePromptApiKey);
      setImgPromptLlmStatus(res);
      if (res.available && res.models.length > 0 && !imagePromptModel.trim()) {
        const preferred =
          res.models.find((m) => !m.toLowerCase().includes("embed")) || res.models[0];
        setImagePromptModel(preferred);
      }
    } catch {
      setImgPromptLlmStatus({
        available: false,
        baseUrl: imagePromptBaseUrl,
        message: "연결 확인 중 문제가 생겼어요.",
        models: [],
      });
    } finally {
      setCheckingImgPromptLlm(false);
    }
  };

  const buildSettingsPayload = (): SaveSettingsInput => ({
    agyPath,
    defaultModel,
    defaultEffort,
    playerGender,
    playerName: playerName.trim(),
    playerPersona: playerPersona.trim(),
    savedPersonas,
    chatProvider,
    llmBaseUrl,
    llmApiKey,
    llmModel,
    llmTemperature,
    embeddedChatModel,
    embeddedLlmGpu,
    geminiSupportEnabled,
    llmModelsDir: llmModelsDir.trim(),
    imagePromptProvider,
    imagePromptBaseUrl,
    imagePromptApiKey,
    imagePromptModel,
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
    setupCompleted: settings?.setupCompleted ?? true,
    blurMedia: settings?.blurMedia ?? false,
    useImageBackground: settings?.useImageBackground ?? false,
    performancePreset,
    faceLockEnabled,
    faceLockStrength,
    minimizeToTray,
    gdriveSyncEnabled,
    gdriveSyncMode,
    gdriveSyncFolder: gdriveSyncFolder.trim(),
    gdriveRemoteFolderId: gdriveRemoteFolderId.trim(),
    gdriveRemoteFolderName: gdriveRemoteFolderName.trim(),
    gdriveSyncIntervalMins,
    gdriveOauthClientId: gdriveOauthClientId.trim(),
    gdriveOauthClientSecret: gdriveOauthClientSecret.trim(),
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(buildSettingsPayload());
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
      <DialogContent className="max-w-2xl h-[82vh] max-h-[760px]">
        <DialogHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-7">
            <DialogTitle className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-amber-300" />
              <span>환경 설정</span>
            </DialogTitle>
            <Tabs
              value={activeTab}
              onValueChange={(v) => setActiveTab(v as "general" | "story" | "image")}
            >
              <TabsList>
                <TabsTrigger value="general">
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>일반</span>
                </TabsTrigger>
                <TabsTrigger value="story">
                  <MessageSquareText className="w-3.5 h-3.5" />
                  <span>이야기 · 도우미</span>
                </TabsTrigger>
                <TabsTrigger value="image">
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>이미지 · 화풍</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </DialogHeader>

        <form onSubmit={handleSave} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as "general" | "story" | "image")}
            className="flex-1 min-h-0 flex flex-col overflow-hidden"
          >
            <div className="flex-1 overflow-y-auto p-5">
              {/* TAB 1: 일반 */}
              <TabsContent value="general" className="mt-0 space-y-4">
                {/* Default Player Name, Gender & Persona */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-semibold text-zinc-100 flex items-center gap-1.5">
                        <UserRound className="w-3.5 h-3.5 text-amber-300" />
                        <span>내 기본 프로필 · 페르소나</span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        새 책을 만들 때 자동으로 채워지며, 등장인물이 내 이름과 설정을 기억하고 반응해요.
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={!playerName.trim() && !playerPersona.trim()}
                      onClick={() => {
                        const cleanName = playerName.trim() || "주인공";
                        const cleanPersona = playerPersona.trim();
                        setSavedPersonas((prev) => {
                          const existingIdx = prev.findIndex(
                            (p) => p.name.toLowerCase() === cleanName.toLowerCase()
                          );
                          const nextPreset: PlayerPersonaPreset = {
                            id:
                              existingIdx >= 0
                                ? prev[existingIdx].id
                                : `persona-${Date.now()}`,
                            name: cleanName,
                            gender: playerGender,
                            persona: cleanPersona,
                          };
                          if (existingIdx >= 0) {
                            return prev.map((p, i) => (i === existingIdx ? nextPreset : p));
                          }
                          return [...prev, nextPreset];
                        });
                      }}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      <Plus className="w-3 h-3 text-amber-300" />
                      <span>프리셋으로 저장</span>
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5 items-end">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        내 이름 (주인공 이름)
                      </label>
                      <Input
                        type="text"
                        value={playerName}
                        onChange={(e) => setPlayerName(e.target.value)}
                        placeholder="예: 지우, 서연 (비워두면 '나')"
                        className="h-8 text-[12.5px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">성별</label>
                      <div className="flex items-center gap-1">
                        {(
                          [
                            { id: "male", label: "남성" },
                            { id: "female", label: "여성" },
                            { id: "", label: "무관" },
                          ] as const
                        ).map((g) => (
                          <Button
                            key={g.id || "any"}
                            type="button"
                            size="sm"
                            variant={playerGender === g.id ? "secondary" : "outline"}
                            onClick={() => setPlayerGender(g.id)}
                            className={cn(
                              "h-8 px-2.5 text-[11.5px]",
                              playerGender === g.id &&
                                (g.id === "male"
                                  ? "bg-sky-500/20 border-sky-400/50 text-sky-100"
                                  : g.id === "female"
                                  ? "bg-rose-500/20 border-rose-400/50 text-rose-100"
                                  : "bg-white/[0.12] border-white/[0.25] text-white")
                            )}
                          >
                            {g.label}
                          </Button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      내 페르소나 · 성격 · 외형 설정
                    </label>
                    <Textarea
                      rows={2}
                      value={playerPersona}
                      onChange={(e) => setPlayerPersona(e.target.value)}
                      placeholder="예: 25세 복학생. 평소엔 무심하지만 잘 챙겨주는 성격, 낮고 차분한 목소리"
                      className="text-[12px] leading-relaxed"
                    />
                  </div>

                  {savedPersonas.length > 0 && (
                    <div className="pt-1 space-y-1.5">
                      <div className="text-[10.5px] text-zinc-500">
                        저장된 페르소나 프리셋 (누르면 바로 적용)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {savedPersonas.map((preset) => {
                          const isCurrent =
                            preset.name === playerName.trim() &&
                            preset.persona === playerPersona.trim() &&
                            preset.gender === playerGender;
                          return (
                            <div
                              key={preset.id}
                              className={cn(
                                "inline-flex items-center gap-1 rounded-lg border pl-2.5 pr-1 py-1 text-[11px] transition",
                                isCurrent
                                  ? "bg-amber-400/15 border-amber-300/45 text-amber-100"
                                  : "bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:border-white/[0.18]"
                              )}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setPlayerName(preset.name);
                                  setPlayerGender(preset.gender || "");
                                  setPlayerPersona(preset.persona);
                                }}
                                className="flex items-center gap-1.5 cursor-pointer text-left"
                                title={preset.persona || preset.name}
                              >
                                <span className="font-medium">{preset.name}</span>
                                {preset.gender === "male" && (
                                  <span className="text-[9.5px] text-sky-300">남</span>
                                )}
                                {preset.gender === "female" && (
                                  <span className="text-[9.5px] text-rose-300">여</span>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSavedPersonas((prev) =>
                                    prev.filter((p) => p.id !== preset.id)
                                  )
                                }
                                className="p-0.5 rounded hover:bg-white/[0.1] text-zinc-500 hover:text-rose-300 cursor-pointer"
                                title="프리셋 삭제"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Writing Depth */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-2.5">
                  <div>
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      글쓰기 스타일
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      이야기 전개 속도와 문장 묘사 깊이를 조절해요.
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: "low", label: "빠른 전개", desc: "경쾌한 호흡" },
                      { id: "medium", label: "균형 잡힌 서사", desc: "추천 기본값" },
                      { id: "high", label: "깊이 있는 묘사", desc: "풍부한 문장" },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDefaultEffort(opt.id)}
                        className={cn(
                          "p-3 rounded-lg border text-left transition cursor-pointer",
                          defaultEffort === opt.id
                            ? "bg-white/[0.1] border-amber-400/45 text-white"
                            : "bg-[#16161B] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                        )}
                      >
                        <div className="text-[12px] font-medium">{opt.label}</div>
                        <div className="text-[10.5px] text-zinc-500 mt-0.5">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* App Version & Auto Update */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-zinc-100 flex items-center gap-2">
                      <span>StoryChat 버전</span>
                      <Badge variant="default">
                        v{updateInfo?.currentVersion || "0.7.4"}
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
                        variant="amber"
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

                {/* System Tray / Background Work Retention */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      창 닫기(X) 시 시스템 트레이로 숨기기
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      켜두면 창을 닫아도 이미지 생성·다운로드·자동 진행이 백그라운드에서 계속 유지돼요. 트레이 아이콘 클릭으로 다시 열거나 우클릭 → 완전히 종료할 수 있어요.
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Switch
                      checked={minimizeToTray}
                      onCheckedChange={setMinimizeToTray}
                    />
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void api.quitApp()}
                      className="h-7 px-2.5 text-zinc-400 hover:text-rose-200 hover:border-rose-500/35"
                    >
                      <span>앱 완전히 종료</span>
                    </Button>
                  </div>
                </div>

                {/* Local Storage Folder */}
                {settings?.dataDir && (
                  <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-zinc-100">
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
                      <span>폴더 열기</span>
                    </Button>
                  </div>
                )}

                {/* Setup Wizard & settings.json Management */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-semibold text-zinc-100">
                        초기 설정 마법사 & 설정 파일 (settings.json)
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        모델 추천 마법사를 다시 열거나, 현재 설정을 JSON으로 백업·복원할 수 있어요. (백업 시 API 키는 자동 제외돼요)
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="amber"
                      onClick={() => {
                        onClose();
                        onOpenSetupWizard();
                      }}
                      className="h-7.5 px-3 shrink-0"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>초기 설정 마법사 다시 열기</span>
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={async () => {
                        setSettingsIoNote(null);
                        try {
                          const savedPath = await api.exportSettingsBackup();
                          setSettingsIoNote({
                            kind: "ok",
                            text: `백업 저장 완료: ${savedPath}`,
                          });
                        } catch (e) {
                          setSettingsIoNote({
                            kind: "err",
                            text: typeof e === "string" ? e : "설정 백업에 실패했어요.",
                          });
                        }
                      }}
                      className="h-7.5 px-2.5"
                    >
                      <FileDown className="w-3.5 h-3.5 text-amber-300" />
                      <span>설정 백업 (JSON)</span>
                    </Button>

                    <input
                      ref={importInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={async (ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = "";
                        if (!file) return;
                        setSettingsIoNote(null);
                        try {
                          const text = await file.text();
                          const next = await api.importSettingsJson(text);
                          onReloadSettings(next);
                          setSettingsIoNote({
                            kind: "ok",
                            text: "설정 파일을 불러왔어요!",
                          });
                        } catch (e) {
                          setSettingsIoNote({
                            kind: "err",
                            text:
                              typeof e === "string"
                                ? e
                                : "설정 파일을 불러오지 못했어요.",
                          });
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => importInputRef.current?.click()}
                      className="h-7.5 px-2.5"
                    >
                      <FileUp className="w-3.5 h-3.5 text-zinc-300" />
                      <span>설정 불러오기</span>
                    </Button>

                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={async () => {
                        setSettingsIoNote(null);
                        try {
                          const fresh = await api.resetSettings(true);
                          onReloadSettings(fresh);
                          setSettingsIoNote({
                            kind: "ok",
                            text: "설정을 기본값으로 초기화했어요.",
                          });
                        } catch (e) {
                          setSettingsIoNote({
                            kind: "err",
                            text:
                              typeof e === "string" ? e : "초기화에 실패했어요.",
                          });
                        }
                      }}
                      className="h-7.5 px-2.5 text-zinc-400 hover:text-zinc-100"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>기본값 초기화</span>
                    </Button>
                  </div>

                  {settingsIoNote && (
                    <div
                      className={cn(
                        "text-[11px] px-3 py-2 rounded-lg border break-all",
                        settingsIoNote.kind === "ok"
                          ? "bg-emerald-950/35 border-emerald-500/30 text-emerald-200"
                          : "bg-rose-950/40 border-rose-500/30 text-rose-200"
                      )}
                    >
                      {settingsIoNote.text}
                    </div>
                  )}
                </div>

                {/* Google Drive Auto-Sync */}
                <GoogleDriveSyncCard
                  settings={settings}
                  enabled={gdriveSyncEnabled}
                  mode={gdriveSyncMode}
                  folder={gdriveSyncFolder}
                  remoteFolderId={gdriveRemoteFolderId}
                  remoteFolderName={gdriveRemoteFolderName}
                  intervalMins={gdriveSyncIntervalMins}
                  clientId={gdriveOauthClientId}
                  clientSecret={gdriveOauthClientSecret}
                  accountEmail={gdriveAccountEmail}
                  lastSyncedAt={gdriveLastSyncedAt}
                  onChangeEnabled={setGdriveSyncEnabled}
                  onChangeMode={setGdriveSyncMode}
                  onChangeFolder={setGdriveSyncFolder}
                  onChangeRemoteFolder={(id, name) => {
                    setGdriveRemoteFolderId(id);
                    setGdriveRemoteFolderName(name);
                  }}
                  onChangeIntervalMins={setGdriveSyncIntervalMins}
                  onChangeClientId={setGdriveOauthClientId}
                  onChangeClientSecret={setGdriveOauthClientSecret}
                  onReloadSettings={onReloadSettings}
                  onDataRestored={onDataRestored}
                  onSaveBeforeSync={async () => {
                    await onSave(buildSettingsPayload());
                  }}
                />

                {/* Full Data Backup & Restore (ZIP) */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-semibold text-zinc-100">
                        전체 데이터 원클릭 백업 · 복원 (책 · 대화 · 이미지 통합 ZIP)
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        모든 책, 대화, 등장인물, 보관함·스튜디오 이미지를 ZIP 1개로 묶어 보관하거나 다른 PC로 옮길 수 있어요. 복원 전에는 현재 데이터가 자동 안전 스냅샷으로 먼저 저장돼요.
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="amber"
                      disabled={backupBusy !== null}
                      onClick={async () => {
                        setBackupBusy("backup");
                        setBackupNote(null);
                        try {
                          const res = await api.createFullBackup("downloads");
                          const mb = (res.sizeBytes / (1024 * 1024)).toFixed(1);
                          setBackupNote({
                            kind: "ok",
                            text: `전체 백업 완료 (${mb} MB · 책 ${res.bookCount}권 · 대화 ${res.messageCount}개 · 이미지 ${res.imageCount + res.studioImageCount}장)`,
                            path: res.path,
                          });
                          const list = await api.listBackups().catch(() => []);
                          setBackups(list);
                        } catch (e) {
                          setBackupNote({
                            kind: "err",
                            text: typeof e === "string" ? e : "전체 백업에 실패했어요.",
                          });
                        } finally {
                          setBackupBusy(null);
                        }
                      }}
                      className="h-7.5 px-3"
                    >
                      {backupBusy === "backup" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5" />
                      )}
                      <span>전체 백업 만들기 (ZIP)</span>
                    </Button>

                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      disabled={backupBusy !== null}
                      onClick={async () => {
                        setBackupNote(null);
                        try {
                          const picked = await api.pickBackupZip();
                          if (!picked) return;
                          setBackupBusy("restore");
                          const res = await api.restoreFullBackup(picked);
                          setBackupNote({
                            kind: "ok",
                            text: `복원 완료! (책 ${res.bookCount}권 · 대화 ${res.messageCount}개 · 이미지 ${res.imageCount + res.studioImageCount}장) · 이전 상태 안전 백업됨`,
                            path: res.safetyBackupPath,
                          });
                          if (onDataRestored) {
                            await onDataRestored();
                          }
                          const list = await api.listBackups().catch(() => []);
                          setBackups(list);
                        } catch (e) {
                          setBackupNote({
                            kind: "err",
                            text: typeof e === "string" ? e : "백업 복원에 실패했어요.",
                          });
                        } finally {
                          setBackupBusy(null);
                        }
                      }}
                      className="h-7.5 px-2.5"
                    >
                      {backupBusy === "restore" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileUp className="w-3.5 h-3.5 text-sky-300" />
                      )}
                      <span>백업 ZIP에서 복원...</span>
                    </Button>
                  </div>

                  {backupNote && (
                    <div
                      className={cn(
                        "text-[11px] px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2",
                        backupNote.kind === "ok"
                          ? "bg-emerald-950/35 border-emerald-500/30 text-emerald-200"
                          : "bg-rose-950/40 border-rose-500/30 text-rose-200"
                      )}
                    >
                      <span className="break-all">{backupNote.text}</span>
                      {backupNote.path && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => void onOpenDataDir(backupNote.path!)}
                          className="h-6 px-2 text-[10.5px] text-amber-200 hover:text-amber-100 shrink-0"
                        >
                          <FolderOpen className="w-3 h-3" />
                          <span>위치 열기</span>
                        </Button>
                      )}
                    </div>
                  )}

                  {backups.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[10.5px] font-medium text-zinc-500">
                        최근 감지된 백업 ({backups.length}개)
                      </div>
                      <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                        {backups.slice(0, 6).map((b) => (
                          <div
                            key={b.path}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#17171B] border border-white/[0.06] text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="text-zinc-200 truncate font-mono text-[10.5px]">
                                {b.fileName}
                              </div>
                              <div className="text-[10px] text-zinc-500">
                                {(b.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => void onOpenDataDir(b.path)}
                                className="h-6 px-2 text-[10.5px] text-zinc-400 hover:text-zinc-100"
                              >
                                열기
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                disabled={backupBusy !== null}
                                onClick={async () => {
                                  setBackupBusy("restore");
                                  setBackupNote(null);
                                  try {
                                    const res = await api.restoreFullBackup(b.path);
                                    setBackupNote({
                                      kind: "ok",
                                      text: `「${b.fileName}」 복원 완료! (책 ${res.bookCount}권 · 대화 ${res.messageCount}개)`,
                                      path: res.safetyBackupPath,
                                    });
                                    if (onDataRestored) {
                                      await onDataRestored();
                                    }
                                    const list = await api.listBackups().catch(() => []);
                                    setBackups(list);
                                  } catch (e) {
                                    setBackupNote({
                                      kind: "err",
                                      text: typeof e === "string" ? e : "복원에 실패했어요.",
                                    });
                                  } finally {
                                    setBackupBusy(null);
                                  }
                                }}
                                className="h-6 px-2 text-[10.5px]"
                              >
                                복원
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Engine Diagnostics & Logs */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-zinc-100">
                      <Activity className="w-3.5 h-3.5 text-emerald-300" />
                      <span>로컬 엔진 상태 진단 · 실시간 로그</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={loadingDiag}
                        title="ComfyUI에 올라간 모델을 내려 GPU VRAM과 시스템 RAM을 즉시 확보해요"
                        onClick={async () => {
                          setLoadingDiag(true);
                          try {
                            await api.cancelImageGeneration();
                            const d = await api.getEngineDiagnostics();
                            setDiagnostics(d);
                          } finally {
                            setLoadingDiag(false);
                          }
                        }}
                        className="h-7 px-2.5 text-rose-200 border-rose-500/30 hover:bg-rose-500/15"
                      >
                        <Zap className="w-3 h-3" />
                        <span>작업 중지 · 메모리 비우기</span>
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={loadingDiag}
                        onClick={async () => {
                          setLoadingDiag(true);
                          try {
                            const d = await api.getEngineDiagnostics();
                            setDiagnostics(d);
                          } finally {
                            setLoadingDiag(false);
                          }
                        }}
                        className="h-7 px-2.5"
                      >
                        <RefreshCw className={cn("w-3 h-3", loadingDiag && "animate-spin")} />
                        <span>새로고침</span>
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={!diagnostics}
                        onClick={() => {
                          if (!diagnostics) return;
                          const text = [
                            `GPU: ${diagnostics.gpuName} (VRAM ${diagnostics.vramUsedMb}/${diagnostics.vramTotalMb} MB, RAM ${diagnostics.ramGb} GB)`,
                            `ComfyUI: installed=${diagnostics.comfyuiInstalled} running=${diagnostics.comfyuiRunning} url=${diagnostics.comfyuiActiveUrl} dir=${diagnostics.comfyuiDir} models=${diagnostics.comfyuiModelCount}`,
                            `Embedded LLM: installed=${diagnostics.llmInstalled} running=${diagnostics.llmRunning} model=${diagnostics.llmActiveModel} ngl=${diagnostics.llmGpuLayers} preset=${diagnostics.llmPreset} port=${diagnostics.llmPort}`,
                            `agy CLI: available=${diagnostics.agyAvailable}`,
                            "--- Logs ---",
                            ...(diagnostics.logs.length > 0 ? diagnostics.logs : ["(로그 없음)"]),
                          ].join("\n");
                          void navigator.clipboard?.writeText(text);
                          setCopiedDiag(true);
                          window.setTimeout(() => setCopiedDiag(false), 1800);
                        }}
                        className="h-7 px-2.5"
                      >
                        {copiedDiag ? (
                          <Check className="w-3 h-3 text-emerald-300" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedDiag ? "복사됨" : "진단 복사"}</span>
                      </Button>
                    </div>
                  </div>

                  {diagnostics ? (
                    <div className="space-y-2.5 text-[11.5px]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="p-2.5 rounded-lg bg-[#17171B] border border-white/[0.06] space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-zinc-400">그래픽카드 / VRAM</span>
                            <span className="text-zinc-200 font-medium truncate">
                              {diagnostics.gpuName}
                            </span>
                          </div>
                          {diagnostics.vramTotalMb > 0 ? (
                            <div className="space-y-1">
                              <div className="flex justify-between text-[10.5px] text-zinc-400">
                                <span>
                                  사용 중 {(diagnostics.vramUsedMb / 1024).toFixed(2)} GB /{" "}
                                  {(diagnostics.vramTotalMb / 1024).toFixed(1)} GB
                                </span>
                                <span>RAM {diagnostics.ramGb} GB</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full bg-emerald-400 transition-all"
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      Math.round(
                                        (diagnostics.vramUsedMb / diagnostics.vramTotalMb) * 100
                                      )
                                    )}%`,
                                  }}
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="text-[10.5px] text-zinc-500">
                              시스템 RAM {diagnostics.ramGb} GB
                            </div>
                          )}
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#17171B] border border-white/[0.06] space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-zinc-400">화풍 엔진 (ComfyUI)</span>
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[10px] px-1.5 py-0",
                                diagnostics.comfyuiRunning
                                  ? "border-emerald-400/40 text-emerald-300 bg-emerald-500/10"
                                  : diagnostics.comfyuiInstalled
                                  ? "border-amber-400/40 text-amber-200 bg-amber-500/10"
                                  : "border-white/15 text-zinc-400"
                              )}
                            >
                              {diagnostics.comfyuiRunning
                                ? "실행 중"
                                : diagnostics.comfyuiInstalled
                                ? "대기"
                                : "미설치"}
                            </Badge>
                          </div>
                          <div className="text-[10.5px] text-zinc-400 truncate">
                            주소: {diagnostics.comfyuiActiveUrl} · 화풍 {diagnostics.comfyuiModelCount}개
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate" title={diagnostics.comfyuiDir}>
                            경로: {diagnostics.comfyuiDir}
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#17171B] border border-white/[0.06] space-y-1 sm:col-span-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-zinc-400">내장 로컬 대화 모델 (포트 {diagnostics.llmPort})</span>
                            <div className="flex items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "text-[10px] px-1.5 py-0",
                                  diagnostics.llmRunning
                                    ? "border-emerald-400/40 text-emerald-300 bg-emerald-500/10"
                                    : diagnostics.llmInstalled
                                    ? "border-amber-400/40 text-amber-200 bg-amber-500/10"
                                    : "border-white/15 text-zinc-400"
                                )}
                              >
                                {diagnostics.llmRunning
                                  ? "실행 중"
                                  : diagnostics.llmInstalled
                                  ? "대기"
                                  : "미설치"}
                              </Badge>
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-white/15 text-zinc-300">
                                agy CLI: {diagnostics.agyAvailable ? "연결됨" : "미설치"}
                              </Badge>
                            </div>
                          </div>
                          <div className="text-[10.5px] text-zinc-400 truncate">
                            모델: {diagnostics.llmActiveModel || "없음"} · 프리셋: {diagnostics.llmPreset} · GPU 레이어: {diagnostics.llmGpuLayers} · 설치됨 {diagnostics.llmModelCount}개
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg bg-black/45 border border-white/[0.07] p-2.5 max-h-32 overflow-y-auto font-mono text-[10.5px] text-zinc-400 space-y-0.5">
                        {diagnostics.logs.length === 0 ? (
                          <div className="text-zinc-600">아직 기록된 엔진 이벤트 로그가 없어요.</div>
                        ) : (
                          diagnostics.logs.slice().reverse().map((line, i) => (
                            <div key={i} className="leading-snug break-all">
                              {line}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11.5px] text-zinc-500">엔진 진단 정보를 불러오는 중이에요...</div>
                  )}
                </div>
              </TabsContent>

              {/* TAB 2: 이야기 · 도우미 */}
              <TabsContent value="story" className="mt-0 space-y-4">
                {/* Connection Status */}
                <div
                  className={cn(
                    "p-3 rounded-xl border flex items-center justify-between gap-3",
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
                      <div className="text-[12px] font-semibold text-zinc-100">
                        {agyStatus?.available ? "기본 작가(Gemini) 연결됨" : "연결 확인 필요"}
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

                {/* Chat Provider & Gemini Support Hybrid Mode */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                  <div>
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      기본 이야기 작가 (채팅 본문 & 작품 엮기)
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      <strong>내장 로컬 작가</strong>는 대화에서 관련 사건을 찾아 다음 장면에 반영해요.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setChatProvider("agy")}
                      className={cn(
                        "p-3 rounded-lg border text-left transition cursor-pointer",
                        chatProvider === "agy"
                          ? "bg-white/[0.1] border-amber-400/50 text-white"
                          : "bg-[#16161B] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      <div className="text-[12px] font-semibold flex items-center gap-1.5">
                        <MessageSquareText className="w-3.5 h-3.5 text-amber-300" />
                        <span>기본 (Gemini)</span>
                      </div>
                      <div className="text-[10.5px] text-zinc-400 mt-1">
                        가장 자연스러운 한국어 서사
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setChatProvider("embedded")}
                      className={cn(
                        "p-3 rounded-lg border text-left transition cursor-pointer",
                        chatProvider === "embedded"
                          ? "bg-amber-400/12 border-amber-400/50 text-white"
                          : "bg-[#16161B] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      <div className="text-[12px] font-semibold flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                        <span>내장 로컬 작가</span>
                      </div>
                      <div className="text-[10.5px] text-zinc-400 mt-1">
                        완전 무료 · 무검열 로컬 집필
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setChatProvider("openai_compat")}
                      className={cn(
                        "p-3 rounded-lg border text-left transition cursor-pointer",
                        chatProvider === "openai_compat"
                          ? "bg-white/[0.1] border-amber-400/50 text-white"
                          : "bg-[#16161B] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      <div className="text-[12px] font-semibold flex items-center gap-1.5">
                        <Server className="w-3.5 h-3.5 text-sky-300" />
                        <span>외부 API 서버</span>
                      </div>
                      <div className="text-[10.5px] text-zinc-400 mt-1">
                        LM Studio · OpenRouter 연결
                      </div>
                    </button>
                  </div>

                  {/* Gemini Director & Memory Keeper Support Toggle */}
                  {chatProvider !== "agy" && (
                    <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-amber-500/[0.07] border border-amber-400/25">
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold text-amber-100 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                          <span>Gemini 서포트 (장기 기억 서기 · 선택지 감독)</span>
                          <Badge variant="amber" className="text-[9.5px] px-1.5 py-0">
                            추천
                          </Badge>
                        </div>
                        <p className="text-[11px] text-zinc-300/85 mt-0.5 leading-relaxed">
                          채팅 본문은 로컬 모델이 검열 없이 쓰고, Gemini가 뒤에서 <strong>누적 줄거리 기억 요약 · 참신한 선택지 보강 · 스토리 추천</strong>을 무료로 받쳐 줘요.
                        </p>
                      </div>
                      <Switch
                        checked={geminiSupportEnabled}
                        onCheckedChange={setGeminiSupportEnabled}
                      />
                    </div>
                  )}

                  {chatProvider === "openai_compat" && (
                    <div className="p-3 rounded-lg bg-[#16161B] border border-white/[0.07] space-y-2.5">
                      <div className="flex flex-wrap gap-1">
                        {LLM_ENDPOINT_PRESETS.map((p) => (
                          <Button
                            key={p.label}
                            size="xs"
                            variant={llmBaseUrl === p.url ? "secondary" : "outline"}
                            onClick={() => setLlmBaseUrl(p.url)}
                          >
                            {p.label}
                          </Button>
                        ))}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="sm:col-span-2">
                          <label className="block text-[10.5px] text-zinc-400 mb-1">
                            서버 주소
                          </label>
                          <Input
                            type="text"
                            value={llmBaseUrl}
                            onChange={(e) => setLlmBaseUrl(e.target.value)}
                            className="h-8 bg-[#121216] text-[12px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-zinc-400 mb-1">
                            API 키
                          </label>
                          <Input
                            type="password"
                            value={llmApiKey}
                            onChange={(e) => setLlmApiKey(e.target.value)}
                            placeholder="선택"
                            className="h-8 bg-[#121216] text-[12px]"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={checkingLlm}
                          onClick={() => void handleCheckLlm()}
                        >
                          <RefreshCw
                            className={cn("w-3 h-3", checkingLlm && "animate-spin")}
                          />
                          <span>모델 불러오기</span>
                        </Button>
                        {llmStatus && (
                          <span
                            className={cn(
                              "text-[11px]",
                              llmStatus.available ? "text-emerald-300" : "text-rose-300"
                            )}
                          >
                            {llmStatus.message}
                          </span>
                        )}
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-zinc-400 mb-1">
                          모델 선택
                        </label>
                        {llmStatus?.available && llmStatus.models.length > 0 ? (
                          <Select value={llmModel} onValueChange={setLlmModel}>
                            <SelectTrigger className="h-8 bg-[#121216] text-[12px]">
                              <SelectValue placeholder="모델을 선택해 주세요" />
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
                            placeholder="모델 이름 입력"
                            className="h-8 bg-[#121216] text-[12px]"
                          />
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[10.5px] text-zinc-400">창의성</label>
                          <Badge variant="amber" className="tabular-nums">
                            {llmTemperature.toFixed(2)}
                          </Badge>
                        </div>
                        <Slider
                          min={0.2}
                          max={1.5}
                          step={0.05}
                          value={[llmTemperature]}
                          onValueChange={([v]) => setLlmTemperature(v)}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Built-in Local Chat Models Gallery (Multi-GGUF + Vulkan GPU Acceleration) */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-semibold text-zinc-100 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                        <span>내장 로컬 모델 (무검열 대화 · 프롬프트 도우미)</span>
                        {embeddedStatus?.installed && (
                          <Badge variant="secondary" className="text-[10px]">
                            설치됨 {embeddedStatus.installedModels.length}개
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                        외부 프로그램 없이 앱 안에서 바로 돌려요. 설치한 <strong>로컬 모델 하나</strong>로 무검열 대화부터 장면 연출·캐릭터 외형까지 모두 처리합니다. (창을 닫아도 다운로드가 계속돼요)
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setCustomGgufOpen((v) => !v)}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>GGUF 링크 추가</span>
                      </Button>
                      {embeddedStatus?.installDir && (
                        <Button
                          size="icon-xs"
                          variant="outline"
                          onClick={() => void onOpenDataDir(embeddedStatus.installDir)}
                          title="로컬 모델(.gguf) 폴더 열기"
                          className="h-7 w-7"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      <Button
                        size="icon-xs"
                        variant="outline"
                        onClick={() =>
                          void api
                            .getEmbeddedPromptEngineStatus()
                            .then(setEmbeddedStatus)
                            .catch(() => {})
                        }
                        title="설치된 모델 새로고침"
                        className="h-7 w-7"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Auto-Detected PC Hardware Profile & Performance Tier Selector */}
                  <div className="p-3 rounded-lg bg-amber-400/[0.05] border border-amber-300/25 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Cpu className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        <span className="text-[11.5px] font-semibold text-zinc-100 truncate">
                          {hwProfile
                            ? `내 PC 자동 감지: ${hwProfile.gpuName}`
                            : "내 PC 사양을 확인하고 있어요..."}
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
                      <p className="text-[10.5px] text-amber-100/80 leading-relaxed">
                        {hwProfile.summary}
                      </p>
                    )}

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
                              "px-2.5 py-1.5 rounded-lg border text-left transition cursor-pointer",
                              active
                                ? "bg-amber-400/18 border-amber-300/55 text-amber-100"
                                : "bg-[#121216] border-white/[0.08] text-zinc-300 hover:border-white/[0.18]"
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-semibold truncate">
                                {p.shortLabel}
                              </span>
                              {isHwMatch && (
                                <span className="text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                                  추천
                                </span>
                              )}
                            </div>
                            <div className="text-[9.5px] text-zinc-400 mt-0.5 truncate">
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

                  <p className="text-[11px] text-zinc-400">
                    {PERFORMANCE_PRESETS.find((p) => p.id === (performancePreset === "auto"
                      ? hwProfile?.recommendedTier : performancePreset))?.desc}
                  </p>

                  {/* Vulkan GPU Acceleration Toggle */}
                  <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-[#16161B] border border-white/[0.06]">
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-semibold text-zinc-100 flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        <span>GPU 가속 사용 (Vulkan)</span>
                      </div>
                      <p className="text-[10.5px] text-zinc-400 mt-0.5">
                        RTX/AMD 그래픽카드로 응답 속도를 크게 높여요. 그림을 그릴 땐 자동으로 VRAM을 비워 충돌을 막아 줘요.
                      </p>
                    </div>
                    <Switch
                      checked={embeddedLlmGpu}
                      onCheckedChange={setEmbeddedLlmGpu}
                    />
                  </div>

                  {/* Custom Local LLM Models Directory */}
                  <div className="px-3 py-2.5 rounded-lg bg-[#16161B] border border-white/[0.06] space-y-1.5">
                    <div className="text-[11.5px] font-semibold text-zinc-100 flex items-center gap-1.5">
                      <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>로컬 모델(.gguf) 저장 폴더 (선택)</span>
                    </div>
                    <Input
                      type="text"
                      value={llmModelsDir}
                      onChange={(e) => setLlmModelsDir(e.target.value)}
                      placeholder="비워두면 기본 앱 폴더 사용 (예: D:\StoryChatModels)"
                      className="h-8 bg-[#121216] text-[11.5px]"
                    />
                    <p className="text-[10.5px] text-zinc-400">
                      대용량 모델을 D: 드라이브 등 다른 경로에 저장하려면 폴더 경로를 적고 저장하세요. 기존 기본 폴더에 있던 모델도 함께 인식돼요.
                    </p>
                  </div>

                  {/* Custom HuggingFace GGUF URL Downloader */}
                  {customGgufOpen && (
                    <div className="p-3 rounded-lg bg-[#16161B] border border-amber-400/25 space-y-2">
                      <div className="text-[11px] font-medium text-amber-200">
                        원하는 HuggingFace `.gguf` 직링크를 넣으면 바로 내려받아 사용할 수 있어요
                      </div>
                      <Input
                        type="text"
                        value={customGgufUrl}
                        onChange={(e) => setCustomGgufUrl(e.target.value)}
                        placeholder="https://huggingface.co/.../resolve/main/model-Q4_K_M.gguf"
                        className="h-8 bg-[#121216] text-[11.5px]"
                      />
                      <div className="flex items-center gap-2">
                        <Input
                          type="text"
                          value={customGgufName}
                          onChange={(e) => setCustomGgufName(e.target.value)}
                          placeholder="저장할 파일명 (비워두면 자동 추출)"
                          className="h-8 bg-[#121216] text-[11.5px] flex-1"
                        />
                        <Button
                          size="xs"
                          variant="amber"
                          disabled={!customGgufUrl.trim()}
                          onClick={() => {
                            const id = `custom-gguf-${Date.now()}`;
                            const name =
                              customGgufName.trim() ||
                              customGgufUrl.split("?")[0].split("/").pop() ||
                              "custom-model.gguf";
                            void handleDownloadLocalChatModel(
                              id,
                              customGgufUrl.trim(),
                              name,
                              name.replace(/\.gguf$/i, ""),
                              true
                            );
                          }}
                          className="h-8 px-3 shrink-0"
                        >
                          <Download className="w-3 h-3" />
                          <span>다운로드</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {activeEmbeddedTask && (
                    <div className="p-2.5 rounded-lg bg-[#16161B] border border-amber-400/25 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-amber-200 truncate">
                          {activeEmbeddedTask.detail}
                        </span>
                        {activeEmbeddedTask.percent !== null && (
                          <span className="text-zinc-300 tabular-nums shrink-0 ml-2">
                            {activeEmbeddedTask.percent}%
                          </span>
                        )}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full bg-amber-400 transition-all duration-300"
                          style={{
                            width: `${Math.max(activeEmbeddedTask.percent ?? 15, 4)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Curated Local Chat & Helper Models List */}
                  <div className="space-y-1.5">
                    {CURATED_LOCAL_CHAT_MODELS.map((m) => {
                      const isInstalled =
                        embeddedStatus?.installedModels.some(
                          (f) => f.toLowerCase() === m.fileName.toLowerCase()
                        ) ?? false;
                      const dlTask = backgroundTasks.find(
                        (t) => t.id === `model:${m.id}` && t.status === "running"
                      );
                      const isSelected =
                        !m.helperOnly &&
                        (embeddedChatModel.toLowerCase() === m.fileName.toLowerCase() ||
                          (!embeddedChatModel &&
                            embeddedStatus?.activeModelFile.toLowerCase() ===
                              m.fileName.toLowerCase()));
                      const fit = evaluateLocalModelFit(m, hwProfile);
                      const isTopPick =
                        m.id === pickBestLocalModelForPreset(hwProfile, performancePreset);

                      return (
                        <div
                          key={m.id}
                          onClick={() => {
                            if (isInstalled && !m.helperOnly) {
                              setEmbeddedChatModel(m.fileName);
                              setChatProvider("embedded");
                            }
                          }}
                          className={cn(
                            "p-2.5 rounded-lg border transition space-y-1.5",
                            isSelected
                              ? "bg-amber-400/12 border-amber-400/50 cursor-pointer"
                              : isTopPick
                              ? "bg-emerald-500/[0.06] border-emerald-400/35 cursor-pointer"
                              : isInstalled && !m.helperOnly
                              ? "bg-[#16161B] border-white/[0.08] hover:border-white/[0.2] cursor-pointer"
                              : "bg-[#141418] border-white/[0.06]"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[12px] font-semibold text-zinc-100">
                                  {m.name}
                                </span>
                                {isTopPick && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9.5px] px-1.5 py-0 border-emerald-400/45 text-emerald-200 bg-emerald-500/15"
                                  >
                                    ★ 내 PC 1순위
                                  </Badge>
                                )}
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "text-[9.5px] px-1.5 py-0",
                                    fit.level === "fast"
                                      ? "border-emerald-400/35 text-emerald-300 bg-emerald-500/10"
                                      : fit.level === "slow"
                                      ? "border-rose-400/35 text-rose-300 bg-rose-500/10"
                                      : "border-amber-300/30 text-amber-200 bg-amber-400/10"
                                  )}
                                >
                                  {fit.badge}
                                </Badge>
                                <span className="text-[10px] text-zinc-500">
                                  {m.sizeLabel}
                                </span>
                              </div>
                              <p className="text-[10.5px] text-zinc-400 mt-0.5 leading-snug">
                                {m.summary}
                              </p>
                            </div>

                            <div className="shrink-0 flex items-center gap-1.5">
                              {dlTask ? (
                                <Badge variant="amber" className="text-[10px] gap-1">
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>{dlTask.percent ?? 0}%</span>
                                </Badge>
                              ) : isInstalled ? (
                                <>
                                  {isSelected ? (
                                    <Badge variant="amber" className="text-[10px] gap-1">
                                      <Check className="w-3 h-3" />
                                      <span>선택됨</span>
                                    </Badge>
                                  ) : (
                                    <Button
                                      size="xs"
                                      variant="secondary"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setEmbeddedChatModel(m.fileName);
                                        setChatProvider("embedded");
                                      }}
                                      className="h-7 px-2.5 text-[11px]"
                                    >
                                      선택
                                    </Button>
                                  )}
                                  <Button
                                    size="icon-xs"
                                    variant="ghost"
                                    title="모델 파일 삭제"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void api
                                        .deleteEmbeddedLlmModel(m.fileName)
                                        .then(() => api.getEmbeddedPromptEngineStatus())
                                        .then((st) => {
                                          setEmbeddedStatus(st);
                                          if (
                                            embeddedChatModel.toLowerCase() ===
                                            m.fileName.toLowerCase()
                                          ) {
                                            setEmbeddedChatModel(st.installedModels.slice(-1)[0] || "");
                                          }
                                        })
                                        .catch(() => {});
                                    }}
                                    className="h-7 w-7 text-zinc-500 hover:text-rose-300"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  size="xs"
                                  variant={isTopPick ? "amber" : "outline"}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDownloadLocalChatModel(
                                      m.id,
                                      m.downloadUrl,
                                      m.fileName,
                                      m.name,
                                      !m.helperOnly
                                    );
                                  }}
                                  className="h-7 px-2.5 text-[11px]"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>설치</span>
                                </Button>
                              )}
                            </div>
                          </div>

                          {dlTask && (
                            <div className="space-y-1 pt-0.5">
                              <div className="text-[10px] text-amber-200 truncate">
                                {dlTask.detail}
                              </div>
                              <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full bg-amber-400 transition-all duration-300"
                                  style={{ width: `${Math.max(dlTask.percent ?? 5, 3)}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* User-added custom .gguf files detected in the llama folder */}
                    {(embeddedStatus?.installedModels ?? [])
                      .filter(
                        (f) =>
                          !CURATED_LOCAL_CHAT_MODELS.some(
                            (c) => c.fileName.toLowerCase() === f.toLowerCase()
                          )
                      )
                      .map((customFile) => {
                        const isSelected =
                          embeddedChatModel.toLowerCase() === customFile.toLowerCase();
                        return (
                          <div
                            key={customFile}
                            onClick={() => {
                              setEmbeddedChatModel(customFile);
                              setChatProvider("embedded");
                            }}
                            className={cn(
                              "flex items-center justify-between gap-2 p-2.5 rounded-lg border transition cursor-pointer",
                              isSelected
                                ? "bg-amber-400/12 border-amber-400/50"
                                : "bg-[#16161B] border-white/[0.08] hover:border-white/[0.2]"
                            )}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[12px] font-semibold text-zinc-100 truncate">
                                  {customFile.replace(/\.gguf$/i, "")}
                                </span>
                                <Badge variant="secondary" className="text-[9.5px] px-1.5 py-0">
                                  직접 추가
                                </Badge>
                              </div>
                              <div className="text-[10px] text-zinc-500 truncate">
                                {customFile}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {isSelected ? (
                                <Badge variant="amber" className="text-[10px] gap-1">
                                  <Check className="w-3 h-3" />
                                  <span>선택됨</span>
                                </Badge>
                              ) : (
                                <Button size="xs" variant="secondary" className="h-7 px-2.5 text-[11px]">
                                  선택
                                </Button>
                              )}
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                title="모델 파일 삭제"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void api
                                    .deleteEmbeddedLlmModel(customFile)
                                    .then(() => api.getEmbeddedPromptEngineStatus())
                                    .then((st) => {
                                      setEmbeddedStatus(st);
                                      if (
                                        embeddedChatModel.toLowerCase() ===
                                        customFile.toLowerCase()
                                      ) {
                                        setEmbeddedChatModel(st.installedModels.slice(-1)[0] || "");
                                      }
                                    })
                                    .catch(() => {});
                                }}
                                className="h-7 w-7 text-zinc-500 hover:text-rose-300"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                  </div>

                  {embeddedError && (
                    <div className="text-[11px] text-rose-300">{embeddedError}</div>
                  )}
                </div>

                {/* Hybrid Image Prompt Writer */}
                <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                  <div>
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      장면 이미지 프롬프트 작성 방식
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      채팅에서 받은 영어 설명은 그대로 사용해요. 별도 서버를 지정하면 설명을 다시 작성해요.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setImagePromptProvider("same")}
                      className={cn(
                        "p-3 rounded-lg border text-left transition cursor-pointer",
                        imagePromptProvider === "same"
                          ? "bg-white/[0.1] border-amber-400/50 text-white"
                          : "bg-[#16161B] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      <div className="text-[12px] font-semibold">채팅 모델과 동일</div>
                      <div className="text-[10.5px] text-zinc-400 mt-0.5">
                        대화 모델이 이미지 설명도 함께 작성
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setImagePromptProvider("embedded")}
                      className={cn(
                        "p-3 rounded-lg border text-left transition cursor-pointer",
                        imagePromptProvider === "embedded"
                          ? "bg-amber-400/12 border-amber-400/50 text-white"
                          : "bg-[#16161B] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      <div className="text-[12px] font-semibold">내장 모델로 보완</div>
                      <div className="text-[10.5px] text-zinc-400 mt-0.5">
                        영어 설명이 없으면 내장 모델로 작성
                      </div>
                    </button>
                  </div>

                  <Accordion
                    type="single"
                    collapsible
                    defaultValue={
                      imagePromptProvider === "openai_compat" ? "ext-prompt" : undefined
                    }
                  >
                    <AccordionItem value="ext-prompt" className="bg-[#151519]">
                      <AccordionTrigger className="py-2 text-[11px] text-zinc-400">
                        <span>고급 · 외부 프롬프트 서버 / 연결 경로</span>
                      </AccordionTrigger>
                      <AccordionContent className="pt-2.5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-zinc-400">
                            별도 OpenAI 호환 서버를 프롬프트 작성기로 사용
                          </span>
                          <Button
                            size="xs"
                            variant={
                              imagePromptProvider === "openai_compat" ? "amber" : "outline"
                            }
                            onClick={() => setImagePromptProvider("openai_compat")}
                          >
                            {imagePromptProvider === "openai_compat" ? "사용 중" : "전환"}
                          </Button>
                        </div>

                        {imagePromptProvider === "openai_compat" && (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <Input
                                type="text"
                                value={imagePromptBaseUrl}
                                onChange={(e) => setImagePromptBaseUrl(e.target.value)}
                                placeholder="https://openrouter.ai/api/v1"
                                className="sm:col-span-2 h-8 bg-[#121216] text-[12px]"
                              />
                              <Input
                                type="password"
                                value={imagePromptApiKey}
                                onChange={(e) => setImagePromptApiKey(e.target.value)}
                                placeholder="API 키"
                                className="h-8 bg-[#121216] text-[12px]"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                size="xs"
                                variant="secondary"
                                disabled={checkingImgPromptLlm}
                                onClick={() => void handleCheckImgPromptLlm()}
                              >
                                <RefreshCw
                                  className={cn(
                                    "w-3 h-3",
                                    checkingImgPromptLlm && "animate-spin"
                                  )}
                                />
                                <span>모델 불러오기</span>
                              </Button>
                              {imgPromptLlmStatus && (
                                <span
                                  className={cn(
                                    "text-[11px]",
                                    imgPromptLlmStatus.available
                                      ? "text-emerald-300"
                                      : "text-rose-300"
                                  )}
                                >
                                  {imgPromptLlmStatus.message}
                                </span>
                              )}
                            </div>
                            <Input
                              type="text"
                              value={imagePromptModel}
                              onChange={(e) => setImagePromptModel(e.target.value)}
                              placeholder="모델 이름 (비우면 자동)"
                              className="h-8 bg-[#121216] text-[12px]"
                            />
                          </div>
                        )}

                        <div className="pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10.5px] text-zinc-400 mb-1">
                              기본 작가 실행 경로
                            </label>
                            <Input
                              type="text"
                              value={agyPath}
                              onChange={(e) => setAgyPath(e.target.value)}
                              placeholder="agy"
                              className="h-8 bg-[#121216] text-[12px]"
                            />
                          </div>
                          <div>
                            <label className="block text-[10.5px] text-zinc-400 mb-1">
                              선호 모델 (비우면 자동)
                            </label>
                            <Input
                              type="text"
                              value={defaultModel}
                              onChange={(e) => setDefaultModel(e.target.value)}
                              placeholder="자동 선택"
                              className="h-8 bg-[#121216] text-[12px]"
                            />
                          </div>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </div>
              </TabsContent>

              {/* TAB 3: 이미지 · 화풍 */}
              <TabsContent value="image" className="mt-0 space-y-4">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[12.5px] font-semibold text-zinc-100">
                      기본 이미지 모델 선택 & 설치
                    </label>
                    <span className="text-[11px] text-zinc-500">
                      모델 설치 중 창을 닫아도 우측 하단에서 계속 진행돼요
                    </span>
                  </div>
                  <ModelGalleryPicker
                    selectedProvider={imageProvider}
                    selectedModel={comfyuiCheckpoint}
                    onSelect={(prov, modelFile) => {
                      setImageProvider(prov);
                      setComfyuiCheckpoint(modelFile);
                    }}
                  />
                </div>

                {imageProvider === "comfyui" && (
                  <>
                    <LoraPicker
                      label="기본 보조 스타일 (LoRA)"
                      loraName={comfyuiLora}
                      loraStrength={comfyuiLoraStrength}
                      onChangeLora={setComfyuiLora}
                      onChangeStrength={setComfyuiLoraStrength}
                    />

                    {/* Character Face Lock (IP-Adapter / FaceID) */}
                    <div className="p-3.5 rounded-xl bg-[#111114] border border-white/[0.08] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-100">
                            <UserRound className="w-3.5 h-3.5 text-amber-300" />
                            <span>캐릭터 얼굴 고정 (IP-Adapter / FaceID)</span>
                            {faceLockStatus && (
                              <Badge variant={faceLockStatus.available ? "emerald" : "secondary"}>
                                {faceLockStatus.available
                                  ? faceLockStatus.mode === "faceid"
                                    ? "FaceID V2 활성"
                                    : "IP-Adapter Face 활성"
                                  : "미설치"}
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-0.5">
                            {faceLockStatus?.message ||
                              "캐릭터 프로필 이미지를 ComfyUI에 레퍼런스로 전달해 장면마다 얼굴을 일관되게 유지해요."}
                          </div>
                        </div>
                        <Switch
                          checked={faceLockEnabled}
                          onCheckedChange={setFaceLockEnabled}
                        />
                      </div>

                      {faceLockEnabled && (
                        <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                          <div className="flex items-center justify-between text-[11px] text-zinc-400">
                            <span>얼굴 반영 강도</span>
                            <span className="text-amber-200 tabular-nums">
                              {faceLockStrength.toFixed(2)}
                            </span>
                          </div>
                          <Slider
                            min={0.25}
                            max={0.95}
                            step={0.05}
                            value={[faceLockStrength]}
                            onValueChange={([v]) => setFaceLockStrength(v)}
                          />
                        </div>
                      )}

                      {faceLockStatus && !faceLockStatus.available && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[10.5px] text-zinc-500">
                            SDXL 체크포인트에서 동작 (ComfyUI_IPAdapter_plus + Plus Face + CLIP-ViT-H 자동 설치)
                          </span>
                          <Button
                            type="button"
                            size="xs"
                            variant="amber"
                            disabled={installingFaceLock}
                            onClick={async () => {
                              setInstallingFaceLock(true);
                              setFaceLockErr(null);
                              try {
                                const st = await api.installFaceLockPack();
                                setFaceLockStatus(st);
                              } catch (e) {
                                setFaceLockErr(
                                  typeof e === "string"
                                    ? e
                                    : "얼굴 고정 팩 설치에 실패했어요."
                                );
                              } finally {
                                setInstallingFaceLock(false);
                              }
                            }}
                            className="h-7 px-2.5 shrink-0"
                          >
                            {installingFaceLock ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>{installingFaceLock ? "설치 중..." : "얼굴 고정 팩 원클릭 설치"}</span>
                          </Button>
                        </div>
                      )}

                      {faceLockErr && (
                        <div className="text-[11px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
                          {faceLockErr}
                        </div>
                      )}
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
                      <div>
                        <label className="block text-[11.5px] font-medium text-zinc-300 mb-1.5">
                          이미지 비율 · 크기
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {SIZE_PRESETS.map((sz) => {
                            const active =
                              comfyuiWidth === sz.w && comfyuiHeight === sz.h;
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
                                  active &&
                                    "bg-white/[0.12] border-amber-400/50 text-white"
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
                            <span>세부 화질 · 제외할 요소 · 연결 주소</span>
                          </AccordionTrigger>
                          <AccordionContent className="pt-2.5 space-y-3">
                            <div>
                              <label className="block text-[11px] text-zinc-400 mb-1">
                                로컬 화풍 도우미 주소
                              </label>
                              <Input
                                type="text"
                                value={comfyuiUrl}
                                onChange={(e) => setComfyuiUrl(e.target.value)}
                                placeholder="http://127.0.0.1:8188"
                                className="h-8 bg-[#121216] text-[12px]"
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
                                  min={1}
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
                                onChange={(e) =>
                                  setComfyuiNegativePrompt(e.target.value)
                                }
                                className="bg-[#121216] text-[11.5px] text-zinc-300"
                              />
                            </div>
                          </AccordionContent>
                        </AccordionItem>
                      </Accordion>
                    </div>
                  </>
                )}
              </TabsContent>
            </div>
          </Tabs>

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
