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

export const GENERAL_THEME_POOL: ThemeSuggestion[] = [
  { name: "안개 항구 미스터리", tagline: "자정마다 사라진 배가 돌아오는 항구의 비밀" },
  { name: "사이버펑크 누아르", tagline: "네온 빗속에서 기억을 추적하는 근미래 탐정극" },
  { name: "궁중 로맨스 판타지", tagline: "황궁의 암투 속에서 피어나는 아슬아슬한 사랑" },
  { name: "심야 힐링 판타지", tagline: "밤에만 문을 여는 마법 같은 작은 가게의 손님들" },
  { name: "마법학교 비밀 결사", tagline: "금지된 서고에서 시작되는 학생들의 위험한 탐험" },
  { name: "타임루프 추리극", tagline: "같은 하루를 반복하며 진범을 찾아내는 두뇌전" },
  { name: "현대 퇴마 오컬트", tagline: "서울 골목 깊숙한 곳, 기이한 사건을 쫓는 퇴마사" },
  { name: "우주 정거장 서바이벌", tagline: "신호가 끊긴 심우주 기지에서 살아남기" },
  { name: "무협 복수극", tagline: "멸문된 문파의 유일한 생존자가 걷는 강호의 길" },
  { name: "조선 기담 스릴러", tagline: "한양 도성 밤거리에 퍼지는 기묘한 소문과 진실" },
  { name: "이세계 던전 탐험", tagline: "미지의 미궁 속에서 동료를 모아 전설을 쓰는 모험" },
  { name: "해적과 저주받은 바다", tagline: "사라진 황금 섬을 향한 범선 위의 모험과 배신" },
  { name: "재벌가 상속 전쟁", tagline: "화려한 저택 뒤편에서 벌어지는 치밀한 심리전" },
  { name: "청춘 밴드 성장극", tagline: "폐부 직전 옥상 연습실에서 시작되는 뜨거운 여름" },
  { name: "폐허 아포칼립스", tagline: "문명이 무너진 뒤 남겨진 사람들의 생존과 연대" },
  { name: "성좌와 도서관", tagline: "쓰이지 않은 운명의 책을 복원하는 서기관의 여정" },
];

export const ADULT_THEME_POOL: ThemeSuggestion[] = [
  { name: "다크 로맨스 · 집착", tagline: "도망칠 수 없는 위험한 계약과 치명적인 유혹" },
  { name: "블러드 고딕 호러", tagline: "핏빛 달 아래 저주받은 저택에서 벌어지는 잔혹극" },
  { name: "하드보일드 범죄 느와르", tagline: "배신과 총성이 오가는 뒷골목 조직의 생존 싸움" },
  { name: "금지된 궁정 스캔들", tagline: "권력과 욕망이 뒤엉킨 황실의 은밀한 밤" },
  { name: "뱀파이어 현대 느와르", tagline: "붉은 와인잔 너머로 이어지는 영생자의 위험한 거래" },
  { name: "피폐 다크 판타지", tagline: "구원 없는 전장에서 상처 입은 기사들의 처절한 서사" },
  { name: "심리 스릴러 · 밀실", tagline: "비밀을 숨긴 채 갇힌 이들의 광기와 의심" },
  { name: "퇴폐 사교계 드라마", tagline: "가면 무도회 뒤편에서 얽히는 치명적 욕망과 복수" },
  { name: "악마와의 계약", tagline: "영혼을 대가로 소원을 이루려는 위험한 거래" },
  { name: "무법지대 용병전", tagline: "피와 화약 냄새가 가시지 않는 국경의 냉혹한 싸움" },
  { name: "감금 · 역전 스릴러", tagline: "포식자와 사냥감의 위치가 뒤바뀌는 숨 막히는 대치" },
  { name: "금기의 신전과 이단", tagline: "타락한 성직자와 이단 심문관의 위태로운 대립" },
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
