if (typeof globalThis.process === 'undefined') {
  globalThis.process = { env: {} };
} else if (!globalThis.process.env) {
  globalThis.process.env = {};
}

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302'
];

const CLOUDFLARE_TURN_TTL_SECONDS = 86400;
const CLOUDFLARE_FETCH_TIMEOUT_MS = 8000;
const ICE_URL_PATTERN = /^(stuns?|turns?):[^\s]+$/i;
const SAFE_KEY_ID_PATTERN = /^[a-zA-Z0-9_.:-]{4,128}$/;

function parseIceUrlList(raw, pattern) {
  const value = String(raw || '').trim();
  if (!value) return [];
  return value
    .split(',')
    .map((u) => u.trim())
    .filter((u) => pattern.test(u));
}

function normalizeIceServerEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;

  const rawUrls = entry.urls !== undefined ? entry.urls : entry.url;
  let urls = null;
  if (typeof rawUrls === 'string') {
    const trimmed = rawUrls.trim();
    if (ICE_URL_PATTERN.test(trimmed)) {
      urls = trimmed;
    }
  } else if (Array.isArray(rawUrls)) {
    const cleaned = rawUrls
      .filter((u) => typeof u === 'string')
      .map((u) => u.trim())
      .filter((u) => ICE_URL_PATTERN.test(u));
    if (cleaned.length > 0) {
      urls = cleaned;
    }
  }

  if (!urls) return null;

  const normalized = { urls };
  if (typeof entry.username === 'string' && entry.username.trim()) {
    normalized.username = entry.username.trim();
  }
  if (typeof entry.credential === 'string' && entry.credential.trim()) {
    normalized.credential = entry.credential.trim();
  }
  if (typeof entry.credentialType === 'string' && entry.credentialType.trim()) {
    normalized.credentialType = entry.credentialType.trim();
  }
  return normalized;
}

function entryHasTurn(entry) {
  if (!entry) return false;
  const list = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
  return list.some((u) => /^turns?:/i.test(String(u || ''))) || Boolean(entry.username && entry.credential);
}

function sanitizeDiagnosticDetail(raw) {
  return String(raw || '')
    .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/[a-f0-9]{24,}/gi, '[redacted]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 140);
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

async function fetchCloudflareIceServers(turnKeyId, turnApiToken) {
  if (!SAFE_KEY_ID_PATTERN.test(turnKeyId)) {
    console.warn('TURN_KEY_ID failed format validation; skipping Cloudflare TURN request.');
    return {
      ok: false,
      status: 'invalid-key-format',
      httpStatus: null,
      message: 'TURN_KEY_ID format is invalid on the server.'
    };
  }
  if (!turnApiToken) {
    return {
      ok: false,
      status: 'missing-env',
      httpStatus: null,
      message: 'TURN_API_TOKEN is missing on the server.'
    };
  }

  const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turnKeyId)}/credentials/generate-ice-servers`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), CLOUDFLARE_FETCH_TIMEOUT_MS) : null;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${turnApiToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ttl: CLOUDFLARE_TURN_TTL_SECONDS }),
      signal: controller ? controller.signal : undefined
    });

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const cfMsg = payload && (
        (Array.isArray(payload.errors) && payload.errors[0] && payload.errors[0].message) ||
        payload.error ||
        payload.message
      );
      const safeDetail = cfMsg ? `: ${sanitizeDiagnosticDetail(cfMsg)}` : '';
      console.warn(`Cloudflare TURN credential request returned HTTP ${response.status}${safeDetail}`);
      return {
        ok: false,
        status: 'cf-http-error',
        httpStatus: response.status,
        message: `Cloudflare TURN API returned HTTP ${response.status}${safeDetail}. Verify TURN_KEY_ID and TURN_API_TOKEN.`
      };
    }

    const rawContainer = (payload && payload.iceServers !== undefined)
      ? payload.iceServers
      : (payload && payload.result && payload.result.iceServers !== undefined ? payload.result.iceServers : null);

    const rawServers = Array.isArray(rawContainer)
      ? rawContainer
      : (rawContainer && typeof rawContainer === 'object' ? [rawContainer] : []);

    const iceServers = rawServers.map(normalizeIceServerEntry).filter(Boolean);
    if (iceServers.length === 0) {
      console.warn('Cloudflare TURN API returned 200 OK but no valid iceServers entries were parsed.');
      return {
        ok: false,
        status: 'cf-invalid-response',
        httpStatus: response.status,
        message: 'Cloudflare TURN API response did not include usable iceServers entries.'
      };
    }

    const turnConfigured = iceServers.some(entryHasTurn);
    return {
      ok: true,
      iceServers,
      turnConfigured,
      status: turnConfigured ? 'ok' : 'cf-no-turn-urls',
      httpStatus: response.status,
      message: turnConfigured
        ? 'Cloudflare Realtime TURN credentials generated.'
        : 'Cloudflare ICE response contained STUN servers only (no TURN relay URLs).'
    };
  } catch (err) {
    const isTimeout = Boolean(err && err.name === 'AbortError');
    const reason = isTimeout ? 'timeout' : 'network error';
    console.warn(`Cloudflare TURN credential request failed (${reason})`);
    return {
      ok: false,
      status: isTimeout ? 'cf-timeout' : 'cf-network-error',
      httpStatus: null,
      message: `Cloudflare TURN credential request failed (${reason}).`
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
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
  const iceServers = [];
  let turnConfigured = false;
  let turnSource = 'none';
  let turnStatus = 'missing-env';
  let turnHttpStatus = null;
  let turnMessage = 'TURN_KEY_ID and TURN_API_TOKEN are not configured on the server; using STUN only.';

  const turnKeyId = String(env.TURN_KEY_ID || '').trim();
  const turnApiToken = String(env.TURN_API_TOKEN || '').trim();

  if (turnKeyId && turnApiToken) {
    const cfResult = await fetchCloudflareIceServers(turnKeyId, turnApiToken);
    turnStatus = cfResult.status;
    turnHttpStatus = cfResult.httpStatus;
    turnMessage = cfResult.message;
    if (cfResult.ok && cfResult.iceServers.length > 0) {
      iceServers.push(...cfResult.iceServers);
      turnConfigured = cfResult.turnConfigured;
      turnSource = turnConfigured ? 'cloudflare-realtime' : 'cloudflare-stun-only';
    }
  } else if (turnKeyId || turnApiToken) {
    turnMessage = !turnKeyId
      ? 'TURN_KEY_ID is missing on the server (TURN_API_TOKEN is set).'
      : 'TURN_API_TOKEN is missing on the server (TURN_KEY_ID is set).';
  }

  const customStunUrls = parseIceUrlList(env.STUN_URLS, /^stuns?:[^\s]+$/i);
  if (iceServers.length === 0) {
    const stunUrls = customStunUrls.length > 0 ? customStunUrls : DEFAULT_STUN_URLS;
    iceServers.push({ urls: stunUrls });
  } else if (customStunUrls.length > 0) {
    iceServers.push({ urls: customStunUrls });
  }

  const staticTurnUrls = parseIceUrlList(env.TURN_URLS, /^turns?:[^\s]+$/i);
  if (staticTurnUrls.length > 0) {
    const turnEntry = { urls: staticTurnUrls };
    const turnUser = String(env.TURN_USERNAME || '').trim();
    const turnCred = String(env.TURN_CREDENTIAL || '').trim();
    if (turnUser && turnCred) {
      turnEntry.username = turnUser;
      turnEntry.credential = turnCred;
    }
    iceServers.push(turnEntry);
    turnConfigured = true;
    if (turnSource === 'none') {
      turnSource = 'static-env';
      turnStatus = 'ok';
      turnMessage = 'Static TURN_URLS relay configured.';
    }
  }

  const rawWs = String(env.DISCUSSION_WS_URL || env.DISCUSSION_WS || '').trim();
  const wsMeta = normalizeWsUrl(rawWs);

  return {
    iceServers,
    turnConfigured,
    turnSource,
    turnStatus,
    turnHttpStatus,
    turnMessage,
    wsConfigured: wsMeta.wsConfigured,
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
