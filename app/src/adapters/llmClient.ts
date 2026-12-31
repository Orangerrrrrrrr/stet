import { getDesktopBridge } from './desktopBridge';
import { ApiConfig, TokenUsage } from './types';

export interface LLMJsonRequest {
  config: ApiConfig;
  tier: 'router' | 'audit';
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
  responseSchema?: Record<string, unknown>;
}

export interface LLMJsonResponse<T> {
  data: T;
  rawText: string;
  usage: TokenUsage;
  latency_ms: number;
  model: string;
}

/**
 * Strip BOM, optional ```json ... ``` fences (even surrounded by explanatory prose),
 * and tolerate minor trailing commas before parsing JSON.
 */
export function extractAndParseJson<T>(rawText: string): T {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  const tryParse = (candidate: string): { ok: true; value: T } | { ok: false } => {
    try {
      return { ok: true, value: JSON.parse(candidate) as T };
    } catch {
      // Tolerate trailing commas before } or ]
      const noTrailingComma = candidate.replace(/,\s*([}\]])/g, '$1');
      if (noTrailingComma !== candidate) {
        try {
          return { ok: true, value: JSON.parse(noTrailingComma) as T };
        } catch {
          return { ok: false };
        }
      }
      return { ok: false };
    }
  };

  // 1. Direct parse
  const direct = tryParse(cleaned);
  if (direct.ok) return direct.value;

  // 2. Extract any fenced markdown code blocks (```json ... ``` or ``` ... ```)
  const fenceRegex = /```(?:json|JSON)?\s*\r?\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(cleaned)) !== null) {
    const inner = match[1].trim();
    const parsed = tryParse(inner);
    if (parsed.ok) return parsed.value;
  }

  // 3. Strip dangling opening/closing fence lines if output was slightly truncated
  const strippedFences = cleaned
    .replace(/^```(?:json|JSON)?\s*\r?\n?/i, '')
    .replace(/\r?\n?```\s*$/i, '')
    .trim();
  const afterStrip = tryParse(strippedFences);
  if (afterStrip.ok) return afterStrip.value;

  // 4. Outermost balanced JSON object or array extraction
  const firstBrace = strippedFences.indexOf('{');
  const lastBrace = strippedFences.lastIndexOf('}');
  const firstBracket = strippedFences.indexOf('[');
  const lastBracket = strippedFences.lastIndexOf(']');

  const candidates = [
    firstBrace !== -1 && lastBrace > firstBrace
      ? strippedFences.slice(firstBrace, lastBrace + 1)
      : null,
    firstBracket !== -1 && lastBracket > firstBracket
      ? strippedFences.slice(firstBracket, lastBracket + 1)
      : null,
  ]
    .filter((c): c is string => c !== null)
    .sort((a, b) => strippedFences.indexOf(a) - strippedFences.indexOf(b));

  for (const candidate of candidates) {
    const parsed = tryParse(candidate);
    if (parsed.ok) return parsed.value;
  }

  throw new Error(`模型返回内容无法解析为合法 JSON：${cleaned.slice(0, 180)}`);
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

async function postJsonRequest(
  targetUrl: string,
  headers: Record<string, string>,
  body: unknown,
  useProxy: boolean
): Promise<{ ok: boolean; status: number; text: string }> {
  // In Electron Desktop mode, always route through main process to bypass browser CORS natively.
  const desktop = getDesktopBridge();
  if (desktop) {
    return desktop.llmFetch({ targetUrl, headers, body });
  }

  const res = useProxy
    ? await fetch('/.netlify/functions/llm-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUrl, headers, body }),
      })
    : await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

export async function callLLMJson<T>(req: LLMJsonRequest): Promise<LLMJsonResponse<T>> {
  const start = performance.now();
  const { config, tier, systemPrompt, userPrompt, temperature, responseSchema } = req;

  if (config.mode === 'openai') {
    const cfg = config.openai;
    if (!cfg.apiKey.trim()) {
      throw new Error('请先在右上角 API 配置抽屉填写 OpenAI 兼容协议 API Key。');
    }
    const model = (tier === 'router' ? cfg.routerModel : cfg.auditModel).trim();
    const baseUrl = normalizeBaseUrl(cfg.baseUrl);
    const targetUrl = `${baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey.trim()}`,
    };
    const isReasoner = /reasoner|o1|o3|r1/i.test(model);
    const payload: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      response_format: { type: 'json_object' },
    };
    if (!isReasoner) {
      payload.temperature = temperature;
    }

    const res = await postJsonRequest(targetUrl, headers, payload, cfg.useProxy);
    if (!res.ok) {
      throw new Error(`OpenAI 兼容接口请求失败 (${res.status})：${res.text.slice(0, 240)}`);
    }
    const json = JSON.parse(res.text);
    const rawText: string = json?.choices?.[0]?.message?.content ?? '';
    const usage: TokenUsage = {
      prompt_tokens: Number(json?.usage?.prompt_tokens ?? 0),
      completion_tokens: Number(json?.usage?.completion_tokens ?? 0),
    };
    const data = extractAndParseJson<T>(rawText);
    return {
      data,
      rawText,
      usage,
      latency_ms: Math.round(performance.now() - start),
      model,
    };
  }

  if (config.mode === 'gemini') {
    const cfg = config.gemini;
    if (!cfg.apiKey.trim()) {
      throw new Error('请先在右上角 API 配置抽屉填写 Google Gemini API Key。');
    }
    const model = (tier === 'router' ? cfg.routerModel : cfg.auditModel).trim();
    const baseUrl = normalizeBaseUrl(cfg.baseUrl);
    const targetUrl = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey.trim())}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const generationConfig: Record<string, unknown> = {
      temperature,
      responseMimeType: 'application/json',
    };
    if (responseSchema) {
      generationConfig.responseSchema = responseSchema;
    }
    const payload = {
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig,
    };

    const res = await postJsonRequest(targetUrl, headers, payload, cfg.useProxy);
    if (!res.ok) {
      throw new Error(`Gemini 原生接口请求失败 (${res.status})：${res.text.slice(0, 240)}`);
    }
    const json = JSON.parse(res.text);
    const rawText: string =
      json?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text ?? '')
        .join('') ?? '';
    const usage: TokenUsage = {
      prompt_tokens: Number(json?.usageMetadata?.promptTokenCount ?? 0),
      completion_tokens: Number(json?.usageMetadata?.candidatesTokenCount ?? 0),
    };
    const data = extractAndParseJson<T>(rawText);
    return {
      data,
      rawText,
      usage,
      latency_ms: Math.round(performance.now() - start),
      model,
    };
  }

  throw new Error('当前处于演示模式，不应直接发起真实 API 调用。');
}

/**
 * Rough token price estimation (USD) for observability display only.
 */
export function estimateCostUsd(
  config: ApiConfig,
  promptTokens: number,
  completionTokens: number
): number {
  if (config.mode === 'demo') {
    return 0;
  }
  const model = (
    config.mode === 'openai' ? config.openai.auditModel : config.gemini.auditModel
  ).toLowerCase();

  let inRate = 0.27 / 1_000_000;
  let outRate = 1.1 / 1_000_000;

  if (model.includes('reasoner')) {
    inRate = 0.55 / 1_000_000;
    outRate = 2.19 / 1_000_000;
  } else if (model.includes('gemini') && model.includes('pro')) {
    inRate = 1.25 / 1_000_000;
    outRate = 10.0 / 1_000_000;
  } else if (model.includes('gemini') && model.includes('flash')) {
    inRate = 0.15 / 1_000_000;
    outRate = 0.6 / 1_000_000;
  } else if (model.includes('gpt-4o-mini')) {
    inRate = 0.15 / 1_000_000;
    outRate = 0.6 / 1_000_000;
  }

  return Number((promptTokens * inRate + completionTokens * outRate).toFixed(6));
}

export const ROUTER_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    routes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sentence_id: { type: 'STRING' },
          label: {
            type: 'STRING',
            enum: ['FACT_DATA', 'ATTRIBUTION', 'ARGUMENT', 'SKIP_RHETORIC'],
          },
          reason: { type: 'STRING' },
        },
        required: ['sentence_id', 'label'],
      },
    },
  },
  required: ['routes'],
};

export const LEFT_AUDIT_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    claim_id: { type: 'STRING' },
    status: {
      type: 'STRING',
      enum: [
        'VERIFIED',
        'DETAIL_DRIFT',
        'ATTRIBUTION_ERROR',
        'OVERCLAIM',
        'UNSUPPORTED',
      ],
    },
    evidence_list: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          source_id: { type: 'STRING' },
          verbatim_quote: { type: 'STRING' },
        },
        required: ['source_id', 'verbatim_quote'],
      },
    },
    error_reason: { type: 'STRING' },
    suggested_fix: { type: 'STRING', nullable: true },
  },
  required: ['claim_id', 'status', 'evidence_list', 'error_reason', 'suggested_fix'],
};

export const RIGHT_RED_TEAM_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    neutralized_proposition: { type: 'STRING' },
    defect_tags: {
      type: 'ARRAY',
      items: {
        type: 'STRING',
        enum: [
          'SINGLE_SOURCE_BIAS',
          'LOGIC_LEAP',
          'LOADED_FRAMING',
          'MISSING_COUNTER_EVIDENCE',
          'UNVERIFIED_PREMISE',
        ],
      },
    },
    fatal_flaws: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    missing_source_roles: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    publish_redline: { type: 'STRING' },
  },
  required: [
    'neutralized_proposition',
    'defect_tags',
    'fatal_flaws',
    'missing_source_roles',
    'publish_redline',
  ],
};
