import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { api } from "../api";
import { downloadStore, useBackgroundDownloads } from "@/lib/downloadStore";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  CURATED_IMAGE_MODELS,
  type CuratedImageModel,
  type EngineInstallProgressPayload,
  type ImageModelCategory,
  type LocalArtEngineStatus,
  type ModelDownloadProgressPayload,
} from "../types";

interface ModelGalleryPickerProps {
  selectedProvider: "agy" | "comfyui";
  selectedModel: string;
  onSelect: (provider: "agy" | "comfyui", modelFileName: string) => void;
  compact?: boolean;
  /** Narrow sidebar layout (e.g. ImageStudio left panel) renders sleek 1-column cards */
  narrow?: boolean;
}

function findExactInstalledFile(
  model: CuratedImageModel,
  installedFiles: string[]
): string | null {
  if (model.provider === "agy") return "";
  if (model.fileName) {
    const exact = installedFiles.find(
      (f) => f.toLowerCase() === model.fileName!.toLowerCase()
    );
    if (exact) return exact;
  }
  return null;
}

function previewForExtraFile(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.includes("gonzalo") || lower.includes("krea"))
    return "/model-previews/krea2_editorial.jpg";
  if (lower.includes("dreamshaper")) return "/model-previews/dreamshaper_3d.jpg";
  if (lower.includes("blue_pencil") || lower.includes("bluepencil"))
    return "/model-previews/blue_pencil_pastel.jpg";
  if (lower.includes("kohaku")) return "/model-previews/kohaku_greenhouse.jpg";
  if (lower.includes("hassaku")) return "/model-previews/hassaku.jpg";
  if (lower.includes("wai")) return "/model-previews/wai_illustrious.jpg";
  if (lower.includes("noob")) return "/model-previews/noobai_dark.jpg";
  if (lower.includes("realvis") || lower.includes("epicreal") || lower.includes("cyberreal"))
    return "/model-previews/realvis_portrait.jpg";
  if (lower.includes("juggernaut") || lower.includes("real"))
    return "/model-previews/juggernaut_noir.jpg";
  if (lower.includes("animagine")) return "/model-previews/animagine.jpg";
  return "/model-previews/wai_illustrious.jpg";
}

function categoryForExtraFile(fileName: string): ImageModelCategory {
  const lower = fileName.toLowerCase();
  if (
    lower.includes("gonzalo") ||
    lower.includes("krea") ||
    lower.includes("real") ||
    lower.includes("juggernaut") ||
    lower.includes("photo")
  ) {
    return "photo";
  }
  if (lower.includes("dreamshaper") || lower.includes("3d")) {
    return "semi";
  }
  return "anime";
}

function tagForExtraFile(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.includes("gonzalo") || lower.includes("krea")) {
    return "Krea 2 · 차세대 실사";
  }
  return "내가 추가한 화풍";
}

export const ModelGalleryPicker: React.FC<ModelGalleryPickerProps> = ({
  selectedProvider,
  selectedModel,
  onSelect,
  compact = false,
  narrow = false,
}) => {
  const backgroundTasks = useBackgroundDownloads();
  const activeModelTask = backgroundTasks.find(
    (t) => t.kind === "model" && t.status === "running"
  );
  const activeArtEngineTask = backgroundTasks.find(
    (t) => t.kind === "art-engine" && t.status === "running"
  );

  const [engineStatus, setEngineStatus] = useState<LocalArtEngineStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [startingEngine, setStartingEngine] = useState(false);
  const [installingEngineLocal, setInstallingEngineLocal] = useState(false);
  const [engineProgress, setEngineProgress] =
    useState<EngineInstallProgressPayload | null>(null);

  const [downloadingModelIdLocal, setDownloadingModelIdLocal] = useState<string | null>(null);
  const [downloadProgressLocal, setDownloadProgressLocal] =
    useState<ModelDownloadProgressPayload | null>(null);

  const installingEngine = installingEngineLocal || Boolean(activeArtEngineTask);
  const downloadingModelId = downloadingModelIdLocal || activeModelTask?.modelId || null;
  const downloadProgress: ModelDownloadProgressPayload | null = activeModelTask
    ? {
        modelId: activeModelTask.modelId || "",
        fileName: activeModelTask.title,
        status: "downloading",
        downloadedBytes: 0,
        totalBytes: 0,
        percent: activeModelTask.percent ?? 0,
        detail: activeModelTask.detail,
      }
    : downloadProgressLocal;

  const [showLinkInstaller, setShowLinkInstaller] = useState(false);
  const [modelCategory, setModelCategory] = useState<"all" | ImageModelCategory>("all");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkFileName, setLinkFileName] = useState("");
  const [linkToken, setLinkToken] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const st = await api.getLocalArtEngineStatus();
      setEngineStatus(st);
    } catch {
      // ignore silently
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const handleFocus = () => {
      void refreshStatus();
    };
    window.addEventListener("focus", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, [refreshStatus]);

  // While local helper is installed but still booting in background, re-check gently until online
  useEffect(() => {
    if (!engineStatus?.installed || engineStatus.running) return;
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [engineStatus?.installed, engineStatus?.running, refreshStatus]);

  useEffect(() => {
    let unlistenDl: (() => void) | undefined;
    let unlistenEng: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;

    void api
      .onModelDownloadProgress((p) => {
        setDownloadProgressLocal(p);
        if (p.status === "done") {
          setDownloadingModelIdLocal(null);
          void refreshStatus();
        } else if (p.status === "error") {
          setDownloadingModelIdLocal(null);
          setNotice(p.detail);
        }
      })
      .then((fn) => {
        unlistenDl = fn;
      });

    void api
      .onEngineInstallProgress((p) => {
        setEngineProgress(p);
        if (p.status === "done") {
          setInstallingEngineLocal(false);
          void refreshStatus();
        }
      })
      .then((fn) => {
        unlistenEng = fn;
      });

    void api
      .onLocalArtEngineStatus((st) => {
        setEngineStatus(st);
        if (st.running) {
          setStartingEngine(false);
          setNotice(null);
        }
      })
      .then((fn) => {
        unlistenStatus = fn;
      });

    return () => {
      unlistenDl?.();
      unlistenEng?.();
      unlistenStatus?.();
    };
  }, [refreshStatus]);

  const installedFiles = engineStatus?.installedModels ?? [];

  // Match curated cards only to their exact filename so different versions
  // (e.g. hassakuSDXLV0_4b vs hassakuXLIllustrious_v22 vs v30) always appear clearly as separate cards.
  const { curatedFileMap, extraInstalledFiles } = useMemo(() => {
    const claimed = new Set<string>();
    const map: Record<string, string | null> = {};

    for (const m of CURATED_IMAGE_MODELS) {
      if (m.provider === "agy") {
        map[m.id] = "";
        continue;
      }
      const found = findExactInstalledFile(m, installedFiles);
      if (found) {
        claimed.add(found.toLowerCase());
        map[m.id] = found;
      } else {
        map[m.id] = null;
      }
    }

    const extras = installedFiles.filter((f) => !claimed.has(f.toLowerCase()));
    return { curatedFileMap: map, extraInstalledFiles: extras };
  }, [installedFiles]);

  const handleStartEngine = async () => {
    setStartingEngine(true);
    setNotice(null);
    try {
      const st = await api.startLocalArtEngine();
      setEngineStatus(st);
      if (!st.running) {
        setNotice("화풍 도우미를 켜는 중이에요. 잠시 후 새로고침을 눌러 주세요.");
      }
    } catch (e) {
      setNotice(typeof e === "string" ? e : "화풍 도우미를 시작하지 못했어요.");
    } finally {
      setStartingEngine(false);
    }
  };

  const handleInstallEngine = async () => {
    setInstallingEngineLocal(true);
    setNotice(null);
    downloadStore.upsert({
      id: "art-engine",
      kind: "art-engine",
      title: "로컬 화풍 도우미",
      detail: "설치를 준비하는 중이에요... (창을 닫아도 계속 진행돼요)",
      percent: null,
      status: "running",
    });
    try {
      const st = await api.installLocalArtEngine();
      setEngineStatus(st);
      if (st.installed) {
        downloadStore.upsert({
          id: "art-engine",
          kind: "art-engine",
          title: "로컬 화풍 도우미",
          detail: st.running
            ? "설치 및 실행이 완료되었어요!"
            : "설치가 완료되었어요! 이제 화풍 모델을 내려받을 수 있어요.",
          percent: 100,
          status: "done",
        });
      } else {
        const msg = "설치 상태를 확인하지 못했어요. 잠시 후 새로고침을 눌러 주세요.";
        setNotice(msg);
        downloadStore.upsert({
          id: "art-engine",
          kind: "art-engine",
          title: "로컬 화풍 도우미",
          detail: msg,
          percent: null,
          status: "error",
        });
      }
    } catch (e) {
      const msg = typeof e === "string" ? e : "자동 설치 중 문제가 생겼어요.";
      setNotice(msg);
      downloadStore.upsert({
        id: "art-engine",
        kind: "art-engine",
        title: "로컬 화풍 도우미",
        detail: msg,
        percent: null,
        status: "error",
      });
    } finally {
      setInstallingEngineLocal(false);
    }
  };

  const handleDirectDownload = async (model: CuratedImageModel) => {
    if (!model.directDownloadUrl || !model.fileName || downloadingModelId) return;
    setDownloadingModelIdLocal(model.id);
    setNotice(null);
    downloadStore.upsert({
      id: `model:${model.id}`,
      kind: "model",
      modelId: model.id,
      title: model.name,
      detail: "화풍 파일을 내려받기 시작했어요... (창을 닫아도 계속 진행돼요)",
      percent: 0,
      status: "running",
    });
    setDownloadProgressLocal({
      modelId: model.id,
      fileName: model.fileName,
      status: "downloading",
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      detail: "화풍 파일을 내려받기 시작했어요...",
    });
    try {
      const savedName = await api.downloadComfyuiModel({
        modelId: model.id,
        downloadUrl: model.directDownloadUrl,
        fileName: model.fileName,
      });
      await refreshStatus();
      onSelect("comfyui", savedName);
    } catch (e) {
      const msg = typeof e === "string" ? e : "화풍 설치 중 문제가 생겼어요.";
      setNotice(msg);
      downloadStore.upsert({
        id: `model:${model.id}`,
        kind: "model",
        modelId: model.id,
        title: model.name,
        detail: msg,
        percent: null,
        status: "error",
      });
    } finally {
      setDownloadingModelIdLocal(null);
    }
  };

  const handleLinkInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim() || downloadingModelId) return;
    setDownloadingModelIdLocal("custom-link");
    setNotice(null);
    downloadStore.upsert({
      id: "model:custom-link",
      kind: "model",
      modelId: "custom-link",
      title: linkFileName.trim() || "링크 화풍 모델",
      detail: "링크에서 모델을 내려받는 중이에요... (창을 닫아도 계속 진행돼요)",
      percent: 0,
      status: "running",
    });
    try {
      const savedName = await api.downloadComfyuiModel({
        modelId: "custom-link",
        downloadUrl: linkUrl.trim(),
        fileName: linkFileName.trim(),
        apiToken: linkToken.trim() || null,
      });
      await refreshStatus();
      onSelect("comfyui", savedName);
      setLinkUrl("");
      setLinkFileName("");
      setShowLinkInstaller(false);
    } catch (e) {
      const msg = typeof e === "string" ? e : "링크에서 화풍을 내려받지 못했어요.";
      setNotice(msg);
      downloadStore.upsert({
        id: "model:custom-link",
        kind: "model",
        modelId: "custom-link",
        title: linkFileName.trim() || "링크 화풍 모델",
        detail: msg,
        percent: null,
        status: "error",
      });
    } finally {
      setDownloadingModelIdLocal(null);
    }
  };

  const handleOpenFolder = async () => {
    if (!engineStatus?.checkpointsDir) return;
    try {
      await api.openInExplorer(engineStatus.checkpointsDir);
    } catch {
      setNotice("아직 화풍 폴더가 만들어지지 않았어요. 먼저 화풍 도우미를 설치해 주세요.");
    }
  };

  return (
    <div className="space-y-3">
      {/* Compact Local Helper Status Bar */}
      <div className="p-2.5 rounded-lg bg-[#111114] border border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              engineStatus?.running
                ? "bg-emerald-400"
                : engineStatus?.installed
                ? "bg-amber-400"
                : "bg-zinc-600"
            }`}
          />
          <span className="text-[11.5px] text-zinc-300 truncate">
            {installingEngine && engineProgress
              ? `${engineProgress.step} · ${engineProgress.detail}`
              : engineStatus?.message || "설치된 화풍 목록을 확인하는 중..."}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {engineStatus && !engineStatus.installed && (
            <button
              type="button"
              disabled={installingEngine}
              onClick={() => void handleInstallEngine()}
              className="h-6 px-2.5 rounded-md bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-zinc-950 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
            >
              {installingEngine ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Download className="w-3 h-3" />
              )}
              <span>{installingEngine ? "설치 중..." : "로컬 화풍 도우미 설치"}</span>
            </button>
          )}

          {engineStatus?.installed && !engineStatus.running && (
            <button
              type="button"
              disabled={startingEngine}
              onClick={() => void handleStartEngine()}
              className="h-6 px-2.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-200 font-medium text-[11px] flex items-center gap-1 cursor-pointer"
            >
              {startingEngine ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              <span>{startingEngine ? "켜는 중..." : "화풍 도우미 켜기"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowLinkInstaller((v) => !v)}
            className={`h-6 px-2 rounded-md border text-[11px] flex items-center gap-1 transition cursor-pointer ${
              showLinkInstaller
                ? "bg-white/[0.12] border-white/[0.25] text-white"
                : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.08] text-zinc-300"
            }`}
          >
            <Link2 className="w-3 h-3 text-amber-300" />
            <span>링크로 추가</span>
          </button>

          {engineStatus?.installed && (
            <button
              type="button"
              onClick={() => void handleOpenFolder()}
              title="화풍 폴더 열기"
              className="h-6 px-2 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 flex items-center gap-1 text-[11px] cursor-pointer"
            >
              <FolderOpen className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            disabled={loadingStatus}
            onClick={() => void refreshStatus()}
            title="목록 새로고침"
            className="h-6 px-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loadingStatus ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Inline Custom Link Installer Drawer */}
      {showLinkInstaller && (
        <div className="p-3 rounded-lg bg-[#111114] border border-amber-400/25 space-y-2">
          <div className="text-[11.5px] font-medium text-zinc-200 flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-amber-300" />
            <span>다운로드 링크로 새 화풍 바로 설치하기</span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Hugging Face나 Civitai의 모델 다운로드 링크를 붙여넣으면 앱이 자동으로 폴더에 설치해 줘요.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
            <Input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="모델 다운로드 링크 (https://...)"
              className="sm:col-span-2 h-8 bg-[#18181C] text-[12px]"
            />
            <Input
              type="text"
              value={linkFileName}
              onChange={(e) => setLinkFileName(e.target.value)}
              placeholder="저장 이름 (선택)"
              className="h-8 bg-[#18181C] text-[12px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              type="password"
              value={linkToken}
              onChange={(e) => setLinkToken(e.target.value)}
              placeholder="로그인이 필요한 링크일 때만 토큰 입력 (선택)"
              className="flex-1 min-w-[180px] h-8 bg-[#18181C] text-[11.5px]"
            />
            <Button
              size="sm"
              disabled={!linkUrl.trim() || Boolean(downloadingModelId)}
              onClick={(e) => void handleLinkInstall(e)}
              className="shrink-0"
            >
              {downloadingModelId === "custom-link" ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{downloadProgress?.percent ?? 0}%</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>바로 설치</span>
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Active Download Progress Banner */}
      {downloadingModelId && downloadProgress && (
        <div className="p-2.5 rounded-lg bg-[#141418] border border-amber-400/30 space-y-1.5">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="text-amber-200 flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{downloadProgress.detail}</span>
            </span>
            <span className="text-zinc-400">{downloadProgress.percent}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-200"
              style={{ width: `${Math.max(downloadProgress.percent, 4)}%` }}
            />
          </div>
        </div>
      )}

      {notice && (
        <div className="px-3 py-2 rounded-lg bg-rose-950/35 border border-rose-500/30 text-[11.5px] text-rose-200">
          {notice}
        </div>
      )}

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-1">
        {(
          [
            { id: "all", label: "전체" },
            { id: "photo", label: "실사 · 사진" },
            { id: "anime", label: "2D 애니 · 웹툰" },
            { id: "semi", label: "3D · 세미리얼" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setModelCategory(tab.id)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition cursor-pointer ${
              modelCategory === tab.id
                ? "bg-white/[0.12] border-amber-400/50 text-white"
                : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.15]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Visual Art-Style Model Cards Grid */}
      <div
        className={`grid gap-2 ${
          narrow
            ? "grid-cols-1"
            : compact
            ? "grid-cols-2 sm:grid-cols-3"
            : "grid-cols-2 sm:grid-cols-3"
        }`}
      >
        {/* User-added installed models shown first alongside Default AI so they're immediately visible */}
        {extraInstalledFiles
          .filter(
            (fileName) =>
              modelCategory === "all" || categoryForExtraFile(fileName) === modelCategory
          )
          .map((fileName) => {
          const isSelected =
            selectedProvider === "comfyui" &&
            selectedModel.toLowerCase() === fileName.toLowerCase();
          const displayName = fileName.replace(/\.(safetensors|ckpt)$/i, "");
          return (
            <div
              key={fileName}
              onClick={() => onSelect("comfyui", fileName)}
              className={`group relative rounded-xl overflow-hidden border transition flex flex-col justify-end cursor-pointer select-none ${
                narrow ? "min-h-[92px]" : "min-h-[136px]"
              } ${
                isSelected
                  ? "border-amber-400 ring-1 ring-amber-400/50 shadow-lg"
                  : "border-white/[0.1] hover:border-white/[0.28]"
              }`}
            >
              <img
                src={previewForExtraFile(fileName)}
                alt={displayName}
                className="absolute inset-0 w-full h-full object-cover opacity-80 group-hover:scale-105 transition duration-500"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/92 via-black/55 to-black/25" />

              <div className="relative z-10 p-2.5 flex items-center justify-between gap-1.5 mb-auto">
                <span className="px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-sm border border-white/[0.1] text-[9.5px] text-zinc-200 whitespace-nowrap truncate">
                  {tagForExtraFile(fileName)}
                </span>
                {isSelected ? (
                  <span className="px-2 py-0.5 rounded-full bg-amber-400 text-zinc-950 text-[9.5px] font-bold flex items-center gap-0.5 whitespace-nowrap shrink-0">
                    <Check className="w-2.5 h-2.5 stroke-[3] shrink-0" />
                    <span>선택됨</span>
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/40 backdrop-blur-sm text-[9.5px] text-emerald-200 whitespace-nowrap shrink-0">
                    사용 가능
                  </span>
                )}
              </div>

              <div className={`relative z-10 px-2.5 pb-2.5 ${narrow ? "pt-1" : "pt-4"}`}>
                <div className="text-[12.5px] font-semibold text-white truncate">
                  {displayName}
                </div>
                <p className="text-[10.5px] text-zinc-300/85 mt-0.5 truncate">
                  {fileName}
                </p>
              </div>
            </div>
          );
        })}

        {CURATED_IMAGE_MODELS.filter(
          (m) => modelCategory === "all" || m.category === modelCategory
        ).map((model) => {
          const installedFile = curatedFileMap[model.id] ?? null;
          const isReady = model.provider === "agy" || Boolean(installedFile);
          const isSelected =
            model.provider === "agy"
              ? selectedProvider === "agy"
              : selectedProvider === "comfyui" &&
                Boolean(installedFile) &&
                selectedModel.toLowerCase() === installedFile!.toLowerCase();
          const isDownloadingThis = downloadingModelId === model.id;

          return (
            <div
              key={model.id}
              onClick={() => {
                if (model.provider === "agy") {
                  onSelect("agy", "");
                } else if (installedFile) {
                  onSelect("comfyui", installedFile);
                }
              }}
              className={`group relative rounded-xl overflow-hidden border transition flex flex-col justify-end select-none ${
                narrow ? "min-h-[96px]" : "min-h-[136px]"
              } ${
                isSelected
                  ? "border-amber-400 ring-1 ring-amber-400/50 shadow-lg"
                  : isReady
                  ? "border-white/[0.1] hover:border-white/[0.28] cursor-pointer"
                  : "border-white/[0.08] hover:border-white/[0.18]"
              }`}
            >
              {/* Representative Art Background */}
              <img
                src={model.previewImage}
                alt={model.name}
                className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition duration-500"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/92 via-black/55 to-black/20" />

              {/* Top Badges */}
              <div className="relative z-10 p-2.5 flex items-center justify-between gap-1.5 mb-auto">
                <span className="px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-sm border border-white/[0.1] text-[9.5px] font-medium text-zinc-200 whitespace-nowrap truncate">
                  {model.styleTag}
                </span>

                {isSelected ? (
                  <span className="px-2 py-0.5 rounded-full bg-amber-400 text-zinc-950 text-[9.5px] font-bold flex items-center gap-0.5 shadow whitespace-nowrap shrink-0">
                    <Check className="w-2.5 h-2.5 stroke-[3] shrink-0" />
                    <span>선택됨</span>
                  </span>
                ) : isReady ? (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/40 backdrop-blur-sm text-[9.5px] font-medium text-emerald-200 whitespace-nowrap shrink-0">
                    사용 가능
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-black/60 border border-white/[0.12] text-[9.5px] text-zinc-300 whitespace-nowrap shrink-0">
                    {model.sizeLabel || "설치 필요"}
                  </span>
                )}
              </div>

              {/* Bottom Info & Action */}
              <div className={`relative z-10 px-2.5 pb-2.5 ${narrow ? "pt-1" : "pt-4"}`}>
                <div className="text-[12.5px] font-semibold text-white leading-tight flex items-center gap-1">
                  {model.provider === "agy" && (
                    <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                  )}
                  <span className="truncate">{model.name}</span>
                </div>
                <p
                  className={`text-[10.5px] text-zinc-300/90 mt-0.5 leading-snug ${
                    narrow ? "line-clamp-1" : "line-clamp-2"
                  }`}
                >
                  {model.summary}
                </p>

                {!isReady && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2 flex items-center gap-1.5"
                  >
                    {model.directDownloadUrl ? (
                      <button
                        type="button"
                        disabled={Boolean(downloadingModelId)}
                        onClick={() => void handleDirectDownload(model)}
                        className="flex-1 h-7 px-2.5 rounded-md bg-zinc-100 hover:bg-white disabled:opacity-50 text-zinc-950 font-semibold text-[11px] flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        {isDownloadingThis ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                            <span>{downloadProgress?.percent ?? 0}%</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-3 h-3 shrink-0" />
                            <span>앱에서 바로 설치</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <>
                        {model.pageUrl && (
                          <button
                            type="button"
                            onClick={() => void api.openExternalUrl(model.pageUrl!)}
                            className="flex-1 h-7 px-2.5 rounded-md bg-white/[0.16] hover:bg-white/[0.24] backdrop-blur-sm text-white font-medium text-[11px] flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span>모델 받기</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setShowLinkInstaller(true);
                            if (model.fileName) setLinkFileName(model.fileName);
                          }}
                          className="h-7 px-2.5 rounded-md bg-black/60 hover:bg-black/80 border border-white/[0.18] text-zinc-200 text-[11px] whitespace-nowrap cursor-pointer"
                        >
                          링크
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
