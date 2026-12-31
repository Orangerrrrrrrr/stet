import { Sentence, SourceDoc } from '../adapters/types';

const OPEN_QUOTES = new Set(['“', '「', '『', '《', '（', '(']);
const CLOSE_QUOTES = new Set(['”', '」', '』', '》', '）', ')']);
const CLOSING_QUOTE_CHARS = new Set(['”', '」', '』', '"']);
const SENTENCE_TERMINATORS = new Set(['。', '！', '？', '!', '?']);
const CONNECTING_PUNCTUATION = new Set(['、', '，', '；', '：', '）', '》', '”', '」', ',', ';', ':', ')']);

/**
 * Common academic/business English abbreviations ending in '.' that must NOT trigger sentence breaks.
 */
const ABBR_END_REGEX =
  /(?:^|[\s（(“「『"'/\[])(?:et\s+al|fig|tab|eq|no|vol|inc|ltd|corp|vs|e\.g|i\.e|dr|prof|u\.s|mr|mrs|ms)\.$/i;

function isProtectedPeriod(rawDraft: string, dotIndex: number): boolean {
  const prev = dotIndex > 0 ? rawDraft[dotIndex - 1] : '';
  const next = dotIndex + 1 < rawDraft.length ? rawDraft[dotIndex + 1] : '';

  // Ellipsis '...'
  if (prev === '.' || next === '.') return true;

  // Decimal numbers (e.g. 0.05) or inline dotted tokens without following space/CJK (e.g. U.S., e.g., example.com)
  if (/\d/.test(prev) && /\d/.test(next)) return true;
  if (next && /[A-Za-z0-9]/.test(next)) return true;

  // Known academic / business abbreviations
  const sliceStart = Math.max(0, dotIndex - 16);
  const windowText = rawDraft.slice(sliceStart, dotIndex + 1);
  if (ABBR_END_REGEX.test(windowText)) return true;

  return false;
}

function getNextNonWhitespaceChar(text: string, fromIndex: number): string {
  for (let k = fromIndex; k < text.length; k++) {
    if (!/\s/.test(text[k])) return text[k];
  }
  return '';
}

/**
 * Split draft text into sentences with exact character offsets.
 * - Keeps interior sentences inside quotes intact (e.g. 他说：“第一句。第二句。” -> 1 sentence).
 * - Splits cleanly after closing quote following a terminator (e.g. 雷军表示：“进展很快。”他强调… -> 2 sentences)
 *   unless followed by connecting punctuation (e.g. 所谓“先抑后扬。”，其实… -> 1 sentence).
 * - Protects decimals and common English academic/business abbreviations (et al., Fig., U.S., etc.).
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

    const isTerminator =
      SENTENCE_TERMINATORS.has(ch) || (ch === '.' && !isProtectedPeriod(rawDraft, i));

    if (!isTerminator) {
      continue;
    }

    // Case A: Terminator directly at top level (outside quotes/parens)
    if (quoteDepth === 0 && !asciiDoubleOpen) {
      let end = i + 1;
      while (
        end < rawDraft.length &&
        (SENTENCE_TERMINATORS.has(rawDraft[end]) || CLOSING_QUOTE_CHARS.has(rawDraft[end]))
      ) {
        end++;
        i++;
      }
      pushSentence(start, end);
      start = end;
      continue;
    }

    // Case B: Terminator inside quotes immediately followed by closing quote(s) (e.g. 。” / ！」 / ？”)
    let lookEnd = i + 1;
    while (lookEnd < rawDraft.length && SENTENCE_TERMINATORS.has(rawDraft[lookEnd])) {
      lookEnd++;
    }

    let tempDepth = quoteDepth;
    let tempAsciiOpen = asciiDoubleOpen;
    let closedCount = 0;

    while (lookEnd < rawDraft.length && CLOSING_QUOTE_CHARS.has(rawDraft[lookEnd])) {
      const qch = rawDraft[lookEnd];
      if (qch === '"' && tempAsciiOpen) {
        tempAsciiOpen = false;
        closedCount++;
        lookEnd++;
      } else if (CLOSE_QUOTES.has(qch) && tempDepth > 0) {
        tempDepth--;
        closedCount++;
        lookEnd++;
      } else {
        break;
      }
    }

    if (closedCount > 0 && tempDepth === 0 && !tempAsciiOpen) {
      const nextChar = getNextNonWhitespaceChar(rawDraft, lookEnd);
      // Do NOT split if a connecting punctuation follows the closing quote (e.g. 所谓“先抑后扬。”，其实是…)
      if (nextChar && CONNECTING_PUNCTUATION.has(nextChar)) {
        continue;
      }
      // Split right after the closing quote(s)
      quoteDepth = 0;
      asciiDoubleOpen = false;
      pushSentence(start, lookEnd);
      start = lookEnd;
      i = lookEnd - 1;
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
