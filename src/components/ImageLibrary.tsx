import React, { useState } from "react";
import {
  BookmarkCheck,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Wallpaper,
} from "lucide-react";
import { isAnimatedImagePath, type Book, type LibraryImage } from "../types";
import { toAssetUrl } from "../api";
import { ThumbImg } from "./ThumbImg";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
  onAnimateImage: (img: LibraryImage) => void;
  onDeleteImage: (imageId: string) => Promise<void>;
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
  onAnimateImage,
  onDeleteImage,
  onOpenInExplorer,
}) => {
  const [sceneTitle, setSceneTitle] = useState("");
  const [prompt, setPrompt] = useState("");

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
        <div className="max-w-5xl mx-auto">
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
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {images.map((img) => {
                const url = toAssetUrl(img.filePath);
                const isCover = book.coverImageId === img.id;
                return (
                  <div
                    key={img.id}
                    onClick={() => onSetPreview(img)}
                    className="group rounded-xl overflow-hidden bg-[#151518] border border-white/[0.07] hover:border-white/[0.18] transition cursor-pointer flex flex-col"
                  >
                    <div className="relative aspect-[4/3] bg-[#0D0D0F] overflow-hidden">
                      {url ? (
                        <ThumbImg
                          filePath={img.filePath}
                          alt={img.caption}
                          className={cn(
                            "w-full h-full object-cover group-hover:scale-[1.03] transition duration-300",
                            blurMedia && "blur-lg group-hover:blur-none"
                          )}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[11px] text-zinc-600">
                          이미지를 불러올 수 없어요
                        </div>
                      )}
                      {isCover && (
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
                              void onDeleteImage(img.id);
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
              <DialogTitle>{previewImage.sceneTitle || "장면 일러스트"}</DialogTitle>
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
                  className="max-h-[56vh] rounded-lg object-contain"
                />
              )}
              <div className="w-full p-3 rounded-lg bg-[#101012] border border-white/[0.06] text-[12px] text-zinc-400 leading-relaxed">
                <span className="text-[10px] font-medium text-zinc-500 block mb-0.5">
                  그림 설명
                </span>
                {previewImage.prompt}
              </div>
            </div>

            <DialogFooter className="justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" onClick={() => void onSetBookCover(previewImage.id)}>
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  <span>책 표지로 지정</span>
                </Button>
                <Button
                  size="sm"
                  variant={
                    pinnedBackgroundImageId === previewImage.id ? "amber" : "secondary"
                  }
                  onClick={() => onUseAsBackground(previewImage.id)}
                >
                  <Wallpaper className="w-3.5 h-3.5" />
                  <span>
                    {pinnedBackgroundImageId === previewImage.id
                      ? "채팅 배경 적용됨"
                      : "채팅 배경으로 사용"}
                  </span>
                </Button>
                {!isAnimatedImagePath(previewImage.filePath) && (
                  <Button
                    size="sm"
                    variant="amber"
                    onClick={() => {
                      const target = previewImage;
                      onSetPreview(null);
                      onAnimateImage(target);
                    }}
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>움직이게 만들기</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onSetPreview(null);
                    void onRegenerateImage(previewImage);
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>다시 그리기</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void onOpenInExplorer(previewImage.filePath)}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>폴더에서 보기</span>
                </Button>
              </div>
              <Button
                size="sm"
                variant="destructive-ghost"
                onClick={() => {
                  const id = previewImage.id;
                  onSetPreview(null);
                  void onDeleteImage(id);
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
