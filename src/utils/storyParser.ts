export type StorySegment =
  | { type: "narration"; text: string }
  | { type: "dialogue"; speaker: string; text: string };

/**
 * Splits a narrative response into ambient narration (laid on the stage floor)
 * and character speech bubbles (`Speaker: "Dialogue"` or standalone `"Dialogue"`).
 */
export function parseStorySegments(content: string): StorySegment[] {
  const rawLines = content.split(/\r?\n/);
  const segments: StorySegment[] = [];
  let narrationBuf: string[] = [];

  const flushNarration = () => {
    const joined = narrationBuf.join("\n").trim();
    if (joined) {
      segments.push({ type: "narration", text: joined });
    }
    narrationBuf = [];
  };

  // Match: Speaker: "dialogue" | **Speaker**: "dialogue" | [Speaker] "dialogue" | Speaker: 「dialogue」
  const namedDialogueRe =
    /^(?:[-•]\s*)?(?:\*\*)?\[?([가-힣a-zA-Z0-9_\s·().]{1,22}?)\]?(?:\*\*)?\s*(?:[:：]|\s)\s*[“"「『](.+?)[”"」』]\s*$/;

  // Match standalone quoted line: "dialogue" or 「dialogue」
  const standaloneDialogueRe = /^[“"「『](.+?)[”"」』]\s*$/;

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      // Preserve paragraph separation between narration blocks
      if (narrationBuf.length > 0 && narrationBuf[narrationBuf.length - 1] !== "") {
        narrationBuf.push("");
      }
      continue;
    }

    const namedMatch = line.match(namedDialogueRe);
    if (namedMatch) {
      const speaker = namedMatch[1].trim();
      const speech = namedMatch[2].trim();
      // Guard against accidental long narration sentences ending in a quote
      if (speaker.length <= 18 && !/[.!?。]/.test(speaker)) {
        flushNarration();
        segments.push({ type: "dialogue", speaker, text: speech });
        continue;
      }
    }

    const standaloneMatch = line.match(standaloneDialogueRe);
    if (standaloneMatch) {
      // If the immediately preceding narration line is JUST a short speaker name (e.g. "이지아"),
      // merge it as this dialogue's speaker instead of rendering duplicate "이지아\n이지아"!
      let inferredSpeaker = "";
      while (narrationBuf.length > 0 && narrationBuf[narrationBuf.length - 1] === "") {
        narrationBuf.pop();
      }
      if (narrationBuf.length > 0) {
        const lastLine = narrationBuf[narrationBuf.length - 1].trim();
        const bareNameMatch = lastLine.match(
          /^(?:\*\*)?\[?([가-힣a-zA-Z0-9_·]{1,12})\]?(?:\*\*)?[:：]?$/
        );
        if (bareNameMatch && !/[.!?。…]/.test(lastLine)) {
          inferredSpeaker = bareNameMatch[1].trim();
          narrationBuf.pop();
        }
      }
      flushNarration();
      segments.push({
        type: "dialogue",
        speaker: inferredSpeaker,
        text: standaloneMatch[1].trim(),
      });
      continue;
    }

    narrationBuf.push(line);
  }

  flushNarration();
  return segments;
}

const SPEAKER_PALETTES = [
  { avatar: "bg-amber-500/20 text-amber-200 border-amber-400/30", name: "text-amber-300" },
  { avatar: "bg-sky-500/20 text-sky-200 border-sky-400/30", name: "text-sky-300" },
  { avatar: "bg-rose-500/20 text-rose-200 border-rose-400/30", name: "text-rose-300" },
  { avatar: "bg-emerald-500/20 text-emerald-200 border-emerald-400/30", name: "text-emerald-300" },
  { avatar: "bg-violet-500/20 text-violet-200 border-violet-400/30", name: "text-violet-300" },
  { avatar: "bg-orange-500/20 text-orange-200 border-orange-400/30", name: "text-orange-300" },
];

export function speakerPalette(speaker: string) {
  if (!speaker) return SPEAKER_PALETTES[0];
  let hash = 0;
  for (let i = 0; i < speaker.length; i++) {
    hash = (hash * 31 + speaker.charCodeAt(i)) >>> 0;
  }
  return SPEAKER_PALETTES[hash % SPEAKER_PALETTES.length];
}
