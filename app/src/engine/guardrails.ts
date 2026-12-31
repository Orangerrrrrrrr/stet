import { EvidenceItem, GuardrailTier, SourceDoc } from '../adapters/types';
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
