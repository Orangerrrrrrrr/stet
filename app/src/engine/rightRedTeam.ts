import { callLLMJson, RIGHT_RED_TEAM_RESPONSE_SCHEMA } from '../adapters/llmClient';
import {
  ApiConfig,
  DefectTag,
  RedTeamResult,
  Sentence,
  SourceDoc,
} from '../adapters/types';
import { inspectRedTeamConstraints } from './guardrails';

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
  missing_source_roles?: string[];
  publish_redline?: string;
}

const VALID_DEFECT_TAGS = new Set<DefectTag>([
  'SINGLE_SOURCE_BIAS',
  'LOGIC_LEAP',
  'LOADED_FRAMING',
  'MISSING_COUNTER_EVIDENCE',
  'UNVERIFIED_PREMISE',
]);

export const RED_TEAM_SOURCE_BUDGET_CHARS = 12000;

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
  signal?: AbortSignal;
}): Promise<RedTeamResult | null> {
  const { config, argumentSentences, sources, signal } = params;
  if (argumentSentences.length === 0) return null;

  const start = performance.now();
  const { block: sourceOverview, truncatedAny } = formatSourcesForRedTeam(sources);

  const argumentsBlock = argumentSentences
    .map((s) => `[${s.id}] ${s.text}`)
    .join('\n');

  const truncationNotice = truncatedAny
    ? `\n（注：因原始资料总长超过 ${RED_TEAM_SOURCE_BUDGET_CHARS} 字预算，部分信源已按篇幅均分截断；对标注“已截断”的信源，请谨慎断言“缺失反证”。）`
    : '';

  const userPrompt = `【现有信源原文（用于判断是否存在单一信源偏倚与缺失反证）】${truncationNotice}
${sourceOverview}

【待压测的核心论点集合】
${argumentsBlock}

请进行冷峻匿名红队压力测试，仅输出合法 JSON。`;

  const response = await callLLMJson<RawRedTeamOutput>({
    config,
    tier: 'audit',
    systemPrompt: RIGHT_RED_TEAM_SYSTEM_PROMPT,
    userPrompt,
    temperature: 0.2,
    responseSchema: RIGHT_RED_TEAM_RESPONSE_SCHEMA,
    signal,
  });

  const raw = response.data ?? {};
  const neutralized_proposition = (raw.neutralized_proposition ?? '').trim();
  const defect_tags = (Array.isArray(raw.defect_tags) ? raw.defect_tags : []).filter(
    (t): t is DefectTag => VALID_DEFECT_TAGS.has(t)
  );
  const fatal_flaws = (Array.isArray(raw.fatal_flaws) ? raw.fatal_flaws : [])
    .map((s) => String(s).trim())
    .filter(Boolean);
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
    missing_source_roles,
    publish_redline,
    actual_lengths: inspected.actual_lengths,
    format_overflow: inspected.format_overflow,
    stripped_institutions: inspected.stripped_institutions,
    latency_ms: Math.round(performance.now() - start),
    tokens: response.usage,
  };
}
