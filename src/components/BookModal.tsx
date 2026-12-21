import React, { useEffect, useState } from "react";
import {
  Check,
  Dices,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { api } from "../api";
import { ModelGalleryPicker } from "./ModelGalleryPicker";
import { LoraPicker } from "./LoraPicker";
import {
  ADULT_CATEGORIES,
  ADULT_INTENSITY_OPTIONS,
  ART_STYLE_CATEGORIES,
  ART_STYLE_PRESETS,
  CURATED_IMAGE_MODELS,
  GENERAL_CATEGORIES,
  type AdultIntensity,
  type ArtStyleCategory,
  type ArtStylePreset,
  type Book,
  type CharacterGender,
  type CreateBookInput,
  type EmbeddedPromptEngineStatus,
  type LocalArtEngineStatus,
  type PlayerPersonaPreset,
  type StoryIdea,
  type UpdateBookInput,
} from "../types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface CharacterDraft {
  name: string;
  gender: CharacterGender;
  role: string;
}

function normalizeGenderToken(raw: string): CharacterGender {
  const lower = raw.trim().toLowerCase();
  if (["female", "f", "woman", "girl", "여", "여성", "여자"].includes(lower)) return "female";
  if (["male", "m", "man", "boy", "남", "남성", "남자"].includes(lower)) return "male";
  if (["other", "nonbinary", "기타", "중성", "무성"].includes(lower)) return "other";
  return "";
}

function parseCharacterDrafts(raw: string): CharacterDraft[] {
  const list: CharacterDraft[] = [];
  for (const line of raw.split(/\r?\n/)) {
    let s = line.trim();
    if (!s) continue;
    s = s.replace(/^[-*•·▪\s]+/, "").replace(/^\d+[.)]\s+/, "").trim();
    if (!s) continue;

    let nameRaw = s;
    let role = "";
    const colonMatch = s.match(/^([^:：]+)[:：]\s*(.*)$/);
    const dashMatch = !colonMatch ? s.match(/^(.+?)\s[-—]\s(.*)$/) : null;
    if (colonMatch) {
      nameRaw = colonMatch[1].trim();
      role = colonMatch[2].trim();
    } else if (dashMatch) {
      nameRaw = dashMatch[1].trim();
      role = dashMatch[2].trim();
    }

    let gender: CharacterGender = "";
    const tagMatch = nameRaw.match(/^(.*?)\s*[(\[]([^)\]]+)[)\]]\s*$/);
    if (tagMatch) {
      const g = normalizeGenderToken(tagMatch[2]);
      if (g) {
        gender = g;
        nameRaw = tagMatch[1].trim();
      }
    }

    const name = nameRaw.replace(/^[*_"'「」\[\]]+|[*_"'「」\[\]]+$/g, "").trim();
    if (name) {
      list.push({ name, gender, role });
    }
  }
  return list;
}

function serializeCharacterDrafts(drafts: CharacterDraft[]): string {
  const genderLabel: Record<CharacterGender, string> = {
    "": "",
    female: "여성",
    male: "남성",
    other: "기타",
  };
  return drafts
    .filter((d) => d.name.trim())
    .map((d) => {
      const g = genderLabel[d.gender];
      const head = g ? `${d.name.trim()} (${g})` : d.name.trim();
      return d.role.trim() ? `- ${head}: ${d.role.trim()}` : `- ${head}`;
    })
    .join("\n");
}

const GENDER_OPTIONS: { id: Exclude<CharacterGender, "">; label: string; activeClass: string }[] = [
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
];

function inferStyleCategory(
  stylePrompt: string,
  presetCategory?: ArtStyleCategory
): ArtStyleCategory {
  if (presetCategory && presetCategory !== "free") return presetCategory;
  const lower = stylePrompt.toLowerCase();
  if (
    /photo|dslr|cinematic|film|editorial|noir|realistic|50mm|35mm|85mm|camera|portrait photography/.test(
      lower
    )
  ) {
    return "photo";
  }
  if (/3d|unreal|cyberpunk|pixel/.test(lower)) {
    return "genre";
  }
  if (/watercolor|oil painting|gouache|pastel|ink wash|storybook|painterly/.test(lower)) {
    return "painting";
  }
  if (/anime|webtoon|manga|cel shad|manhwa|visual novel|ghibli|illustration/.test(lower)) {
    return "anime";
  }
  return "free";
}

function findInstalledMatchForCurated(
  curatedId: string,
  installedFiles: string[]
): string | null {
  const meta = CURATED_IMAGE_MODELS.find((m) => m.id === curatedId);
  if (!meta) return null;
  const fileLower = meta.fileName?.toLowerCase();
  if (fileLower) {
    const exact = installedFiles.find((f) => f.toLowerCase() === fileLower);
    if (exact) return exact;
  }
  if (meta.matchKeywords?.length) {
    const byKw = installedFiles.find((f) => {
      const fl = f.toLowerCase();
      return meta.matchKeywords!.some((kw) => fl.includes(kw.toLowerCase()));
    });
    if (byKw) return byKw;
  }
  return null;
}

function pickBestModelForArtStyle(
  cat: ArtStyleCategory,
  installedFiles: string[],
  isAdultFlag: boolean,
  agyAvailable: boolean
): {
  provider: "agy" | "comfyui";
  modelFile: string;
  label: string;
  idealSuggestion: string | null;
} {
  const priorityByCat: Record<ArtStyleCategory, string[]> = {
    photo: ["krea-2-turbo", "realvis-xl-5", "juggernaut-xl", "dreamshaper-xl"],
    anime: isAdultFlag
      ? ["wai-illustrious", "hassaku-xl", "noobai-xl", "animagine-xl", "kohaku-xl", "blue-pencil-xl"]
      : ["animagine-xl", "hassaku-xl", "wai-illustrious", "kohaku-xl", "blue-pencil-xl", "noobai-xl"],
    painting: ["dreamshaper-xl", "blue-pencil-xl", "kohaku-xl", "animagine-xl", "realvis-xl-5"],
    genre: ["dreamshaper-xl", "juggernaut-xl", "noobai-xl", "realvis-xl-5", "wai-illustrious"],
    free: isAdultFlag
      ? ["wai-illustrious", "hassaku-xl", "krea-2-turbo", "realvis-xl-5", "animagine-xl"]
      : ["animagine-xl", "realvis-xl-5", "krea-2-turbo", "dreamshaper-xl", "hassaku-xl"],
  };

  const priorities = priorityByCat[cat];

  // 1) Try matching curated priority models that are already installed locally
  for (const curatedId of priorities) {
    const matched = findInstalledMatchForCurated(curatedId, installedFiles);
    if (matched) {
      const meta = CURATED_IMAGE_MODELS.find((m) => m.id === curatedId);
      return {
        provider: "comfyui",
        modelFile: matched,
        label: meta ? `${meta.name} (${matched.replace(/\.(safetensors|ckpt)$/i, "")})` : matched,
        idealSuggestion: null,
      };
    }
  }

  // 2) Try matching any user-added custom checkpoint by filename keywords (e.g. gonzalomo/krea/real vs hassaku/illustrious)
  if (installedFiles.length > 0) {
    const photoRegex = /krea|gonzalomo|realvis|realistic|juggernaut|epicrealism|cyberrealistic|photo/i;
    const animeRegex = /hassaku|wai|illustrious|animagine|noob|kohaku|bluepencil|anime|pony/i;
    const customMatch =
      cat === "photo"
        ? installedFiles.find((f) => photoRegex.test(f))
        : cat === "anime"
        ? installedFiles.find((f) => animeRegex.test(f))
        : installedFiles[0];

    const idealMeta = CURATED_IMAGE_MODELS.find((m) => m.id === priorities[0]);

    if (customMatch) {
      return {
        provider: "comfyui",
        modelFile: customMatch,
        label: customMatch.replace(/\.(safetensors|ckpt)$/i, ""),
        idealSuggestion: null,
      };
    }

    // Fallback to first installed local model, with a gentle note on the ideal model for this style
    return {
      provider: "comfyui",
      modelFile: installedFiles[0],
      label: installedFiles[0].replace(/\.(safetensors|ckpt)$/i, ""),
      idealSuggestion: idealMeta?.name ?? null,
    };
  }

  // 3) No local models installed — use built-in AI illustration only if agy CLI is connected,
  // otherwise stay on comfyui so fresh PCs without agy don't silently route to a missing CLI
  const idealMeta = CURATED_IMAGE_MODELS.find((m) => m.id === priorities[0]);
  if (!agyAvailable) {
    return {
      provider: "comfyui",
      modelFile: "",
      label: "로컬 화풍 (모델 설치 필요)",
      idealSuggestion: idealMeta?.name ?? null,
    };
  }
  return {
    provider: "agy",
    modelFile: "",
    label: "기본 일러스트",
    idealSuggestion: idealMeta?.name ?? null,
  };
}

interface BookModalProps {
  open: boolean;
  editingBook?: Book | null;
  defaultPlayerGender?: CharacterGender;
  defaultPlayerName?: string;
  defaultPlayerPersona?: string;
  savedPersonas?: PlayerPersonaPreset[];
  defaultImageProvider?: "agy" | "comfyui";
  defaultImageModel?: string;
  defaultLoraName?: string;
  defaultLoraStrength?: number;
  agyAvailable?: boolean;
  onClose: () => void;
  onCreate: (input: CreateBookInput) => Promise<void>;
  onUpdate: (input: UpdateBookInput) => Promise<void>;
}

export const BookModal: React.FC<BookModalProps> = ({
  open,
  editingBook,
  defaultPlayerGender = "",
  defaultPlayerName = "",
  defaultPlayerPersona = "",
  savedPersonas = [],
  defaultImageProvider = "comfyui",
  defaultImageModel = "",
  defaultLoraName = "",
  defaultLoraStrength = 0.75,
  agyAvailable = false,
  onClose,
  onCreate,
  onUpdate,
}) => {
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [genre, setGenre] = useState("판타지");
  const [concept, setConcept] = useState("");
  const [characterDrafts, setCharacterDrafts] = useState<CharacterDraft[]>([
    { name: "", gender: "", role: "" },
  ]);
  const [artStyle, setArtStyle] = useState(ART_STYLE_PRESETS[0].value);
  const [styleCategory, setStyleCategory] = useState<"all" | ArtStyleCategory>("all");
  const [narratorTone, setNarratorTone] = useState(
    "몰입감 있고 생생한 이야기 문체"
  );
  const [autoImage, setAutoImage] = useState(true);
  const [isAdult, setIsAdult] = useState(false);
  const [playerGender, setPlayerGender] = useState<CharacterGender>("");
  const [playerName, setPlayerName] = useState("");
  const [playerPersona, setPlayerPersona] = useState("");
  const [adultIntensity, setAdultIntensity] = useState<AdultIntensity>("explicit");
  const [imageProvider, setImageProvider] = useState<"agy" | "comfyui">("agy");
  const [imageModel, setImageModel] = useState("");
  const [loraName, setLoraName] = useState("");
  const [loraStrength, setLoraStrength] = useState(0.75);
  const [chatProvider, setChatProvider] = useState<"" | "agy" | "embedded" | "openai_compat">(
    ""
  );
  const [chatModel, setChatModel] = useState("");
  const [modelAccordion, setModelAccordion] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [artEngineStatus, setArtEngineStatus] = useState<LocalArtEngineStatus | null>(null);
  const [embeddedLlmStatus, setEmbeddedLlmStatus] = useState<EmbeddedPromptEngineStatus | null>(
    null
  );
  const [autoMatchedNote, setAutoMatchedNote] = useState<string | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [storyIdeas, setStoryIdeas] = useState<StoryIdea[]>([]);
  const [loadingIdeas, setLoadingIdeas] = useState(false);
  const [appliedIdeaIdx, setAppliedIdeaIdx] = useState<number | null>(null);
  const [ideaError, setIdeaError] = useState<string | null>(null);

  const categories = isAdult ? ADULT_CATEGORIES : GENERAL_CATEGORIES;

  useEffect(() => {
    if (!open) return;
    setSelectedCategory(null);
    setStoryIdeas([]);
    setAppliedIdeaIdx(null);
    setIdeaError(null);
    setAutoMatchedNote(null);

    void api
      .getLocalArtEngineStatus()
      .then(setArtEngineStatus)
      .catch(() => {});
    void api
      .getEmbeddedPromptEngineStatus()
      .then(setEmbeddedLlmStatus)
      .catch(() => {});

    if (editingBook) {
      setTitle(editingBook.title);
      setSubtitle(editingBook.subtitle);
      setGenre(editingBook.genre);
      setConcept(editingBook.concept);
      const parsed = parseCharacterDrafts(editingBook.characters);
      setCharacterDrafts(parsed.length > 0 ? parsed : [{ name: "", gender: "", role: "" }]);
      setArtStyle(editingBook.artStyle);
      setNarratorTone(editingBook.narratorTone);
      setAutoImage(editingBook.autoImage);
      setIsAdult(editingBook.isAdult);
      setPlayerGender(editingBook.playerGender || "");
      setPlayerName(editingBook.playerName || "");
      setPlayerPersona(editingBook.playerPersona || "");
      setAdultIntensity(
        (ADULT_INTENSITY_OPTIONS.some((o) => o.id === editingBook.adultIntensity)
          ? editingBook.adultIntensity
          : "explicit") as AdultIntensity
      );
      setImageProvider(editingBook.imageProvider === "comfyui" ? "comfyui" : "agy");
      setImageModel(editingBook.imageModel || "");
      setLoraName(editingBook.loraName || "");
      setLoraStrength(editingBook.loraStrength ?? 0.75);
      setChatProvider(
        editingBook.chatProvider === "openai_compat"
          ? "openai_compat"
          : editingBook.chatProvider === "embedded"
          ? "embedded"
          : editingBook.chatProvider === "agy"
          ? "agy"
          : ""
      );
      setChatModel(editingBook.chatModel || "");
      setModelAccordion(
        editingBook.imageProvider === "comfyui" ||
          editingBook.chatProvider === "openai_compat" ||
          editingBook.chatProvider === "embedded"
          ? "models"
          : ""
      );
    } else {
      setTitle("");
      setSubtitle("");
      setGenre("판타지");
      setConcept("");
      setCharacterDrafts([{ name: "", gender: "", role: "" }]);
      setArtStyle(ART_STYLE_PRESETS[0].value);
      setNarratorTone("몰입감 있고 생생한 이야기 문체");
      setAutoImage(true);
      setIsAdult(false);
      let rememberedGender: CharacterGender = defaultPlayerGender || "";
      if (!rememberedGender) {
        try {
          const saved = localStorage.getItem("storychat_player_gender");
          if (saved === "male" || saved === "female" || saved === "other") {
            rememberedGender = saved;
          }
        } catch {
          // ignore
        }
      }
      setPlayerGender(rememberedGender);
      setPlayerName(defaultPlayerName);
      setPlayerPersona(defaultPlayerPersona);
      setAdultIntensity("explicit");
      const initialImgProv =
        defaultImageProvider === "comfyui" || !agyAvailable ? "comfyui" : "agy";
      setImageProvider(initialImgProv);
      setImageModel(initialImgProv === "comfyui" ? defaultImageModel : "");
      setLoraName(initialImgProv === "comfyui" ? defaultLoraName : "");
      setLoraStrength(defaultLoraStrength ?? 0.75);
      setChatProvider("");
      setChatModel("");
      setModelAccordion("");
    }
  }, [
    open,
    editingBook,
    defaultPlayerGender,
    defaultPlayerName,
    defaultPlayerPersona,
    defaultImageProvider,
    defaultImageModel,
    defaultLoraName,
    defaultLoraStrength,
    agyAvailable,
  ]);

  // If creating a new book with local ComfyUI and no default checkpoint is set yet,
  // auto-select the first installed local checkpoint once engine status arrives.
  useEffect(() => {
    if (!open || editingBook) return;
    if (
      imageProvider === "comfyui" &&
      !imageModel &&
      (artEngineStatus?.installedModels.length ?? 0) > 0
    ) {
      setImageModel(artEngineStatus!.installedModels[0]);
    }
  }, [open, editingBook, imageProvider, imageModel, artEngineStatus]);

  const handleChangePlayerGender = (next: CharacterGender) => {
    setPlayerGender(next);
    try {
      localStorage.setItem("storychat_player_gender", next);
    } catch {
      // ignore
    }
  };

  const handleSelectCategory = async (categoryName: string, adultOverride?: boolean) => {
    const adultFlag = adultOverride ?? isAdult;
    setSelectedCategory(categoryName);
    setLoadingIdeas(true);
    setStoryIdeas([]);
    setAppliedIdeaIdx(null);
    setIdeaError(null);
    try {
      const ideas = await api.generateStoryIdeas(categoryName, adultFlag, playerGender);
      setStoryIdeas(ideas);
    } catch (e) {
      setIdeaError(
        typeof e === "string"
          ? e
          : "추천 스토리를 불러오지 못했어요. 다시 시도해 주세요."
      );
    } finally {
      setLoadingIdeas(false);
    }
  };

  const handleRandomCategory = () => {
    const randomCat = categories[Math.floor(Math.random() * categories.length)];
    void handleSelectCategory(randomCat);
  };

  const applyAutoConfigForStyle = (
    styleValue: string,
    presetCategory: ArtStyleCategory | undefined,
    adultFlag: boolean,
    alsoSuggestChatWriter = false
  ) => {
    const cat = inferStyleCategory(styleValue, presetCategory);
    const installed = artEngineStatus?.installedModels ?? [];
    const pick = pickBestModelForArtStyle(cat, installed, adultFlag, agyAvailable);

    setImageProvider(pick.provider);
    setImageModel(pick.modelFile);
    // Clear LoRA when switching major style families so photo/anime LoRAs don't clash
    if (cat === "photo") {
      setLoraName("");
    }

    let chatNote = "";
    if (
      alsoSuggestChatWriter &&
      adultFlag &&
      (embeddedLlmStatus?.installedModels.length ?? 0) > 0
    ) {
      setChatProvider("embedded");
      chatNote = " · 작가: 내장 로컬(무검열)";
    }

    const noteParts = [`이미지 모델: ${pick.label}${chatNote}`];
    if (pick.idealSuggestion) {
      noteParts.push(`(이 화풍 추천: ${pick.idealSuggestion})`);
    }
    setAutoMatchedNote(noteParts.join(" "));
  };

  const handleSelectArtStylePreset = (preset: ArtStylePreset) => {
    setArtStyle(preset.value);
    applyAutoConfigForStyle(preset.value, preset.category, isAdult, false);
  };

  const handleApplyIdea = (idea: StoryIdea, idx: number) => {
    setTitle(idea.title);
    setSubtitle(idea.subtitle);
    setGenre(idea.genre);
    setConcept(idea.concept);
    const parsed = parseCharacterDrafts(idea.characters);
    setCharacterDrafts(parsed.length > 0 ? parsed : [{ name: "", gender: "", role: "" }]);
    const nextArtStyle = idea.artStyle?.trim() ? idea.artStyle : artStyle;
    if (idea.artStyle?.trim()) {
      setArtStyle(idea.artStyle);
    }
    if (idea.narratorTone?.trim()) {
      setNarratorTone(idea.narratorTone);
    }
    applyAutoConfigForStyle(nextArtStyle, undefined, isAdult, true);
    setAppliedIdeaIdx(idx);
  };

  const handleToggleAdult = (next: boolean) => {
    setIsAdult(next);
    setSelectedCategory(null);
    setStoryIdeas([]);
    setAppliedIdeaIdx(null);
    setIdeaError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !concept.trim()) return;
    const serializedCharacters = serializeCharacterDrafts(characterDrafts);
    setSaving(true);
    try {
      if (editingBook) {
        await onUpdate({
          id: editingBook.id,
          title: title.trim(),
          subtitle: subtitle.trim(),
          genre: genre.trim() || "판타지",
          concept: concept.trim(),
          characters: serializedCharacters,
          artStyle: artStyle.trim(),
          narratorTone: narratorTone.trim(),
          autoImage,
          isAdult,
          adultIntensity,
          playerGender,
          playerName: playerName.trim(),
          playerPersona: playerPersona.trim(),
          imageProvider,
          imageModel: imageProvider === "comfyui" ? imageModel : "",
          loraName: imageProvider === "comfyui" ? loraName : "",
          loraStrength: imageProvider === "comfyui" ? loraStrength : 0.75,
          chatProvider,
          chatModel: chatProvider === "openai_compat" ? chatModel.trim() : "",
        });
      } else {
        await onCreate({
          title: title.trim(),
          subtitle: subtitle.trim(),
          genre: genre.trim() || "판타지",
          concept: concept.trim(),
          characters: serializedCharacters,
          artStyle: artStyle.trim(),
          narratorTone: narratorTone.trim(),
          autoImage,
          isAdult,
          adultIntensity,
          playerGender,
          playerName: playerName.trim(),
          playerPersona: playerPersona.trim(),
          imageProvider,
          imageModel: imageProvider === "comfyui" ? imageModel : "",
          chatProvider: chatProvider || undefined,
          chatModel:
            chatProvider === "openai_compat" && chatModel.trim()
              ? chatModel.trim()
              : undefined,
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editingBook ? "이야기 설정 편집" : "새 책 만들기"}
          </DialogTitle>
          <DialogDescription>
            카테고리를 고르면 어울리는 스토리를 랜덤으로 추천해 드려요.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {/* Category -> Random Story Generator (for new books) */}
            {!editingBook && (
              <div className="p-3.5 rounded-xl bg-[#111114] border border-white/[0.07] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-200">
                    <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                    <span>1. 카테고리 고르기</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center rounded-md bg-black/35 border border-white/[0.08] p-0.5">
                      <span className="px-1.5 text-[10.5px] text-zinc-400">내 성별</span>
                      {(
                        [
                          { id: "male", label: "남성" },
                          { id: "female", label: "여성" },
                          { id: "", label: "무관" },
                        ] as const
                      ).map((g) => (
                        <button
                          key={g.id || "any"}
                          type="button"
                          onClick={() => handleChangePlayerGender(g.id)}
                          className={cn(
                            "px-2 py-0.5 rounded text-[10.5px] transition cursor-pointer",
                            playerGender === g.id
                              ? g.id === "male"
                                ? "bg-sky-500/25 text-sky-100 font-semibold"
                                : g.id === "female"
                                ? "bg-rose-500/25 text-rose-100 font-semibold"
                                : "bg-white/[0.14] text-white font-medium"
                              : "text-zinc-400 hover:text-zinc-200"
                          )}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                    <Button
                      size="xs"
                      variant={isAdult ? "destructive" : "outline"}
                      onClick={() => handleToggleAdult(!isAdult)}
                    >
                      19+ 카테고리 {isAdult ? "ON" : "OFF"}
                    </Button>
                    <Button
                      size="xs"
                      variant="amber"
                      disabled={loadingIdeas}
                      onClick={handleRandomCategory}
                    >
                      <Dices className="w-3 h-3" />
                      <span>랜덤 추천</span>
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {categories.map((cat) => {
                    const active = selectedCategory === cat;
                    return (
                      <Button
                        key={cat}
                        size="xs"
                        variant={active ? "default" : "outline"}
                        disabled={loadingIdeas}
                        onClick={() => void handleSelectCategory(cat)}
                        className="h-7 px-3 rounded-lg text-[12px]"
                      >
                        {cat}
                      </Button>
                    );
                  })}
                </div>

                {ideaError && (
                  <div className="px-3 py-2 rounded-lg bg-rose-950/40 border border-rose-500/30 text-[11.5px] text-rose-200">
                    {ideaError}
                  </div>
                )}

                {selectedCategory && (
                  <div className="pt-2.5 border-t border-white/[0.07] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-amber-200">
                        2. 「{selectedCategory}」 추천 스토리
                      </span>
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={loadingIdeas}
                        onClick={() => void handleSelectCategory(selectedCategory)}
                      >
                        <RefreshCw
                          className={cn("w-3 h-3", loadingIdeas && "animate-spin")}
                        />
                        <span>다른 스토리 뽑기</span>
                      </Button>
                    </div>

                    {loadingIdeas ? (
                      <div className="p-4 rounded-lg bg-[#17171C] border border-white/[0.06] flex items-center justify-center gap-2 text-[12px] text-zinc-300">
                        <Loader2 className="w-4 h-4 text-amber-300 animate-spin" />
                        <span>「{selectedCategory}」 스토리 3편을 구상하고 있어요...</span>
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
                              className={cn(
                                "w-full text-left p-3 rounded-lg border transition cursor-pointer",
                                applied
                                  ? "bg-emerald-950/35 border-emerald-500/40"
                                  : "bg-[#18181D] hover:bg-[#212128] border-white/[0.07]"
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-[13px] font-semibold text-zinc-100 truncate">
                                    {idea.title}
                                  </span>
                                  <Badge variant="secondary" className="shrink-0">
                                    {idea.genre}
                                  </Badge>
                                </div>
                                {applied ? (
                                  <Badge variant="emerald" className="shrink-0">
                                    <Check className="w-3 h-3" />
                                    <span>적용됨</span>
                                  </Badge>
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
                <Input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="예: 안개 항구의 시계수리공"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                  장르
                </label>
                <Input
                  type="text"
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  placeholder="판타지, 로맨스 등"
                />
              </div>
            </div>

            {/* Subtitle */}
            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                한 줄 소개
              </label>
              <Input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="예: 멈춰 선 시간을 되감는 항구 도시의 미스터리"
              />
            </div>

            {/* Concept */}
            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1">
                세계관 & 시작 상황 *
              </label>
              <Textarea
                required
                rows={3}
                value={concept}
                onChange={(e) => setConcept(e.target.value)}
                placeholder="이야기의 배경과 주인공이 처한 상황을 자유롭게 적어 주세요."
              />
            </div>

            {/* Structured Characters with Gender Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[12px] font-medium text-zinc-300">
                  등장인물 · 성별 (선택)
                </label>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() =>
                    setCharacterDrafts((prev) => [
                      ...prev,
                      { name: "", gender: "", role: "" },
                    ])
                  }
                >
                  <Plus className="w-3 h-3" />
                  <span>인물 추가</span>
                </Button>
              </div>

              <div className="space-y-1.5">
                {characterDrafts.map((draft, idx) => (
                  <div
                    key={idx}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 p-2 rounded-lg bg-[#111114] border border-white/[0.07]"
                  >
                    <Input
                      type="text"
                      value={draft.name}
                      onChange={(e) =>
                        setCharacterDrafts((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, name: e.target.value } : item
                          )
                        )
                      }
                      placeholder="이름 (예: 엘레나)"
                      className="w-28 sm:w-32 h-8 bg-[#18181D] text-[12px] shrink-0"
                    />

                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#18181D] border border-white/[0.07] shrink-0">
                      {GENDER_OPTIONS.map((opt) => {
                        const active = draft.gender === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setCharacterDrafts((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        gender: item.gender === opt.id ? "" : opt.id,
                                      }
                                    : item
                                )
                              )
                            }
                            className={cn(
                              "h-6 px-2 rounded text-[11px] font-medium border transition cursor-pointer",
                              active
                                ? opt.activeClass
                                : "border-transparent text-zinc-400 hover:text-zinc-200"
                            )}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <Input
                      type="text"
                      value={draft.role}
                      onChange={(e) =>
                        setCharacterDrafts((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, role: e.target.value } : item
                          )
                        )
                      }
                      placeholder="역할 · 성격 (예: 비밀을 감춘 의뢰인)"
                      className="flex-1 min-w-[140px] h-8 bg-[#18181D] text-[12px]"
                    />

                    {characterDrafts.length > 1 && (
                      <Button
                        size="icon-xs"
                        variant="destructive-ghost"
                        onClick={() =>
                          setCharacterDrafts((prev) => prev.filter((_, i) => i !== idx))
                        }
                        title="삭제"
                        className="shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Art Style */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="text-[12px] font-medium text-zinc-300 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-amber-300" />
                  <span>이미지 화풍</span>
                </label>
                <div className="flex flex-wrap gap-1">
                  {ART_STYLE_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setStyleCategory(cat.id)}
                      className={cn(
                        "px-2 py-0.5 rounded text-[10.5px] border transition cursor-pointer",
                        styleCategory === cat.id
                          ? "bg-amber-400/15 border-amber-400/45 text-amber-200 font-medium"
                          : "bg-[#111114] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {ART_STYLE_PRESETS.filter(
                  (st) =>
                    styleCategory === "all" ||
                    st.category === styleCategory ||
                    st.category === "free"
                ).map((st) => (
                  <Button
                    key={st.label}
                    size="xs"
                    variant={artStyle === st.value ? "secondary" : "outline"}
                    onClick={() => handleSelectArtStylePreset(st)}
                    className={cn(
                      artStyle === st.value &&
                        "bg-amber-400/15 border-amber-400/50 text-amber-100"
                    )}
                  >
                    {st.label}
                  </Button>
                ))}
              </div>
              <Input
                type="text"
                value={artStyle}
                onChange={(e) => setArtStyle(e.target.value)}
                placeholder="비워두면 선택한 이미지 모델의 고유 화풍으로 자연스럽게 그려져요"
                className="h-8 text-[12px] text-zinc-300"
              />
              {autoMatchedNote && (
                <div className="mt-1.5 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-500/[0.08] border border-amber-400/20 text-[11px] text-amber-100/90">
                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                    <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                    <span className="truncate">자동 맞춤 · {autoMatchedNote}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setModelAccordion("models")}
                    className="text-[10.5px] text-amber-300 hover:text-amber-200 underline underline-offset-2 shrink-0 cursor-pointer"
                  >
                    직접 변경
                  </button>
                </div>
              )}
            </div>

            {/* Narrator Tone & Directing Guidelines */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[12px] font-medium text-zinc-300">
                  이야기 분위기 · 문체 & 연출 지침
                </label>
                <span className="text-[10.5px] text-zinc-500">
                  시점·호흡·진행 규칙을 자유롭게 적으면 기본 규칙보다 우선 적용돼요
                </span>
              </div>
              <Textarea
                rows={3}
                value={narratorTone}
                onChange={(e) => setNarratorTone(e.target.value)}
                placeholder="예: 1인칭 시점, 급전개 없이 현재 장면의 호흡을 천천히 가져가며 대화 중심으로 진행. 필요할 땐 --- 로 장면 전환 허용."
                className="text-[12.5px] leading-relaxed"
              />
              <div className="flex flex-wrap gap-1.5">
                {[
                  "급전개 없이 자연스러운 호흡",
                  "1인칭 몰입 시점",
                  "인물 간 티키타카 대화 중심",
                  "필요 시 --- 교차 장면 허용",
                  "감각적이고 여운 있는 문체",
                ].map((chip) => {
                  const included = narratorTone.includes(chip);
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => {
                        if (included) {
                          setNarratorTone((prev) =>
                            prev
                              .replace(chip, "")
                              .replace(/,\s*,/g, ",")
                              .replace(/^[\s,]+|[\s,]+$/g, "")
                          );
                        } else {
                          setNarratorTone((prev) =>
                            prev.trim() ? `${prev.trim()}, ${chip}` : chip
                          );
                        }
                      }}
                      className={cn(
                        "px-2 py-0.5 rounded-md text-[10.5px] border transition cursor-pointer",
                        included
                          ? "bg-amber-400/15 border-amber-300/45 text-amber-100"
                          : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.16]"
                      )}
                    >
                      {included ? `✓ ${chip}` : `+ ${chip}`}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Player Protagonist Name / Gender / Persona */}
            <div className="p-3 rounded-lg bg-[#111114] border border-white/[0.07] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[12px] font-medium text-zinc-200">
                    나(주인공) · 이름 & 페르소나
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    등장인물이 내 이름으로 부르고, 적어둔 설정에 맞게 반응해요.
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: "male", label: "남성" },
                      { id: "female", label: "여성" },
                      { id: "", label: "지정 안 함" },
                    ] as const
                  ).map((g) => (
                    <Button
                      key={g.id || "none"}
                      size="xs"
                      variant={playerGender === g.id ? "secondary" : "outline"}
                      onClick={() => handleChangePlayerGender(g.id)}
                      className={cn(
                        playerGender === g.id &&
                          (g.id === "male"
                            ? "bg-sky-500/20 border-sky-400/50 text-sky-100"
                            : g.id === "female"
                            ? "bg-rose-500/20 border-rose-400/50 text-rose-100"
                            : "bg-white/[0.12] border-white/[0.25] text-white")
                      )}
                    >
                      {g.label}
                    </Button>
                  ))}
                </div>
              </div>

              {savedPersonas.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] text-zinc-500">내 프리셋</span>
                  {savedPersonas.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      title={p.persona || p.name}
                      onClick={() => {
                        setPlayerName(p.name);
                        setPlayerPersona(p.persona);
                        if (p.gender) handleChangePlayerGender(p.gender);
                      }}
                      className={cn(
                        "px-2 py-0.5 rounded-md text-[10.5px] border transition cursor-pointer",
                        playerName === p.name && playerPersona === p.persona
                          ? "bg-amber-400/15 border-amber-300/45 text-amber-100"
                          : "bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:border-white/[0.18]"
                      )}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}

              <Input
                type="text"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="내 이름 (예: 지훈 · 비워두면 '나')"
                className="h-8 text-[12.5px]"
              />
              <Textarea
                rows={2}
                value={playerPersona}
                onChange={(e) => setPlayerPersona(e.target.value)}
                placeholder="내 페르소나 (예: 25살 복학생 선배. 무뚥뚥하지만 챙겨주는 성격, 큰 키에 낮은 목소리)"
                className="text-[12px] leading-relaxed"
              />
            </div>

            {/* Collapsible Detailed Chat & Image Model Picker */}
            <Accordion
              type="single"
              collapsible
              value={modelAccordion}
              onValueChange={setModelAccordion}
            >
              <AccordionItem value="models" className="bg-[#111114]">
                <AccordionTrigger className="px-3.5 py-2.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span className="font-semibold">세부 설정 · 채팅 모델 & 이미지 모델</span>
                  <Badge variant="amber" className="ml-1 max-w-[190px] truncate">
                    {imageProvider === "comfyui" && imageModel
                      ? imageModel.replace(/\.(safetensors|ckpt)$/i, "")
                      : "기본 일러스트"}
                  </Badge>
                </AccordionTrigger>
                <AccordionContent className="px-3.5 pb-3.5 pt-3 space-y-4">
                  {/* Per-Book Chat Model Selector */}
                  <div className="space-y-2">
                    <div className="text-[11.5px] font-medium text-zinc-300">
                      이 책의 이야기 작가 (채팅 모델)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {[
                        { id: "", label: "환경 설정 따르기" },
                        { id: "agy", label: "기본 (Gemini)" },
                        { id: "embedded", label: "내장 로컬 작가" },
                        { id: "openai_compat", label: "외부 서버" },
                      ].map((opt) => (
                        <Button
                          key={opt.id || "default"}
                          size="sm"
                          variant={chatProvider === opt.id ? "secondary" : "outline"}
                          onClick={() =>
                            setChatProvider(
                              opt.id as "" | "agy" | "embedded" | "openai_compat"
                            )
                          }
                          className={cn(
                            "text-[11.5px]",
                            chatProvider === opt.id &&
                              "bg-white/[0.12] border-amber-400/50 text-white"
                          )}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                    {chatProvider === "openai_compat" && (
                      <Input
                        type="text"
                        value={chatModel}
                        onChange={(e) => setChatModel(e.target.value)}
                        placeholder="이 책에 쓸 모델명 (비우면 환경 설정의 기본 모델 사용)"
                        className="h-8 bg-[#18181D] text-[12px]"
                      />
                    )}
                  </div>

                  {/* Per-Book Visual Image Model Picker */}
                  <div className="space-y-2 pt-2.5 border-t border-white/[0.06]">
                    <div className="text-[11.5px] font-medium text-zinc-300">
                      이 책의 이미지 모델
                    </div>
                    <ModelGalleryPicker
                      compact
                      selectedProvider={imageProvider}
                      selectedModel={imageModel}
                      onSelect={(prov, modelFile) => {
                        setImageProvider(prov);
                        setImageModel(modelFile);
                      }}
                    />
                    {imageProvider === "comfyui" && (
                      <LoraPicker
                        label="이 책의 보조 스타일 (LoRA)"
                        loraName={loraName}
                        loraStrength={loraStrength}
                        onChangeLora={setLoraName}
                        onChangeStrength={setLoraStrength}
                      />
                    )}
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>

            {/* Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <div className="flex items-start justify-between gap-2.5 p-3 rounded-lg bg-[#1C1C20] border border-white/[0.06]">
                <div>
                  <div className="text-[12px] font-medium text-zinc-100 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>자동 이미지 그리기</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                    첫 장면과 배경이 바뀔 때 그림을 만들고, 대화가 잠시 멈추면 발화자의 프로필을 한 장씩 그려요.
                  </p>
                </div>
                <Switch checked={autoImage} onCheckedChange={setAutoImage} />
              </div>

              <div
                className={cn(
                  "flex items-start justify-between gap-2.5 p-3 rounded-lg border transition-colors",
                  isAdult
                    ? "bg-rose-950/35 border-rose-500/35"
                    : "bg-[#1C1C20] border-white/[0.06]"
                )}
              >
                <div>
                  <div className="text-[12px] font-medium text-zinc-100 flex items-center gap-1.5">
                    <Badge
                      variant="rose-solid"
                      className="w-4 h-4 p-0 rounded-full justify-center text-[9px]"
                    >
                      19
                    </Badge>
                    <span>19+ 성인 콘텐츠</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                    선정적·자극적인 성인 서사와 과감한 일러스트 연출을 허용해요.
                  </p>
                </div>
                <Switch
                  tone="rose"
                  checked={isAdult}
                  onCheckedChange={handleToggleAdult}
                />
              </div>
            </div>

            {isAdult && (
              <div className="p-3 rounded-lg bg-rose-950/25 border border-rose-500/25 space-y-2">
                <div className="text-[12px] font-medium text-rose-100">19+ 묘사 수위</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {ADULT_INTENSITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAdultIntensity(opt.id)}
                      className={cn(
                        "p-2.5 rounded-lg border text-left transition cursor-pointer",
                        adultIntensity === opt.id
                          ? "bg-rose-500/20 border-rose-400/55 text-rose-50"
                          : "bg-black/25 border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      <div className="text-[12px] font-medium">{opt.label}</div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5 leading-snug">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              취소
            </Button>
            <Button
              type="submit"
              disabled={saving || !title.trim() || !concept.trim()}
            >
              {saving
                ? "저장 중..."
                : editingBook
                ? "설정 저장"
                : "책 만들고 시작하기"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
