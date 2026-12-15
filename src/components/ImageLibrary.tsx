import React, { useState } from "react";
import {
  BookmarkCheck,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Wallpaper,
  X,
} from "lucide-react";
import type { Book, LibraryImage } from "../types";
import { toAssetUrl } from "../api";

interface ImageLibraryProps {
  book: Book;
  images: LibraryImage[];
  previewImage: LibraryImage | null;
  isGeneratingStandalone: boolean;
  blurAdultMedia: boolean;
  pinnedBackgroundImageId: string | null;
  onSetPreview: (img: LibraryImage | null) => void;
  onGenerateStandalone: (sceneTitle: string, prompt: string) => Promise<void>;
  onRegenerateImage: (img: LibraryImage) => Promise<void>;
  onSetBookCover: (imageId: string) => Promise<void>;
  onUseAsBackground: (imageId: string) => void;
  onDeleteImage: (imageId: string) => Promise<void>;
  onOpenInExplorer: (path: string) => Promise<void>;
}

export const ImageLibrary: React.FC<ImageLibraryProps> = ({
  book,
  images,
  previewImage,
  isGeneratingStandalone,
  blurAdultMedia,
  pinnedBackgroundImageId,
  onSetPreview,
  onGenerateStandalone,
  onRegenerateImage,
  onSetBookCover,
  onUseAsBackground,
  onDeleteImage,
  onOpenInExplorer,
}) => {
  const [sceneTitle, setSceneTitle] = useState("");
  const [prompt, setPrompt] = useState("");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isGeneratingStandalone) return;
    await onGenerateStandalone(
      sceneTitle.trim() || `${book.title} 삽화`,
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
            <span>새 삽화 그리기</span>
          </div>
          <input
            type="text"
            value={sceneTitle}
            onChange={(e) => setSceneTitle(e.target.value)}
            placeholder="제목 (예: 주인공 인물화, 표지)"
            className="md:w-48 h-8 px-3 rounded-lg bg-[#1A1A1E] border border-white/[0.08] text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-400"
          />
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="그리고 싶은 장면이나 인물을 자유롭게 적어 보세요"
            className="flex-1 h-8 px-3 rounded-lg bg-[#1A1A1E] border border-white/[0.08] text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-400"
          />
          <button
            type="submit"
            disabled={isGeneratingStandalone || !prompt.trim()}
            className="h-8 px-3.5 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-35 text-zinc-950 font-semibold text-[12px] flex items-center justify-center gap-1.5 shrink-0 transition cursor-pointer"
          >
            {isGeneratingStandalone ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>그리는 중...</span>
              </>
            ) : (
              <span>그리기</span>
            )}
          </button>
        </div>
      </form>

      {/* Gallery Grid */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-5xl mx-auto">
          {images.length === 0 ? (
            <div className="my-14 p-10 rounded-2xl border border-dashed border-white/[0.08] bg-[#141417] text-center">
              <ImageIcon className="w-8 h-8 text-zinc-600 mx-auto mb-3" />
              <h3 className="text-[15px] font-semibold text-zinc-200">
                아직 보관된 삽화가 없어요
              </h3>
              <p className="text-[12px] text-zinc-500 mt-1.5 max-w-sm mx-auto leading-relaxed">
                이야기를 진행하면 장면에 맞는 삽화가 자동으로 모여요.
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
                        <img
                          src={url}
                          alt={img.caption}
                          className={`w-full h-full object-cover group-hover:scale-[1.03] transition duration-300 ${
                            book.isAdult && blurAdultMedia
                              ? "blur-lg group-hover:blur-none"
                              : ""
                          }`}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[11px] text-zinc-600">
                          이미지를 불러올 수 없어요
                        </div>
                      )}
                      {isCover && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-amber-400 text-zinc-950 text-[10px] font-semibold flex items-center gap-1">
                          <BookmarkCheck className="w-3 h-3" />
                          <span>책 표지</span>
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
                          {img.sceneTitle || "장면 삽화"}
                        </h4>
                        <p className="text-[11px] text-zinc-500 line-clamp-2 mt-0.5 leading-relaxed">
                          {img.prompt}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-white/[0.05]">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void onSetBookCover(img.id);
                          }}
                          className={`text-[11px] font-medium transition cursor-pointer ${
                            isCover
                              ? "text-amber-300"
                              : "text-zinc-400 hover:text-zinc-100"
                          }`}
                        >
                          {isCover ? "현재 표지" : "표지로 지정"}
                        </button>
                        <div className="flex items-center gap-0.5">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void onOpenInExplorer(img.filePath);
                            }}
                            title="파일 위치 열기"
                            className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteImage(img.id);
                            }}
                            title="삭제"
                            className="p-1.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

      {/* Lightbox Modal */}
      {previewImage && (
        <div
          onClick={() => onSetPreview(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[88vh] bg-[#161619] border border-white/[0.1] rounded-xl overflow-hidden shadow-2xl flex flex-col"
          >
            <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-[14px] font-semibold text-zinc-100">
                  {previewImage.sceneTitle || "장면 삽화"}
                </h3>
                <p className="text-[11px] text-zinc-500">
                  {previewImage.turnIndex > 0 ? `장면 ${previewImage.turnIndex} · ` : ""}
                  {new Date(previewImage.createdAt).toLocaleString("ko-KR")}
                </p>
              </div>
              <button
                onClick={() => onSetPreview(null)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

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

            <div className="px-4 py-3 border-t border-white/[0.07] bg-[#121215] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void onSetBookCover(previewImage.id)}
                  className="h-8 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-[12px] flex items-center gap-1.5 cursor-pointer"
                >
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  <span>책 표지로 지정</span>
                </button>
                <button
                  onClick={() => onUseAsBackground(previewImage.id)}
                  className={`h-8 px-3 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer ${
                    pinnedBackgroundImageId === previewImage.id
                      ? "bg-amber-400/20 border border-amber-400/40 text-amber-200"
                      : "bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200"
                  }`}
                >
                  <Wallpaper className="w-3.5 h-3.5" />
                  <span>
                    {pinnedBackgroundImageId === previewImage.id
                      ? "채팅 배경 적용됨"
                      : "채팅 배경으로 사용"}
                  </span>
                </button>
                <button
                  onClick={() => {
                    onSetPreview(null);
                    void onRegenerateImage(previewImage);
                  }}
                  className="h-8 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[12px] text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>다시 그리기</span>
                </button>
                <button
                  onClick={() => void onOpenInExplorer(previewImage.filePath)}
                  className="h-8 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[12px] text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>폴더에서 보기</span>
                </button>
              </div>
              <button
                onClick={() => {
                  const id = previewImage.id;
                  onSetPreview(null);
                  void onDeleteImage(id);
                }}
                className="h-8 px-3 rounded-lg hover:bg-rose-500/15 text-[12px] text-rose-400 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>삭제</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
