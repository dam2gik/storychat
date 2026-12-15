import React, { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  BookOpen,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FileText,
  FolderOpen,
  ImagePlus,
  Loader2,
  Moon,
  Plus,
  Save,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import {
  WORK_FORMATS,
  type Book,
  type ExportResult,
  type LibraryImage,
  type Work,
  type WorkFormat,
} from "../types";
import { toAssetUrl } from "../api";

interface WorkStudioProps {
  book: Book;
  messageCount: number;
  images: LibraryImage[];
  works: Work[];
  isTransforming: boolean;
  streamingWorkText: string;
  onTransform: (params: {
    title: string;
    format: WorkFormat;
    customInstruction: string;
  }) => Promise<Work | null>;
  onSaveWork: (workId: string, title: string, contentMarkdown: string) => Promise<void>;
  onDeleteWork: (workId: string) => Promise<void>;
  onExportWork: (workId: string, exportFormat: "html" | "markdown") => Promise<ExportResult | null>;
  onOpenInExplorer: (path: string) => Promise<void>;
}

export const WorkStudio: React.FC<WorkStudioProps> = ({
  book,
  messageCount,
  images,
  works,
  isTransforming,
  streamingWorkText,
  onTransform,
  onSaveWork,
  onDeleteWork,
  onExportWork,
  onOpenInExplorer,
}) => {
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(
    works[0]?.id ?? null
  );
  const [creatingNew, setCreatingNew] = useState(works.length === 0);
  const [viewMode, setViewMode] = useState<"reader" | "editor">("reader");
  const [paperMode, setPaperMode] = useState<"dark" | "parchment">("parchment");

  const [newTitle, setNewTitle] = useState(`${book.title}`);
  const [selectedFormat, setSelectedFormat] = useState<WorkFormat>("novel");
  const [customInstruction, setCustomInstruction] = useState("");

  const [editTitle, setEditTitle] = useState("");
  const [editMarkdown, setEditMarkdown] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [lastExport, setLastExport] = useState<ExportResult | null>(null);

  const imageMap = useMemo(() => {
    const map: Record<string, LibraryImage> = {};
    for (const img of images) {
      map[img.id] = img;
    }
    return map;
  }, [images]);

  const selectedWork = useMemo(
    () => works.find((w) => w.id === selectedWorkId) ?? null,
    [works, selectedWorkId]
  );

  useEffect(() => {
    setNewTitle(book.title);
  }, [book.id, book.title]);

  useEffect(() => {
    if (works.length === 0) {
      setSelectedWorkId(null);
      setCreatingNew(true);
    } else if (!selectedWorkId || !works.some((w) => w.id === selectedWorkId)) {
      setSelectedWorkId(works[0].id);
      setCreatingNew(false);
    }
  }, [works, selectedWorkId]);

  useEffect(() => {
    if (selectedWork) {
      setEditTitle(selectedWork.title);
      setEditMarkdown(selectedWork.contentMarkdown);
      setLastExport(null);
    }
  }, [selectedWork]);

  const handleGenerateWork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isTransforming || messageCount === 0) return;
    const formatMeta = WORK_FORMATS.find((f) => f.id === selectedFormat);
    const finalTitle =
      newTitle.trim() || `${book.title} — ${formatMeta?.label || "작품"}`;
    const created = await onTransform({
      title: finalTitle,
      format: selectedFormat,
      customInstruction: customInstruction.trim(),
    });
    if (created) {
      setSelectedWorkId(created.id);
      setCreatingNew(false);
      setViewMode("reader");
    }
  };

  const handleSaveEditor = async () => {
    if (!selectedWork) return;
    setSavingEdit(true);
    try {
      await onSaveWork(selectedWork.id, editTitle, editMarkdown);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExport = async (fmt: "html" | "markdown") => {
    if (!selectedWork) return;
    const res = await onExportWork(selectedWork.id, fmt);
    if (res) {
      setLastExport(res);
    }
  };

  const insertImageMarkdown = (img: LibraryImage) => {
    const snippet = `\n\n![${img.caption || img.sceneTitle}](storychat-img://${img.id})\n\n`;
    setEditMarkdown((prev) => prev + snippet);
  };

  const formatLabel = (fmt: string) =>
    WORK_FORMATS.find((f) => f.id === fmt)?.label ?? fmt;

  const renderMarkdownWithBookImages = (markdown: string, isParchment: boolean) => (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      urlTransform={(url) => url}
      components={{
        img: ({ src, alt }) => {
          let resolvedSrc = src || "";
          let caption = alt || "";
          if (resolvedSrc.startsWith("storychat-img://")) {
            const imgId = resolvedSrc.replace("storychat-img://", "").trim();
            const found = imageMap[imgId];
            if (found) {
              resolvedSrc = toAssetUrl(found.filePath) || "";
              if (!caption) caption = found.caption || found.sceneTitle;
            }
          }
          if (!resolvedSrc) return null;
          return (
            <figure className="my-7 text-center">
              <img
                src={resolvedSrc}
                alt={caption}
                className="w-full max-h-[440px] object-cover rounded-lg mx-auto border border-black/10 shadow-md"
              />
              {caption && (
                <figcaption
                  className={`mt-2 text-[12px] ${
                    isParchment ? "text-[#6E6357]" : "text-zinc-500"
                  }`}
                >
                  {caption}
                </figcaption>
              )}
            </figure>
          );
        },
      }}
    >
      {markdown}
    </ReactMarkdown>
  );

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#0F0F11]">
      {/* Left Works List */}
      <aside className="w-[232px] shrink-0 border-r border-white/[0.07] bg-[#121214] flex flex-col">
        <div className="p-3 border-b border-white/[0.06]">
          <button
            onClick={() => setCreatingNew(true)}
            className="w-full h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.13] text-zinc-100 font-medium text-[12px] flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>새 작품으로 엮기</span>
          </button>
        </div>

        <div className="px-3.5 pt-3 pb-1.5 text-[11px] font-medium text-zinc-500">
          완성된 작품 · {works.length}
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
          {works.map((work) => {
            const active = !creatingNew && selectedWorkId === work.id;
            return (
              <div
                key={work.id}
                onClick={() => {
                  setSelectedWorkId(work.id);
                  setCreatingNew(false);
                }}
                className={`group p-2.5 rounded-lg transition cursor-pointer ${
                  active
                    ? "bg-white/[0.09] text-white"
                    : "text-zinc-300 hover:bg-white/[0.04]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium truncate">
                      {work.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      {formatLabel(work.format)}
                    </div>
                    <div className="text-[10px] text-zinc-600 mt-0.5">
                      {new Date(work.updatedAt).toLocaleDateString("ko-KR")}
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void onDeleteWork(work.id);
                    }}
                    title="작품 삭제"
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-zinc-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Studio Content */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {isTransforming ? (
          <div className="flex-1 overflow-y-auto px-6 py-7">
            <div className="max-w-2xl mx-auto">
              <div className="mb-5 p-3.5 rounded-xl bg-[#16161A] border border-white/[0.09] flex items-center gap-3">
                <Loader2 className="w-4 h-4 text-amber-300 animate-spin shrink-0" />
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    지금까지 나눈 이야기를 작품으로 엮고 있어요...
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    대화 흐름을 매끄럽게 다듬고 보관함의 삽화를 알맞은 장면에 배치하는 중이에요.
                  </div>
                </div>
              </div>
              <div className="p-7 rounded-xl bg-[#151518] border border-white/[0.07] font-book text-[15px] text-zinc-200 reader-prose min-h-[220px]">
                {streamingWorkText ? (
                  renderMarkdownWithBookImages(streamingWorkText, false)
                ) : (
                  <p className="text-[13px] text-zinc-500 font-sans">
                    원고를 구성하는 중...
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : creatingNew || !selectedWork ? (
          <div className="flex-1 overflow-y-auto px-6 py-7">
            <form
              onSubmit={handleGenerateWork}
              className="max-w-2xl mx-auto space-y-5"
            >
              <div>
                <h2 className="text-[19px] font-semibold text-zinc-100 tracking-tight">
                  플레이한 이야기를 하나의 작품으로 완성하기
                </h2>
                <p className="text-[12.5px] text-zinc-400 mt-1 leading-relaxed">
                  지금까지 나눈 대화 ({messageCount}개)와 삽화 ({images.length}장)를 바탕으로
                  원하는 장르의 완성된 글을 만들어 드려요.
                </p>
              </div>

              {messageCount === 0 && (
                <div className="p-3.5 rounded-lg bg-amber-950/25 border border-amber-500/25 text-[12px] text-amber-200">
                  아직 진행한 이야기가 없어요. 먼저 <strong>이야기</strong> 탭에서
                  대화를 몇 차례 나눈 뒤 작품으로 엮어 보세요!
                </div>
              )}

              <div>
                <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">
                  작품 제목
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={`${book.title}`}
                  className="w-full h-9 px-3.5 rounded-lg bg-[#151518] border border-white/[0.09] text-[13px] text-zinc-100 focus:outline-none focus:border-zinc-400"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-zinc-300 mb-2">
                  어떤 장르로 만들까요?
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {WORK_FORMATS.map((fmt) => {
                    const active = selectedFormat === fmt.id;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setSelectedFormat(fmt.id)}
                        className={`text-left p-3 rounded-lg border transition cursor-pointer ${
                          active
                            ? "bg-white/[0.1] border-white/[0.28] text-white"
                            : "bg-[#151518] border-white/[0.06] text-zinc-300 hover:border-white/[0.15]"
                        }`}
                      >
                        <div className="text-[13px] font-semibold">{fmt.label}</div>
                        <p className="text-[11px] text-zinc-400 mt-1 leading-snug">
                          {fmt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">
                  추가로 원하는 스타일 (선택)
                </label>
                <textarea
                  rows={2}
                  value={customInstruction}
                  onChange={(e) => setCustomInstruction(e.target.value)}
                  placeholder="예: 1인칭 시점으로 서술하고, 마지막에는 여운이 남는 에필로그를 넣어 주세요."
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#151518] border border-white/[0.09] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400 resize-y leading-relaxed"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {works.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCreatingNew(false)}
                    className="h-9 px-3.5 rounded-lg text-[12px] text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  >
                    기존 작품 보기
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isTransforming || messageCount === 0}
                  className="h-9 px-5 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-35 text-zinc-950 font-semibold text-[13px] flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>작품 완성하기</span>
                </button>
              </div>
            </form>
          </div>
        ) : (
          <>
            {/* Compact Reader / Editor Toolbar */}
            <div className="px-5 h-11 border-b border-white/[0.06] bg-[#121214] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg bg-[#1A1A1E] p-0.5 border border-white/[0.06]">
                  <button
                    onClick={() => setViewMode("reader")}
                    className={`px-2.5 h-6 rounded-md text-[11.5px] font-medium flex items-center gap-1 transition cursor-pointer ${
                      viewMode === "reader"
                        ? "bg-white/[0.12] text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Eye className="w-3 h-3" />
                    <span>읽기</span>
                  </button>
                  <button
                    onClick={() => setViewMode("editor")}
                    className={`px-2.5 h-6 rounded-md text-[11.5px] font-medium flex items-center gap-1 transition cursor-pointer ${
                      viewMode === "editor"
                        ? "bg-white/[0.12] text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>편집</span>
                  </button>
                </div>

                {viewMode === "reader" && (
                  <button
                    onClick={() =>
                      setPaperMode((m) => (m === "parchment" ? "dark" : "parchment"))
                    }
                    className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-[11.5px] text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    {paperMode === "parchment" ? (
                      <>
                        <Moon className="w-3 h-3" />
                        <span>어두운 배경</span>
                      </>
                    ) : (
                      <>
                        <Sun className="w-3 h-3" />
                        <span>종이책 배경</span>
                      </>
                    )}
                  </button>
                )}

                {viewMode === "editor" && (
                  <button
                    onClick={() => void handleSaveEditor()}
                    disabled={savingEdit}
                    className="h-7 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-[11.5px] flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>{savingEdit ? "저장 중..." : "저장"}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void handleExport("html")}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px] text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-amber-300" />
                  <span>전자책으로 저장</span>
                </button>
                <button
                  onClick={() => void handleExport("markdown")}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px] text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-amber-300" />
                  <span>문서+삽화 폴더</span>
                </button>
              </div>
            </div>

            {lastExport && (
              <div className="px-5 py-2 bg-emerald-950/40 border-b border-emerald-500/25 flex items-center justify-between gap-3 text-[12px]">
                <div className="flex items-center gap-2 text-emerald-200 min-w-0">
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    저장 완료: <strong className="font-normal text-emerald-100">{lastExport.filePath}</strong>
                  </span>
                </div>
                <button
                  onClick={() => void onOpenInExplorer(lastExport.filePath)}
                  className="px-2.5 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 text-[11px] text-emerald-100 flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-3 h-3" />
                  <span>폴더 열기</span>
                </button>
              </div>
            )}

            {viewMode === "reader" ? (
              <div
                className={`flex-1 overflow-y-auto px-6 py-8 transition-colors ${
                  paperMode === "parchment" ? "bg-[#ECE5D8]" : "bg-[#0F0F11]"
                }`}
              >
                <article
                  className={`max-w-[700px] mx-auto rounded-xl px-9 py-10 shadow-xl border ${
                    paperMode === "parchment"
                      ? "bg-[#FAF7F0] text-[#221E1A] border-[#E3DAC8] parchment-prose"
                      : "bg-[#151518] text-zinc-100 border-white/[0.07]"
                  }`}
                >
                  <header
                    className={`text-center pb-7 mb-8 border-b ${
                      paperMode === "parchment"
                        ? "border-[#E6DEC9]"
                        : "border-white/[0.08]"
                    }`}
                  >
                    <div
                      className={`text-[11px] tracking-[0.14em] mb-2 font-medium ${
                        paperMode === "parchment"
                          ? "text-[#8F571B]"
                          : "text-amber-300/80"
                      }`}
                    >
                      {book.isAdult ? "[19+] " : ""}
                      {book.genre} · {formatLabel(selectedWork.format)}
                    </div>
                    <h1 className="font-book text-[26px] font-bold leading-snug">
                      {selectedWork.title}
                    </h1>
                    <p
                      className={`text-[12.5px] mt-1.5 ${
                        paperMode === "parchment"
                          ? "text-[#7A6F62]"
                          : "text-zinc-500"
                      }`}
                    >
                      {book.title}
                    </p>
                  </header>

                  <div className="font-book text-[15.5px] reader-prose">
                    {renderMarkdownWithBookImages(
                      selectedWork.contentMarkdown,
                      paperMode === "parchment"
                    )}
                  </div>

                  <footer
                    className={`mt-10 pt-5 border-t text-center text-[11px] flex items-center justify-center gap-1.5 ${
                      paperMode === "parchment"
                        ? "border-[#E6DEC9] text-[#8A7E70]"
                        : "border-white/[0.07] text-zinc-600"
                    }`}
                  >
                    <BookOpen className="w-3 h-3" />
                    <span>StoryChat</span>
                  </footer>
                </article>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col p-5 gap-3 overflow-hidden">
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="h-10 px-3.5 rounded-lg bg-[#151518] border border-white/[0.09] text-[15px] font-semibold text-zinc-100 focus:outline-none focus:border-zinc-400"
                />

                {images.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <span className="text-[11px] text-zinc-500 flex items-center gap-1 shrink-0 mr-1">
                      <ImagePlus className="w-3.5 h-3.5 text-amber-300" />
                      <span>삽화 넣기:</span>
                    </span>
                    {images.map((img) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => insertImageMarkdown(img)}
                        className="px-2.5 py-1 rounded-md bg-[#1A1A1E] hover:bg-white/[0.1] border border-white/[0.07] text-[11px] text-zinc-300 shrink-0 cursor-pointer"
                      >
                        + {img.sceneTitle || "삽화"}
                      </button>
                    ))}
                  </div>
                )}

                <textarea
                  value={editMarkdown}
                  onChange={(e) => setEditMarkdown(e.target.value)}
                  className="flex-1 w-full p-4 rounded-xl bg-[#141417] border border-white/[0.08] text-[13.5px] text-zinc-200 leading-relaxed focus:outline-none focus:border-zinc-400 resize-none"
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
