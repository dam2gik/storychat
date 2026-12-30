import React, { useEffect, useState } from "react";
import {
  Dices,
  Heart,
  Loader2,
  Lock,
  RefreshCw,
  Sparkles,
  Trash2,
  UserRound,
  Volume2,
  Wand2,
} from "lucide-react";
import { api, toAssetUrl } from "@/api";
import { getKoreanVoices, ttsEngine, VOICE_PRESETS } from "@/lib/audioEngine";
import type {
  CharacterGender,
  CharacterProfile,
  UpsertCharacterInput,
  VoiceSample,
} from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface CharacterSheetDialogProps {
  open: boolean;
  bookId: string;
  character: CharacterProfile | null;
  initialName?: string;
  isGeneratingAvatar: boolean;
  onClose: () => void;
  onSave: (input: UpsertCharacterInput) => Promise<CharacterProfile | null>;
  onDelete: (characterId: string) => Promise<void>;
  onGenerateDesign: (characterId: string) => Promise<CharacterProfile | null>;
  onGenerateAvatar: (
    characterId: string,
    randomizeSeed?: boolean
  ) => Promise<CharacterProfile | null>;
}

export const CharacterSheetDialog: React.FC<CharacterSheetDialogProps> = ({
  open,
  bookId,
  character,
  initialName = "",
  isGeneratingAvatar,
  onClose,
  onSave,
  onDelete,
  onGenerateDesign,
  onGenerateAvatar,
}) => {
  const [name, setName] = useState("");
  const [gender, setGender] = useState<CharacterGender>("");
  const [roleSummary, setRoleSummary] = useState("");
  const [visualDesign, setVisualDesign] = useState("");
  const [seed, setSeed] = useState<number>(0);
  const [lockDesign, setLockDesign] = useState(true);
  const [voiceName, setVoiceName] = useState("auto");
  const [voicePitch, setVoicePitch] = useState(1.0);
  const [voiceSampleId, setVoiceSampleId] = useState("");
  const [aiVoiceSamples, setAiVoiceSamples] = useState<VoiceSample[]>([]);
  const [previewingAi, setPreviewingAi] = useState(false);
  const [affinity, setAffinity] = useState(0);
  const [relationshipNote, setRelationshipNote] = useState("");
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [saving, setSaving] = useState(false);
  const [designing, setDesigning] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSystemVoices(getKoreanVoices());
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const onChanged = () => setSystemVoices(getKoreanVoices());
      window.speechSynthesis.addEventListener?.("voiceschanged", onChanged);
      return () => {
        window.speechSynthesis.removeEventListener?.("voiceschanged", onChanged);
      };
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    void api
      .listVoiceSamples()
      .then(setAiVoiceSamples)
      .catch(() => {});
    if (character) {
      setName(character.name);
      setGender(character.gender || "");
      setRoleSummary(character.roleSummary);
      setVisualDesign(character.visualDesign);
      setSeed(character.seed);
      setLockDesign(character.lockDesign);
      setVoiceName(character.voiceName || "auto");
      setVoicePitch(character.voicePitch ?? 1.0);
      setVoiceSampleId(character.voiceSampleId || "");
      setAffinity(character.affinity ?? 0);
      setRelationshipNote(character.relationshipNote || "");
    } else {
      setName(initialName);
      setGender("");
      setRoleSummary("");
      setVisualDesign("");
      setSeed(Math.floor(Math.random() * 899_999_999) + 100_000_000);
      setLockDesign(true);
      setVoiceName("auto");
      setVoicePitch(1.0);
      setVoiceSampleId("");
      setAffinity(0);
      setRelationshipNote("");
    }
  }, [open, character, initialName]);

  const avatarUrl = toAssetUrl(character?.avatarImagePath);

  const ensureSaved = async (): Promise<CharacterProfile | null> => {
    if (!name.trim()) return null;
    setSaving(true);
    try {
      return await onSave({
        id: character?.id ?? null,
        bookId,
        name: name.trim(),
        gender,
        roleSummary: roleSummary.trim(),
        visualDesign: visualDesign.trim(),
        seed: seed > 0 ? seed : undefined,
        lockDesign,
        voiceName: voiceName === "auto" ? "" : voiceName,
        voicePitch,
        voiceSampleId,
        affinity,
        relationshipNote: relationshipNote.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const saved = await ensureSaved();
    if (saved) onClose();
  };

  const handleAutoDesign = async () => {
    if (!name.trim() || designing) return;
    setDesigning(true);
    try {
      const target = await ensureSaved();
      if (!target) return;
      const updated = await onGenerateDesign(target.id);
      if (updated) {
        setVisualDesign(updated.visualDesign);
      }
    } finally {
      setDesigning(false);
    }
  };

  const handleDrawAvatar = async (randomizeSeed = false) => {
    if (!name.trim() || isGeneratingAvatar) return;
    const target = await ensureSaved();
    if (!target) return;
    const updated = await onGenerateAvatar(target.id, randomizeSeed);
    if (updated) {
      setVisualDesign(updated.visualDesign);
      setSeed(updated.seed);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span>
              {character?.isProtagonist
                ? "주인공(나) 페르소나 · 프로필"
                : character
                ? `${character.name} · 캐릭터 디자인`
                : "새 등장인물 추가"}
            </span>
            {lockDesign && visualDesign.trim() && (
              <Badge variant="amber">
                <Lock className="w-2.5 h-2.5" />
                <span>디자인 고정됨</span>
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            {character?.isProtagonist
              ? "내 이름과 성별·페르소나를 적어두면 등장인물이 내 이름으로 부르며 설정에 맞게 반응해요."
              : "프로필 이미지와 고정 외형을 설정해 두면 이야기 속 일러스트에서도 같은 얼굴과 의상으로 일관되게 그려져요."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Top Split: Portrait Preview + Core Identity */}
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              {/* Square Avatar Portrait Card */}
              <div className="w-full sm:w-[168px] shrink-0 space-y-2">
                <div className="relative aspect-square rounded-2xl overflow-hidden border border-white/[0.1] bg-[#101012] flex items-center justify-center shadow-inner">
                  {isGeneratingAvatar ? (
                    <div className="absolute inset-0 atelier-shimmer flex flex-col items-center justify-center gap-2 p-3 text-center">
                      <Loader2 className="w-6 h-6 text-amber-300 animate-spin" />
                      <span className="text-[11px] text-zinc-200">
                        프로필 그리는 중...
                      </span>
                    </div>
                  ) : avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 text-zinc-500 p-4 text-center">
                      <UserRound className="w-9 h-9 text-zinc-600" />
                      <span className="text-[11px]">프로필 이미지 없음</span>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Button
                    size="sm"
                    variant={avatarUrl ? "secondary" : "default"}
                    disabled={!name.trim() || isGeneratingAvatar || saving}
                    onClick={() => void handleDrawAvatar(false)}
                    className="w-full"
                  >
                    {isGeneratingAvatar ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" />
                    )}
                    <span>{avatarUrl ? "프로필 다시 그리기" : "프로필 이미지 만들기"}</span>
                  </Button>

                  {avatarUrl && (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={isGeneratingAvatar || saving}
                      onClick={() => void handleDrawAvatar(true)}
                      className="w-full text-zinc-400"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>새 분위기로 다시 뽑기</span>
                    </Button>
                  )}
                </div>
              </div>

              {/* Name & Role Inputs */}
              <div className="flex-1 min-w-0 w-full space-y-3">
                <div>
                  <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                    {character?.isProtagonist ? "내 이름 (주인공 호칭) *" : "캐릭터 이름 *"}
                  </label>
                  <Input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={character?.isProtagonist ? "예: 지훈, 서연 (기본: 나)" : "예: 엘레나"}
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                    성별
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        {
                          id: "female",
                          label: "여성",
                          activeClass: "bg-rose-500/20 border-rose-400/45 text-rose-200",
                        },
                        {
                          id: "male",
                          label: "남성",
                          activeClass: "bg-sky-500/20 border-sky-400/45 text-sky-200",
                        },
                        {
                          id: "other",
                          label: "기타",
                          activeClass: "bg-white/[0.14] border-white/[0.28] text-zinc-100",
                        },
                        {
                          id: "",
                          label: "미정",
                          activeClass: "bg-white/[0.1] border-white/[0.2] text-zinc-200",
                        },
                      ] as const
                    ).map((opt) => {
                      const active = gender === opt.id;
                      return (
                        <button
                          key={opt.id || "none"}
                          type="button"
                          onClick={() => setGender(opt.id)}
                          className={cn(
                            "h-8 rounded-lg border text-[12px] font-medium transition cursor-pointer",
                            active
                              ? opt.activeClass
                              : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                    {character?.isProtagonist ? "내 페르소나 · 성격 · 배경" : "역할 · 성격 소개"}
                  </label>
                  <Textarea
                    rows={3}
                    value={roleSummary}
                    onChange={(e) => setRoleSummary(e.target.value)}
                    placeholder={
                      character?.isProtagonist
                        ? "예: 25살 복학생 선배. 평소엔 무심하지만 챙겨주는 성격, 큰 키에 낮은 목소리."
                        : "예: 비밀을 감춘 냉철한 의뢰인. 은발에 날카로운 눈매를 지녔다."
                    }
                  />
                </div>
              </div>
            </div>

            {/* Locked Visual Design Section */}
            <div className="p-3.5 rounded-xl bg-[#111114] border border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <div>
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      캐릭터 외형 디자인 고정
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      이야기 일러스트를 생성할 때마다 머리색·눈동자·의상 특징을 자동으로 유지해요.
                    </div>
                  </div>
                </div>
                <Switch checked={lockDesign} onCheckedChange={setLockDesign} />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-[11.5px] font-medium text-zinc-300">
                    고정 외형 시트 (영어 묘사 권장)
                  </label>
                  <Button
                    size="xs"
                    variant="amber"
                    disabled={!name.trim() || designing || saving}
                    onClick={() => void handleAutoDesign()}
                  >
                    {designing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>{designing ? "설계 중..." : "AI로 외형 자동 정리"}</span>
                  </Button>
                </div>
                <Textarea
                  rows={3}
                  value={visualDesign}
                  onChange={(e) => setVisualDesign(e.target.value)}
                  placeholder="비워두고 '프로필 이미지 만들기'를 누르면 캐릭터 설정에 맞춰 외형 시트를 자동으로 설계하고 고정해 줘요."
                  className="bg-[#18181D] text-[12px]"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                  <span>고유 시드</span>
                  <Input
                    type="number"
                    value={seed || ""}
                    onChange={(e) => setSeed(Number(e.target.value) || 0)}
                    className="w-36 h-7 bg-[#18181D] text-[11.5px] px-2"
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setSeed(Math.floor(Math.random() * 899_999_999) + 100_000_000)
                    }
                    title="시드 새로 뽑기"
                  >
                    <Dices className="w-3.5 h-3.5" />
                  </Button>
                </div>
                <span className="text-[10.5px] text-zinc-500">
                  같은 시드로 프로필 일관성 유지
                </span>
              </div>
            </div>

            {/* Affinity & Relationship Section (NPCs only) */}
            {!character?.isProtagonist && (
              <div className="p-3.5 rounded-xl bg-[#111114] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Heart className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                    <div>
                      <div className="text-[12.5px] font-semibold text-zinc-100">
                        호감도 · 관계 상태
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        대화에 따라 자동으로 조금씩 변하며, 직접 조정해 말투와 태도를 바꿀 수 있어요.
                      </div>
                    </div>
                  </div>
                  <Badge variant={affinity >= 20 ? "rose" : "secondary"} className="tabular-nums">
                    {affinity > 0 ? `+${affinity}` : affinity}
                  </Badge>
                </div>

                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={affinity}
                  onChange={(e) => setAffinity(Number(e.target.value))}
                  className="w-full accent-rose-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-zinc-500">
                  <span>적대 (-100)</span>
                  <span>중립 (0)</span>
                  <span>신뢰 (+50)</span>
                  <span>헌신 (+100)</span>
                </div>

                <Input
                  value={relationshipNote}
                  onChange={(e) => setRelationshipNote(e.target.value)}
                  placeholder="현재 관계 한 줄 메모 (예: 비밀을 공유하며 가까워진 사이)"
                  className="bg-[#18181D] text-[12px]"
                />
              </div>
            )}

            {/* Character Voice (TTS) Section */}
            <div className="p-3.5 rounded-xl bg-[#111114] border border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Volume2 className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <div>
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      캐릭터 목소리 (음성 낭독)
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      이야기를 읽어줄 때 이 인물의 대사에 적용되는 목소리 톤이에요.
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={previewingAi}
                  onClick={async () => {
                    const line = `${name.trim() || "나"}의 목소리예요. 오늘 이야기도 함께 만들어 갈까요?`;
                    if (voiceSampleId) {
                      setPreviewingAi(true);
                      try {
                        const ok = await ttsEngine.previewAiVoice(voiceSampleId, line);
                        if (!ok) ttsEngine.previewVoice(voiceName, voicePitch, gender, line);
                      } finally {
                        setPreviewingAi(false);
                      }
                    } else {
                      ttsEngine.previewVoice(voiceName, voicePitch, gender, line);
                    }
                  }}
                  className="h-7 px-2.5 shrink-0"
                >
                  {previewingAi ? (
                    <Loader2 className="w-3 h-3 animate-spin text-emerald-300" />
                  ) : (
                    <Volume2 className="w-3 h-3 text-sky-300" />
                  )}
                  <span>{previewingAi ? "생성 중..." : "미리 듣기"}</span>
                </Button>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-emerald-300 font-medium">
                  로컬 AI 복제·커스텀 목소리 프로필 (Qwen3-TTS 우선 적용)
                </label>
                <select
                  value={voiceSampleId}
                  onChange={(e) => setVoiceSampleId(e.target.value)}
                  className="w-full rounded-lg border border-emerald-500/25 bg-[#18181D] px-2.5 py-1.5 text-[12px] text-zinc-100 focus-visible:outline-emerald-300"
                >
                  <option value="">사용 안 함 (아래 기본 시스템 음성 사용)</option>
                  {aiVoiceSamples.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.mode === "clone" ? "복제" : s.mode === "design" ? "디자인" : s.speaker})
                    </option>
                  ))}
                </select>
                {aiVoiceSamples.length === 0 && (
                  <p className="text-[10px] text-zinc-500">
                    사이드바 상단 전환 메뉴 → <b>Voice Studio</b>에서 목소리 프로필을 저장하면 여기서 바로 선택할 수 있어요.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    목소리 프리셋 / 시스템 음성
                  </label>
                  <select
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#18181D] px-2.5 py-1.5 text-[12px] text-zinc-100 focus-visible:outline-amber-300"
                  >
                    <optgroup label="기본 톤 프리셋">
                      {VOICE_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </optgroup>
                    {systemVoices.length > 0 && (
                      <optgroup label="설치된 한국어 음성">
                        {systemVoices.map((v) => (
                          <option key={v.name} value={v.name}>
                            {v.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-1">
                    <span>목소리 높낮이</span>
                    <span className="text-sky-300 tabular-nums">{voicePitch.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1.35}
                    step={0.05}
                    value={voicePitch}
                    onChange={(e) => setVoicePitch(Number(e.target.value))}
                    className="w-full accent-sky-400 cursor-pointer mt-1.5"
                  />
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="justify-between">
            <div>
              {character && !character.isProtagonist && (
                <Button
                  size="sm"
                  variant="destructive-ghost"
                  onClick={() => {
                    onClose();
                    void onDelete(character.id);
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>인물 삭제</span>
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}>
                닫기
              </Button>
              <Button type="submit" size="sm" disabled={saving || !name.trim()}>
                {saving ? "저장 중..." : "저장"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
