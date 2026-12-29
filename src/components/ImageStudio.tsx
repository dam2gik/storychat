import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  BookUp,
  Check,
  CheckSquare,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  FileArchive,
  Film,
  FolderDown,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Paintbrush,
  Palette,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { api, toAssetUrl } from "../api";
import { FieldHelp } from "./FieldHelp";
import { ThumbImg } from "./ThumbImg";
import { ModelGalleryPicker } from "./ModelGalleryPicker";
import { LoraPicker } from "./LoraPicker";
import { DriveDeleteDialog } from "./DriveDeleteDialog";
import {
  isAnimatedImagePath,
  type AppSettings,
  type Book,
  type CharacterProfile,
  type ExportImagesResult,
  type GenerateStudioImageInput,
  type StudioImage,
} from "../types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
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
  books: Book[];
  images: StudioImage[];
  isGenerating: boolean;
  progressText: string;
  blurMedia: boolean;
  onToggleBlurMedia: (next: boolean) => void;
  onGenerate: (input: GenerateStudioImageInput) => Promise<void>;
  onEditImage: (img: StudioImage) => void;
  onAnimateImage: (img: StudioImage) => void;
  onToggleFavorite: (imageId: string) => Promise<void>;
  onSendToBook: (
    studioImageId: string,
    bookId: string,
    target: "library" | "cover" | "character",
    characterId?: string
  ) => Promise<string | null>;
  onDelete: (imageId: string) => Promise<void>;
  onDeleteSelected: (imageIds: string[]) => Promise<boolean>;
  onDeleteAll: () => Promise<boolean>;
  onExportSelected: (
    imageIds: string[],
    format: "folder" | "zip"
  ) => Promise<ExportImagesResult | null>;
  onOpenInExplorer: (path: string) => Promise<void>;
}

const SIZE_PRESETS = [
  { label: "세로 768×1024", w: 768, h: 1024 },
  { label: "세로 832×1216", w: 832, h: 1216 },
  { label: "정사각형 1024×1024", w: 1024, h: 1024 },
  { label: "가로 1152×768", w: 1152, h: 768 },
];

const SAMPLERS = [
  ["dpmpp_2m", "DPM++ 2M"], ["dpmpp_2m_sde", "DPM++ 2M SDE"], ["dpmpp_3m_sde", "DPM++ 3M SDE"],
  ["euler", "Euler"], ["euler_ancestral", "Euler Ancestral"], ["heun", "Heun"], ["uni_pc", "UniPC"],
];
const SCHEDULERS = [
  ["karras", "Karras"], ["normal", "Normal"], ["simple", "Simple"],
  ["exponential", "Exponential"], ["sgm_uniform", "SGM Uniform"], ["beta", "Beta"],
];
const selectClass = "w-full rounded-lg border border-white/10 bg-[#18181D] px-2 py-1.5 text-[12px] text-zinc-100 focus-visible:outline-amber-300 disabled:opacity-60";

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

const STUDIO_STATE_STORAGE_KEY = "storychat_image_studio_state_v1";
const DEFAULT_STUDIO_NEGATIVE =
  "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality";

interface StudioSavedState {
  provider?: "agy" | "comfyui";
  modelName?: string;
  loraName?: string;
  loraStrength?: number;
  prompt?: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfg?: number;
  advancedOpen?: boolean;
  seed?: string;
  sampler?: string;
  scheduler?: string;
  refiner?: string;
  refinerSwitch?: number;
  safeMode?: boolean;
}

function loadStudioSavedState(): StudioSavedState | null {
  try {
    const raw = localStorage.getItem(STUDIO_STATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return parsed as StudioSavedState;
    }
  } catch {}
  return null;
}

export const ImageStudio: React.FC<ImageStudioProps> = ({
  settings,
  books,
  images,
  isGenerating,
  progressText,
  blurMedia,
  onToggleBlurMedia,
  onGenerate,
  onEditImage,
  onAnimateImage,
  onToggleFavorite,
  onSendToBook,
  onDelete,
  onDeleteSelected,
  onDeleteAll,
  onExportSelected,
  onOpenInExplorer,
}) => {
  const initialSavedRef = useRef<StudioSavedState | null>(undefined as unknown as StudioSavedState | null);
  if (initialSavedRef.current === undefined) {
    initialSavedRef.current = loadStudioSavedState();
  }
  const initialSaved = initialSavedRef.current;
  const seededFromSettingsRef = useRef<boolean>(initialSaved !== null);

  const [provider, setProvider] = useState<"agy" | "comfyui">(
    initialSaved?.provider === "agy" ? "agy" : "comfyui"
  );
  const [modelName, setModelName] = useState(initialSaved?.modelName ?? "");
  const [loraName, setLoraName] = useState(initialSaved?.loraName ?? "");
  const [loraStrength, setLoraStrength] = useState(
    typeof initialSaved?.loraStrength === "number" ? initialSaved.loraStrength : 0.75
  );
  const [prompt, setPrompt] = useState(initialSaved?.prompt ?? "");
  const [negativePrompt, setNegativePrompt] = useState(
    typeof initialSaved?.negativePrompt === "string"
      ? initialSaved.negativePrompt
      : DEFAULT_STUDIO_NEGATIVE
  );
  const [width, setWidth] = useState(
    typeof initialSaved?.width === "number" && initialSaved.width >= 512 ? initialSaved.width : 768
  );
  const [height, setHeight] = useState(
    typeof initialSaved?.height === "number" && initialSaved.height >= 512 ? initialSaved.height : 1024
  );
  const [steps, setSteps] = useState(
    typeof initialSaved?.steps === "number" && initialSaved.steps >= 4 ? initialSaved.steps : 24
  );
  const [cfg, setCfg] = useState(
    typeof initialSaved?.cfg === "number" && initialSaved.cfg >= 1 ? initialSaved.cfg : 6.5
  );
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(initialSaved?.advancedOpen));
  const [seed, setSeed] = useState(initialSaved?.seed ?? "");
  const [sampler, setSampler] = useState(initialSaved?.sampler ?? "");
  const [scheduler, setScheduler] = useState(initialSaved?.scheduler ?? "");
  const [refiners, setRefiners] = useState<string[]>([]);
  const [refiner, setRefiner] = useState(initialSaved?.refiner ?? "");
  const [refinerSwitch, setRefinerSwitch] = useState(
    typeof initialSaved?.refinerSwitch === "number" ? initialSaved.refinerSwitch : 80
  );
  const [safeMode, setSafeMode] = useState<boolean>(() => {
    if (typeof initialSaved?.safeMode === "boolean") return initialSaved.safeMode;
    try {
      const legacy = localStorage.getItem("storychat_studio_safe_mode");
      if (legacy !== null) {
        localStorage.removeItem("storychat_studio_safe_mode");
        return legacy === "1";
      }
    } catch {}
    return true;
  });
  const [resetFlash, setResetFlash] = useState(false);
  const [enhancingPrompt, setEnhancingPrompt] = useState(false);
  const [enhanceNotice, setEnhanceNotice] = useState<string | null>(null);
  const isKrea = /krea[ _-]*2|gonzalomo/i.test(modelName);
  const isNsfwBiasedModel = /gonzalomo|nsfw/i.test(modelName);
  const availableRefiners = refiners.filter((file) => file !== modelName);
  const activeRefiner = !isKrea && availableRefiners.includes(refiner) ? refiner : "";

  const latestSnapshotRef = useRef<StudioSavedState | null>(null);

  useEffect(() => {
    const snapshot: StudioSavedState = {
      provider,
      modelName,
      loraName,
      loraStrength,
      prompt,
      negativePrompt,
      width,
      height,
      steps,
      cfg,
      advancedOpen,
      seed,
      sampler,
      scheduler,
      refiner,
      refinerSwitch,
      safeMode,
    };
    latestSnapshotRef.current = snapshot;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(STUDIO_STATE_STORAGE_KEY, JSON.stringify(snapshot));
      } catch {}
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    provider,
    modelName,
    loraName,
    loraStrength,
    prompt,
    negativePrompt,
    width,
    height,
    steps,
    cfg,
    advancedOpen,
    seed,
    sampler,
    scheduler,
    refiner,
    refinerSwitch,
    safeMode,
  ]);

  // Flush the latest Studio state synchronously on unmount so quick tab switches never lose edits
  useEffect(() => {
    return () => {
      if (latestSnapshotRef.current) {
        try {
          localStorage.setItem(
            STUDIO_STATE_STORAGE_KEY,
            JSON.stringify(latestSnapshotRef.current)
          );
        } catch {}
      }
    };
  }, []);

  const handleResetStudioSettings = () => {
    try {
      localStorage.removeItem(STUDIO_STATE_STORAGE_KEY);
      localStorage.removeItem("storychat_studio_safe_mode");
    } catch {}
    const defProvider = settings?.imageProvider === "agy" ? "agy" : "comfyui";
    const defModel = settings?.comfyuiCheckpoint || "";
    const defKrea = /krea[ _-]*2|gonzalomo/i.test(defModel);
    setProvider(defProvider);
    setModelName(defModel);
    setLoraName(settings?.comfyuiLora || "");
    setLoraStrength(settings?.comfyuiLoraStrength ?? 0.75);
    setPrompt("");
    setNegativePrompt(settings?.comfyuiNegativePrompt || DEFAULT_STUDIO_NEGATIVE);
    setWidth(settings?.comfyuiWidth || 768);
    setHeight(settings?.comfyuiHeight || 1024);
    setSteps(defKrea ? 8 : settings?.comfyuiSteps || 24);
    setCfg(defKrea ? 1.0 : settings?.comfyuiCfg || 6.5);
    setSeed("");
    setSampler("");
    setScheduler("");
    setRefiner("");
    setRefinerSwitch(80);
    setSafeMode(true);
    setAdvancedOpen(false);
    setEnhanceNotice(null);
    setResetFlash(true);
    window.setTimeout(() => setResetFlash(false), 1500);
  };

  const handleEnhancePrompt = async () => {
    if (!prompt.trim() || enhancingPrompt) return;
    setEnhancingPrompt(true);
    setEnhanceNotice(null);
    try {
      const res = await api.enhanceStudioPrompt(prompt.trim(), modelName, safeMode);
      setPrompt(res.prompt);
      if (safeMode) {
        setNegativePrompt(res.negativePrompt);
      }
      const familyLabel =
        res.styleFamily === "krea2_natural"
          ? "Krea 2 자연어 문장"
          : res.styleFamily === "anime_tags"
          ? "애니/Illustrious 태그"
          : "SDXL 실사 묘사";
      setEnhanceNotice(`${familyLabel} 형식으로 자동 변환했어요.`);
    } catch (e) {
      setEnhanceNotice(
        typeof e === "string" ? e : "프롬프트 자동 변환에 실패했어요."
      );
    } finally {
      setEnhancingPrompt(false);
    }
  };

  const [preview, setPreview] = useState<StudioImage | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastAnchorIdx, setLastAnchorIdx] = useState<number | null>(null);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<"folder" | "zip" | null>(null);
  const [exportNotice, setExportNotice] = useState<ExportImagesResult | null>(null);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [driveNotice, setDriveNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [driveSyncedPaths, setDriveSyncedPaths] = useState<string[]>([]);
  const [pendingDelete, setPendingDelete] = useState<{
    mode: "single" | "bulk" | "all";
    ids: string[];
    drivePaths: string[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void api
        .listGdriveUploadedPaths()
        .then((paths) => {
          if (active) setDriveSyncedPaths(paths);
        })
        .catch(() => {});
    };
    refresh();
    let unlisten: (() => void) | null = null;
    void api.onGdriveSyncedFilesUpdated(refresh).then((u) => {
      if (active) unlisten = u;
      else u();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const driveSyncedSet = useMemo(() => new Set(driveSyncedPaths), [driveSyncedPaths]);
  const [filterMode, setFilterMode] = useState<"all" | "favorites" | "motion">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sendTargetImg, setSendTargetImg] = useState<StudioImage | null>(null);
  const [sendBookId, setSendBookId] = useState("");
  const [sendKind, setSendKind] = useState<"library" | "cover" | "character">("cover");
  const [sendCharId, setSendCharId] = useState("");
  const [sendBookChars, setSendBookChars] = useState<CharacterProfile[]>([]);
  const [sendingToBook, setSendingToBook] = useState(false);
  const [sendToast, setSendToast] = useState<string | null>(null);

  useEffect(() => {
    if (!sendTargetImg) return;
    if (!sendBookId && books.length > 0) {
      setSendBookId(books[0].id);
    }
  }, [sendTargetImg, sendBookId, books]);

  useEffect(() => {
    if (!sendTargetImg || !sendBookId) {
      setSendBookChars([]);
      setSendCharId("");
      return;
    }
    let active = true;
    void api
      .listCharacters(sendBookId)
      .then((list) => {
        if (!active) return;
        setSendBookChars(list);
        setSendCharId((prev) =>
          list.some((c) => c.id === prev) ? prev : list[0]?.id || ""
        );
      })
      .catch(() => {
        if (active) setSendBookChars([]);
      });
    return () => {
      active = false;
    };
  }, [sendTargetImg, sendBookId]);

  const handleConfirmSendToBook = async () => {
    if (!sendTargetImg || !sendBookId || sendingToBook) return;
    if (sendKind === "character" && !sendCharId) return;
    setSendingToBook(true);
    try {
      const msg = await onSendToBook(
        sendTargetImg.id,
        sendBookId,
        sendKind,
        sendKind === "character" ? sendCharId : undefined
      );
      if (msg) {
        setSendToast(msg);
        setSendTargetImg(null);
      }
    } finally {
      setSendingToBook(false);
    }
  };

  const filteredImages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return images.filter((img) => {
      if (filterMode === "favorites" && !img.isFavorite) return false;
      if (filterMode === "motion" && !isAnimatedImagePath(img.filePath)) return false;
      if (!q) return true;
      return (
        img.prompt.toLowerCase().includes(q) ||
        img.modelName.toLowerCase().includes(q)
      );
    });
  }, [images, filterMode, searchQuery]);

  const favCount = useMemo(() => images.filter((i) => i.isFavorite).length, [images]);
  const motionCount = useMemo(
    () => images.filter((i) => isAnimatedImagePath(i.filePath)).length,
    [images]
  );

  useEffect(() => {
    if (images.length === 0) {
      setSelectMode(false);
      setSelectedIds([]);
      setLastAnchorIdx(null);
      return;
    }
    const valid = new Set(images.map((i) => i.id));
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }, [images]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allSelected =
    filteredImages.length > 0 && filteredImages.every((i) => selectedSet.has(i.id));

  const toggleSelectAt = (idx: number, shiftKey: boolean) => {
    const target = filteredImages[idx];
    if (!target) return;
    if (shiftKey && lastAnchorIdx !== null) {
      const start = Math.min(lastAnchorIdx, idx);
      const end = Math.max(lastAnchorIdx, idx);
      const rangeIds = filteredImages.slice(start, end + 1).map((i) => i.id);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
    } else {
      setSelectedIds((prev) =>
        prev.includes(target.id)
          ? prev.filter((id) => id !== target.id)
          : [...prev, target.id]
      );
      setLastAnchorIdx(idx);
    }
  };

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredImages.map((i) => i.id));
    }
  };

  const executeLocalDelete = async (mode: "single" | "bulk" | "all", ids: string[]) => {
    if (mode === "single") {
      if (ids[0]) await onDelete(ids[0]);
      return;
    }
    setDeletingBulk(true);
    try {
      const ok = mode === "all" ? await onDeleteAll() : await onDeleteSelected(ids);
      if (ok) {
        setSelectedIds([]);
        setSelectMode(false);
        setLastAnchorIdx(null);
      }
    } finally {
      setDeletingBulk(false);
    }
  };

  const requestSmartDelete = (mode: "single" | "bulk" | "all", targetImages: StudioImage[]) => {
    if (targetImages.length === 0) return;
    const ids = targetImages.map((i) => i.id);
    const synced = targetImages
      .map((i) => i.filePath)
      .filter((p) => driveSyncedSet.has(p));
    if (synced.length > 0) {
      setPendingDelete({ mode, ids, drivePaths: synced });
    } else {
      void executeLocalDelete(mode, ids);
    }
  };

  const handleBulkDelete = () => {
    if (selectedIds.length === 0 || deletingBulk) return;
    const targets = images.filter((i) => selectedSet.has(i.id));
    requestSmartDelete("bulk", targets);
  };

  const handleDeleteAll = () => {
    if (images.length === 0 || deletingBulk) return;
    requestSmartDelete("all", images);
  };

  const handleBulkExport = async (format: "folder" | "zip") => {
    if (selectedIds.length === 0 || exportingFormat) return;
    setExportingFormat(format);
    setExportNotice(null);
    try {
      const res = await onExportSelected(selectedIds, format);
      if (res) {
        setExportNotice(res);
      }
    } finally {
      setExportingFormat(null);
    }
  };

  const handleUploadToDrive = async (filePaths: string[] | null) => {
    if (uploadingDrive) return;
    setUploadingDrive(true);
    setDriveNotice(null);
    try {
      const res = await api.uploadImagesToGdrive(filePaths);
      setDriveNotice({ kind: "ok", text: res.detail });
    } catch (e) {
      setDriveNotice({
        kind: "err",
        text: typeof e === "string" ? e : "Google Drive 업로드에 실패했어요.",
      });
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleDeleteFromDriveOnly = async (filePaths: string[]) => {
    if (filePaths.length === 0 || uploadingDrive) return;
    setUploadingDrive(true);
    setDriveNotice(null);
    try {
      const res = await api.deleteImagesFromGdrive(filePaths);
      setDriveNotice({ kind: "ok", text: res.detail });
    } catch (e) {
      setDriveNotice({
        kind: "err",
        text: typeof e === "string" ? e : "Google Drive 파일 삭제에 실패했어요.",
      });
    } finally {
      setUploadingDrive(false);
    }
  };

  useEffect(() => {
    if (!settings || seededFromSettingsRef.current) return;
    seededFromSettingsRef.current = true;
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

  useEffect(() => {
    if (!advancedOpen || provider !== "comfyui" || isKrea) return;
    let current = true;
    void api.getLocalArtEngineStatus()
      .then(({ installedModels }) => {
        if (current) setRefiners(installedModels.filter((file) => /refiner.*\.(safetensors|ckpt)$/i.test(file)));
      })
      .catch(() => { if (current) setRefiners([]); });
    return () => { current = false; };
  }, [advancedOpen, provider, isKrea, settings?.comfyuiUrl]);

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
      safeMode,
      sampling: provider === "comfyui" ? {
        seed: seed.trim() || undefined,
        sampler: sampler || undefined,
        scheduler: scheduler || undefined,
        refiner: activeRefiner || undefined,
        refinerSwitch: activeRefiner ? refinerSwitch / 100 : undefined,
      } : undefined,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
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
    const p = img.generationParams;
    setPrompt(img.prompt);
    setNegativePrompt(img.negativePrompt || DEFAULT_STUDIO_NEGATIVE);
    const nextProvider = img.provider === "comfyui" ? "comfyui" : "agy";
    setProvider(nextProvider);
    if (nextProvider === "comfyui" && img.modelName) {
      setModelName(img.modelName);
    }
    if (img.width && img.height) {
      setWidth(img.width);
      setHeight(img.height);
    }
    if (p) {
      setLoraName(p.loraName || "");
      setLoraStrength(typeof p.loraStrength === "number" ? p.loraStrength : 0.75);
      if (p.steps && p.steps >= 4) setSteps(p.steps);
      if (p.cfg && p.cfg >= 1) setCfg(p.cfg);
      setSeed(p.seed || "");
      setSampler(p.sampler || "");
      setScheduler(p.scheduler || "");
      setRefiner(p.refiner || "");
      setRefinerSwitch(
        typeof p.refinerSwitch === "number" && p.refinerSwitch >= 10
          ? p.refinerSwitch
          : 80
      );
      if (typeof p.safeMode === "boolean") {
        setSafeMode(p.safeMode);
      }
      if (p.seed || p.sampler || p.scheduler || p.refiner) {
        setAdvancedOpen(true);
      }
    } else {
      const krea = /krea[ _-]*2|gonzalomo/i.test(img.modelName || "");
      setLoraName("");
      setLoraStrength(0.75);
      setSteps(krea ? 8 : settings?.comfyuiSteps || 24);
      setCfg(krea ? 1.0 : settings?.comfyuiCfg || 6.5);
      setSeed("");
      setSampler("");
      setScheduler("");
      setRefiner("");
      setRefinerSwitch(80);
    }
    setPreview(null);
    const modelShort = img.modelName
      ? img.modelName.replace(/\.(safetensors|ckpt)$/i, "")
      : "기본 일러스트";
    const summaryBits = [modelShort, `${img.width}×${img.height}`];
    if (p?.steps) summaryBits.push(`${p.steps}단계`);
    if (p?.cfg) summaryBits.push(`CFG ${p.cfg.toFixed(1)}`);
    if (p?.seed) summaryBits.push(`Seed ${p.seed}`);
    setSendToast(`세팅 불러옴 · ${summaryBits.join(" · ")}`);
    window.setTimeout(() => setSendToast(null), 3500);
  };

  const activeModelLabel =
    provider === "comfyui"
      ? modelName
        ? modelName.replace(/\.(safetensors|ckpt)$/i, "")
        : "로컬 화풍 모델 (자동)"
      : "기본 일러스트";

  return (
    <Tooltip.Provider delayDuration={260}>
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#0F0F11]">
      {/* Left Generator Controls */}
      <aside className="w-[360px] shrink-0 border-r border-white/[0.07] bg-[#121214] flex flex-col overflow-hidden">
        <form
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-zinc-100 flex items-center gap-1.5">
                <Palette className="w-4 h-4 text-amber-300" />
                <span>이미지 스튜디오</span>
              </h2>
              <button
                type="button"
                onClick={handleResetStudioSettings}
                title="모델·프롬프트·해상도·고급 설정을 기본값으로 초기화해요"
                className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-white/[0.08] bg-[#17171B] hover:bg-white/[0.07] text-[10.5px] text-zinc-400 hover:text-zinc-100 transition cursor-pointer shrink-0"
              >
                {resetFlash ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    <span className="text-emerald-300">초기화됨</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-3 h-3" />
                    <span>초기화</span>
                  </>
                )}
              </button>
            </div>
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
                <div className="mb-1 flex items-center gap-1 text-[11px] text-zinc-300">
                  체크포인트
                  <FieldHelp label="체크포인트">베이스 모델은 구도, 얼굴, 질감과 화풍 전반에 영향을 줍니다. 원본을 재현하려면 모델 해시를 비교해 같은 파일인지 확인하세요.</FieldHelp>
                </div>
                <ModelGalleryPicker
                  compact
                  narrow
                  selectedProvider={provider}
                  selectedModel={modelName}
                  onSelect={(prov, file) => {
                    const prevKrea = /krea[ _-]*2|gonzalomo/i.test(modelName);
                    const nextKrea = /krea[ _-]*2|gonzalomo/i.test(file);
                    setProvider(prov);
                    setModelName(file);
                    if (!prevKrea && nextKrea) {
                      setSteps(8);
                      setCfg(1.0);
                    } else if (prevKrea && !nextKrea) {
                      setSteps(settings?.comfyuiSteps || 24);
                      setCfg(settings?.comfyuiCfg || 6.5);
                    }
                  }}
                />
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {/* Prompt Textarea */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
              <label className="text-[12px] font-medium text-zinc-300">
                그림 설명
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSafeMode((v) => !v)}
                  title={
                    safeMode
                      ? "안전 모드 켜짐: 19금/노출 방지 태그를 자동으로 적용해요"
                      : "자유 모드: 19금 방지 필터를 끄고 입력 그대로 생성해요"
                  }
                  className={cn(
                    "inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[10.5px] font-medium transition cursor-pointer",
                    safeMode
                      ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-200"
                      : "bg-rose-500/15 border-rose-400/35 text-rose-200"
                  )}
                >
                  {safeMode ? (
                    <ShieldCheck className="w-3 h-3" />
                  ) : (
                    <ShieldOff className="w-3 h-3" />
                  )}
                  <span>{safeMode ? "안전 모드" : "19+ 자유"}</span>
                </button>
                <Button
                  type="button"
                  size="xs"
                  variant="amber"
                  disabled={!prompt.trim() || enhancingPrompt || isGenerating}
                  onClick={() => void handleEnhancePrompt()}
                  title="한국어나 짧은 키워드를 선택된 모델에 맞는 최적 영어 프롬프트로 자동 변환해요"
                  className="h-6 px-2 text-[10.5px]"
                >
                  {enhancingPrompt ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>{enhancingPrompt ? "변환 중..." : "자동 변환"}</span>
                </Button>
              </div>
            </div>
            <Textarea
              rows={5}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="한국어로 편하게 적고 '자동 변환'을 누르거나 영어로 직접 입력하세요. 예: 햇살 아래 풀밭에 앉아 있는 귀여운 토끼 실사 사진"
              className="bg-[#18181D] rounded-xl"
            />
            {enhanceNotice && (
              <div className="mt-1.5 text-[10.5px] text-amber-200/90 px-2 py-1 rounded-md bg-amber-500/10 border border-amber-400/20">
                {enhanceNotice}
              </div>
            )}
            {safeMode && isNsfwBiasedModel && (
              <div className="mt-1.5 text-[10.5px] text-amber-200/90 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-400/25 leading-relaxed">
                현재 선택된 모델({activeModelLabel})은 성인 화보 비중이 높아요. 일반 이미지를 원하면 <b>자동 변환</b>으로 문장을 늘리거나 <b>krea2_turbo / RealVisXL</b> 모델을 선택해 보세요.
              </div>
            )}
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
            <Accordion type="single" collapsible onValueChange={(value) => setAdvancedOpen(value === "advanced")}>
              <AccordionItem value="advanced">
                <AccordionTrigger className="py-2 text-[11.5px] text-zinc-300">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400" />
                  <span>고급 생성 설정</span>
                </AccordionTrigger>
                <AccordionContent className="pt-3 space-y-3.5 bg-[#141418]">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-300">
                        그리기 단계 (Steps)
                        <FieldHelp label="그리기 단계">초기 노이즈를 이미지로 다듬는 반복 횟수입니다. 단계를 늘리면 생성 시간이 길어지고, 일정 수준부터 디테일 개선 폭이 작아집니다. Krea 2 Turbo 권장값은 6~12단계(기본 8)입니다.</FieldHelp>
                      </div>
                      <Badge variant="amber" className="tabular-nums">
                        {steps}
                      </Badge>
                    </div>
                    <Slider
                      min={4}
                      max={60}
                      step={1}
                      value={[steps]}
                      aria-label="그리기 단계"
                      onValueChange={([v]) => setSteps(v)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-300">
                        설명 반영 강도 (CFG)
                        <FieldHelp label="설명 반영 강도">프롬프트가 생성 과정에 미치는 강도입니다. 낮추면 모델이 자유롭게 해석하고, 올리면 설명을 더 강하게 반영합니다. Krea 2 Turbo 기본 권장값은 1.0이며, 네거티브 프롬프트를 적용하려면 1.0보다 높게 설정하세요.</FieldHelp>
                      </div>
                      <Badge variant="amber" className="tabular-nums">
                        {cfg.toFixed(1)}
                      </Badge>
                    </div>
                    <Slider
                      min={1}
                      max={15}
                      step={0.1}
                      value={[cfg]}
                      aria-label="설명 반영 강도"
                      onValueChange={([v]) => setCfg(v)}
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[11px] text-zinc-300">
                      사용자 지정 해상도
                      <FieldHelp label="사용자 지정 해상도">가로와 세로의 픽셀 수입니다. 화면 비율이 달라지면 피사체의 구도도 달라질 수 있습니다. 픽셀 수가 많을수록 메모리와 처리 시간이 늘어납니다. 각 값은 512~1536 사이의 8의 배수로 입력합니다.</FieldHelp>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1 text-[11px] text-zinc-400">
                        <span>가로 (px)</span>
                        <Input type="number" value={width || ""} required min={512} max={1536} step={8} onChange={(e) => setWidth(Number(e.target.value))} />
                      </label>
                      <label className="space-y-1 text-[11px] text-zinc-400">
                        <span>세로 (px)</span>
                        <Input type="number" value={height || ""} required min={512} max={1536} step={8} onChange={(e) => setHeight(Number(e.target.value))} />
                      </label>
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[11px] text-zinc-300">
                      <label htmlFor="studio-seed">시드 (Seed)</label>
                      <FieldHelp label="시드">시작 노이즈를 정하는 번호입니다. 비워 두면 매번 무작위로 생성합니다. 숫자를 고정하고 모델, 프롬프트, 해상도, 샘플러를 맞추면 같은 구도를 다시 시도할 수 있습니다. 실행 환경에 따라 픽셀 단위 차이는 생길 수 있습니다.</FieldHelp>
                    </div>
                    <Input id="studio-seed" value={seed} inputMode="numeric" pattern="[0-9]{1,20}" maxLength={20} placeholder="자동 (무작위)" onChange={(e) => setSeed(e.target.value)} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="mb-1 flex items-center gap-1 text-[11px] text-zinc-300">
                        <label htmlFor="studio-sampler">샘플러</label>
                        <FieldHelp label="샘플러">매 단계에서 노이즈를 줄이는 계산 방식입니다. 같은 시드에서도 윤곽과 질감이 달라질 수 있습니다. 자동은 SDXL에 DPM++ 2M, Krea 2 Turbo에 Euler를 사용합니다.</FieldHelp>
                      </div>
                      <select id="studio-sampler" className={selectClass} value={sampler} onChange={(e) => setSampler(e.target.value)}>
                        <option value="">자동</option>
                        {SAMPLERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </div>
                    <div>
                      <div className="mb-1 flex items-center gap-1 text-[11px] text-zinc-300">
                        <label htmlFor="studio-scheduler">스케줄러</label>
                        <FieldHelp label="스케줄러">각 단계에 어떤 노이즈 강도를 배정할지 결정합니다. DPM++ 2M Karras를 맞추려면 샘플러는 DPM++ 2M, 스케줄러는 Karras로 고릅니다. 자동은 SDXL에 Karras, Krea 2 Turbo에 Simple을 사용합니다.</FieldHelp>
                      </div>
                      <select id="studio-scheduler" className={selectClass} value={scheduler} onChange={(e) => setScheduler(e.target.value)}>
                        <option value="">자동</option>
                        {SCHEDULERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </div>
                  </div>
                  {!isKrea && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1 text-[11px] text-zinc-300">
                        <label htmlFor="studio-refiner">SDXL Refiner</label>
                        <FieldHelp label="SDXL Refiner">베이스 모델이 만든 구도를 이어받아 후반부의 질감과 잔디테일을 다듬는 별도 SDXL 모델입니다. 파일명에 refiner가 들어간 체크포인트를 ComfyUI의 models/checkpoints에 설치한 뒤 고급 설정을 다시 열면 선택할 수 있습니다.</FieldHelp>
                      </div>
                      <select id="studio-refiner" className={selectClass} value={activeRefiner} disabled={!availableRefiners.length} onChange={(e) => setRefiner(e.target.value)}>
                        <option value="">{availableRefiners.length ? "사용 안 함" : "설치된 Refiner 없음"}</option>
                        {availableRefiners.map((file) => <option key={file} value={file}>{file}</option>)}
                      </select>
                      {activeRefiner && (
                        <>
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1 text-[11px] text-zinc-300">
                              Refiner 전환 시점
                              <FieldHelp label="Refiner 전환 시점">베이스 모델에서 Refiner로 넘기는 진행률입니다. 80%에서는 앞 80%를 베이스 모델이 그리고, 마지막 20%를 Refiner가 맡습니다. 45단계라면 36단계 후 전환합니다. 값을 낮추면 Refiner가 이미지에 관여하는 구간이 길어집니다.</FieldHelp>
                            </div>
                            <Badge variant="amber">{refinerSwitch}%</Badge>
                          </div>
                          <Slider min={10} max={95} step={1} value={[refinerSwitch]} aria-label="Refiner 전환 시점" onValueChange={([value]) => setRefinerSwitch(value)} />
                        </>
                      )}
                    </div>
                  )}
                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[11px] font-medium text-zinc-300">
                      <label htmlFor="studio-negative">피하고 싶은 요소</label>
                      <FieldHelp label="피하고 싶은 요소">이미지에서 줄이고 싶은 대상이나 특징을 적는 네거티브 프롬프트입니다. 예를 들어 text, watermark를 적으면 글자와 워터마크가 생길 가능성을 낮춥니다. Krea 2 모델에서는 CFG를 1.0보다 높게 설정해야 반영됩니다.</FieldHelp>
                    </div>
                    <Textarea
                      id="studio-negative"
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

          <div className="space-y-2">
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

            {isGenerating && provider === "comfyui" && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => void api.cancelImageGeneration()}
                className="w-full"
              >
                <X className="w-3.5 h-3.5" />
                <span>생성 즉시 중지 & GPU·메모리 비우기</span>
              </Button>
            )}
          </div>
        </form>
      </aside>

      {/* Right Gallery Canvas */}
      <div className="flex-1 min-w-0 overflow-y-auto p-6">
        <div className="max-w-5xl mx-auto space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] text-zinc-400">
              <span>만든 이미지</span>
              <Badge variant="secondary">{images.length}장</Badge>
              {selectMode && <Badge variant="amber">{selectedIds.length}장 선택됨</Badge>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {images.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectMode ? (
                    <>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={handleToggleAll}
                        className="h-7 px-2.5"
                      >
                        {allSelected ? (
                          <CheckSquare className="w-3.5 h-3.5 text-amber-300" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-zinc-400" />
                        )}
                        <span>{allSelected ? "선택 해제" : "전체 선택"}</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={selectedIds.length === 0 || Boolean(exportingFormat)}
                        onClick={() => void handleBulkExport("folder")}
                        title="선택한 이미지를 폴더로 추출"
                        className="h-7 px-2.5"
                      >
                        {exportingFormat === "folder" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                        ) : (
                          <FolderDown className="w-3.5 h-3.5 text-amber-300" />
                        )}
                        <span>폴더 추출</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={selectedIds.length === 0 || Boolean(exportingFormat)}
                        onClick={() => void handleBulkExport("zip")}
                        title="선택한 이미지를 ZIP 파일로 압축 추출"
                        className="h-7 px-2.5"
                      >
                        {exportingFormat === "zip" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                        ) : (
                          <FileArchive className="w-3.5 h-3.5 text-sky-300" />
                        )}
                        <span>ZIP 추출</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={selectedIds.length === 0 || uploadingDrive}
                        onClick={() => {
                          const paths = images
                            .filter((i) => selectedSet.has(i.id))
                            .map((i) => i.filePath);
                          void handleUploadToDrive(paths);
                        }}
                        title="선택한 이미지를 설정된 Google Drive 폴더에 PNG/JPG 그대로 업로드"
                        className="h-7 px-2.5"
                      >
                        {uploadingDrive ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
                        ) : (
                          <CloudUpload className="w-3.5 h-3.5 text-sky-300" />
                        )}
                        <span>Drive 올리기</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={selectedIds.length === 0 || deletingBulk}
                        onClick={() => void handleBulkDelete()}
                        className="h-7 px-2.5"
                      >
                        {deletingBulk ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>선택 삭제 ({selectedIds.length})</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setSelectMode(false);
                          setSelectedIds([]);
                          setLastAnchorIdx(null);
                        }}
                        className="h-7 px-2 text-zinc-400 hover:text-zinc-100"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>완료</span>
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={uploadingDrive}
                        onClick={() =>
                          void handleUploadToDrive(images.map((i) => i.filePath))
                        }
                        title="스튜디오 이미지를 Google Drive 폴더에 업로드 (이미 올린 파일은 자동 건너뜀)"
                        className="h-7 px-2.5"
                      >
                        {uploadingDrive ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
                        ) : (
                          <CloudUpload className="w-3.5 h-3.5 text-sky-300" />
                        )}
                        <span>Drive 올리기</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setSelectMode(true);
                          setSelectedIds([]);
                          setLastAnchorIdx(null);
                        }}
                        className="h-7 px-2.5"
                      >
                        <CheckSquare className="w-3.5 h-3.5 text-amber-300" />
                        <span>선택</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="destructive-ghost"
                        disabled={deletingBulk}
                        onClick={() => void handleDeleteAll()}
                        className="h-7 px-2.5 border border-rose-500/25 bg-rose-950/20 hover:bg-rose-950/45"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>전체 삭제</span>
                      </Button>
                    </>
                  )}
                </div>
              )}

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
          </div>

          {driveNotice && (
            <div
              className={cn(
                "flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-[11.5px]",
                driveNotice.kind === "ok"
                  ? "bg-sky-950/35 border-sky-500/30 text-sky-100"
                  : "bg-rose-950/40 border-rose-500/30 text-rose-200"
              )}
            >
              <div className="min-w-0 break-words">{driveNotice.text}</div>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => setDriveNotice(null)}
                className="h-6 w-6 shrink-0"
              >
                <X className="w-3 h-3" />
              </Button>
            </div>
          )}

          {exportNotice && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-950/35 border border-emerald-500/30 text-[11.5px] text-emerald-100">
              <div className="min-w-0 truncate">
                <span className="font-medium">
                  {exportNotice.count}장을 {exportNotice.format === "zip" ? "ZIP으로" : "폴더로"} 추출했어요 ·{" "}
                </span>
                <span className="text-emerald-200/80">{exportNotice.path}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => void onOpenInExplorer(exportNotice.path)}
                  className="h-6 px-2 text-[11px]"
                >
                  <FolderOpen className="w-3 h-3" />
                  <span>폴더 열기</span>
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setExportNotice(null)}
                  className="h-6 w-6 text-emerald-200/70 hover:text-white"
                >
                  <X className="w-3 h-3" />
                </Button>
              </div>
            </div>
          )}

          {sendToast && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-950/35 border border-amber-400/30 text-[11.5px] text-amber-100">
              <span>{sendToast}</span>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => setSendToast(null)}
                className="h-6 w-6 text-amber-200/70 hover:text-white"
              >
                <X className="w-3 h-3" />
              </Button>
            </div>
          )}

          {images.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "all", label: `전체 ${images.length}` },
                    { id: "favorites", label: `★ 즐겨찾기 ${favCount}` },
                    { id: "motion", label: `모션 ${motionCount}` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterMode(f.id)}
                    className={cn(
                      "px-2.5 py-1 rounded-lg text-[11px] border transition cursor-pointer",
                      filterMode === f.id
                        ? "bg-amber-400/15 border-amber-300/45 text-amber-100 font-medium"
                        : "bg-[#151518] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="설명 · 모델명 검색..."
                  className="h-7.5 pl-8 pr-7 text-[11.5px] bg-[#151518]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}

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
          ) : filteredImages.length === 0 && !isGenerating ? (
            <div className="my-12 p-8 rounded-2xl border border-dashed border-white/[0.08] bg-[#141417] text-center text-[12.5px] text-zinc-400">
              조건에 맞는 이미지가 없어요. 필터나 검색어를 지워 보세요.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredImages.map((img, idx) => {
                const url = toAssetUrl(img.filePath);
                const shortModel = img.modelName
                  ? img.modelName.replace(/\.(safetensors|ckpt)$/i, "")
                  : "기본 일러스트";
                const isSelected = selectedSet.has(img.id);
                return (
                  <div
                    key={img.id}
                    onClick={(e) => {
                      if (selectMode) {
                        toggleSelectAt(idx, e.shiftKey);
                      } else {
                        setPreview(img);
                      }
                    }}
                    className={cn(
                      "group rounded-xl overflow-hidden bg-[#151518] border transition cursor-pointer flex flex-col [content-visibility:auto] [contain-intrinsic-size:auto_320px]",
                      selectMode && isSelected
                        ? "border-amber-400 ring-2 ring-amber-400/35"
                        : "border-white/[0.08] hover:border-white/[0.22]"
                    )}
                  >
                    <div className="relative aspect-[3/4] bg-[#0C0C0E] overflow-hidden">
                      {url && (
                        <ThumbImg
                          filePath={img.filePath}
                          alt={img.prompt}
                          className={cn(
                            "w-full h-full object-cover group-hover:scale-[1.02] transition duration-300",
                            blurMedia && "blur-lg group-hover:blur-none",
                            selectMode && isSelected && "brightness-90"
                          )}
                        />
                      )}
                      {selectMode ? (
                        <div
                          className={cn(
                            "absolute top-2 left-2 z-10 w-6 h-6 rounded-md border flex items-center justify-center shadow transition",
                            isSelected
                              ? "bg-amber-400 border-amber-300 text-zinc-950"
                              : "bg-black/65 border-white/30 text-transparent hover:border-amber-300"
                          )}
                        >
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        </div>
                      ) : (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 backdrop-blur-sm border border-white/[0.1] text-[10px] text-zinc-200 max-w-[80%] truncate">
                          {shortModel}
                        </span>
                      )}
                      {isAnimatedImagePath(img.filePath) && (
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-emerald-500/85 text-zinc-950 font-bold text-[10px] flex items-center gap-1 shadow">
                          <Film className="w-3 h-3" />
                          <span>모션</span>
                        </span>
                      )}
                      {driveSyncedSet.has(img.filePath) && (
                        <span
                          title="Google Drive에 업로드됨"
                          className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-full bg-sky-400/90 text-zinc-950 font-semibold text-[9.5px] flex items-center gap-0.5 shadow"
                        >
                          <Cloud className="w-2.5 h-2.5 stroke-[2.5]" />
                          <span>Drive</span>
                        </span>
                      )}
                    </div>
                    <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                      <p className="text-[11.5px] text-zinc-300 line-clamp-2 leading-relaxed">
                        {img.prompt}
                      </p>
                      <div className="flex items-center justify-between pt-2 border-t border-white/[0.05]">
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onToggleFavorite(img.id);
                          }}
                          title={img.isFavorite ? "즐겨찾기 해제" : "즐겨찾기"}
                          className={cn(
                            "h-6 w-6",
                            img.isFavorite
                              ? "text-amber-300 hover:text-amber-200"
                              : "text-zinc-500 hover:text-amber-300"
                          )}
                        >
                          <Star
                            className={cn("w-3.5 h-3.5", img.isFavorite && "fill-current")}
                          />
                        </Button>
                        <div className="flex items-center gap-0.5">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              loadFromImage(img);
                            }}
                            title="이 이미지의 생성 세팅 그대로 다시 세팅"
                            className="h-6 w-6 text-zinc-400 hover:text-emerald-300"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </Button>
                          {books.length > 0 && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSendTargetImg(img);
                              }}
                              title="책으로 보내기"
                              className="h-6 w-6 text-zinc-400 hover:text-sky-300"
                            >
                              <BookUp className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          {!isAnimatedImagePath(img.filePath) && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditImage(img);
                              }}
                              title="편집 · 업스케일"
                              className="h-6 w-6 text-zinc-400 hover:text-violet-300"
                            >
                              <Paintbrush className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          {!isAnimatedImagePath(img.filePath) && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAnimateImage(img);
                              }}
                              title="움직이게 만들기"
                              className="h-6 w-6 text-zinc-400 hover:text-amber-300"
                            >
                              <Film className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          <Button
                            size="icon-xs"
                            variant="destructive-ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              requestSmartDelete("single", [img]);
                            }}
                            title="삭제"
                            className="h-6 w-6"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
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
                {driveSyncedSet.has(preview.filePath) && (
                  <Badge
                    variant="secondary"
                    className="shrink-0 font-normal text-sky-300 border-sky-400/30 bg-sky-500/10 gap-1"
                  >
                    <Cloud className="w-3 h-3" />
                    <span>Drive 업로드됨</span>
                  </Badge>
                )}
              </DialogTitle>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto p-5 flex flex-col items-center gap-3.5">
              {toAssetUrl(preview.filePath) && (
                <img
                  src={toAssetUrl(preview.filePath)!}
                  alt={preview.prompt}
                  className="max-h-[54vh] rounded-lg object-contain"
                />
              )}
              <div className="w-full p-3 rounded-xl bg-[#101012] border border-white/[0.06] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-medium text-zinc-500">그림 설명</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(preview.prompt);
                      setCopiedPrompt(true);
                      window.setTimeout(() => setCopiedPrompt(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 text-[10.5px] text-zinc-400 hover:text-zinc-100 transition cursor-pointer"
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-300">복사됨</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>설명 복사</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[12px] text-zinc-300 leading-relaxed max-h-24 overflow-y-auto whitespace-pre-wrap">
                  {preview.prompt}
                </p>
                {preview.generationParams && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.06]">
                    {preview.generationParams.steps > 0 && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10.5px] text-zinc-300 tabular-nums">
                        Steps {preview.generationParams.steps}
                      </span>
                    )}
                    {preview.generationParams.cfg > 0 && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10.5px] text-zinc-300 tabular-nums">
                        CFG {preview.generationParams.cfg.toFixed(1)}
                      </span>
                    )}
                    {preview.generationParams.seed && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10.5px] text-amber-200/90 tabular-nums">
                        Seed {preview.generationParams.seed}
                      </span>
                    )}
                    {preview.generationParams.loraName && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10.5px] text-violet-200/90 truncate max-w-[200px]">
                        LoRA {preview.generationParams.loraName.replace(/\.safetensors$/i, "")} (
                        {preview.generationParams.loraStrength.toFixed(2)})
                      </span>
                    )}
                    {preview.generationParams.sampler && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10.5px] text-zinc-300">
                        {preview.generationParams.sampler}
                        {preview.generationParams.scheduler
                          ? ` / ${preview.generationParams.scheduler}`
                          : ""}
                      </span>
                    )}
                    {preview.generationParams.refiner && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10.5px] text-zinc-300">
                        Refiner {preview.generationParams.refinerSwitch}%
                      </span>
                    )}
                    {typeof preview.generationParams.safeMode === "boolean" && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[10.5px] text-zinc-400">
                        {preview.generationParams.safeMode ? "안전 모드" : "19+ 자유"}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.07] bg-[#131316] space-y-2.5">
              {/* Row 1: Primary Creation & Editing Actions */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <Button
                  size="sm"
                  variant="amber"
                  className="w-full justify-center"
                  onClick={() => {
                    const target = preview;
                    const gp = target.generationParams;
                    setPreview(null);
                    void onGenerate({
                      prompt: target.prompt,
                      negativePrompt: target.negativePrompt,
                      provider: target.provider === "comfyui" ? "comfyui" : "agy",
                      modelName: target.modelName,
                      loraName: gp?.loraName || undefined,
                      loraStrength: gp?.loraName ? gp.loraStrength : undefined,
                      width: target.width,
                      height: target.height,
                      steps: gp?.steps && gp.steps >= 4 ? gp.steps : steps,
                      cfg: gp?.cfg && gp.cfg >= 1 ? gp.cfg : cfg,
                      safeMode: typeof gp?.safeMode === "boolean" ? gp.safeMode : safeMode,
                      sampling:
                        target.provider === "comfyui" && gp
                          ? {
                              sampler: gp.sampler || undefined,
                              scheduler: gp.scheduler || undefined,
                              refiner: gp.refiner || undefined,
                              refinerSwitch: gp.refiner ? gp.refinerSwitch / 100 : undefined,
                            }
                          : undefined,
                    });
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>다시 그리기</span>
                </Button>
                {!isAnimatedImagePath(preview.filePath) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full justify-center"
                    onClick={() => {
                      const target = preview;
                      setPreview(null);
                      onEditImage(target);
                    }}
                  >
                    <Paintbrush className="w-3.5 h-3.5 text-violet-300" />
                    <span>편집 · 업스케일</span>
                  </Button>
                )}
                {!isAnimatedImagePath(preview.filePath) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full justify-center"
                    onClick={() => {
                      const target = preview;
                      setPreview(null);
                      onAnimateImage(target);
                    }}
                  >
                    <Film className="w-3.5 h-3.5 text-amber-300" />
                    <span>움직이게 만들기</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full justify-center"
                  onClick={() => loadFromImage(preview)}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-300" />
                  <span>이 세팅 적용</span>
                </Button>
              </div>

              {/* Row 2: Share / Storage Utilities & Delete */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-1">
                  {books.length > 0 && (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="h-7 px-2.5 text-zinc-300 hover:text-zinc-100"
                      onClick={() => {
                        const target = preview;
                        setPreview(null);
                        setSendTargetImg(target);
                      }}
                    >
                      <BookUp className="w-3.5 h-3.5 text-sky-300" />
                      <span>책으로 보내기</span>
                    </Button>
                  )}
                  {driveSyncedSet.has(preview.filePath) ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="h-7 px-2.5 text-sky-300 hover:text-rose-200"
                      disabled={uploadingDrive}
                      onClick={() => void handleDeleteFromDriveOnly([preview.filePath])}
                      title="PC 파일은 유지하고 Google Drive에서만 삭제해요"
                    >
                      {uploadingDrive ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CloudOff className="w-3.5 h-3.5" />
                      )}
                      <span>Drive에서 삭제</span>
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="h-7 px-2.5 text-zinc-300 hover:text-zinc-100"
                      disabled={uploadingDrive}
                      onClick={() => void handleUploadToDrive([preview.filePath])}
                    >
                      {uploadingDrive ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
                      ) : (
                        <CloudUpload className="w-3.5 h-3.5 text-sky-300" />
                      )}
                      <span>Drive 올리기</span>
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost"
                    className="h-7 px-2.5 text-zinc-300 hover:text-zinc-100"
                    onClick={() => void onOpenInExplorer(preview.filePath)}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                    <span>폴더 열기</span>
                  </Button>
                </div>
                <Button
                  size="xs"
                  variant="destructive-ghost"
                  className="h-7 px-2.5"
                  onClick={() => {
                    const target = preview;
                    setPreview(null);
                    requestSmartDelete("single", [target]);
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>삭제</span>
                </Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* Send Studio Image to Book Dialog */}
      <Dialog
        open={Boolean(sendTargetImg)}
        onOpenChange={(open) => !open && setSendTargetImg(null)}
      >
        {sendTargetImg && (
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <BookUp className="w-4 h-4 text-sky-300" />
                <span>책으로 이미지 보내기</span>
              </DialogTitle>
            </DialogHeader>
            <div className="p-5 space-y-4">
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#111114] border border-white/[0.07]">
                <ThumbImg
                  filePath={sendTargetImg.filePath}
                  alt={sendTargetImg.prompt}
                  className="w-14 h-16 rounded-lg object-cover shrink-0"
                />
                <p className="text-[11.5px] text-zinc-400 line-clamp-3 leading-relaxed">
                  {sendTargetImg.prompt}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11.5px] font-medium text-zinc-300">대상 책</label>
                <select
                  value={sendBookId}
                  onChange={(e) => setSendBookId(e.target.value)}
                  className={selectClass}
                >
                  {books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.genre})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11.5px] font-medium text-zinc-300">어디에 적용할까요?</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "cover", label: "책 표지" },
                      { id: "library", label: "이미지 보관함" },
                      { id: "character", label: "캐릭터 프로필" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSendKind(opt.id)}
                      className={cn(
                        "py-2 px-2 rounded-lg text-[11.5px] border transition cursor-pointer",
                        sendKind === opt.id
                          ? "bg-amber-400/15 border-amber-300/50 text-amber-100 font-medium"
                          : "bg-[#151518] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {sendKind === "character" && (
                <div className="space-y-1.5">
                  <label className="text-[11.5px] font-medium text-zinc-300">등장인물 선택</label>
                  {sendBookChars.length === 0 ? (
                    <p className="text-[11px] text-zinc-500">
                      이 책에 등록된 등장인물이 아직 없어요.
                    </p>
                  ) : (
                    <select
                      value={sendCharId}
                      onChange={(e) => setSendCharId(e.target.value)}
                      className={selectClass}
                    >
                      {sendBookChars.map((ch) => (
                        <option key={ch.id} value={ch.id}>
                          {ch.name} {ch.isProtagonist ? "(주인공)" : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setSendTargetImg(null)}>
                취소
              </Button>
              <Button
                size="sm"
                disabled={
                  sendingToBook ||
                  !sendBookId ||
                  (sendKind === "character" && !sendCharId)
                }
                onClick={() => void handleConfirmSendToBook()}
              >
                {sendingToBook ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>전송 중...</span>
                  </>
                ) : (
                  <span>보내기</span>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
      <DriveDeleteDialog
        open={Boolean(pendingDelete)}
        totalCount={pendingDelete?.ids.length ?? 0}
        driveSyncedCount={pendingDelete?.drivePaths.length ?? 0}
        onClose={() => setPendingDelete(null)}
        onDeleteLocalOnly={async () => {
          if (!pendingDelete) return;
          await executeLocalDelete(pendingDelete.mode, pendingDelete.ids);
        }}
        onDeleteLocalAndDrive={async () => {
          if (!pendingDelete) return;
          try {
            const res = await api.deleteImagesFromGdrive(pendingDelete.drivePaths);
            setDriveNotice({ kind: "ok", text: res.detail });
          } catch (e) {
            setDriveNotice({
              kind: "err",
              text:
                typeof e === "string"
                  ? e
                  : "Google Drive 삭제 중 오류가 발생했어요.",
            });
          }
          await executeLocalDelete(pendingDelete.mode, pendingDelete.ids);
        }}
      />
    </div>
    </Tooltip.Provider>
  );
};
