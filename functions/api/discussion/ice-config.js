if (typeof globalThis.process === 'undefined') {
  globalThis.process = { env: {} };
} else if (!globalThis.process.env) {
  globalThis.process.env = {};
}

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302'
];

const STUN_URL_PATTERN = /^stuns?:[^\s]+$/i;

function parseStunUrlList(raw) {
  const value = String(raw || '').trim();
  if (!value) return [];
  return value
    .split(',')
    .map((u) => u.trim())
    .filter((u) => STUN_URL_PATTERN.test(u));
}

function normalizeWsUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) {
    return {
      wsUrl: null,
      wsConfigured: false,
      wsDiagnostic: {
        status: 'missing-env',
        message: 'DISCUSSION_WS_URL is not configured; browser will use same-origin /ws/discussion.'
      }
    };
  }

  let candidate = value;
  if (/^https:\/\//i.test(candidate)) {
    candidate = 'wss://' + candidate.slice('https://'.length);
  } else if (/^http:\/\//i.test(candidate)) {
    candidate = 'ws://' + candidate.slice('http://'.length);
  } else if (!/^wss?:\/\//i.test(candidate) && /^[a-z0-9.-]+(?::\d+)?(\/.*)?$/i.test(candidate)) {
    candidate = 'wss://' + candidate;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      wsUrl: null,
      wsConfigured: false,
      wsDiagnostic: {
        status: 'invalid-url',
        message: 'Configured DISCUSSION_WS_URL / DISCUSSION_WS is not a valid WebSocket URL.'
      }
    };
  }

  if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    return {
      wsUrl: null,
      wsConfigured: false,
      wsDiagnostic: {
        status: 'invalid-url',
        message: 'Configured WebSocket URL must start with wss:// or ws://.'
      }
    };
  }

  if (!parsed.pathname || parsed.pathname === '/') {
    parsed.pathname = '/ws/discussion';
  }

  const normalizedUrl = parsed.toString();
  const isAiStudioPreviewHost = /^ais-(?:dev|pre)-[^.]+\.[^.]+\.run\.app$/i.test(parsed.hostname);

  return {
    wsUrl: normalizedUrl,
    wsConfigured: true,
    wsDiagnostic: isAiStudioPreviewHost
      ? {
          status: 'auth-walled-preview',
          message: 'Configured WebSocket host looks like a private AI Studio preview proxy (*.run.app) that redirects unauthenticated browsers (HTTP 302). Use your public wss://<host>/ws/discussion URL for deployed users.'
        }
      : {
          status: 'ok',
          message: 'Production WebSocket signaling URL configured.'
        }
  };
}

export function isAllowedIceConfigOrigin(origin) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();
    return (
      host === 'afriwidget.com' ||
      host.endsWith('.afriwidget.com') ||
      host.endsWith('.pages.dev') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

export async function buildIceConfig(rawEnv) {
  const env = rawEnv || process.env || {};
  const customStunUrls = parseStunUrlList(env.STUN_URLS);
  const stunUrls = customStunUrls.length > 0 ? customStunUrls : DEFAULT_STUN_URLS;
  const iceServers = [{ urls: stunUrls }];

  const rawWs = String(env.DISCUSSION_WS_URL || env.DISCUSSION_WS || '').trim();
  const hasServiceBinding = Boolean(env && env.DISCUSSION_WORKER && typeof env.DISCUSSION_WORKER.fetch === 'function');
  const wsMeta = rawWs
    ? normalizeWsUrl(rawWs)
    : hasServiceBinding
      ? {
          wsUrl: null,
          wsConfigured: true,
          wsDiagnostic: {
            status: 'ok',
            message: 'Connected via Cloudflare Pages DISCUSSION_WORKER service binding (/ws/discussion).'
          }
        }
      : normalizeWsUrl('');

  return {
    iceServers,
    iceMode: 'stun-only',
    stunSource: customStunUrls.length > 0 ? 'custom-env' : 'default-google-stun',
    wsConfigured: wsMeta.wsConfigured,
    wsMode: rawWs ? 'external' : (hasServiceBinding ? 'service-binding' : 'same-origin'),
    wsDiagnostic: wsMeta.wsDiagnostic,
    wsUrl: wsMeta.wsUrl
  };
}

function buildIceConfigHeaders(request) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Robots-Tag': 'noindex, nofollow',
    'Vary': 'Origin'
  };
  const origin = request && request.headers ? request.headers.get('origin') : null;
  if (origin && isAllowedIceConfigOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return headers;
}

export async function onRequestOptions(context) {
  const request = context && context.request;
  const headers = buildIceConfigHeaders(request);
  return new Response(null, { status: 204, headers });
}

export async function onRequestGet(context) {
  const env = (context && context.env) || process.env || {};
  const request = context && context.request;
  const config = await buildIceConfig(env);

  return new Response(JSON.stringify(config), {
    status: 200,
    headers: buildIceConfigHeaders(request)
  });
}
