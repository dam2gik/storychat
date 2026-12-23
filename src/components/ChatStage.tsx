import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  Compass,
  EyeOff,
  Film,
  History,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Lock,
  Music,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  UserRound,
  Users,
  Volume2,
  VolumeX,
  Wallpaper,
  Wand2,
  X,
} from "lucide-react";
import { BGM_TRACKS, bgmEngine, ttsEngine, type BgmTrackId } from "@/lib/audioEngine";
import {
  ADULT_INTENSITY_OPTIONS,
  isAnimatedImagePath,
  type AdultIntensity,
  type Book,
  type CharacterProfile,
  type LibraryImage,
  type Message,
  type UpsertCharacterInput,
} from "../types";
import { toAssetUrl } from "../api";
import { RepairDialog } from "./RepairDialog";
import { ThumbImg } from "./ThumbImg";
import { parseStorySegments, speakerPalette } from "../utils/storyParser";
import { CharacterSheetDialog } from "./CharacterSheetDialog";
import { LorebookAccordion } from "./LorebookAccordion";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

interface ChatStageProps {
  book: Book;
  messages: Message[];
  images: LibraryImage[];
  characters: CharacterProfile[];
  generatingCharIds: Record<string, boolean>;
  isStreamingChat: boolean;
  streamingText: string;
  isRefreshingChoices: boolean;
  generatingImageMsgIds: Record<string, string>;
  blurMedia: boolean;
  onToggleBlurMedia: (next: boolean) => void;
  useImageBackground: boolean;
  pinnedBackgroundImageId: string | null;
  onToggleImageBackground: (next: boolean) => void;
  onPinBackgroundImage: (imageId: string | null) => void;
  onStartOpening: () => Promise<void>;
  onSendMessage: (content: string) => Promise<void>;
  autoPlayActive: boolean;
  autoPlayMaxTurns: number;
  autoPlayTurnsDone: number;
  autoPlayMode: "choices" | "continue";
  autoPlayStatus: "" | "running" | "waiting_image" | "countdown";
  onToggleAutoPlay: (next: boolean) => void;
  onChangeAutoPlayMaxTurns: (max: number) => void;
  onChangeAutoPlayMode: (mode: "choices" | "continue") => void;
  onRefreshChoices: (messageId: string) => Promise<void>;
  onRegenerateLastTurn: () => Promise<void>;
  onUpdateMessageContent: (messageId: string, content: string) => Promise<void>;
  onRewindToMessage: (messageId: string) => Promise<void>;
  onUpdateStoryMemory: (memory: string) => Promise<void>;
  onGenerateImageForMessage: (message: Message, customPrompt?: string) => Promise<void>;
  onRepairImage?: (img: LibraryImage, repair: import("../types").DetailRepair) => Promise<void>;
  onAnimateLibraryImage: (img: LibraryImage) => void;
  onResetChat: () => Promise<void>;
  onToggleAutoImage: (next: boolean) => Promise<void>;
  onToggleIsAdult: (next: boolean) => Promise<void>;
  onChangeAdultIntensity: (next: AdultIntensity) => Promise<void>;
  onEditBook: () => void;
  onSelectImagePreview: (img: LibraryImage) => void;
  onGoToStudio: () => void;
  onUpsertCharacter: (input: UpsertCharacterInput) => Promise<CharacterProfile | null>;
  onDeleteCharacter: (characterId: string) => Promise<void>;
  onGenerateCharacterDesign: (characterId: string) => Promise<CharacterProfile | null>;
  onGenerateCharacterAvatar: (
    characterId: string,
    randomizeSeed?: boolean
  ) => Promise<CharacterProfile | null>;
  onGenerateAllMissingAvatars: () => Promise<void>;
}

function findMatchingCharacter(
  speaker: string | undefined,
  characters: CharacterProfile[]
): CharacterProfile | null {
  if (!speaker || characters.length === 0) return null;
  const s = speaker.trim().toLowerCase();
  if (!s) return null;

  // 1. Exact match
  for (const c of characters) {
    if (c.name.trim().toLowerCase() === s) return c;
  }
  // 2. Substring or token match (e.g. "엘레나" <-> "엘레나 폰 하르트")
  for (const c of characters) {
    const cnLower = c.name.trim().toLowerCase();
    if (!cnLower) continue;
    if (cnLower.includes(s) || s.includes(cnLower)) return c;
    const tokens = cnLower.split(/\s+/).filter((t) => t.length >= 2);
    if (tokens.some((t) => s.includes(t))) return c;
  }
  return null;
}

function inferSpeakerFromContext(
  segments: ReturnType<typeof parseStorySegments>,
  idx: number,
  characters: CharacterProfile[]
): CharacterProfile | null {
  if (characters.length === 0) return null;
  const prev = idx > 0 ? segments[idx - 1] : null;
  const next = idx + 1 < segments.length ? segments[idx + 1] : null;
  const prevText = prev?.type === "narration" ? prev.text : "";
  const nextText = next?.type === "narration" ? next.text : "";

  // Check if the immediately preceding line explicitly attributes speech to the player ("당신은 ... 말했다", "나는 ... 말했다")
  const prevLastLine = prevText.trim().split(/\r?\n/).pop()?.trim() ?? "";
  if (
    /^(?:당신은|당신이|나는|내가)(?=\s|[,，])/.test(prevLastLine) &&
    /(?:말했다|속삭였다|물었다|대답했다|중얼거렸다|입을 열었다|[:：]$)/.test(prevLastLine)
  ) {
    return characters.find((c) => c.isProtagonist) ?? null;
  }

  // Look for an explicit character name mentioned in the preceding or following narration
  const npcs = characters.filter((c) => !c.isProtagonist);
  const findMentionedNpc = (text: string): CharacterProfile | null => {
    if (!text) return null;
    const lower = text.toLowerCase();
    let best: { char: CharacterProfile; pos: number } | null = null;
    for (const c of npcs) {
      const name = c.name.trim().toLowerCase();
      if (!name) continue;
      const pos = lower.lastIndexOf(name);
      if (pos !== -1 && (!best || pos > best.pos)) {
        best = { char: c, pos };
      }
    }
    return best?.char ?? null;
  };

  const fromPrev = findMentionedNpc(prevText);
  if (fromPrev) return fromPrev;

  const fromNext = findMentionedNpc(nextText);
  if (fromNext) return fromNext;

  // Check gender pronoun hints ("그녀는"/"그는") when only one matching NPC exists
  const combined = `${prevLastLine} ${nextText.slice(0, 120)}`;
  if (combined.includes("그녀")) {
    const females = npcs.filter((c) => c.gender === "female");
    if (females.length === 1) return females[0];
  }
  if (combined.includes("그는") || combined.includes("그가")) {
    const males = npcs.filter((c) => c.gender === "male");
    if (males.length === 1) return males[0];
  }

  // If there is only a single NPC in the entire book and no player speech attribution, infer them
  if (npcs.length === 1) {
    return npcs[0];
  }
  return null;
}

const REMARK_PLUGINS = [remarkGfm];

const StorySceneContent = React.memo<{
  content: string;
  playerName: string;
  streaming?: boolean;
  overBackground: boolean;
  characters: CharacterProfile[];
  generatingCharIds: Record<string, boolean>;
  onClickSpeakerAvatar: (matched: CharacterProfile | null, speakerName?: string) => void;
}>(({
  content,
  playerName,
  streaming = false,
  overBackground,
  characters,
  generatingCharIds,
  onClickSpeakerAvatar,
}) => {
  const segments = useMemo(() => parseStorySegments(content, streaming), [content, streaming]);

  return (
    <div className="space-y-3.5">
      {segments.map((seg, idx) => {
        if (seg.type === "narration") {
          return (
            <div
              key={idx}
              className={cn(
                "px-1 text-[13.5px] leading-[1.82] chat-prose",
                overBackground ? "text-zinc-200" : "text-zinc-400"
              )}
            >
              <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{seg.text}</ReactMarkdown>
            </div>
          );
        }

        const explicitMatched = findMatchingCharacter(seg.speaker, characters);
        const inferredChar =
          !seg.speaker && !explicitMatched
            ? inferSpeakerFromContext(segments, idx, characters)
            : null;
        const matchedChar = explicitMatched ?? inferredChar;
        const displaySpeaker = seg.speaker || matchedChar?.name || "";
        const isPlayer = Boolean(matchedChar?.isProtagonist ||
          (seg.speaker && seg.speaker === playerName?.trim()));
        const palette = speakerPalette(isPlayer ? "" : displaySpeaker);
        const avatarUrl = toAssetUrl(matchedChar?.avatarImagePath);
        const isGeneratingThis = matchedChar ? Boolean(generatingCharIds[matchedChar.id]) : false;

        // If speaker is genuinely unknown (no explicit name and couldn't be inferred),
        // render a clean quoted dialogue box WITHOUT a confusing anonymous circle avatar!
        if (!displaySpeaker && !matchedChar) {
          return (
            <div key={idx} className="max-w-[88%] pl-3 border-l-2 border-amber-400/35">
              <div
                className={cn(
                  "px-4 py-2.5 rounded-xl border text-[14px] leading-[1.68] shadow-sm",
                  overBackground
                    ? "bg-black/75 border-white/[0.14] text-white"
                    : "bg-[#1C1D22] border-white/[0.09] text-zinc-100"
                )}
              >
                <span className="whitespace-pre-wrap break-keep [overflow-wrap:anywhere]">{seg.text}</span>
              </div>
            </div>
          );
        }

        return (
          <div
            key={idx}
            className={cn("flex items-start gap-2.5 max-w-[88%]", isPlayer && "ml-auto flex-row-reverse")}
          >
            <button
              type="button"
              onClick={() => onClickSpeakerAvatar(matchedChar, displaySpeaker)}
              title={
                matchedChar
                  ? `${matchedChar.name} 프로필 · 고정 디자인 보기`
                  : `${displaySpeaker} 프로필 이미지 만들기`
              }
              className={cn(
                "group/av relative w-9 h-9 rounded-full overflow-hidden border flex items-center justify-center shrink-0 mt-0.5 transition cursor-pointer shadow-sm",
                avatarUrl
                  ? "border-white/[0.18] bg-[#141418] hover:ring-2 hover:ring-amber-400/50"
                  : cn(palette.avatar, "hover:brightness-125")
              )}
            >
              {isGeneratingThis ? (
                <Loader2 className="w-4 h-4 text-amber-300 animate-spin" />
              ) : avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={matchedChar?.name || displaySpeaker}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <>
                  <UserRound className="w-4 h-4 transition group-hover/av:opacity-0" />
                  <Sparkles className="w-3.5 h-3.5 text-amber-300 absolute opacity-0 group-hover/av:opacity-100 transition" />
                </>
              )}
            </button>

            <div className="min-w-0">
              {displaySpeaker && (
                <div className={cn("flex items-center gap-1.5 mb-1", isPlayer ? "justify-end mr-1" : "ml-1")}>
                  <span className={cn("text-[11px] font-semibold", palette.name)}>
                    {displaySpeaker}
                  </span>
                  {matchedChar?.lockDesign && matchedChar.visualDesign.trim() && (
                    <Lock className="w-2.5 h-2.5 text-amber-300/70" />
                  )}
                </div>
              )}
              <div
                className={cn(
                  "relative px-4 py-2.5 rounded-2xl border text-[14px] leading-[1.68] shadow-sm",
                  isPlayer ? "rounded-tr-[4px] border-amber-400/25 text-amber-50" : "rounded-tl-[4px] border-white/[0.12] text-zinc-100",
                  overBackground ? "bg-black/80" : isPlayer ? "bg-[#2B2620]" : "bg-[#1C1D22]"
                )}
              >
                <span className="whitespace-pre-wrap break-keep [overflow-wrap:anywhere]">{seg.text}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
});

const ChatComposer = React.memo<{
  isStreamingChat: boolean;
  hasActiveBg: boolean;
  onSendMessage: (content: string) => Promise<void>;
}>(({ isStreamingChat, hasActiveBg, onSendMessage }) => {
  const [input, setInput] = useState("");

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = input.trim();
    if (!text || isStreamingChat) return;
    setInput("");
    await onSendMessage(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={cn(
        "relative z-10 px-5 py-3 border-t border-white/[0.08]",
        hasActiveBg ? "bg-black/72 backdrop-blur-md" : "bg-[#121214]"
      )}
    >
      <div className="max-w-[700px] mx-auto flex items-end gap-2 bg-[#1A1A1E] border border-white/[0.09] focus-within:border-white/[0.24] rounded-xl px-3 py-2 transition">
        <textarea
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isStreamingChat}
          placeholder="다음 대사나 행동을 입력하세요... (Enter 전송, Shift+Enter 줄바꿈)"
          className="flex-1 bg-transparent py-1 text-[13.5px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none resize-none max-h-32 leading-relaxed"
        />
        <Button
          type="submit"
          size="icon"
          disabled={isStreamingChat || !input.trim()}
          title="보내기"
          className="shrink-0"
        >
          {isStreamingChat ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <ArrowUp className="w-4 h-4 stroke-[2.2]" />
          )}
        </Button>
      </div>
    </form>
  );
});

export const ChatStage: React.FC<ChatStageProps> = ({
  book,
  messages,
  images,
  characters,
  generatingCharIds,
  isStreamingChat,
  streamingText,
  isRefreshingChoices,
  generatingImageMsgIds,
  blurMedia,
  onToggleBlurMedia,
  useImageBackground,
  pinnedBackgroundImageId,
  onToggleImageBackground,
  onPinBackgroundImage,
  onStartOpening,
  onSendMessage,
  autoPlayActive,
  autoPlayMaxTurns,
  autoPlayTurnsDone,
  autoPlayMode,
  autoPlayStatus,
  onToggleAutoPlay,
  onChangeAutoPlayMaxTurns,
  onChangeAutoPlayMode,
  onRefreshChoices,
  onRegenerateLastTurn,
  onUpdateMessageContent,
  onRewindToMessage,
  onUpdateStoryMemory,
  onGenerateImageForMessage,
  onRepairImage,
  onAnimateLibraryImage,
  onResetChat,
  onToggleAutoImage,
  onToggleIsAdult,
  onChangeAdultIntensity,
  onEditBook,
  onSelectImagePreview,
  onGoToStudio,
  onUpsertCharacter,
  onDeleteCharacter,
  onGenerateCharacterDesign,
  onGenerateCharacterAvatar,
  onGenerateAllMissingAvatars,
}) => {
  const [showInfoPanel, setShowInfoPanel] = useState(true);
  const [promptEditMsgId, setPromptEditMsgId] = useState<string | null>(null);
  const [customPromptDraft, setCustomPromptDraft] = useState("");
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgDraft, setEditingMsgDraft] = useState("");
  const [savingMsgEdit, setSavingMsgEdit] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState(book.storyMemory || "");
  const [savingMemory, setSavingMemory] = useState(false);
  const [memorySavedFlash, setMemorySavedFlash] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Audio: TTS narration + Ambient BGM
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(() => {
    try {
      return localStorage.getItem("storychat_auto_tts") === "1";
    } catch {
      return false;
    }
  });
  const [bgmTrack, setBgmTrack] = useState<BgmTrackId>(() => {
    try {
      return (localStorage.getItem("storychat_bgm_track") as BgmTrackId) || "off";
    } catch {
      return "off";
    }
  });
  const [bgmVolume, setBgmVolume] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("storychat_bgm_vol"));
      return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.25;
    } catch {
      return 0.25;
    }
  });
  const lastSpokenAutoRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem("storychat_auto_tts", autoSpeak ? "1" : "0");
    } catch {}
  }, [autoSpeak]);

  useEffect(() => {
    try {
      localStorage.setItem("storychat_bgm_track", bgmTrack);
    } catch {}
    const latestAi = [...messages].reverse().find((m) => m.role === "assistant");
    bgmEngine.setTrack(bgmTrack, book.genre, latestAi?.mood, latestAi?.sceneTitle);
  }, [bgmTrack, book.id, book.genre, messages]);

  useEffect(() => {
    try {
      localStorage.setItem("storychat_bgm_vol", String(bgmVolume));
    } catch {}
    bgmEngine.setVolume(bgmVolume);
  }, [bgmVolume]);

  useEffect(() => {
    return () => {
      ttsEngine.stop();
      bgmEngine.stop();
    };
  }, []);

  useEffect(() => {
    ttsEngine.stop();
    setSpeakingMsgId(null);
    lastSpokenAutoRef.current = messages[messages.length - 1]?.id ?? null;
  }, [book.id]);

  // Auto-speak newly completed assistant message when autoSpeak is ON
  useEffect(() => {
    if (!autoSpeak || isStreamingChat) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    if (lastSpokenAutoRef.current === last.id) return;
    lastSpokenAutoRef.current = last.id;
    setSpeakingMsgId(last.id);
    ttsEngine.speakMessage(last.content, characters, {
      onEnd: () => setSpeakingMsgId((cur) => (cur === last.id ? null : cur)),
    });
  }, [autoSpeak, isStreamingChat, messages, characters]);

  const handleToggleSpeakMsg = (msg: Message) => {
    if (speakingMsgId === msg.id) {
      ttsEngine.stop();
      setSpeakingMsgId(null);
      return;
    }
    setSpeakingMsgId(msg.id);
    ttsEngine.speakMessage(msg.content, characters, {
      onEnd: () => setSpeakingMsgId((cur) => (cur === msg.id ? null : cur)),
    });
  };

  useEffect(() => {
    setMemoryDraft(book.storyMemory || "");
  }, [book.id, book.storyMemory]);

  useEffect(() => {
    setEditingMsgId(null);
    setEditingMsgDraft("");
  }, [book.id]);

  const handleSaveMsgEdit = async (msgId: string) => {
    if (!editingMsgDraft.trim() || savingMsgEdit) return;
    setSavingMsgEdit(true);
    try {
      await onUpdateMessageContent(msgId, editingMsgDraft.trim());
      setEditingMsgId(null);
      setEditingMsgDraft("");
    } finally {
      setSavingMsgEdit(false);
    }
  };

  const handleSaveMemory = async () => {
    if (savingMemory) return;
    setSavingMemory(true);
    try {
      await onUpdateStoryMemory(memoryDraft);
      setMemorySavedFlash(true);
      window.setTimeout(() => setMemorySavedFlash(false), 1800);
    } finally {
      setSavingMemory(false);
    }
  };
  const [activeCharId, setActiveCharId] = useState<string | null>(null);
  const [newCharInitialName, setNewCharInitialName] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  const activeCharacter = useMemo(
    () => (activeCharId ? characters.find((c) => c.id === activeCharId) ?? null : null),
    [characters, activeCharId]
  );

  const missingAvatarCount = useMemo(
    () => characters.filter((c) => !c.avatarImagePath).length,
    [characters]
  );
  const anyCharGenerating = Object.values(generatingCharIds).some(Boolean);

  const openCharacterSheet = useCallback((char: CharacterProfile | null, initialName = "") => {
    setActiveCharId(char?.id ?? null);
    setNewCharInitialName(initialName);
    setSheetOpen(true);
  }, []);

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
  }, [messages.length, Object.keys(generatingImageMsgIds).length]);

  useEffect(() => {
    if (streamingText) {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [streamingText]);

  const openCustomPromptEditor = (msg: Message, attachedImages: LibraryImage[] = []) => {
    const existingPrompt =
      msg.imagePrompt?.trim() || attachedImages[0]?.prompt?.trim() || "";
    setPromptEditMsgId(msg.id);
    setCustomPromptDraft(
      existingPrompt ||
        `${msg.sceneTitle || book.title} — ${msg.content.slice(0, 180)}`
    );
  };

  const submitCustomPrompt = async (msg: Message) => {
    const p = customPromptDraft.trim();
    if (!p) return;
    setPromptEditMsgId(null);
    await onGenerateImageForMessage(msg, p);
  };

  const [repairImage, setRepairImage] = useState<LibraryImage | null>(null);
  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#0F0F11]">
      {repairImage && repairImage.bookId === book.id && onRepairImage && (
        <RepairDialog image={repairImage} onClose={() => setRepairImage(null)} onApply={onRepairImage} />
      )}
      {/* Main Story Stage Column */}
      <div className="relative flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Optional Full-Bleed Scene Background Image */}
        {hasActiveBg && activeBackgroundUrl && (
          <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
            <img
              src={activeBackgroundUrl}
              alt=""
              className={cn(
                "w-full h-full object-cover transition-all duration-700",
                blurMedia ? "blur-2xl scale-110 brightness-75" : "scale-[1.02] brightness-90"
              )}
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/35 to-black/65" />
          </div>
        )}

        {/* Minimal Utility Strip */}
        <div
          className={cn(
            "relative z-10 h-10 px-5 border-b border-white/[0.06] flex items-center justify-between gap-3 shrink-0",
            hasActiveBg ? "bg-black/55 backdrop-blur-md" : "bg-[#0F0F11]/80"
          )}
        >
          <p className="text-[12px] text-zinc-400 truncate">
            {book.subtitle || book.concept}
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="xs"
              variant={autoPlayActive ? "secondary" : "ghost"}
              onClick={() => onToggleAutoPlay(!autoPlayActive)}
              title={autoPlayActive ? "자동 대화 정지" : "AI가 자동으로 이야기를 이어가요"}
              className={cn(
                autoPlayActive &&
                  "bg-emerald-500/20 border-emerald-400/45 text-emerald-100 hover:bg-emerald-500/30"
              )}
            >
              {autoPlayActive ? (
                <>
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>
                    자동 대화 중 ·{" "}
                    {autoPlayMaxTurns > 0
                      ? `${autoPlayTurnsDone}/${autoPlayMaxTurns}`
                      : `${autoPlayTurnsDone}턴`}
                  </span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" />
                  <span>자동 대화</span>
                </>
              )}
            </Button>
            <Button
              size="xs"
              variant={useImageBackground ? "secondary" : "ghost"}
              onClick={() => onToggleImageBackground(!useImageBackground)}
              title="생성된 이미지를 채팅 배경으로 사용"
              className={cn(
                useImageBackground &&
                  "bg-white/[0.14] border-white/[0.24] text-white"
              )}
            >
              <Wallpaper className="w-3 h-3" />
              <span>배경 {useImageBackground ? "ON" : "OFF"}</span>
            </Button>
            {messages.length >= 2 && (
              <Button size="xs" variant="amber" onClick={onGoToStudio}>
                <Sparkles className="w-3 h-3" />
                <span>작품으로 엮기</span>
              </Button>
            )}
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => setShowInfoPanel((v) => !v)}
              title={showInfoPanel ? "이야기 설정 닫기" : "이야기 설정 열기"}
            >
              {showInfoPanel ? (
                <PanelRightClose className="w-3.5 h-3.5" />
              ) : (
                <PanelRightOpen className="w-3.5 h-3.5" />
              )}
            </Button>
          </div>
        </div>

        {/* Scrollable Story Stage */}
        <div className="relative z-10 flex-1 overflow-y-auto px-5 py-6">
          <div className="max-w-[700px] mx-auto space-y-6">
            {/* Empty State */}
            {messages.length === 0 && !isStreamingChat && (
              <div className="my-10 p-7 rounded-2xl bg-[#151518] border border-white/[0.07] text-center shadow-lg">
                <div className="w-10 h-10 rounded-xl bg-amber-400/12 border border-amber-400/25 flex items-center justify-center mx-auto mb-3.5">
                  <BookOpen className="w-5 h-5 text-amber-300" />
                </div>
                <h2 className="text-[20px] font-semibold text-zinc-100 tracking-tight">
                  {book.title}
                </h2>
                {book.subtitle && (
                  <p className="text-[13px] text-zinc-400 mt-1">{book.subtitle}</p>
                )}
                <p className="text-[13px] text-zinc-300 leading-relaxed max-w-lg mx-auto mt-4 p-3.5 rounded-xl bg-[#101012] border border-white/[0.06] text-left whitespace-pre-wrap">
                  {book.concept}
                </p>

                <div className="mt-5 flex items-center justify-center gap-2">
                  <Button onClick={onStartOpening} disabled={isStreamingChat}>
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>첫 장면 시작하기</span>
                  </Button>
                  <Button variant="secondary" onClick={onEditBook}>
                    <Pencil className="w-3.5 h-3.5" />
                    <span>설정 수정</span>
                  </Button>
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
                    <Separator
                      className={cn("flex-1", hasActiveBg && "bg-white/20")}
                    />
                    <span
                      className={cn(
                        "text-[11px] px-2.5 py-0.5 rounded-full shrink-0",
                        hasActiveBg
                          ? "bg-black/75 text-zinc-200"
                          : "text-zinc-500"
                      )}
                    >
                      {msg.content}
                    </span>
                    <Separator
                      className={cn("flex-1", hasActiveBg && "bg-white/20")}
                    />
                  </div>
                );
              }

              if (msg.role === "user") {
                const protag = characters.find((c) => c.isProtagonist) || null;
                const protagAvatarUrl = toAssetUrl(protag?.avatarImagePath);
                const protagGenerating = protag ? Boolean(generatingCharIds[protag.id]) : false;
                const isEditingThisUser = editingMsgId === msg.id;
                const isLastMsg = messages[messages.length - 1]?.id === msg.id;
                return (
                  <div key={msg.id} className="group/umsg chat-scene-item flex items-start justify-end gap-2.5">
                    <div className="flex flex-col items-end min-w-0 max-w-[78%] w-full">
                      <div className="flex items-center gap-1.5 mb-1 mr-1">
                        {!isStreamingChat && !isEditingThisUser && (
                          <div className="opacity-0 group-hover/umsg:opacity-100 transition flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingMsgDraft(msg.content);
                              }}
                              title="내 대사/행동 수정"
                              className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            {!isLastMsg && (
                              <button
                                type="button"
                                onClick={() => void onRewindToMessage(msg.id)}
                                title="이 시점으로 되감기"
                                className="p-1 rounded hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 cursor-pointer"
                              >
                                <History className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        )}
                        <span
                          className={cn(
                            "text-[10px]",
                            hasActiveBg ? "text-zinc-200 drop-shadow" : "text-zinc-500"
                          )}
                        >
                          {protag?.name || "나"}
                        </span>
                      </div>
                      {isEditingThisUser ? (
                        <div className="w-full p-2.5 rounded-2xl bg-[#18181D] border border-amber-400/40 space-y-2 shadow-lg">
                          <Textarea
                            rows={3}
                            value={editingMsgDraft}
                            onChange={(e) => setEditingMsgDraft(e.target.value)}
                            className="text-[13px] bg-black/35"
                          />
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setEditingMsgId(null);
                                setEditingMsgDraft("");
                              }}
                            >
                              취소
                            </Button>
                            <Button
                              size="xs"
                              disabled={savingMsgEdit || !editingMsgDraft.trim()}
                              onClick={() => void handleSaveMsgEdit(msg.id)}
                            >
                              {savingMsgEdit ? "저장 중..." : "저장"}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={cn(
                            "px-4 py-2.5 rounded-2xl rounded-tr-[4px] border text-[13.5px] leading-relaxed whitespace-pre-wrap shadow-md",
                            hasActiveBg
                              ? "bg-black/80 border-amber-400/35 text-amber-50"
                              : "bg-[#2B2620] border-amber-400/20 text-[#F7F1E8]"
                          )}
                        >
                          {msg.content}
                        </div>
                      )}
                    </div>
                    {protag && (
                      <button
                        type="button"
                        onClick={() => openCharacterSheet(protag)}
                        title="주인공(나) 프로필 · 외형 설정"
                        className={cn(
                          "group/pav relative w-9 h-9 rounded-full overflow-hidden border flex items-center justify-center shrink-0 mt-4 transition cursor-pointer shadow-sm",
                          protagAvatarUrl
                            ? "border-amber-300/45 bg-[#141418] hover:ring-2 hover:ring-amber-400/50"
                            : "border-amber-400/30 bg-amber-500/15 hover:brightness-125"
                        )}
                      >
                        {protagGenerating ? (
                          <Loader2 className="w-4 h-4 text-amber-300 animate-spin" />
                        ) : protagAvatarUrl ? (
                          <img
                            src={protagAvatarUrl}
                            alt={protag.name}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <UserRound className="w-4 h-4 text-amber-200" />
                        )}
                      </button>
                    )}
                  </div>
                );
              }

              const attachedImages = imagesByMessage[msg.id] || [];
              const imgStatus = generatingImageMsgIds[msg.id];
              const isLatest = msg.id === latestAssistantId;

              return (
                <section key={msg.id} className="chat-scene-item space-y-3.5">
                  {/* Text & Dialogue Region */}
                  <div
                    className={
                      hasActiveBg
                        ? "rounded-2xl bg-black/78 border border-white/[0.12] px-5 py-4 space-y-3.5 shadow-xl"
                        : "space-y-3.5"
                    }
                  >
                    {/* Scene Header Bar */}
                    <div
                      className={cn(
                        "flex items-center justify-between gap-2",
                        hasActiveBg
                          ? "pb-2 border-b border-white/[0.08]"
                          : "pt-1.5 border-t border-white/[0.06]"
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={cn(
                            "text-[11.5px] font-semibold truncate",
                            hasActiveBg ? "text-zinc-100" : "text-zinc-300"
                          )}
                        >
                          {msg.sceneTitle || `${msg.turnIndex}번째 장면`}
                        </span>
                        {msg.mood && (
                          <Badge variant="default" className="shrink-0">
                            {msg.mood}
                          </Badge>
                        )}
                      </div>
                    </div>

                    {editingMsgId === msg.id ? (
                      <div className="p-3 rounded-xl bg-[#16161B] border border-amber-400/40 space-y-2">
                        <Textarea
                          rows={7}
                          value={editingMsgDraft}
                          onChange={(e) => setEditingMsgDraft(e.target.value)}
                          className="text-[13px] leading-relaxed bg-black/35"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] text-zinc-500">
                            수정된 내용은 다음 턴의 이야기 전개에도 그대로 반영돼요.
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setEditingMsgId(null);
                                setEditingMsgDraft("");
                              }}
                            >
                              취소
                            </Button>
                            <Button
                              size="xs"
                              disabled={savingMsgEdit || !editingMsgDraft.trim()}
                              onClick={() => void handleSaveMsgEdit(msg.id)}
                            >
                              {savingMsgEdit ? "저장 중..." : "수정 저장"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <StorySceneContent
                        content={msg.content}
                        playerName={book.playerName}
                        overBackground={hasActiveBg}
                        characters={characters}
                        generatingCharIds={generatingCharIds}
                        onClickSpeakerAvatar={openCharacterSheet}
                      />
                    )}

                    {/* Action Toolbar below the story text */}
                    <div
                      className={cn(
                        "flex flex-wrap items-center justify-end gap-1 pt-2 border-t",
                        hasActiveBg ? "border-white/[0.08]" : "border-white/[0.05]"
                      )}
                    >
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => handleToggleSpeakMsg(msg)}
                        title={speakingMsgId === msg.id ? "낭독 멈추기" : "캐릭터 목소리로 읽어주기"}
                        className={cn(
                          speakingMsgId === msg.id
                            ? "text-sky-300 bg-sky-500/15"
                            : "text-zinc-300 hover:text-white"
                        )}
                      >
                        {speakingMsgId === msg.id ? (
                          <VolumeX className="w-3 h-3 text-sky-300" />
                        ) : (
                          <Volume2 className="w-3 h-3 text-sky-300" />
                        )}
                        <span>{speakingMsgId === msg.id ? "읽기 중지" : "읽어주기"}</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={Boolean(imgStatus)}
                        onClick={() => void onGenerateImageForMessage(msg)}
                        className="text-zinc-300 hover:text-white"
                      >
                        <ImagePlus className="w-3 h-3 text-amber-300" />
                        <span>{attachedImages.length > 0 ? "이미지 재생성" : "이미지 생성"}</span>
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={Boolean(imgStatus)}
                        onClick={() => openCustomPromptEditor(msg, attachedImages)}
                      >
                        설명 수정
                      </Button>
                      {!isStreamingChat && editingMsgId !== msg.id && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditingMsgDraft(msg.content);
                          }}
                          title="이 장면의 서술/대사 직접 수정"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>내용 편집</span>
                        </Button>
                      )}
                      {!isLatest && !isStreamingChat && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => void onRewindToMessage(msg.id)}
                          title="이 장면 이후의 대화를 지우고 여기부터 다시 진행"
                          className="text-zinc-400 hover:text-rose-300"
                        >
                          <History className="w-3 h-3" />
                          <span>여기서 되감기</span>
                        </Button>
                      )}
                      {isLatest && !isStreamingChat && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => void onRegenerateLastTurn()}
                          title="이 장면 새롭게 다시 쓰기"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>다시 쓰기</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Scene Illustrations placed BELOW the scene text */}
                  {(attachedImages.length > 0 || imgStatus) && (
                    <div className="space-y-2">
                      {attachedImages.map((img) => {
                        const url = toAssetUrl(img.filePath);
                        if (!url) return null;
                        const isActiveBgImg =
                          useImageBackground && activeBackgroundImage?.id === img.id;
                        const isAnimated = isAnimatedImagePath(img.filePath);
                        return (
                          <figure
                            key={img.id}
                            onClick={() => onSelectImagePreview(img)}
                            className="group relative rounded-xl overflow-hidden border border-white/[0.1] bg-black/70 cursor-pointer shadow-lg hover:border-white/[0.2] transition"
                          >
                            <img
                              src={url}
                              alt={img.caption}
                              loading="lazy"
                              decoding="async"
                              className={cn(
                                "w-full max-h-[380px] object-cover transition duration-300",
                                blurMedia && "blur-xl group-hover:blur-none"
                              )}
                            />
                            {isAnimated && (
                              <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-emerald-500/85 text-zinc-950 font-bold text-[10px] flex items-center gap-1 shadow">
                                <Film className="w-3 h-3" />
                                <span>모션</span>
                              </span>
                            )}
                            <figcaption className="px-3 py-1.5 bg-black/80 backdrop-blur-sm border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-zinc-200 truncate">
                                {img.caption || img.sceneTitle}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {!isAnimated && onRepairImage && (
                                  <button
                                    type="button"
                                    disabled={Boolean(imgStatus)}
                                    className="px-2 py-0.5 rounded bg-teal-400/15 hover:bg-teal-400/25 text-teal-200 disabled:opacity-50"
                                    onClick={e => { e.stopPropagation(); setRepairImage(img); }}
                                  >
                                    부분 보정
                                  </button>
                                )}
                                {!isAnimated && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onAnimateLibraryImage(img);
                                    }}
                                    className="px-2 py-0.5 rounded text-[10.5px] flex items-center gap-1 bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 transition cursor-pointer"
                                    title="이 이미지를 움직이는 이미지로 변환"
                                  >
                                    <Film className="w-3 h-3" />
                                    <span>움직이게</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onPinBackgroundImage(img.id);
                                    onToggleImageBackground(true);
                                  }}
                                  className={cn(
                                    "px-2 py-0.5 rounded text-[10.5px] flex items-center gap-1 transition cursor-pointer",
                                    isActiveBgImg
                                      ? "bg-amber-400/20 text-amber-200"
                                      : "bg-white/[0.08] hover:bg-white/[0.16] text-zinc-200"
                                  )}
                                >
                                  <Wallpaper className="w-3 h-3" />
                                  <span>{isActiveBgImg ? "배경 적용됨" : "배경으로 쓰기"}</span>
                                </button>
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
                    <div className="p-3.5 rounded-xl bg-black/80 backdrop-blur-md border border-white/[0.14] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11.5px] font-medium text-zinc-200">
                          그림 설명 수정하기
                        </span>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          onClick={() => setPromptEditMsgId(null)}
                        >
                          <X className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                      <Textarea
                        rows={2}
                        value={customPromptDraft}
                        onChange={(e) => setCustomPromptDraft(e.target.value)}
                        className="text-[12px]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setPromptEditMsgId(null)}
                        >
                          취소
                        </Button>
                        <Button
                          size="xs"
                          onClick={() => void submitCustomPrompt(msg)}
                        >
                          이 설명으로 그리기
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Suggested Next Actions + Refresh Choices */}
                  {isLatest && !isStreamingChat && (
                    <div
                      className={
                        hasActiveBg
                          ? "rounded-xl bg-black/78 border border-white/[0.1] p-3"
                          : "pt-2"
                      }
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span
                          className={cn(
                            "text-[11px]",
                            hasActiveBg ? "text-zinc-300" : "text-zinc-500"
                          )}
                        >
                          다음 행동 추천
                        </span>
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={isRefreshingChoices}
                          onClick={() => void onRefreshChoices(msg.id)}
                        >
                          <RefreshCw
                            className={cn("w-3 h-3", isRefreshingChoices && "animate-spin")}
                          />
                          <span>{isRefreshingChoices ? "새 추천 만드는 중..." : "추천 다시하기"}</span>
                        </Button>
                      </div>

                      {msg.choices.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.choices.map((choice, idx) => (
                            <Button
                              key={idx}
                              variant="outline"
                              size="sm"
                              disabled={isRefreshingChoices}
                              onClick={() => void onSendMessage(choice)}
                              className={cn(
                                "h-auto py-1.5 px-3 whitespace-normal text-left font-normal leading-snug",
                                hasActiveBg &&
                                  "bg-black/65 hover:bg-white/[0.16] border-white/[0.14] text-zinc-100"
                              )}
                            >
                              {choice}
                            </Button>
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
                    ? "rounded-2xl bg-black/78 border border-white/[0.12] px-5 py-4 space-y-3 shadow-xl"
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
                  <StorySceneContent
                    content={streamingText}
                    playerName={book.playerName}
                    streaming
                    overBackground={hasActiveBg}
                    characters={characters}
                    generatingCharIds={generatingCharIds}
                    onClickSpeakerAvatar={openCharacterSheet}
                  />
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

        {/* Auto-Play Live Control Banner */}
        {autoPlayActive && (
          <div
            className={cn(
              "relative z-10 px-5 py-2 border-t border-emerald-400/20",
              hasActiveBg ? "bg-black/78 backdrop-blur-md" : "bg-[#111715]"
            )}
          >
            <div className="max-w-[700px] mx-auto flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <div className="flex items-center gap-2 text-emerald-200 min-w-0">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <span className="font-medium truncate">
                  {autoPlayStatus === "running"
                    ? "다음 장면을 자동으로 쓰고 있어요..."
                    : autoPlayStatus === "waiting_image"
                    ? "장면 일러스트가 완성되면 다음 턴으로 넘어가요..."
                    : "잠시 후 다음 장면으로 자동 진행해요..."}
                </span>
                <Badge
                  variant="secondary"
                  className="bg-emerald-500/15 border-emerald-400/30 text-emerald-200 text-[10px] shrink-0"
                >
                  {autoPlayMaxTurns > 0
                    ? `${autoPlayTurnsDone} / ${autoPlayMaxTurns}턴`
                    : `${autoPlayTurnsDone}턴 · 무제한`}
                </Badge>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="flex items-center rounded-md bg-black/40 border border-white/[0.08] p-0.5">
                  {(
                    [
                      { id: "choices", label: "선택지 자동" },
                      { id: "continue", label: "자유 전개" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onChangeAutoPlayMode(m.id)}
                      className={cn(
                        "px-2 py-0.5 rounded text-[10.5px] transition cursor-pointer",
                        autoPlayMode === m.id
                          ? "bg-white/[0.14] text-white font-medium"
                          : "text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center rounded-md bg-black/40 border border-white/[0.08] p-0.5">
                  {[
                    { n: 3, label: "3턴" },
                    { n: 5, label: "5턴" },
                    { n: 10, label: "10턴" },
                    { n: 0, label: "무제한" },
                  ].map((opt) => (
                    <button
                      key={opt.n}
                      type="button"
                      onClick={() => onChangeAutoPlayMaxTurns(opt.n)}
                      className={cn(
                        "px-1.5 py-0.5 rounded text-[10.5px] transition cursor-pointer",
                        autoPlayMaxTurns === opt.n
                          ? "bg-emerald-500/25 text-emerald-100 font-medium"
                          : "text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <Button
                  size="xs"
                  variant="destructive-ghost"
                  onClick={() => onToggleAutoPlay(false)}
                  className="h-6 px-2 bg-rose-500/15 border border-rose-500/30 text-rose-200 hover:bg-rose-500/25"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>정지</span>
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Isolated Sleek Composer (typing never re-renders chat messages!) */}
        <ChatComposer
          isStreamingChat={isStreamingChat}
          hasActiveBg={hasActiveBg}
          onSendMessage={onSendMessage}
        />
      </div>

      {/* Right Story Settings Panel: Scrollable Top + Pinned Recent Illustrations Bottom */}
      {showInfoPanel && (
        <aside className="w-[276px] shrink-0 h-full border-l border-white/[0.07] bg-[#121214] flex flex-col overflow-hidden">
          {/* Fixed Panel Header */}
          <div className="h-10 px-3.5 border-b border-white/[0.06] flex items-center justify-between shrink-0">
            <h3 className="text-[11.5px] font-semibold text-zinc-300 tracking-tight">
              이야기 설정
            </h3>
            <Button size="xs" variant="ghost" onClick={onEditBook}>
              <Pencil className="w-3 h-3" />
              <span>수정</span>
            </Button>
          </div>

          {/* Scrollable Settings & Collapsible Story Accordions */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3">
            <Accordion
              type="multiple"
              defaultValue={["concept", "characters"]}
              className="space-y-2"
            >
              <AccordionItem value="concept">
                <AccordionTrigger>
                  <Compass className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>세계관 · 컨셉</span>
                </AccordionTrigger>
                <AccordionContent>
                  <p className="pt-2 text-[12px] text-zinc-300 leading-relaxed whitespace-pre-wrap">
                    {book.concept}
                  </p>
                </AccordionContent>
              </AccordionItem>

              <AccordionItem value="characters">
                <AccordionTrigger>
                  <Users className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span>등장인물</span>
                  <Badge variant="secondary" className="ml-auto mr-1 text-[10px]">
                    {characters.length}명
                  </Badge>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="pt-2 space-y-2">
                    {characters.length === 0 ? (
                      <div className="py-3 px-2.5 rounded-lg border border-dashed border-white/[0.08] text-center text-[11px] text-zinc-500">
                        등장인물을 추가하면 프로필 이미지와 고정 외형을 설정할 수 있어요.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {characters.map((ch) => {
                          const avUrl = toAssetUrl(ch.avatarImagePath);
                          const isGen = Boolean(generatingCharIds[ch.id]);
                          const isLocked = ch.lockDesign && Boolean(ch.visualDesign.trim());
                          return (
                            <div
                              key={ch.id}
                              onClick={() => openCharacterSheet(ch)}
                              className={cn(
                                "group flex items-center gap-2.5 p-2 rounded-lg border transition cursor-pointer",
                                ch.isProtagonist
                                  ? "bg-amber-500/[0.07] hover:bg-amber-500/[0.12] border-amber-400/25 hover:border-amber-300/45"
                                  : "bg-[#131317] hover:bg-[#1C1C22] border-white/[0.06] hover:border-white/[0.14]"
                              )}
                            >
                              <div
                                className={cn(
                                  "relative w-9 h-9 rounded-full overflow-hidden border flex items-center justify-center shrink-0",
                                  ch.isProtagonist
                                    ? "border-amber-300/40 bg-amber-500/15"
                                    : "border-white/[0.12] bg-[#0D0D10]"
                                )}
                              >
                                {isGen ? (
                                  <Loader2 className="w-4 h-4 text-amber-300 animate-spin" />
                                ) : avUrl ? (
                                  <img
                                    src={avUrl}
                                    alt={ch.name}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <UserRound
                                    className={cn(
                                      "w-4 h-4",
                                      ch.isProtagonist ? "text-amber-200" : "text-zinc-500"
                                    )}
                                  />
                                )}
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1 min-w-0">
                                  <span
                                    className={cn(
                                      "text-[12px] font-semibold truncate",
                                      ch.isProtagonist ? "text-amber-100" : "text-zinc-100"
                                    )}
                                  >
                                    {ch.name}
                                  </span>
                                  {ch.isProtagonist && (
                                    <Badge
                                      variant="amber"
                                      className="px-1 py-0 text-[9px] shrink-0"
                                    >
                                      주인공
                                    </Badge>
                                  )}
                                  {ch.gender === "female" && (
                                    <Badge
                                      variant="rose"
                                      className="px-1 py-0 text-[9px] shrink-0"
                                    >
                                      여
                                    </Badge>
                                  )}
                                  {ch.gender === "male" && (
                                    <Badge
                                      variant="outline"
                                      className="px-1 py-0 text-[9px] border-sky-400/40 bg-sky-500/15 text-sky-200 shrink-0"
                                    >
                                      남
                                    </Badge>
                                  )}
                                  {ch.gender === "other" && (
                                    <Badge
                                      variant="secondary"
                                      className="px-1 py-0 text-[9px] shrink-0"
                                    >
                                      기타
                                    </Badge>
                                  )}
                                  {isLocked && (
                                    <Lock
                                      className="w-2.5 h-2.5 text-amber-300 shrink-0"
                                      aria-label="외형 디자인 고정됨"
                                    />
                                  )}
                                </div>
                                <p className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                                  {ch.roleSummary || "눌러서 프로필 · 외형 설정"}
                                </p>
                                {!ch.isProtagonist && (
                                  <div className="mt-1 space-y-0.5">
                                    <div className="flex items-center justify-between text-[9.5px]">
                                      <span className="text-zinc-500 truncate">
                                        {ch.relationshipNote ||
                                          ((ch.affinity ?? 0) >= 80
                                            ? "깊은 애정"
                                            : (ch.affinity ?? 0) >= 50
                                            ? "친밀 · 신뢰"
                                            : (ch.affinity ?? 0) >= 20
                                            ? "우호 · 호감"
                                            : (ch.affinity ?? 0) <= -40
                                            ? "적대 · 경계"
                                            : (ch.affinity ?? 0) <= -10
                                            ? "서먹 · 불신"
                                            : "중립")}
                                      </span>
                                      <span
                                        className={cn(
                                          "tabular-nums font-medium shrink-0 ml-1",
                                          (ch.affinity ?? 0) >= 20
                                            ? "text-rose-300"
                                            : (ch.affinity ?? 0) <= -10
                                            ? "text-sky-300"
                                            : "text-zinc-400"
                                        )}
                                      >
                                        {(ch.affinity ?? 0) > 0 ? `+${ch.affinity}` : ch.affinity ?? 0}
                                      </span>
                                    </div>
                                    <div className="h-1 w-full rounded-full bg-white/[0.06] overflow-hidden">
                                      <div
                                        className={cn(
                                          "h-full rounded-full transition-all",
                                          (ch.affinity ?? 0) >= 50
                                            ? "bg-gradient-to-r from-rose-400 to-pink-300"
                                            : (ch.affinity ?? 0) >= 0
                                            ? "bg-amber-300/80"
                                            : "bg-sky-400/80"
                                        )}
                                        style={{
                                          width: `${Math.max(
                                            4,
                                            Math.min(100, Math.round(((ch.affinity ?? 0) + 100) / 2))
                                          )}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>

                              {!avUrl && !isGen && (
                                <Button
                                  size="icon-xs"
                                  variant="amber"
                                  title={`${ch.name} 프로필 바로 만들기`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onGenerateCharacterAvatar(ch.id, false);
                                  }}
                                  className="shrink-0"
                                >
                                  <Wand2 className="w-3 h-3" />
                                </Button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 pt-0.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => openCharacterSheet(null)}
                        className="flex-1 h-7 text-[11px]"
                      >
                        <Plus className="w-3 h-3" />
                        <span>인물 추가</span>
                      </Button>
                      {missingAvatarCount > 0 && (
                        <Button
                          size="xs"
                          variant="amber"
                          disabled={anyCharGenerating}
                          onClick={() => void onGenerateAllMissingAvatars()}
                          className="flex-1 h-7 text-[11px]"
                        >
                          {anyCharGenerating ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>프로필 일괄 생성</span>
                        </Button>
                      )}
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>

              <LorebookAccordion bookId={book.id} />

              <AccordionItem value="memory">
                <AccordionTrigger>
                  <Brain className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>기억 노트</span>
                  {book.storyMemory.trim() && (
                    <Badge variant="secondary" className="ml-auto mr-1 text-[9.5px]">
                      기록됨
                    </Badge>
                  )}
                </AccordionTrigger>
                <AccordionContent>
                  <div className="pt-2 space-y-2">
                    <p className="text-[10.5px] text-zinc-500 leading-relaxed">
                      AI가 대화가 길어져도 잊지 않고 기억하는 핵심 줄거리·관계 메모예요. 직접 고쳐 고정할 수 있어요.
                    </p>
                    <Textarea
                      rows={4}
                      value={memoryDraft}
                      onChange={(e) => setMemoryDraft(e.target.value)}
                      placeholder="예: 강채연과 카페에서 비밀 약속을 함. 주인공에게 호감이 커진 상태."
                      className="text-[11.5px] leading-relaxed bg-[#101012]"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-emerald-300">
                        {memorySavedFlash ? "✓ 저장됨" : ""}
                      </span>
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={savingMemory || memoryDraft.trim() === (book.storyMemory || "").trim()}
                        onClick={() => void handleSaveMemory()}
                        className="h-6.5 px-2.5 text-[11px]"
                      >
                        {savingMemory ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3 text-emerald-300" />
                        )}
                        <span>기억 저장</span>
                      </Button>
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>

              {(book.narratorTone || book.artStyle) && (
                <AccordionItem value="style">
                  <AccordionTrigger>
                    <Palette className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                    <span>문체 · 화풍</span>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="pt-2 space-y-2 text-[11.5px]">
                      {book.narratorTone && (
                        <div>
                          <div className="text-[10px] text-zinc-500 mb-0.5">문체</div>
                          <p className="text-zinc-300 leading-relaxed">{book.narratorTone}</p>
                        </div>
                      )}
                      {book.artStyle && (
                        <div>
                          <div className="text-[10px] text-zinc-500 mb-0.5">화풍</div>
                          <p className="text-zinc-400 leading-relaxed break-words">
                            {book.artStyle}
                          </p>
                        </div>
                      )}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              )}
            </Accordion>

            <Separator />

            {/* Clean Switch Option Controls */}
            <div className="space-y-2">
              <div className="px-0.5 text-[10.5px] font-medium text-zinc-500">
                연출 · 화면 옵션
              </div>

              <div
                className={cn(
                  "p-2.5 rounded-lg border transition-colors space-y-2",
                  autoPlayActive
                    ? "bg-emerald-500/10 border-emerald-400/35"
                    : "bg-[#17171B] border-white/[0.06]"
                )}
              >
                <div className="flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-zinc-200">
                      자동 대화 진행
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      이야기를 자동으로 이어서 전개해요
                    </div>
                  </div>
                  <Switch
                    checked={autoPlayActive}
                    onCheckedChange={onToggleAutoPlay}
                  />
                </div>
                <div className="flex items-center justify-between gap-1 pt-0.5">
                  {[
                    { n: 3, label: "3턴" },
                    { n: 5, label: "5턴" },
                    { n: 10, label: "10턴" },
                    { n: 0, label: "무제한" },
                  ].map((opt) => (
                    <button
                      key={opt.n}
                      type="button"
                      onClick={() => onChangeAutoPlayMaxTurns(opt.n)}
                      className={cn(
                        "flex-1 py-1 rounded text-[10.5px] border transition cursor-pointer",
                        autoPlayMaxTurns === opt.n
                          ? "bg-emerald-500/20 border-emerald-400/45 text-emerald-100 font-medium"
                          : "bg-black/25 border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2.5 p-2.5 rounded-lg bg-[#17171B] border border-white/[0.06]">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-zinc-200">
                    자동 이미지 그리기
                  </div>
                  <div className="text-[10px] text-zinc-500">배경 전환 시 그림 · 대기 중 인물 프로필</div>
                </div>
                <Switch
                  checked={book.autoImage}
                  onCheckedChange={(checked) => void onToggleAutoImage(checked)}
                />
              </div>

              <div
                className={cn(
                  "flex items-center justify-between gap-2.5 p-2.5 rounded-lg border transition-colors",
                  useImageBackground
                    ? "bg-amber-500/10 border-amber-400/35"
                    : "bg-[#17171B] border-white/[0.06]"
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ImageIcon className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-zinc-200">
                      이미지를 배경으로 사용
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      글이 잘 보이도록 어둡게 받쳐줘요
                    </div>
                  </div>
                </div>
                <Switch
                  checked={useImageBackground}
                  onCheckedChange={onToggleImageBackground}
                />
              </div>

              {useImageBackground && pinnedBackgroundImageId && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => onPinBackgroundImage(null)}
                  className="w-full h-7 bg-white/[0.04] hover:bg-white/[0.08] text-[10.5px] text-zinc-400"
                >
                  고정 배경 해제 (최신 장면 자동 적용)
                </Button>
              )}

              <div
                className={cn(
                  "p-2.5 rounded-lg border transition-colors space-y-2",
                  book.isAdult
                    ? "bg-rose-950/35 border-rose-500/35"
                    : "bg-[#17171B] border-white/[0.06]"
                )}
              >
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge
                      variant="rose-solid"
                      className="w-4 h-4 p-0 rounded-full justify-center text-[9px] shrink-0"
                    >
                      19
                    </Badge>
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-zinc-200">
                        19+ 성인 콘텐츠
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        선정적·자극적인 서사와 과감한 일러스트
                      </div>
                    </div>
                  </div>
                  <Switch
                    tone="rose"
                    checked={book.isAdult}
                    onCheckedChange={(checked) => void onToggleIsAdult(checked)}
                  />
                </div>
                {book.isAdult && (
                  <div className="space-y-1 pt-1 border-t border-rose-500/20">
                    <div className="text-[10px] text-rose-200/80">묘사 수위</div>
                    <div className="flex items-center gap-1">
                      {ADULT_INTENSITY_OPTIONS.map((opt) => {
                        const active = (book.adultIntensity || "explicit") === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.desc}
                            onClick={() => void onChangeAdultIntensity(opt.id)}
                            className={cn(
                              "flex-1 py-1 rounded text-[10.5px] border transition cursor-pointer",
                              active
                                ? "bg-rose-500/30 border-rose-400/60 text-rose-50 font-semibold"
                                : "bg-black/25 border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                            )}
                          >
                            {opt.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div
                className={cn(
                  "p-2.5 rounded-lg border transition-colors space-y-2.5",
                  bgmTrack !== "off" || autoSpeak
                    ? "bg-sky-950/25 border-sky-500/30"
                    : "bg-[#17171B] border-white/[0.06]"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Music className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-zinc-200">
                        사운드 · 목소리 & BGM
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        캐릭터 자동 낭독과 분위기 배경음
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                  <div className="text-[11px] text-zinc-300">새 대사 자동 낭독</div>
                  <Switch
                    checked={autoSpeak}
                    onCheckedChange={(checked) => {
                      setAutoSpeak(checked);
                      if (!checked) {
                        ttsEngine.stop();
                        setSpeakingMsgId(null);
                      }
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
                    <span>분위기 BGM</span>
                    {bgmTrack !== "off" && (
                      <span className="text-sky-300 tabular-nums">
                        볼륨 {Math.round(bgmVolume * 100)}%
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {BGM_TRACKS.map((t) => {
                      const active = bgmTrack === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          title={t.desc}
                          onClick={() => setBgmTrack(t.id)}
                          className={cn(
                            "px-2 py-1 rounded text-[10.5px] border transition text-left truncate cursor-pointer",
                            active
                              ? "bg-sky-500/25 border-sky-400/55 text-sky-100 font-semibold"
                              : "bg-black/25 border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                          )}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                  {bgmTrack !== "off" && (
                    <input
                      type="range"
                      min={0.03}
                      max={0.8}
                      step={0.02}
                      value={bgmVolume}
                      onChange={(e) => setBgmVolume(Number(e.target.value))}
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                  )}
                </div>
              </div>

              <div
                className={cn(
                  "flex items-center justify-between gap-2.5 p-2.5 rounded-lg border transition-colors",
                  blurMedia
                    ? "bg-amber-500/10 border-amber-400/35"
                    : "bg-[#17171B] border-white/[0.06]"
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <EyeOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-zinc-200">
                      이미지 블러 처리
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      이미지를 흐리게 가려요 (마우스 올리면 표시)
                    </div>
                  </div>
                </div>
                <Switch
                  checked={blurMedia}
                  onCheckedChange={onToggleBlurMedia}
                />
              </div>
            </div>

            {messages.length > 0 && (
              <div className="pt-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={onResetChat}
                  className="w-full h-8 bg-white/[0.03] hover:bg-rose-950/35 border border-white/[0.06] hover:border-rose-500/30 text-[11px] text-zinc-400 hover:text-rose-300"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>이야기 처음부터 다시 시작</span>
                </Button>
              </div>
            )}
          </div>

          {/* Pinned Bottom Section: Collapsible Recent Illustrations */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#101012]/95">
            <Accordion type="single" collapsible defaultValue="recent">
              <AccordionItem
                value="recent"
                className="border-0 rounded-none bg-transparent"
              >
                <AccordionTrigger className="px-3.5 py-2.5 hover:bg-white/[0.04] [&[data-state=closed]>svg.accordion-chevron]:rotate-180 [&[data-state=open]>svg.accordion-chevron]:rotate-0">
                  <ImageIcon className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span className="text-[11.5px] font-medium text-zinc-300">
                    최근 일러스트
                  </span>
                  <Badge variant="secondary" className="text-[10px] ml-auto mr-1">
                    {images.length}장
                  </Badge>
                </AccordionTrigger>

                <AccordionContent className="px-3.5 pb-3 pt-2 border-t border-white/[0.05]">
                  {images.length === 0 ? (
                    <div className="py-4 px-3 rounded-lg border border-dashed border-white/[0.08] bg-[#141417]/60 text-center text-[11px] text-zinc-500">
                      장면이 전개되면 일러스트가 여기에 모여요.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-1.5 max-h-[192px] overflow-y-auto pr-0.5">
                      {images.slice(0, 8).map((img) => {
                        const url = toAssetUrl(img.filePath);
                        if (!url) return null;
                        return (
                          <button
                            key={img.id}
                            type="button"
                            onClick={() => onSelectImagePreview(img)}
                            className="group relative aspect-[4/3] rounded-lg overflow-hidden border border-white/[0.08] hover:border-amber-400/45 transition cursor-pointer bg-[#0B0B0D]"
                          >
                            <ThumbImg
                              filePath={img.filePath}
                              alt={img.caption}
                              className={cn(
                                "w-full h-full object-cover group-hover:scale-[1.04] transition duration-300",
                                blurMedia && "blur-md group-hover:blur-none"
                              )}
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
        </aside>
      )}

      {/* Character Design & Profile Portrait Sheet Dialog */}
      <CharacterSheetDialog
        open={sheetOpen}
        bookId={book.id}
        character={activeCharacter}
        initialName={newCharInitialName}
        isGeneratingAvatar={
          activeCharacter ? Boolean(generatingCharIds[activeCharacter.id]) : false
        }
        onClose={() => setSheetOpen(false)}
        onSave={async (input) => {
          const saved = await onUpsertCharacter(input);
          if (saved) {
            setActiveCharId(saved.id);
          }
          return saved;
        }}
        onDelete={async (charId) => {
          await onDeleteCharacter(charId);
          setActiveCharId(null);
        }}
        onGenerateDesign={onGenerateCharacterDesign}
        onGenerateAvatar={onGenerateCharacterAvatar}
      />
    </div>
  );
};
