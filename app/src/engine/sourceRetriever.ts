import { SourceDoc } from '../adapters/types';

export const RETRIEVAL_MODE_THRESHOLD_CHARS = 20000;
export type RetrievalMode = 'FULL_CLOSED_BOOK' | 'ADAPTIVE_RAG';

export const DEFAULT_CHUNK_SIZE = 600;
export const DEFAULT_CHUNK_OVERLAP = 120;

export interface SourceChunk {
  chunk_id: string;
  source_id: string;
  source_title: string;
  chunk_start: number;
  chunk_end: number;
  text: string;
  /** Term frequencies for BM25 scoring */
  tf: Map<string, number>;
  length: number;
  /** Exact numbers/percentages/statistical expressions found in this chunk */
  exactNumbers: Set<string>;
}

export interface SourceMetadata {
  source_id: string;
  title: string;
  years: Set<string>;
  englishAuthors: Set<string>;
  chineseKeywords: Set<string>;
  /** Lowercased combined header text (title + first 600 chars) for citation matching */
  headerLower: string;
}

export interface SourceIndex {
  retrieval_mode: RetrievalMode;
  total_chars: number;
  source_count: number;
  chunks: SourceChunk[];
  metadata: Map<string, SourceMetadata>;
  /** Mapping from numeric reference index (e.g. 12 from "[12]") to source_id */
  refNumberToSourceId: Map<number, string>;
  /** Document frequency across all chunks */
  df: Map<string, number>;
  avgChunkLen: number;
}

export interface ExtractedCitations {
  numericRefs: number[];
  authorYears: Array<{ author: string; year: string; lang: 'en' | 'zh' }>;
}

export interface RetrievedChunkHit {
  chunk: SourceChunk;
  score: number;
  citationBoosted: boolean;
}

export interface RetrieveOptions {
  topK?: number;
  maxTotalChars?: number;
  citationBoostMultiplier?: number;
  /** Max chunks reserved per explicitly cited source */
  maxPerCitedSource?: number;
}

const EN_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were',
  'been', 'have', 'has', 'had', 'not', 'but', 'can', 'will', 'would', 'could',
  'should', 'their', 'they', 'them', 'there', 'which', 'what', 'when', 'where',
  'who', 'how', 'into', 'also', 'more', 'than', 'then', 'about', 'after',
  'before', 'such', 'other', 'only', 'some', 'over', 'between', 'under', 'both',
  'each', 'its', 'our', 'your', 'his', 'her', 'may', 'might', 'et', 'al', 'fig',
  'tab', 'eq', 'vol', 'no', 'pp', 'ref', 'refs', 'study', 'paper', 'results',
  'table', 'figure', 'show', 'shown', 'shows', 'using', 'used', 'based',
]);

export function determineRetrievalMode(sources: SourceDoc[]): RetrievalMode {
  const total = sources.reduce((sum, s) => sum + s.content.length, 0);
  return total > RETRIEVAL_MODE_THRESHOLD_CHARS
    ? 'ADAPTIVE_RAG'
    : 'FULL_CLOSED_BOOK';
}

function extractExactNumbers(text: string): Set<string> {
  const set = new Set<string>();
  // Match percentages, decimals, large integers, p-values, sample sizes
  const statMatches = text.match(/p\s*[<=>≤≥]\s*0?\.\d+|n\s*=\s*\d+/gi);
  if (statMatches) {
    for (const m of statMatches) {
      set.add(m.replace(/\s+/g, '').toLowerCase());
    }
  }
  const numMatches = text.match(/\d+(?:,\d{3})*(?:\.\d+)?[%％]?/g);
  if (numMatches) {
    for (const raw of numMatches) {
      const cleaned = raw.replace(/,/g, '').replace('％', '%');
      // Skip trivial single digits unless attached to '%'
      if (cleaned.length >= 2 || cleaned.endsWith('%')) {
        set.add(cleaned);
      }
    }
  }
  return set;
}

/**
 * Tokenize mixed Chinese/English text into lowercase English words, numbers, and Chinese 2-grams.
 */
export function tokenizeForBM25(text: string): string[] {
  const tokens: string[] = [];

  // English words (>=2 chars)
  const enWords = text.match(/[A-Za-z][A-Za-z0-9'-]{1,}/g);
  if (enWords) {
    for (const w of enWords) {
      const lower = w.toLowerCase();
      if (!EN_STOPWORDS.has(lower)) {
        tokens.push(lower);
      }
    }
  }

  // Chinese runs -> 2-grams (plus single-char fallback for very short runs)
  const zhRuns = text.match(/[\u4e00-\u9fa5]{2,}/g);
  if (zhRuns) {
    for (const run of zhRuns) {
      if (run.length === 2) {
        tokens.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i++) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  // Numbers / percentages (normalized)
  const nums = extractExactNumbers(text);
  for (const n of nums) {
    tokens.push(`#num:${n}`);
  }

  return tokens;
}

function buildSourceMetadata(source: SourceDoc): SourceMetadata {
  const head = `${source.title}\n${source.content.slice(0, 600)}`;
  const headerLower = head.toLowerCase();

  const years = new Set<string>();
  const yearMatches = head.match(/\b(19|20)\d{2}\b/g);
  if (yearMatches) {
    for (const y of yearMatches) years.add(y);
  }

  const englishAuthors = new Set<string>();
  const enWords = head.match(/[A-Za-z]{2,}/g);
  if (enWords) {
    for (const w of enWords) {
      const lower = w.toLowerCase();
      if (!EN_STOPWORDS.has(lower)) {
        englishAuthors.add(lower);
      }
    }
  }

  const chineseKeywords = new Set<string>();
  const zhRuns = head.match(/[\u4e00-\u9fa5]{2,6}/g);
  if (zhRuns) {
    for (const run of zhRuns) {
      chineseKeywords.add(run);
      if (run.length > 2) {
        for (let i = 0; i < run.length - 1; i++) {
          chineseKeywords.add(run.slice(i, i + 2));
        }
      }
    }
  }

  return {
    source_id: source.source_id,
    title: source.title,
    years,
    englishAuthors,
    chineseKeywords,
    headerLower,
  };
}

/**
 * Parse trailing "参考文献" / "References" section in draftText and map numeric reference IDs
 * (e.g. "[12] Smith (2024)..." or "12. 张明...") to the best-matching source_id.
 */
function parseReferencesSection(
  draftText: string,
  metadataMap: Map<string, SourceMetadata>
): Map<number, string> {
  const map = new Map<number, string>();
  if (!draftText.trim() || metadataMap.size === 0) return map;

  const headingMatch = draftText.match(
    /(?:^|\n)\s*(?:#{1,3}\s*)?(?:参考文献|引用文献|References|REFERENCES|Bibliography)\s*(?:\n|$)/
  );
  if (!headingMatch || headingMatch.index === undefined) return map;

  const refSection = draftText.slice(headingMatch.index + headingMatch[0].length);
  const lines = refSection.split(/\n+/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const entryMatch = line.match(/^(?:\[(\d{1,3})\]|(\d{1,3})[.)、])\s*(.+)$/);
    if (!entryMatch) continue;

    const refNum = Number(entryMatch[1] || entryMatch[2]);
    const entryBody = entryMatch[3];
    if (!Number.isFinite(refNum) || refNum <= 0) continue;

    const entryLower = entryBody.toLowerCase();
    const entryYears = entryBody.match(/\b(19|20)\d{2}\b/g) ?? [];
    const entryEnTokens = (entryBody.match(/[A-Za-z]{2,}/g) ?? [])
      .map((w) => w.toLowerCase())
      .filter((w) => !EN_STOPWORDS.has(w));
    const entryZhTokens = entryBody.match(/[\u4e00-\u9fa5]{2,4}/g) ?? [];

    let bestSourceId: string | null = null;
    let bestScore = 0;

    for (const meta of metadataMap.values()) {
      let score = 0;
      for (const y of entryYears) {
        if (meta.years.has(y)) score += 3;
      }
      for (const tok of entryEnTokens) {
        if (meta.englishAuthors.has(tok)) score += 2.2;
        if (meta.headerLower.includes(tok)) score += 1.0;
      }
      for (const tok of entryZhTokens) {
        if (meta.title.includes(tok)) score += 3.0;
        else if (meta.headerLower.includes(tok)) score += 1.5;
      }
      // Bonus if clean title substring appears in reference line
      const normTitle = meta.title.replace(/\.[^.]+$/, '').trim().toLowerCase();
      if (normTitle.length >= 4 && entryLower.includes(normTitle)) {
        score += 6;
      }

      if (score > bestScore) {
        bestScore = score;
        bestSourceId = meta.source_id;
      }
    }

    if (bestSourceId && bestScore >= 4) {
      map.set(refNum, bestSourceId);
    }
  }

  return map;
}

/**
 * Extract explicit numeric citations ([12], [3, 5], [4-6]) and author-year citations
 * ((Smith et al., 2024), Smith & Lee (2023), 张明（2023）, 张明等(2024)).
 */
export function extractCitations(queryText: string): ExtractedCitations {
  const numericSet = new Set<number>();
  const authorYears: Array<{ author: string; year: string; lang: 'en' | 'zh' }> = [];
  const seenAy = new Set<string>();

  const pushAy = (author: string, year: string, lang: 'en' | 'zh') => {
    const cleanAuthor = author.trim();
    if (!cleanAuthor) return;
    const key = `${lang}:${cleanAuthor.toLowerCase()}:${year}`;
    if (!seenAy.has(key)) {
      seenAy.add(key);
      authorYears.push({ author: cleanAuthor, year, lang });
    }
  };

  // Numeric citations: [12], [3, 5], [4-6], [4–6]
  const bracketRegex = /\[([0-9,\s\-–—~、]+)\]/g;
  let bm: RegExpExecArray | null;
  while ((bm = bracketRegex.exec(queryText)) !== null) {
    const inner = bm[1];
    const segments = inner.split(/[,、\s]+/).filter(Boolean);
    for (const seg of segments) {
      const range = seg.match(/^(\d{1,3})[-–—~](\d{1,3})$/);
      if (range) {
        const start = Number(range[1]);
        const end = Number(range[2]);
        if (start <= end && end - start <= 20) {
          for (let k = start; k <= end; k++) numericSet.add(k);
        }
      } else if (/^\d{1,3}$/.test(seg)) {
        numericSet.add(Number(seg));
      }
    }
  }

  // English parenthetical citations: (Smith et al., 2024; Lee & Park, 2023)
  const enParenRegex =
    /([A-Z][A-Za-z'-]{1,24})(?:\s+(?:et\s+al\.?|and\s+[A-Z][A-Za-z'-]+|&\s+[A-Z][A-Za-z'-]+))?,?\s*(19|20)\d{2}/g;
  let em: RegExpExecArray | null;
  while ((em = enParenRegex.exec(queryText)) !== null) {
    const yearMatch = em[0].match(/(19|20)\d{2}/);
    if (yearMatch) {
      pushAy(em[1], yearMatch[0], 'en');
    }
  }

  // English narrative citations: Smith (2024) / Smith & Lee (2023)
  const enNarrRegex =
    /\b([A-Z][A-Za-z'-]{1,24})(?:\s+(?:et\s+al\.?|&\s+[A-Z][A-Za-z'-]+|and\s+[A-Z][A-Za-z'-]+))?\s*[（(]\s*((?:19|20)\d{2})\s*[）)]/g;
  let enm: RegExpExecArray | null;
  while ((enm = enNarrRegex.exec(queryText)) !== null) {
    pushAy(enm[1], enm[2], 'en');
  }

  // Chinese author-year citations: 张明（2023）、张明等(2024)、（张明，2023）
  const zhAyRegex =
    /([\u4e00-\u9fa5]{2,4})(?:等|和[\u4e00-\u9fa5]{2,4}|、[\u4e00-\u9fa5]{2,4})?\s*[（(,，]\s*((?:19|20)\d{2})\s*[）)]?/g;
  let zm: RegExpExecArray | null;
  while ((zm = zhAyRegex.exec(queryText)) !== null) {
    const candidate = zm[1];
    // Avoid matching generic temporal prefixes like "截至2024" / "在2023"
    if (/^(截至|截止|早在|直到|直至|自|于|在|到|从|其中|显示|预计|报告|数据|根据|对比|超过|约为|增长|下降|同比|环比|达到|突破|高达|实现|累计|合计|期间|当年|今年|去年|明年)/.test(candidate)) {
      continue;
    }
    pushAy(candidate, zm[2], 'zh');
  }

  return {
    numericRefs: Array.from(numericSet),
    authorYears,
  };
}

/**
 * Slice a source document into overlapping windows while preserving exact raw character offsets.
 */
function chunkSourceDoc(
  source: SourceDoc,
  chunkSize = DEFAULT_CHUNK_SIZE,
  overlap = DEFAULT_CHUNK_OVERLAP
): SourceChunk[] {
  const content = source.content;
  if (!content.trim()) return [];

  const chunks: SourceChunk[] = [];
  const step = Math.max(100, chunkSize - overlap);
  let pos = 0;
  let idx = 1;

  while (pos < content.length) {
    let end = Math.min(content.length, pos + chunkSize);

    // Prefer snapping chunk end to a nearby sentence/paragraph boundary within the last 120 chars
    if (end < content.length) {
      const searchFrom = Math.max(pos + Math.floor(chunkSize * 0.6), end - 120);
      const tail = content.slice(searchFrom, end);
      const boundaryIdx = Math.max(
        tail.lastIndexOf('\n'),
        tail.lastIndexOf('。'),
        tail.lastIndexOf('！'),
        tail.lastIndexOf('？'),
        tail.lastIndexOf('. ')
      );
      if (boundaryIdx !== -1) {
        end = searchFrom + boundaryIdx + 1;
      }
    }

    const slice = content.slice(pos, end);
    if (slice.trim().length > 0) {
      const tokens = tokenizeForBM25(slice);
      const tf = new Map<string, number>();
      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }
      chunks.push({
        chunk_id: `${source.source_id}#${idx++}`,
        source_id: source.source_id,
        source_title: source.title,
        chunk_start: pos,
        chunk_end: end,
        text: slice,
        tf,
        length: Math.max(1, tokens.length),
        exactNumbers: extractExactNumbers(slice),
      });
    }

    if (end >= content.length) break;
    pos = Math.max(pos + 1, end - overlap);
    if (pos + step < end - overlap) {
      pos = end - overlap;
    }
  }

  return chunks;
}

/**
 * Build an in-memory BM25 + citation metadata index over all project sources (0 Token).
 */
export function buildSourceIndex(
  sources: SourceDoc[],
  draftText = ''
): SourceIndex {
  const ordered = [...sources].sort((a, b) =>
    a.source_id.localeCompare(b.source_id)
  );
  const total_chars = ordered.reduce((sum, s) => sum + s.content.length, 0);
  const retrieval_mode: RetrievalMode =
    total_chars > RETRIEVAL_MODE_THRESHOLD_CHARS
      ? 'ADAPTIVE_RAG'
      : 'FULL_CLOSED_BOOK';

  const metadata = new Map<string, SourceMetadata>();
  const chunks: SourceChunk[] = [];
  const df = new Map<string, number>();

  for (const src of ordered) {
    metadata.set(src.source_id, buildSourceMetadata(src));
    const srcChunks = chunkSourceDoc(src);
    for (const ch of srcChunks) {
      chunks.push(ch);
      for (const term of ch.tf.keys()) {
        df.set(term, (df.get(term) ?? 0) + 1);
      }
    }
  }

  const totalTokens = chunks.reduce((sum, c) => sum + c.length, 0);
  const avgChunkLen = chunks.length > 0 ? totalTokens / chunks.length : 1;
  const refNumberToSourceId = parseReferencesSection(draftText, metadata);

  return {
    retrieval_mode,
    total_chars,
    source_count: ordered.length,
    chunks,
    metadata,
    refNumberToSourceId,
    df,
    avgChunkLen,
  };
}

function findCitedSourceIds(
  citations: ExtractedCitations,
  index: SourceIndex
): Set<string> {
  const citedIds = new Set<string>();

  // 1. Numeric refs via parsed References table
  for (const num of citations.numericRefs) {
    const mapped = index.refNumberToSourceId.get(num);
    if (mapped) citedIds.add(mapped);
  }

  // 2. Author + year matching against source metadata
  for (const ay of citations.authorYears) {
    const authorLower = ay.author.toLowerCase();
    for (const meta of index.metadata.values()) {
      const yearHit = meta.years.has(ay.year);
      if (ay.lang === 'en') {
        const authorHit =
          meta.englishAuthors.has(authorLower) ||
          meta.headerLower.includes(authorLower);
        if (authorHit && yearHit) {
          citedIds.add(meta.source_id);
        }
      } else {
        const authorHit =
          meta.title.includes(ay.author) || meta.headerLower.includes(ay.author);
        if (authorHit && yearHit) {
          citedIds.add(meta.source_id);
        }
      }
    }
  }

  return citedIds;
}

/**
 * Retrieve the most relevant exact source chunks for a query using hybrid:
 * BM25 + exact-number weighting + explicit citation-first boost.
 */
export function retrieveRelevantChunks(
  queryText: string,
  index: SourceIndex,
  options: RetrieveOptions = {}
): RetrievedChunkHit[] {
  const {
    topK = 8,
    maxTotalChars = 4800,
    citationBoostMultiplier = 2.5,
    maxPerCitedSource = 3,
  } = options;

  if (index.chunks.length === 0) return [];

  const queryTokens = tokenizeForBM25(queryText);
  const uniqueQueryTerms = Array.from(new Set(queryTokens));
  const queryNumbers = extractExactNumbers(queryText);
  const citations = extractCitations(queryText);
  const citedSourceIds = findCitedSourceIds(citations, index);

  const N = index.chunks.length;
  const k1 = 1.4;
  const b = 0.72;

  const scored: RetrievedChunkHit[] = index.chunks.map((chunk) => {
    let bm25 = 0;
    for (const term of uniqueQueryTerms) {
      const freq = chunk.tf.get(term);
      if (!freq) continue;
      const docFreq = index.df.get(term) ?? 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = freq + k1 * (1 - b + (b * chunk.length) / index.avgChunkLen);
      bm25 += idf * ((freq * (k1 + 1)) / denom);
    }

    // Extra exact-number / stat boost (high signal for fact checking)
    let numberBonus = 0;
    for (const num of queryNumbers) {
      if (chunk.exactNumbers.has(num)) {
        numberBonus += num.length >= 4 || num.includes('%') || num.startsWith('p') ? 4.5 : 2.2;
      }
    }

    let score = bm25 + numberBonus;
    const isCited = citedSourceIds.has(chunk.source_id);
    if (isCited) {
      score = Math.max(score, 2.5) * citationBoostMultiplier;
    }

    return {
      chunk,
      score,
      citationBoosted: isCited,
    };
  });

  scored.sort((a, bHit) => {
    if (bHit.citationBoosted !== a.citationBoosted) {
      return bHit.citationBoosted ? 1 : -1;
    }
    if (bHit.score !== a.score) return bHit.score - a.score;
    return a.chunk.chunk_start - bHit.chunk.chunk_start;
  });

  const selected: RetrievedChunkHit[] = [];
  const selectedIds = new Set<string>();
  const citedCounts = new Map<string, number>();
  let totalChars = 0;

  const tryAdd = (hit: RetrievedChunkHit): boolean => {
    if (selectedIds.has(hit.chunk.chunk_id)) return false;
    if (selected.length >= topK) return false;
    const chunkLen = hit.chunk.text.length;
    if (selected.length > 0 && totalChars + chunkLen > maxTotalChars) {
      return false;
    }
    selected.push(hit);
    selectedIds.add(hit.chunk.chunk_id);
    totalChars += chunkLen;
    return true;
  };

  // Pass 1: Guarantee quota for explicitly cited sources first
  for (const hit of scored) {
    if (!hit.citationBoosted) continue;
    const count = citedCounts.get(hit.chunk.source_id) ?? 0;
    if (count >= maxPerCitedSource) continue;
    if (tryAdd(hit)) {
      citedCounts.set(hit.chunk.source_id, count + 1);
    }
  }

  // Pass 2: Fill remaining slots by overall hybrid score
  const remaining = [...scored].sort((a, bHit) => bHit.score - a.score);
  for (const hit of remaining) {
    if (hit.score <= 0 && selected.length > 0) break;
    tryAdd(hit);
    if (selected.length >= topK) break;
  }

  // Fallback if query yielded zero matches anywhere: return first few chunks so closed-book stays grounded
  if (selected.length === 0) {
    for (const ch of index.chunks) {
      tryAdd({ chunk: ch, score: 0, citationBoosted: false });
      if (selected.length >= Math.min(3, topK)) break;
    }
  }

  return selected;
}

/**
 * Format retrieved exact source chunks as a prompt block grouped by [source_id].
 * Every chunk text is an untouched continuous substring of SourceDoc.content,
 * so Stage 3 guardrails verify against the FULL SourceDoc.content seamlessly.
 */
export function retrieveRelevantSourcesBlock(
  queryText: string,
  index: SourceIndex,
  options: RetrieveOptions = {}
): { block: string; hits: RetrievedChunkHit[]; citedSourceIds: string[] } {
  const hits = retrieveRelevantChunks(queryText, index, options);

  // Group by source_id while keeping original chunk order within each source
  const grouped = new Map<string, { title: string; chunks: SourceChunk[] }>();
  const citedSet = new Set<string>();

  for (const h of hits) {
    if (h.citationBoosted) citedSet.add(h.chunk.source_id);
    const existing = grouped.get(h.chunk.source_id);
    if (existing) {
      existing.chunks.push(h.chunk);
    } else {
      grouped.set(h.chunk.source_id, {
        title: h.chunk.source_title,
        chunks: [h.chunk],
      });
    }
  }

  const sections: string[] = [];
  for (const [sourceId, group] of grouped.entries()) {
    group.chunks.sort((a, b) => a.chunk_start - b.chunk_start);
    const body = group.chunks
      .map((c) => c.text.trim())
      .join('\n[…]\n');
    sections.push(`【${sourceId}：${group.title}】\n${body}`);
  }

  return {
    block: `【精准召回原始资料片段（引文直连 + BM25 检索，仅含相关原句切片）】\n${sections.join('\n\n')}`,
    hits,
    citedSourceIds: Array.from(citedSet),
  };
}
