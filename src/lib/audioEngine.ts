import { api, toAssetUrl } from "@/api";
import type { CharacterProfile } from "@/types";
import { parseStorySegments } from "@/utils/storyParser";

export type BgmTrackId =
  | "off"
  | "auto"
  | "rain"
  | "ocean"
  | "fireplace"
  | "cafe"
  | "mystic"
  | "noir";

export const BGM_TRACKS: Array<{
  id: BgmTrackId;
  label: string;
  desc: string;
}> = [
  { id: "off", label: "끔", desc: "배경음 끄기" },
  { id: "auto", label: "자동 분위기", desc: "장르·장면 분위기에 맞춰 자동 전환" },
  { id: "rain", label: "빗소리", desc: "창밖 빗소리와 잔잔한 실내 울림" },
  { id: "ocean", label: "밤바다", desc: "천천히 밀려오는 파도와 바닷바람" },
  { id: "fireplace", label: "벽난로", desc: "따뜻한 장작 타는 소리와 서재 공기" },
  { id: "cafe", label: "로맨스 카페", desc: "부드러운 로파이 화음 패드" },
  { id: "mystic", label: "몽환 판타지", desc: "별빛처럼 감싸는 신비로운 앰비언트" },
  { id: "noir", label: "느와르 · 긴장", desc: "깊고 어두운 저음 서스펜스 드론" },
];

export type VoicePresetId =
  | "auto"
  | "female_soft"
  | "female_bright"
  | "female_cool"
  | "male_warm"
  | "male_deep"
  | "male_youth";

export const VOICE_PRESETS: Array<{
  id: VoicePresetId;
  label: string;
  genderHint: "female" | "male" | "any";
  pitch: number;
  rate: number;
}> = [
  { id: "auto", label: "자동 (성별 맞춤)", genderHint: "any", pitch: 1.0, rate: 1.0 },
  { id: "female_soft", label: "부드러운 여성", genderHint: "female", pitch: 1.1, rate: 0.96 },
  { id: "female_bright", label: "발랄한 여성", genderHint: "female", pitch: 1.24, rate: 1.05 },
  { id: "female_cool", label: "차분한 여성", genderHint: "female", pitch: 0.95, rate: 0.94 },
  { id: "male_warm", label: "다정한 남성", genderHint: "male", pitch: 0.92, rate: 0.97 },
  { id: "male_deep", label: "중저음 남성", genderHint: "male", pitch: 0.78, rate: 0.92 },
  { id: "male_youth", label: "청년 남성", genderHint: "male", pitch: 1.04, rate: 1.03 },
];

export function resolveAutoBgmTrack(
  genre: string,
  mood?: string | null,
  sceneTitle?: string | null
): Exclude<BgmTrackId, "off" | "auto"> {
  const hay = `${genre} ${mood ?? ""} ${sceneTitle ?? ""}`.toLowerCase();
  if (/(비|빗|우산|장마|rain|storm|폭풍)/.test(hay)) return "rain";
  if (/(바다|해변|파도|애월|제주|항구|부두|ocean|sea|beach)/.test(hay)) return "ocean";
  if (/(느와르|범죄|스릴러|호러|공포|추격|긴장|피폐|어둠|noir|horror|thriller|dark)/.test(hay)) {
    return "noir";
  }
  if (/(판타지|마법|성|신비|몽환|별|우주|오컬트|이세계|fantasy|magic|mystic)/.test(hay)) {
    return "mystic";
  }
  if (/(서재|겨울|난로|저택|고전|궁정|fireplace|winter|mansion)/.test(hay)) {
    return "fireplace";
  }
  return "cafe";
}

// ---------------------------------------------------------------------------
// Procedural Web Audio API Ambient BGM Engine (0 MB assets, 100% offline)
// ---------------------------------------------------------------------------

interface ActiveNodes {
  stop: () => void;
  gain: GainNode;
}

class AmbientBgmEngine {
  private ctx: AudioContext | null = null;
  private active: ActiveNodes | null = null;
  private currentResolved: Exclude<BgmTrackId, "off" | "auto"> | null = null;
  private volume = 0.25;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, type: "pink" | "brown", seconds = 4): AudioBuffer {
    const length = ctx.sampleRate * seconds;
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      if (type === "pink") {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
          b6 = white * 0.115926;
        }
      } else {
        let last = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          last = (last + 0.02 * white) / 1.02;
          data[i] = last * 0.35;
        }
      }
    }
    return buffer;
  }

  private buildTrack(ctx: AudioContext, track: Exclude<BgmTrackId, "off" | "auto">): ActiveNodes {
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.linearRampToValueAtTime(this.volume, ctx.currentTime + 1.4);
    master.connect(ctx.destination);

    const stoppables: Array<() => void> = [];

    if (track === "rain") {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, "pink", 5);
      src.loop = true;

      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 320;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 2600;

      const subSrc = ctx.createBufferSource();
      subSrc.buffer = this.createNoiseBuffer(ctx, "brown", 6);
      subSrc.loop = true;
      const subLp = ctx.createBiquadFilter();
      subLp.type = "lowpass";
      subLp.frequency.value = 180;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.45;

      src.connect(hp).connect(lp).connect(master);
      subSrc.connect(subLp).connect(subGain).connect(master);
      src.start();
      subSrc.start();
      stoppables.push(() => {
        try { src.stop(); } catch {}
        try { subSrc.stop(); } catch {}
      });
    } else if (track === "ocean") {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, "pink", 6);
      src.loop = true;

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 900;

      const waveGain = ctx.createGain();
      waveGain.gain.value = 0.65;

      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 0.12; // ~8s wave cycle
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.42;
      lfo.connect(lfoGain).connect(waveGain.gain);

      const filterLfo = ctx.createGain();
      filterLfo.gain.value = 480;
      lfo.connect(filterLfo).connect(lp.frequency);

      src.connect(lp).connect(waveGain).connect(master);
      src.start();
      lfo.start();
      stoppables.push(() => {
        try { src.stop(); } catch {}
        try { lfo.stop(); } catch {}
      });
    } else if (track === "fireplace") {
      const src = ctx.createBufferSource();
      src.buffer = this.createNoiseBuffer(ctx, "brown", 5);
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 260;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.9;
      src.connect(lp).connect(rumbleGain).connect(master);
      src.start();

      // Gentle crackle timer
      const timer = window.setInterval(() => {
        if (Math.random() > 0.45) return;
        try {
          const now = ctx.currentTime;
          const osc = ctx.createOscillator();
          const bp = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = "triangle";
          osc.frequency.value = 900 + Math.random() * 2400;
          bp.type = "bandpass";
          bp.frequency.value = 1800 + Math.random() * 1200;
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.05 + Math.random() * 0.06, now + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
          osc.connect(bp).connect(g).connect(master);
          osc.start(now);
          osc.stop(now + 0.04);
        } catch {}
      }, 240);

      stoppables.push(() => {
        window.clearInterval(timer);
        try { src.stop(); } catch {}
      });
    } else {
      // Harmonic ambient pad synthesizer: cafe / mystic / noir
      const chords: Record<"cafe" | "mystic" | "noir", number[][]> = {
        cafe: [
          [174.61, 220.0, 261.63, 329.63], // Fmaj7
          [164.81, 196.0, 246.94, 293.66], // Em7
          [146.83, 174.61, 220.0, 261.63], // Dm7
          [130.81, 164.81, 196.0, 246.94], // Cmaj7
        ],
        mystic: [
          [196.0, 293.66, 392.0, 440.0], // Gsus2
          [174.61, 261.63, 349.23, 392.0], // Fsus2
          [220.0, 329.63, 440.0, 493.88], // Asus2
        ],
        noir: [
          [110.0, 130.81, 164.81, 196.0], // Am7 low
          [98.0, 116.54, 146.83, 174.61], // Gm7 low
          [87.31, 110.0, 130.81, 164.81], // Fmaj7 dark
        ],
      };
      const seq = chords[track];
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = track === "noir" ? 420 : track === "mystic" ? 1100 : 750;
      const padGain = ctx.createGain();
      padGain.gain.value = 0.22;
      lp.connect(padGain).connect(master);

      const oscs: OscillatorNode[] = seq[0].map((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = track === "mystic" && i >= 2 ? "sine" : "triangle";
        osc.frequency.value = freq;
        osc.detune.value = (i - 1.5) * 4;
        const g = ctx.createGain();
        g.gain.value = i === 0 ? 0.35 : 0.22;
        osc.connect(g).connect(lp);
        osc.start();
        return osc;
      });

      let step = 0;
      const chordTimer = window.setInterval(() => {
        step = (step + 1) % seq.length;
        const next = seq[step];
        const now = ctx.currentTime;
        oscs.forEach((osc, i) => {
          osc.frequency.linearRampToValueAtTime(next[i] ?? next[0], now + 2.4);
        });
      }, 6500);

      // Subtle room air for warmth
      const air = ctx.createBufferSource();
      air.buffer = this.createNoiseBuffer(ctx, "brown", 5);
      air.loop = true;
      const airGain = ctx.createGain();
      airGain.gain.value = 0.14;
      air.connect(airGain).connect(master);
      air.start();

      stoppables.push(() => {
        window.clearInterval(chordTimer);
        oscs.forEach((o) => { try { o.stop(); } catch {} });
        try { air.stop(); } catch {}
      });
    }

    return {
      gain: master,
      stop: () => {
        const now = ctx.currentTime;
        try {
          master.gain.cancelScheduledValues(now);
          master.gain.setValueAtTime(master.gain.value, now);
          master.gain.linearRampToValueAtTime(0.0001, now + 0.6);
        } catch {}
        window.setTimeout(() => {
          stoppables.forEach((fn) => fn());
          try { master.disconnect(); } catch {}
        }, 680);
      },
    };
  }

  public setTrack(
    track: BgmTrackId,
    genre = "",
    mood?: string | null,
    sceneTitle?: string | null
  ) {
    if (track === "off") {
      this.stop();
      return;
    }
    const resolved =
      track === "auto" ? resolveAutoBgmTrack(genre, mood, sceneTitle) : track;
    if (this.currentResolved === resolved && this.active) {
      return;
    }
    const ctx = this.ensureContext();
    if (this.active) {
      this.active.stop();
      this.active = null;
    }
    this.currentResolved = resolved;
    this.active = this.buildTrack(ctx, resolved);
  }

  public setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.active && this.ctx) {
      this.active.gain.gain.linearRampToValueAtTime(
        this.volume,
        this.ctx.currentTime + 0.15
      );
    }
  }

  public stop() {
    if (this.active) {
      this.active.stop();
      this.active = null;
    }
    this.currentResolved = null;
  }
}

export const bgmEngine = new AmbientBgmEngine();

// ---------------------------------------------------------------------------
// Character-Aware Speech Synthesis (TTS) Engine
// ---------------------------------------------------------------------------

export function getKoreanVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const all = window.speechSynthesis.getVoices();
  const ko = all.filter((v) => v.lang.toLowerCase().startsWith("ko"));
  // Prioritize Microsoft Online (Natural) neural voices first!
  return [...ko].sort((a, b) => {
    const score = (v: SpeechSynthesisVoice) =>
      (v.name.includes("Natural") || v.name.includes("Online") ? 2 : 0) +
      (v.localService ? 0 : 1);
    return score(b) - score(a);
  });
}

function pickVoiceForPreset(
  voiceId: string | undefined,
  gender: string | undefined
): { voice: SpeechSynthesisVoice | null; pitch: number; rate: number } {
  const voices = getKoreanVoices();
  const cleanId = (voiceId || "auto").trim();

  // Check if voiceId directly matches a system voice name
  const exactSystem = voices.find((v) => v.name === cleanId);
  if (exactSystem) {
    return { voice: exactSystem, pitch: 1.0, rate: 1.0 };
  }

  const preset =
    VOICE_PRESETS.find((p) => p.id === cleanId) || VOICE_PRESETS[0];

  const desiredGender: "female" | "male" | "any" =
    preset.genderHint !== "any"
      ? preset.genderHint
      : gender === "female"
      ? "female"
      : gender === "male"
      ? "male"
      : "any";

  let picked: SpeechSynthesisVoice | null = null;
  if (desiredGender === "female") {
    picked =
      voices.find((v) => /sunhi|heami|seoyeon|female|woman|ji-?min/i.test(v.name)) ||
      voices[0] ||
      null;
  } else if (desiredGender === "male") {
    picked =
      voices.find((v) => /injoon|hyunsu|bongjin|gookmin|male|man/i.test(v.name)) ||
      voices[voices.length - 1] ||
      voices[0] ||
      null;
  } else {
    picked = voices[0] || null;
  }

  let pitch = preset.pitch;
  // If only one Korean voice is installed on the OS, shift pitch slightly for gender distinction
  if (voices.length <= 1 && desiredGender === "male" && preset.id === "auto") {
    pitch = 0.86;
  } else if (voices.length <= 1 && desiredGender === "female" && preset.id === "auto") {
    pitch = 1.08;
  }

  return { voice: picked, pitch, rate: preset.rate };
}

function matchCharacterBySpeaker(
  speaker: string | undefined,
  characters: CharacterProfile[]
): CharacterProfile | null {
  if (!speaker) return null;
  const s = speaker.trim().toLowerCase();
  if (!s) return null;
  for (const c of characters) {
    const n = c.name.trim().toLowerCase();
    if (n === s || n.includes(s) || s.includes(n)) return c;
  }
  return null;
}

class StoryTtsEngine {
  private activeToken = 0;
  private activeAudio: HTMLAudioElement | null = null;
  private aiClipCache = new Map<string, string>();

  public isSupported(): boolean {
    return typeof window !== "undefined" && ("speechSynthesis" in window || typeof Audio !== "undefined");
  }

  public stop() {
    this.activeToken += 1;
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.src = "";
      } catch {}
      this.activeAudio = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  private cacheClipUrl(key: string, url: string) {
    if (this.aiClipCache.has(key)) this.aiClipCache.delete(key);
    else if (this.aiClipCache.size >= 60) {
      const oldest = this.aiClipCache.keys().next().value;
      if (oldest !== undefined) this.aiClipCache.delete(oldest);
    }
    this.aiClipCache.set(key, url);
  }

  private async playAiVoiceSegment(
    token: number,
    sampleId: string,
    text: string,
    vol: number,
    speed: number
  ): Promise<boolean> {
    const cacheKey = `${sampleId}|${text}`;
    let url = this.aiClipCache.get(cacheKey) || null;
    if (!url) {
      try {
        const clip = await api.generateVoice({
          text,
          mode: "clone",
          sampleId,
          language: "Korean",
          saveToStudio: false,
        });
        if (this.activeToken !== token) return true;
        url = toAssetUrl(clip.filePath);
        if (url) this.cacheClipUrl(cacheKey, url);
      } catch {
        return false;
      }
    }
    if (!url || this.activeToken !== token) return this.activeToken !== token;

    return await new Promise<boolean>((resolve) => {
      const audio = new Audio(url!);
      audio.volume = vol;
      audio.playbackRate = speed;
      this.activeAudio = audio;
      audio.onended = () => {
        if (this.activeAudio === audio) this.activeAudio = null;
        resolve(true);
      };
      audio.onerror = () => {
        if (this.activeAudio === audio) this.activeAudio = null;
        resolve(false);
      };
      void audio.play().catch(() => {
        if (this.activeAudio === audio) this.activeAudio = null;
        resolve(false);
      });
    });
  }

  public async previewAiVoice(
    sampleId: string,
    sampleText = "안녕하세요, 오늘 이야기도 함께 만들어 갈까요?"
  ): Promise<boolean> {
    this.stop();
    const token = this.activeToken;
    return this.playAiVoiceSegment(token, sampleId, sampleText, 0.95, 1.0);
  }

  public previewVoice(
    voiceId: string,
    pitchMultiplier: number,
    gender: string,
    sampleText = "안녕하세요, 오늘 이야기도 함께 만들어 갈까요?"
  ) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    this.stop();
    const { voice, pitch, rate } = pickVoiceForPreset(voiceId, gender);
    const u = new SpeechSynthesisUtterance(sampleText);
    u.lang = "ko-KR";
    if (voice) u.voice = voice;
    u.pitch = Math.max(0.5, Math.min(2.0, pitch * (pitchMultiplier || 1.0)));
    u.rate = Math.max(0.6, Math.min(1.6, rate));
    window.speechSynthesis.speak(u);
  }

  public speakMessage(
    content: string,
    characters: CharacterProfile[],
    options: {
      volume?: number;
      speed?: number;
      onEnd?: () => void;
    } = {}
  ) {
    if (!this.isSupported()) {
      options.onEnd?.();
      return;
    }
    this.stop();
    const token = this.activeToken;
    const segments = parseStorySegments(content);
    const queue: Array<{
      text: string;
      voiceId?: string;
      voiceSampleId?: string;
      pitchMul: number;
      gender?: string;
    }> = [];

    for (const seg of segments) {
      const cleaned = seg.text
        .replace(/[*_`#>~]+/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned) continue;
      if (seg.type === "dialogue") {
        const ch = matchCharacterBySpeaker(seg.speaker, characters);
        queue.push({
          text: cleaned,
          voiceId: ch?.voiceName || "auto",
          voiceSampleId: ch?.voiceSampleId?.trim() || undefined,
          pitchMul: ch?.voicePitch || 1.0,
          gender: ch?.gender,
        });
      } else {
        queue.push({
          text: cleaned,
          voiceId: "female_cool",
          pitchMul: 0.98,
          gender: "female",
        });
      }
    }

    if (queue.length === 0) {
      options.onEnd?.();
      return;
    }

    const vol = Math.max(0, Math.min(1, options.volume ?? 0.95));
    const speed = Math.max(0.7, Math.min(1.5, options.speed ?? 1.0));

    let idx = 0;
    const speakNext = async () => {
      if (this.activeToken !== token) return;
      if (idx >= queue.length) {
        options.onEnd?.();
        return;
      }
      const item = queue[idx++];

      // If this character has a cloned/designed local AI voice profile assigned, synthesize & play it!
      if (item.voiceSampleId) {
        const played = await this.playAiVoiceSegment(
          token,
          item.voiceSampleId,
          item.text,
          vol,
          speed
        );
        if (this.activeToken !== token) return;
        if (played) {
          void speakNext();
          return;
        }
      }

      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        void speakNext();
        return;
      }
      const { voice, pitch, rate } = pickVoiceForPreset(item.voiceId, item.gender);
      const u = new SpeechSynthesisUtterance(item.text);
      u.lang = "ko-KR";
      if (voice) u.voice = voice;
      u.volume = vol;
      u.pitch = Math.max(0.5, Math.min(2.0, pitch * item.pitchMul));
      u.rate = Math.max(0.6, Math.min(1.6, rate * speed));
      u.onend = () => void speakNext();
      u.onerror = () => void speakNext();
      window.speechSynthesis.speak(u);
    };

    void speakNext();
  }
}

export const ttsEngine = new StoryTtsEngine();
