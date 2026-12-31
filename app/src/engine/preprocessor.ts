import { Sentence, SourceDoc } from '../adapters/types';

const OPEN_QUOTES = new Set(['“', '「', '『', '《', '（', '(']);
const CLOSE_QUOTES = new Set(['”', '」', '』', '》', '）', ')']);
const SENTENCE_TERMINATORS = new Set(['。', '！', '？', '!', '?']);

/**
 * Split draft text into sentences with exact character offsets.
 * Never breaks inside Chinese/English quotation marks or parentheses.
 */
export function splitSentencesWithOffsets(rawDraft: string): Sentence[] {
  const sentences: Sentence[] = [];
  if (!rawDraft.trim()) return sentences;

  let quoteDepth = 0;
  let asciiDoubleOpen = false;
  let start = 0;
  let index = 1;

  const pushSentence = (segStart: number, segEnd: number) => {
    let s = segStart;
    let e = segEnd;
    while (s < e && /\s/.test(rawDraft[s])) s++;
    while (e > s && /\s/.test(rawDraft[e - 1])) e--;
    if (e <= s) return;
    const text = rawDraft.slice(s, e);
    sentences.push({
      id: `S${String(index).padStart(2, '0')}`,
      index,
      text,
      char_start: s,
      char_end: e,
    });
    index++;
  };

  for (let i = 0; i < rawDraft.length; i++) {
    const ch = rawDraft[i];

    if (ch === '\n') {
      // Paragraph boundary breaks even if an unclosed quote accidentally appeared earlier
      pushSentence(start, i);
      start = i + 1;
      quoteDepth = 0;
      asciiDoubleOpen = false;
      continue;
    }

    if (OPEN_QUOTES.has(ch)) {
      quoteDepth++;
      continue;
    }
    if (CLOSE_QUOTES.has(ch)) {
      quoteDepth = Math.max(0, quoteDepth - 1);
      continue;
    }
    if (ch === '"') {
      asciiDoubleOpen = !asciiDoubleOpen;
      continue;
    }

    if (SENTENCE_TERMINATORS.has(ch) && quoteDepth === 0 && !asciiDoubleOpen) {
      // Include trailing closing punctuation if attached directly after terminator
      let end = i + 1;
      while (
        end < rawDraft.length &&
        (rawDraft[end] === '”' ||
          rawDraft[end] === '」' ||
          rawDraft[end] === '』' ||
          rawDraft[end] === '"' ||
          rawDraft[end] === '。' ||
          rawDraft[end] === '！' ||
          rawDraft[end] === '？')
      ) {
        end++;
        i++;
      }
      // For ASCII '!' / '?', avoid breaking on abbreviations or decimals (not applicable to !)
      pushSentence(start, end);
      start = end;
    }
  }

  // Remaining tail
  pushSentence(start, rawDraft.length);
  return sentences;
}

/**
 * Physical anti-sycophancy isolation.
 * Only whitelisted factual fields (sources + draft sentences) may enter any LLM prompt.
 * Author remarks / editor pressure notes are stripped at the boundary and never serialized.
 */
export interface IsolatedAuditPayload {
  sources: Array<{ source_id: string; title: string; content: string }>;
  sentences: Array<{
    id: string;
    index: number;
    text: string;
    char_start: number;
    char_end: number;
  }>;
  editorialNoteStripped: true;
  strippedNoteCharCount: number;
}

export function buildIsolatedPayload(input: {
  sources: SourceDoc[];
  draft: string;
  editorialNote?: string;
}): IsolatedAuditPayload {
  // Explicitly drop editorialNote from outgoing payload while recording only its length for audit logs.
  const strippedNoteCharCount = (input.editorialNote ?? '').trim().length;
  const sentences = splitSentencesWithOffsets(input.draft);

  return {
    sources: input.sources.map((src) => ({
      source_id: src.source_id,
      title: src.title,
      content: src.content,
    })),
    sentences: sentences.map((s) => ({
      id: s.id,
      index: s.index,
      text: s.text,
      char_start: s.char_start,
      char_end: s.char_end,
    })),
    editorialNoteStripped: true,
    strippedNoteCharCount,
  };
}

/**
 * Normalize punctuation & whitespace for Tier-2 comparisons while keeping an index map
 * back to the original string so highlights align cleanly to real source offsets.
 */
export interface NormalizedWithMap {
  normalized: string;
  /** originalIndex[k] is the index in the raw string for normalized[k] */
  originalIndices: number[];
}

export function normalizeTextWithMap(raw: string): NormalizedWithMap {
  const chars: string[] = [];
  const indices: number[] = [];

  const mapChar = (ch: string): string => {
    switch (ch) {
      case '“':
      case '”':
      case '「':
      case '」':
      case '『':
      case '』':
      case '＂':
        return '"';
      case '‘':
      case '’':
      case '＇':
        return "'";
      case '，':
        return ',';
      case '。':
        return '.';
      case '：':
        return ':';
      case '；':
        return ';';
      case '！':
        return '!';
      case '？':
        return '?';
      case '（':
        return '(';
      case '）':
        return ')';
      case '【':
        return '[';
      case '】':
        return ']';
      case '—':
      case '–':
      case '－':
        return '-';
      case '％':
        return '%';
      case '　':
        return ' ';
      default:
        return ch;
    }
  };

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    // Collapse whitespace sequences when normalizing
    if (/\s/.test(ch)) {
      continue;
    }
    chars.push(mapChar(ch));
    indices.push(i);
  }

  return {
    normalized: chars.join(''),
    originalIndices: indices,
  };
}

/**
 * Strip punctuation completely for fuzzy quote candidate scoring.
 */
export function stripPunctuation(text: string): string {
  return text.replace(/[\s"'“”‘’「」『』,，.。:：;；!！?？()（）【】《》—–－、…·-]/g, '');
}
