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
  imageProvider: string | null;
  imageModel: string | null;
  chatProvider: string | null;
  chatModel: string | null;
  agyConversationId: string | null;
  agyModel: string | null;
  coverImageId: string | null;
  coverImagePath: string | null;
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
  imageProvider?: string;
  imageModel?: string;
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
  imageProvider?: string;
  imageModel?: string;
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

export interface AppSettings {
  agyPath: string;
  defaultModel: string;
  defaultEffort: string;
  dataDir: string;
  chatProvider: "agy" | "openai_compat" | string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmTemperature: number;
  imageProvider: "agy" | "comfyui" | string;
  comfyuiUrl: string;
  comfyuiCheckpoint: string;
  comfyuiWidth: number;
  comfyuiHeight: number;
  comfyuiSteps: number;
  comfyuiCfg: number;
  comfyuiNegativePrompt: string;
}

export interface SaveSettingsInput {
  agyPath: string;
  defaultModel: string;
  defaultEffort: string;
  chatProvider: "agy" | "openai_compat";
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmTemperature: number;
  imageProvider: "agy" | "comfyui";
  comfyuiUrl: string;
  comfyuiCheckpoint: string;
  comfyuiWidth: number;
  comfyuiHeight: number;
  comfyuiSteps: number;
  comfyuiCfg: number;
  comfyuiNegativePrompt: string;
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
  installedModels: string[];
  message: string;
}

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

export interface StudioImage {
  id: string;
  filePath: string;
  prompt: string;
  negativePrompt: string;
  provider: string;
  modelName: string;
  width: number;
  height: number;
  createdAt: string;
}

export interface GenerateStudioImageInput {
  prompt: string;
  negativePrompt?: string;
  provider: "agy" | "comfyui";
  modelName?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfg?: number;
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
  avatarImagePath: string | null;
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
}

export interface CuratedImageModel {
  id: string;
  name: string;
  provider: "agy" | "comfyui";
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
    name: "기본 삽화",
    provider: "agy",
    styleTag: "설치 불필요 · 즉시 사용",
    summary: "동화·판타지·로맨스 등 어떤 장르든 자연스럽게 그려줘요",
    previewImage: "/model-previews/default_ai.jpg",
  },
  {
    id: "animagine-xl-4",
    name: "Animagine XL 4.0",
    provider: "comfyui",
    fileName: "animagine-xl-4.0-opt.safetensors",
    matchKeywords: ["animagine"],
    styleTag: "2D 애니 · 웹툰",
    summary: "밝고 선명한 2D 애니메이션·청량한 웹툰 화풍",
    previewImage: "/model-previews/animagine.jpg",
    directDownloadUrl:
      "https://huggingface.co/cagliostrolab/animagine-xl-4.0/resolve/main/animagine-xl-4.0-opt.safetensors",
    pageUrl: "https://huggingface.co/cagliostrolab/animagine-xl-4.0",
    sizeLabel: "6.5 GB",
  },
  {
    id: "wai-illustrious",
    name: "WAI-Illustrious v17",
    provider: "comfyui",
    fileName: "waiIllustriousSDXL_v170.safetensors",
    matchKeywords: ["wai"],
    styleTag: "화려한 로판 · 다크 로맨스",
    summary: "입체적인 광원과 화려한 2D 로판·성인 일러스트",
    previewImage: "/model-previews/wai_illustrious.jpg",
    directDownloadUrl:
      "https://huggingface.co/LyliaEngine/waiIllustriousSDXL_v170/resolve/main/waiIllustriousSDXL_v170.safetensors",
    pageUrl: "https://huggingface.co/LyliaEngine/waiIllustriousSDXL_v170",
    sizeLabel: "6.5 GB",
  },
  {
    id: "hassaku-xl",
    name: "Hassaku XL v3.0",
    provider: "comfyui",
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
    id: "noobai-xl",
    name: "NoobAI-XL 1.1",
    provider: "comfyui",
    fileName: "NoobAI-XL-v1.1.safetensors",
    matchKeywords: ["noobai"],
    styleTag: "다크 판타지 · 극적인 구도",
    summary: "어둡고 강렬한 명암과 폭넓은 연출 표현에 강한 화풍",
    previewImage: "/model-previews/noobai_dark.jpg",
    directDownloadUrl:
      "https://huggingface.co/Laxhar/noobai-XL-1.1/resolve/main/NoobAI-XL-v1.1.safetensors",
    pageUrl: "https://huggingface.co/Laxhar/noobai-XL-1.1",
    sizeLabel: "6.5 GB",
  },
  {
    id: "juggernaut-xl",
    name: "Juggernaut XL",
    provider: "comfyui",
    fileName: "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
    matchKeywords: ["juggernaut"],
    styleTag: "영화적 실사 · 느와르",
    summary: "영화 스틸컷 같은 묵직한 질감과 사실적인 느와르 분위기",
    previewImage: "/model-previews/juggernaut_noir.jpg",
    directDownloadUrl:
      "https://huggingface.co/RunDiffusion/Juggernaut-XL-v9/resolve/main/Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors",
    pageUrl: "https://huggingface.co/RunDiffusion/Juggernaut-XL-v9",
    sizeLabel: "6.6 GB",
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
  "로맨스",
  "로맨스 판타지",
  "판타지",
  "현대 판타지",
  "무협",
  "미스터리 · 추리",
  "스릴러 · 호러",
  "SF · 사이버펑크",
  "현대 드라마",
  "시대극 · 사극",
];

export const ADULT_CATEGORIES: string[] = [
  "성인 로맨스",
  "다크 로맨스 · 집착",
  "19+ 로맨스 판타지",
  "피폐 판타지",
  "느와르 · 범죄",
  "궁정 스캔들",
  "심리 스릴러",
  "블러드 · 호러",
  "오컬트 · 퇴마",
  "하드보일드 SF",
];

export const ART_STYLE_PRESETS = [
  {
    label: "2D 웹툰 · 로판 일러스트",
    value:
      "High-end 2D Korean romance-fantasy webtoon and manhwa illustration, sharp expressive anime linework, luminous dramatic rim lighting, rich emotional storytelling composition",
  },
  {
    label: "다크 느와르 2D 만화",
    value:
      "Dramatic 2D dark fantasy manhwa illustration, stark chiaroscuro ink shadows, intense cinematic framing, deep crimson and amber highlights, mature graphic novel aesthetic",
  },
  {
    label: "따뜻한 수채화 일러스트",
    value:
      "Warm storybook watercolor and ink illustration, soft golden lighting, delicate brush textures, emotional atmosphere",
  },
  {
    label: "지브리풍 셀 애니메이션",
    value:
      "Hand-painted Studio Ghibli inspired anime background art, lush atmospheric clouds, nostalgic warm sunlight, expressive cel shading",
  },
  {
    label: "판타지 유화 컨셉아트",
    value:
      "Epic painterly fantasy oil painting, dramatic chiaroscuro lighting, rich baroque details, cinematic artbook illustration",
  },
  {
    label: "사이버펑크 시네마틱",
    value:
      "Cinematic cyberpunk noir concept art, volumetric neon rain reflections, moody shadows, widescreen film still",
  },
  {
    label: "동양 수묵 채색화",
    value:
      "Traditional Korean and East Asian ink wash painting with subtle mineral pigments, misty mountains, poetic negative space",
  },
  {
    label: "빈티지 동화 판화",
    value:
      "Charming vintage children's storybook gouache and woodblock print illustration, muted earthy tones, cozy magical details",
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
    description: "시적이고 따뜻한 문장과 삽화가 어우러진 그림책 스타일",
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
