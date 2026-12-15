import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BookOpen,
  Image as ImageIcon,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Minus,
  Sparkles,
  X,
} from "lucide-react";
import type { Book, WorkspaceTab } from "../types";

interface TitleBarProps {
  selectedBook: Book | null;
  activeTab: WorkspaceTab;
  imageCount: number;
  workCount: number;
  onSelectTab: (tab: WorkspaceTab) => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  selectedBook,
  activeTab,
  imageCount,
  workCount,
  onSelectTab,
}) => {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;

    void win
      .isMaximized()
      .then(setIsMaximized)
      .catch(() => {});

    void win
      .onResized(() => {
        void win
          .isMaximized()
          .then(setIsMaximized)
          .catch(() => {});
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, []);

  const handleMinimize = () => {
    void getCurrentWindow().minimize();
  };

  const handleToggleMaximize = () => {
    void getCurrentWindow().toggleMaximize();
  };

  const handleClose = () => {
    void getCurrentWindow().close();
  };

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={handleToggleMaximize}
      className="h-11 shrink-0 bg-[#121214] border-b border-white/[0.07] flex items-center justify-between select-none z-30"
    >
      {/* Left: Brand & Active Book */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2.5 pl-3.5 min-w-0 flex-1"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 shrink-0 pr-2"
        >
          <div className="w-6 h-6 rounded-md bg-amber-400/15 border border-amber-400/30 flex items-center justify-center">
            <BookOpen className="w-3.5 h-3.5 text-amber-300" />
          </div>
          <span
            data-tauri-drag-region
            className="text-[13px] font-semibold tracking-tight text-zinc-100"
          >
            StoryChat
          </span>
        </div>

        {selectedBook && (
          <>
            <span className="text-zinc-700 text-xs">/</span>
            <div
              data-tauri-drag-region
              className="flex items-center gap-2 min-w-0"
            >
              {selectedBook.isAdult && (
                <span className="inline-flex items-center justify-center px-1.5 h-4 rounded bg-rose-600 text-[9px] font-bold text-white shrink-0">
                  19
                </span>
              )}
              <span
                data-tauri-drag-region
                className="text-[13px] font-medium text-zinc-200 truncate"
              >
                {selectedBook.title}
              </span>
              <span className="hidden md:inline-flex px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400 shrink-0">
                {selectedBook.genre}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Center: Compact Workspace Tabs */}
      {selectedBook && (
        <nav className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#1A1A1E] border border-white/[0.06] shrink-0">
          <button
            onClick={() => onSelectTab("chat")}
            className={`px-3 h-7 rounded-md text-[12px] font-medium flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "chat"
                ? "bg-white/[0.11] text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            <span>이야기</span>
          </button>
          <button
            onClick={() => onSelectTab("library")}
            className={`px-3 h-7 rounded-md text-[12px] font-medium flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "library"
                ? "bg-white/[0.11] text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>삽화 보관함</span>
            {imageCount > 0 && (
              <span className="text-[10px] text-zinc-400 font-normal">
                {imageCount}
              </span>
            )}
          </button>
          <button
            onClick={() => onSelectTab("studio")}
            className={`px-3 h-7 rounded-md text-[12px] font-medium flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "studio"
                ? "bg-white/[0.11] text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>작품 만들기</span>
            {workCount > 0 && (
              <span className="text-[10px] text-zinc-400 font-normal">
                {workCount}
              </span>
            )}
          </button>
        </nav>
      )}

      {/* Right: Custom Windows Controls */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-end flex-1 h-full"
      >
        <div className="flex items-center h-full">
          <button
            onClick={handleMinimize}
            title="최소화"
            className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleToggleMaximize}
            title={isMaximized ? "이전 크기로" : "최대화"}
            className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
          >
            {isMaximized ? (
              <Minimize2 className="w-3 h-3" />
            ) : (
              <Maximize2 className="w-3 h-3" />
            )}
          </button>
          <button
            onClick={handleClose}
            title="닫기"
            className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-rose-600 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
