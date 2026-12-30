import React, { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  BookOpen,
  Check,
  ChevronsUpDown,
  Eye,
  EyeOff,
  Home,
  Image as ImageIcon,
  MessageSquareText,
  Palette,
  Plus,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { AgyStatus, Book } from "../types";
import { toAssetUrl } from "../api";
import { ThumbImg } from "./ThumbImg";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface SidebarProps {
  books: Book[];
  selectedBookId: string | null;
  isImageStudioMode: boolean;
  isVoiceStudioMode: boolean;
  studioImageCount: number;
  agyStatus: AgyStatus | null;
  blurMedia: boolean;
  onToggleBlurMedia: () => void;
  onSelectBook: (bookId: string) => void;
  onOpenStoryChat: () => void;
  onOpenImageStudio: () => void;
  onOpenVoiceStudio: () => void;
  onNewBook: () => void;
  onDeleteBook: (book: Book) => void;
  onOpenSettings: () => void;
}

const SPINE_GRADIENTS = [
  "from-amber-900/50 to-zinc-900",
  "from-emerald-900/50 to-zinc-900",
  "from-rose-900/50 to-zinc-900",
  "from-indigo-900/50 to-zinc-900",
  "from-sky-900/50 to-zinc-900",
];

function gradientForId(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return SPINE_GRADIENTS[hash % SPINE_GRADIENTS.length];
}

export const Sidebar = React.memo<SidebarProps>(({
  books,
  selectedBookId,
  isImageStudioMode,
  isVoiceStudioMode,
  studioImageCount,
  agyStatus,
  blurMedia,
  onToggleBlurMedia,
  onSelectBook,
  onOpenStoryChat,
  onOpenImageStudio,
  onOpenVoiceStudio,
  onNewBook,
  onDeleteBook,
  onOpenSettings,
}) => {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSwitcherOpen(false);
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [switcherOpen]);

  return (
    <aside className="w-[248px] shrink-0 h-full bg-[#111114] border-r border-white/[0.07] flex flex-col select-none">
      {/* Workspace Dropdown Switcher (Expandable for future modules) */}
      <div className="p-3 border-b border-white/[0.06] space-y-2">
        <div ref={switcherRef} className="relative">
          <button
            type="button"
            onClick={() => setSwitcherOpen((v) => !v)}
            aria-expanded={switcherOpen}
            className={cn(
              "group relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl border transition-all duration-200 text-left cursor-pointer",
              switcherOpen
                ? "bg-white/[0.08] border-amber-300/40 shadow-lg"
                : isImageStudioMode
                ? "bg-gradient-to-r from-amber-500/[0.14] via-amber-400/[0.05] to-transparent border-amber-400/30 hover:border-amber-300/55"
                : isVoiceStudioMode
                ? "bg-gradient-to-r from-emerald-500/[0.14] via-emerald-400/[0.05] to-transparent border-emerald-400/30 hover:border-emerald-300/55"
                : "bg-gradient-to-r from-white/[0.05] via-amber-400/[0.03] to-transparent border-white/[0.08] hover:border-amber-300/35 hover:bg-white/[0.06]"
            )}
          >
            {/* Active Workspace Icon */}
            <div className="relative shrink-0">
              <div
                className={cn(
                  "absolute -inset-1 rounded-xl blur-md transition duration-300",
                  isImageStudioMode
                    ? "bg-amber-400/30 opacity-85"
                    : isVoiceStudioMode
                    ? "bg-emerald-400/30 opacity-85"
                    : "bg-amber-400/20 opacity-55 group-hover:opacity-90"
                )}
              />
              {isImageStudioMode ? (
                <div className="relative w-9 h-9 rounded-lg bg-gradient-to-br from-amber-300/25 to-amber-600/25 border border-amber-300/40 flex items-center justify-center shadow-md">
                  <Palette className="w-4 h-4 text-amber-200" />
                </div>
              ) : isVoiceStudioMode ? (
                <div className="relative w-9 h-9 rounded-lg bg-gradient-to-br from-emerald-300/25 to-emerald-600/25 border border-emerald-300/40 flex items-center justify-center shadow-md">
                  <AudioLines className="w-4 h-4 text-emerald-200" />
                </div>
              ) : (
                <img
                  src="/app-icon.png"
                  alt="StoryChat"
                  draggable={false}
                  className="relative w-9 h-9 rounded-lg object-cover border border-amber-200/25 shadow-md"
                />
              )}
            </div>

            {/* Active Workspace Title */}
            <div className="min-w-0 flex-1">
              <div
                className={cn(
                  "font-serif text-[15px] font-semibold tracking-tight leading-tight bg-clip-text text-transparent truncate",
                  isImageStudioMode
                    ? "bg-gradient-to-r from-amber-100 via-amber-200 to-amber-400"
                    : isVoiceStudioMode
                    ? "bg-gradient-to-r from-emerald-100 via-emerald-200 to-emerald-400"
                    : "bg-gradient-to-r from-[#FFFDF7] via-[#F4E6C8] to-[#D4B883]"
                )}
              >
                {isImageStudioMode
                  ? "Image Studio"
                  : isVoiceStudioMode
                  ? "Voice Studio"
                  : "StoryChat"}
              </div>
              <div className="text-[10px] text-zinc-400 mt-0.5 truncate">
                {isImageStudioMode
                  ? "이미지 · 모션 스튜디오"
                  : isVoiceStudioMode
                  ? "AI 음성 · 목소리 복제"
                  : "인터랙티브 스토리"}
              </div>
            </div>

            <ChevronsUpDown className="w-3.5 h-3.5 text-zinc-400 group-hover:text-amber-200 transition shrink-0" />
          </button>

          {/* Dropdown Menu */}
          {switcherOpen && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-xl bg-[#16161B]/98 backdrop-blur-xl border border-white/[0.12] shadow-[0_16px_48px_rgba(0,0,0,0.7)] p-1.5 space-y-1">
              <div className="px-2 py-1 text-[10px] font-medium tracking-wider uppercase text-zinc-500">
                워크스페이스 전환
              </div>

              <button
                type="button"
                onClick={() => {
                  onOpenStoryChat();
                  setSwitcherOpen(false);
                }}
                className={cn(
                  "w-full flex items-center gap-2.5 px-2 py-2 rounded-lg text-left transition cursor-pointer",
                  !isImageStudioMode && !isVoiceStudioMode
                    ? "bg-white/[0.09] text-white"
                    : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
                )}
              >
                <img
                  src="/app-icon.png"
                  alt="StoryChat"
                  draggable={false}
                  className="w-7 h-7 rounded-md object-cover border border-amber-200/20 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold leading-tight flex items-center gap-1.5">
                    <span>StoryChat</span>
                    <span className="text-[10px] font-normal text-zinc-500 tabular-nums">
                      {books.length}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                    AI 스토리 대화 · 서재 · 작품 엮기
                  </div>
                </div>
                {!isImageStudioMode && !isVoiceStudioMode && (
                  <Check className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onOpenImageStudio();
                  setSwitcherOpen(false);
                }}
                className={cn(
                  "w-full flex items-center gap-2.5 px-2 py-2 rounded-lg text-left transition cursor-pointer",
                  isImageStudioMode
                    ? "bg-amber-400/12 text-amber-100"
                    : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
                )}
              >
                <div className="w-7 h-7 rounded-md bg-amber-400/15 border border-amber-300/30 flex items-center justify-center shrink-0">
                  <Palette className="w-3.5 h-3.5 text-amber-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold leading-tight flex items-center gap-1.5">
                    <span>Image Studio</span>
                    {studioImageCount > 0 && (
                      <span className="text-[10px] font-normal text-zinc-400 tabular-nums">
                        {studioImageCount}
                      </span>
                    )}
                  </div>
                  <div className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                    자유 이미지 생성 · 움직이는 모션
                  </div>
                </div>
                {isImageStudioMode && (
                  <Check className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onOpenVoiceStudio();
                  setSwitcherOpen(false);
                }}
                className={cn(
                  "w-full flex items-center gap-2.5 px-2 py-2 rounded-lg text-left transition cursor-pointer",
                  isVoiceStudioMode
                    ? "bg-emerald-400/12 text-emerald-100"
                    : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
                )}
              >
                <div className="w-7 h-7 rounded-md bg-emerald-400/15 border border-emerald-300/30 flex items-center justify-center shrink-0">
                  <AudioLines className="w-3.5 h-3.5 text-emerald-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold leading-tight flex items-center gap-1.5">
                    <span>Voice Studio</span>
                  </div>
                  <div className="text-[10px] text-zinc-400 truncate mt-0.5">
                    로컬 AI 목소리 복제 · 감정 연기
                  </div>
                </div>
                {isVoiceStudioMode && (
                  <Check className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                )}
              </button>
            </div>
          )}
        </div>

        {/* New Book Primary Action + Home Library Button */}
        <Button onClick={onNewBook} className="w-full h-9 text-[12.5px]">
          <Plus className="w-4 h-4 stroke-[2.2]" />
          <span>새 책 만들기</span>
        </Button>

        <button
          type="button"
          onClick={onOpenStoryChat}
          className={cn(
            "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12.5px] font-medium transition cursor-pointer",
            !isImageStudioMode && !isVoiceStudioMode && selectedBookId === null
              ? "bg-amber-400/14 text-amber-100 border border-amber-300/30"
              : "text-zinc-300 hover:bg-white/[0.06] hover:text-white border border-transparent"
          )}
        >
          <span className="flex items-center gap-2">
            <Home className="w-3.5 h-3.5 text-amber-300/90" />
            <span>홈 · 내 서재</span>
          </span>
          <span className="text-[10.5px] text-zinc-400 tabular-nums">{books.length}</span>
        </button>
      </div>

      {/* Bookshelf Header */}
      <div className="px-3.5 pt-3 pb-1.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-zinc-500">
          내 서재 · {books.length}
        </span>
        <Button
          size="xs"
          variant={blurMedia ? "amber" : "ghost"}
          onClick={onToggleBlurMedia}
          title={blurMedia ? "이미지 블러 처리 끄기" : "이미지 블러 처리 켜기"}
          className={cn(
            "h-5 px-1.5 text-[10px]",
            !blurMedia && "border border-white/[0.08] text-zinc-500 hover:text-zinc-300"
          )}
        >
          {blurMedia ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
          <span>블러</span>
        </Button>
      </div>

      {/* Book List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3 space-y-0.5">
        {books.length === 0 ? (
          <div className="mt-6 mx-1.5 px-4 py-6 rounded-xl border border-dashed border-white/[0.08] text-center">
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              아직 만든 책이 없어요.
              <br />
              컨셉을 정해 첫 이야기를 시작해 보세요.
            </p>
          </div>
        ) : (
          books.map((book) => {
            const active =
              !isImageStudioMode && !isVoiceStudioMode && book.id === selectedBookId;
            const coverUrl = toAssetUrl(book.coverImagePath);
            return (
              <div
                key={book.id}
                onClick={() => onSelectBook(book.id)}
                className={cn(
                  "group relative flex items-center gap-2.5 p-2 rounded-lg transition cursor-pointer",
                  active
                    ? "bg-white/[0.09] text-white"
                    : "text-zinc-300 hover:bg-white/[0.04]"
                )}
              >
                {/* Compact Cover */}
                <div
                  className={cn(
                    "relative w-9 h-12 rounded-md overflow-hidden shrink-0 border border-white/[0.08] bg-gradient-to-br flex items-center justify-center",
                    gradientForId(book.id)
                  )}
                >
                  {coverUrl ? (
                    <ThumbImg
                      filePath={book.coverImagePath}
                      alt={book.title}
                      className={cn(
                        "w-full h-full object-cover transition",
                        blurMedia && "blur-sm scale-110"
                      )}
                    />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5 text-zinc-400/70" />
                  )}
                  {book.isAdult && (
                    <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-rose-600 text-[8px] font-bold text-white flex items-center justify-center">
                      19
                    </span>
                  )}
                </div>

                {/* Book Text */}
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium truncate leading-snug">
                    {book.title}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                    {book.genre}
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-[10px] text-zinc-500">
                    <span className="inline-flex items-center gap-0.5">
                      <MessageSquareText className="w-2.5 h-2.5" />
                      {book.messageCount}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <ImageIcon className="w-2.5 h-2.5" />
                      {book.imageCount}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Sparkles className="w-2.5 h-2.5" />
                      {book.workCount}
                    </span>
                  </div>
                </div>

                <Button
                  size="icon-xs"
                  variant="destructive-ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteBook(book);
                  }}
                  title="책 삭제"
                  className="opacity-0 group-hover:opacity-100"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            );
          })
        )}
      </div>

      {/* Footer Status & Settings */}
      <div className="px-3.5 h-10 border-t border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              "w-1.5 h-1.5 rounded-full shrink-0",
              agyStatus?.available
                ? "bg-emerald-400"
                : agyStatus === null
                ? "bg-amber-400 animate-pulse"
                : "bg-rose-500"
            )}
          />
          <span className="text-[11px] text-zinc-400 truncate">
            {agyStatus?.available
              ? "AI 작가 준비됨"
              : agyStatus === null
              ? "AI 상태 확인 중..."
              : "AI 연결 확인 필요"}
          </span>
        </div>

        <Button
          size="icon-sm"
          variant="ghost"
          onClick={onOpenSettings}
          title="설정"
        >
          <Settings className="w-3.5 h-3.5" />
        </Button>
      </div>
    </aside>
  );
});
