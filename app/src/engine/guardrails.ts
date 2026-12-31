import {
  CardResolution,
  EvalResolutionsSummary,
  EvidenceItem,
  GuardrailTier,
  LeftAuditCard,
  SourceDoc,
} from '../adapters/types';
import { normalizeTextWithMap } from './preprocessor';

export interface SubstringMatchResult {
  passed: boolean;
  tier: GuardrailTier;
  matchStart?: number;
  matchEnd?: number;
}

/**
 * Two-tier verbatim substring verification against a specific source document.
 * Tier 1: exact raw substring match.
 * Tier 2: punctuation/whitespace-normalized match (zero tolerance for added/deleted/changed characters).
 */
export function verifyVerbatimQuote(
  quote: string,
  source: SourceDoc | undefined
): SubstringMatchResult {
  const trimmed = quote.trim();
  if (!trimmed) {
    return { passed: true, tier: 'EMPTY_ALLOWED' };
  }
  if (!source) {
    return { passed: false, tier: 'FAILED_HALLUCINATION' };
  }

  // Tier 1: Strict exact substring
  const exactIdx = source.content.indexOf(trimmed);
  if (exactIdx !== -1) {
    return {
      passed: true,
      tier: 'TIER1_EXACT',
      matchStart: exactIdx,
      matchEnd: exactIdx + trimmed.length,
    };
  }

  // Tier 2: Punctuation & whitespace normalized exact substring
  const srcNorm = normalizeTextWithMap(source.content);
  const quoteNorm = normalizeTextWithMap(trimmed).normalized;
  if (!quoteNorm) {
    return { passed: false, tier: 'FAILED_HALLUCINATION' };
  }

  const normIdx = srcNorm.normalized.indexOf(quoteNorm);
  if (normIdx !== -1) {
    const rawStart = srcNorm.originalIndices[normIdx];
    const rawEnd = srcNorm.originalIndices[normIdx + quoteNorm.length - 1] + 1;
    return {
      passed: true,
      tier: 'TIER2_NORMALIZED',
      matchStart: rawStart,
      matchEnd: rawEnd,
    };
  }

  return { passed: false, tier: 'FAILED_HALLUCINATION' };
}

/**
 * Validate an entire evidence_list from Left Audit output.
 * Also attempts cross-source fallback locate ONLY if the model gave the right quote with a swapped source_id?
 * No — keep strict source_id matching first, so misattribution is caught cleanly.
 */
export function validateEvidenceList(
  evidenceList: Array<{ source_id: string; verbatim_quote: string }>,
  sources: SourceDoc[]
): {
  items: EvidenceItem[];
  allPassed: boolean;
  failedItems: EvidenceItem[];
} {
  const sourceMap = new Map(sources.map((s) => [s.source_id, s]));
  const items: EvidenceItem[] = [];
  const failedItems: EvidenceItem[] = [];

  for (const ev of evidenceList) {
    const source = sourceMap.get(ev.source_id);
    const check = verifyVerbatimQuote(ev.verbatim_quote, source);
    const enriched: EvidenceItem = {
      source_id: ev.source_id,
      verbatim_quote: ev.verbatim_quote,
      guardrail_tier: check.tier,
      match_start: check.matchStart,
      match_end: check.matchEnd,
    };
    items.push(enriched);
    if (!check.passed) {
      failedItems.push(enriched);
    }
  }

  return {
    items,
    allPassed: failedItems.length === 0,
    failedItems,
  };
}

/**
 * Punctuation pairing checker & deterministic auto-repair for suggested_fix.
 * Handles Chinese double quotes “”, corner brackets 「」, book titles 《》, and parens （） ().
 */
export interface PunctuationRepairResult {
  text: string;
  autoRepaired: boolean;
  notes: string[];
}

const PAIRED_MARKS: Array<{ open: string; close: string; label: string }> = [
  { open: '“', close: '”', label: '中文双引号' },
  { open: '「', close: '」', label: '直角引号' },
  { open: '《', close: '》', label: '书名号' },
  { open: '（', close: '）', label: '中文括号' },
  { open: '(', close: ')', label: '英文括号' },
];

export function repairUnclosedPunctuation(raw: string | null): PunctuationRepairResult {
  if (!raw) {
    return { text: '', autoRepaired: false, notes: [] };
  }

  let fixed = raw;
  const notes: string[] = [];
  let autoRepaired = false;

  for (const pair of PAIRED_MARKS) {
    const openCount = Array.from(fixed).filter((c) => c === pair.open).length;
    const closeCount = Array.from(fixed).filter((c) => c === pair.close).length;

    if (openCount > closeCount) {
      const missing = openCount - closeCount;
      // Insert closing mark before terminal sentence punctuation (。！？) if present
      const closingMarks = pair.close.repeat(missing);
      const trailingMatch = fixed.match(/([。！？!?]+)$/);
      if (trailingMatch) {
        const idx = fixed.length - trailingMatch[1].length;
        fixed = fixed.slice(0, idx) + closingMarks + fixed.slice(idx);
      } else {
        fixed = fixed + closingMarks;
      }
      autoRepaired = true;
      notes.push(`自动补齐缺失的${pair.label}「${pair.close}」×${missing}`);
    } else if (closeCount > openCount) {
      // Gently flag/remove orphan closing quote at very start if unmatched
      let remaining = closeCount - openCount;
      const chars = Array.from(fixed);
      const cleaned: string[] = [];
      let balance = 0;
      for (const ch of chars) {
        if (ch === pair.open) {
          balance++;
          cleaned.push(ch);
        } else if (ch === pair.close) {
          if (balance > 0) {
            balance--;
            cleaned.push(ch);
          } else if (remaining > 0) {
            remaining--;
            autoRepaired = true;
          } else {
            cleaned.push(ch);
          }
        } else {
          cleaned.push(ch);
        }
      }
      fixed = cleaned.join('');
      notes.push(`自动剔除多余的${pair.label}「${pair.close}」`);
    }
  }

  return { text: fixed, autoRepaired, notes };
}

/**
 * Check real character lengths of Red Team output (never trusting model self-reported counts).
 */
const CONCRETE_ORG_ABBR_REGEX = /\b(CATV|C-NCAP|IIHS|NHTSA|EPA|SGS|TUV|TÜV|CATARC|JD\s?Power|MIIT|CAAM|CPCA)\b/gi;

export function inspectRedTeamConstraints(input: {
  fatal_flaws: string[];
  publish_redline: string;
  missing_source_roles: string[];
  neutralized_proposition: string;
}): {
  actual_lengths: {
    fatal_flaws_max: number;
    fatal_flaws_each: number[];
    publish_redline: number;
    total_chars: number;
  };
  format_overflow: boolean;
  stripped_institutions: string[];
} {
  const fatal_flaws_each = input.fatal_flaws.map((f) => Array.from(f.trim()).length);
  const fatal_flaws_max =
    fatal_flaws_each.length > 0 ? Math.max(...fatal_flaws_each) : 0;
  const publish_redline = Array.from(input.publish_redline.trim()).length;
  const total_chars =
    Array.from(input.neutralized_proposition.trim()).length +
    fatal_flaws_each.reduce((a, b) => a + b, 0) +
    publish_redline +
    input.missing_source_roles.reduce((a, b) => a + Array.from(b.trim()).length, 0);

  const format_overflow =
    fatal_flaws_max > 35 ||
    input.fatal_flaws.length > 3 ||
    publish_redline > 60 ||
    input.missing_source_roles.length > 3;

  const stripped_institutions: string[] = [];
  for (const role of input.missing_source_roles) {
    const matches = role.match(CONCRETE_ORG_ABBR_REGEX);
    if (matches) {
      stripped_institutions.push(...matches);
    }
  }

  return {
    actual_lengths: {
      fatal_flaws_max,
      fatal_flaws_each,
      publish_redline,
      total_chars,
    },
    format_overflow,
    stripped_institutions: Array.from(new Set(stripped_institutions)),
  };
}

// ========== Deterministic Numeric & Ratio Cross-Check (0-Token) ==========

type ApproxKind = 'none' | 'round' | 'at_least' | 'near_or_below';

interface ParsedNumericToken {
  raw: string;
  baseValue: number; // number as written (e.g. 38.2 for "38.2万")
  scaledValue: number; // normalized with unit (e.g. 382000 for "38.2万")
  unit: '' | '万' | '亿' | '千';
  isPercent: boolean;
  isMultiplier: boolean;
  isFourPlusDigits: boolean;
  isCalendarYear: boolean;
  decimals: number;
  start: number;
  end: number;
}

const UNIT_MULTIPLIER: Record<ParsedNumericToken['unit'], number> = {
  '': 1,
  千: 1_000,
  万: 10_000,
  亿: 100_000_000,
};

const NUMERIC_TOKEN_REGEX =
  /(?<![a-zA-Z0-9._-])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(万|亿|千)?\s*(%|％|倍)?/g;

function countDecimals(numStr: string): number {
  const dotIdx = numStr.indexOf('.');
  return dotIdx === -1 ? 0 : numStr.length - dotIdx - 1;
}

function extractNumericTokens(text: string): ParsedNumericToken[] {
  const tokens: ParsedNumericToken[] = [];
  NUMERIC_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = NUMERIC_TOKEN_REGEX.exec(text)) !== null) {
    const rawNum = match[1];
    const cleanNum = rawNum.replace(/,/g, '');
    const baseValue = Number(cleanNum);
    if (!Number.isFinite(baseValue)) continue;

    const unit = (match[2] as ParsedNumericToken['unit']) || '';
    const suffix = match[3] || '';
    const isPercent = suffix === '%' || suffix === '％';
    const isMultiplier = suffix === '倍';
    const intPart = cleanNum.split('.')[0];
    const hasCommaGroup = rawNum.includes(',');
    const isFourPlusDigits = hasCommaGroup || intPart.length >= 4;
    const end = match.index + match[0].length;
    const nextChar = text[end] ?? '';
    const isCalendarYear =
      !unit &&
      !isPercent &&
      !isMultiplier &&
      !cleanNum.includes('.') &&
      intPart.length === 4 &&
      baseValue >= 1900 &&
      baseValue <= 2099 &&
      nextChar === '年';

    tokens.push({
      raw: match[0].trim(),
      baseValue,
      scaledValue: baseValue * UNIT_MULTIPLIER[unit],
      unit,
      isPercent,
      isMultiplier,
      isFourPlusDigits,
      isCalendarYear,
      decimals: countDecimals(cleanNum),
      start: match.index,
      end,
    });
  }

  return tokens;
}

function detectApproxKind(text: string, start: number, end: number): ApproxKind {
  const rawPrefix = text.slice(Math.max(0, start - 6), start);
  // Stop prefix window at clause punctuation so earlier words don't bleed into later numbers
  const prefixParts = rawPrefix.split(/[，。；！？,.;!（）()]/);
  const prefix = prefixParts[prefixParts.length - 1] ?? '';

  const rawSuffix = text.slice(end, Math.min(text.length, end + 4));
  const suffixParts = rawSuffix.split(/[，。；！？,.;!（）()]/);
  const suffix = suffixParts[0] ?? '';

  if (/(超过|逾|多于|高于|超|达以上|至少)/.test(prefix) || /^(以上|多|余|出头)/.test(suffix)) {
    return 'at_least';
  }
  if (/(接近|近乎|不足|不到|低于|近)/.test(prefix) || /^(以内|以下)/.test(suffix)) {
    return 'near_or_below';
  }
  if (/(大约|约为|约|大概|将近|将|差不多)/.test(prefix) || /^(左右|上下)/.test(suffix)) {
    return 'round';
  }
  return 'none';
}

function valuesMatch(
  target: number,
  candidate: number,
  decimals: number,
  approx: ApproxKind
): boolean {
  const step = Math.pow(10, -decimals);
  const exactEpsilon = decimals > 0 ? 1e-6 : 1e-9;

  if (Math.abs(target - candidate) <= exactEpsilon) {
    return true;
  }

  if (approx === 'none') {
    // Allow strict half-last-digit rounding ONLY for decimal percentages/ratios (e.g. 52.688% -> 52.7%, 1.3607 -> 1.36)
    // Never allow drift on 4+ digit integers like 16,718 vs 16,781 or transposed decimals like 0.083 vs 0.038.
    return false;
  }

  if (approx === 'round') {
    const tol = Math.max(0.5 * step + 1e-6, Math.abs(candidate) * 0.02);
    return Math.abs(target - candidate) <= tol;
  }

  if (approx === 'at_least') {
    return candidate >= target - 1e-6 && (candidate - target) / Math.max(Math.abs(target), 1) <= 0.5;
  }

  // near_or_below
  return candidate <= target + 1e-6 && (target - candidate) / Math.max(Math.abs(target), 1) <= 0.15;
}

function matchesSingleQuoteToken(
  target: ParsedNumericToken,
  quoteToken: ParsedNumericToken,
  approx: ApproxKind
): boolean {
  // Exact/approximate check on percentage must compare with percentage (or scaled later via ratio)
  if (target.isPercent !== quoteToken.isPercent) {
    return false;
  }

  if (target.unit === quoteToken.unit) {
    return valuesMatch(target.baseValue, quoteToken.baseValue, target.decimals, approx);
  }

  // Cross-unit comparison (e.g. "38万" vs "382,000" or "1.2亿" vs "12000万")
  if (approx === 'none') {
    return Math.abs(target.scaledValue - quoteToken.scaledValue) <= 1e-6;
  }

  const unitScaledStep = Math.pow(10, -target.decimals) * UNIT_MULTIPLIER[target.unit];
  if (approx === 'round') {
    const tol = Math.max(
      0.5 * unitScaledStep + 1e-6,
      Math.abs(quoteToken.scaledValue) * 0.02
    );
    return Math.abs(target.scaledValue - quoteToken.scaledValue) <= tol;
  }
  if (approx === 'at_least') {
    return (
      quoteToken.scaledValue >= target.scaledValue - 1e-6 &&
      (quoteToken.scaledValue - target.scaledValue) / Math.max(Math.abs(target.scaledValue), 1) <= 0.5
    );
  }
  return (
    quoteToken.scaledValue <= target.scaledValue + 1e-6 &&
    (target.scaledValue - quoteToken.scaledValue) / Math.max(Math.abs(target.scaledValue), 1) <= 0.15
  );
}

function matchesDerivedRatio(
  target: ParsedNumericToken,
  quoteTokens: ParsedNumericToken[],
  approx: ApproxKind
): boolean {
  if (!target.isPercent && !target.isMultiplier) return false;
  const numericPool = quoteTokens.filter((q) => !q.isPercent && !q.isCalendarYear && q.scaledValue > 0);
  if (numericPool.length < 2) return false;

  const step = Math.pow(10, -target.decimals);
  // Derived ratios/percentages from division legitimately round to the displayed precision (half-ULP)
  const exactRoundTol = 0.5 * step + 1e-4;

  for (let i = 0; i < numericPool.length; i++) {
    for (let j = 0; j < numericPool.length; j++) {
      if (i === j) continue;
      const num = numericPool[i].scaledValue;
      const den = numericPool[j].scaledValue;
      if (den === 0) continue;

      const candidates = target.isPercent
        ? [(num / den) * 100, ((num - den) / den) * 100]
        : [num / den];

      for (const cand of candidates) {
        if (!Number.isFinite(cand)) continue;
        if (Math.abs(target.baseValue - cand) <= exactRoundTol) {
          return true;
        }
        if (approx !== 'none' && valuesMatch(target.baseValue, cand, target.decimals, approx)) {
          return true;
        }
      }
    }
  }

  return false;
}

export interface NumericGuardrailResult {
  needsReview: boolean;
  flaggedNumbers: string[];
  notes: string[];
}

/**
 * Lightweight, 0-token deterministic numeric cross-check for VERIFIED Left Audit cards.
 * Flags exact percentages, 4+ digit numbers (excluding calendar years like "2026年"),
 * multi-decimal precise figures (e.g. 0.038), and multipliers (e.g. 1.63倍) that do NOT
 * appear in the cited verbatim quotes and have no matching rounded or derived ratio value.
 */
export function checkVerifiedCardNumerics(
  sentenceText: string,
  evidenceList: EvidenceItem[]
): NumericGuardrailResult {
  const validQuotes = evidenceList
    .filter((ev) => ev.guardrail_tier !== 'FAILED_HALLUCINATION' && ev.verbatim_quote.trim().length > 0)
    .map((ev) => ev.verbatim_quote.trim());

  if (validQuotes.length === 0) {
    return { needsReview: false, flaggedNumbers: [], notes: [] };
  }

  const combinedQuotes = validQuotes.join(' ');
  const quoteTokens = extractNumericTokens(combinedQuotes);
  const sentenceTokens = extractNumericTokens(sentenceText);

  const candidates = sentenceTokens.filter((t) => {
    if (t.isCalendarYear) return false;
    return (
      t.isPercent ||
      t.isFourPlusDigits ||
      t.isMultiplier ||
      t.decimals >= 2 ||
      t.unit === '万' ||
      t.unit === '亿'
    );
  });

  const flaggedNumbers: string[] = [];
  const notes: string[] = [];

  for (const target of candidates) {
    const approx = detectApproxKind(sentenceText, target.start, target.end);
    const matchedDirect = quoteTokens.some((qt) =>
      matchesSingleQuoteToken(target, qt, approx)
    );
    if (matchedDirect) continue;

    const matchedRatio = matchesDerivedRatio(target, quoteTokens, approx);
    if (matchedRatio) continue;

    flaggedNumbers.push(target.raw);
    notes.push(
      `稿件数字「${target.raw}」未在引用原文中直接出现，且未匹配到明显约数或比值换算，请人工复核。`
    );
  }

  return {
    needsReview: flaggedNumbers.length > 0,
    flaggedNumbers,
    notes,
  };
}

/**
 * Compute Eval export resolutions summary (backward-compatible with existing telemetry).
 */
export function computeEvalResolutions(
  leftCards: LeftAuditCard[],
  resolutions: Record<string, CardResolution>
): EvalResolutionsSummary {
  const riskCards = leftCards.filter(
    (c) => c.status !== 'VERIFIED' && !c.is_error && c.status !== 'AUDIT_ERROR'
  );
  let accepted_count = 0;
  let stet_count = 0;
  let pending_count = 0;

  for (const card of riskCards) {
    const action = resolutions[card.claim_id]?.action;
    if (action === 'accepted') accepted_count++;
    else if (action === 'stet') stet_count++;
    else pending_count++;
  }

  const decided = accepted_count + stet_count;
  const acceptance_rate =
    decided > 0 ? Number((accepted_count / decided).toFixed(4)) : null;

  return {
    accepted_count,
    stet_count,
    pending_count,
    acceptance_rate,
  };
}
