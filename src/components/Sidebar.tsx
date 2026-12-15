import React from "react";
import {
  BookOpen,
  Eye,
  EyeOff,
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
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface SidebarProps {
  books: Book[];
  selectedBookId: string | null;
  isImageStudioMode: boolean;
  studioImageCount: number;
  agyStatus: AgyStatus | null;
  blurMedia: boolean;
  onToggleBlurMedia: () => void;
  onSelectBook: (bookId: string) => void;
  onOpenImageStudio: () => void;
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

export const Sidebar: React.FC<SidebarProps> = ({
  books,
  selectedBookId,
  isImageStudioMode,
  studioImageCount,
  agyStatus,
  blurMedia,
  onToggleBlurMedia,
  onSelectBook,
  onOpenImageStudio,
  onNewBook,
  onDeleteBook,
  onOpenSettings,
}) => {
  return (
    <aside className="w-[248px] shrink-0 h-full bg-[#121214] border-r border-white/[0.07] flex flex-col select-none">
      {/* Top Actions */}
      <div className="p-3 border-b border-white/[0.06] space-y-1.5">
        <Button onClick={onNewBook} className="w-full h-9 text-[13px]">
          <Plus className="w-4 h-4 stroke-[2.2]" />
          <span>새 책 만들기</span>
        </Button>

        <Button
          variant={isImageStudioMode ? "amber" : "outline"}
          size="sm"
          onClick={onOpenImageStudio}
          className="w-full justify-between px-3 text-[12.5px]"
        >
          <span className="flex items-center gap-1.5">
            <Palette className="w-3.5 h-3.5 text-amber-300" />
            <span>이미지 스튜디오</span>
          </span>
          {studioImageCount > 0 && (
            <Badge variant={isImageStudioMode ? "amber" : "secondary"}>
              {studioImageCount}
            </Badge>
          )}
        </Button>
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
            const active = !isImageStudioMode && book.id === selectedBookId;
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
                    <img
                      src={coverUrl}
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
};
