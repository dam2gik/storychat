import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  BookmarkPlus,
  Check,
  Cpu,
  Download,
  FolderOpen,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { api, toAssetUrl } from "@/api";
import {
  QWEN3_CUSTOM_SPEAKERS,
  type StudioVoice,
  type VoiceEngineProgressPayload,
  type VoiceEngineStatus,
  type VoiceMode,
  type VoiceSample,
} from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const VOICE_STUDIO_DRAFT_KEY = "storychat_voice_studio_draft_v1";

interface VoiceStudioDraft {
  mode?: VoiceMode;
  modelSize?: "0.6b" | "1.7b";
  text?: string;
  selectedSampleId?: string;
  refAudioPath?: string;
  refText?: string;
  speaker?: string;
  instruct?: string;
  language?: string;
}

function loadVoiceDraft(): VoiceStudioDraft | null {
  try {
    const raw = localStorage.getItem(VOICE_STUDIO_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as VoiceStudioDraft) : null;
  } catch {
    return null;
  }
}

const EMOTION_CHIPS = [
  { label: "속삭이듯 다정하게", value: "부드럽고 낮게 속삭이듯 다정한 어조로 말해 주세요" },
  { label: "밝고 설레는 톤", value: "밝고 활기차며 설레는 감정이 담긴 목소리로 말해 주세요" },
  { label: "차분·진지하게", value: "차분하고 진지하며 깊이 있는 어조로 천천히 말해 주세요" },
  { label: "화나고 격앙됨", value: "화가 나고 감정이 격앙된 강한 어조로 말해 주세요" },
  { label: "슬프고 떨림", value: "슬프고 목이 메어 살짝 떨리는 목소리로 말해 주세요" },
  { label: "나른·여유롭게", value: "나른하고 여유롭게 미소 띤 부드러운 목소리로 말해 주세요" },
];

const DESIGN_PRESETS = [
  {
    label: "차분한 20대 여성",
    value: "차분하고 부드러운 20대 한국어 여성 목소리, 살짝 허스키하고 따뜻한 어조",
  },
  {
    label: "발랄한 소녀",
    value: "맑고 청아하며 발랄한 10대 후반 한국어 여성 목소리, 생기 넘치는 말투",
  },
  {
    label: "중저음 남성",
    value: "깊고 신뢰감 있는 중저음의 30대 한국어 남성 목소리, 여유롭고 차분한 톤",
  },
  {
    label: "다정한 청년 남성",
    value: "부드럽고 다정한 20대 한국어 남성 목소리, 친근하고 섬세한 어조",
  },
];

// Encode recorded AudioBuffer PCM to a clean 16-bit WAV Base64 string so Qwen3-TTS reads it natively without ffmpeg!
function encodeAudioBufferToWavBase64(buffer: AudioBuffer): string {
  const numChannels = 1;
  const sampleRate = buffer.sampleRate;
  const samples = buffer.getChannelData(0);
  const dataSize = samples.length * 2;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  const bytes = new Uint8Array(out);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

interface VoiceStudioProps {
  onOpenInExplorer: (path: string) => Promise<void>;
  onSamplesChanged?: () => void;
}

export const VoiceStudio: React.FC<VoiceStudioProps> = ({
  onOpenInExplorer,
  onSamplesChanged,
}) => {
  const draftRef = useRef<VoiceStudioDraft | null>(undefined as unknown as VoiceStudioDraft | null);
  if (draftRef.current === undefined) {
    draftRef.current = loadVoiceDraft();
  }
  const initial = draftRef.current;

  const [engineStatus, setEngineStatus] = useState<VoiceEngineStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [starting, setStarting] = useState(false);
  const [freeingVram, setFreeingVram] = useState(false);
  const [installProgress, setInstallProgress] = useState<VoiceEngineProgressPayload | null>(null);

  const [mode, setMode] = useState<VoiceMode>(
    initial?.mode === "custom" || initial?.mode === "design" ? initial.mode : "clone"
  );
  const [modelSize, setModelSize] = useState<"0.6b" | "1.7b">(
    initial?.modelSize === "1.7b" ? "1.7b" : "0.6b"
  );
  const [text, setText] = useState(initial?.text ?? "");
  const [selectedSampleId, setSelectedSampleId] = useState(initial?.selectedSampleId ?? "");
  const [refAudioPath, setRefAudioPath] = useState(initial?.refAudioPath ?? "");
  const [refText, setRefText] = useState(initial?.refText ?? "");
  const [speaker, setSpeaker] = useState(initial?.speaker || "Sohee");
  const [instruct, setInstruct] = useState(initial?.instruct ?? "");
  const [language, setLanguage] = useState(initial?.language || "Korean");

  const [samples, setSamples] = useState<VoiceSample[]>([]);
  const [clips, setClips] = useState<StudioVoice[]>([]);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [resetFlash, setResetFlash] = useState(false);

  // Save profile inline state
  const [profileName, setProfileName] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // Mic recording state
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // Gallery filter
  const [filterFav, setFilterFav] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const latestDraftRef = useRef<VoiceStudioDraft | null>(null);

  useEffect(() => {
    const snap: VoiceStudioDraft = {
      mode,
      modelSize,
      text,
      selectedSampleId,
      refAudioPath,
      refText,
      speaker,
      instruct,
      language,
    };
    latestDraftRef.current = snap;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(VOICE_STUDIO_DRAFT_KEY, JSON.stringify(snap));
      } catch {}
    }, 250);
    return () => window.clearTimeout(t);
  }, [mode, modelSize, text, selectedSampleId, refAudioPath, refText, speaker, instruct, language]);

  useEffect(() => {
    return () => {
      if (latestDraftRef.current) {
        try {
          localStorage.setItem(VOICE_STUDIO_DRAFT_KEY, JSON.stringify(latestDraftRef.current));
        } catch {}
      }
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const refreshAll = async () => {
    try {
      const [st, smp, cls] = await Promise.all([
        api.getVoiceEngineStatus(),
        api.listVoiceSamples(),
        api.listStudioVoices(),
      ]);
      setEngineStatus(st);
      setSamples(smp);
      setClips(cls);
    } catch {}
  };

  useEffect(() => {
    void refreshAll();
    let unlisten: (() => void) | null = null;
    void api
      .onVoiceEngineProgress((payload) => {
        setInstallProgress(payload);
        if (payload.status === "done" || payload.status === "error") {
          setInstalling(false);
        }
      })
      .then((u) => {
        unlisten = u;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  const handleInstallEngine = async () => {
    if (installing) return;
    setInstalling(true);
    setNotice(null);
    setInstallProgress({
      status: "installing",
      step: "설치 시작",
      percent: 5,
      detail: "독립 로컬 AI 음성 엔진(Qwen3-TTS)을 설치하고 있어요...",
    });
    try {
      const st = await api.installLocalVoiceEngine();
      setEngineStatus(st);
      setNotice({ kind: "ok", text: "로컬 AI 음성 복제 엔진(Qwen3-TTS) 설치 및 실행 완료!" });
    } catch (e) {
      setNotice({
        kind: "err",
        text: typeof e === "string" ? e : "로컬 AI 음성 엔진 설치에 실패했어요.",
      });
    } finally {
      setInstalling(false);
    }
  };

  const handleStartEngine = async () => {
    if (starting) return;
    setStarting(true);
    setNotice(null);
    try {
      const st = await api.startLocalVoiceEngine();
      setEngineStatus(st);
      setNotice({ kind: "ok", text: st.message });
    } catch (e) {
      setNotice({
        kind: "err",
        text: typeof e === "string" ? e : "엔진 시작에 실패했어요.",
      });
    } finally {
      setStarting(false);
    }
  };

  const handleFreeVram = async () => {
    if (freeingVram) return;
    setFreeingVram(true);
    setNotice(null);
    try {
      const msg = await api.freeVoiceEngineMemory();
      setNotice({ kind: "ok", text: msg });
      const st = await api.getVoiceEngineStatus();
      setEngineStatus(st);
    } catch (e) {
      setNotice({
        kind: "err",
        text: typeof e === "string" ? e : "GPU 메모리 정리에 실패했어요.",
      });
    } finally {
      setFreeingVram(false);
    }
  };

  const handlePickRefAudio = async () => {
    try {
      const picked = await api.pickAudioFile();
      if (picked) {
        setRefAudioPath(picked);
        setSelectedSampleId("");
      }
    } catch {}
  };

  const handleToggleRecord = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      return;
    }

    setNotice(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        try {
          const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || "audio/webm" });
          const arrBuf = await blob.arrayBuffer();
          const audioCtx = new AudioContext();
          const decoded = await audioCtx.decodeAudioData(arrBuf);
          await audioCtx.close();
          const wavB64 = encodeAudioBufferToWavBase64(decoded);
          const autoName =
            profileName.trim() || `내 녹음 샘플 (${new Date().toLocaleTimeString("ko-KR")})`;
          const saved = await api.createVoiceSample({
            name: autoName,
            mode: "clone",
            audioDataBase64: wavB64,
            audioExt: "wav",
            refText: refText.trim(),
            language,
          });
          setSamples((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
          setSelectedSampleId(saved.id);
          setRefAudioPath(saved.refAudioPath);
          setProfileName("");
          onSamplesChanged?.();
          setNotice({
            kind: "ok",
            text: `녹음 샘플 「${saved.name}」을 저장했어요! 바로 복제 음성을 생성해 보세요.`,
          });
        } catch (err) {
          setNotice({
            kind: "err",
            text: typeof err === "string" ? err : "녹음 오디오 변환·저장에 실패했어요.",
          });
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSecs(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSecs((s) => s + 1);
      }, 1000);
    } catch {
      setNotice({
        kind: "err",
        text: "마이크 권한을 얻을 수 없어요. 오디오 파일 선택으로 샘플을 등록해 주세요.",
      });
    }
  };

  const handleSaveProfile = async () => {
    const trimmed = profileName.trim();
    if (!trimmed || savingProfile) return;
    setSavingProfile(true);
    setNotice(null);
    try {
      const saved = await api.createVoiceSample({
        name: trimmed,
        mode,
        sourceAudioPath: mode === "clone" ? refAudioPath || null : null,
        refText: refText.trim(),
        speaker,
        instruct: instruct.trim(),
        language,
      });
      setSamples((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
      setSelectedSampleId(saved.id);
      if (saved.refAudioPath) setRefAudioPath(saved.refAudioPath);
      setProfileName("");
      onSamplesChanged?.();
      setNotice({
        kind: "ok",
        text: `목소리 프로필 「${saved.name}」을 저장했어요! 이제 채팅 캐릭터 설정에서도 바로 지정할 수 있어요.`,
      });
    } catch (e) {
      setNotice({
        kind: "err",
        text: typeof e === "string" ? e : "목소리 프로필 저장에 실패했어요.",
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const applySampleProfile = (s: VoiceSample) => {
    setSelectedSampleId(s.id);
    setMode(s.mode === "custom" || s.mode === "design" ? s.mode : "clone");
    setRefAudioPath(s.refAudioPath || "");
    setRefText(s.refText || "");
    if (s.speaker) setSpeaker(s.speaker);
    setInstruct(s.instruct || "");
    if (s.language) setLanguage(s.language);
    setNotice({ kind: "ok", text: `목소리 프로필 「${s.name}」 세팅을 불러왔어요.` });
  };

  const applyClipRecipe = (clip: StudioVoice) => {
    setText(clip.text);
    setMode(clip.mode === "custom" || clip.mode === "design" ? clip.mode : "clone");
    setModelSize(clip.modelVariant.includes("1.7B") ? "1.7b" : "0.6b");
    if (clip.sampleId) {
      const found = samples.find((s) => s.id === clip.sampleId);
      if (found) {
        setSelectedSampleId(found.id);
        setRefAudioPath(found.refAudioPath);
        setRefText(found.refText);
      }
    }
    if (clip.speaker) setSpeaker(clip.speaker);
    setInstruct(clip.instruct || "");
    if (clip.language) setLanguage(clip.language);
    setNotice({ kind: "ok", text: "선택한 음성의 세팅을 스튜디오에 그대로 적용했어요." });
  };

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!text.trim() || generating) return;
    setGenerating(true);
    setNotice(null);
    try {
      const created = await api.generateVoice({
        text: text.trim(),
        mode,
        modelSize,
        sampleId: selectedSampleId || null,
        refAudioPath: mode === "clone" ? refAudioPath || null : null,
        refText: mode === "clone" ? refText.trim() : "",
        speaker,
        instruct: instruct.trim(),
        language,
        saveToStudio: true,
      });
      setClips((prev) => [created, ...prev]);
      const st = await api.getVoiceEngineStatus();
      setEngineStatus(st);
      setNotice({
        kind: "ok",
        text: `음성 생성 완료 (${created.durationSec.toFixed(1)}초 · ${created.sampleName})`,
      });
    } catch (err) {
      setNotice({
        kind: "err",
        text: typeof err === "string" ? err : "음성 생성에 실패했어요.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleResetDraft = () => {
    try {
      localStorage.removeItem(VOICE_STUDIO_DRAFT_KEY);
    } catch {}
    setMode("clone");
    setModelSize("0.6b");
    setText("");
    setSelectedSampleId("");
    setRefAudioPath("");
    setRefText("");
    setSpeaker("Sohee");
    setInstruct("");
    setLanguage("Korean");
    setResetFlash(true);
    window.setTimeout(() => setResetFlash(false), 1400);
  };

  const filteredClips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return clips.filter((c) => {
      if (filterFav && !c.isFavorite) return false;
      if (!q) return true;
      return (
        c.text.toLowerCase().includes(q) ||
        c.sampleName.toLowerCase().includes(q) ||
        c.instruct.toLowerCase().includes(q)
      );
    });
  }, [clips, filterFav, searchQuery]);

  const refFileName = refAudioPath
    ? refAudioPath.split(/[\\/]/).pop() || refAudioPath
    : "";

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#0F0F11]">
      {/* Left Voice Generator Controls */}
      <aside className="w-[375px] shrink-0 border-r border-white/[0.07] bg-[#121214] flex flex-col overflow-hidden">
        <form
          onSubmit={handleGenerate}
          className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-zinc-100 flex items-center gap-1.5">
                <AudioLines className="w-4 h-4 text-emerald-300" />
                <span>AI 음성 스튜디오</span>
              </h2>
              <button
                type="button"
                onClick={handleResetDraft}
                title="음성 스튜디오 입력값 초기화"
                className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-white/[0.08] bg-[#17171B] hover:bg-white/[0.07] text-[10.5px] text-zinc-400 hover:text-zinc-100 transition cursor-pointer shrink-0"
              >
                {resetFlash ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    <span className="text-emerald-300">초기화됨</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-3 h-3" />
                    <span>초기화</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11.5px] text-zinc-400 mt-0.5">
              100% 로컬 오프라인 <b>Qwen3-TTS</b>로 목소리 복제·감정 연기·보이스 디자인을 생성해요.
            </p>
          </div>

          {/* Local Voice Engine Status Box */}
          <div className="p-3 rounded-xl bg-[#16161B] border border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-200 min-w-0">
                <Cpu className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span className="truncate">로컬 음성 엔진</span>
              </div>
              <Badge
                variant={
                  engineStatus?.running
                    ? "emerald"
                    : engineStatus?.installed
                      ? "amber"
                      : "secondary"
                }
              >
                {engineStatus?.running
                  ? engineStatus.cudaAvailable
                    ? "GPU 실행 중"
                    : "CPU 실행 중"
                  : engineStatus?.installed
                    ? "대기 중"
                    : "미설치"}
              </Badge>
            </div>
            <p className="text-[10.5px] text-zinc-400 leading-relaxed">
              {engineStatus?.message || "엔진 상태를 확인하고 있어요..."}
            </p>

            {installProgress && installing && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10.5px] text-emerald-200">
                  <span>{installProgress.step}</span>
                  <span>{installProgress.percent}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-300"
                    style={{ width: `${installProgress.percent}%` }}
                  />
                </div>
                <div className="text-[10px] text-zinc-400">{installProgress.detail}</div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {!engineStatus?.installed ? (
                <Button
                  type="button"
                  size="xs"
                  variant="amber"
                  disabled={installing}
                  onClick={() => void handleInstallEngine()}
                  className="h-7 px-2.5 flex-1"
                >
                  {installing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {installing ? "설치 중 (최초 1회)..." : "Qwen3-TTS 엔진 1클릭 설치"}
                  </span>
                </Button>
              ) : !engineStatus.running ? (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={starting}
                  onClick={() => void handleStartEngine()}
                  className="h-7 px-2.5 flex-1"
                >
                  {starting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-emerald-300" />
                  )}
                  <span>{starting ? "엔진 시작 중..." : "엔진 시작"}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={freeingVram}
                  onClick={() => void handleFreeVram()}
                  className="h-7 px-2.5 flex-1"
                >
                  {freeingVram ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5 text-sky-300" />
                  )}
                  <span>GPU VRAM 비우기</span>
                </Button>
              )}
            </div>
          </div>

          {/* 3-Mode Switcher */}
          <div className="space-y-1.5">
            <label className="text-[11.5px] font-medium text-zinc-300">생성 모드</label>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: "clone", label: "목소리 복제", sub: "3초 샘플" },
                  { id: "custom", label: "감정 화자", sub: "프리셋 9종" },
                  { id: "design", label: "보이스 디자인", sub: "글로 창조" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    if (m.id !== "clone") setSelectedSampleId("");
                  }}
                  className={cn(
                    "px-2 py-2 rounded-lg border text-center transition cursor-pointer",
                    mode === m.id
                      ? "bg-emerald-500/15 border-emerald-400/45 text-emerald-100"
                      : "bg-[#17171B] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  <div className="text-[11px] font-semibold">{m.label}</div>
                  <div className="text-[9.5px] text-zinc-400 mt-0.5">{m.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Mode-Specific Controls */}
          {mode === "clone" && (
            <div className="space-y-2.5 p-3 rounded-xl bg-[#16161A] border border-white/[0.07]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-zinc-200">
                  복제할 목소리 샘플 (3~15초)
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => void handlePickRefAudio()}
                    className="h-6.5 px-2 text-[10.5px]"
                  >
                    <Upload className="w-3 h-3 text-amber-300" />
                    <span>파일</span>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={recording ? "destructive" : "secondary"}
                    onClick={() => void handleToggleRecord()}
                    className="h-6.5 px-2 text-[10.5px]"
                  >
                    {recording ? (
                      <>
                        <Square className="w-3 h-3 fill-current" />
                        <span>중지 {recordSecs}s</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-3 h-3 text-rose-300" />
                        <span>녹음</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {refAudioPath ? (
                <div className="space-y-1.5 p-2 rounded-lg bg-[#111114] border border-white/[0.06]">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-200">
                    <span className="truncate">{refFileName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setRefAudioPath("");
                        setSelectedSampleId("");
                      }}
                      className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {toAssetUrl(refAudioPath) && (
                    <audio
                      controls
                      src={toAssetUrl(refAudioPath)!}
                      className="w-full h-7 opacity-90"
                    />
                  )}
                </div>
              ) : (
                <div className="text-[10.5px] text-zinc-500 leading-relaxed">
                  `.wav` / `.mp3` / `.m4a` 파일을 선택하거나 마이크로 5초간 녹음해 주세요. 우측 저장된 프로필을 클릭해도 바로 불러옵니다.
                </div>
              )}

              <div>
                <label className="block text-[10.5px] text-zinc-400 mb-1">
                  샘플 음성 대본 (선택 — 비워도 복제 가능, 적으면 정밀도 상승)
                </label>
                <Input
                  value={refText}
                  onChange={(e) => setRefText(e.target.value)}
                  placeholder="샘플 파일에서 실제로 말하는 문장 (비워두면 자동 추출)"
                  className="bg-[#111114] text-[11.5px]"
                />
              </div>
            </div>
          )}

          {mode === "custom" && (
            <div className="space-y-2.5 p-3 rounded-xl bg-[#16161A] border border-white/[0.07]">
              <div>
                <label className="block text-[11px] text-zinc-300 mb-1">프리셋 화자</label>
                <select
                  value={speaker}
                  onChange={(e) => setSpeaker(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#111114] px-2.5 py-1.5 text-[12px] text-zinc-100"
                >
                  {QWEN3_CUSTOM_SPEAKERS.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {sp.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-300 mb-1">
                  감정 · 연기 지시 (선택)
                </label>
                <Input
                  value={instruct}
                  onChange={(e) => setInstruct(e.target.value)}
                  placeholder="예: 부드럽게 속삭이듯 다정하게 말해 주세요"
                  className="bg-[#111114] text-[11.5px]"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {EMOTION_CHIPS.map((c) => (
                    <button
                      key={c.label}
                      type="button"
                      onClick={() => setInstruct(c.value)}
                      className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-[10px] text-zinc-300 transition cursor-pointer"
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {mode === "design" && (
            <div className="space-y-2 p-3 rounded-xl bg-[#16161A] border border-white/[0.07]">
              <label className="block text-[11px] text-zinc-300">
                원하는 목소리 묘사 (1.7B VoiceDesign 모델 사용)
              </label>
              <Textarea
                rows={3}
                value={instruct}
                onChange={(e) => setInstruct(e.target.value)}
                placeholder="예: 차분하고 살짝 허스키한 20대 한국 여성 목소리, 밤바다 앞에서 속삭이듯 다정하게"
                className="bg-[#111114] text-[11.5px]"
              />
              <div className="flex flex-wrap gap-1">
                {DESIGN_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setInstruct(p.value)}
                    className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-[10px] text-zinc-300 transition cursor-pointer"
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Model Quality & Language */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10.5px] text-zinc-400 mb-1">모델 크기</label>
              <select
                value={mode === "design" ? "1.7b" : modelSize}
                disabled={mode === "design"}
                onChange={(e) => setModelSize(e.target.value === "1.7b" ? "1.7b" : "0.6b")}
                className="w-full rounded-lg border border-white/10 bg-[#18181D] px-2 py-1.5 text-[11.5px] text-zinc-100 disabled:opacity-60"
              >
                <option value="0.6b">0.6B 경량 (6GB 추천)</option>
                <option value="1.7b">1.7B 고품질 (3.5GB+)</option>
              </select>
            </div>
            <div>
              <label className="block text-[10.5px] text-zinc-400 mb-1">언어</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#18181D] px-2 py-1.5 text-[11.5px] text-zinc-100"
              >
                <option value="Korean">한국어 (Korean)</option>
                <option value="English">영어 (English)</option>
                <option value="Japanese">일본어 (Japanese)</option>
                <option value="Chinese">중국어 (Chinese)</option>
              </select>
            </div>
          </div>

          {/* Save current setup as Reusable Character Voice Profile */}
          <div className="p-2.5 rounded-xl bg-[#151519] border border-white/[0.06] space-y-1.5">
            <div className="text-[10.5px] text-zinc-400">
              현재 목소리를 프로필로 저장하면 채팅 캐릭터 목소리로도 지정할 수 있어요.
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="프로필 이름 (예: 강하린 목소리)"
                className="bg-[#111114] text-[11.5px] h-7.5 flex-1"
              />
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={!profileName.trim() || savingProfile}
                onClick={() => void handleSaveProfile()}
                className="h-7.5 px-2.5 shrink-0"
              >
                {savingProfile ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <BookmarkPlus className="w-3.5 h-3.5 text-emerald-300" />
                )}
                <span>프로필 저장</span>
              </Button>
            </div>
          </div>

          {/* Dialogue Script Textarea */}
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">
              읽어줄 대사 / 나레이션
            </label>
            <Textarea
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleGenerate();
                }
              }}
              placeholder="생성할 한국어 대사나 나레이션을 입력하세요... (Ctrl+Enter로 바로 생성)"
              className="bg-[#18181D] rounded-xl"
            />
          </div>

          <Button
            type="submit"
            variant="amber"
            disabled={generating || !text.trim()}
            className="w-full h-10 font-semibold"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>로컬 AI 음성 생성 중... (최초 1회는 모델 다운로드)</span>
              </>
            ) : (
              <>
                <Wand2 className="w-4 h-4" />
                <span>AI 음성 생성하기</span>
              </>
            )}
          </Button>
        </form>
      </aside>

      {/* Right Voice Profiles + Generated Audio Library */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {notice && (
            <div
              className={cn(
                "flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-[12px]",
                notice.kind === "ok"
                  ? "bg-emerald-950/35 border-emerald-500/30 text-emerald-100"
                  : "bg-rose-950/40 border-rose-500/30 text-rose-200"
              )}
            >
              <span className="break-words">{notice.text}</span>
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => setNotice(null)}
                className="h-6 w-6 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}

          {/* Saved Reusable Voice Profiles */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="text-[13.5px] font-semibold text-zinc-100">
                  등록된 목소리 프로필
                </h3>
                <Badge variant="secondary">{samples.length}</Badge>
              </div>
              <span className="text-[11px] text-zinc-500">
                클릭하여 스튜디오에 적용 · 스토리 캐릭터 설정에서도 선택 가능
              </span>
            </div>

            {samples.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-white/[0.08] bg-[#131317] text-[11.5px] text-zinc-500">
                아직 저장된 목소리 프로필이 없어요. 좌측에서 오디오 샘플을 등록하거나 녹음한 뒤 <b>프로필 저장</b>을 눌러보세요.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {samples.map((s) => {
                  const active = selectedSampleId === s.id;
                  return (
                    <div
                      key={s.id}
                      onClick={() => applySampleProfile(s)}
                      className={cn(
                        "p-3 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2",
                        active
                          ? "bg-emerald-500/12 border-emerald-400/45"
                          : "bg-[#151519] border-white/[0.07] hover:border-white/20"
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Volume2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                          <span className="text-[12.5px] font-medium text-zinc-100 truncate">
                            {s.name}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                          {s.mode === "clone"
                            ? "목소리 복제 샘플"
                            : s.mode === "design"
                              ? s.instruct || "보이스 디자인"
                              : `${s.speaker}${s.instruct ? ` · ${s.instruct}` : ""}`}
                        </div>
                      </div>
                      <Button
                        size="icon-xs"
                        variant="destructive-ghost"
                        onClick={async (e) => {
                          e.stopPropagation();
                          await api.deleteVoiceSample(s.id);
                          setSamples((prev) => prev.filter((x) => x.id !== s.id));
                          if (selectedSampleId === s.id) setSelectedSampleId("");
                          onSamplesChanged?.();
                        }}
                        title="프로필 삭제"
                        className="h-6.5 w-6.5 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Generated Voice Clips */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-[13.5px] font-semibold text-zinc-100">
                  생성된 음성 보관함
                </h3>
                <Badge variant="secondary">{clips.length}</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="대사·목소리 검색"
                    className="h-7 pl-7 pr-2.5 w-44 bg-[#17171B] text-[11px]"
                  />
                </div>
                <Button
                  size="xs"
                  variant={filterFav ? "amber" : "secondary"}
                  onClick={() => setFilterFav((v) => !v)}
                  className="h-7 px-2.5"
                >
                  <Star className={cn("w-3 h-3", filterFav && "fill-current")} />
                  <span>즐겨찾기</span>
                </Button>
                {clips.length > 0 && (
                  <Button
                    size="xs"
                    variant="destructive-ghost"
                    onClick={async () => {
                      await api.deleteAllStudioVoices();
                      setClips([]);
                    }}
                    className="h-7 px-2.5 border border-rose-500/25 bg-rose-950/20"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>전체 삭제</span>
                  </Button>
                )}
              </div>
            </div>

            {filteredClips.length === 0 ? (
              <div className="py-16 text-center space-y-2 rounded-2xl border border-dashed border-white/[0.08] bg-[#131317]">
                <Sparkles className="w-7 h-7 text-zinc-600 mx-auto" />
                <div className="text-[13px] font-medium text-zinc-300">
                  아직 생성된 AI 음성이 없어요
                </div>
                <div className="text-[11.5px] text-zinc-500">
                  좌측에서 Qwen3-TTS 엔진을 설치한 뒤 원하는 목소리로 첫 대사를 생성해 보세요.
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredClips.map((clip) => {
                  const audioUrl = toAssetUrl(clip.filePath);
                  return (
                    <div
                      key={clip.id}
                      className="p-3.5 rounded-xl bg-[#151519] border border-white/[0.08] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="emerald" className="text-[10px]">
                              {clip.mode === "clone"
                                ? "복제"
                                : clip.mode === "design"
                                  ? "디자인"
                                  : "화자"}
                            </Badge>
                            <span className="text-[12px] font-semibold text-zinc-100">
                              {clip.sampleName}
                            </span>
                            {clip.durationSec > 0 && (
                              <span className="text-[10.5px] text-zinc-400 tabular-nums">
                                {clip.durationSec.toFixed(1)}초
                              </span>
                            )}
                            <span className="text-[10px] text-zinc-500">
                              {new Date(clip.createdAt).toLocaleString("ko-KR")}
                            </span>
                          </div>
                          <p className="text-[12.5px] text-zinc-200 leading-relaxed whitespace-pre-wrap">
                            {clip.text}
                          </p>
                          {clip.instruct && (
                            <p className="text-[10.5px] text-zinc-400">
                              연기 지시: {clip.instruct}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={async () => {
                              const next = await api.toggleStudioVoiceFavorite(clip.id);
                              setClips((prev) =>
                                prev.map((x) =>
                                  x.id === clip.id ? { ...x, isFavorite: next } : x
                                )
                              );
                            }}
                            title="즐겨찾기"
                            className={cn(
                              "h-7 w-7",
                              clip.isFavorite
                                ? "text-amber-300"
                                : "text-zinc-500 hover:text-amber-300"
                            )}
                          >
                            <Star
                              className={cn("w-3.5 h-3.5", clip.isFavorite && "fill-current")}
                            />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => applyClipRecipe(clip)}
                            title="이 음성의 세팅 그대로 다시 적용"
                            className="h-7 w-7 text-zinc-400 hover:text-emerald-300"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => void onOpenInExplorer(clip.filePath)}
                            title="WAV 파일 위치 열기"
                            className="h-7 w-7 text-zinc-400 hover:text-zinc-100"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="destructive-ghost"
                            onClick={async () => {
                              await api.deleteStudioVoice(clip.id);
                              setClips((prev) => prev.filter((x) => x.id !== clip.id));
                            }}
                            title="삭제"
                            className="h-7 w-7"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                      {audioUrl && (
                        <audio
                          controls
                          src={audioUrl}
                          className="w-full h-8 rounded-lg"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
