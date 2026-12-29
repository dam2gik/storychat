import React, { useEffect, useMemo, useState } from "react";
import {
  BookmarkCheck,
  Check,
  CheckSquare,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  FileArchive,
  Film,
  FolderDown,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Paintbrush,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  Wallpaper,
  X,
} from "lucide-react";
import {
  isAnimatedImagePath,
  type Book,
  type ExportImagesResult,
  type LibraryImage,
} from "../types";
import { api, toAssetUrl } from "../api";
import { ThumbImg } from "./ThumbImg";
import { DriveDeleteDialog } from "./DriveDeleteDialog";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ImageLibraryProps {
  book: Book;
  images: LibraryImage[];
  previewImage: LibraryImage | null;
  isGeneratingStandalone: boolean;
  blurMedia: boolean;
  pinnedBackgroundImageId: string | null;
  onSetPreview: (img: LibraryImage | null) => void;
  onGenerateStandalone: (sceneTitle: string, prompt: string) => Promise<void>;
  onRegenerateImage: (img: LibraryImage) => Promise<void>;
  onSetBookCover: (imageId: string) => Promise<void>;
  onUseAsBackground: (imageId: string) => void;
  onEditImage: (img: LibraryImage) => void;
  onAnimateImage: (img: LibraryImage) => void;
  onToggleFavorite: (imageId: string) => Promise<void>;
  onDeleteImage: (imageId: string) => Promise<void>;
  onDeleteImages: (imageIds: string[]) => Promise<boolean>;
  onDeleteAllImages: () => Promise<boolean>;
  onExportImages: (
    imageIds: string[],
    format: "folder" | "zip"
  ) => Promise<ExportImagesResult | null>;
  onOpenInExplorer: (path: string) => Promise<void>;
}

export const ImageLibrary: React.FC<ImageLibraryProps> = ({
  book,
  images,
  previewImage,
  isGeneratingStandalone,
  blurMedia,
  pinnedBackgroundImageId,
  onSetPreview,
  onGenerateStandalone,
  onRegenerateImage,
  onSetBookCover,
  onUseAsBackground,
  onEditImage,
  onAnimateImage,
  onToggleFavorite,
  onDeleteImage,
  onDeleteImages,
  onDeleteAllImages,
  onExportImages,
  onOpenInExplorer,
}) => {
  const [sceneTitle, setSceneTitle] = useState("");
  const [prompt, setPrompt] = useState("");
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

  // Prune stale selection IDs or exit select mode when book/images change
  useEffect(() => {
    setSelectMode(false);
    setSelectedIds([]);
    setLastAnchorIdx(null);
    setExportNotice(null);
    setFilterMode("all");
    setSearchQuery("");
  }, [book.id]);

  const filteredImages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return images.filter((img) => {
      if (filterMode === "favorites" && !img.isFavorite) return false;
      if (filterMode === "motion" && !isAnimatedImagePath(img.filePath)) return false;
      if (!q) return true;
      return (
        img.sceneTitle.toLowerCase().includes(q) ||
        img.caption.toLowerCase().includes(q) ||
        img.prompt.toLowerCase().includes(q)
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
      if (ids[0]) await onDeleteImage(ids[0]);
      return;
    }
    setDeletingBulk(true);
    try {
      const ok = mode === "all" ? await onDeleteAllImages() : await onDeleteImages(ids);
      if (ok) {
        setSelectedIds([]);
        setSelectMode(false);
        setLastAnchorIdx(null);
      }
    } finally {
      setDeletingBulk(false);
    }
  };

  const requestSmartDelete = (mode: "single" | "bulk" | "all", targetImages: LibraryImage[]) => {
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
      const res = await onExportImages(selectedIds, format);
      if (res) {
        setExportNotice(res);
      }
    } finally {
      setExportingFormat(null);
    }
  };

  const handleUploadToDrive = async (filePaths: string[]) => {
    if (filePaths.length === 0 || uploadingDrive) return;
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isGeneratingStandalone) return;
    await onGenerateStandalone(
      sceneTitle.trim() || `${book.title} 일러스트`,
      prompt.trim()
    );
    setSceneTitle("");
    setPrompt("");
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0F0F11] overflow-hidden">
      {/* Direct Illustration Bar */}
      <form
        onSubmit={handleCreate}
        className="px-5 py-3 border-b border-white/[0.06] bg-[#121214]"
      >
        <div className="max-w-5xl mx-auto flex flex-col md:flex-row items-stretch md:items-center gap-2">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-300 shrink-0 mr-1">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>새 이미지 그리기</span>
          </div>
          <Input
            type="text"
            value={sceneTitle}
            onChange={(e) => setSceneTitle(e.target.value)}
            placeholder="제목 (예: 주인공 인물화, 표지)"
            className="md:w-48 h-8 bg-[#1A1A1E] text-[12px]"
          />
          <Input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="그리고 싶은 장면이나 인물을 자유롭게 적어 보세요"
            className="flex-1 h-8 bg-[#1A1A1E] text-[12px]"
          />
          <Button
            type="submit"
            size="sm"
            disabled={isGeneratingStandalone || !prompt.trim()}
            className="shrink-0"
          >
            {isGeneratingStandalone ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>그리는 중...</span>
              </>
            ) : (
              <span>그리기</span>
            )}
          </Button>
        </div>
      </form>

      {/* Gallery Grid */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-5xl mx-auto space-y-4">
          {images.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
              <div className="flex items-center gap-2 text-[12px] text-zinc-400">
                <span>보관된 이미지</span>
                <Badge variant="secondary">{images.length}장</Badge>
                {selectMode && (
                  <Badge variant="amber">
                    {selectedIds.length}장 선택됨
                  </Badge>
                )}
              </div>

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
                    {selectedIds.length === 1 && (
                      <>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            void onSetBookCover(selectedIds[0]);
                            setSelectMode(false);
                            setSelectedIds([]);
                          }}
                          className="h-7 px-2.5"
                        >
                          <BookmarkCheck className="w-3.5 h-3.5 text-amber-300" />
                          <span>표지 지정</span>
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            onUseAsBackground(selectedIds[0]);
                            setSelectMode(false);
                            setSelectedIds([]);
                          }}
                          className="h-7 px-2.5"
                        >
                          <Wallpaper className="w-3.5 h-3.5 text-zinc-300" />
                          <span>배경 적용</span>
                        </Button>
                      </>
                    )}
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
                      disabled={uploadingDrive || images.length === 0}
                      onClick={() =>
                        void handleUploadToDrive(images.map((i) => i.filePath))
                      }
                      title="이 책의 이미지를 Google Drive 폴더에 업로드 (이미 올린 파일은 자동 건너뜀)"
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
            </div>
          )}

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
                  placeholder="제목 · 그림 설명 검색..."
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

          {images.length === 0 ? (
            <div className="my-14 p-10 rounded-2xl border border-dashed border-white/[0.08] bg-[#141417] text-center">
              <ImageIcon className="w-8 h-8 text-zinc-600 mx-auto mb-3" />
              <h3 className="text-[15px] font-semibold text-zinc-200">
                아직 보관된 이미지가 없어요
              </h3>
              <p className="text-[12px] text-zinc-500 mt-1.5 max-w-sm mx-auto leading-relaxed">
                이야기를 진행하면 장면에 맞는 일러스트가 자동으로 모여요.
                위 입력창에서 표지나 캐릭터 그림을 직접 만들어 볼 수도 있어요.
              </p>
            </div>
          ) : filteredImages.length === 0 ? (
            <div className="my-12 p-8 rounded-2xl border border-dashed border-white/[0.08] bg-[#141417] text-center text-[12.5px] text-zinc-400">
              조건에 맞는 이미지가 없어요. 필터나 검색어를 지워 보세요.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredImages.map((img, idx) => {
                const url = toAssetUrl(img.filePath);
                const isCover = book.coverImageId === img.id;
                const isSelected = selectedSet.has(img.id);
                return (
                  <div
                    key={img.id}
                    onClick={(e) => {
                      if (selectMode) {
                        toggleSelectAt(idx, e.shiftKey);
                      } else {
                        onSetPreview(img);
                      }
                    }}
                    className={cn(
                      "group rounded-xl overflow-hidden bg-[#151518] border transition cursor-pointer flex flex-col [content-visibility:auto] [contain-intrinsic-size:auto_290px]",
                      selectMode && isSelected
                        ? "border-amber-400 ring-2 ring-amber-400/35"
                        : "border-white/[0.07] hover:border-white/[0.18]"
                    )}
                  >
                    <div className="relative aspect-[4/3] bg-[#0D0D0F] overflow-hidden">
                      {url ? (
                        <ThumbImg
                          filePath={img.filePath}
                          alt={img.caption}
                          className={cn(
                            "w-full h-full object-cover group-hover:scale-[1.03] transition duration-300",
                            blurMedia && "blur-lg group-hover:blur-none",
                            selectMode && isSelected && "brightness-90"
                          )}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[11px] text-zinc-600">
                          이미지를 불러올 수 없어요
                        </div>
                      )}
                      {selectMode && (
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
                      )}
                      {!selectMode && isCover && (
                        <Badge
                          variant="amber-solid"
                          className="absolute top-2 left-2 px-2 py-0.5"
                        >
                          <BookmarkCheck className="w-3 h-3" />
                          <span>책 표지</span>
                        </Badge>
                      )}
                      {isAnimatedImagePath(img.filePath) && (
                        <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-emerald-500/85 text-zinc-950 font-bold text-[10px] flex items-center gap-1 shadow">
                          <Film className="w-3 h-3" />
                          <span>모션</span>
                        </span>
                      )}
                      {img.turnIndex > 0 && (
                        <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/65 backdrop-blur-sm text-[10px] text-zinc-200">
                          장면 {img.turnIndex}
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

                    <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <h4 className="text-[13px] font-medium text-zinc-100 truncate">
                          {img.sceneTitle || "장면 일러스트"}
                        </h4>
                        <p className="text-[11px] text-zinc-500 line-clamp-2 mt-0.5 leading-relaxed">
                          {img.prompt}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-white/[0.05]">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onSetBookCover(img.id);
                          }}
                          className={cn(
                            "text-[11px] font-medium transition cursor-pointer",
                            isCover
                              ? "text-amber-300"
                              : "text-zinc-400 hover:text-zinc-100"
                          )}
                        >
                          {isCover ? "현재 표지" : "표지로 지정"}
                        </button>
                        <div className="flex items-center gap-0.5">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onToggleFavorite(img.id);
                            }}
                            title={img.isFavorite ? "즐겨찾기 해제" : "즐겨찾기"}
                            className={cn(
                              img.isFavorite
                                ? "text-amber-300 hover:text-amber-200"
                                : "text-zinc-500 hover:text-amber-300"
                            )}
                          >
                            <Star
                              className={cn("w-3.5 h-3.5", img.isFavorite && "fill-current")}
                            />
                          </Button>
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
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onOpenInExplorer(img.filePath);
                            }}
                            title="파일 위치 열기"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="destructive-ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              requestSmartDelete("single", [img]);
                            }}
                            title="삭제"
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
      <Dialog
        open={Boolean(previewImage)}
        onOpenChange={(open) => !open && onSetPreview(null)}
      >
        {previewImage && (
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 min-w-0">
                <span className="truncate">{previewImage.sceneTitle || "장면 일러스트"}</span>
                {driveSyncedSet.has(previewImage.filePath) && (
                  <Badge
                    variant="secondary"
                    className="shrink-0 font-normal text-sky-300 border-sky-400/30 bg-sky-500/10 gap-1"
                  >
                    <Cloud className="w-3 h-3" />
                    <span>Drive 업로드됨</span>
                  </Badge>
                )}
              </DialogTitle>
              <DialogDescription>
                {previewImage.turnIndex > 0 ? `장면 ${previewImage.turnIndex} · ` : ""}
                {new Date(previewImage.createdAt).toLocaleString("ko-KR")}
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto p-5 flex flex-col items-center gap-3.5">
              {toAssetUrl(previewImage.filePath) && (
                <img
                  src={toAssetUrl(previewImage.filePath)!}
                  alt={previewImage.caption}
                  className="max-h-[54vh] rounded-lg object-contain"
                />
              )}
              <div className="w-full p-3 rounded-xl bg-[#101012] border border-white/[0.06] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-medium text-zinc-500">그림 설명</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(previewImage.prompt);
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
                  {previewImage.prompt}
                </p>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.07] bg-[#131316] space-y-2.5">
              {/* Row 1: Primary Book & Image Actions */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <Button
                  size="sm"
                  variant="amber"
                  className="w-full justify-center"
                  onClick={() => void onSetBookCover(previewImage.id)}
                >
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  <span>책 표지 지정</span>
                </Button>
                <Button
                  size="sm"
                  variant={
                    pinnedBackgroundImageId === previewImage.id ? "default" : "secondary"
                  }
                  className="w-full justify-center"
                  onClick={() => onUseAsBackground(previewImage.id)}
                >
                  <Wallpaper className="w-3.5 h-3.5" />
                  <span>
                    {pinnedBackgroundImageId === previewImage.id ? "배경 적용됨" : "채팅 배경"}
                  </span>
                </Button>
                {!isAnimatedImagePath(previewImage.filePath) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full justify-center"
                    onClick={() => {
                      const target = previewImage;
                      onSetPreview(null);
                      onEditImage(target);
                    }}
                  >
                    <Paintbrush className="w-3.5 h-3.5 text-violet-300" />
                    <span>편집 · 업스케일</span>
                  </Button>
                )}
                {!isAnimatedImagePath(previewImage.filePath) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full justify-center"
                    onClick={() => {
                      const target = previewImage;
                      onSetPreview(null);
                      onAnimateImage(target);
                    }}
                  >
                    <Film className="w-3.5 h-3.5 text-amber-300" />
                    <span>움직이게 만들기</span>
                  </Button>
                )}
              </div>

              {/* Row 2: Regenerate / Drive / Folder & Delete */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    className="h-7 px-2.5 text-zinc-300 hover:text-zinc-100"
                    onClick={() => {
                      onSetPreview(null);
                      void onRegenerateImage(previewImage);
                    }}
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-zinc-300" />
                    <span>다시 그리기</span>
                  </Button>
                  {driveSyncedSet.has(previewImage.filePath) ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="h-7 px-2.5 text-sky-300 hover:text-rose-200"
                      disabled={uploadingDrive}
                      onClick={() => void handleDeleteFromDriveOnly([previewImage.filePath])}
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
                      onClick={() => void handleUploadToDrive([previewImage.filePath])}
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
                    onClick={() => void onOpenInExplorer(previewImage.filePath)}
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
                    const target = previewImage;
                    onSetPreview(null);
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
  );
};
