import React from "react";
import {
  BookOpen,
  Eye,
  EyeOff,
  Image as ImageIcon,
  MessageSquareText,
  Plus,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { AgyStatus, Book } from "../types";
import { toAssetUrl } from "../api";

interface SidebarProps {
  books: Book[];
  selectedBookId: string | null;
  agyStatus: AgyStatus | null;
  blurAdultMedia: boolean;
  onToggleBlurAdult: () => void;
  onSelectBook: (bookId: string) => void;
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
  agyStatus,
  blurAdultMedia,
  onToggleBlurAdult,
  onSelectBook,
  onNewBook,
  onDeleteBook,
  onOpenSettings,
}) => {
  return (
    <aside className="w-[248px] shrink-0 h-full bg-[#121214] border-r border-white/[0.07] flex flex-col select-none">
      {/* Top Action */}
      <div className="p-3 border-b border-white/[0.06]">
        <button
          onClick={onNewBook}
          className="w-full h-9 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-[13px] flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.2]" />
          <span>새 책 만들기</span>
        </button>
      </div>

      {/* Bookshelf Header */}
      <div className="px-3.5 pt-3 pb-1.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-zinc-500">
          내 서재 · {books.length}
        </span>
        {books.some((b) => b.isAdult) && (
          <button
            onClick={onToggleBlurAdult}
            title={blurAdultMedia ? "19+ 이미지 가림 해제" : "19+ 이미지 블러 보호"}
            className={`px-1.5 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 border transition cursor-pointer ${
              blurAdultMedia
                ? "bg-rose-500/15 border-rose-500/35 text-rose-300"
                : "bg-transparent border-white/[0.08] text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {blurAdultMedia ? (
              <EyeOff className="w-3 h-3" />
            ) : (
              <Eye className="w-3 h-3" />
            )}
            <span>19 가림</span>
          </button>
        )}
      </div>

      {/* Book List */}
      <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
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
            const active = book.id === selectedBookId;
            const coverUrl = toAssetUrl(book.coverImagePath);
            return (
              <div
                key={book.id}
                onClick={() => onSelectBook(book.id)}
                className={`group relative flex items-center gap-2.5 p-2 rounded-lg transition cursor-pointer ${
                  active
                    ? "bg-white/[0.09] text-white"
                    : "text-zinc-300 hover:bg-white/[0.04]"
                }`}
              >
                {/* Compact Cover */}
                <div
                  className={`relative w-9 h-12 rounded-md overflow-hidden shrink-0 border border-white/[0.08] bg-gradient-to-br ${gradientForId(
                    book.id
                  )} flex items-center justify-center`}
                >
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={book.title}
                      className={`w-full h-full object-cover transition ${
                        book.isAdult && blurAdultMedia ? "blur-sm scale-110" : ""
                      }`}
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

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteBook(book);
                  }}
                  title="책 삭제"
                  className="opacity-0 group-hover:opacity-100 p-1 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Footer Status & Settings */}
      <div className="px-3.5 h-10 border-t border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              agyStatus?.available
                ? "bg-emerald-400"
                : agyStatus === null
                ? "bg-amber-400 animate-pulse"
                : "bg-rose-500"
            }`}
          />
          <span className="text-[11px] text-zinc-400 truncate">
            {agyStatus?.available
              ? "AI 작가 준비됨"
              : agyStatus === null
              ? "AI 상태 확인 중..."
              : "AI 연결 확인 필요"}
          </span>
        </div>

        <button
          onClick={onOpenSettings}
          title="설정"
          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
};
