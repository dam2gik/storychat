import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  BookOpen,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  MessageCircle,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wallpaper,
  Wand2,
  X,
} from "lucide-react";
import type { Book, LibraryImage, Message } from "../types";
import { toAssetUrl } from "../api";
import { parseStorySegments, speakerPalette } from "../utils/storyParser";

interface ChatStageProps {
  book: Book;
  messages: Message[];
  images: LibraryImage[];
  isStreamingChat: boolean;
  streamingText: string;
  isRefreshingChoices: boolean;
  generatingImageMsgIds: Record<string, string>;
  blurAdultMedia: boolean;
  useImageBackground: boolean;
  pinnedBackgroundImageId: string | null;
  onToggleImageBackground: (next: boolean) => void;
  onPinBackgroundImage: (imageId: string | null) => void;
  onStartOpening: () => Promise<void>;
  onSendMessage: (content: string) => Promise<void>;
  onRefreshChoices: (messageId: string) => Promise<void>;
  onRegenerateLastTurn: () => Promise<void>;
  onGenerateImageForMessage: (message: Message, customPrompt?: string) => Promise<void>;
  onResetChat: () => Promise<void>;
  onToggleAutoImage: (next: boolean) => Promise<void>;
  onToggleIsAdult: (next: boolean) => Promise<void>;
  onEditBook: () => void;
  onSelectImagePreview: (img: LibraryImage) => void;
  onGoToStudio: () => void;
}

const StorySceneContent: React.FC<{
  content: string;
  overBackground: boolean;
}> = ({ content, overBackground }) => {
  const segments = useMemo(() => parseStorySegments(content), [content]);

  return (
    <div className="space-y-3.5">
      {segments.map((seg, idx) => {
        if (seg.type === "narration") {
          return (
            <div
              key={idx}
              className={`px-1 text-[13.5px] leading-[1.82] chat-prose ${
                overBackground ? "text-zinc-200" : "text-zinc-400"
              }`}
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{seg.text}</ReactMarkdown>
            </div>
          );
        }

        const palette = speakerPalette(seg.speaker);
        const initial = seg.speaker ? seg.speaker.charAt(0) : "";

        return (
          <div key={idx} className="flex items-start gap-2.5 max-w-[88%]">
            {/* Speaker Avatar Badge */}
            <div
              className={`w-7 h-7 rounded-full border flex items-center justify-center shrink-0 mt-0.5 text-[11px] font-semibold ${palette.avatar}`}
            >
              {initial || <MessageCircle className="w-3.5 h-3.5" />}
            </div>

            {/* Speech Bubble */}
            <div className="min-w-0">
              {seg.speaker && (
                <div className={`text-[11px] font-semibold mb-1 ml-1 ${palette.name}`}>
                  {seg.speaker}
                </div>
              )}
              <div
                className={`relative px-4 py-2.5 rounded-2xl rounded-tl-[4px] border text-[14px] leading-[1.68] shadow-sm ${
                  overBackground
                    ? "bg-black/75 border-white/[0.14] text-white"
                    : "bg-[#1C1D22] border-white/[0.09] text-zinc-100"
                }`}
              >
                <span className="whitespace-pre-wrap break-keep">“{seg.text}”</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const ChatStage: React.FC<ChatStageProps> = ({
  book,
  messages,
  images,
  isStreamingChat,
  streamingText,
  isRefreshingChoices,
  generatingImageMsgIds,
  blurAdultMedia,
  useImageBackground,
  pinnedBackgroundImageId,
  onToggleImageBackground,
  onPinBackgroundImage,
  onStartOpening,
  onSendMessage,
  onRefreshChoices,
  onRegenerateLastTurn,
  onGenerateImageForMessage,
  onResetChat,
  onToggleAutoImage,
  onToggleIsAdult,
  onEditBook,
  onSelectImagePreview,
  onGoToStudio,
}) => {
  const [input, setInput] = useState("");
  const [showInfoPanel, setShowInfoPanel] = useState(true);
  const [promptEditMsgId, setPromptEditMsgId] = useState<string | null>(null);
  const [customPromptDraft, setCustomPromptDraft] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  const imagesByMessage = useMemo(() => {
    const map: Record<string, LibraryImage[]> = {};
    for (const img of images) {
      if (img.messageId) {
        if (!map[img.messageId]) map[img.messageId] = [];
        map[img.messageId].push(img);
      }
    }
    return map;
  }, [images]);

  const latestAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return messages[i].id;
    }
    return null;
  }, [messages]);

  const activeBackgroundImage = useMemo(() => {
    if (!useImageBackground || images.length === 0) return null;
    if (pinnedBackgroundImageId) {
      const found = images.find((i) => i.id === pinnedBackgroundImageId);
      if (found) return found;
    }
    return images[0];
  }, [useImageBackground, images, pinnedBackgroundImageId]);

  const activeBackgroundUrl = toAssetUrl(activeBackgroundImage?.filePath);
  const hasActiveBg = Boolean(useImageBackground && activeBackgroundUrl);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streamingText, Object.keys(generatingImageMsgIds).length]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = input.trim();
    if (!text || isStreamingChat) return;
    setInput("");
    await onSendMessage(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const openCustomPromptEditor = (msg: Message) => {
    setPromptEditMsgId(msg.id);
    setCustomPromptDraft(
      msg.imagePrompt ||
        `${msg.sceneTitle || book.title} — ${msg.content.slice(0, 180)}`
    );
  };

  const submitCustomPrompt = async (msg: Message) => {
    const p = customPromptDraft.trim();
    if (!p) return;
    setPromptEditMsgId(null);
    await onGenerateImageForMessage(msg, p);
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#0F0F11]">
      {/* Main Story Stage Column */}
      <div className="relative flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Optional Full-Bleed Scene Background Image */}
        {hasActiveBg && activeBackgroundUrl && (
          <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
            <img
              src={activeBackgroundUrl}
              alt=""
              className={`w-full h-full object-cover transition-all duration-700 ${
                book.isAdult && blurAdultMedia
                  ? "blur-2xl scale-110 brightness-75"
                  : "scale-[1.02] brightness-90"
              }`}
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/35 to-black/65" />
          </div>
        )}

        {/* Minimal Utility Strip */}
        <div
          className={`relative z-10 h-9 px-5 border-b border-white/[0.06] flex items-center justify-between gap-3 shrink-0 ${
            hasActiveBg ? "bg-black/55 backdrop-blur-md" : ""
          }`}
        >
          <p className="text-[12px] text-zinc-300 truncate">
            {book.subtitle || book.concept}
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => onToggleImageBackground(!useImageBackground)}
              title="생성된 삽화를 채팅 배경으로 사용"
              className={`h-6 px-2 rounded-md border text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
                useImageBackground
                  ? "bg-white/[0.15] border-white/[0.28] text-white"
                  : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Wallpaper className="w-3 h-3" />
              <span>배경 {useImageBackground ? "ON" : "OFF"}</span>
            </button>
            {messages.length >= 2 && (
              <button
                onClick={onGoToStudio}
                className="h-6 px-2.5 rounded-md bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/30 text-[11px] font-medium text-amber-200 flex items-center gap-1 transition cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                <span>작품으로 엮기</span>
              </button>
            )}
            <button
              onClick={() => setShowInfoPanel((v) => !v)}
              title={showInfoPanel ? "이야기 설정 닫기" : "이야기 설정 열기"}
              className="p-1 rounded-md text-zinc-300 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
            >
              {showInfoPanel ? (
                <PanelRightClose className="w-3.5 h-3.5" />
              ) : (
                <PanelRightOpen className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Story Stage */}
        <div className="relative z-10 flex-1 overflow-y-auto px-5 py-6">
          <div className="max-w-[700px] mx-auto space-y-6">
            {/* Empty State */}
            {messages.length === 0 && !isStreamingChat && (
              <div className="my-10 p-7 rounded-2xl bg-[#151518] border border-white/[0.07] text-center">
                <div className="w-10 h-10 rounded-xl bg-amber-400/12 border border-amber-400/25 flex items-center justify-center mx-auto mb-3.5">
                  <BookOpen className="w-5 h-5 text-amber-300" />
                </div>
                <h2 className="text-[20px] font-semibold text-zinc-100 tracking-tight">
                  {book.title}
                </h2>
                {book.subtitle && (
                  <p className="text-[13px] text-zinc-400 mt-1">{book.subtitle}</p>
                )}
                <p className="text-[13px] text-zinc-300 leading-relaxed max-w-lg mx-auto mt-4 p-3.5 rounded-xl bg-[#101012] border border-white/[0.05] text-left">
                  {book.concept}
                </p>

                <div className="mt-5 flex items-center justify-center gap-2">
                  <button
                    onClick={onStartOpening}
                    disabled={isStreamingChat}
                    className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-[13px] flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>첫 장면 시작하기</span>
                  </button>
                  <button
                    onClick={onEditBook}
                    className="h-9 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 text-[12px] font-medium flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>설정 수정</span>
                  </button>
                </div>
                <p className="text-[11px] text-zinc-500 mt-3.5">
                  아래 입력창에 주인공의 첫 대사나 행동을 바로 입력하셔도 좋아요.
                </p>
              </div>
            )}

            {/* Story Scene Feed */}
            {messages.map((msg) => {
              if (msg.role === "system") {
                return (
                  <div key={msg.id} className="flex items-center justify-center gap-3 py-1">
                    <div
                      className={`h-px flex-1 ${
                        hasActiveBg ? "bg-white/20" : "bg-white/[0.06]"
                      }`}
                    />
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-full ${
                        hasActiveBg
                          ? "bg-black/60 text-zinc-200 backdrop-blur-sm"
                          : "text-zinc-500"
                      }`}
                    >
                      {msg.content}
                    </span>
                    <div
                      className={`h-px flex-1 ${
                        hasActiveBg ? "bg-white/20" : "bg-white/[0.06]"
                      }`}
                    />
                  </div>
                );
              }

              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex flex-col items-end">
                    <span
                      className={`text-[10px] mb-1 mr-1 ${
                        hasActiveBg
                          ? "text-zinc-200 drop-shadow"
                          : "text-zinc-500"
                      }`}
                    >
                      나
                    </span>
                    <div
                      className={`max-w-[78%] px-4 py-2.5 rounded-2xl rounded-tr-[4px] border text-[13.5px] leading-relaxed whitespace-pre-wrap shadow-md ${
                        hasActiveBg
                          ? "bg-black/72 backdrop-blur-md border-amber-400/35 text-amber-50"
                          : "bg-[#2B2620] border-amber-400/20 text-[#F7F1E8]"
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                );
              }

              const attachedImages = imagesByMessage[msg.id] || [];
              const imgStatus = generatingImageMsgIds[msg.id];
              const isLatest = msg.id === latestAssistantId;

              return (
                <section key={msg.id} className="space-y-3.5">
                  {/* Text & Dialogue Region (Semi-transparent black backdrop when background image is active) */}
                  <div
                    className={
                      hasActiveBg
                        ? "rounded-2xl bg-black/68 backdrop-blur-md border border-white/[0.12] px-5 py-4 space-y-3.5 shadow-xl"
                        : "space-y-3.5"
                    }
                  >
                    {/* Subtle Scene Header Divider */}
                    <div
                      className={`flex items-center justify-between gap-2 ${
                        hasActiveBg
                          ? "pb-2 border-b border-white/[0.08]"
                          : "pt-1 border-t border-white/[0.06]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[11.5px] font-semibold truncate ${
                            hasActiveBg ? "text-zinc-100" : "text-zinc-300"
                          }`}
                        >
                          {msg.sceneTitle || `${msg.turnIndex}번째 장면`}
                        </span>
                        {msg.mood && (
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.08] text-[10px] text-zinc-300 shrink-0">
                            {msg.mood}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          disabled={Boolean(imgStatus)}
                          onClick={() => void onGenerateImageForMessage(msg)}
                          className="h-6 px-2 rounded-md hover:bg-white/[0.09] disabled:opacity-40 text-[11px] text-zinc-300 hover:text-white flex items-center gap-1 transition cursor-pointer"
                        >
                          <ImagePlus className="w-3 h-3 text-amber-300" />
                          <span>{attachedImages.length > 0 ? "삽화 다시" : "삽화 그리기"}</span>
                        </button>
                        <button
                          disabled={Boolean(imgStatus)}
                          onClick={() => openCustomPromptEditor(msg)}
                          className="h-6 px-2 rounded-md hover:bg-white/[0.09] text-[11px] text-zinc-400 hover:text-zinc-100 transition cursor-pointer"
                        >
                          설명 수정
                        </button>
                        {isLatest && !isStreamingChat && (
                          <button
                            onClick={() => void onRegenerateLastTurn()}
                            title="이 장면 새롭게 다시 쓰기"
                            className="h-6 px-2 rounded-md hover:bg-white/[0.09] text-[11px] text-zinc-400 hover:text-zinc-100 flex items-center gap-1 transition cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>다시 쓰기</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Narration on the Floor + Dialogue in Speech Bubbles */}
                    <StorySceneContent content={msg.content} overBackground={hasActiveBg} />
                  </div>

                  {/* Scene Illustrations placed BELOW the scene text */}
                  {(attachedImages.length > 0 || imgStatus) && (
                    <div className="space-y-2">
                      {attachedImages.map((img) => {
                        const url = toAssetUrl(img.filePath);
                        if (!url) return null;
                        const isActiveBgImg =
                          useImageBackground && activeBackgroundImage?.id === img.id;
                        return (
                          <figure
                            key={img.id}
                            onClick={() => onSelectImagePreview(img)}
                            className="group relative rounded-xl overflow-hidden border border-white/[0.1] bg-black/70 cursor-pointer shadow-lg"
                          >
                            <img
                              src={url}
                              alt={img.caption}
                              className={`w-full max-h-[380px] object-cover transition duration-300 ${
                                book.isAdult && blurAdultMedia
                                  ? "blur-xl group-hover:blur-none"
                                  : ""
                              }`}
                            />
                            <figcaption className="px-3 py-1.5 bg-black/80 backdrop-blur-sm border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-zinc-200 truncate">
                                {img.caption || img.sceneTitle}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onPinBackgroundImage(img.id);
                                    onToggleImageBackground(true);
                                  }}
                                  className={`px-2 py-0.5 rounded text-[10.5px] flex items-center gap-1 transition cursor-pointer ${
                                    isActiveBgImg
                                      ? "bg-amber-400/20 text-amber-200"
                                      : "bg-white/[0.08] hover:bg-white/[0.16] text-zinc-200"
                                  }`}
                                >
                                  <Wallpaper className="w-3 h-3" />
                                  <span>{isActiveBgImg ? "배경 적용됨" : "배경으로 쓰기"}</span>
                                </button>
                                <span className="text-zinc-500">보관함 저장됨</span>
                              </div>
                            </figcaption>
                          </figure>
                        );
                      })}

                      {imgStatus && (
                        <div className="rounded-xl border border-white/[0.1] bg-black/65 backdrop-blur-md px-4 py-3.5 atelier-shimmer flex items-center gap-2.5">
                          <Loader2 className="w-4 h-4 text-amber-300 animate-spin shrink-0" />
                          <span className="text-[12px] text-zinc-200">{imgStatus}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Custom Illustration Prompt Drawer */}
                  {promptEditMsgId === msg.id && (
                    <div className="p-3 rounded-xl bg-black/80 backdrop-blur-md border border-white/[0.14] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-zinc-200">
                          그림 설명 수정하기
                        </span>
                        <button
                          onClick={() => setPromptEditMsgId(null)}
                          className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={customPromptDraft}
                        onChange={(e) => setCustomPromptDraft(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-md bg-[#101012] border border-white/[0.1] text-[12px] text-zinc-200 focus:outline-none focus:border-zinc-400 resize-y"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          onClick={() => setPromptEditMsgId(null)}
                          className="px-2.5 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        >
                          취소
                        </button>
                        <button
                          onClick={() => void submitCustomPrompt(msg)}
                          className="px-3 py-1 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-[11px] cursor-pointer"
                        >
                          이 설명으로 그리기
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Suggested Next Actions + Refresh Choices */}
                  {isLatest && !isStreamingChat && (
                    <div
                      className={
                        hasActiveBg
                          ? "rounded-xl bg-black/65 backdrop-blur-md border border-white/[0.1] p-3"
                          : "pt-2"
                      }
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span
                          className={`text-[11px] ${
                            hasActiveBg ? "text-zinc-300" : "text-zinc-500"
                          }`}
                        >
                          다음 행동 추천
                        </span>
                        <button
                          disabled={isRefreshingChoices}
                          onClick={() => void onRefreshChoices(msg.id)}
                          className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.14] disabled:opacity-45 border border-white/[0.09] text-[11px] text-zinc-200 flex items-center gap-1 transition cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${isRefreshingChoices ? "animate-spin" : ""}`}
                          />
                          <span>{isRefreshingChoices ? "새 추천 만드는 중..." : "추천 다시하기"}</span>
                        </button>
                      </div>

                      {msg.choices.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.choices.map((choice, idx) => (
                            <button
                              key={idx}
                              disabled={isRefreshingChoices}
                              onClick={() => void onSendMessage(choice)}
                              className={`px-3 py-1.5 rounded-lg disabled:opacity-50 border text-[12px] text-left transition cursor-pointer ${
                                hasActiveBg
                                  ? "bg-black/65 hover:bg-white/[0.16] border-white/[0.14] text-zinc-100"
                                  : "bg-[#17171B] hover:bg-white/[0.1] border-white/[0.08] text-zinc-200"
                              }`}
                            >
                              {choice}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })}

            {/* Live Streaming Scene */}
            {isStreamingChat && (
              <section
                className={
                  hasActiveBg
                    ? "rounded-2xl bg-black/68 backdrop-blur-md border border-white/[0.12] px-5 py-4 space-y-3 shadow-xl"
                    : "space-y-3 pt-2 border-t border-white/[0.08]"
                }
              >
                <div className="flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 text-amber-300 animate-spin" />
                  <span className="text-[11.5px] text-zinc-300">
                    다음 장면을 쓰고 있어요...
                  </span>
                </div>
                {streamingText ? (
                  <StorySceneContent content={streamingText} overBackground={hasActiveBg} />
                ) : (
                  <p className="text-[13px] text-zinc-400 px-1">
                    이야기를 구상하는 중...
                  </p>
                )}
              </section>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Sleek Composer */}
        <form
          onSubmit={handleSubmit}
          className={`relative z-10 px-5 py-3 border-t border-white/[0.08] ${
            hasActiveBg ? "bg-black/72 backdrop-blur-md" : "bg-[#121214]"
          }`}
        >
          <div className="max-w-[700px] mx-auto flex items-end gap-2 bg-[#1A1A1E] border border-white/[0.09] focus-within:border-white/[0.22] rounded-xl px-3 py-2 transition">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isStreamingChat}
              placeholder="다음 대사나 행동을 입력하세요... (Enter 전송, Shift+Enter 줄바꿈)"
              className="flex-1 bg-transparent py-1 text-[13.5px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none resize-none max-h-32 leading-relaxed"
            />
            <button
              type="submit"
              disabled={isStreamingChat || !input.trim()}
              className="w-8 h-8 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-30 text-zinc-950 flex items-center justify-center transition shrink-0 cursor-pointer"
              title="보내기"
            >
              {isStreamingChat ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowUp className="w-4 h-4 stroke-[2.2]" />
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Collapsible Right Story Settings Panel */}
      {showInfoPanel && (
        <aside className="w-[264px] shrink-0 border-l border-white/[0.07] bg-[#121214] overflow-y-auto p-3.5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold text-zinc-400">이야기 설정</h3>
            <button
              onClick={onEditBook}
              className="text-[11px] text-zinc-400 hover:text-zinc-100 flex items-center gap-1 cursor-pointer"
            >
              <Pencil className="w-3 h-3" />
              <span>수정</span>
            </button>
          </div>

          <div className="space-y-2.5 text-[12px]">
            <div className="p-3 rounded-lg bg-[#18181C] border border-white/[0.06]">
              <div className="text-[10px] text-zinc-500 mb-1">세계관 & 컨셉</div>
              <p className="text-zinc-300 leading-relaxed whitespace-pre-wrap">
                {book.concept}
              </p>
            </div>

            {book.characters && (
              <div className="p-3 rounded-lg bg-[#18181C] border border-white/[0.06]">
                <div className="text-[10px] text-zinc-500 mb-1">등장인물</div>
                <p className="text-zinc-300 leading-relaxed whitespace-pre-wrap">
                  {book.characters}
                </p>
              </div>
            )}

            <label className="flex items-center justify-between p-2.5 rounded-lg bg-[#18181C] border border-white/[0.06] cursor-pointer">
              <div>
                <div className="text-[12px] font-medium text-zinc-200">
                  자동 삽화 그리기
                </div>
                <div className="text-[10px] text-zinc-500">장면 전환 시 자동 생성</div>
              </div>
              <input
                type="checkbox"
                checked={book.autoImage}
                onChange={(e) => void onToggleAutoImage(e.target.checked)}
                className="w-3.5 h-3.5 accent-amber-400 cursor-pointer"
              />
            </label>

            <label
              className={`flex items-center justify-between p-2.5 rounded-lg border transition cursor-pointer ${
                useImageBackground
                  ? "bg-amber-500/12 border-amber-400/35"
                  : "bg-[#18181C] border-white/[0.06]"
              }`}
            >
              <div className="flex items-center gap-2">
                <ImageIcon className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <div>
                  <div className="text-[12px] font-medium text-zinc-200">
                    삽화를 배경으로 사용
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    반투명 검은 텍스트 영역으로 가독성 유지
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={useImageBackground}
                onChange={(e) => onToggleImageBackground(e.target.checked)}
                className="w-3.5 h-3.5 accent-amber-400 cursor-pointer"
              />
            </label>

            {useImageBackground && pinnedBackgroundImageId && (
              <button
                type="button"
                onClick={() => onPinBackgroundImage(null)}
                className="w-full py-1.5 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] text-[10.5px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
              >
                고정 배경 해제 (최신 장면 삽화 자동 따라가기)
              </button>
            )}

            <label
              className={`flex items-center justify-between p-2.5 rounded-lg border transition cursor-pointer ${
                book.isAdult
                  ? "bg-rose-950/35 border-rose-500/35"
                  : "bg-[#18181C] border-white/[0.06]"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-rose-600 text-[9px] font-bold text-white shrink-0">
                  19
                </span>
                <div>
                  <div className="text-[12px] font-medium text-zinc-200">
                    19+ 성인 콘텐츠
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    강렬한 서사·삽화 연출 및 가림 보호
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={book.isAdult}
                onChange={(e) => void onToggleIsAdult(e.target.checked)}
                className="w-3.5 h-3.5 accent-rose-500 cursor-pointer"
              />
            </label>
          </div>

          {/* Recent Illustrations */}
          <div>
            <div className="text-[11px] font-medium text-zinc-500 mb-2">
              최근 삽화 ({images.length})
            </div>
            {images.length === 0 ? (
              <div className="p-3.5 rounded-lg border border-dashed border-white/[0.07] text-center text-[11px] text-zinc-500">
                장면이 전개되면 삽화가 여기에 모여요.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {images.slice(0, 6).map((img) => {
                  const url = toAssetUrl(img.filePath);
                  if (!url) return null;
                  return (
                    <button
                      key={img.id}
                      onClick={() => onSelectImagePreview(img)}
                      className="group relative aspect-[4/3] rounded-md overflow-hidden border border-white/[0.08] hover:border-white/[0.25] transition cursor-pointer"
                    >
                      <img
                        src={url}
                        alt={img.caption}
                        className={`w-full h-full object-cover transition duration-300 ${
                          book.isAdult && blurAdultMedia
                            ? "blur-md group-hover:blur-none"
                            : ""
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {messages.length > 0 && (
            <div className="pt-2 border-t border-white/[0.06]">
              <button
                onClick={onResetChat}
                className="w-full py-2 px-3 rounded-lg bg-white/[0.03] hover:bg-rose-950/35 border border-white/[0.06] hover:border-rose-500/30 text-[11px] text-zinc-400 hover:text-rose-300 flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>이야기 처음부터 다시 시작</span>
              </button>
            </div>
          )}
        </aside>
      )}
    </div>
  );
};
