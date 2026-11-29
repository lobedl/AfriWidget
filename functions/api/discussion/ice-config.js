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
const SAFE_KEY_ID_PATTERN = /^[a-zA-Z0-9_-]{4,128}$/;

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

  let urls = null;
  if (typeof entry.urls === 'string') {
    const trimmed = entry.urls.trim();
    if (ICE_URL_PATTERN.test(trimmed)) {
      urls = trimmed;
    }
  } else if (Array.isArray(entry.urls)) {
    const cleaned = entry.urls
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
  return normalized;
}

function entryHasTurn(entry) {
  if (!entry) return false;
  const list = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
  return list.some((u) => /^turns?:/i.test(String(u || ''))) || Boolean(entry.username && entry.credential);
}

async function fetchCloudflareIceServers(turnKeyId, turnApiToken) {
  if (!SAFE_KEY_ID_PATTERN.test(turnKeyId) || !turnApiToken) {
    return null;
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

    if (!response.ok) {
      console.warn(`Cloudflare TURN credential request returned HTTP ${response.status}`);
      return null;
    }

    const payload = await response.json();
    const rawServers = Array.isArray(payload && payload.iceServers)
      ? payload.iceServers
      : (payload && payload.iceServers && typeof payload.iceServers === 'object' ? [payload.iceServers] : []);

    const iceServers = rawServers.map(normalizeIceServerEntry).filter(Boolean);
    if (iceServers.length === 0) {
      return null;
    }

    return {
      iceServers,
      turnConfigured: iceServers.some(entryHasTurn)
    };
  } catch (err) {
    const reason = err && err.name === 'AbortError' ? 'timeout' : 'network error';
    console.warn(`Cloudflare TURN credential request failed (${reason})`);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function buildIceConfig(rawEnv) {
  const env = rawEnv || process.env || {};
  const iceServers = [];
  let turnConfigured = false;

  const turnKeyId = String(env.TURN_KEY_ID || '').trim();
  const turnApiToken = String(env.TURN_API_TOKEN || '').trim();

  if (turnKeyId && turnApiToken) {
    const cfResult = await fetchCloudflareIceServers(turnKeyId, turnApiToken);
    if (cfResult && cfResult.iceServers.length > 0) {
      iceServers.push(...cfResult.iceServers);
      turnConfigured = cfResult.turnConfigured;
    }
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
  }

  const wsOverride = String(env.DISCUSSION_WS_URL || '').trim();
  return {
    iceServers,
    turnConfigured,
    wsUrl: /^wss?:\/\/[^\s]+$/i.test(wsOverride) ? wsOverride : null
  };
}

export async function onRequestGet(context) {
  const env = (context && context.env) || process.env || {};
  const config = await buildIceConfig(env);

  return new Response(JSON.stringify(config), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow'
    }
  });
}
