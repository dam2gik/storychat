import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, BookOpen, Plus, X } from "lucide-react";
import { api } from "./api";
import { BookModal } from "./components/BookModal";
import { ChatStage } from "./components/ChatStage";
import { ConfirmDialog, type ConfirmDialogState } from "./components/ConfirmDialog";
import { ImageLibrary } from "./components/ImageLibrary";
import { ImageStudio } from "./components/ImageStudio";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { UpdateModal } from "./components/UpdateModal";
import { WorkStudio } from "./components/WorkStudio";
import { Button } from "@/components/ui/button";
import type {
  AgyStatus,
  AppSettings,
  Book,
  CharacterProfile,
  CreateBookInput,
  GenerateStudioImageInput,
  LibraryImage,
  Message,
  SaveSettingsInput,
  StudioImage,
  UpdateBookInput,
  UpdateInfo,
  UpdateProgressPayload,
  UpsertCharacterInput,
  Work,
  WorkFormat,
  WorkspaceTab,
} from "./types";

export const App: React.FC = () => {
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const selectedBookIdRef = useRef<string | null>(null);
  selectedBookIdRef.current = selectedBookId;
  const [isImageStudioMode, setIsImageStudioMode] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("chat");

  const [messages, setMessages] = useState<Message[]>([]);
  const [images, setImages] = useState<LibraryImage[]>([]);
  const [works, setWorks] = useState<Work[]>([]);
  const [characters, setCharacters] = useState<CharacterProfile[]>([]);
  const [generatingCharIds, setGeneratingCharIds] = useState<Record<string, boolean>>({});

  const [studioImages, setStudioImages] = useState<StudioImage[]>([]);
  const [isGeneratingStudioImg, setIsGeneratingStudioImg] = useState(false);
  const [studioImgProgress, setStudioImgProgress] = useState("");

  const [agyStatus, setAgyStatus] = useState<AgyStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressPayload | null>(null);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewImage, setPreviewImage] = useState<LibraryImage | null>(null);
  const [blurMedia, setBlurMedia] = useState<boolean>(() => {
    try {
      return localStorage.getItem("storychat_blur_media") === "1";
    } catch {
      return false;
    }
  });
  const [useImageBackground, setUseImageBackground] = useState<boolean>(() => {
    try {
      return localStorage.getItem("storychat_use_img_bg") === "1";
    } catch {
      return false;
    }
  });
  const [pinnedBgByBook, setPinnedBgByBook] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem("storychat_pinned_bg");
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [isStreamingChat, setIsStreamingChat] = useState(false);
  const [streamingChatText, setStreamingChatText] = useState("");
  const [isRefreshingChoices, setIsRefreshingChoices] = useState(false);
  const [generatingImageMsgIds, setGeneratingImageMsgIds] = useState<Record<string, string>>({});
  const [isGeneratingStandaloneImg, setIsGeneratingStandaloneImg] = useState(false);

  const [isTransformingWork, setIsTransformingWork] = useState(false);
  const [streamingWorkText, setStreamingWorkText] = useState("");

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null);
  const confirmResolverRef = useRef<((ok: boolean) => void) | null>(null);

  const askConfirm = useCallback((opts: ConfirmDialogState): Promise<boolean> => {
    return new Promise((resolve) => {
      confirmResolverRef.current = resolve;
      setConfirmState(opts);
    });
  }, []);

  const resolveConfirm = useCallback((ok: boolean) => {
    const fn = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmState(null);
    fn?.(ok);
  }, []);

  const selectedBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) ?? null,
    [books, selectedBookId]
  );

  const reportError = useCallback((err: unknown) => {
    const msg =
      typeof err === "string"
        ? err
        : err instanceof Error
        ? err.message
        : "잠시 문제가 발생했어요. 다시 시도해 주세요.";
    setErrorBanner(msg);
  }, []);

  const refreshBooks = useCallback(async () => {
    try {
      const list = await api.listBooks();
      setBooks(list);
      setSelectedBookId((prev) => {
        if (prev && list.some((b) => b.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (e) {
      reportError(e);
    }
  }, [reportError]);

  const refreshBookData = useCallback(
    async (bookId: string) => {
      try {
        const [msgs, imgs, wrks, chars] = await Promise.all([
          api.listMessages(bookId),
          api.listImages(bookId),
          api.listWorks(bookId),
          api.listCharacters(bookId),
        ]);
        setMessages(msgs);
        setImages(imgs);
        setWorks(wrks);
        setCharacters(chars);
      } catch (e) {
        reportError(e);
      }
    },
    [reportError]
  );

  const recheckAgy = useCallback(async () => {
    try {
      const status = await api.checkAgyStatus();
      setAgyStatus(status);
    } catch {
      setAgyStatus({
        available: false,
        agyPath: "agy",
        message: "연결 상태를 확인해 주세요.",
      });
    }
  }, []);

  const checkForUpdates = useCallback(async (openIfFound = false) => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const info = await api.checkForUpdates();
      setUpdateInfo(info);
      if (openIfFound && info.hasUpdate) {
        setUpdateModalOpen(true);
      }
    } catch (e) {
      if (openIfFound) {
        reportError(e);
      }
    } finally {
      setCheckingUpdate(false);
    }
  }, [reportError]);

  const handleInstallUpdate = async () => {
    if (!updateInfo?.assetDownloadUrl || !updateInfo.assetName || isInstallingUpdate) {
      return;
    }
    setIsInstallingUpdate(true);
    setUpdateError(null);
    setUpdateProgress({
      status: "downloading",
      downloadedBytes: 0,
      totalBytes: updateInfo.assetSize,
      percent: 0,
      detail: "새 버전 설치 파일을 내려받고 있어요...",
    });
    try {
      await api.downloadAndInstallUpdate(
        updateInfo.assetDownloadUrl,
        updateInfo.assetName
      );
    } catch (e) {
      setUpdateError(
        typeof e === "string"
          ? e
          : "업데이트를 진행하지 못했어요. 잠시 후 다시 시도해 주세요."
      );
      setIsInstallingUpdate(false);
    }
  };

  const handleOpenExternalUrl = async (url: string) => {
    try {
      await api.openExternalUrl(url);
    } catch (e) {
      reportError(e);
    }
  };

  useEffect(() => {
    void (async () => {
      await refreshBooks();
      try {
        const [s, studioList] = await Promise.all([
          api.getSettings(),
          api.listStudioImages(),
        ]);
        setSettings(s);
        setStudioImages(studioList);
      } catch (e) {
        reportError(e);
      }
      await recheckAgy();
      void checkForUpdates(false);
    })();
  }, [refreshBooks, recheckAgy, checkForUpdates, reportError]);

  useEffect(() => {
    if (!selectedBookId) {
      setMessages([]);
      setImages([]);
      setWorks([]);
      setCharacters([]);
      return;
    }
    void refreshBookData(selectedBookId);
  }, [selectedBookId, refreshBookData]);

  useEffect(() => {
    let unlistenChat: (() => void) | undefined;
    let unlistenWork: (() => void) | undefined;
    let unlistenImg: (() => void) | undefined;
    let unlistenUpdate: (() => void) | undefined;

    void api
      .onChatStream((payload) => {
        if (payload.bookId !== selectedBookId) return;
        if (payload.status === "started") {
          setStreamingChatText("");
        } else if (payload.status === "streaming") {
          setStreamingChatText(payload.fullText);
        } else if (payload.status === "done") {
          setStreamingChatText("");
        }
      })
      .then((fn) => {
        unlistenChat = fn;
      });

    void api
      .onWorkStream((payload) => {
        if (payload.bookId !== selectedBookId) return;
        if (payload.status === "started") {
          setStreamingWorkText("");
        } else if (payload.status === "streaming") {
          setStreamingWorkText(payload.fullText);
        } else if (payload.status === "done") {
          setStreamingWorkText("");
        }
      })
      .then((fn) => {
        unlistenWork = fn;
      });

    void api
      .onImageProgress((payload) => {
        if (payload.messageId === "studio") {
          if (payload.status === "generating") {
            setStudioImgProgress(payload.detail);
          } else {
            setStudioImgProgress("");
          }
          return;
        }
        if (payload.messageId?.startsWith("char:")) {
          return;
        }
        if (!payload.messageId) return;
        const mid = payload.messageId;
        if (payload.status === "generating") {
          setGeneratingImageMsgIds((prev) => ({ ...prev, [mid]: payload.detail }));
        } else {
          setGeneratingImageMsgIds((prev) => {
            const copy = { ...prev };
            delete copy[mid];
            return copy;
          });
        }
      })
      .then((fn) => {
        unlistenImg = fn;
      });

    void api
      .onUpdateProgress((payload) => {
        setUpdateProgress(payload);
      })
      .then((fn) => {
        unlistenUpdate = fn;
      });

    return () => {
      unlistenChat?.();
      unlistenWork?.();
      unlistenImg?.();
      unlistenUpdate?.();
    };
  }, [selectedBookId]);

  const handleCreateBook = async (input: CreateBookInput) => {
    try {
      const created = await api.createBook(input);
      await refreshBooks();
      setIsImageStudioMode(false);
      setSelectedBookId(created.id);
      setActiveTab("chat");
    } catch (e) {
      reportError(e);
    }
  };

  const handleUpdateBook = async (input: UpdateBookInput) => {
    try {
      await api.updateBook(input);
      await refreshBooks();
      if (selectedBookId === input.id) {
        const chars = await api.listCharacters(input.id);
        setCharacters(chars);
      }
    } catch (e) {
      reportError(e);
    }
  };

  const handleUpsertCharacter = async (
    input: UpsertCharacterInput
  ): Promise<CharacterProfile | null> => {
    try {
      const saved = await api.upsertCharacter(input);
      setCharacters((prev) => {
        const exists = prev.some((c) => c.id === saved.id);
        return exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [...prev, saved];
      });
      return saved;
    } catch (e) {
      reportError(e);
      return null;
    }
  };

  const handleDeleteCharacter = async (characterId: string) => {
    const ok = await askConfirm({
      title: "등장인물 삭제",
      description: "이 등장인물 프로필과 저장된 초상화를 삭제할까요?",
      confirmLabel: "삭제",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteCharacter(characterId);
      setCharacters((prev) => prev.filter((c) => c.id !== characterId));
    } catch (e) {
      reportError(e);
    }
  };

  const handleGenerateCharacterDesign = async (
    characterId: string
  ): Promise<CharacterProfile | null> => {
    if (!selectedBook) return null;
    try {
      const updated = await api.generateCharacterDesign(selectedBook.id, characterId);
      setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      return updated;
    } catch (e) {
      reportError(e);
      return null;
    }
  };

  const handleGenerateCharacterAvatar = async (
    characterId: string,
    randomizeSeed = false
  ): Promise<CharacterProfile | null> => {
    if (!selectedBook) return null;
    setGeneratingCharIds((prev) => ({ ...prev, [characterId]: true }));
    setErrorBanner(null);
    try {
      const updated = await api.generateCharacterAvatar(
        selectedBook.id,
        characterId,
        randomizeSeed
      );
      setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      return updated;
    } catch (e) {
      reportError(e);
      return null;
    } finally {
      setGeneratingCharIds((prev) => {
        const next = { ...prev };
        delete next[characterId];
        return next;
      });
    }
  };

  const handleGenerateAllMissingAvatars = async () => {
    if (!selectedBook) return;
    const missing = characters.filter((c) => !c.avatarImagePath);
    for (const ch of missing) {
      await handleGenerateCharacterAvatar(ch.id, false);
    }
  };

  const handleDeleteBook = async (book: Book) => {
    const ok = await askConfirm({
      title: "책 삭제",
      description: `「${book.title}」 책과 저장된 모든 이야기·삽화·작품을 삭제할까요?`,
      confirmLabel: "삭제",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteBook(book.id);
      await refreshBooks();
    } catch (e) {
      reportError(e);
    }
  };

  const triggerImageGeneration = useCallback(
    async (bookId: string, message: Message, customPrompt?: string) => {
      const promptToUse =
        customPrompt?.trim() ||
        message.imagePrompt?.trim() ||
        `${message.sceneTitle || "Story scene"}: ${message.content.slice(0, 260)}`;

      setGeneratingImageMsgIds((prev) => ({
        ...prev,
        [message.id]: "장면 삽화를 준비하고 있어요...",
      }));

      try {
        const img = await api.generateSceneImage({
          bookId,
          messageId: message.id,
          prompt: promptToUse,
          sceneTitle: message.sceneTitle || `${message.turnIndex}번째 장면`,
          caption: message.sceneTitle || `장면 ${message.turnIndex} 삽화`,
          turnIndex: message.turnIndex,
        });
        if (selectedBookIdRef.current === bookId) {
          setImages((prev) => (prev.some((i) => i.id === img.id) ? prev : [img, ...prev]));
        }
        await refreshBooks();
      } catch (e) {
        reportError(e);
      } finally {
        setGeneratingImageMsgIds((prev) => {
          const copy = { ...prev };
          delete copy[message.id];
          return copy;
        });
      }
    },
    [refreshBooks, reportError]
  );

  const handleStartOpening = async () => {
    if (!selectedBook || isStreamingChat) return;
    setErrorBanner(null);
    setIsStreamingChat(true);
    setStreamingChatText("");
    try {
      const result = await api.startBookOpening(selectedBook.id);
      await refreshBookData(selectedBook.id);
      await refreshBooks();

      if (result.shouldGenerateImage && result.assistantMessage) {
        void triggerImageGeneration(
          selectedBook.id,
          result.assistantMessage,
          result.suggestedImagePrompt ?? undefined
        );
      }
    } catch (e) {
      reportError(e);
    } finally {
      setIsStreamingChat(false);
      setStreamingChatText("");
    }
  };

  const handleSendMessage = async (content: string) => {
    if (!selectedBook || isStreamingChat) return;
    setErrorBanner(null);
    setIsStreamingChat(true);
    setStreamingChatText("");

    const optimisticId = `temp-${Date.now()}`;
    const optimisticUser: Message = {
      id: optimisticId,
      bookId: selectedBook.id,
      role: "user",
      content,
      sceneTitle: null,
      mood: null,
      imagePrompt: null,
      choices: [],
      turnIndex: (messages[messages.length - 1]?.turnIndex ?? 0) + 1,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const result = await api.sendChatMessage(selectedBook.id, content);
      await refreshBookData(selectedBook.id);
      await refreshBooks();

      if (result.shouldGenerateImage && result.assistantMessage) {
        void triggerImageGeneration(
          selectedBook.id,
          result.assistantMessage,
          result.suggestedImagePrompt ?? undefined
        );
      }
    } catch (e) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      reportError(e);
    } finally {
      setIsStreamingChat(false);
      setStreamingChatText("");
    }
  };

  const handleResetChat = async () => {
    if (!selectedBook) return;
    const ok = await askConfirm({
      title: "이야기 다시 시작",
      description:
        "지금까지의 대화를 비우고 처음부터 다시 시작할까요? 보관함의 삽화는 그대로 유지돼요.",
      confirmLabel: "다시 시작",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.resetBookChat(selectedBook.id);
      await refreshBookData(selectedBook.id);
      await refreshBooks();
    } catch (e) {
      reportError(e);
    }
  };

  const handleRefreshChoices = async (messageId: string) => {
    if (!selectedBook || isRefreshingChoices) return;
    setIsRefreshingChoices(true);
    setErrorBanner(null);
    try {
      const updated = await api.refreshChoices(selectedBook.id, messageId);
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (e) {
      reportError(e);
    } finally {
      setIsRefreshingChoices(false);
    }
  };

  const handleRegenerateLastTurn = async () => {
    if (!selectedBook || isStreamingChat) return;
    setErrorBanner(null);
    setIsStreamingChat(true);
    setStreamingChatText("");
    try {
      const result = await api.regenerateLastTurn(selectedBook.id);
      await refreshBookData(selectedBook.id);
      await refreshBooks();

      if (result.shouldGenerateImage && result.assistantMessage) {
        void triggerImageGeneration(
          selectedBook.id,
          result.assistantMessage,
          result.suggestedImagePrompt ?? undefined
        );
      }
    } catch (e) {
      reportError(e);
    } finally {
      setIsStreamingChat(false);
      setStreamingChatText("");
    }
  };

  const handleGenerateStandaloneImage = async (sceneTitle: string, prompt: string) => {
    if (!selectedBook) return;
    setIsGeneratingStandaloneImg(true);
    setErrorBanner(null);
    try {
      const img = await api.generateSceneImage({
        bookId: selectedBook.id,
        messageId: null,
        prompt,
        sceneTitle,
        caption: sceneTitle,
        turnIndex: 0,
      });
      setImages((prev) => [img, ...prev]);
      await refreshBooks();
    } catch (e) {
      reportError(e);
    } finally {
      setIsGeneratingStandaloneImg(false);
    }
  };

  const handleRegenerateLibraryImage = async (img: LibraryImage) => {
    if (!selectedBook) return;
    setIsGeneratingStandaloneImg(true);
    setErrorBanner(null);
    try {
      const created = await api.generateSceneImage({
        bookId: selectedBook.id,
        messageId: img.messageId,
        prompt: img.prompt,
        sceneTitle: img.sceneTitle,
        caption: img.caption,
        turnIndex: img.turnIndex,
      });
      setImages((prev) => [created, ...prev]);
      await refreshBooks();
    } catch (e) {
      reportError(e);
    } finally {
      setIsGeneratingStandaloneImg(false);
    }
  };

  const handleSetBookCover = async (imageId: string) => {
    if (!selectedBook) return;
    try {
      await api.setBookCover(selectedBook.id, imageId);
      await refreshBooks();
    } catch (e) {
      reportError(e);
    }
  };

  const handleDeleteImage = async (imageId: string) => {
    if (!selectedBook) return;
    const ok = await askConfirm({
      title: "삽화 삭제",
      description: "이 삽화를 보관함에서 삭제할까요?",
      confirmLabel: "삭제",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteImage(imageId);
      setImages((prev) => prev.filter((i) => i.id !== imageId));
      await refreshBooks();
    } catch (e) {
      reportError(e);
    }
  };

  const handleGenerateStudioImage = async (input: GenerateStudioImageInput) => {
    if (isGeneratingStudioImg) return;
    setIsGeneratingStudioImg(true);
    setStudioImgProgress("이미지를 준비하고 있어요...");
    setErrorBanner(null);
    try {
      const created = await api.generateStudioImage(input);
      setStudioImages((prev) => [created, ...prev]);
    } catch (e) {
      reportError(e);
    } finally {
      setIsGeneratingStudioImg(false);
      setStudioImgProgress("");
    }
  };

  const handleDeleteStudioImage = async (imageId: string) => {
    const ok = await askConfirm({
      title: "이미지 삭제",
      description: "이 이미지를 스튜디오에서 삭제할까요?",
      confirmLabel: "삭제",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteStudioImage(imageId);
      setStudioImages((prev) => prev.filter((i) => i.id !== imageId));
    } catch (e) {
      reportError(e);
    }
  };

  const handleTransformWork = async (params: {
    title: string;
    format: WorkFormat;
    customInstruction: string;
  }): Promise<Work | null> => {
    if (!selectedBook) return null;
    setIsTransformingWork(true);
    setStreamingWorkText("");
    setErrorBanner(null);
    try {
      const created = await api.transformBookToWork({
        bookId: selectedBook.id,
        title: params.title,
        format: params.format,
        customInstruction: params.customInstruction,
      });
      await refreshBookData(selectedBook.id);
      await refreshBooks();
      return created;
    } catch (e) {
      reportError(e);
      return null;
    } finally {
      setIsTransformingWork(false);
      setStreamingWorkText("");
    }
  };

  const handleSaveWork = async (workId: string, title: string, contentMarkdown: string) => {
    try {
      const updated = await api.updateWork(workId, title, contentMarkdown);
      setWorks((prev) => prev.map((w) => (w.id === workId ? updated : w)));
    } catch (e) {
      reportError(e);
    }
  };

  const handleDeleteWork = async (workId: string) => {
    const ok = await askConfirm({
      title: "작품 삭제",
      description: "이 완성 작품을 삭제할까요?",
      confirmLabel: "삭제",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteWork(workId);
      setWorks((prev) => prev.filter((w) => w.id !== workId));
      await refreshBooks();
    } catch (e) {
      reportError(e);
    }
  };

  const handleExportWork = async (workId: string, exportFormat: "html" | "markdown") => {
    if (!selectedBook) return null;
    try {
      return await api.exportWork(selectedBook.id, workId, exportFormat);
    } catch (e) {
      reportError(e);
      return null;
    }
  };

  const handleOpenInExplorer = async (path: string) => {
    try {
      await api.openInExplorer(path);
    } catch (e) {
      reportError(e);
    }
  };

  const handleToggleBlurMedia = (next: boolean) => {
    setBlurMedia(next);
    try {
      localStorage.setItem("storychat_blur_media", next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const handleToggleImageBackground = (next: boolean) => {
    setUseImageBackground(next);
    try {
      localStorage.setItem("storychat_use_img_bg", next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const handlePinBackgroundImage = (bookId: string, imageId: string | null) => {
    setPinnedBgByBook((prev) => {
      const next = { ...prev };
      if (imageId) {
        next[bookId] = imageId;
      } else {
        delete next[bookId];
      }
      try {
        localStorage.setItem("storychat_pinned_bg", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSaveSettings = async (input: SaveSettingsInput) => {
    try {
      const next = await api.saveSettings(input);
      setSettings(next);
    } catch (e) {
      reportError(e);
    }
  };

  return (
    <div className="w-screen h-screen flex flex-col bg-[#0F0F11] text-[#ECECEF] overflow-hidden border border-white/[0.08]">
      {/* Custom Frameless Integrated Titlebar */}
      <TitleBar
        selectedBook={selectedBook}
        isImageStudioMode={isImageStudioMode}
        activeTab={activeTab}
        imageCount={images.length}
        workCount={works.length}
        updateInfo={updateInfo}
        onSelectTab={setActiveTab}
        onOpenUpdateModal={() => setUpdateModalOpen(true)}
      />

      {/* Body Split */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          books={books}
          selectedBookId={selectedBookId}
          isImageStudioMode={isImageStudioMode}
          studioImageCount={studioImages.length}
          agyStatus={agyStatus}
          blurMedia={blurMedia}
          onToggleBlurMedia={() => handleToggleBlurMedia(!blurMedia)}
          onSelectBook={(id) => {
            setIsImageStudioMode(false);
            setSelectedBookId(id);
            setErrorBanner(null);
          }}
          onOpenImageStudio={() => {
            setIsImageStudioMode(true);
            setErrorBanner(null);
          }}
          onNewBook={() => {
            setEditingBook(null);
            setBookModalOpen(true);
          }}
          onDeleteBook={(b) => void handleDeleteBook(b)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {errorBanner && (
            <div className="px-4 py-2 bg-rose-950/75 border-b border-rose-500/35 flex items-center justify-between gap-3 text-[12px] text-rose-100">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="truncate">{errorBanner}</span>
              </div>
              <button
                onClick={() => setErrorBanner(null)}
                className="p-1 rounded hover:bg-rose-500/20 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isImageStudioMode ? (
            <ImageStudio
              settings={settings}
              images={studioImages}
              isGenerating={isGeneratingStudioImg}
              progressText={studioImgProgress}
              blurMedia={blurMedia}
              onToggleBlurMedia={handleToggleBlurMedia}
              onGenerate={handleGenerateStudioImage}
              onDelete={handleDeleteStudioImage}
              onOpenInExplorer={handleOpenInExplorer}
            />
          ) : selectedBook ? (
            <>
              {activeTab === "chat" && (
                <ChatStage
                  book={selectedBook}
                  messages={messages}
                  images={images}
                  characters={characters}
                  generatingCharIds={generatingCharIds}
                  isStreamingChat={isStreamingChat}
                  streamingText={streamingChatText}
                  isRefreshingChoices={isRefreshingChoices}
                  generatingImageMsgIds={generatingImageMsgIds}
                  blurMedia={blurMedia}
                  onToggleBlurMedia={handleToggleBlurMedia}
                  useImageBackground={useImageBackground}
                  pinnedBackgroundImageId={pinnedBgByBook[selectedBook.id] ?? null}
                  onToggleImageBackground={handleToggleImageBackground}
                  onPinBackgroundImage={(imgId) =>
                    handlePinBackgroundImage(selectedBook.id, imgId)
                  }
                  onStartOpening={handleStartOpening}
                  onSendMessage={handleSendMessage}
                  onRefreshChoices={handleRefreshChoices}
                  onRegenerateLastTurn={handleRegenerateLastTurn}
                  onGenerateImageForMessage={(msg, customPrompt) =>
                    triggerImageGeneration(selectedBook.id, msg, customPrompt)
                  }
                  onResetChat={handleResetChat}
                  onToggleAutoImage={async (next) =>
                    handleUpdateBook({ id: selectedBook.id, autoImage: next })
                  }
                  onToggleIsAdult={async (next) =>
                    handleUpdateBook({ id: selectedBook.id, isAdult: next })
                  }
                  onEditBook={() => {
                    setEditingBook(selectedBook);
                    setBookModalOpen(true);
                  }}
                  onSelectImagePreview={(img) => {
                    setPreviewImage(img);
                    setActiveTab("library");
                  }}
                  onGoToStudio={() => setActiveTab("studio")}
                  onUpsertCharacter={handleUpsertCharacter}
                  onDeleteCharacter={handleDeleteCharacter}
                  onGenerateCharacterDesign={handleGenerateCharacterDesign}
                  onGenerateCharacterAvatar={handleGenerateCharacterAvatar}
                  onGenerateAllMissingAvatars={handleGenerateAllMissingAvatars}
                />
              )}

              {activeTab === "library" && (
                <ImageLibrary
                  book={selectedBook}
                  images={images}
                  previewImage={previewImage}
                  isGeneratingStandalone={isGeneratingStandaloneImg}
                  blurMedia={blurMedia}
                  pinnedBackgroundImageId={pinnedBgByBook[selectedBook.id] ?? null}
                  onSetPreview={setPreviewImage}
                  onGenerateStandalone={handleGenerateStandaloneImage}
                  onRegenerateImage={handleRegenerateLibraryImage}
                  onSetBookCover={handleSetBookCover}
                  onUseAsBackground={(imgId) => {
                    handlePinBackgroundImage(selectedBook.id, imgId);
                    handleToggleImageBackground(true);
                    setPreviewImage(null);
                    setActiveTab("chat");
                  }}
                  onDeleteImage={handleDeleteImage}
                  onOpenInExplorer={handleOpenInExplorer}
                />
              )}

              {activeTab === "studio" && (
                <WorkStudio
                  book={selectedBook}
                  messageCount={messages.length}
                  images={images}
                  works={works}
                  isTransforming={isTransformingWork}
                  streamingWorkText={streamingWorkText}
                  onTransform={handleTransformWork}
                  onSaveWork={handleSaveWork}
                  onDeleteWork={handleDeleteWork}
                  onExportWork={handleExportWork}
                  onOpenInExplorer={handleOpenInExplorer}
                />
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 bg-[#0F0F11]">
              <div className="max-w-md text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-400/12 border border-amber-400/25 flex items-center justify-center mx-auto">
                  <BookOpen className="w-6 h-6 text-amber-300" />
                </div>
                <div>
                  <h1 className="text-[22px] font-semibold text-zinc-100 tracking-tight">
                    당신의 대화가 한 권의 책이 됩니다
                  </h1>
                  <p className="text-[13.5px] text-zinc-400 mt-2.5 leading-relaxed">
                    원하는 세계관으로 AI와 이야기를 나누어 보세요.
                    <br />
                    장면마다 어울리는 삽화가 자동으로 그려져 보관되고,
                    <br />
                    플레이가 끝나면 소설이나 시나리오 등 원하는 작품으로 완성할 수 있어요.
                  </p>
                </div>
                <div className="pt-1">
                  <Button
                    size="lg"
                    onClick={() => {
                      setEditingBook(null);
                      setBookModalOpen(true);
                    }}
                  >
                    <Plus className="w-4 h-4 stroke-[2.2]" />
                    <span>첫 번째 책 만들기</span>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Modals */}
      <BookModal
        open={bookModalOpen}
        editingBook={editingBook}
        onClose={() => setBookModalOpen(false)}
        onCreate={handleCreateBook}
        onUpdate={handleUpdateBook}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        agyStatus={agyStatus}
        updateInfo={updateInfo}
        checkingUpdate={checkingUpdate}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
        onRecheckAgy={recheckAgy}
        onCheckUpdate={() => checkForUpdates(true)}
        onOpenUpdateModal={() => setUpdateModalOpen(true)}
        onOpenDataDir={handleOpenInExplorer}
      />

      <UpdateModal
        open={updateModalOpen}
        updateInfo={updateInfo}
        progress={updateProgress}
        isInstalling={isInstallingUpdate}
        error={updateError}
        onClose={() => setUpdateModalOpen(false)}
        onInstall={handleInstallUpdate}
        onOpenReleasePage={handleOpenExternalUrl}
      />

      <ConfirmDialog
        state={confirmState}
        onConfirm={() => resolveConfirm(true)}
        onCancel={() => resolveConfirm(false)}
      />
    </div>
  );
};

export default App;
