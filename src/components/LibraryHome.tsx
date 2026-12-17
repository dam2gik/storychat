import React, { useMemo, useState } from "react";
import {
  BookOpen,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  Palette,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Book } from "../types";
import { ThumbImg } from "./ThumbImg";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

interface LibraryHomeProps {
  books: Book[];
  studioImageCount: number;
  blurMedia: boolean;
  onSelectBook: (bookId: string) => void;
  onCreateBook: () => void;
  onEditBook: (book: Book) => void;
  onDeleteBook: (book: Book) => void;
  onOpenImageStudio: () => void;
}

const COVER_GRADIENTS = [
  "from-amber-950/85 via-[#1C1713] to-[#0E0E11]",
  "from-indigo-950/80 via-[#151621] to-[#0E0E11]",
  "from-rose-950/80 via-[#1C1418] to-[#0E0E11]",
  "from-emerald-950/75 via-[#121A18] to-[#0E0E11]",
  "from-sky-950/80 via-[#131820] to-[#0E0E11]",
];

function coverGradientForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return COVER_GRADIENTS[hash % COVER_GRADIENTS.length];
}

function formatRelativeDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "방금 전";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}일 전`;
  return new Date(ts).toLocaleDateString("ko-KR", {
    month: "short",
    day: "numeric",
  });
}

export const LibraryHome = React.memo<LibraryHomeProps>(
  ({
    books,
    studioImageCount,
    blurMedia,
    onSelectBook,
    onCreateBook,
    onEditBook,
    onDeleteBook,
    onOpenImageStudio,
  }) => {
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<"all" | "general" | "adult">("all");

    const stats = useMemo(() => {
      let messages = 0;
      let images = 0;
      let works = 0;
      for (const b of books) {
        messages += b.messageCount;
        images += b.imageCount;
        works += b.workCount;
      }
      return { messages, images, works };
    }, [books]);

    const filteredBooks = useMemo(() => {
      const q = query.trim().toLowerCase();
      return books.filter((b) => {
        if (filter === "adult" && !b.isAdult) return false;
        if (filter === "general" && b.isAdult) return false;
        if (!q) return true;
        return (
          b.title.toLowerCase().includes(q) ||
          b.subtitle.toLowerCase().includes(q) ||
          b.genre.toLowerCase().includes(q) ||
          b.concept.toLowerCase().includes(q)
        );
      });
    }, [books, query, filter]);

    const recentBook = books[0] ?? null;

    return (
      <div className="flex-1 min-h-0 overflow-y-auto bg-[#0E0E11]">
        <div className="max-w-6xl mx-auto px-6 py-7 space-y-6">
          {/* Header & Quick Actions */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-amber-300/90 text-[11.5px] font-medium">
                <Sparkles className="w-3.5 h-3.5" />
                <span>STORYCHAT LIBRARY</span>
              </div>
              <h1 className="text-[22px] font-semibold tracking-tight text-zinc-100">
                내 서재
              </h1>
              <p className="text-[12.5px] text-zinc-400">
                책 {books.length}권 · 대화 {stats.messages}턴 · 일러스트 {stats.images}장 ·
                완성 작품 {stats.works}편
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onOpenImageStudio}
                className="h-9 px-3.5 text-[12.5px]"
              >
                <Palette className="w-3.5 h-3.5 text-amber-300" />
                <span>이미지 스튜디오</span>
                {studioImageCount > 0 && (
                  <span className="text-[11px] text-zinc-400 tabular-nums">
                    {studioImageCount}
                  </span>
                )}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={onCreateBook}
                className="h-9 px-4 text-[12.5px] bg-amber-300 text-zinc-950 hover:bg-amber-200 font-semibold"
              >
                <Plus className="w-4 h-4" />
                <span>새 책 만들기</span>
              </Button>
            </div>
          </div>

          {/* Continue Reading Banner (Latest Active Book) */}
          {recentBook && !query.trim() && filter === "all" && (
            <div
              onClick={() => onSelectBook(recentBook.id)}
              className="group relative rounded-2xl border border-amber-300/18 bg-gradient-to-r from-[#171513] via-[#15151A] to-[#121216] p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4 hover:border-amber-300/38 transition cursor-pointer overflow-hidden"
            >
              <div className="w-20 h-28 sm:w-24 sm:h-32 rounded-xl overflow-hidden border border-white/[0.1] shrink-0 bg-[#111114] shadow-lg">
                {recentBook.coverImagePath ? (
                  <ThumbImg
                    filePath={recentBook.coverImagePath}
                    alt={recentBook.title}
                    className={cn(
                      "w-full h-full object-cover group-hover:scale-[1.04] transition duration-300",
                      blurMedia && "blur-md group-hover:blur-none"
                    )}
                  />
                ) : (
                  <div
                    className={cn(
                      "w-full h-full bg-gradient-to-br flex items-center justify-center p-2 text-center",
                      coverGradientForId(recentBook.id)
                    )}
                  >
                    <BookOpen className="w-6 h-6 text-amber-300/60" />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge
                    variant="outline"
                    className="text-[10px] border-amber-300/35 text-amber-200 bg-amber-400/10"
                  >
                    최근 읽던 책
                  </Badge>
                  <Badge variant="secondary" className="text-[10px]">
                    {recentBook.genre}
                  </Badge>
                  {recentBook.isAdult && (
                    <Badge variant="rose-solid" className="h-4 px-1.5 text-[9.5px]">
                      19+
                    </Badge>
                  )}
                  <span className="text-[11px] text-zinc-500">
                    {formatRelativeDate(recentBook.updatedAt)}
                  </span>
                </div>

                <h2 className="text-[17px] font-semibold text-zinc-100 group-hover:text-amber-100 transition truncate">
                  {recentBook.title}
                </h2>
                <p className="text-[12.5px] text-zinc-400 line-clamp-2 leading-relaxed">
                  {recentBook.subtitle || recentBook.concept}
                </p>

                <div className="flex items-center gap-3 pt-1 text-[11px] text-zinc-500">
                  <span className="flex items-center gap-1">
                    <MessageSquare className="w-3 h-3" />
                    대화 {recentBook.messageCount}턴
                  </span>
                  <span className="flex items-center gap-1">
                    <ImageIcon className="w-3 h-3" />
                    일러스트 {recentBook.imageCount}장
                  </span>
                  <span className="flex items-center gap-1">
                    <FileText className="w-3 h-3" />
                    작품 {recentBook.workCount}편
                  </span>
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant="amber"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectBook(recentBook.id);
                }}
                className="shrink-0 h-9 px-4"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>이어서 펼치기</span>
              </Button>
            </div>
          )}

          {/* Search & Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="책 제목, 장르, 키워드 검색..."
                className="h-8.5 pl-8.5 bg-[#151519] border-white/[0.08] text-[12.5px]"
              />
            </div>

            <div className="flex items-center gap-1 bg-[#151519] p-1 rounded-lg border border-white/[0.07]">
              {(
                [
                  { id: "all", label: `전체 (${books.length})` },
                  {
                    id: "general",
                    label: `일반 (${books.filter((b) => !b.isAdult).length})`,
                  },
                  {
                    id: "adult",
                    label: `19+ (${books.filter((b) => b.isAdult).length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[11.5px] transition cursor-pointer",
                    filter === tab.id
                      ? "bg-white/[0.12] text-white font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Bookshelf Grid */}
          {filteredBooks.length === 0 ? (
            <div className="py-16 rounded-2xl border border-dashed border-white/[0.09] bg-[#131317]/60 text-center space-y-2">
              <p className="text-[13.5px] text-zinc-300">
                조건에 맞는 책이 없어요.
              </p>
              <p className="text-[12px] text-zinc-500">
                검색어를 지우거나 새로운 책을 만들어 보세요.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {filteredBooks.map((book) => (
                <article
                  key={book.id}
                  onClick={() => onSelectBook(book.id)}
                  className="group relative rounded-2xl border border-white/[0.08] bg-[#141418] hover:border-amber-300/40 hover:-translate-y-0.5 transition duration-200 overflow-hidden cursor-pointer flex flex-col shadow-lg"
                >
                  {/* Book Cover */}
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#0C0C0F]">
                    {book.coverImagePath ? (
                      <ThumbImg
                        filePath={book.coverImagePath}
                        alt={book.title}
                        className={cn(
                          "w-full h-full object-cover group-hover:scale-[1.04] transition duration-300",
                          blurMedia && "blur-lg group-hover:blur-none"
                        )}
                      />
                    ) : (
                      <div
                        className={cn(
                          "w-full h-full bg-gradient-to-br p-4 flex flex-col justify-between",
                          coverGradientForId(book.id)
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] tracking-wider uppercase text-amber-200/60">
                            {book.genre}
                          </span>
                          <BookOpen className="w-4 h-4 text-amber-300/40" />
                        </div>
                        <div className="space-y-1">
                          <div className="font-serif text-[16px] font-semibold text-zinc-100 leading-snug line-clamp-3">
                            {book.title}
                          </div>
                          {book.subtitle && (
                            <div className="text-[11px] text-zinc-400 line-clamp-2">
                              {book.subtitle}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Top Cover Badges */}
                    <div className="absolute top-2.5 left-2.5 right-2.5 flex items-start justify-between gap-1.5 pointer-events-none">
                      <span className="px-2 py-0.5 rounded-md bg-black/65 text-[10px] font-medium text-zinc-200 border border-white/10 truncate max-w-[75%]">
                        {book.genre}
                      </span>
                      {book.isAdult && (
                        <Badge variant="rose-solid" className="h-4.5 px-1.5 text-[9.5px] shrink-0">
                          19+
                        </Badge>
                      )}
                    </div>

                    {/* Hover Quick Actions */}
                    <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                      <button
                        type="button"
                        title="책 설정 수정"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditBook(book);
                        }}
                        className="w-7 h-7 rounded-lg bg-black/75 border border-white/15 text-zinc-200 hover:text-white hover:border-amber-300/50 flex items-center justify-center transition cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="책 삭제"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteBook(book);
                        }}
                        className="w-7 h-7 rounded-lg bg-black/75 border border-white/15 text-zinc-300 hover:text-rose-300 hover:border-rose-400/50 flex items-center justify-center transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                    <div className="space-y-1">
                      <h3 className="text-[13.5px] font-semibold text-zinc-100 group-hover:text-amber-200 transition line-clamp-1">
                        {book.title}
                      </h3>
                      <p className="text-[11.5px] text-zinc-400 line-clamp-2 leading-relaxed">
                        {book.subtitle || book.concept || "새 이야기를 시작해 보세요."}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[10.5px] text-zinc-500">
                      <div className="flex items-center gap-2.5 tabular-nums">
                        <span className="flex items-center gap-1">
                          <MessageSquare className="w-3 h-3" />
                          {book.messageCount}
                        </span>
                        <span className="flex items-center gap-1">
                          <ImageIcon className="w-3 h-3" />
                          {book.imageCount}
                        </span>
                      </div>
                      <span>{formatRelativeDate(book.updatedAt)}</span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }
);
