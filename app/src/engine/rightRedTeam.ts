import { buildRightRedTeamResponseSchema, callLLMJson } from '../adapters/llmClient';
import {
  ApiConfig,
  AuditDomain,
  DefectTag,
  RedTeamFlawItem,
  RedTeamFlawSeverity,
  RedTeamResult,
  Sentence,
  SourceDoc,
} from '../adapters/types';
import { DEFECT_TAG_LABELS, getDomainProfile } from './domainProfiles';
import { inspectRedTeamConstraints } from './guardrails';
import { retrieveRelevantSourcesBlock, SourceIndex } from './sourceRetriever';

export const RIGHT_RED_TEAM_SYSTEM_PROMPT = `你是一名冷峻、客观的资深深度报道审稿总编。对记者稿件中的核心论点进行匿名逻辑与视角压力测试，输出将直接渲染为前端窄幅结构化卡片。

硬性约束：
1. 禁止寒暄、禁止表扬、禁止末尾追问，严格只返回 JSON。
2. 先剥离修辞还原为冷冰冰的 neutralized_proposition，再直击最致命的漏洞。
3. 严禁专业幻觉：missing_source_roles 只能写信源角色类别（如“独立第三方检测机构”“极端工况实测车主”），严禁举例任何具体机构名称或英文缩写。
4. 每条 fatal_flaws 严格控制在 35 字以内，最多 3 条；publish_redline 控制在 60 字以内。

严格输出如下 JSON：
{
  "neutralized_proposition": "string (1句话剥离修辞的核心主张)",
  "defect_tags": ["SINGLE_SOURCE_BIAS" | "LOGIC_LEAP" | "LOADED_FRAMING" | "MISSING_COUNTER_EVIDENCE" | "UNVERIFIED_PREMISE"],
  "fatal_flaws": ["string (每条<=35字，最多3条)"],
  "missing_source_roles": ["string (仅角色类别，严禁具体机构名，最多3项)"],
  "publish_redline": "string (1句话二选一发刊红线：补齐某类证据或措辞降级)"
}`;

interface RawRedTeamOutput {
  neutralized_proposition?: string;
  defect_tags?: DefectTag[];
  fatal_flaws?: string[];
  flaw_items?: Array<{ text?: string; severity?: string }>;
  missing_source_roles?: string[];
  publish_redline?: string;
}

const VALID_DEFECT_TAGS = new Set<DefectTag>(
  Object.keys(DEFECT_TAG_LABELS) as DefectTag[]
);

export function buildRightRedTeamSystemPrompt(domain?: AuditDomain): string {
  const profile = getDomainProfile(domain);
  const tagEnumStr = profile.defectTags.map((t) => `"${t}"`).join(' | ');
  const checklistBlock = profile.rightRedTeamChecklist
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');
  const negativeBlock = profile.rightNegativeConstraints
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');

  return `你是一名冷峻、客观的【${profile.label}】资深审稿总编。对稿件中的核心论点进行匿名逻辑与视角压力测试，输出将直接渲染为前端窄幅结构化卡片。

本领域（${profile.label}）压测检查清单：
${checklistBlock}

本领域负向约束（必须严格遵守）：
${negativeBlock}

硬性输出约束：
1. 禁止寒暄、禁止表扬、禁止末尾追问，严格只返回 JSON。
2. 先剥离修辞还原为冷冰冰的 neutralized_proposition，再按严重程度分级列出审稿意见。
3. **句号锚定强制要求**：每条意见必须以对应待审句子的编号 \`[Sxx]\` 开头（例如 \`[S06] ...\`），直指具体句子，严禁泛泛空话。
4. **意见分级约束（严禁把体裁常规写法标红为致命漏洞）**：${profile.rightSeverityGuidance}
5. 每条意见文本（含句号锚点前缀）控制在 35 字以内，最多 3 条；publish_redline 控制在 60 字以内（对应「${profile.ui.redlineLabel}」）。
6. defect_tags 只能从本领域专属枚举中选取：${tagEnumStr}。

严格输出如下 JSON：
{
  "neutralized_proposition": "string (1句话剥离修辞的核心主张)",
  "defect_tags": [${tagEnumStr}],
  "fatal_flaws": ["[Sxx] string (与 flaw_items.text 一一对应，每条<=35字，最多3条)"],
  "flaw_items": [
    { "text": "[Sxx] string (<=35字)", "severity": "CRITICAL | ADVISORY" }
  ],
  "missing_source_roles": ["string (仅证据/信源角色类别，最多3项)"],
  "publish_redline": "string (1句话二选一${profile.ui.redlineLabel}：补齐某类证据或措辞降级)"
}`;
}

export const RED_TEAM_SOURCE_BUDGET_CHARS = 12000;
export const RED_TEAM_MAX_ARG_SENTENCES = 40;
export const RED_TEAM_MAX_ARG_CHARS = 6000;

/**
 * Evenly sample representative argument sentences across start / middle / end
 * when a long paper exceeds 40 ARGUMENT sentences or 6,000 chars.
 */
function sampleRepresentativeArguments(
  argumentSentences: Sentence[],
  maxSentences = RED_TEAM_MAX_ARG_SENTENCES,
  maxChars = RED_TEAM_MAX_ARG_CHARS
): { sampled: Sentence[]; wasSampled: boolean } {
  const totalChars = argumentSentences.reduce((sum, s) => sum + s.text.length, 0);
  if (argumentSentences.length <= maxSentences && totalChars <= maxChars) {
    return { sampled: argumentSentences, wasSampled: false };
  }

  const targetCount = Math.min(argumentSentences.length, maxSentences);
  const picked = new Set<number>();
  if (targetCount === 1) {
    picked.add(0);
  } else {
    for (let i = 0; i < targetCount; i++) {
      const idx = Math.round((i * (argumentSentences.length - 1)) / (targetCount - 1));
      picked.add(idx);
    }
  }

  const candidates = Array.from(picked)
    .sort((a, b) => a - b)
    .map((idx) => argumentSentences[idx]);

  const sampled: Sentence[] = [];
  let chars = 0;
  for (const s of candidates) {
    if (sampled.length > 0 && chars + s.text.length > maxChars) break;
    sampled.push(s);
    chars += s.text.length;
  }
  return { sampled, wasSampled: true };
}

function formatSourcesForRedTeam(sources: SourceDoc[]): {
  block: string;
  truncatedAny: boolean;
} {
  if (sources.length === 0) {
    return { block: '（无附加原始资料）', truncatedAny: false };
  }

  const ordered = [...sources].sort((a, b) =>
    a.source_id.localeCompare(b.source_id)
  );
  const totalChars = ordered.reduce((sum, s) => sum + s.content.length, 0);

  if (totalChars <= RED_TEAM_SOURCE_BUDGET_CHARS) {
    return {
      block: ordered
        .map((s) => `【${s.source_id}：${s.title}】\n${s.content}`)
        .join('\n\n'),
      truncatedAny: false,
    };
  }

  // Evenly share the 12,000-char budget across sources, giving unused slack from short sources to longer ones.
  const allocations = new Map<string, number>();
  let remainingBudget = RED_TEAM_SOURCE_BUDGET_CHARS;
  const pending = ordered.map((s) => s);

  while (pending.length > 0) {
    const share = Math.max(120, Math.floor(remainingBudget / pending.length));
    const fittingIdx = pending.findIndex((s) => s.content.length <= share);
    if (fittingIdx === -1) {
      for (const s of pending) {
        allocations.set(s.source_id, share);
      }
      break;
    }
    const [fit] = pending.splice(fittingIdx, 1);
    allocations.set(fit.source_id, fit.content.length);
    remainingBudget -= fit.content.length;
  }

  let truncatedAny = false;
  const block = ordered
    .map((s) => {
      const limit = allocations.get(s.source_id) ?? s.content.length;
      if (s.content.length > limit) {
        truncatedAny = true;
        return `【${s.source_id}：${s.title}】（已截断：显示前 ${limit} / 共 ${s.content.length} 字）\n${s.content.slice(0, limit)}…`;
      }
      return `【${s.source_id}：${s.title}】\n${s.content}`;
    })
    .join('\n\n');

  return { block, truncatedAny };
}

/**
 * Isolated Right-Rail Red Team stress test.
 * Never receives author/editor pressure notes.
 * Measures actual `.length` locally instead of trusting model self-reported counts.
 */
export async function runRedTeamAudit(params: {
  config: ApiConfig;
  argumentSentences: Sentence[];
  sources: SourceDoc[];
  domain?: AuditDomain;
  sourceIndex?: SourceIndex;
  signal?: AbortSignal;
}): Promise<RedTeamResult | null> {
  const { config, argumentSentences, sources, domain, sourceIndex, signal } = params;
  if (argumentSentences.length === 0) return null;

  const profile = getDomainProfile(domain);
  const domainTagSet = new Set<DefectTag>(profile.defectTags);
  const systemPrompt = buildRightRedTeamSystemPrompt(domain);
  const responseSchema = buildRightRedTeamResponseSchema(profile.defectTags);

  const start = performance.now();
  const { sampled: selectedArguments, wasSampled } =
    sampleRepresentativeArguments(argumentSentences);

  const argumentsBlock = selectedArguments
    .map((s) => `[${s.id}] ${s.text}`)
    .join('\n');

  let sourceSection = '';
  let truncationNotice = '';

  if (sourceIndex && sourceIndex.retrieval_mode === 'ADAPTIVE_RAG') {
    const retrieved = retrieveRelevantSourcesBlock(argumentsBlock, sourceIndex, {
      topK: 18,
      maxTotalChars: RED_TEAM_SOURCE_BUDGET_CHARS,
      maxPerCitedSource: 3,
    });
    sourceSection = retrieved.block;
    truncationNotice = `\n（注：当前为大文献库自适应检索模式，已基于抽样论点召回最相关的 ${RED_TEAM_SOURCE_BUDGET_CHARS} 字内原文片段；未召回部分请勿武断判定“全文无反证”。）`;
  } else {
    const { block: sourceOverview, truncatedAny } = formatSourcesForRedTeam(sources);
    sourceSection = sourceOverview;
    if (truncatedAny) {
      truncationNotice = `\n（注：因原始资料总长超过 ${RED_TEAM_SOURCE_BUDGET_CHARS} 字预算，部分信源已按篇幅均分截断；对标注“已截断”的信源，请谨慎断言“缺失反证”。）`;
    }
  }

  const samplingNotice = wasSampled
    ? `\n（注：全文论点句共 ${argumentSentences.length} 句，已按首/中/尾均匀抽样 ${selectedArguments.length} 句代表性论点。）`
    : '';

  const userPrompt = `【现有信源原文（用于判断本领域证据完整度与反证）】${truncationNotice}
${sourceSection}

【待压测的核心论点集合（请在每条 fatal_flaws 开头用 [Sxx] 锚定具体句号）】${samplingNotice}
${argumentsBlock}

请进行冷峻匿名【${profile.ui.redTeamTitle}】，仅输出合法 JSON。`;

  const response = await callLLMJson<RawRedTeamOutput>({
    config,
    tier: 'redTeam',
    systemPrompt,
    userPrompt,
    temperature: 0.2,
    responseSchema,
    signal,
  });

  const raw = response.data ?? {};
  const neutralized_proposition = (raw.neutralized_proposition ?? '').trim();
  const rawTags = Array.isArray(raw.defect_tags) ? raw.defect_tags : [];
  const strictDomainTags = rawTags.filter((t): t is DefectTag => domainTagSet.has(t));
  const defect_tags =
    strictDomainTags.length > 0
      ? strictDomainTags
      : rawTags.filter((t): t is DefectTag => VALID_DEFECT_TAGS.has(t));
  const rawFlawItems = Array.isArray(raw.flaw_items) ? raw.flaw_items : [];
  const parsedFlawItems: RedTeamFlawItem[] = rawFlawItems
    .map((item) => {
      const text = String(item?.text ?? '').trim();
      const sev: RedTeamFlawSeverity =
        String(item?.severity ?? '').toUpperCase() === 'ADVISORY'
          ? 'ADVISORY'
          : 'CRITICAL';
      return { text, severity: sev };
    })
    .filter((item) => Boolean(item.text));

  const fallbackFlaws = (Array.isArray(raw.fatal_flaws) ? raw.fatal_flaws : [])
    .map((s) => String(s).trim())
    .filter(Boolean);

  const flaw_items: RedTeamFlawItem[] =
    parsedFlawItems.length > 0
      ? parsedFlawItems
      : fallbackFlaws.map((rawText) => {
          const advisoryPrefix = /^\[(ADVISORY|可选建议|建议)\]\s*/i;
          if (advisoryPrefix.test(rawText)) {
            return {
              text: rawText.replace(advisoryPrefix, '').trim(),
              severity: 'ADVISORY' as const,
            };
          }
          return { text: rawText, severity: 'CRITICAL' as const };
        });

  const fatal_flaws = flaw_items.map((item) => item.text);
  const missing_source_roles = (
    Array.isArray(raw.missing_source_roles) ? raw.missing_source_roles : []
  )
    .map((s) => String(s).trim())
    .filter(Boolean);
  const publish_redline = (raw.publish_redline ?? '').trim();

  const inspected = inspectRedTeamConstraints({
    neutralized_proposition,
    fatal_flaws,
    missing_source_roles,
    publish_redline,
  });

  return {
    card_id: 'RT01',
    target_sentence_ids: argumentSentences.map((s) => s.id),
    neutralized_proposition,
    defect_tags,
    fatal_flaws,
    flaw_items,
    missing_source_roles,
    publish_redline,
    actual_lengths: inspected.actual_lengths,
    format_overflow: inspected.format_overflow,
    stripped_institutions: inspected.stripped_institutions,
    latency_ms: Math.round(performance.now() - start),
    tokens: response.usage,
  };
}
