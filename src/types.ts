export type AdultIntensity = "sensual" | "explicit" | "unrestricted";

export const ADULT_INTENSITY_OPTIONS: Array<{
  id: AdultIntensity;
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  {
    id: "sensual",
    label: "감성 · 관능",
    shortLabel: "감성",
    desc: "분위기와 스킨십 중심의 밀도 높은 성인 로맨스",
  },
  {
    id: "explicit",
    label: "과감 · 직설",
    shortLabel: "과감",
    desc: "순화·암전 없이 구체적이고 솔직하게 묘사 (추천)",
  },
  {
    id: "unrestricted",
    label: "무제한 직설",
    shortLabel: "무제한",
    desc: "완곡·회피 없이 요청 수위 그대로 노골적으로 묘사",
  },
];

export interface PlayerPersonaPreset {
  id: string;
  name: string;
  gender: CharacterGender;
  persona: string;
}

export interface Book {
  id: string;
  title: string;
  subtitle: string;
  genre: string;
  concept: string;
  characters: string;
  artStyle: string;
  narratorTone: string;
  autoImage: boolean;
  isAdult: boolean;
  adultIntensity: AdultIntensity | string;
  playerGender: CharacterGender;
  playerName: string;
  playerPersona: string;
  imageProvider: string | null;
  imageModel: string | null;
  loraName: string | null;
  loraStrength: number;
  chatProvider: string | null;
  chatModel: string | null;
  agyConversationId: string | null;
  agyModel: string | null;
  coverImageId: string | null;
  coverImagePath: string | null;
  storyMemory: string;
  messageCount: number;
  imageCount: number;
  workCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBookInput {
  title: string;
  subtitle?: string;
  genre: string;
  concept: string;
  characters?: string;
  artStyle: string;
  narratorTone?: string;
  autoImage?: boolean;
  isAdult?: boolean;
  adultIntensity?: AdultIntensity;
  playerGender?: CharacterGender;
  playerName?: string;
  playerPersona?: string;
  imageProvider?: string;
  imageModel?: string;
  loraName?: string;
  loraStrength?: number;
  chatProvider?: string;
  chatModel?: string;
  agyModel?: string;
}

export interface UpdateBookInput {
  id: string;
  title?: string;
  subtitle?: string;
  genre?: string;
  concept?: string;
  characters?: string;
  artStyle?: string;
  narratorTone?: string;
  autoImage?: boolean;
  isAdult?: boolean;
  adultIntensity?: AdultIntensity;
  playerGender?: CharacterGender;
  playerName?: string;
  playerPersona?: string;
  imageProvider?: string;
  imageModel?: string;
  loraName?: string;
  loraStrength?: number;
  chatProvider?: string;
  chatModel?: string;
  agyModel?: string;
  coverImageId?: string;
}

export interface Message {
  id: string;
  bookId: string;
  role: "user" | "assistant" | "system" | string;
  content: string;
  sceneTitle: string | null;
  mood: string | null;
  imagePrompt: string | null;
  choices: string[];
  turnIndex: number;
  createdAt: string;
}

export interface LibraryImage {
  id: string;
  bookId: string;
  messageId: string | null;
  filePath: string;
  caption: string;
  sceneTitle: string;
  prompt: string;
  artStyle: string;
  turnIndex: number;
  isFavorite?: boolean;
  createdAt: string;
}

export interface Work {
  id: string;
  bookId: string;
  title: string;
  format: WorkFormat;
  customInstruction: string;
  contentMarkdown: string;
  createdAt: string;
  updatedAt: string;
}

export type WorkFormat =
  | "novel"
  | "webnovel"
  | "screenplay"
  | "fairytale"
  | "webtoon"
  | "chronicle"
  | "custom";

export type PerformancePreset = "auto" | "low" | "balanced" | "high";

export interface HardwareProfile {
  gpuName: string;
  vramMb: number;
  ramGb: number;
  cpuCores: number;
  hasDiscreteGpu: boolean;
  recommendedTier: "low" | "balanced" | "high" | string;
  summary: string;
}

export const PERFORMANCE_PRESETS: Array<{
  id: PerformancePreset;
  label: string;
  shortLabel: string;
  desc: string;
  detail: string;
}> = [
  {
    id: "auto",
    label: "자동 (내 PC 맞춤)",
    shortLabel: "자동 맞춤",
    desc: "내 GPU·RAM 사양을 읽어 최적 속도로 자동 설정",
    detail: "사양에 따라 컨텍스트·GPU 레이어를 알아서 맞춰요.",
  },
  {
    id: "low",
    label: "저사양 · 쾌적",
    shortLabel: "저사양",
    desc: "4K · 최근 메시지 4개 · 자동 그림 최대 896px, 16단계",
    detail: "내장그래픽·4~6GB 노트북에서도 가볍고 빠르게 답해요.",
  },
  {
    id: "balanced",
    label: "균형 · 추천",
    shortLabel: "균형",
    desc: "6K · 최근 메시지 6개 · 자동 그림 최대 20단계",
    detail: "8GB GPU에서 대화와 그림을 번갈아 생성해요.",
  },
  {
    id: "high",
    label: "최고사양 · 장편",
    shortLabel: "최고사양",
    desc: "긴 문맥 기억과 고품질 묘사 (8K · 최근 메시지 14개)",
    detail: "12GB+ VRAM 또는 32GB+ RAM에서 장편 몰입에 좋아요.",
  },
];

export interface AppSettings {
  agyPath: string;
  defaultModel: string;
  defaultEffort: string;
  playerGender: CharacterGender;
  playerName: string;
  playerPersona: string;
  savedPersonas: PlayerPersonaPreset[];
  dataDir: string;
  chatProvider: "agy" | "embedded" | "openai_compat" | string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmTemperature: number;
  embeddedChatModel: string;
  embeddedLlmGpu: boolean;
  geminiSupportEnabled: boolean;
  llmModelsDir: string;
  imagePromptProvider: "same" | "embedded" | "openai_compat" | string;
  imagePromptBaseUrl: string;
  imagePromptApiKey: string;
  imagePromptModel: string;
  imageProvider: "agy" | "comfyui" | string;
  comfyuiUrl: string;
  comfyuiCheckpoint: string;
  comfyuiLora: string;
  comfyuiLoraStrength: number;
  comfyuiWidth: number;
  comfyuiHeight: number;
  comfyuiSteps: number;
  comfyuiCfg: number;
  comfyuiNegativePrompt: string;
  setupCompleted: boolean;
  blurMedia: boolean;
  useImageBackground: boolean;
  performancePreset: PerformancePreset | string;
  faceLockEnabled?: boolean;
  faceLockStrength?: number;
  minimizeToTray?: boolean;
  gdriveSyncEnabled?: boolean;
  gdriveSyncMode?: "folder" | "oauth" | string;
  gdriveSyncFolder?: string;
  gdriveSyncIntervalMins?: number;
  gdriveOauthClientId?: string;
  gdriveOauthClientSecret?: string;
  gdriveOauthRefreshToken?: string;
  gdriveAccountEmail?: string;
  gdriveLastSyncedAt?: string;
  gdriveRemoteFolderId?: string;
  gdriveRemoteFolderName?: string;
  voiceEngineUrl?: string;
  voiceModelSize?: "0.6b" | "1.7b" | string;
}

export interface SaveSettingsInput {
  agyPath: string;
  defaultModel: string;
  defaultEffort: string;
  playerGender: CharacterGender;
  playerName?: string;
  playerPersona?: string;
  savedPersonas?: PlayerPersonaPreset[];
  chatProvider: "agy" | "embedded" | "openai_compat";
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmTemperature: number;
  embeddedChatModel?: string;
  embeddedLlmGpu?: boolean;
  geminiSupportEnabled?: boolean;
  llmModelsDir?: string;
  imagePromptProvider: "same" | "embedded" | "openai_compat";
  imagePromptBaseUrl: string;
  imagePromptApiKey: string;
  imagePromptModel: string;
  imageProvider: "agy" | "comfyui";
  comfyuiUrl: string;
  comfyuiCheckpoint: string;
  comfyuiLora: string;
  comfyuiLoraStrength: number;
  comfyuiWidth: number;
  comfyuiHeight: number;
  comfyuiSteps: number;
  comfyuiCfg: number;
  comfyuiNegativePrompt: string;
  setupCompleted?: boolean;
  blurMedia?: boolean;
  useImageBackground?: boolean;
  performancePreset?: PerformancePreset;
  faceLockEnabled?: boolean;
  faceLockStrength?: number;
  minimizeToTray?: boolean;
  gdriveSyncEnabled?: boolean;
  gdriveSyncMode?: "folder" | "oauth" | string;
  gdriveSyncFolder?: string;
  gdriveSyncIntervalMins?: number;
  gdriveOauthClientId?: string;
  gdriveOauthClientSecret?: string;
  gdriveOauthRefreshToken?: string;
  gdriveAccountEmail?: string;
  gdriveLastSyncedAt?: string;
  gdriveRemoteFolderId?: string;
  gdriveRemoteFolderName?: string;
  voiceEngineUrl?: string;
  voiceModelSize?: "0.6b" | "1.7b" | string;
}

export interface ComfyUiStatus {
  available: boolean;
  url: string;
  message: string;
  checkpoints: string[];
}

export interface LlmStatus {
  available: boolean;
  baseUrl: string;
  message: string;
  models: string[];
}

export interface ThemeSuggestion {
  name: string;
  tagline: string;
}

export interface StoryIdea {
  title: string;
  subtitle: string;
  genre: string;
  concept: string;
  characters: string;
  artStyle: string;
  narratorTone: string;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  assetName: string | null;
  assetDownloadUrl: string | null;
  assetSize: number;
  message: string;
}

export interface UpdateProgressPayload {
  status: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  detail: string;
}

export interface LocalArtEngineStatus {
  installed: boolean;
  running: boolean;
  installDir: string;
  checkpointsDir: string;
  lorasDir: string;
  installedModels: string[];
  installedLoras: string[];
  message: string;
}

export interface EmbeddedPromptEngineStatus {
  installed: boolean;
  running: boolean;
  gpuSupported: boolean;
  activeModelFile: string;
  modelName: string;
  installedModels: string[];
  installDir: string;
  message: string;
}

export interface MessageChoicesUpdatedPayload {
  bookId: string;
  messageId: string;
  choices: string[];
}

export interface CuratedLocalChatModel {
  id: string;
  name: string;
  fileName: string;
  badge: string;
  sizeLabel: string;
  sizeGb: number;
  summary: string;
  downloadUrl: string;
  helperOnly?: boolean;
}

export interface LocalModelHardwareFit {
  level: "fast" | "ok" | "slow";
  badge: string;
  reason: string;
}

export function evaluateLocalModelFit(
  model: CuratedLocalChatModel,
  hw: HardwareProfile | null
): LocalModelHardwareFit {
  if (!hw) {
    return {
      level: "ok",
      badge: model.sizeLabel,
      reason: "PC 사양을 확인하고 있어요.",
    };
  }
  const vramGb = hw.vramMb / 1024;
  if (hw.hasDiscreteGpu && model.sizeGb <= vramGb - 1.25) {
    return {
      level: "fast",
      badge: "GPU 메모리 여유 예상",
      reason: `${hw.gpuName} (${vramGb.toFixed(1)}GB) 에서 모델 로딩 후 대화용 메모리를 확보할 수 있어요.`,
    };
  }
  if (hw.hasDiscreteGpu && model.sizeGb <= vramGb + 2.8 && hw.ramGb >= 16) {
    return {
      level: "ok",
      badge: "✅ 실행 가능 (보통)",
      reason: `GPU(${vramGb.toFixed(1)}GB) + RAM(${hw.ramGb}GB)을 함께 써서 보통 속도로 돌아가요.`,
    };
  }
  if (model.sizeGb <= 5.5 && hw.ramGb >= 16) {
    return {
      level: "ok",
      badge: "✅ 경량 실행 가능",
      reason: `CPU/메모리(${hw.ramGb}GB RAM)로 무난하게 돌릴 수 있는 크기예요.`,
    };
  }
  return {
    level: "slow",
    badge: "🐢 이 PC에선 느림",
    reason: `내 GPU(${vramGb.toFixed(1)}GB)보다 훨씬 커서 CPU 연산 비중이 높고 응답이 느릴 수 있어요.`,
  };
}

export function pickBestLocalModelForPreset(
  hw: HardwareProfile | null,
  preset: PerformancePreset
): string {
  const effective =
    preset === "auto"
      ? (hw?.recommendedTier as "low" | "balanced" | "high") || "balanced"
      : preset;
  const vramGb = hw ? hw.vramMb / 1024 : 6;
  if (vramGb < 5.7) return "qwen3-4b";
  if (effective === "low" || vramGb < 7.5) return "amadeus-4b";
  if (vramGb < 9) return "fallen-gemma3-12b-fast";
  if (effective === "high" && vramGb >= 10) return "qwen3-14b-abliterated";
  return "fallen-gemma3-12b";
}

export const CURATED_LOCAL_CHAT_MODELS: CuratedLocalChatModel[] = [
  {
    id: "qwen3-4b",
    name: "Qwen3 4B Q4",
    fileName: "Qwen3-4B-Q4_K_M.gguf",
    badge: "저메모리 · 4B",
    sizeLabel: "2.5 GB",
    sizeGb: 2.5,
    summary: "짧은 대화와 메모리가 적은 PC에 맞춘 경량 모델이에요.",
    downloadUrl: "https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf",
  },
  {
    id: "amadeus-4b",
    name: "Qwen3.5 4B Amadeus Q6",
    fileName: "Qwen3.5-4B-Amadeus-Q6_K.gguf",
    badge: "거절 완화",
    sizeLabel: "3.56 GB",
    sizeGb: 3.56,
    summary: "한국어 대화와 장문에 쓸 수 있는 거절 완화 모델이에요.",
    downloadUrl: "https://huggingface.co/Jitheswar/Qwen3.5-4B-Amadeus/resolve/main/Qwen3.5-4B-Amadeus-Q6_K.gguf",
  },
  {
    id: "hauhau-4b",
    name: "Qwen3 4B HauhauCS Aggressive Q4",
    fileName: "Qwen3-4B-2507-Instruct-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf",
    badge: "거절 완화",
    sizeLabel: "2.50 GB",
    sizeGb: 2.5,
    summary: "메모리를 적게 쓰는 비추론형 모델이에요. 장면 지시를 놓칠 수 있어요.",
    downloadUrl: "https://huggingface.co/Unrestricted/Qwen3-4B-2507-Instruct-Uncensored-HauhauCS-Aggressive/resolve/main/Qwen3-4B-2507-Instruct-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf",
  },
  {
    id: "exaone-abliterated",
    name: "EXAONE 3.5 7.8B Abliterated Q4",
    fileName: "EXAONE-3.5-7.8B-Instruct-abliterated.Q4_K_M.gguf",
    badge: "거절 완화",
    sizeLabel: "4.77 GB",
    sizeGb: 4.77,
    summary: "한국어 중심의 거절 완화 모델이에요. 6GB GPU에서는 속도가 느려질 수 있어요.",
    downloadUrl: "https://huggingface.co/mradermacher/EXAONE-3.5-7.8B-Instruct-abliterated-GGUF/resolve/main/EXAONE-3.5-7.8B-Instruct-abliterated.Q4_K_M.gguf",
  },
  {
    id: "fallen-gemma3-12b-fast",
    name: "Fallen Gemma 3 12B RP (Q3)",
    fileName: "TheDrummer_Fallen-Gemma3-12B-v1-Q3_K_S.gguf",
    badge: "8GB GPU 추천 · Q3",
    sizeLabel: "5.1 GB",
    sizeGb: 5.08,
    summary: "12B 역할극 모델을 Q3로 압축해 GPU 메모리 부담을 줄였어요.",
    downloadUrl:
      "https://huggingface.co/bartowski/TheDrummer_Fallen-Gemma3-12B-v1-GGUF/resolve/main/TheDrummer_Fallen-Gemma3-12B-v1-Q3_K_S.gguf",
  },
  {
    id: "fallen-gemma3-12b",
    name: "Fallen Gemma 3 12B RP (고정밀 Q4)",
    fileName: "TheDrummer_Fallen-Gemma3-12B-v1-Q4_K_M.gguf",
    badge: "8GB+ GPU 추천 · 12B RP",
    sizeLabel: "6.8 GB",
    sizeGb: 6.8,
    summary: "Gemma 3의 자연스러운 한국어 문장력은 유지하고 구글 특유의 순화·회피를 파인튜닝으로 벗겨낸 Q4 고정밀 RP 모델.",
    downloadUrl:
      "https://huggingface.co/bartowski/TheDrummer_Fallen-Gemma3-12B-v1-GGUF/resolve/main/TheDrummer_Fallen-Gemma3-12B-v1-Q4_K_M.gguf",
  },
  {
    id: "qwen3-30b-a3b-erotic",
    name: "Qwen3 30B-A3B 무검열 성인소설 (MoE)",
    fileName: "Qwen3-30B-A3B-abliterated-erotic.Q3_K_M.gguf",
    badge: "최강 지능 · 32GB RAM 전용",
    sizeLabel: "13.7 GB",
    sizeGb: 13.7,
    summary: "30B 대형 지능 + 성인 픽션 특화 파인튜닝! 속도는 12B보다 느리지만 32GB RAM에서 가장 깊이 있는 무검열 전개를 보여줘요.",
    downloadUrl:
      "https://huggingface.co/mradermacher/Qwen3-30B-A3B-abliterated-erotic-GGUF/resolve/main/Qwen3-30B-A3B-abliterated-erotic.Q3_K_M.gguf",
  },
  {
    id: "qwen3-30b-a3b-abliterated",
    name: "Qwen3 30B-A3B 무검열 (MoE)",
    fileName: "Qwen3-30B-A3B-abliterated.Q3_K_M.gguf",
    badge: "30B급 고속 · 범용",
    sizeLabel: "13.7 GB",
    sizeGb: 13.7,
    summary: "30B 대형 지능인데 MoE 구조로 토큰당 3B만 연산! 32GB RAM에서 범용 스토리·무검열 전개 모두 강력해요.",
    downloadUrl:
      "https://huggingface.co/mradermacher/Qwen3-30B-A3B-abliterated-GGUF/resolve/main/Qwen3-30B-A3B-abliterated.Q3_K_M.gguf",
  },
  {
    id: "gemma3-12b-abliterated",
    name: "Gemma 3 12B 무검열",
    fileName: "gemma-3-12b-it-abliterated.q4_k_m.gguf",
    badge: "한국어 감성 · 12B",
    sizeLabel: "6.8 GB",
    sizeGb: 6.8,
    summary: "Gemma 3 12B abliterated 버전. 한국어 로맨스·감정 묘사가 부드럽고 용량이 적당해요.",
    downloadUrl:
      "https://huggingface.co/mlabonne/gemma-3-12b-it-abliterated-GGUF/resolve/main/gemma-3-12b-it-abliterated.q4_k_m.gguf",
  },
  {
    id: "qwen3-14b-abliterated",
    name: "Qwen3 14B 무검열",
    fileName: "mlabonne_Qwen3-14B-abliterated-Q4_K_M.gguf",
    badge: "14B 고지능 · 무검열",
    sizeLabel: "8.4 GB",
    sizeGb: 8.4,
    summary: "14B 밀집 모델 + 정밀 양자화. 복잡한 세계관 설정 유지와 입체적인 대화 전개에 강해요.",
    downloadUrl:
      "https://huggingface.co/bartowski/mlabonne_Qwen3-14B-abliterated-GGUF/resolve/main/mlabonne_Qwen3-14B-abliterated-Q4_K_M.gguf",
  },
  {
    id: "gemma2-9b-abliterated",
    name: "Gemma 2 9B 무검열",
    fileName: "gemma-2-9b-it-abliterated-Q4_K_M.gguf",
    badge: "가벼운 9B · 무검열",
    sizeLabel: "5.4 GB",
    sizeGb: 5.4,
    summary: "용량을 아끼면서 빠르게 돌리고 싶을 때 좋은 9B 무검열 모델이에요.",
    downloadUrl:
      "https://huggingface.co/bartowski/gemma-2-9b-it-abliterated-GGUF/resolve/main/gemma-2-9b-it-abliterated-Q4_K_M.gguf",
  },
  {
    id: "exaone-35-78b",
    name: "LG EXAONE 3.5 7.8B",
    fileName: "EXAONE-3.5-7.8B-Instruct-Q4_K_M.gguf",
    badge: "한국어 특화 · 경량",
    sizeLabel: "4.4 GB",
    sizeGb: 4.4,
    summary: "LG AI연구원 한국어 특화 모델. 가벼운 용량으로 자연스러운 일상·로맨스 말투를 내줘요.",
    downloadUrl:
      "https://huggingface.co/LGAI-EXAONE/EXAONE-3.5-7.8B-Instruct-GGUF/resolve/main/EXAONE-3.5-7.8B-Instruct-Q4_K_M.gguf",
  },
];

export interface ModelDownloadProgressPayload {
  modelId: string;
  fileName: string;
  status: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  detail: string;
}

export interface EngineInstallProgressPayload {
  status: string;
  step: string;
  detail: string;
}

export interface StudioGenerationParams {
  loraName: string;
  loraStrength: number;
  steps: number;
  cfg: number;
  seed: string;
  sampler: string;
  scheduler: string;
  refiner: string;
  refinerSwitch: number;
  safeMode?: boolean | null;
}

export interface StudioImage {
  id: string;
  filePath: string;
  prompt: string;
  negativePrompt: string;
  provider: string;
  modelName: string;
  width: number;
  height: number;
  isFavorite?: boolean;
  generationParams?: StudioGenerationParams | null;
  createdAt: string;
}

export interface GenerateStudioImageInput {
  prompt: string;
  negativePrompt?: string;
  provider: "agy" | "comfyui";
  modelName?: string;
  loraName?: string;
  loraStrength?: number;
  width?: number;
  height?: number;
  steps?: number;
  cfg?: number;
  sampling?: {
    seed?: string;
    sampler?: string;
    scheduler?: string;
    refiner?: string;
    refinerSwitch?: number;
  };
  safeMode?: boolean;
}

export interface EnhancedStudioPrompt {
  prompt: string;
  negativePrompt: string;
  styleFamily: "krea2_natural" | "anime_tags" | "sdxl_photo" | string;
}

export type MotionEngineId = "ltxv_fast" | "wan22_quality";

export interface AnimateImageInput {
  sourceType: "library" | "studio";
  sourceId: string;
  motionPrompt?: string;
  engine?: MotionEngineId;
  durationSecs?: number;
}

export interface AnimateImageResult {
  sourceType: "library" | "studio";
  libraryImage: LibraryImage | null;
  studioImage: StudioImage | null;
}

export function isAnimatedImagePath(filePath: string | null | undefined): boolean {
  if (!filePath) return false;
  return /\.(webp|gif)$/i.test(filePath.trim());
}

export type CharacterGender = "" | "female" | "male" | "other";

export interface CharacterProfile {
  id: string;
  bookId: string;
  name: string;
  gender: CharacterGender;
  roleSummary: string;
  visualDesign: string;
  seed: number;
  lockDesign: boolean;
  isProtagonist: boolean;
  avatarImagePath: string | null;
  voiceName?: string;
  voicePitch?: number;
  voiceSampleId?: string;
  affinity?: number;
  relationshipNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertCharacterInput {
  id?: string | null;
  bookId: string;
  name: string;
  gender?: CharacterGender;
  roleSummary?: string;
  visualDesign?: string;
  seed?: number;
  lockDesign?: boolean;
  isProtagonist?: boolean;
  voiceName?: string;
  voicePitch?: number;
  voiceSampleId?: string;
  affinity?: number;
  relationshipNote?: string;
}

export interface LorebookEntry {
  id: string;
  bookId: string;
  title: string;
  keywords: string;
  content: string;
  alwaysActive: boolean;
  enabled: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertLorebookEntryInput {
  id?: string | null;
  bookId: string;
  title: string;
  keywords?: string;
  content: string;
  alwaysActive?: boolean;
  enabled?: boolean;
  priority?: number;
}

export type ImageModelCategory = "basic" | "photo" | "anime" | "semi";

export interface CuratedImageModel {
  id: string;
  name: string;
  provider: "agy" | "comfyui";
  category: ImageModelCategory;
  fileName?: string;
  matchKeywords?: string[];
  styleTag: string;
  summary: string;
  previewImage: string;
  directDownloadUrl?: string;
  pageUrl?: string;
  sizeLabel?: string;
}

export const CURATED_IMAGE_MODELS: CuratedImageModel[] = [
  {
    id: "default-ai",
    name: "기본 일러스트",
    provider: "agy",
    category: "basic",
    styleTag: "설치 불필요 · 즉시 사용",
    summary: "실사·애니·수채화·판타지 등 지정한 화풍대로 자연스럽게 그려줘요",
    previewImage: "/model-previews/default_ai.jpg",
  },
  {
    id: "krea-2-turbo",
    name: "Krea 2 Turbo",
    provider: "comfyui",
    category: "photo",
    fileName: "krea2_turbo_fp8_scaled.safetensors",
    matchKeywords: ["krea2"],
    styleTag: "차세대 초실사 · 고속",
    summary: "자연광 인물·패션 화보·사실적 질감까지 8스텝 만에 뽑는 차세대 모델",
    previewImage: "/model-previews/krea2_editorial.jpg",
    directDownloadUrl:
      "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/diffusion_models/krea2_turbo_fp8_scaled.safetensors",
    pageUrl: "https://huggingface.co/Comfy-Org/Krea-2",
    sizeLabel: "12.8 GB",
  },
  {
    id: "realvis-xl-5",
    name: "RealVisXL V5.0",
    provider: "comfyui",
    category: "photo",
    fileName: "RealVisXL_V5.0_fp16.safetensors",
    matchKeywords: ["realvis"],
    styleTag: "초고화질 실사 · 인물",
    summary: "맑은 자연광과 자연스러운 피부 질감의 DSLR 실사 화풍 (올인원)",
    previewImage: "/model-previews/realvis_portrait.jpg",
    directDownloadUrl:
      "https://huggingface.co/SG161222/RealVisXL_V5.0/resolve/main/RealVisXL_V5.0_fp16.safetensors",
    pageUrl: "https://huggingface.co/SG161222/RealVisXL_V5.0",
    sizeLabel: "6.5 GB",
  },
  {
    id: "juggernaut-xl",
    name: "Juggernaut XL",
    provider: "comfyui",
    category: "photo",
    fileName: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
    matchKeywords: ["juggernaut"],
    styleTag: "영화 스틸컷 · 시네마틱",
    summary: "영화 한 장면 같은 깊은 색감과 드라마틱한 실사 스틸 화풍",
    previewImage: "/model-previews/juggernaut_noir.jpg",
    directDownloadUrl:
      "https://huggingface.co/RunDiffusion/Juggernaut-XL-v9/resolve/main/Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
    pageUrl: "https://huggingface.co/RunDiffusion/Juggernaut-XL-v9",
    sizeLabel: "6.6 GB",
  },
  {
    id: "dreamshaper-xl-turbo",
    name: "DreamShaper XL Turbo",
    provider: "comfyui",
    category: "semi",
    fileName: "DreamShaperXL_Turbo_v2_1.safetensors",
    matchKeywords: ["dreamshaper"],
    styleTag: "3D 게임 · 세미리얼",
    summary: "RPG 게임 원화·3D 판타지·세미리얼 인물까지 폭넓게 소화하는 만능 모델",
    previewImage: "/model-previews/dreamshaper_3d.jpg",
    directDownloadUrl:
      "https://huggingface.co/Lykon/dreamshaper-xl-v2-turbo/resolve/main/DreamShaperXL_Turbo_v2_1.safetensors",
    pageUrl: "https://huggingface.co/Lykon/dreamshaper-xl-v2-turbo",
    sizeLabel: "6.5 GB",
  },
  {
    id: "animagine-xl-4",
    name: "Animagine XL 4.0",
    provider: "comfyui",
    category: "anime",
    fileName: "animagine-xl-4.0-opt.safetensors",
    matchKeywords: ["animagine"],
    styleTag: "청량한 2D 애니 · 웹툰",
    summary: "맑고 선명한 2D 애니메이션·청량한 현대 웹툰 일러스트",
    previewImage: "/model-previews/animagine.jpg",
    directDownloadUrl:
      "https://huggingface.co/cagliostrolab/animagine-xl-4.0/resolve/main/animagine-xl-4.0-opt.safetensors",
    pageUrl: "https://huggingface.co/cagliostrolab/animagine-xl-4.0",
    sizeLabel: "6.5 GB",
  },
  {
    id: "blue-pencil-xl",
    name: "Blue Pencil XL v7",
    provider: "comfyui",
    category: "anime",
    fileName: "blue_pencil-XL-v7.0.0.safetensors",
    matchKeywords: ["blue_pencil"],
    styleTag: "부드러운 파스텔 · 감성",
    summary: "투명하고 산뜻한 파스텔 색감의 감성 애니·힐링 일러스트",
    previewImage: "/model-previews/blue_pencil_pastel.jpg",
    directDownloadUrl:
      "https://huggingface.co/bluepen5805/blue_pencil-XL/resolve/main/blue_pencil-XL-v7.0.0.safetensors",
    pageUrl: "https://huggingface.co/bluepen5805/blue_pencil-XL",
    sizeLabel: "6.5 GB",
  },
  {
    id: "kohaku-xl-epsilon",
    name: "Kohaku-XL Epsilon",
    provider: "comfyui",
    category: "anime",
    fileName: "kohaku-xl-epsilon-rev2.safetensors",
    matchKeywords: ["kohaku"],
    styleTag: "섬세한 라노벨 · 투명 채색",
    summary: "수채화처럼 맑은 투명 채색과 정교한 배경이 돋보이는 라노벨 화풍",
    previewImage: "/model-previews/kohaku_greenhouse.jpg",
    directDownloadUrl:
      "https://huggingface.co/KBlueLeaf/Kohaku-XL-Epsilon-rev2/resolve/main/kohaku-xl-epsilon-rev2.safetensors",
    pageUrl: "https://huggingface.co/KBlueLeaf/Kohaku-XL-Epsilon-rev2",
    sizeLabel: "6.5 GB",
  },
  {
    id: "hassaku-xl",
    name: "Hassaku XL v3.0",
    provider: "comfyui",
    category: "anime",
    fileName: "hassakuXLIllustrious_v30.safetensors",
    matchKeywords: ["hassaku"],
    styleTag: "깔끔한 2D 만화 · 표정",
    summary: "또렷한 선화와 섬세한 표정이 살아있는 만화·라노벨 화풍",
    previewImage: "/model-previews/hassaku.jpg",
    directDownloadUrl:
      "https://huggingface.co/misri/hassakuXLIllustrious_v30/resolve/main/hassakuXLIllustrious_v30.safetensors",
    pageUrl: "https://huggingface.co/misri/hassakuXLIllustrious_v30",
    sizeLabel: "6.5 GB",
  },
  {
    id: "wai-illustrious",
    name: "WAI-Illustrious v17",
    provider: "comfyui",
    category: "anime",
    fileName: "waiIllustriousSDXL_v170.safetensors",
    matchKeywords: ["wai"],
    styleTag: "화려한 로판 · 2D 일러스트",
    summary: "입체적인 광원과 화려한 디테일이 돋보이는 2D 로판·일러스트",
    previewImage: "/model-previews/wai_illustrious.jpg",
    directDownloadUrl:
      "https://huggingface.co/LyliaEngine/waiIllustriousSDXL_v170/resolve/main/waiIllustriousSDXL_v170.safetensors",
    pageUrl: "https://huggingface.co/LyliaEngine/waiIllustriousSDXL_v170",
    sizeLabel: "6.5 GB",
  },
  {
    id: "noobai-xl",
    name: "NoobAI-XL 1.1",
    provider: "comfyui",
    category: "anime",
    fileName: "NoobAI-XL-v1.1.safetensors",
    matchKeywords: ["noobai"],
    styleTag: "다크 판타지 · 극적 구도",
    summary: "강렬한 명암과 역동적인 카메라 구도에 강한 2D 일러스트",
    previewImage: "/model-previews/noobai_dark.jpg",
    directDownloadUrl:
      "https://huggingface.co/Laxhar/noobai-XL-1.1/resolve/main/NoobAI-XL-v1.1.safetensors",
    pageUrl: "https://huggingface.co/Laxhar/noobai-XL-1.1",
    sizeLabel: "6.5 GB",
  },
];

export interface AgyStatus {
  available: boolean;
  agyPath: string;
  message: string;
}

export interface ChatTurnResult {
  userMessage: Message;
  assistantMessage: Message;
  shouldGenerateImage: boolean;
  suggestedImagePrompt: string | null;
  conversationId: string | null;
}

export interface ChatStreamPayload {
  bookId: string;
  delta: string;
  fullText: string;
  status: string;
}

export interface WorkStreamPayload {
  bookId: string;
  delta: string;
  fullText: string;
  status: string;
}

export interface ImageProgressPayload {
  bookId: string;
  messageId: string | null;
  status: string;
  detail: string;
}

export interface ExportResult {
  filePath: string;
  folderPath: string;
  format: string;
}

export interface ExportImagesResult {
  count: number;
  path: string;
  format: "folder" | "zip" | string;
}

export interface EngineDiagnostics {
  gpuName: string;
  vramUsedMb: number;
  vramTotalMb: number;
  ramGb: number;
  comfyuiInstalled: boolean;
  comfyuiRunning: boolean;
  comfyuiActiveUrl: string;
  comfyuiDir: string;
  comfyuiModelCount: number;
  llmInstalled: boolean;
  llmRunning: boolean;
  llmActiveModel: string;
  llmGpuLayers: number;
  llmPreset: string;
  llmPort: number;
  llmModelCount: number;
  agyAvailable: boolean;
  logs: string[];
}

export type WorkspaceTab = "chat" | "library" | "studio";

export interface BookPreset {
  name: string;
  title: string;
  subtitle: string;
  genre: string;
  concept: string;
  characters: string;
  artStyle: string;
  narratorTone: string;
}

export const BOOK_PRESETS: BookPreset[] = [
  {
    name: "안개 항구의 시계수리공",
    title: "안개 항구의 시계수리공",
    subtitle: "멈춰 선 시간을 되감는 항구 도시의 미스터리",
    genre: "판타지 미스터리",
    concept:
      "매년 자정마다 13번째 종이 울리면 안개 속에서 사라진 배들이 잠시 모습을 드러내는 항구 도시 '벨모어'. 플레이어는 기억이 깃든 회중시계를 수리할 수 있는 젊은 시계수리공이다. 어느 비 오는 밤, 망가진 황동 나침반을 들고 낯선 의뢰인이 가게 문을 두드린다.",
    characters:
      "- 엘레나: 젖은 검은 외투를 입은 의뢰인, 잃어버린 항해사의 누이\n- 하워드: 항구 등대지기, 도시의 오래된 금기를 알고 있는 노인",
    artStyle:
      "Warm atmospheric watercolor and ink storybook illustration, golden gaslight glow through misty harbor fog, Studio Ghibli meets European vintage illustration",
    narratorTone: "서정적이고 신비로운 문체, 감각적인 배경 묘사와 긴장감 있는 전개",
  },
  {
    name: "네온 서울 2089",
    title: "네온 서울 2089",
    subtitle: "기억을 거래하는 빗속의 탐정",
    genre: "사이버펑크 누아르",
    concept:
      "거대한 홀로그램과 끝없는 산성비가 내리는 2089년 을지로 지하 구역. 사람들은 자신의 기억을 크리스탈 칩으로 추출해 거래한다. 플레이어는 불법 복제된 기억의 출처를 추적하는 프리랜서 탐정으로, '존재하지 않는 날의 기억'이 담긴 칩을 손에 넣게 된다.",
    characters:
      "- 서연(VEX): 지하 아케이드의 해커이자 기억 감정사\n- 강 반장: 사이버 수사대의 냉철한 형사, 플레이어와 묘한 공조 관계",
    artStyle:
      "Cinematic cyberpunk noir concept art, rain-slicked neon Seoul alleys, magenta and amber reflections on wet asphalt, moody atmospheric lighting",
    narratorTone: "건조하면서도 시적인 하드보일드 누아르, 속도감 있는 대화",
  },
  {
    name: "달빛 제과점의 비밀",
    title: "달빛 제과점의 비밀",
    subtitle: "감정을 구워내는 심야의 작은 빵집",
    genre: "힐링 판타지 동화",
    concept:
      "달이 가장 높이 뜨는 자정부터 새벽 3시까지만 열리는 골목 끝 작은 제과점. 이곳의 빵과 타르트에는 손님이 잊고 싶거나 되찾고 싶은 감정이 한 스푼씩 담긴다. 플레이어는 제과점의 새로운 견습생이 되어 밤마다 찾아오는 특별한 손님들과 이야기를 나눈다.",
    characters:
      "- 마담 루나: 은발의 제과점 주인, 마법의 레시피 노트를 지니고 있음\n- 피핀: 밀가루가 묻은 검은 고양이, 가끔 사람처럼 지혜로운 힌트를 줌",
    artStyle:
      "Cozy whimsical pastel gouache illustration, warm bakery oven light, starlit window, delicate fairy-tale book art",
    narratorTone: "따뜻하고 포근하며 여운이 남는 동화적 문체",
  },
  {
    name: "성좌들의 도서관",
    title: "성좌들의 도서관",
    subtitle: "끝나지 않은 이야기들이 잠든 무한의 서고",
    genre: "다크 판타지",
    concept:
      "하늘의 별들이 떨어져 책이 된다는 전설의 '성좌 도서관'. 플레이어는 지워진 장(Chapter)을 복원하는 서기관이다. 어느 날 금지된 서가에서 자신의 이름이 표지에 적힌 아직 쓰이지 않은 책을 발견한다.",
    characters:
      "- 아스트라: 별빛 랜턴을 든 도서관의 수호 사서\n- 크로우: 찢어진 페이지에서 튀어나온 그림자 안내자",
    artStyle:
      "Epic dark fantasy oil painting, towering gothic library bathed in starlight and floating golden dust, dramatic chiaroscuro lighting",
    narratorTone: "웅장하고 장엄한 판타지 서사, 철학적인 울림과 반전",
  },
];

export const GENERAL_CATEGORIES: string[] = [
  "일상 · 힐링",
  "현대 로맨스",
  "캠퍼스 · 청춘",
  "오피스 · 직장",
  "여행 · 우연한 만남",
  "현대 드라마",
  "로맨스 판타지",
  "판타지 · 모험",
  "미스터리 · 추리",
  "SF · 사이버펑크",
  "무협 · 사극",
];

export const ADULT_CATEGORIES: string[] = [
  "현실 19+ 로맨스",
  "오피스 · 사내 비밀연애",
  "동거 · 이웃집 로맨스",
  "캠퍼스 · 선후배",
  "여행지 · 우연한 밤",
  "성인 로맨스",
  "다크 로맨스 · 집착",
  "19+ 로맨스 판타지",
  "느와르 · 범죄",
  "피폐 판타지 · 오컬트",
];

export type ArtStyleCategory = "free" | "photo" | "anime" | "painting" | "genre";

export interface ArtStylePreset {
  label: string;
  category: ArtStyleCategory;
  value: string;
}

export const ART_STYLE_CATEGORIES: { id: "all" | ArtStyleCategory; label: string }[] = [
  { id: "all", label: "전체" },
  { id: "photo", label: "실사 · 사진" },
  { id: "anime", label: "2D 애니 · 웹툰" },
  { id: "painting", label: "회화 · 감성" },
  { id: "genre", label: "3D · 특화" },
];

export const ART_STYLE_PRESETS: ArtStylePreset[] = [
  {
    label: "모델 고유 화풍 (자유)",
    category: "free",
    value: "",
  },
  // 실사 · 사진
  {
    label: "자연광 인물 사진 (DSLR)",
    category: "photo",
    value:
      "Photorealistic DSLR natural daylight portrait photography, crisp clean neutral colors, realistic skin texture, shallow depth of field, 50mm lens",
  },
  {
    label: "한국 드라마 스틸컷",
    category: "photo",
    value:
      "Modern Korean drama cinematic film still, soft natural daylight or clean indoor lighting, 35mm cinema lens, authentic everyday color grading",
  },
  {
    label: "패션 화보 · 에디토리얼",
    category: "photo",
    value:
      "High-fashion editorial studio photography, crisp softbox lighting, minimalist luxury magazine aesthetic, razor-sharp focus, neutral balanced tones",
  },
  {
    label: "35mm 필름 스냅",
    category: "photo",
    value:
      "Candid 35mm analog film photography, airy cool-neutral Fuji Superia tones, gentle film grain, authentic natural street light",
  },
  {
    label: "시네마틱 블루 느와르",
    category: "photo",
    value:
      "Moody widescreen cinematic film still, cool rain-slicked reflections, slate blue and silver moonlight, crisp modern thriller cinematography",
  },
  // 2D 애니 · 웹툰
  {
    label: "청량한 2D 애니 · 신카이풍",
    category: "anime",
    value:
      "Crisp vibrant Japanese anime illustration, clear azure sky, bright natural daylight, sparkling atmospheric clarity, clean modern cel shading",
  },
  {
    label: "현대 로맨스 웹툰",
    category: "anime",
    value:
      "Clean modern Korean romance webtoon illustration, bright pastel daylight palette, delicate expressive eyes, crisp neat lineart",
  },
  {
    label: "화려한 로판 일러스트",
    category: "anime",
    value:
      "High-end fantasy manhwa cover illustration, intricate lace and jewel details, luminous balanced cool-and-soft lighting, sharp expressive linework",
  },
  {
    label: "90년대 레트로 셀 애니",
    category: "anime",
    value:
      "Classic 1990s Japanese hand-drawn cel anime style, soft city-pop pastel color palette, delicate ink lines, subtle nostalgic VHS clarity",
  },
  {
    label: "흑백 망가 · 펜화",
    category: "anime",
    value:
      "Crisp Japanese monochrome black-and-white manga illustration, expressive dip-pen ink hatching, clean screentone shading, sharp graphic contrast",
  },
  {
    label: "다크 판타지 웹툰",
    category: "anime",
    value:
      "Sharp dark fantasy manhwa illustration, dramatic cold moonlight and silver steel shadows, intense dynamic composition, crisp ink lineart",
  },
  // 회화 · 감성
  {
    label: "맑은 투명 수채화",
    category: "painting",
    value:
      "Airy translucent watercolor and ink illustration, fresh botanical greens and sky blues, delicate cotton paper texture, bright gentle light",
  },
  {
    label: "지브리풍 감성 배경화",
    category: "painting",
    value:
      "Hand-painted lush Studio Ghibli inspired background art, billowing summer clouds, breezy afternoon daylight, painterly foliage and expressive cel characters",
  },
  {
    label: "고전 유화 · 명화풍",
    category: "painting",
    value:
      "Classical museum oil painting on canvas, expressive impasto brushwork, balanced natural gallery lighting, rich painterly depth",
  },
  {
    label: "동양 수묵 담채화",
    category: "painting",
    value:
      "Traditional East Asian ink wash painting with delicate jade, indigo, and mineral pigments, misty mountains, poetic negative space on hanji paper",
  },
  {
    label: "파스텔 동화 일러스트",
    category: "painting",
    value:
      "Dreamy soft pastel gouache storybook illustration, gentle mint, sky blue, and lavender palette, whimsical picture-book charm",
  },
  // 3D · 특화
  {
    label: "차세대 3D 게임 CG",
    category: "genre",
    value:
      "AAA next-gen 3D game character render, Unreal Engine 5 realistic shaders, clean studio daylight and subtle rim light, hyper-detailed textures",
  },
  {
    label: "사이버펑크 네온 블루",
    category: "genre",
    value:
      "Futuristic sci-fi cyberpunk concept art, electric cyan and violet rain reflections, sleek glass architecture, crisp futuristic lighting",
  },
  {
    label: "감성 픽셀아트 (도트)",
    category: "genre",
    value:
      "Detailed modern high-bit pixel art scene, crisp colorful sprite palette, clear atmospheric sky, nostalgic indie RPG aesthetic",
  },
];

export const WORK_FORMATS: {
  id: WorkFormat;
  label: string;
  badge: string;
  description: string;
}[] = [
  {
    id: "novel",
    label: "문학 소설",
    badge: "Novel",
    description: "챕터별 구성과 섬세한 심리·배경 묘사가 살아있는 완성형 소설",
  },
  {
    id: "webnovel",
    label: "웹소설",
    badge: "Web Novel",
    description: "빠른 호흡과 회차별 엔딩 훅이 돋보이는 몰입형 연재 소설",
  },
  {
    id: "screenplay",
    label: "시나리오 / 대본",
    badge: "Screenplay",
    description: "씬 넘버, 지문, 대사, 연출 노트가 정리된 영화·드라마 각본",
  },
  {
    id: "fairytale",
    label: "동화 / 그림책",
    badge: "Fairytale",
    description: "시적이고 따뜻한 문장과 일러스트가 어우러진 그림책 스타일",
  },
  {
    id: "webtoon",
    label: "웹툰 콘티",
    badge: "Storyboard",
    description: "컷별 구도, 카메라 연출, 대사, 효과음을 담은 웹툰 기획안",
  },
  {
    id: "chronicle",
    label: "연대기 / 일기",
    badge: "Chronicle",
    description: "1인칭 회고록이나 비밀 일기 형식으로 엮어낸 기록 문학",
  },
  {
    id: "custom",
    label: "커스텀 장르",
    badge: "Custom",
    description: "원하는 문체, 시점, 포맷을 직접 지시해 자유롭게 창작",
  },
];

export interface DetailRepair {
  imageId: string;
  target: "hand" | "joint" | "face";
  x: number;
  y: number;
  size: number;
}

export interface BackupResult {
  path: string;
  sizeBytes: number;
  bookCount: number;
  messageCount: number;
  imageCount: number;
  studioImageCount: number;
  createdAt: string;
}

export interface BackupEntry {
  fileName: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
}

export interface RestoreResult {
  safetyBackupPath: string;
  bookCount: number;
  messageCount: number;
  imageCount: number;
  studioImageCount: number;
}

export interface FaceLockStatus {
  available: boolean;
  mode: "faceid" | "ipadapter_face" | "none" | string;
  nodeInstalled: boolean;
  ipadapterModel: string;
  clipVisionModel: string;
  message: string;
}

export interface EditImageInput {
  sourceType: "library" | "studio";
  sourceId: string;
  mode: "img2img" | "inpaint" | "upscale";
  prompt: string;
  negativePrompt?: string;
  denoise?: number;
  maskDataUrl?: string;
  scaleFactor?: number;
  modelName?: string;
}

export interface EditImageResult {
  sourceType: "library" | "studio" | string;
  libraryImage: LibraryImage | null;
  studioImage: StudioImage | null;
}

export interface GoogleDriveDetectedFolder {
  label: string;
  path: string;
}

export interface GoogleDriveOAuthResult {
  email: string;
  message: string;
}

export interface GoogleDriveRemoteFolder {
  id: string;
  name: string;
}

export interface VoiceEngineStatus {
  installed: boolean;
  running: boolean;
  url: string;
  device: string;
  cudaAvailable: boolean;
  loadedModel: string;
  loadedMode: string;
  busy: boolean;
  message: string;
}

export interface VoiceEngineProgressPayload {
  status: string;
  step: string;
  percent: number;
  detail: string;
}

export type VoiceMode = "clone" | "custom" | "design";

export interface VoiceSample {
  id: string;
  name: string;
  mode: VoiceMode | string;
  refAudioPath: string;
  refText: string;
  speaker: string;
  instruct: string;
  language: string;
  createdAt: string;
}

export interface CreateVoiceSampleInput {
  id?: string | null;
  name: string;
  mode: VoiceMode;
  sourceAudioPath?: string | null;
  audioDataBase64?: string | null;
  audioExt?: string | null;
  refText?: string;
  speaker?: string;
  instruct?: string;
  language?: string;
}

export interface StudioVoice {
  id: string;
  filePath: string;
  text: string;
  mode: VoiceMode | string;
  modelVariant: string;
  sampleId: string;
  sampleName: string;
  speaker: string;
  instruct: string;
  language: string;
  durationSec: number;
  isFavorite?: boolean;
  createdAt: string;
}

export interface GenerateVoiceInput {
  text: string;
  mode: VoiceMode;
  modelSize?: "0.6b" | "1.7b";
  sampleId?: string | null;
  refAudioPath?: string | null;
  refText?: string;
  speaker?: string;
  instruct?: string;
  language?: string;
  saveToStudio?: boolean;
}

export const QWEN3_CUSTOM_SPEAKERS: Array<{
  id: string;
  label: string;
  lang: string;
  desc: string;
}> = [
  { id: "Sohee", label: "소희 (Sohee · 한국어 여성)", lang: "Korean", desc: "따뜻하고 감정이 풍부한 한국어 여성" },
  { id: "Ono_Anna", label: "안나 (Ono_Anna · 경쾌한 여성)", lang: "Korean", desc: "발랄하고 맑은 젊은 여성 톤" },
  { id: "Serena", label: "세레나 (Serena · 차분한 여성)", lang: "Korean", desc: "부드럽고 안정적인 여성 톤" },
  { id: "Vivian", label: "비비안 (Vivian · 또렷한 여성)", lang: "Korean", desc: "명쾌하고 개성 있는 젊은 여성" },
  { id: "Ryan", label: "라이언 (Ryan · 중저음 남성)", lang: "Korean", desc: "힘 있고 안정적인 남성 보이스" },
  { id: "Aiden", label: "에이든 (Aiden · 부드러운 남성)", lang: "Korean", desc: "자연스럽고 친근한 청년 남성" },
  { id: "Uncle_Fu", label: "푸 (Uncle_Fu · 묵직한 남성)", lang: "Korean", desc: "깊고 무게감 있는 성숙한 남성" },
  { id: "Dylan", label: "딜런 (Dylan · 청년 남성)", lang: "Korean", desc: "자연스러운 젊은 남성 톤" },
  { id: "Eric", label: "에릭 (Eric · 개성 남성)", lang: "Korean", desc: "리듬감 있는 중음 남성" },
];

export interface GoogleDriveSyncResult {
  status: "idle" | "syncing" | "ok" | "error" | string;
  mode: string;
  direction: string;
  detail: string;
  lastSyncedAt: string;
  reloaded: boolean;
  bookCount: number;
  messageCount: number;
  imageCount: number;
}
