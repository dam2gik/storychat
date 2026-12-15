import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Dices,
  Loader2,
  Palette,
  RefreshCw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  ADULT_THEME_POOL,
  ART_STYLE_PRESETS,
  GENERAL_THEME_POOL,
  type Book,
  type CreateBookInput,
  type StoryIdea,
  type ThemeSuggestion,
  type UpdateBookInput,
} from "../types";

interface BookModalProps {
  open: boolean;
  editingBook?: Book | null;
  onClose: () => void;
  onCreate: (input: CreateBookInput) => Promise<void>;
  onUpdate: (input: UpdateBookInput) => Promise<void>;
}

function pickRandomThemes(isAdult: boolean, count = 6): ThemeSuggestion[] {
  const pool = isAdult
    ? [...ADULT_THEME_POOL, ...GENERAL_THEME_POOL.slice(0, 4)]
    : [...GENERAL_THEME_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

export const BookModal: React.FC<BookModalProps> = ({
  open,
  editingBook,
  onClose,
  onCreate,
  onUpdate,
}) => {
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [genre, setGenre] = useState("판타지");
  const [concept, setConcept] = useState("");
  const [characters, setCharacters] = useState("");
  const [artStyle, setArtStyle] = useState(ART_STYLE_PRESETS[0].value);
  const [narratorTone, setNarratorTone] = useState(
    "몰입감 있고 생생한 이야기 문체"
  );
  const [autoImage, setAutoImage] = useState(true);
  const [isAdult, setIsAdult] = useState(false);
  const [saving, setSaving] = useState(false);

  // 2-step random theme -> story idea generator state
  const [themes, setThemes] = useState<ThemeSuggestion[]>([]);
  const [loadingThemes, setLoadingThemes] = useState(false);
  const [selectedTheme, setSelectedTheme] = useState<string | null>(null);
  const [storyIdeas, setStoryIdeas] = useState<StoryIdea[]>([]);
  const [loadingIdeas, setLoadingIdeas] = useState(false);
  const [appliedIdeaIdx, setAppliedIdeaIdx] = useState<number | null>(null);
  const [ideaError, setIdeaError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedTheme(null);
    setStoryIdeas([]);
    setAppliedIdeaIdx(null);
    setIdeaError(null);

    if (editingBook) {
      setTitle(editingBook.title);
      setSubtitle(editingBook.subtitle);
      setGenre(editingBook.genre);
      setConcept(editingBook.concept);
      setCharacters(editingBook.characters);
      setArtStyle(editingBook.artStyle);
      setNarratorTone(editingBook.narratorTone);
      setAutoImage(editingBook.autoImage);
      setIsAdult(editingBook.isAdult);
    } else {
      setTitle("");
      setSubtitle("");
      setGenre("판타지");
      setConcept("");
      setCharacters("");
      setArtStyle(ART_STYLE_PRESETS[0].value);
      setNarratorTone("몰입감 있고 생생한 이야기 문체");
      setAutoImage(true);
      setIsAdult(false);
      setThemes(pickRandomThemes(false, 6));
    }
  }, [open, editingBook]);

  const handleShuffleLocalThemes = useCallback((adultFlag: boolean) => {
    setThemes(pickRandomThemes(adultFlag, 6));
    setSelectedTheme(null);
    setStoryIdeas([]);
    setAppliedIdeaIdx(null);
    setIdeaError(null);
  }, []);

  const handleAiThemes = async () => {
    setLoadingThemes(true);
    setIdeaError(null);
    try {
      const fresh = await api.generateRandomThemes(isAdult);
      setThemes(fresh);
      setSelectedTheme(null);
      setStoryIdeas([]);
      setAppliedIdeaIdx(null);
    } catch (e) {
      setIdeaError(typeof e === "string" ? e : "AI 테마를 불러오지 못했어요.");
    } finally {
      setLoadingThemes(false);
    }
  };

  const handleSelectTheme = async (themeName: string) => {
    setSelectedTheme(themeName);
    setLoadingIdeas(true);
    setStoryIdeas([]);
    setAppliedIdeaIdx(null);
    setIdeaError(null);
    try {
      const ideas = await api.generateStoryIdeas(themeName, isAdult);
      setStoryIdeas(ideas);
    } catch (e) {
      setIdeaError(
        typeof e === "string" ? e : "추천 스토리를 불러오지 못했어요. 다시 시도해 주세요."
      );
    } finally {
      setLoadingIdeas(false);
    }
  };

  const handleApplyIdea = (idea: StoryIdea, idx: number) => {
    setTitle(idea.title);
    setSubtitle(idea.subtitle);
    setGenre(idea.genre);
    setConcept(idea.concept);
    setCharacters(idea.characters);
    if (idea.artStyle?.trim()) {
      setArtStyle(idea.artStyle);
    }
    if (idea.narratorTone?.trim()) {
      setNarratorTone(idea.narratorTone);
    }
    setAppliedIdeaIdx(idx);
  };

  const handleToggleAdult = (next: boolean) => {
    setIsAdult(next);
    if (!editingBook) {
      setThemes(pickRandomThemes(next, 6));
    }
  };

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !concept.trim()) return;
    setSaving(true);
    try {
      if (editingBook) {
        await onUpdate({
          id: editingBook.id,
          title: title.trim(),
          subtitle: subtitle.trim(),
          genre: genre.trim() || "판타지",
          concept: concept.trim(),
          characters: characters.trim(),
          artStyle: artStyle.trim() || ART_STYLE_PRESETS[0].value,
          narratorTone: narratorTone.trim(),
          autoImage,
          isAdult,
        });
      } else {
        await onCreate({
          title: title.trim(),
          subtitle: subtitle.trim(),
          genre: genre.trim() || "판타지",
          concept: concept.trim(),
          characters: characters.trim(),
          artStyle: artStyle.trim() || ART_STYLE_PRESETS[0].value,
          narratorTone: narratorTone.trim(),
          autoImage,
          isAdult,
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl max-h-[90vh] bg-[#161619] border border-white/[0.09] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-[15px] font-semibold text-zinc-100">
              {editingBook ? "이야기 설정 편집" : "새 책 만들기"}
            </h2>
            <p className="text-[12px] text-zinc-400 mt-0.5">
              테마를 고르면 AI가 랜덤으로 스토리를 추천해 드려요. 직접 입력하셔도 됩니다.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* 2-Step Random Theme -> Story Generator (for new books) */}
          {!editingBook && (
            <div className="p-3.5 rounded-xl bg-[#111114] border border-white/[0.07] space-y-3">
              {/* Step 1: Theme Picker */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-200">
                  <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                  <span>1. 테마 먼저 고르기</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggleAdult(!isAdult)}
                    className={`h-6 px-2 rounded-md text-[10.5px] font-semibold border transition cursor-pointer ${
                      isAdult
                        ? "bg-rose-600/25 border-rose-500/45 text-rose-200"
                        : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    19+ 테마 {isAdult ? "ON" : "OFF"}
                  </button>
                  <button
                    type="button"
                    disabled={loadingThemes}
                    onClick={() => handleShuffleLocalThemes(isAdult)}
                    className="h-6 px-2 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-300 flex items-center gap-1 transition cursor-pointer"
                  >
                    <Dices className="w-3 h-3 text-amber-300" />
                    <span>테마 섞기</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingThemes}
                    onClick={() => void handleAiThemes()}
                    className="h-6 px-2 rounded-md bg-amber-400/12 hover:bg-amber-400/20 border border-amber-400/25 text-[11px] text-amber-200 flex items-center gap-1 transition cursor-pointer"
                  >
                    {loadingThemes ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>AI 새 테마</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {themes.map((t) => {
                  const active = selectedTheme === t.name;
                  return (
                    <button
                      key={t.name}
                      type="button"
                      disabled={loadingIdeas}
                      onClick={() => void handleSelectTheme(t.name)}
                      className={`text-left px-2.5 py-2 rounded-lg border transition cursor-pointer ${
                        active
                          ? "bg-white/[0.12] border-amber-400/50 text-white"
                          : "bg-[#18181D] hover:bg-[#202027] border-white/[0.06] text-zinc-200"
                      }`}
                    >
                      <div className="text-[12px] font-semibold truncate">{t.name}</div>
                      <div className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                        {t.tagline}
                      </div>
                    </button>
                  );
                })}
              </div>

              {ideaError && (
                <div className="px-3 py-2 rounded-lg bg-rose-950/40 border border-rose-500/30 text-[11.5px] text-rose-200">
                  {ideaError}
                </div>
              )}

              {/* Step 2: Recommended Stories for the Chosen Theme */}
              {selectedTheme && (
                <div className="pt-2.5 border-t border-white/[0.07] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-amber-200">
                      2. 「{selectedTheme}」 추천 스토리
                    </span>
                    <button
                      type="button"
                      disabled={loadingIdeas}
                      onClick={() => void handleSelectTheme(selectedTheme)}
                      className="h-6 px-2 rounded-md bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-45 text-[11px] text-zinc-300 flex items-center gap-1 transition cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${loadingIdeas ? "animate-spin" : ""}`}
                      />
                      <span>다른 스토리 뽑기</span>
                    </button>
                  </div>

                  {loadingIdeas ? (
                    <div className="p-4 rounded-lg bg-[#17171C] border border-white/[0.06] flex items-center justify-center gap-2 text-[12px] text-zinc-300">
                      <Loader2 className="w-4 h-4 text-amber-300 animate-spin" />
                      <span>「{selectedTheme}」 이야깃거리 3편을 구상하고 있어요...</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {storyIdeas.map((idea, idx) => {
                        const applied = appliedIdeaIdx === idx;
                        return (
                          <button
                            key={`${idea.title}-${idx}`}
                            type="button"
                            onClick={() => handleApplyIdea(idea, idx)}
                            className={`w-full text-left p-3 rounded-lg border transition cursor-pointer ${
                              applied
                                ? "bg-emerald-950/35 border-emerald-500/40"
                                : "bg-[#18181D] hover:bg-[#212128] border-white/[0.07]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[13px] font-semibold text-zinc-100 truncate">
                                  {idea.title}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-400 shrink-0">
                                  {idea.genre}
                                </span>
                              </div>
                              {applied ? (
                                <span className="text-[11px] text-emerald-300 font-medium flex items-center gap-1 shrink-0">
                                  <Check className="w-3 h-3" />
                                  <span>적용됨</span>
                                </span>
                              ) : (
                                <span className="text-[10.5px] text-zinc-500 shrink-0">
                                  눌러서 채우기
                                </span>
                              )}
                            </div>
                            <p className="text-[11.5px] text-amber-200/85 mt-0.5">
                              {idea.subtitle}
                            </p>
                            <p className="text-[11.5px] text-zinc-400 mt-1 line-clamp-2 leading-relaxed">
                              {idea.concept}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Title & Genre */}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                책 제목 *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="예: 안개 항구의 시계수리공"
                className="w-full h-9 px-3 rounded-lg bg-[#101012] border border-white/[0.09] text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                장르
              </label>
              <input
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="판타지, 로맨스 등"
                className="w-full h-9 px-3 rounded-lg bg-[#101012] border border-white/[0.09] text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
              />
            </div>
          </div>

          {/* Subtitle */}
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-1">
              한 줄 소개
            </label>
            <input
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="예: 멈춰 선 시간을 되감는 항구 도시의 미스터리"
              className="w-full h-9 px-3 rounded-lg bg-[#101012] border border-white/[0.09] text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
            />
          </div>

          {/* Concept */}
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-1">
              세계관 & 시작 상황 *
            </label>
            <textarea
              required
              rows={3}
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              placeholder="이야기의 배경과 주인공이 처한 상황을 자유롭게 적어 주세요."
              className="w-full px-3 py-2 rounded-lg bg-[#101012] border border-white/[0.09] text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400 resize-y leading-relaxed"
            />
          </div>

          {/* Characters */}
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-1">
              등장인물 (선택)
            </label>
            <textarea
              rows={2}
              value={characters}
              onChange={(e) => setCharacters(e.target.value)}
              placeholder="- 엘레나: 비밀을 감춘 의뢰인&#10;- 하워드: 항구의 등대지기"
              className="w-full px-3 py-2 rounded-lg bg-[#101012] border border-white/[0.09] text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400 resize-y leading-relaxed"
            />
          </div>

          {/* Art Style */}
          <div>
            <label className="text-[12px] font-medium text-zinc-300 flex items-center gap-1.5 mb-1.5">
              <Palette className="w-3.5 h-3.5 text-amber-300" />
              <span>삽화 화풍</span>
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {ART_STYLE_PRESETS.map((st) => (
                <button
                  key={st.label}
                  type="button"
                  onClick={() => setArtStyle(st.value)}
                  className={`px-2.5 py-1 rounded-md text-[11px] border transition cursor-pointer ${
                    artStyle === st.value
                      ? "bg-white/[0.12] border-white/[0.25] text-white"
                      : "bg-[#1C1C20] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={artStyle}
              onChange={(e) => setArtStyle(e.target.value)}
              placeholder="원하는 그림체 설명을 자유롭게 입력해 보세요"
              className="w-full h-8 px-3 rounded-lg bg-[#101012] border border-white/[0.08] text-[12px] text-zinc-300 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
            />
          </div>

          {/* Narrator Tone */}
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-1">
              이야기 분위기 · 문체
            </label>
            <input
              type="text"
              value={narratorTone}
              onChange={(e) => setNarratorTone(e.target.value)}
              placeholder="예: 서정적이고 따뜻한 문체, 긴장감 있는 전개"
              className="w-full h-9 px-3 rounded-lg bg-[#101012] border border-white/[0.09] text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-400"
            />
          </div>

          {/* Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <label className="flex items-start justify-between gap-2.5 p-3 rounded-lg bg-[#1C1C20] border border-white/[0.06] cursor-pointer">
              <div>
                <div className="text-[12px] font-medium text-zinc-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  <span>자동 삽화 그리기</span>
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                  장면이 바뀔 때 어울리는 그림을 자동으로 그려 보관해요.
                </p>
              </div>
              <input
                type="checkbox"
                checked={autoImage}
                onChange={(e) => setAutoImage(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-amber-400 shrink-0 cursor-pointer"
              />
            </label>

            <label
              className={`flex items-start justify-between gap-2.5 p-3 rounded-lg border transition cursor-pointer ${
                isAdult
                  ? "bg-rose-950/35 border-rose-500/35"
                  : "bg-[#1C1C20] border-white/[0.06]"
              }`}
            >
              <div>
                <div className="text-[12px] font-medium text-zinc-100 flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-rose-600 text-[9px] font-bold text-white">
                    19
                  </span>
                  <span>19+ 성인 콘텐츠</span>
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                  이야기와 삽화 모두 강렬한 성인 연출을 허용하고 19 블러 보호를 켜요.
                </p>
              </div>
              <input
                type="checkbox"
                checked={isAdult}
                onChange={(e) => handleToggleAdult(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-rose-500 shrink-0 cursor-pointer"
              />
            </label>
          </div>

          {/* Footer Buttons */}
          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-lg text-[12px] font-medium text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition cursor-pointer"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving || !title.trim() || !concept.trim()}
              className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-40 text-zinc-950 font-semibold text-[12px] transition cursor-pointer"
            >
              {saving
                ? "저장 중..."
                : editingBook
                ? "설정 저장"
                : "책 만들고 시작하기"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
