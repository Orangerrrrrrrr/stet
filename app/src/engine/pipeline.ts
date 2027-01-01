import { estimateCostUsd } from '../adapters/llmClient';
import {
  ApiConfig,
  AuditDomain,
  DemoCase,
  LeftAuditCard,
  QuoteMatchResult,
  RedTeamResult,
  Sentence,
  SourceDoc,
  TelemetryState,
  TokenUsage,
} from '../adapters/types';
import {
  checkVerifiedCardNumerics,
  inspectRedTeamConstraints,
  repairUnclosedPunctuation,
  validateEvidenceList,
} from './guardrails';
import {
  auditSentenceBatch,
  auditSingleSentence,
  buildStableSourcesPrefix,
  groupSentencesIntoBatches,
  resolveAuditGranularity,
} from './leftAudit';
import { buildIsolatedPayload } from './preprocessor';
import { buildTamperedQuoteCard, matchDirectQuotes } from './quoteMatcher';
import { runRedTeamAudit } from './rightRedTeam';
import { routeSentences } from './router';
import { buildSourceIndex, retrieveRelevantSourcesBlock } from './sourceRetriever';

export interface PipelineCallbacks {
  onTelemetry: (telemetry: TelemetryState) => void;
  onSentencesReady: (sentences: Sentence[]) => void;
  onQuoteMatchesReady: (matches: QuoteMatchResult[]) => void;
  onLeftCard: (card: LeftAuditCard) => void;
  onRightCard: (card: RedTeamResult | null) => void;
}

export interface PipelineInput {
  config: ApiConfig;
  sources: SourceDoc[];
  draft: string;
  editorialNote?: string;
  domain?: AuditDomain;
  demoCase?: DemoCase | null;
  signal?: AbortSignal;
}

function createInitialTelemetry(startedAt: number): TelemetryState {
  return {
    status: 'running',
    stage: 'Stage 0 · 确定性分句与语境物理隔离',
    started_at: startedAt,
    total_latency_ms: 0,
    first_card_ms: null,
    total_sentences: 0,
    skipped_sentences: 0,
    skip_ratio_pct: 0,
    checked_evidence_count: 0,
    passed_evidence_count: 0,
    guardrail_pass_rate_pct: 100,
    retried_count: 0,
    auto_repaired_count: 0,
    zero_token_intercepts: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    estimated_cost_usd: 0,
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          window.clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true }
      );
    }
  });
}

function updateGuardrailStats(t: TelemetryState, card: LeftAuditCard): void {
  if (card.retried_once) t.retried_count++;
  if (card.auto_repaired) t.auto_repaired_count++;
  if (card.origin === 'ZERO_TOKEN_QUOTE') t.zero_token_intercepts++;

  for (const ev of card.evidence_list) {
    if (ev.guardrail_tier === 'EMPTY_ALLOWED') continue;
    t.checked_evidence_count++;
    if (ev.guardrail_tier !== 'FAILED_HALLUCINATION') {
      t.passed_evidence_count++;
    }
  }
  t.guardrail_pass_rate_pct =
    t.checked_evidence_count > 0
      ? Math.round((t.passed_evidence_count / t.checked_evidence_count) * 100)
      : 100;
}

function addTokens(
  t: TelemetryState,
  config: ApiConfig,
  usage?: TokenUsage
): void {
  if (!usage) return;
  t.prompt_tokens += usage.prompt_tokens;
  t.completion_tokens += usage.completion_tokens;
  t.estimated_cost_usd = estimateCostUsd(
    config,
    t.prompt_tokens,
    t.completion_tokens
  );
}

/**
 * Concurrency pool limiting active Left Audit requests to `limit` (default 3).
 */
async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

export function hasValidAuditSources(sources: SourceDoc[]): boolean {
  return (
    Array.isArray(sources) &&
    sources.some((s) => typeof s?.content === 'string' && s.content.trim().length > 0)
  );
}

export async function runAuditPipeline(
  input: PipelineInput,
  callbacks: PipelineCallbacks
): Promise<void> {
  const { config, sources, draft, editorialNote, domain, demoCase, signal } = input;
  const startedAt = performance.now();
  const telemetry = createInitialTelemetry(startedAt);
  const emitTelemetry = () => {
    telemetry.total_latency_ms = Math.round(performance.now() - startedAt);
    callbacks.onTelemetry({ ...telemetry });
  };
  const recordFirstCard = () => {
    if (telemetry.first_card_ms === null) {
      telemetry.first_card_ms = Math.round(performance.now() - startedAt);
    }
  };

  if (!hasValidAuditSources(sources)) {
    telemetry.status = 'idle';
    telemetry.stage = '缺少参考资料，已前置拦截（0 Token）';
    emitTelemetry();
    return;
  }

  emitTelemetry();

  // ========== STAGE 0: Deterministic preprocessing & physical isolation ==========
  const isolated = buildIsolatedPayload({ sources, draft, editorialNote });
  // NOTE: editorialNote is physically dropped in `isolated`; never passed downstream!
  let sentences: Sentence[] = isolated.sentences.map((s) => ({
    id: s.id,
    index: s.index,
    text: s.text,
    char_start: s.char_start,
    char_end: s.char_end,
  }));
  const sourceIndex = buildSourceIndex(sources, draft);
  telemetry.retrieval_mode = sourceIndex.retrieval_mode;
  telemetry.audit_granularity = 'SENTENCE';
  telemetry.total_sentences = sentences.length;
  callbacks.onSentencesReady(sentences);
  emitTelemetry();

  if (sentences.length === 0) {
    telemetry.status = 'done';
    telemetry.stage = '未检测到可审校句子';
    emitTelemetry();
    return;
  }

  // ========== STAGE 1A: 0-Token Direct Quote Code Verification ==========
  telemetry.stage = 'Stage 1 · 0-Token 直接引语硬比对';
  emitTelemetry();

  const quoteMatches = matchDirectQuotes(sentences, sources);
  callbacks.onQuoteMatchesReady(quoteMatches);

  const tamperedBySentence = new Map<string, QuoteMatchResult>();
  for (const qm of quoteMatches) {
    if (qm.status === 'DIRECT_QUOTE_TAMPERED') {
      tamperedBySentence.set(qm.sentence_id, qm);
    }
  }

  // Immediately emit 0-Token tampered cards at 0ms latency!
  for (const sentence of sentences) {
    const tampered = tamperedBySentence.get(sentence.id);
    if (tampered) {
      const card = buildTamperedQuoteCard(tampered, sentence, sources);
      updateGuardrailStats(telemetry, card);
      recordFirstCard();
      callbacks.onLeftCard(card);
      emitTelemetry();
    }
  }

  // ========== DEMO MODE: Authentic replay using REAL deterministic engine ==========
  if (config.mode === 'demo' && demoCase) {
    telemetry.stage = 'Stage 1 · 演示句级路由省流中…';
    emitTelemetry();
    await delay(460, signal);

    sentences = sentences.map((s) => {
      const hit = demoCase.mock_routing.find((r) =>
        s.text.includes(r.match_substring)
      );
      if (hit) {
        return { ...s, route: hit.label, route_reason: hit.reason };
      }
      return {
        ...s,
        route: 'FACT_DATA' as const,
        route_reason: '默认纳入事实核查',
      };
    });
    telemetry.skipped_sentences = sentences.filter(
      (s) => s.route === 'SKIP_RHETORIC'
    ).length;
    telemetry.skip_ratio_pct = Math.round(
      (telemetry.skipped_sentences / Math.max(sentences.length, 1)) * 100
    );
    callbacks.onSentencesReady(sentences);
    telemetry.stage = 'Stage 2 · 双轨并发审校与双层子串校验中…';
    emitTelemetry();

    // Stream mock left audits through REAL guardrails.ts verification & quote-closure repair
    let cardSeq = 1;
    const leftTasks = demoCase.mock_left_audits.map(async (mockAudit) => {
      await delay(mockAudit.delay_ms, signal);
      const target = sentences.find((s) =>
        s.text.includes(mockAudit.match_substring)
      );
      if (!target) return;

      // Run REAL two-tier substring verification!
      const validated = validateEvidenceList(mockAudit.evidence_list, sources);
      const simulatedRawFix = mockAudit.simulate_unclosed_quote && mockAudit.suggested_fix
        ? mockAudit.suggested_fix.replace(/”([^”]*)$/, '$1')
        : mockAudit.suggested_fix;
      const repaired = repairUnclosedPunctuation(simulatedRawFix);

      const retriedOnce = Boolean(mockAudit.simulate_retry_hallucination);
      const guardrailStatus: LeftAuditCard['quote_guardrail_status'] =
        validated.allPassed
          ? retriedOnce
            ? 'RETRIED_PASSED'
            : 'PASSED'
          : 'FAILED_HALLUCINATION';
      const numericCheck =
        mockAudit.status === 'VERIFIED'
          ? checkVerifiedCardNumerics(target.text, validated.items)
          : null;

      const card: LeftAuditCard = {
        claim_id: `C${String(cardSeq++).padStart(2, '0')}`,
        sentence_id: target.id,
        sentence_index: target.index,
        sentence_text: target.text,
        origin: 'LEFT_AUDIT',
        status: mockAudit.status,
        evidence_list: validated.items,
        error_reason: mockAudit.error_reason,
        suggested_fix: mockAudit.suggested_fix === null ? null : repaired.text,
        quote_guardrail_status: guardrailStatus,
        auto_repaired: repaired.autoRepaired,
        repaired_notes: repaired.notes,
        retried_once: retriedOnce,
        numeric_review_needed: numericCheck?.needsReview || undefined,
        numeric_review_notes: numericCheck?.needsReview ? numericCheck.notes : undefined,
        latency_ms: mockAudit.delay_ms,
        tokens: { prompt_tokens: 0, completion_tokens: 0 },
        case_tag: mockAudit.case_tag,
      };
      updateGuardrailStats(telemetry, card);
      recordFirstCard();
      callbacks.onLeftCard(card);
      emitTelemetry();
    });

    const rightTask = (async () => {
      if (!demoCase.mock_red_team) return;
      await delay(demoCase.mock_red_team.delay_ms, signal);
      const rt = demoCase.mock_red_team;
      const targetIds = sentences
        .filter((s) => rt.target_substrings.some((sub) => s.text.includes(sub)))
        .map((s) => s.id);

      const inspected = inspectRedTeamConstraints({
        neutralized_proposition: rt.neutralized_proposition,
        fatal_flaws: rt.fatal_flaws,
        missing_source_roles: rt.missing_source_roles,
        publish_redline: rt.publish_redline,
      });

      const redTeamCard: RedTeamResult = {
        card_id: 'RT01',
        target_sentence_ids: targetIds,
        neutralized_proposition: rt.neutralized_proposition,
        defect_tags: rt.defect_tags,
        fatal_flaws: rt.fatal_flaws,
        missing_source_roles: rt.missing_source_roles,
        publish_redline: rt.publish_redline,
        actual_lengths: inspected.actual_lengths,
        format_overflow: inspected.format_overflow,
        stripped_institutions: inspected.stripped_institutions,
        latency_ms: rt.delay_ms,
        tokens: { prompt_tokens: 0, completion_tokens: 0 },
        case_tag: rt.case_tag,
      };
      recordFirstCard();
      callbacks.onRightCard(redTeamCard);
      emitTelemetry();
    })();

    await Promise.all([...leftTasks, rightTask]);

    telemetry.status = 'done';
    telemetry.stage = '审校完成 · 演示回放（0 Token）';
    emitTelemetry();
    return;
  }

  // ========== REAL LLM MODE (OpenAI-compatible / Gemini native) ==========
  telemetry.stage = 'Stage 1 · 轻量路由模型分诊中…';
  emitTelemetry();

  const routeResult = await routeSentences(config, sentences, signal, domain);
  sentences = routeResult.sentences;
  telemetry.skipped_sentences = routeResult.skippedCount;
  telemetry.skip_ratio_pct = routeResult.skipRatioPct;
  addTokens(telemetry, config, routeResult.usage);
  callbacks.onSentencesReady(sentences);
  emitTelemetry();

  // Filter left-track candidates: FACT_DATA / ATTRIBUTION, skipping already caught tampered quotes
  const leftCandidates = sentences.filter(
    (s) =>
      (s.route === 'FACT_DATA' || s.route === 'ATTRIBUTION') &&
      !tamperedBySentence.has(s.id)
  );
  // Also include sentences with QUOTE_NOT_FOUND even if router labeled differently
  const notFoundIds = new Set(
    quoteMatches
      .filter((q) => q.status === 'QUOTE_NOT_FOUND')
      .map((q) => q.sentence_id)
  );
  for (const s of sentences) {
    if (
      notFoundIds.has(s.id) &&
      !tamperedBySentence.has(s.id) &&
      !leftCandidates.some((c) => c.id === s.id)
    ) {
      leftCandidates.push(s);
    }
  }
  const argumentSentences = sentences.filter((s) => s.route === 'ARGUMENT');

  // Determine adaptive audit granularity (sentence-level vs paragraph-batch for long papers)
  const auditGranularity = resolveAuditGranularity(leftCandidates.length);
  telemetry.audit_granularity = auditGranularity;

  // Build deterministic sources prefix ONCE for FULL_CLOSED_BOOK Prefix Caching.
  const cachedSourcesPrefix =
    sourceIndex.retrieval_mode === 'FULL_CLOSED_BOOK'
      ? buildStableSourcesPrefix(sources)
      : '';

  const modeLabel =
    sourceIndex.retrieval_mode === 'ADAPTIVE_RAG' ? '自适应检索' : '全量闭卷';
  const granLabel =
    auditGranularity === 'PARAGRAPH_BATCH' ? '自然段批审' : '逐句核查';

  telemetry.stage = `Stage 2 · 双轨并发审校中（${modeLabel} · ${granLabel} · 左轨 ${leftCandidates.length} 句 / 右轨 ${argumentSentences.length} 句）`;
  emitTelemetry();

  let failedLeftCount = 0;
  let redTeamFailed = false;

  const isAbort = (err: unknown): boolean =>
    Boolean(signal?.aborted) ||
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError');

  const emitErrorCard = (
    sentence: Sentence,
    claimId: string,
    message: string,
    latencyMs: number
  ) => {
    failedLeftCount++;
    const errorCard: LeftAuditCard = {
      claim_id: claimId,
      sentence_id: sentence.id,
      sentence_index: sentence.index,
      sentence_text: sentence.text,
      origin: 'LEFT_AUDIT',
      status: 'AUDIT_ERROR',
      evidence_list: [],
      error_reason: message,
      suggested_fix: null,
      quote_guardrail_status: 'PASSED',
      auto_repaired: false,
      retried_once: false,
      latency_ms: latencyMs,
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      is_error: true,
      error_message: message,
    };
    recordFirstCard();
    callbacks.onLeftCard(errorCard);
    emitTelemetry();
  };

  let leftPromise: Promise<void>;

  if (auditGranularity === 'PARAGRAPH_BATCH') {
    const claimIdBySentence = new Map<string, string>();
    leftCandidates.forEach((s, idx) => {
      claimIdBySentence.set(s.id, `C${String(idx + 1).padStart(2, '0')}`);
    });
    const batches = groupSentencesIntoBatches(leftCandidates, draft);

    leftPromise = runWithConcurrency(batches, 3, async (batch) => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const batchStart = performance.now();
      const batchClaimIds = batch.map(
        (s) => claimIdBySentence.get(s.id) ?? `C${String(s.index).padStart(2, '0')}`
      );
      try {
        const sourcesBlock =
          sourceIndex.retrieval_mode === 'ADAPTIVE_RAG'
            ? retrieveRelevantSourcesBlock(
                batch.map((s) => s.text).join('\n'),
                sourceIndex,
                { topK: 10, maxTotalChars: 5500, maxPerCitedSource: 3 }
              ).block
            : cachedSourcesPrefix;

        const batchRes = await auditSentenceBatch({
          config,
          sentences: batch,
          claimIds: batchClaimIds,
          sources,
          sourcesBlock,
          domain,
          signal,
        });
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        addTokens(telemetry, config, batchRes.usage);
        for (const card of batchRes.cards) {
          if (card.is_error || card.status === 'AUDIT_ERROR') {
            failedLeftCount++;
          } else {
            updateGuardrailStats(telemetry, card);
          }
          recordFirstCard();
          callbacks.onLeftCard(card);
        }
        emitTelemetry();
      } catch (err) {
        if (isAbort(err)) throw err;
        const message = err instanceof Error ? err.message : String(err);
        const latencyMs = Math.round(performance.now() - batchStart);
        batch.forEach((s, bIdx) => {
          emitErrorCard(s, batchClaimIds[bIdx], message, latencyMs);
        });
      }
    });
  } else {
    leftPromise = runWithConcurrency(leftCandidates, 3, async (sentence, idx) => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const claimId = `C${String(idx + 1).padStart(2, '0')}`;
      const cardStart = performance.now();
      try {
        const sourcesBlockOverride =
          sourceIndex.retrieval_mode === 'ADAPTIVE_RAG'
            ? retrieveRelevantSourcesBlock(sentence.text, sourceIndex, {
                topK: 8,
                maxTotalChars: 4800,
                maxPerCitedSource: 3,
              }).block
            : undefined;

        const card = await auditSingleSentence({
          config,
          sentence,
          sources,
          claimId,
          domain,
          cachedSourcesPrefix,
          sourcesBlockOverride,
          signal,
        });
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        addTokens(telemetry, config, card.tokens);
        updateGuardrailStats(telemetry, card);
        recordFirstCard();
        callbacks.onLeftCard(card);
        emitTelemetry();
      } catch (err) {
        if (isAbort(err)) throw err;
        const message = err instanceof Error ? err.message : String(err);
        emitErrorCard(
          sentence,
          claimId,
          message,
          Math.round(performance.now() - cardStart)
        );
      }
    });
  }

  const rightPromise = (async () => {
    if (argumentSentences.length === 0) {
      callbacks.onRightCard(null);
      return;
    }
    const rtStart = performance.now();
    try {
      const redTeam = await runRedTeamAudit({
        config,
        argumentSentences,
        sources,
        domain,
        sourceIndex,
        signal,
      });
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (redTeam) {
        addTokens(telemetry, config, redTeam.tokens);
        recordFirstCard();
      }
      callbacks.onRightCard(redTeam);
      emitTelemetry();
    } catch (err) {
      if (isAbort(err)) throw err;
      redTeamFailed = true;
      const message = err instanceof Error ? err.message : String(err);
      const degradedCard: RedTeamResult = {
        card_id: 'RT01',
        target_sentence_ids: argumentSentences.map((s) => s.id),
        neutralized_proposition: '',
        defect_tags: [],
        fatal_flaws: [],
        missing_source_roles: [],
        publish_redline: '',
        actual_lengths: {
          fatal_flaws_max: 0,
          fatal_flaws_each: [],
          publish_redline: 0,
          total_chars: 0,
        },
        format_overflow: false,
        latency_ms: Math.round(performance.now() - rtStart),
        tokens: { prompt_tokens: 0, completion_tokens: 0 },
        is_error: true,
        error_message: message,
      };
      recordFirstCard();
      callbacks.onRightCard(degradedCard);
      emitTelemetry();
    }
  })();

  await Promise.all([leftPromise, rightPromise]);

  telemetry.status = 'done';
  if (failedLeftCount > 0 || redTeamFailed) {
    const parts: string[] = [];
    if (failedLeftCount > 0) parts.push(`${failedLeftCount} 句左轨失败`);
    if (redTeamFailed) parts.push('红队失败');
    telemetry.stage = `审校完成 · 含局部异常（${parts.join('、')}，可单卡重试）`;
  } else {
    telemetry.stage = '审校完成 · 全部硬校验已执行';
  }
  emitTelemetry();
}
