import {
  DiffSegment,
  LeftAuditCard,
  QuoteMatchResult,
  Sentence,
  SourceDoc,
} from '../adapters/types';
import { normalizeTextWithMap, stripPunctuation } from './preprocessor';

const QUOTE_REGEX = /[“「]([^”」]{6,})[”」]/g;
const TAMPER_SIMILARITY_THRESHOLD = 0.45;

/**
 * Compute character-level LCS diff segments between original source quote and draft quote.
 */
export function computeCharDiff(sourceStr: string, draftStr: string): DiffSegment[] {
  const a = Array.from(sourceStr);
  const b = Array.from(draftStr);
  const m = a.length;
  const n = b.length;

  // Guard against extreme lengths
  if (m * n > 250000) {
    return [
      { type: 'delete', text: sourceStr },
      { type: 'insert', text: draftStr },
    ];
  }

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const rawSegments: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rawSegments.push({ type: 'equal', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawSegments.push({ type: 'delete', text: a[i] });
      i++;
    } else {
      rawSegments.push({ type: 'insert', text: b[j] });
      j++;
    }
  }
  while (i < m) {
    rawSegments.push({ type: 'delete', text: a[i++] });
  }
  while (j < n) {
    rawSegments.push({ type: 'insert', text: b[j++] });
  }

  // Merge adjacent segments of the same type
  const merged: DiffSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

/**
 * Compute similarity score between two quote strings using Dice bigram + LCS ratio blend.
 */
export function computeQuoteSimilarity(sourceQuote: string, draftQuote: string): number {
  const s = stripPunctuation(sourceQuote);
  const d = stripPunctuation(draftQuote);
  if (!s || !d) return 0;
  if (s === d) return 1;

  // Bigram Dice coefficient
  const getBigrams = (str: string) => {
    const map = new Map<string, number>();
    for (let i = 0; i < str.length - 1; i++) {
      const bg = str.slice(i, i + 2);
      map.set(bg, (map.get(bg) ?? 0) + 1);
    }
    return map;
  };

  let dice = 0;
  if (s.length >= 2 && d.length >= 2) {
    const sMap = getBigrams(s);
    const dMap = getBigrams(d);
    let intersect = 0;
    for (const [bg, count] of sMap.entries()) {
      intersect += Math.min(count, dMap.get(bg) ?? 0);
    }
    dice = (2 * intersect) / (s.length - 1 + (d.length - 1));
  }

  // Character-overlap / LCS length ratio against max length
  const a = Array.from(s);
  const b = Array.from(d);
  const m = a.length;
  const n = b.length;
  let lcsRatio = dice;
  if (m * n <= 40000) {
    const dp = new Uint16Array(n + 1);
    for (let i = 1; i <= m; i++) {
      let prev = 0;
      for (let j = 1; j <= n; j++) {
        const temp = dp[j];
        if (a[i - 1] === b[j - 1]) {
          dp[j] = prev + 1;
        } else if (dp[j - 1] > dp[j]) {
          dp[j] = dp[j - 1];
        }
        prev = temp;
      }
    }
    lcsRatio = dp[n] / Math.max(m, n);
  }

  return Number((0.55 * dice + 0.45 * lcsRatio).toFixed(3));
}

/**
 * Extract candidate quotes from a source document (both quoted spans and full sentences as fallback).
 */
function extractSourceCandidates(sourceContent: string): string[] {
  const candidates: string[] = [];
  const regex = /[“「]([^”」]{6,})[”」]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(sourceContent)) !== null) {
    candidates.push(m[1]);
  }
  return candidates;
}

/**
 * Zero-Token direct quote verification against all source documents.
 * Runs purely in TypeScript with 0ms LLM latency and 0 token cost.
 */
export function matchDirectQuotes(
  sentences: Sentence[],
  sources: SourceDoc[]
): QuoteMatchResult[] {
  const results: QuoteMatchResult[] = [];
  const normalizedSources = sources.map((src) => ({
    source: src,
    norm: normalizeTextWithMap(src.content).normalized,
    quotedSpans: extractSourceCandidates(src.content),
  }));

  let qIdx = 1;

  for (const sentence of sentences) {
    QUOTE_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = QUOTE_REGEX.exec(sentence.text)) !== null) {
      const draftQuote = match[1];
      const normDraftQuote = normalizeTextWithMap(draftQuote).normalized;
      const draftCharStart = sentence.char_start + match.index;
      const draftCharEnd = draftCharStart + match[0].length;

      // 1. Check exact normalized substring match across all sources
      let exactSource: SourceDoc | null = null;
      for (const ns of normalizedSources) {
        if (ns.norm.includes(normDraftQuote)) {
          exactSource = ns.source;
          break;
        }
      }

      if (exactSource) {
        results.push({
          id: `Q${String(qIdx++).padStart(2, '0')}`,
          sentence_id: sentence.id,
          draft_quote: draftQuote,
          draft_char_start: draftCharStart,
          draft_char_end: draftCharEnd,
          status: 'QUOTE_EXACT_MATCH',
          matched_source_id: exactSource.source_id,
          matched_source_quote: draftQuote,
          similarity: 1,
        });
        continue;
      }

      // 2. Fuzzy similarity check against quoted spans in sources (and clauses if needed)
      let bestScore = 0;
      let bestSourceId: string | undefined;
      let bestSourceQuote: string | undefined;

      for (const ns of normalizedSources) {
        for (const srcQuote of ns.quotedSpans) {
          const score = computeQuoteSimilarity(srcQuote, draftQuote);
          if (score > bestScore) {
            bestScore = score;
            bestSourceId = ns.source.source_id;
            bestSourceQuote = srcQuote;
          }
        }
      }

      if (bestSourceQuote && bestSourceId && bestScore >= TAMPER_SIMILARITY_THRESHOLD) {
        const diff_segments = computeCharDiff(bestSourceQuote, draftQuote);
        const suggested_fix = sentence.text.replace(draftQuote, bestSourceQuote);
        results.push({
          id: `Q${String(qIdx++).padStart(2, '0')}`,
          sentence_id: sentence.id,
          draft_quote: draftQuote,
          draft_char_start: draftCharStart,
          draft_char_end: draftCharEnd,
          status: 'DIRECT_QUOTE_TAMPERED',
          matched_source_id: bestSourceId,
          matched_source_quote: bestSourceQuote,
          similarity: bestScore,
          diff_segments,
          suggested_fix,
        });
      } else {
        // 3. Not found in any quoted span — escalate to Left Audit LLM
        results.push({
          id: `Q${String(qIdx++).padStart(2, '0')}`,
          sentence_id: sentence.id,
          draft_quote: draftQuote,
          draft_char_start: draftCharStart,
          draft_char_end: draftCharEnd,
          status: 'QUOTE_NOT_FOUND',
          similarity: bestScore,
        });
      }
    }
  }

  return results;
}

/**
 * Convert a tampered quote detection into a ready-to-render LeftAuditCard (0 tokens, 0ms).
 */
export function buildTamperedQuoteCard(
  match: QuoteMatchResult,
  sentence: Sentence,
  sources: SourceDoc[]
): LeftAuditCard {
  const src = sources.find((s) => s.source_id === match.matched_source_id);
  let matchStart: number | undefined;
  let matchEnd: number | undefined;
  if (src && match.matched_source_quote) {
    const idx = src.content.indexOf(match.matched_source_quote);
    if (idx !== -1) {
      matchStart = idx;
      matchEnd = idx + match.matched_source_quote.length;
    }
  }

  return {
    claim_id: match.id,
    sentence_id: sentence.id,
    sentence_index: sentence.index,
    sentence_text: sentence.text,
    origin: 'ZERO_TOKEN_QUOTE',
    status: 'DIRECT_QUOTE_TAMPERED',
    evidence_list:
      match.matched_source_id && match.matched_source_quote
        ? [
            {
              source_id: match.matched_source_id,
              verbatim_quote: match.matched_source_quote,
              guardrail_tier: 'CODE_DIRECT',
              match_start: matchStart,
              match_end: matchEnd,
            },
          ]
        : [],
    error_reason: `直接引语字面与原话不一致（相似度 ${Math.round(
      match.similarity * 100
    )}%），已在 0 Token 代码拦截层直接捕获，请核对红绿字符级 Diff。`,
    suggested_fix: match.suggested_fix ?? null,
    quote_guardrail_status: 'PASSED',
    auto_repaired: false,
    retried_once: false,
    similarity: match.similarity,
    diff_segments: match.diff_segments,
    latency_ms: 0,
    tokens: { prompt_tokens: 0, completion_tokens: 0 },
    case_tag: '0-Token 直接引语硬拦截',
  };
}
