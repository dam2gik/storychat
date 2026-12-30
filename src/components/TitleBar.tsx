import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowDownCircle,
  Home,
  Image as ImageIcon,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Minus,
  Sparkles,
  X,
} from "lucide-react";
import type { Book, UpdateInfo, WorkspaceTab } from "../types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface TitleBarProps {
  selectedBook: Book | null;
  isImageStudioMode: boolean;
  isVoiceStudioMode: boolean;
  activeTab: WorkspaceTab;
  imageCount: number;
  workCount: number;
  updateInfo: UpdateInfo | null;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenStoryChat: () => void;
  onOpenUpdateModal: () => void;
}

export const TitleBar = React.memo<TitleBarProps>(({
  selectedBook,
  isImageStudioMode,
  isVoiceStudioMode,
  activeTab,
  imageCount,
  workCount,
  updateInfo,
  onSelectTab,
  onOpenStoryChat,
  onOpenUpdateModal,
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
        <button
          type="button"
          onClick={onOpenStoryChat}
          title="내 서재(홈)로 이동"
          className="flex items-center gap-2 shrink-0 pr-2 hover:opacity-90 transition cursor-pointer"
        >
          <img
            src="/app-icon.png"
            alt="StoryChat"
            draggable={false}
            className="w-6 h-6 rounded-md object-cover shadow-sm"
          />
          <span className="text-[13px] font-semibold tracking-tight text-zinc-100">
            StoryChat
          </span>
        </button>

        {isImageStudioMode || isVoiceStudioMode ? (
          <>
            <span className="text-zinc-700 text-xs">/</span>
            <button
              type="button"
              onClick={onOpenStoryChat}
              title="내 서재(홈)로 나가기"
              className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[12px] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
              <span>서재</span>
            </button>
            <span className="text-zinc-700 text-xs">/</span>
            <span
              data-tauri-drag-region
              className={
                isVoiceStudioMode
                  ? "text-[13px] font-medium text-emerald-200 truncate"
                  : "text-[13px] font-medium text-amber-200 truncate"
              }
            >
              {isVoiceStudioMode ? "AI 음성 스튜디오" : "이미지 스튜디오"}
            </span>
          </>
        ) : selectedBook ? (
          <>
            <span className="text-zinc-700 text-xs">/</span>
            <button
              type="button"
              onClick={onOpenStoryChat}
              title="내 서재(홈)로 나가기"
              className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[12px] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
              <span>서재</span>
            </button>
            <span className="text-zinc-700 text-xs">/</span>
            <div
              data-tauri-drag-region
              className="flex items-center gap-2 min-w-0"
            >
              {selectedBook.isAdult && (
                <Badge variant="rose-solid" className="h-4 px-1.5 text-[9px] shrink-0">
                  19
                </Badge>
              )}
              <span
                data-tauri-drag-region
                className="text-[13px] font-medium text-zinc-200 truncate"
              >
                {selectedBook.title}
              </span>
              <Badge
                variant="secondary"
                className="hidden md:inline-flex shrink-0"
              >
                {selectedBook.genre}
              </Badge>
            </div>
          </>
        ) : (
          <>
            <span className="text-zinc-700 text-xs">/</span>
            <span
              data-tauri-drag-region
              className="text-[12.5px] font-medium text-zinc-400 truncate"
            >
              내 서재
            </span>
          </>
        )}
      </div>

      {/* Center: Compact Workspace Tabs */}
      {!isImageStudioMode && !isVoiceStudioMode && selectedBook && (
        <Tabs
          value={activeTab}
          onValueChange={(val) => onSelectTab(val as WorkspaceTab)}
          className="shrink-0"
        >
          <TabsList>
            <TabsTrigger value="chat">
              <MessageSquareText className="w-3.5 h-3.5" />
              <span>이야기</span>
            </TabsTrigger>
            <TabsTrigger value="library">
              <ImageIcon className="w-3.5 h-3.5" />
              <span>이미지 보관함</span>
              {imageCount > 0 && (
                <span className="text-[10px] text-zinc-400 font-normal">
                  {imageCount}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="studio">
              <Sparkles className="w-3.5 h-3.5" />
              <span>작품 만들기</span>
              {workCount > 0 && (
                <span className="text-[10px] text-zinc-400 font-normal">
                  {workCount}
                </span>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      )}

      {/* Right: Update Pill & Custom Windows Controls */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-end gap-2 flex-1 h-full"
      >
        {updateInfo?.hasUpdate && (
          <Button
            size="xs"
            variant="amber"
            onClick={onOpenUpdateModal}
            className="rounded-full px-2.5"
          >
            <ArrowDownCircle className="w-3 h-3" />
            <span>업데이트 v{updateInfo.latestVersion}</span>
          </Button>
        )}
        <div className="flex items-center h-full">
          <button
            type="button"
            onClick={handleMinimize}
            title="최소화"
            className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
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
            type="button"
            onClick={handleClose}
            title="시스템 트레이로 숨기기 (백그라운드 작업 유지)"
            className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-rose-600 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
});
