import { getDesktopBridge } from './desktopBridge';
import { ApiConfig, DefectTag, TokenUsage } from './types';

export interface LLMJsonRequest {
  config: ApiConfig;
  tier: 'router' | 'audit' | 'redTeam';
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
  responseSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export function resolveModelForTier(
  config: ApiConfig,
  tier: 'router' | 'audit' | 'redTeam'
): string {
  if (config.mode === 'openai') {
    const cfg = config.openai;
    if (tier === 'router') return cfg.routerModel.trim();
    if (tier === 'redTeam') return (cfg.redTeamModel?.trim() || cfg.auditModel).trim();
    return cfg.auditModel.trim();
  }
  if (config.mode === 'gemini') {
    const cfg = config.gemini;
    if (tier === 'router') return cfg.routerModel.trim();
    if (tier === 'redTeam') return (cfg.redTeamModel?.trim() || cfg.auditModel).trim();
    return cfg.auditModel.trim();
  }
  return tier === 'router'
    ? 'demo-router-replay'
    : tier === 'redTeam'
      ? 'demo-redteam-replay'
      : 'demo-audit-replay';
}

const DEFAULT_TIMEOUT_MS = 30000;
const RETRY_DELAYS_MS = [1500, 4000];

function createAbortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(createAbortError());
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function isUnsupportedResponseFormatError(status: number, bodyText: string): boolean {
  return status === 400 && /response_format|json_object/i.test(bodyText);
}

function createCombinedSignal(
  outerSignal: AbortSignal | undefined,
  timeoutMs: number
): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason);
  };

  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    if (!controller.signal.aborted) {
      timedOut = true;
      controller.abort(new Error(`Timeout after ${timeoutMs}ms`));
    }
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      if (outerSignal) {
        outerSignal.removeEventListener('abort', onOuterAbort);
      }
    },
  };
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

async function postJsonRequestOnce(
  targetUrl: string,
  headers: Record<string, string>,
  body: unknown,
  useProxy: boolean,
  outerSignal: AbortSignal | undefined,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; text: string }> {
  if (outerSignal?.aborted) {
    throw createAbortError();
  }

  const combined = createCombinedSignal(outerSignal, timeoutMs);

  try {
    // In Electron Desktop mode, keep electron/main.cjs untouched and race the IPC promise
    // against our renderer-side AbortSignal + timeout so stop/timeout always unwinds promptly.
    const desktop = getDesktopBridge();
    if (desktop) {
      return await new Promise<{ ok: boolean; status: number; text: string }>(
        (resolve, reject) => {
          const onAbort = () => {
            if (outerSignal?.aborted) {
              reject(createAbortError());
            } else {
              reject(new Error(`请求超时（>${Math.round(timeoutMs / 1000)}s）`));
            }
          };
          if (combined.signal.aborted) {
            onAbort();
            return;
          }
          combined.signal.addEventListener('abort', onAbort, { once: true });
          desktop
            .llmFetch({ targetUrl, headers, body })
            .then((res) => {
              combined.signal.removeEventListener('abort', onAbort);
              resolve(res);
            })
            .catch((err) => {
              combined.signal.removeEventListener('abort', onAbort);
              reject(err);
            });
        }
      );
    }

    const res = useProxy
      ? await fetch('/.netlify/functions/llm-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetUrl, headers, body }),
          signal: combined.signal,
        })
      : await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: combined.signal,
        });

    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    if (outerSignal?.aborted) {
      throw createAbortError();
    }
    if (combined.didTimeout()) {
      throw new Error(`请求超时（>${Math.round(timeoutMs / 1000)}s）`);
    }
    if (isAbortError(err)) {
      throw createAbortError();
    }
    throw err;
  } finally {
    combined.cleanup();
  }
}

async function postJsonRequestWithRetry(params: {
  targetUrl: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  useProxy: boolean;
  signal?: AbortSignal;
  timeoutMs: number;
  allowStripResponseFormat?: boolean;
}): Promise<{ ok: boolean; status: number; text: string }> {
  const {
    targetUrl,
    headers,
    useProxy,
    signal,
    timeoutMs,
    allowStripResponseFormat = false,
  } = params;
  const payload: Record<string, unknown> = { ...params.body };
  let strippedResponseFormat = false;
  let retryCount = 0;

  while (true) {
    const res = await postJsonRequestOnce(
      targetUrl,
      headers,
      payload,
      useProxy,
      signal,
      timeoutMs
    );

    if (res.ok) {
      return res;
    }

    // OpenAI-compatible fallback: strip response_format once if rejected with HTTP 400
    if (
      allowStripResponseFormat &&
      !strippedResponseFormat &&
      'response_format' in payload &&
      isUnsupportedResponseFormatError(res.status, res.text)
    ) {
      strippedResponseFormat = true;
      delete payload.response_format;
      continue;
    }

    // Retry HTTP 429 and 5xx with exponential backoff (1500ms -> 4000ms)
    if (isRetryableStatus(res.status) && retryCount < RETRY_DELAYS_MS.length) {
      const waitMs = RETRY_DELAYS_MS[retryCount++];
      await sleepWithAbort(waitMs, signal);
      continue;
    }

    return res;
  }
}

export async function callLLMJson<T>(req: LLMJsonRequest): Promise<LLMJsonResponse<T>> {
  const start = performance.now();
  const {
    config,
    tier,
    systemPrompt,
    userPrompt,
    temperature,
    responseSchema,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = req;

  if (config.mode === 'openai') {
    const cfg = config.openai;
    if (!cfg.apiKey.trim()) {
      throw new Error('请先在右上角 API 配置抽屉填写 OpenAI 兼容协议 API Key。');
    }
    const model = resolveModelForTier(config, tier);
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

    const res = await postJsonRequestWithRetry({
      targetUrl,
      headers,
      body: payload,
      useProxy: cfg.useProxy,
      signal,
      timeoutMs,
      allowStripResponseFormat: true,
    });
    if (!res.ok) {
      throw new Error(`OpenAI 兼容接口请求失败 (${res.status})：${res.text.slice(0, 240)}`);
    }
    const json = JSON.parse(res.text);
    const finishReason = json?.choices?.[0]?.finish_reason;
    if (finishReason === 'length') {
      throw new Error(
        '模型输出因达到长度上限被截断（finish_reason=length），未能生成完整 JSON。'
      );
    }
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
    const model = resolveModelForTier(config, tier);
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
    const payload: Record<string, unknown> = {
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

    const res = await postJsonRequestWithRetry({
      targetUrl,
      headers,
      body: payload,
      useProxy: cfg.useProxy,
      signal,
      timeoutMs,
    });
    if (!res.ok) {
      throw new Error(`Gemini 原生接口请求失败 (${res.status})：${res.text.slice(0, 240)}`);
    }
    const json = JSON.parse(res.text);
    const finishReason = json?.candidates?.[0]?.finishReason;
    if (finishReason === 'MAX_TOKENS') {
      throw new Error(
        'Gemini 输出因达到 maxOutputTokens 上限被截断（finishReason=MAX_TOKENS），未能生成完整 JSON。'
      );
    }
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
  completionTokens: number,
  modelOverride?: string
): number {
  if (config.mode === 'demo') {
    return 0;
  }
  const model = (
    modelOverride ||
    (config.mode === 'openai' ? config.openai.auditModel : config.gemini.auditModel)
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

export const LEFT_AUDIT_BATCH_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    results: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sentence_id: { type: 'STRING' },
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
        required: [
          'sentence_id',
          'status',
          'evidence_list',
          'error_reason',
          'suggested_fix',
        ],
      },
    },
  },
  required: ['results'],
};

export function buildRightRedTeamResponseSchema(
  defectTags: readonly DefectTag[]
): Record<string, unknown> {
  return {
    type: 'OBJECT',
    properties: {
      neutralized_proposition: { type: 'STRING' },
      defect_tags: {
        type: 'ARRAY',
        items: {
          type: 'STRING',
          enum: [...defectTags],
        },
      },
      fatal_flaws: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
      flaw_items: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            text: { type: 'STRING' },
            severity: {
              type: 'STRING',
              enum: ['CRITICAL', 'ADVISORY'],
            },
          },
          required: ['text', 'severity'],
        },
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
}

export const RIGHT_RED_TEAM_RESPONSE_SCHEMA: Record<string, unknown> =
  buildRightRedTeamResponseSchema([
    'SINGLE_SOURCE_BIAS',
    'MISSING_RIGHT_OF_REPLY',
    'LOADED_FRAMING',
    'LOGIC_LEAP',
  ]);
