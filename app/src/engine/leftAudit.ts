import {
  callLLMJson,
  LEFT_AUDIT_BATCH_RESPONSE_SCHEMA,
  LEFT_AUDIT_RESPONSE_SCHEMA,
} from '../adapters/llmClient';
import {
  ApiConfig,
  AuditDomain,
  AuditGranularity,
  LeftAuditCard,
  LeftAuditStatus,
  Sentence,
  SourceDoc,
  TokenUsage,
} from '../adapters/types';
import { getDomainProfile } from './domainProfiles';
import {
  checkVerifiedCardNumerics,
  repairUnclosedPunctuation,
  validateEvidenceList,
} from './guardrails';

export const NUMERIC_VERIFICATION_RULES = `数字与算术硬性核验规则：
- 逐位比对：核对原文与稿件中的数字时必须逐位比对（严防 16,718 vs 16,781、0.083 vs 0.038 这类邻位换位或小数位错移），任何一位不符即判 DETAIL_DRIFT。
- 派生值心算验算：遇到稿件中的比值、占比、增幅、增速、倍数等派生数值，必须先从原文提取对应分子/分母或基期/现期并心算验算；差值明显偏离（如 2780/2043=1.36 写成 1.63，9.8/18.6=52.7% 写成 60.2%）直接判为 DETAIL_DRIFT（事实冲突），并在 error_reason 中写明验算过程。
- 约数容差：若稿件明确使用「约 / 近 / 大约 / 超过 / 不足 / 逾」等约数措辞且四舍五入误差在合理范围内（如 38.2万 写为 约38万、52.7% 写为 约53%），不判为冲突，应判 VERIFIED。`;

export const LEFT_AUDIT_SYSTEM_PROMPT = `你是一名克制、精准的深度报道事实核查编辑。严格以【原始资料列表】为唯一事实基准，核查【待审句子】是否存在事实失真、信源越界或过度推断。

铁律：
1. 绝对闭卷：严禁使用背景常识脑补原始资料未提及的任何细节（赛事等级、技术机制、机构头衔等）。
2. 禁止洁癖式挑刺：新闻导语允许合理压缩、信息取舍和等价换算。只要未造成事实歪曲、范围扩大、方向颠倒或无中生有，必须判 VERIFIED。
3. 多信源冲突红线：若多份原始资料存在相互矛盾的表述（如官方声明 vs 员工举证），草稿仅采信单方写成客观定论，或把外媒匿名传闻升级为官方证实，必须判 ATTRIBUTION_ERROR，并在 evidence_list 中同时摘录冲突双方的原句。
4. 证据红线：evidence_list 中每条对象的 verbatim_quote 必须 100% 逐字逐标点复制自对应 source_id 原始资料的连续原句，严禁插入“另据”等过渡词或改动引号；无依据时传空数组 []。
5. 最小修改红线：suggested_fix 必须在待审句子的原有句式上做最小外科手术修改，严禁整段复读原始资料；若为 VERIFIED 则传 null。

${NUMERIC_VERIFICATION_RULES}

严格输出如下 JSON，不要输出任何 Markdown 之外的多余说明：
{
  "claim_id": "string",
  "status": "VERIFIED | DETAIL_DRIFT | ATTRIBUTION_ERROR | OVERCLAIM | UNSUPPORTED",
  "evidence_list": [
    {
      "source_id": "string",
      "verbatim_quote": "string (100%逐字复制连续原句)"
    }
  ],
  "error_reason": "string (不超过2句话，VERIFIED时为空字符串)",
  "suggested_fix": "string | null (基于原句式的最小改动，VERIFIED时为null)"
}`;

interface RawLeftAuditOutput {
  claim_id?: string;
  status?: LeftAuditStatus;
  evidence_list?: Array<{ source_id: string; verbatim_quote: string }>;
  error_reason?: string;
  suggested_fix?: string | null;
}

const VALID_STATUSES = new Set<LeftAuditStatus>([
  'VERIFIED',
  'DETAIL_DRIFT',
  'ATTRIBUTION_ERROR',
  'OVERCLAIM',
  'UNSUPPORTED',
]);

function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    prompt_tokens: a.prompt_tokens + b.prompt_tokens,
    completion_tokens: a.completion_tokens + b.completion_tokens,
  };
}

export const LARGE_SOURCE_WARN_CHARS = 25000;
export const PARAGRAPH_BATCH_THRESHOLD_SENTENCES = 35;
export const MAX_BATCH_SENTENCES = 4;
export const MAX_BATCH_CHARS = 550;

export function resolveAuditGranularity(candidateCount: number): AuditGranularity {
  return candidateCount > PARAGRAPH_BATCH_THRESHOLD_SENTENCES
    ? 'PARAGRAPH_BATCH'
    : 'SENTENCE';
}

export function groupSentencesIntoBatches(
  sentences: Sentence[],
  draftText = ''
): Sentence[][] {
  const ordered = [...sentences].sort((a, b) => a.index - b.index);
  const batches: Sentence[][] = [];
  let current: Sentence[] = [];
  let currentChars = 0;

  for (const s of ordered) {
    const prev = current[current.length - 1];
    // Start a new batch if paragraph break exists between previous and current sentence
    const crossedParagraph =
      prev && draftText
        ? draftText.slice(prev.char_end, s.char_start).includes('\n')
        : false;
    const wouldExceedCount = current.length >= MAX_BATCH_SENTENCES;
    const wouldExceedChars =
      current.length > 0 && currentChars + s.text.length > MAX_BATCH_CHARS;

    if (current.length > 0 && (crossedParagraph || wouldExceedCount || wouldExceedChars)) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }

    current.push(s);
    currentChars += s.text.length;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export function buildLeftAuditBatchSystemPrompt(domain?: AuditDomain): string {
  const profile = getDomainProfile(domain);
  const focusBlock = profile.leftAuditFocus
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');
  const negativeBlock = profile.leftNegativeConstraints
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');

  return `你是一名克制、精准的【${profile.label}】事实与证据核查编辑。严格以【原始资料】为唯一事实基准，逐句核查【待审句子批次】中的每一句是否存在事实失真、信源越界或过度推断。

绝对闭卷原则：
- 严禁使用背景常识脑补原始资料未提及的任何细节。

本领域（${profile.label}）核心核查焦点：
${focusBlock}

本领域负向约束（防误报）：
${negativeBlock}

批审硬性铁律：
1. 严禁漏检任何一句，results 数组必须为批次中的每一个 sentence_id 输出且仅输出一条结果。
2. evidence_list 中每条对象的 verbatim_quote 必须 100% 逐字逐标点复制自对应 source_id 原文片段的连续原句，严禁改动或跨段拼接；无依据时传 []。
3. suggested_fix 必须在原句句式上做最小改动；若为 VERIFIED 则传 null。

${NUMERIC_VERIFICATION_RULES}

严格输出如下 JSON：
{
  "results": [
    {
      "sentence_id": "S01",
      "status": "VERIFIED | DETAIL_DRIFT | ATTRIBUTION_ERROR | OVERCLAIM | UNSUPPORTED",
      "evidence_list": [{ "source_id": "string", "verbatim_quote": "string" }],
      "error_reason": "string (<=2句，VERIFIED时为空字符串)",
      "suggested_fix": "string | null"
    }
  ]
}`;
}

interface RawBatchOutput {
  results?: Array<{
    sentence_id?: string;
    status?: LeftAuditStatus;
    evidence_list?: Array<{ source_id: string; verbatim_quote: string }>;
    error_reason?: string;
    suggested_fix?: string | null;
  }>;
}

/**
 * Audit a batch of adjacent sentences (up to 4 sentences / <=550 chars) in a single call,
 * then run full deterministic guardrails against FULL SourceDoc.content for each sentence.
 * Missing sentences in the model output are converted into retryable AUDIT_ERROR cards.
 */
export async function auditSentenceBatch(params: {
  config: ApiConfig;
  sentences: Sentence[];
  claimIds: string[];
  sources: SourceDoc[];
  sourcesBlock: string;
  domain?: AuditDomain;
  signal?: AbortSignal;
}): Promise<{ cards: LeftAuditCard[]; usage: TokenUsage; latency_ms: number }> {
  const { config, sentences, claimIds, sources, sourcesBlock, domain, signal } = params;
  const start = performance.now();
  const systemPrompt = buildLeftAuditBatchSystemPrompt(domain);

  const sentenceListBlock = sentences
    .map((s) => `[${s.id}] ${s.text}`)
    .join('\n');

  const userPrompt = `${sourcesBlock}

【待审句子批次】（共 ${sentences.length} 句，请逐句返回结果）
${sentenceListBlock}

请按系统提示要求返回包含所有 sentence_id 的严格 JSON。`;

  const response = await callLLMJson<RawBatchOutput>({
    config,
    tier: 'audit',
    systemPrompt,
    userPrompt,
    temperature: 0.1,
    responseSchema: LEFT_AUDIT_BATCH_RESPONSE_SCHEMA,
    signal,
  });

  const elapsed = Math.round(performance.now() - start);
  const rawList = Array.isArray(response.data?.results) ? response.data.results : [];
  const bySentenceId = new Map<string, (typeof rawList)[number]>();
  for (const item of rawList) {
    if (item?.sentence_id) {
      bySentenceId.set(item.sentence_id, item);
    }
  }

  const perCardUsage: TokenUsage = {
    prompt_tokens: Math.round(response.usage.prompt_tokens / Math.max(sentences.length, 1)),
    completion_tokens: Math.round(response.usage.completion_tokens / Math.max(sentences.length, 1)),
  };

  const cards: LeftAuditCard[] = sentences.map((sentence, idx) => {
    const claimId = claimIds[idx] ?? `C${String(sentence.index).padStart(2, '0')}`;
    const raw = bySentenceId.get(sentence.id);
    if (!raw) {
      const msg = '批审结果漏返该句，可点击「重试本句」单独核查。';
      return {
        claim_id: claimId,
        sentence_id: sentence.id,
        sentence_index: sentence.index,
        sentence_text: sentence.text,
        origin: 'LEFT_AUDIT',
        status: 'AUDIT_ERROR',
        evidence_list: [],
        error_reason: msg,
        suggested_fix: null,
        quote_guardrail_status: 'PASSED',
        auto_repaired: false,
        retried_once: false,
        latency_ms: elapsed,
        tokens: { prompt_tokens: 0, completion_tokens: 0 },
        is_error: true,
        error_message: msg,
      };
    }

    const rawEvidence = Array.isArray(raw.evidence_list) ? raw.evidence_list : [];
    const validation = validateEvidenceList(rawEvidence, sources);
    const status: LeftAuditStatus =
      raw.status && VALID_STATUSES.has(raw.status) ? raw.status : 'UNSUPPORTED';
    const rawSuggestedFix = status === 'VERIFIED' ? null : raw.suggested_fix ?? null;
    const repairResult = repairUnclosedPunctuation(rawSuggestedFix);
    const numericCheck =
      status === 'VERIFIED'
        ? checkVerifiedCardNumerics(sentence.text, validation.items)
        : null;

    return {
      claim_id: claimId,
      sentence_id: sentence.id,
      sentence_index: sentence.index,
      sentence_text: sentence.text,
      origin: 'LEFT_AUDIT',
      status,
      evidence_list: validation.items,
      error_reason: status === 'VERIFIED' ? '' : raw.error_reason?.trim() ?? '',
      suggested_fix: rawSuggestedFix === null ? null : repairResult.text,
      quote_guardrail_status: validation.allPassed ? 'PASSED' : 'FAILED_HALLUCINATION',
      auto_repaired: repairResult.autoRepaired,
      repaired_notes: repairResult.notes,
      retried_once: false,
      numeric_review_needed: numericCheck?.needsReview || undefined,
      numeric_review_notes: numericCheck?.needsReview ? numericCheck.notes : undefined,
      latency_ms: elapsed,
      tokens: perCardUsage,
    };
  });

  return {
    cards,
    usage: response.usage,
    latency_ms: elapsed,
  };
}

/**
 * Build a deterministic, byte-stable sources prefix placed at the very start of
 * userPrompt so DeepSeek / Gemini automatic Prefix Caching hits across all sentences.
 */
export function buildStableSourcesPrefix(sources: SourceDoc[]): string {
  const ordered = [...sources].sort((a, b) =>
    a.source_id.localeCompare(b.source_id)
  );
  const sourceBlock = ordered
    .map((s) => `【${s.source_id}：${s.title}】\n${s.content}`)
    .join('\n\n');
  return `【原始资料列表】\n${sourceBlock}`;
}

export function getTotalSourceChars(sources: SourceDoc[]): number {
  return sources.reduce((sum, s) => sum + s.content.length, 0);
}

/**
 * Audit a single sentence against all source documents (closed-book),
 * then enforce two-tier verbatim substring guardrails with 1 silent retry on failure.
 */
export function buildLeftAuditSystemPrompt(domain?: AuditDomain): string {
  const profile = getDomainProfile(domain);
  const focusBlock = profile.leftAuditFocus
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');
  const negativeBlock = profile.leftNegativeConstraints
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');

  return `你是一名克制、精准的【${profile.label}】事实与证据核查编辑。严格以【原始资料列表】为唯一事实基准，核查【待审句子】是否存在事实失真、信源越界或过度推断。

绝对闭卷原则：
- 严禁使用背景常识脑补原始资料未提及的任何细节（赛事等级、技术机制、机构头衔、文献结论等）。

本领域（${profile.label}）核心核查焦点：
${focusBlock}

本领域负向约束（防误报）：
${negativeBlock}

证据与最小修改铁律：
1. evidence_list 中每条对象的 verbatim_quote 必须 100% 逐字逐标点复制自对应 source_id 原始资料的连续原句，严禁插入过渡词或改动引号；无依据时传空数组 []。
2. suggested_fix 必须在待审句子的原有句式上做最小外科手术修改，严禁整段复读原始资料；若为 VERIFIED 则传 null。

${NUMERIC_VERIFICATION_RULES}

严格输出如下 JSON，不要输出任何 Markdown 之外的多余说明：
{
  "claim_id": "string",
  "status": "VERIFIED | DETAIL_DRIFT | ATTRIBUTION_ERROR | OVERCLAIM | UNSUPPORTED",
  "evidence_list": [
    {
      "source_id": "string",
      "verbatim_quote": "string (100%逐字复制连续原句)"
    }
  ],
  "error_reason": "string (不超过2句话，VERIFIED时为空字符串)",
  "suggested_fix": "string | null (基于原句式的最小改动，VERIFIED时为null)"
}`;
}

export async function auditSingleSentence(params: {
  config: ApiConfig;
  sentence: Sentence;
  sources: SourceDoc[];
  claimId: string;
  domain?: AuditDomain;
  cachedSourcesPrefix?: string;
  sourcesBlockOverride?: string;
  signal?: AbortSignal;
}): Promise<LeftAuditCard> {
  const {
    config,
    sentence,
    sources,
    claimId,
    domain,
    cachedSourcesPrefix,
    sourcesBlockOverride,
    signal,
  } = params;
  const start = performance.now();

  const systemPrompt = buildLeftAuditSystemPrompt(domain);
  const stablePrefix =
    sourcesBlockOverride ?? cachedSourcesPrefix ?? buildStableSourcesPrefix(sources);

  const userPrompt = `${stablePrefix}

【待审句子】（claim_id=${claimId}）
${sentence.text}

请按系统提示要求返回严格 JSON。`;

  const firstRes = await callLLMJson<RawLeftAuditOutput>({
    config,
    tier: 'audit',
    systemPrompt,
    userPrompt,
    temperature: 0.1,
    responseSchema: LEFT_AUDIT_RESPONSE_SCHEMA,
    signal,
  });

  let totalUsage: TokenUsage = firstRes.usage;
  let raw = firstRes.data ?? {};
  let rawEvidence = Array.isArray(raw.evidence_list) ? raw.evidence_list : [];

  let validation = validateEvidenceList(rawEvidence, sources);
  let retriedOnce = false;
  let guardrailStatus: LeftAuditCard['quote_guardrail_status'] = 'PASSED';

  // Silent 1-time retry if any verbatim_quote fails Tier 1 & Tier 2 substring verification
  if (!validation.allPassed) {
    retriedOnce = true;
    const failedSummary = validation.failedItems
      .map(
        (f) =>
          `- source_id="${f.source_id}", 不匹配的摘录="${f.verbatim_quote}"`
      )
      .join('\n');

    const retryPrompt = `${userPrompt}

【系统硬校验告警】
你上一次返回的以下 evidence_list 条目未能通过逐字子串比对，请回到【原始资料列表】重新逐字逐标点精确复制原句（严禁删改字词、严禁跨段拼接、严禁插入过渡词）；如果原始资料中根本没有对应句子，请将该条移除或返回空数组 []：
${failedSummary}

请修正后重新输出完整合法 JSON。`;

    try {
      const retryRes = await callLLMJson<RawLeftAuditOutput>({
        config,
        tier: 'audit',
        systemPrompt,
        userPrompt: retryPrompt,
        temperature: 0.0,
        responseSchema: LEFT_AUDIT_RESPONSE_SCHEMA,
        signal,
      });
      totalUsage = addUsage(totalUsage, retryRes.usage);
      const retryRaw = retryRes.data ?? {};
      const retryEvidence = Array.isArray(retryRaw.evidence_list)
        ? retryRaw.evidence_list
        : [];
      const retryValidation = validateEvidenceList(retryEvidence, sources);

      raw = {
        ...raw,
        ...retryRaw,
        evidence_list: retryEvidence,
      };
      validation = retryValidation;

      if (retryValidation.allPassed) {
        validation.items = validation.items.map((item) =>
          item.guardrail_tier === 'TIER1_EXACT' ||
          item.guardrail_tier === 'TIER2_NORMALIZED'
            ? { ...item, guardrail_tier: 'RETRIED_FIXED' }
            : item
        );
        guardrailStatus = 'RETRIED_PASSED';
      } else {
        guardrailStatus = 'FAILED_HALLUCINATION';
      }
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }
      guardrailStatus = 'FAILED_HALLUCINATION';
    }
  }

  const status: LeftAuditStatus =
    raw.status && VALID_STATUSES.has(raw.status) ? raw.status : 'UNSUPPORTED';

  const rawSuggestedFix =
    status === 'VERIFIED' ? null : raw.suggested_fix ?? null;
  const repairResult = repairUnclosedPunctuation(rawSuggestedFix);
  const numericCheck =
    status === 'VERIFIED'
      ? checkVerifiedCardNumerics(sentence.text, validation.items)
      : null;

  return {
    claim_id: raw.claim_id || claimId,
    sentence_id: sentence.id,
    sentence_index: sentence.index,
    sentence_text: sentence.text,
    origin: 'LEFT_AUDIT',
    status,
    evidence_list: validation.items,
    error_reason: status === 'VERIFIED' ? '' : raw.error_reason?.trim() ?? '',
    suggested_fix: rawSuggestedFix === null ? null : repairResult.text,
    quote_guardrail_status: guardrailStatus,
    auto_repaired: repairResult.autoRepaired,
    repaired_notes: repairResult.notes,
    retried_once: retriedOnce,
    numeric_review_needed: numericCheck?.needsReview || undefined,
    numeric_review_notes: numericCheck?.needsReview ? numericCheck.notes : undefined,
    latency_ms: Math.round(performance.now() - start),
    tokens: totalUsage,
  };
}
