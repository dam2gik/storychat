import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { api } from "./api";
import { parseStorySegments } from "./utils/storyParser";
import type { AnimateTarget } from "./components/AnimateDialog";
import type { ImageEditTarget } from "./components/ImageEditDialog";
import { ChatStage } from "./components/ChatStage";
import { ConfirmDialog, type ConfirmDialogState } from "./components/ConfirmDialog";
import { DownloadDock } from "./components/DownloadDock";
import { downloadStore } from "./lib/downloadStore";
import { CURATED_IMAGE_MODELS, CURATED_LOCAL_CHAT_MODELS } from "./types";
import { MysticWelcomeStage } from "./components/MysticWelcomeStage";
import { OpeningSplash, type StartupStepState } from "./components/OpeningSplash";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";

// Code-split heavy secondary studios & modals so initial launch loads ~60% less JS
const AnimateDialog = lazy(() =>
  import("./components/AnimateDialog").then((m) => ({ default: m.AnimateDialog }))
);
const ImageEditDialog = lazy(() =>
  import("./components/ImageEditDialog").then((m) => ({ default: m.ImageEditDialog }))
);
const BookModal = lazy(() =>
  import("./components/BookModal").then((m) => ({ default: m.BookModal }))
);
const ImageLibrary = lazy(() =>
  import("./components/ImageLibrary").then((m) => ({ default: m.ImageLibrary }))
);
const ImageStudio = lazy(() =>
  import("./components/ImageStudio").then((m) => ({ default: m.ImageStudio }))
);
const VoiceStudio = lazy(() =>
  import("./components/VoiceStudio").then((m) => ({ default: m.VoiceStudio }))
);
const LibraryHome = lazy(() =>
  import("./components/LibraryHome").then((m) => ({ default: m.LibraryHome }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);
const SetupWizard = lazy(() =>
  import("./components/SetupWizard").then((m) => ({ default: m.SetupWizard }))
);
const UpdateModal = lazy(() =>
  import("./components/UpdateModal").then((m) => ({ default: m.UpdateModal }))
);
const WorkStudio = lazy(() =>
  import("./components/WorkStudio").then((m) => ({ default: m.WorkStudio }))
);
import type {
  AdultIntensity,
  AgyStatus,
  AnimateImageInput,
  AppSettings,
  Book,
  CharacterProfile,
  CreateBookInput,
  EditImageInput,
  ExportImagesResult,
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
  const [isVoiceStudioMode, setIsVoiceStudioMode] = useState(false);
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

  // Startup Opening Splash state (starts pitch dark at 0, kindles smoothly as engines wake)
  const [openingDone, setOpeningDone] = useState(false);
  const [openingRevealing, setOpeningRevealing] = useState(false);
  const [openingReady, setOpeningReady] = useState(false);
  const [openingProgress, setOpeningProgress] = useState(0);
  const [openingStatusText, setOpeningStatusText] = useState("어둠 속에 불을 지피는 중...");
  const [startupSteps, setStartupSteps] = useState<StartupStepState>({
    library: "loading",
    writer: "pending",
    artEngine: "pending",
  });

  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressPayload | null>(null);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const autoWizardCheckedRef = useRef(false);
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
  const [animateTarget, setAnimateTarget] = useState<AnimateTarget | null>(null);
  const [isAnimatingImage, setIsAnimatingImage] = useState(false);
  const [animateProgress, setAnimateProgress] = useState("");
  const [editTarget, setEditTarget] = useState<ImageEditTarget | null>(null);
  const [isEditingImage, setIsEditingImage] = useState(false);
  const [editProgress, setEditProgress] = useState("");

  const [autoPlayActive, setAutoPlayActive] = useState(false);
  const [autoPlayMaxTurns, setAutoPlayMaxTurns] = useState<number>(5);
  const [autoPlayTurnsDone, setAutoPlayTurnsDone] = useState(0);
  const [autoPlayMode, setAutoPlayMode] = useState<"choices" | "continue">("choices");
  const [autoPlayStatus, setAutoPlayStatus] = useState<
    "" | "running" | "waiting_image" | "countdown"
  >("");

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
        if (!prev) return null;
        return list.some((b) => b.id === prev) ? prev : null;
      });
    } catch (e) {
      reportError(e);
    }
  }, [reportError]);

  const handleGoHome = useCallback(() => {
    setIsImageStudioMode(false);
    setIsVoiceStudioMode(false);
    setSelectedBookId(null);
    setErrorBanner(null);
  }, []);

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
    let cancelled = false;
    let unlistenArt: (() => void) | undefined;

    void (async () => {
      const bootStart = performance.now();

      // Brief dark ember beat so the flame genuinely kindles from pitch black
      await new Promise((r) => window.setTimeout(r, 220));
      if (cancelled) return;

      // 1) Load library, settings, and studio images
      setOpeningProgress(18);
      setOpeningStatusText("서재의 기록을 깨우는 중...");
      await refreshBooks();
      try {
        const [s, studioList] = await Promise.all([
          api.getSettings(),
          api.listStudioImages(),
        ]);
        if (!cancelled) {
          setSettings(s);
          setStudioImages(studioList);
          // Sync UI prefs from unified settings.json
          if (typeof s.blurMedia === "boolean") {
            setBlurMedia(s.blurMedia);
            try {
              localStorage.setItem("storychat_blur_media", s.blurMedia ? "1" : "0");
            } catch {
              // ignore
            }
          }
          if (typeof s.useImageBackground === "boolean") {
            setUseImageBackground(s.useImageBackground);
            try {
              localStorage.setItem(
                "storychat_use_img_bg",
                s.useImageBackground ? "1" : "0"
              );
            } catch {
              // ignore
            }
          }
        }
      } catch (e) {
        reportError(e);
      }
      if (cancelled) return;

      setStartupSteps((prev) => ({ ...prev, library: "done", writer: "loading" }));
      setOpeningProgress(44);
      setOpeningStatusText("AI 작가에게 불을 밝히는 중...");

      // 2) Check AI writer & trigger background update check
      await recheckAgy();
      void checkForUpdates(false);
      if (cancelled) return;

      setStartupSteps((prev) => ({ ...prev, writer: "done", artEngine: "loading" }));
      setOpeningProgress(68);
      setOpeningStatusText("화풍 엔진을 예열하는 중...");

      // 3) Wait briefly for local art engine (ComfyUI) if installed and auto-starting
      try {
        const st = await api.getLocalArtEngineStatus();
        if (cancelled) return;

        if (st.installed && !st.running) {
          setOpeningStatusText("화풍 엔진을 예열하는 중...");
          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              window.clearInterval(pollId);
              window.clearTimeout(timeoutId);
              unlistenArt?.();
              resolve();
            };

            void api
              .onLocalArtEngineStatus((status) => {
                if (status.running) finish();
              })
              .then((fn) => {
                unlistenArt = fn;
                if (settled) fn();
              });

            let ticks = 0;
            const pollId = window.setInterval(() => {
              ticks += 1;
              setOpeningProgress((p) => Math.min(92, Math.max(p, 66 + ticks * 3)));
              void api
                .getLocalArtEngineStatus()
                .then((cur) => {
                  if (cur.running) finish();
                })
                .catch(() => {});
            }, 1100);

            // Keep startup snappy (max 3.2s wait) while ComfyUI finishes booting silently in background
            const timeoutId = window.setTimeout(finish, 3200);
          });
          if (!cancelled) {
            setStartupSteps((prev) => ({ ...prev, artEngine: "done" }));
          }
        } else {
          setStartupSteps((prev) => ({
            ...prev,
            artEngine: st.installed ? "done" : "skipped",
          }));
        }
      } catch {
        if (!cancelled) {
          setStartupSteps((prev) => ({ ...prev, artEngine: "skipped" }));
        }
      }
      if (cancelled) return;

      setOpeningProgress(94);
      setOpeningStatusText("불꽃이 깨어났습니다");

      // Let the fire kindle smoothly from pitch dark to full golden glow before parting
      const elapsed = performance.now() - bootStart;
      const minCadenceMs = 1150;
      if (elapsed < minCadenceMs) {
        await new Promise((r) => window.setTimeout(r, minCadenceMs - elapsed));
      }
      if (cancelled) return;

      setOpeningProgress(100);
      setOpeningReady(true);
    })();

    return () => {
      cancelled = true;
      unlistenArt?.();
    };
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

    let chatRafId = 0;
    let pendingChatText: string | null = null;
    let workRafId = 0;
    let pendingWorkText: string | null = null;

    void api
      .onChatStream((payload) => {
        if (payload.bookId !== selectedBookIdRef.current) return;
        if (payload.status === "started" || payload.status === "done") {
          if (chatRafId) {
            window.cancelAnimationFrame(chatRafId);
            chatRafId = 0;
          }
          pendingChatText = null;
          setStreamingChatText("");
        } else if (payload.status === "streaming") {
          pendingChatText = payload.fullText;
          if (!chatRafId) {
            chatRafId = window.requestAnimationFrame(() => {
              chatRafId = 0;
              if (pendingChatText !== null) {
                setStreamingChatText(pendingChatText);
              }
            });
          }
        }
      })
      .then((fn) => {
        unlistenChat = fn;
      });

    void api
      .onWorkStream((payload) => {
        if (payload.bookId !== selectedBookIdRef.current) return;
        if (payload.status === "started" || payload.status === "done") {
          if (workRafId) {
            window.cancelAnimationFrame(workRafId);
            workRafId = 0;
          }
          pendingWorkText = null;
          setStreamingWorkText("");
        } else if (payload.status === "streaming") {
          pendingWorkText = payload.fullText;
          if (!workRafId) {
            workRafId = window.requestAnimationFrame(() => {
              workRafId = 0;
              if (pendingWorkText !== null) {
                setStreamingWorkText(pendingWorkText);
              }
            });
          }
        }
      })
      .then((fn) => {
        unlistenWork = fn;
      });

    void api
      .onImageProgress((payload) => {
        if (payload.status === "generating") {
          setAnimateProgress(payload.detail);
        } else {
          setAnimateProgress("");
        }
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
      if (chatRafId) window.cancelAnimationFrame(chatRafId);
      if (workRafId) window.cancelAnimationFrame(workRafId);
      unlistenChat?.();
      unlistenWork?.();
      unlistenImg?.();
      unlistenUpdate?.();
    };
  }, []);

  // Global persistent listeners for model & engine downloads (survives closing Settings/Book modals!)
  useEffect(() => {
    let unlistenModel: (() => void) | undefined;
    let unlistenArtEng: (() => void) | undefined;
    let unlistenEmbLlm: (() => void) | undefined;
    let unlistenChars: (() => void) | undefined;
    let unlistenChoices: (() => void) | undefined;
    let unlistenGdrive: (() => void) | undefined;

    void api
      .onModelDownloadProgress((p) => {
        const curatedImg = CURATED_IMAGE_MODELS.find((m) => m.id === p.modelId);
        const curatedLlm = CURATED_LOCAL_CHAT_MODELS.find((m) => m.id === p.modelId);
        const title = curatedImg
          ? curatedImg.name
          : curatedLlm
          ? curatedLlm.name
          : p.fileName
          ? p.fileName.replace(/\.(safetensors|ckpt|gguf)$/i, "")
          : "모델";
        downloadStore.upsert({
          id: `model:${p.modelId}`,
          kind: "model",
          modelId: p.modelId,
          title,
          detail: p.detail,
          percent: p.status === "downloading" ? p.percent : p.status === "done" ? 100 : null,
          status:
            p.status === "done"
              ? "done"
              : p.status === "error"
              ? "error"
              : "running",
        });
      })
      .then((fn) => {
        unlistenModel = fn;
      });

    void api
      .onEngineInstallProgress((p) => {
        const pctMatch = p.detail.match(/(\d+)%/);
        downloadStore.upsert({
          id: "art-engine",
          kind: "art-engine",
          title: "로컬 화풍 도우미",
          detail: `${p.step} · ${p.detail}`,
          percent: pctMatch ? Number(pctMatch[1]) : p.status === "done" ? 100 : null,
          status:
            p.status === "done"
              ? "done"
              : p.status === "error"
              ? "error"
              : "running",
        });
      })
      .then((fn) => {
        unlistenArtEng = fn;
      });

    void api
      .onEmbeddedLlmProgress((p) => {
        const pctMatch = p.detail.match(/(\d+)%/);
        downloadStore.upsert({
          id: "embedded-llm",
          kind: "embedded-llm",
          title: "내장 로컬 엔진",
          detail: `${p.step} · ${p.detail}`,
          percent: pctMatch ? Number(pctMatch[1]) : p.status === "done" ? 100 : null,
          status:
            p.status === "done"
              ? "done"
              : p.status === "error"
              ? "error"
              : "running",
        });
      })
      .then((fn) => {
        unlistenEmbLlm = fn;
      });

    void api
      .onCharactersUpdated((updatedBookId) => {
        if (updatedBookId === selectedBookIdRef.current) {
          void api
            .listCharacters(updatedBookId)
            .then((chars) => {
              if (selectedBookIdRef.current === updatedBookId) {
                setCharacters(chars);
              }
            })
            .catch(() => {});
        }
      })
      .then((fn) => {
        unlistenChars = fn;
      });

    void api
      .onMessageChoicesUpdated((payload) => {
        if (payload.bookId === selectedBookIdRef.current) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === payload.messageId ? { ...m, choices: payload.choices } : m
            )
          );
        }
      })
      .then((fn) => {
        unlistenChoices = fn;
      });

    void api
      .onGdriveSyncStatus((payload) => {
        if (payload.status === "ok" && payload.lastSyncedAt) {
          setSettings((prev) =>
            prev ? { ...prev, gdriveLastSyncedAt: payload.lastSyncedAt } : prev
          );
        }
        if (payload.reloaded) {
          void Promise.all([api.getSettings(), api.listBooks(), api.listStudioImages()])
            .then(([freshSettings, freshBooks, freshStudio]) => {
              setSettings(freshSettings);
              setBooks(freshBooks);
              setStudioImages(freshStudio);
            })
            .catch(() => {});
        }
      })
      .then((fn) => {
        unlistenGdrive = fn;
      });

    return () => {
      unlistenModel?.();
      unlistenArtEng?.();
      unlistenEmbLlm?.();
      unlistenChars?.();
      unlistenGdrive?.();
      unlistenChoices?.();
    };
  }, []);

  const handleCreateBook = async (input: CreateBookInput) => {
    try {
      const created = await api.createBook(input);
      await refreshBooks();
      setIsImageStudioMode(false);
      setIsVoiceStudioMode(false);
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
      await refreshBooks();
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
      await refreshBooks();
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

  const [profileTurn, setProfileTurn] = useState<Message | null>(null);
  const handleGenerateCharacterAvatar = useCallback(async (
    characterId: string,
    randomizeSeed = false,
    background = false
  ): Promise<CharacterProfile | null> => {
    if (!selectedBook) return null;
    setGeneratingCharIds((prev) => ({ ...prev, [characterId]: true }));
    if (!background) setErrorBanner(null);
    try {
      const updated = await api.generateCharacterAvatar(
        selectedBook.id,
        characterId,
        randomizeSeed
      );
      setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      return updated;
    } catch (e) {
      if (!background) reportError(e);
      return null;
    } finally {
      setGeneratingCharIds((prev) => {
        const next = { ...prev };
        delete next[characterId];
        return next;
      });
    }
  }, [selectedBook, reportError]);

  // Schedule at most one portrait from a new turn, after the player pauses.
  useEffect(() => {
    // In low mode a background portrait would evict the chat model on an idle turn.
    if (settings?.performancePreset === "low") return;
    if (!profileTurn || !selectedBook?.autoImage || profileTurn.bookId !== selectedBook.id ||
        messages[messages.length - 1]?.id !== profileTurn.id ||
        activeTab !== "chat" || isStreamingChat || autoPlayActive ||
        Object.keys(generatingImageMsgIds).length || Object.keys(generatingCharIds).length) return;
    const speakers = new Set(parseStorySegments(profileTurn.content)
      .flatMap((part) => part.type === "dialogue" ? [part.speaker] : []));
    const next = characters.find((ch) => !ch.avatarImagePath && speakers.has(ch.name));
    if (!next) return;
    const timer = window.setTimeout(() => {
      setProfileTurn(null);
      void handleGenerateCharacterAvatar(next.id, false, true);
    }, settings?.performancePreset === "high" ? 8000 : 30000);
    return () => window.clearTimeout(timer);
  }, [profileTurn, settings?.performancePreset, selectedBook, messages, activeTab, isStreamingChat, autoPlayActive, characters,
      generatingImageMsgIds, generatingCharIds, handleGenerateCharacterAvatar]);

  const handleGenerateAllMissingAvatars = async () => {
    if (!selectedBook) return;
    const missing = characters.filter((c) => !c.avatarImagePath && !generatingCharIds[c.id]);
    for (const ch of missing) {
      if (selectedBookIdRef.current !== selectedBook.id) break;
      await handleGenerateCharacterAvatar(ch.id, false);
    }
  };

  const handleOpenEditLibrary = (img: LibraryImage) => {
    setEditTarget({
      sourceType: "library",
      sourceId: img.id,
      filePath: img.filePath,
      title: img.sceneTitle || img.caption || "장면 일러스트",
      initialPrompt: img.prompt || "",
    });
  };

  const handleOpenEditStudio = (img: StudioImage) => {
    setEditTarget({
      sourceType: "studio",
      sourceId: img.id,
      filePath: img.filePath,
      title: img.prompt.slice(0, 42) || "스튜디오 이미지",
      initialPrompt: img.prompt || "",
      initialNegativePrompt: img.negativePrompt,
      modelName: img.modelName,
      width: img.width,
      height: img.height,
    });
  };

  const handleRunImageEdit = async (input: EditImageInput) => {
    setIsEditingImage(true);
    setEditProgress("ComfyUI에서 이미지를 편집하고 있어요...");
    try {
      const res = await api.editImage(input);
      if (res.studioImage) {
        setStudioImages((prev) => [res.studioImage!, ...prev]);
      } else if (res.libraryImage) {
        setImages((prev) => [...prev, res.libraryImage!]);
        await refreshBooks();
      }
      setEditTarget(null);
    } catch (e) {
      reportError(e);
    } finally {
      setIsEditingImage(false);
      setEditProgress("");
    }
  };

  const handleOpenAnimateLibrary = (img: LibraryImage) => {
    setAnimateTarget({
      sourceType: "library",
      sourceId: img.id,
      filePath: img.filePath,
      title: img.sceneTitle || img.caption || "장면 일러스트",
    });
  };

  const handleOpenAnimateStudio = (img: StudioImage) => {
    setAnimateTarget({
      sourceType: "studio",
      sourceId: img.id,
      filePath: img.filePath,
      title: img.prompt.slice(0, 42) || "스튜디오 이미지",
    });
  };

  const handleStartAnimate = async (input: AnimateImageInput) => {
    if (isAnimatingImage) return;
    setIsAnimatingImage(true);
    setAnimateProgress("움직이는 이미지를 준비하고 있어요...");
    setErrorBanner(null);
    try {
      const res = await api.animateImage(input);
      if (res.studioImage) {
        setStudioImages((prev) => [res.studioImage!, ...prev]);
      }
      if (res.libraryImage && selectedBookIdRef.current === res.libraryImage.bookId) {
        setImages((prev) => [res.libraryImage!, ...prev]);
        await refreshBooks();
      }
      setAnimateTarget(null);
    } catch (e) {
      reportError(e);
    } finally {
      setIsAnimatingImage(false);
      setAnimateProgress("");
    }
  };

  const handleDeleteBook = async (book: Book) => {
    const ok = await askConfirm({
      title: "책 삭제",
      description: `「${book.title}」 책과 저장된 모든 이야기·이미지·작품을 삭제할까요?`,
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
    async (
      bookId: string,
      message: Message,
      customPrompt?: string,
      useCustomPrompt = false,
      automatic = false
    ) => {
      const promptToUse =
        customPrompt?.trim() ||
        message.imagePrompt?.trim() ||
        `${message.sceneTitle || "Story scene"}: ${message.content.slice(0, 260)}`;

      setGeneratingImageMsgIds((prev) => ({
        ...prev,
        [message.id]: "장면 일러스트를 준비하고 있어요...",
      }));

      try {
        const img = await api.generateSceneImage({
          bookId,
          messageId: message.id,
          prompt: promptToUse,
          sceneTitle: message.sceneTitle || `${message.turnIndex}번째 장면`,
          caption: message.sceneTitle || `장면 ${message.turnIndex} 일러스트`,
          turnIndex: message.turnIndex,
          useCustomPrompt,
          automatic,
        });
        if (selectedBookIdRef.current === bookId) {
          setImages((prev) => (prev.some((i) => i.id === img.id) ? prev : [img, ...prev]));
          if (img.prompt && img.prompt.trim()) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === message.id ? { ...m, imagePrompt: img.prompt } : m
              )
            );
          }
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

  const stopAutoPlay = useCallback(() => {
    setAutoPlayActive(false);
    setAutoPlayStatus("");
  }, []);

  const handleToggleAutoPlay = useCallback((next: boolean) => {
    if (next) {
      setErrorBanner(null);
      setAutoPlayTurnsDone(0);
      setAutoPlayActive(true);
    } else {
      setAutoPlayActive(false);
      setAutoPlayStatus("");
    }
  }, []);

  useEffect(() => setProfileTurn(null), [selectedBookId]);

  // Automatically stop Auto-Play when switching books or leaving the chat stage
  useEffect(() => {
    setAutoPlayActive(false);
    setAutoPlayTurnsDone(0);
    setAutoPlayStatus("");
  }, [selectedBookId]);

  useEffect(() => {
    if (activeTab !== "chat" || isImageStudioMode || isVoiceStudioMode) {
      setAutoPlayActive(false);
      setAutoPlayStatus("");
    }
  }, [activeTab, isImageStudioMode, isVoiceStudioMode]);

  const handleStartOpening = useCallback(
    async (fromAutoPlay = false) => {
      if (!selectedBook || isStreamingChat) return;
      if (!fromAutoPlay) stopAutoPlay();
      setErrorBanner(null);
      setIsStreamingChat(true);
      setStreamingChatText("");
      try {
        const result = await api.startBookOpening(selectedBook.id);
        await Promise.all([refreshBookData(selectedBook.id), refreshBooks()]);

        setProfileTurn(result.assistantMessage);
        if (result.shouldGenerateImage && result.assistantMessage) {
          void triggerImageGeneration(
            selectedBook.id,
            result.assistantMessage,
            result.suggestedImagePrompt ?? undefined,
            false,
            true
          );
        }
      } catch (e) {
        stopAutoPlay();
        reportError(e);
      } finally {
        setIsStreamingChat(false);
        setStreamingChatText("");
      }
    },
    [
      selectedBook,
      isStreamingChat,
      stopAutoPlay,
      refreshBookData,
      refreshBooks,
      triggerImageGeneration,
      reportError,
    ]
  );

  const handleSendMessage = useCallback(
    async (content: string, fromAutoPlay = false) => {
      if (!selectedBook || isStreamingChat) return;
      if (!fromAutoPlay) stopAutoPlay();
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
        await Promise.all([refreshBookData(selectedBook.id), refreshBooks()]);

        setProfileTurn(result.assistantMessage);
        if (result.shouldGenerateImage && result.assistantMessage) {
          void triggerImageGeneration(
            selectedBook.id,
            result.assistantMessage,
            result.suggestedImagePrompt ?? undefined,
            false,
            true
          );
        }
      } catch (e) {
        setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        stopAutoPlay();
        reportError(e);
      } finally {
        setIsStreamingChat(false);
        setStreamingChatText("");
      }
    },
    [
      selectedBook,
      isStreamingChat,
      stopAutoPlay,
      messages,
      refreshBookData,
      refreshBooks,
      triggerImageGeneration,
      reportError,
    ]
  );

  // Auto-Chat Loop: smoothly waits for streaming & scene image, then advances to the next beat
  const pendingImgCount = Object.keys(generatingImageMsgIds).length;
  useEffect(() => {
    if (!autoPlayActive || !selectedBook || activeTab !== "chat" || isImageStudioMode || isVoiceStudioMode) {
      return;
    }
    if (errorBanner) {
      setAutoPlayActive(false);
      setAutoPlayStatus("");
      return;
    }
    if (isStreamingChat) {
      setAutoPlayStatus("running");
      return;
    }
    if (pendingImgCount > 0) {
      setAutoPlayStatus("waiting_image");
      return;
    }
    if (autoPlayMaxTurns > 0 && autoPlayTurnsDone >= autoPlayMaxTurns) {
      setAutoPlayActive(false);
      setAutoPlayStatus("");
      return;
    }

    setAutoPlayStatus("countdown");
    const timer = window.setTimeout(() => {
      if (messages.length === 0) {
        setAutoPlayTurnsDone((n) => n + 1);
        void handleStartOpening(true);
        return;
      }

      const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
      let nextPrompt =
        "방금 장면에 이어서 등장인물들의 대화와 사건을 흥미롭고 자연스럽게 이어서 전개해 주세요.";
      if (autoPlayMode === "choices" && lastAssistant && lastAssistant.choices.length > 0) {
        const pool = lastAssistant.choices.filter((c) => c.trim().length > 0);
        if (pool.length > 0) {
          nextPrompt = pool[Math.floor(Math.random() * pool.length)];
        }
      }

      setAutoPlayTurnsDone((n) => n + 1);
      void handleSendMessage(nextPrompt, true);
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [
    autoPlayActive,
    autoPlayMaxTurns,
    autoPlayTurnsDone,
    autoPlayMode,
    selectedBook,
    activeTab,
    isImageStudioMode,
    isStreamingChat,
    pendingImgCount,
    errorBanner,
    messages,
    handleStartOpening,
    handleSendMessage,
  ]);

  const handleResetChat = async () => {
    if (!selectedBook) return;
    stopAutoPlay();
    const ok = await askConfirm({
      title: "이야기 다시 시작",
      description:
        "지금까지의 대화를 비우고 처음부터 다시 시작할까요? 보관함의 이미지는 그대로 유지돼요.",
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
    stopAutoPlay();
    setErrorBanner(null);
    setIsStreamingChat(true);
    setStreamingChatText("");
    try {
      const result = await api.regenerateLastTurn(selectedBook.id);
      await refreshBookData(selectedBook.id);
      await refreshBooks();

      setProfileTurn(result.assistantMessage);
      if (result.shouldGenerateImage && result.assistantMessage) {
        void triggerImageGeneration(
          selectedBook.id,
          result.assistantMessage,
          result.suggestedImagePrompt ?? undefined,
          false,
          true
        );
      }
    } catch (e) {
      reportError(e);
    } finally {
      setIsStreamingChat(false);
      setStreamingChatText("");
    }
  };

  const handleUpdateMessageContent = async (messageId: string, content: string) => {
    if (!selectedBook) return;
    try {
      const updated = await api.updateMessageContent(messageId, content);
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (e) {
      reportError(e);
    }
  };

  const handleRewindToMessage = async (messageId: string) => {
    if (!selectedBook || isStreamingChat) return;
    stopAutoPlay();
    const ok = await askConfirm({
      title: "이 장면으로 되감기",
      description:
        "선택한 장면 이후의 대화를 모두 지우고 여기부터 다시 이어갈까요? (보관함 이미지는 유지돼요)",
      confirmLabel: "되감기",
      destructive: true,
    });
    if (!ok) return;
    try {
      const remaining = await api.rewindChatToMessage(selectedBook.id, messageId);
      setMessages(remaining);
      await refreshBooks();
    } catch (e) {
      reportError(e);
    }
  };

  const handleUpdateStoryMemory = async (memory: string) => {
    if (!selectedBook) return;
    try {
      const updated = await api.updateBookStoryMemory(selectedBook.id, memory);
      setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    } catch (e) {
      reportError(e);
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

  const handleToggleImageFavorite = async (imageId: string) => {
    try {
      const nextFav = await api.toggleImageFavorite(imageId);
      setImages((prev) =>
        prev.map((img) => (img.id === imageId ? { ...img, isFavorite: nextFav } : img))
      );
      setPreviewImage((prev) =>
        prev && prev.id === imageId ? { ...prev, isFavorite: nextFav } : prev
      );
    } catch (e) {
      reportError(e);
    }
  };

  const handleDeleteImage = async (imageId: string) => {
    if (!selectedBook) return;
    const ok = await askConfirm({
      title: "이미지 삭제",
      description: "이 이미지를 보관함에서 삭제할까요?",
      confirmLabel: "삭제",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteImage(imageId);
      setImages((prev) => prev.filter((i) => i.id !== imageId));
      setPreviewImage((prev) => (prev?.id === imageId ? null : prev));
      if (pinnedBgByBook[selectedBook.id] === imageId) {
        handlePinBackgroundImage(selectedBook.id, null);
      }
      await refreshBooks();
    } catch (e) {
      reportError(e);
    }
  };

  const handleDeleteImages = async (imageIds: string[]): Promise<boolean> => {
    if (!selectedBook || imageIds.length === 0) return false;
    const ok = await askConfirm({
      title: "선택한 이미지 삭제",
      description: `선택한 이미지 ${imageIds.length}장을 보관함에서 삭제할까요? (복구할 수 없어요)`,
      confirmLabel: `${imageIds.length}장 삭제`,
      destructive: true,
    });
    if (!ok) return false;
    try {
      await api.deleteImages(imageIds);
      const idSet = new Set(imageIds);
      setImages((prev) => prev.filter((i) => !idSet.has(i.id)));
      setPreviewImage((prev) => (prev && idSet.has(prev.id) ? null : prev));
      const pinned = pinnedBgByBook[selectedBook.id];
      if (pinned && idSet.has(pinned)) {
        handlePinBackgroundImage(selectedBook.id, null);
      }
      await refreshBooks();
      return true;
    } catch (e) {
      reportError(e);
      return false;
    }
  };

  const handleDeleteAllBookImages = async (): Promise<boolean> => {
    if (!selectedBook || images.length === 0) return false;
    const ok = await askConfirm({
      title: "보관함 이미지 전체 삭제",
      description: `「${selectedBook.title}」 보관함의 이미지 ${images.length}장을 모두 삭제할까요? (복구할 수 없어요)`,
      confirmLabel: "전체 삭제",
      destructive: true,
    });
    if (!ok) return false;
    try {
      await api.deleteAllBookImages(selectedBook.id);
      setImages([]);
      setPreviewImage(null);
      handlePinBackgroundImage(selectedBook.id, null);
      await refreshBooks();
      return true;
    } catch (e) {
      reportError(e);
      return false;
    }
  };

  const handleExportBookImages = async (
    imageIds: string[],
    format: "folder" | "zip"
  ): Promise<ExportImagesResult | null> => {
    if (!selectedBook || imageIds.length === 0) return null;
    try {
      return await api.exportBookImages(selectedBook.id, imageIds, format);
    } catch (e) {
      reportError(e);
      return null;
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

  const handleToggleStudioImageFavorite = async (imageId: string) => {
    try {
      const nextFav = await api.toggleStudioImageFavorite(imageId);
      setStudioImages((prev) =>
        prev.map((img) => (img.id === imageId ? { ...img, isFavorite: nextFav } : img))
      );
    } catch (e) {
      reportError(e);
    }
  };

  const handleSendStudioImageToBook = async (
    studioImageId: string,
    bookId: string,
    target: "library" | "cover" | "character",
    characterId?: string
  ): Promise<string | null> => {
    try {
      const msg = await api.sendStudioImageToBook(studioImageId, bookId, target, characterId);
      await refreshBooks();
      if (selectedBookIdRef.current === bookId) {
        await refreshBookData(bookId);
      }
      return msg;
    } catch (e) {
      reportError(e);
      return null;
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

  const handleDeleteStudioImages = async (imageIds: string[]): Promise<boolean> => {
    if (imageIds.length === 0) return false;
    const ok = await askConfirm({
      title: "선택한 이미지 삭제",
      description: `선택한 스튜디오 이미지 ${imageIds.length}장을 삭제할까요? (복구할 수 없어요)`,
      confirmLabel: `${imageIds.length}장 삭제`,
      destructive: true,
    });
    if (!ok) return false;
    try {
      await api.deleteStudioImages(imageIds);
      const idSet = new Set(imageIds);
      setStudioImages((prev) => prev.filter((i) => !idSet.has(i.id)));
      return true;
    } catch (e) {
      reportError(e);
      return false;
    }
  };

  const handleDeleteAllStudioImages = async (): Promise<boolean> => {
    if (studioImages.length === 0) return false;
    const ok = await askConfirm({
      title: "스튜디오 이미지 전체 삭제",
      description: `이미지 스튜디오에 저장된 이미지 ${studioImages.length}장을 모두 삭제할까요? (복구할 수 없어요)`,
      confirmLabel: "전체 삭제",
      destructive: true,
    });
    if (!ok) return false;
    try {
      await api.deleteAllStudioImages();
      setStudioImages([]);
      return true;
    } catch (e) {
      reportError(e);
      return false;
    }
  };

  const handleExportStudioImages = async (
    imageIds: string[],
    format: "folder" | "zip"
  ): Promise<ExportImagesResult | null> => {
    if (imageIds.length === 0) return null;
    try {
      return await api.exportStudioImages(imageIds, format);
    } catch (e) {
      reportError(e);
      return null;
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
    if (settings) {
      void api
        .saveSettings({
          agyPath: settings.agyPath,
          defaultModel: settings.defaultModel,
          defaultEffort: settings.defaultEffort,
          playerGender: settings.playerGender,
          chatProvider:
            (settings.chatProvider as "agy" | "embedded" | "openai_compat") || "agy",
          llmBaseUrl: settings.llmBaseUrl,
          llmApiKey: settings.llmApiKey,
          llmModel: settings.llmModel,
          llmTemperature: settings.llmTemperature,
          embeddedChatModel: settings.embeddedChatModel,
          embeddedLlmGpu: settings.embeddedLlmGpu,
          geminiSupportEnabled: settings.geminiSupportEnabled,
          llmModelsDir: settings.llmModelsDir,
          imagePromptProvider:
            (settings.imagePromptProvider as "same" | "embedded" | "openai_compat") ||
            "same",
          imagePromptBaseUrl: settings.imagePromptBaseUrl,
          imagePromptApiKey: settings.imagePromptApiKey,
          imagePromptModel: settings.imagePromptModel,
          imageProvider: (settings.imageProvider as "agy" | "comfyui") || "agy",
          comfyuiUrl: settings.comfyuiUrl,
          comfyuiCheckpoint: settings.comfyuiCheckpoint,
          comfyuiLora: settings.comfyuiLora,
          comfyuiLoraStrength: settings.comfyuiLoraStrength,
          comfyuiWidth: settings.comfyuiWidth,
          comfyuiHeight: settings.comfyuiHeight,
          comfyuiSteps: settings.comfyuiSteps,
          comfyuiCfg: settings.comfyuiCfg,
          comfyuiNegativePrompt: settings.comfyuiNegativePrompt,
          setupCompleted: settings.setupCompleted,
          blurMedia: next,
          useImageBackground,
          performancePreset:
            (settings.performancePreset as "auto" | "low" | "balanced" | "high") || "auto",
        })
        .then(setSettings)
        .catch(() => {});
    }
  };

  const handleToggleImageBackground = (next: boolean) => {
    setUseImageBackground(next);
    try {
      localStorage.setItem("storychat_use_img_bg", next ? "1" : "0");
    } catch {
      // ignore
    }
    if (settings) {
      void api
        .saveSettings({
          agyPath: settings.agyPath,
          defaultModel: settings.defaultModel,
          defaultEffort: settings.defaultEffort,
          playerGender: settings.playerGender,
          chatProvider:
            (settings.chatProvider as "agy" | "embedded" | "openai_compat") || "agy",
          llmBaseUrl: settings.llmBaseUrl,
          llmApiKey: settings.llmApiKey,
          llmModel: settings.llmModel,
          llmTemperature: settings.llmTemperature,
          embeddedChatModel: settings.embeddedChatModel,
          embeddedLlmGpu: settings.embeddedLlmGpu,
          geminiSupportEnabled: settings.geminiSupportEnabled,
          llmModelsDir: settings.llmModelsDir,
          imagePromptProvider:
            (settings.imagePromptProvider as "same" | "embedded" | "openai_compat") ||
            "same",
          imagePromptBaseUrl: settings.imagePromptBaseUrl,
          imagePromptApiKey: settings.imagePromptApiKey,
          imagePromptModel: settings.imagePromptModel,
          imageProvider: (settings.imageProvider as "agy" | "comfyui") || "agy",
          comfyuiUrl: settings.comfyuiUrl,
          comfyuiCheckpoint: settings.comfyuiCheckpoint,
          comfyuiLora: settings.comfyuiLora,
          comfyuiLoraStrength: settings.comfyuiLoraStrength,
          comfyuiWidth: settings.comfyuiWidth,
          comfyuiHeight: settings.comfyuiHeight,
          comfyuiSteps: settings.comfyuiSteps,
          comfyuiCfg: settings.comfyuiCfg,
          comfyuiNegativePrompt: settings.comfyuiNegativePrompt,
          setupCompleted: settings.setupCompleted,
          blurMedia,
          useImageBackground: next,
          performancePreset:
            (settings.performancePreset as "auto" | "low" | "balanced" | "high") || "auto",
        })
        .then(setSettings)
        .catch(() => {});
    }
  };

  useEffect(() => {
    if (openingDone && settings && !autoWizardCheckedRef.current) {
      autoWizardCheckedRef.current = true;
      if (!settings.setupCompleted) {
        setSetupWizardOpen(true);
      }
    }
  }, [openingDone, settings]);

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
        isVoiceStudioMode={isVoiceStudioMode}
        activeTab={activeTab}
        imageCount={images.length}
        workCount={works.length}
        updateInfo={updateInfo}
        onSelectTab={setActiveTab}
        onOpenStoryChat={handleGoHome}
        onOpenUpdateModal={() => setUpdateModalOpen(true)}
      />

      {/* Body Split */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        {!openingDone && (
          <OpeningSplash
            progress={openingProgress}
            statusText={openingStatusText}
            steps={startupSteps}
            isReady={openingReady}
            onBeginReveal={() => setOpeningRevealing(true)}
            onComplete={() => setOpeningDone(true)}
          />
        )}

        <Sidebar
          books={books}
          selectedBookId={selectedBookId}
          isImageStudioMode={isImageStudioMode}
          isVoiceStudioMode={isVoiceStudioMode}
          studioImageCount={studioImages.length}
          agyStatus={agyStatus}
          blurMedia={blurMedia}
          onToggleBlurMedia={() => handleToggleBlurMedia(!blurMedia)}
          onSelectBook={(id) => {
            setIsImageStudioMode(false);
            setIsVoiceStudioMode(false);
            setSelectedBookId(id);
            setErrorBanner(null);
          }}
          onOpenStoryChat={handleGoHome}
          onOpenImageStudio={() => {
            setIsVoiceStudioMode(false);
            setIsImageStudioMode(true);
            setErrorBanner(null);
          }}
          onOpenVoiceStudio={() => {
            setIsImageStudioMode(false);
            setIsVoiceStudioMode(true);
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

          {isVoiceStudioMode ? (
            <Suspense fallback={<div className="flex-1 bg-[#0F0F11]" />}>
              <VoiceStudio onOpenInExplorer={handleOpenInExplorer} />
            </Suspense>
          ) : isImageStudioMode ? (
            <Suspense fallback={<div className="flex-1 bg-[#0F0F11]" />}>
              <ImageStudio
                settings={settings}
                books={books}
                images={studioImages}
                isGenerating={isGeneratingStudioImg}
                progressText={studioImgProgress}
                blurMedia={blurMedia}
                onToggleBlurMedia={handleToggleBlurMedia}
                onGenerate={handleGenerateStudioImage}
                onEditImage={handleOpenEditStudio}
                onAnimateImage={handleOpenAnimateStudio}
                onToggleFavorite={handleToggleStudioImageFavorite}
                onSendToBook={handleSendStudioImageToBook}
                onDelete={handleDeleteStudioImage}
              onDeleteSelected={handleDeleteStudioImages}
              onDeleteAll={handleDeleteAllStudioImages}
              onExportSelected={handleExportStudioImages}
              onOpenInExplorer={handleOpenInExplorer}
              />
            </Suspense>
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
                  onStartOpening={() => handleStartOpening(false)}
                  onSendMessage={(content) => handleSendMessage(content, false)}
                  autoPlayActive={autoPlayActive}
                  autoPlayMaxTurns={autoPlayMaxTurns}
                  autoPlayTurnsDone={autoPlayTurnsDone}
                  autoPlayMode={autoPlayMode}
                  autoPlayStatus={autoPlayStatus}
                  onToggleAutoPlay={handleToggleAutoPlay}
                  onChangeAutoPlayMaxTurns={setAutoPlayMaxTurns}
                  onChangeAutoPlayMode={setAutoPlayMode}
                  onRefreshChoices={handleRefreshChoices}
                  onRegenerateLastTurn={handleRegenerateLastTurn}
                  onUpdateMessageContent={handleUpdateMessageContent}
                  onRewindToMessage={handleRewindToMessage}
                  onUpdateStoryMemory={handleUpdateStoryMemory}
                  onGenerateImageForMessage={(msg, customPrompt) =>
                    triggerImageGeneration(
                      selectedBook.id,
                      msg,
                      customPrompt,
                      Boolean(customPrompt?.trim())
                    )
                  }
                  onRepairImage={(selectedBook.imageProvider || settings?.imageProvider) === "comfyui"
                    ? async (img, repair) => {
                        const id = img.messageId;
                        if (!id) return;
                        setGeneratingImageMsgIds(prev => ({ ...prev, [id]: "선택한 부분을 보정하고 있어요…" }));
                        try {
                          const result = await api.repairSceneImage(repair);
                          if (selectedBookIdRef.current === img.bookId) {
                            setImages(prev => [result, ...prev.filter(item => item.id !== result.id)]);
                          }
                          await refreshBooks();
                        } catch (err) {
                          reportError(err);
                        } finally {
                          setGeneratingImageMsgIds(prev => {
                            const updated = { ...prev };
                            delete updated[id];
                            return updated;
                          });
                        }
                      }
                    : undefined}
                  onAnimateLibraryImage={handleOpenAnimateLibrary}
                  onResetChat={handleResetChat}
                  onToggleAutoImage={async (next) =>
                    handleUpdateBook({ id: selectedBook.id, autoImage: next })
                  }
                  onToggleIsAdult={async (next) =>
                    handleUpdateBook({ id: selectedBook.id, isAdult: next })
                  }
                  onChangeAdultIntensity={async (next: AdultIntensity) =>
                    handleUpdateBook({ id: selectedBook.id, adultIntensity: next })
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
                <Suspense fallback={<div className="flex-1 bg-[#0F0F11]" />}>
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
                    onEditImage={handleOpenEditLibrary}
                    onAnimateImage={handleOpenAnimateLibrary}
                    onToggleFavorite={handleToggleImageFavorite}
                    onDeleteImage={handleDeleteImage}
                    onDeleteImages={handleDeleteImages}
                    onDeleteAllImages={handleDeleteAllBookImages}
                    onExportImages={handleExportBookImages}
                    onOpenInExplorer={handleOpenInExplorer}
                  />
                </Suspense>
              )}

              {activeTab === "studio" && (
                <Suspense fallback={<div className="flex-1 bg-[#0F0F11]" />}>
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
                </Suspense>
              )}
            </>
          ) : books.length > 0 ? (
            <Suspense fallback={<div className="flex-1 bg-[#0E0E11]" />}>
              <LibraryHome
                books={books}
                studioImageCount={studioImages.length}
                blurMedia={blurMedia}
                onSelectBook={(id) => {
                  setIsImageStudioMode(false);
                  setIsVoiceStudioMode(false);
                  setSelectedBookId(id);
                  setActiveTab("chat");
                  setErrorBanner(null);
                }}
                onCreateBook={() => {
                  setEditingBook(null);
                  setBookModalOpen(true);
                }}
                onEditBook={(b) => {
                  setEditingBook(b);
                  setBookModalOpen(true);
                }}
                onDeleteBook={(b) => void handleDeleteBook(b)}
                onOpenImageStudio={() => {
                  setIsVoiceStudioMode(false);
                  setIsImageStudioMode(true);
                  setErrorBanner(null);
                }}
              />
            </Suspense>
          ) : openingDone || openingRevealing ? (
            <MysticWelcomeStage
              onCreateBook={() => {
                setEditingBook(null);
                setBookModalOpen(true);
              }}
            />
          ) : (
            <div className="flex-1 min-h-0 bg-[#060504]" />
          )}
        </main>
      </div>

      {/* Lazy-Mounted Modals (0 DOM & 0 JS overhead until opened!) */}
      <Suspense fallback={null}>
        {bookModalOpen && (
          <BookModal
            open={bookModalOpen}
            editingBook={editingBook}
            defaultPlayerGender={settings?.playerGender || ""}
            defaultPlayerName={settings?.playerName || ""}
            defaultPlayerPersona={settings?.playerPersona || ""}
            savedPersonas={settings?.savedPersonas || []}
            defaultImageProvider={
              settings?.imageProvider === "comfyui" ? "comfyui" : "agy"
            }
            defaultImageModel={settings?.comfyuiCheckpoint || ""}
            defaultLoraName={settings?.comfyuiLora || ""}
            defaultLoraStrength={settings?.comfyuiLoraStrength ?? 0.75}
            agyAvailable={agyStatus?.available ?? false}
            onClose={() => setBookModalOpen(false)}
            onCreate={handleCreateBook}
            onUpdate={handleUpdateBook}
          />
        )}

        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            settings={settings}
            agyStatus={agyStatus}
            updateInfo={updateInfo}
            checkingUpdate={checkingUpdate}
            onClose={() => setSettingsOpen(false)}
            onSave={handleSaveSettings}
            onReloadSettings={(next) => {
              setSettings(next);
              setBlurMedia(next.blurMedia);
              setUseImageBackground(next.useImageBackground);
            }}
            onOpenSetupWizard={() => setSetupWizardOpen(true)}
            onRecheckAgy={recheckAgy}
            onCheckUpdate={() => checkForUpdates(true)}
            onOpenUpdateModal={() => setUpdateModalOpen(true)}
            onOpenDataDir={handleOpenInExplorer}
            onDataRestored={async () => {
              const [freshSettings, freshBooks, freshStudio] = await Promise.all([
                api.getSettings(),
                api.listBooks(),
                api.listStudioImages(),
              ]);
              setSettings(freshSettings);
              setBlurMedia(freshSettings.blurMedia);
              setUseImageBackground(freshSettings.useImageBackground);
              setBooks(freshBooks);
              setStudioImages(freshStudio);
              setSelectedBookId(freshBooks[0]?.id ?? null);
            }}
          />
        )}

        {settings && setupWizardOpen && (
          <SetupWizard
            open={setupWizardOpen}
            settings={settings}
            agyAvailable={agyStatus?.available ?? false}
            blurMedia={blurMedia}
            onSaveSettings={handleSaveSettings}
            onChangeBlurMedia={handleToggleBlurMedia}
            onClose={() => setSetupWizardOpen(false)}
          />
        )}

        {updateModalOpen && (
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
        )}

        {animateTarget && (
          <AnimateDialog
            target={animateTarget}
            isAnimating={isAnimatingImage}
            progressText={animateProgress}
            onClose={() => setAnimateTarget(null)}
            onStartAnimate={handleStartAnimate}
          />
        )}

        {editTarget && (
          <ImageEditDialog
            target={editTarget}
            isEditing={isEditingImage}
            progressText={editProgress}
            onClose={() => setEditTarget(null)}
            onRunEdit={handleRunImageEdit}
          />
        )}
      </Suspense>

      <ConfirmDialog
        state={confirmState}
        onConfirm={() => resolveConfirm(true)}
        onCancel={() => resolveConfirm(false)}
      />

      <DownloadDock />
    </div>
  );
};

export default App;
