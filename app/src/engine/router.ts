import { callLLMJson, ROUTER_RESPONSE_SCHEMA } from '../adapters/llmClient';
import {
  ApiConfig,
  AuditDomain,
  RouteLabel,
  RouterOutputItem,
  Sentence,
  TokenUsage,
} from '../adapters/types';
import { getDomainProfile } from './domainProfiles';

export const ROUTER_SYSTEM_PROMPT = `你是深度报道审校流水线的前置句级路由器。将输入的编号句子逐一归类到唯一标签：
- FACT_DATA：包含数字、比例、时间线、地点、机构/人物实体归属或客观事件事实，必须送左轨事实核查。
- ATTRIBUTION：包含“称/表示/透露/证实/坦言/调研显示/报道称”等转述或信源归因表述，必须送左轨核查。
- ARGUMENT：核心定性判断、因果推演、行业趋势断言、价值判断，送右轨红队压力测试。
- SKIP_RHETORIC：纯景物描写、情感氛围渲染、无新事实的过渡句或纯修辞句，跳过审校以节省成本。

硬性要求：
1. 严禁漏标任何句子，每句只能输出一个标签。
2. 严格只输出合法 JSON 对象，格式如下：
{
  "routes": [
    { "sentence_id": "S01", "label": "FACT_DATA | ATTRIBUTION | ARGUMENT | SKIP_RHETORIC", "reason": "简短理由(<=16字)" }
  ]
}`;

const VALID_LABELS = new Set<RouteLabel>([
  'FACT_DATA',
  'ATTRIBUTION',
  'ARGUMENT',
  'SKIP_RHETORIC',
]);

/**
 * Fallback deterministic heuristic only when a sentence ID is omitted by the router model.
 */
function heuristicClassify(text: string): RouteLabel {
  if (/(称|表示|透露|证实|坦言|回应|援引|显示|报告|调查|通报|指出|宣布|采访)/.test(text)) {
    return 'ATTRIBUTION';
  }
  if (/(\d|%|％|亿|万|年|月|日|小时|分钟|公里|欧元|美元|元|GWh)/.test(text)) {
    return 'FACT_DATA';
  }
  if (/(必将|彻底|全面淘汰|已成历史|注定|必然|迎来|终将|证明|意味着|时代|里程碑)/.test(text)) {
    return 'ARGUMENT';
  }
  return 'SKIP_RHETORIC';
}

export interface RouteResult {
  sentences: Sentence[];
  skippedCount: number;
  skipRatioPct: number;
  usage: TokenUsage;
  latency_ms: number;
}

export const ROUTER_CHUNK_THRESHOLD = 60;
export const ROUTER_CHUNK_SIZE = 50;

export async function routeSentences(
  config: ApiConfig,
  sentences: Sentence[],
  signal?: AbortSignal,
  domain?: AuditDomain
): Promise<RouteResult> {
  const profile = getDomainProfile(domain);
  const systemPrompt = `${ROUTER_SYSTEM_PROMPT}\n\n当前领域语境：${profile.routerHint}`;

  const batches: Sentence[][] = [];
  if (sentences.length > ROUTER_CHUNK_THRESHOLD) {
    for (let i = 0; i < sentences.length; i += ROUTER_CHUNK_SIZE) {
      batches.push(sentences.slice(i, i + ROUTER_CHUNK_SIZE));
    }
  } else {
    batches.push(sentences);
  }

  const routeMap = new Map<string, RouterOutputItem>();
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalLatencyMs = 0;

  for (const batch of batches) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const userPrompt = JSON.stringify(
      {
        task: '请为以下待审草稿句子逐句分配路由标签',
        domain: profile.id,
        sentences: batch.map((s) => ({ sentence_id: s.id, text: s.text })),
      },
      null,
      2
    );

    const response = await callLLMJson<
      { routes?: RouterOutputItem[] } | RouterOutputItem[]
    >({
      config,
      tier: 'router',
      systemPrompt,
      userPrompt,
      temperature: 0.0,
      responseSchema: ROUTER_RESPONSE_SCHEMA,
      signal,
    });

    totalPromptTokens += response.usage.prompt_tokens;
    totalCompletionTokens += response.usage.completion_tokens;
    totalLatencyMs += response.latency_ms;

    const rawList: RouterOutputItem[] = Array.isArray(response.data)
      ? response.data
      : Array.isArray(response.data?.routes)
        ? response.data.routes
        : [];

    for (const item of rawList) {
      if (item && item.sentence_id && VALID_LABELS.has(item.label)) {
        routeMap.set(item.sentence_id, item);
      }
    }
  }

  const routed = sentences.map((s) => {
    const hit = routeMap.get(s.id);
    if (hit) {
      return {
        ...s,
        route: hit.label,
        route_reason: hit.reason ?? '',
      };
    }
    return {
      ...s,
      route: heuristicClassify(s.text),
      route_reason: '规则兜底归类',
    };
  });

  const skippedCount = routed.filter((s) => s.route === 'SKIP_RHETORIC').length;
  const skipRatioPct =
    routed.length > 0 ? Math.round((skippedCount / routed.length) * 100) : 0;

  return {
    sentences: routed,
    skippedCount,
    skipRatioPct,
    usage: {
      prompt_tokens: totalPromptTokens,
      completion_tokens: totalCompletionTokens,
    },
    latency_ms: totalLatencyMs,
  };
}
