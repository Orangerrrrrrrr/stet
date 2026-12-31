/**
 * Optional Netlify Function proxy to bypass browser CORS restrictions
 * when calling third-party OpenAI-compatible relays or Gemini proxies.
 */

interface ProxyPayload {
  targetUrl?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

const UPSTREAM_TIMEOUT_MS = 28000;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function isPrivateIpv4(host: string): boolean {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const octets = match.slice(1).map((part) => Number(part));
  if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.toLowerCase();
  if (host === '::' || host === '::1' || host === '0:0:0:0:0:0:0:1') {
    return true;
  }
  // fc00::/7 (Unique Local Addresses: fc00..fdff)
  if (/^f[cd][0-9a-f]{2}:/.test(host)) {
    return true;
  }
  // fe80::/10 (Link-Local Addresses: fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(host)) {
    return true;
  }
  // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length);
    if (isPrivateIpv4(mapped)) return true;
    const hexPair = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexPair) {
      const hi = parseInt(hexPair[1], 16);
      const lo = parseInt(hexPair[2], 16);
      const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      if (isPrivateIpv4(ipv4)) return true;
    }
  }
  return false;
}

function isAllowedTarget(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '0.0.0.0' ||
      isPrivateIpv4(host) ||
      isPrivateIpv6(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function handler(event: {
  httpMethod?: string;
  body?: string | null;
}) {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: CORS_HEADERS,
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Method Not Allowed' }),
    };
  }

  let payload: ProxyPayload;
  try {
    payload = JSON.parse(event.body || '{}') as ProxyPayload;
  } catch {
    return {
      statusCode: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid JSON request body.' }),
    };
  }

  const { targetUrl, headers, body } = payload;

  if (!targetUrl || !isAllowedTarget(targetUrl)) {
    return {
      statusCode: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid or disallowed targetUrl.' }),
    };
  }

  const forwardHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (headers?.Authorization) {
    forwardHeaders.Authorization = headers.Authorization;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers: forwardHeaders,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const responseText = await upstream.text();
    return {
      statusCode: upstream.status,
      headers: {
        ...CORS_HEADERS,
        'Content-Type':
          upstream.headers.get('content-type') || 'application/json',
      },
      body: responseText,
    };
  } catch (err) {
    const isTimeout =
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError');
    const message = isTimeout
      ? `Upstream request timed out after ${Math.round(UPSTREAM_TIMEOUT_MS / 1000)}s`
      : err instanceof Error
        ? err.message
        : 'Proxy error';
    return {
      statusCode: isTimeout ? 504 : 502,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: message }),
    };
  } finally {
    clearTimeout(timer);
  }
}
