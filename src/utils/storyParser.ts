export type StorySegment =
  | { type: "narration"; text: string }
  | { type: "dialogue"; speaker: string; text: string };

const closingQuotes: Record<string, string> = { '"': '"', '“': '”', '「': '」', '『': '』' };

// Match the label independently of the speech: Markdown may put the colon on
// either side of the closing **. Do not normalize the stored story or its prose.
const label = /^(?:[-•]\s*)?(?:\*\*)?\[?([가-힣a-zA-Z0-9_·()]+(?: [가-힣a-zA-Z0-9_·()]+)*)\]?(?:\*\*)?\s*[:：]?(?:\*\*)?$/;
function speakerName(raw: string): string {
  if (raw.length > 32) return "";
  const name = raw.match(label)?.[1] ?? "";
  return name.length <= 18 ? name : "";
}

/** Quotes end at their matching delimiter, even when narration follows on the same line. */
export function parseStorySegments(content: string, streaming = false): StorySegment[] {
  const lines = content.split(/\r?\n/);
  const segments: StorySegment[] = [];
  let narration: string[] = [];

  const flush = () => {
    const text = narration.join("\n").trim();
    if (text) segments.push({ type: "narration", text });
    narration = [];
  };

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) {
      if (narration[narration.length - 1]) narration.push("");
      continue;
    }
    let rest = line;
    while (rest) {
      const quoteAt = rest.search(/["“「『]/);
      if (quoteAt < 0) break;
      const before = rest.slice(0, quoteAt).trimEnd();
      // Allow a new speaker after a full sentence, without treating a quoted
      // word inside a sentence (e.g. 그는 "라떼"라는 ...) as a speech bubble.
      const boundary = before.match(/^.*[.!?。…]\s+/)?.[0] ?? "";
      const prefix = before.slice(boundary.length);
      const explicit = /[:：*\[]/.test(prefix);
      let speaker = speakerName(prefix);
      if (before && (!speaker || (boundary && !explicit))) break;
      const end = rest.indexOf(closingQuotes[rest[quoteAt]], quoteAt + 1);
      const partial = end < 0 && streaming && index === lines.length - 1;
      if (end < 0 && (!partial || (speaker && !explicit))) break;
      const speech = rest.slice(quoteAt + 1, end < 0 ? undefined : end).trim();
      if (!speech) break;
      const tail = end < 0 ? "" : rest.slice(end + 1);
      if (tail && !explicit && (speaker || !/^\s/.test(tail))) break;
      if (boundary) narration.push(boundary.trimEnd());
      if (!speaker) {
        while (narration.length && !narration[narration.length - 1]) narration.pop();
        const previous = narration[narration.length - 1] ?? "";
        const name = speakerName(previous);
        if (name && !previous.includes(" ") && name.length <= 12) {
          speaker = name;
          narration.pop();
        }
      }
      flush();
      segments.push({ type: "dialogue", speaker, text: speech });
      rest = tail.trimStart();
    }
    if (!rest) continue;

    // An explicit bold speaker label also works without surrounding quotes.
    const bold = rest.match(/^\*\*([^*:：\n]{1,18})(?:[:：]\*\*|\*\*[:：])\s*(.+)$/);
    if (bold && speakerName(bold[1]) && !/^["“「『]/.test(bold[2])) {
      flush();
      segments.push({ type: "dialogue", speaker: speakerName(bold[1]), text: bold[2].trim() });
    } else {
      narration.push(rest);
    }
  }
  flush();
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
