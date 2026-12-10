import {
  INDEXNOW_ENDPOINT,
  SITE_HOST,
  SITE_ORIGIN,
  buildKeyLocation,
  deduplicateUrls,
  isValidIndexNowKey,
  maskIndexNowKey,
  submitIndexNowBatch,
  verifyKeyFileLive
} from '../../lib/indexnow.js';

const RECENT_SUBMISSIONS = new Map();
const COOLDOWN_MS = 15 * 60 * 1000;
const MAX_CACHE_SIZE = 2000;

function isAllowedOrigin(origin, request) {
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    const reqUrl = request && request.url ? new URL(request.url) : null;
    if (reqUrl && parsedOrigin.origin === reqUrl.origin) return true;
    const host = parsedOrigin.hostname.toLowerCase();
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

function buildHeaders(request) {
  const origin = request?.headers?.get?.('origin') || '';
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'X-Robots-Tag': 'noindex, nofollow',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
  }
  return headers;
}

function getEnv(env, key) {
  if (env && typeof env[key] === 'string' && env[key].trim()) {
    return env[key].trim();
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string' && process.env[key].trim()) {
    return process.env[key].trim();
  }
  return '';
}

async function sha256Bytes(value) {
  const data = new TextEncoder().encode(String(value));
  const buf = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(buf);
}

async function constantTimeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = ha.length ^ hb.length;
  for (let i = 0; i < ha.length; i++) {
    diff |= ha[i] ^ hb[i];
  }
  return diff === 0 && String(a).length === String(b).length;
}

async function authorizeRequest(request, env) {
  const secrets = [
    getEnv(env, 'INDEXNOW_ADMIN_SECRET'),
    getEnv(env, 'COMMUNITY_ADMIN_PASSWORD'),
    getEnv(env, 'DISCUSSION_ADMIN_PASSWORD')
  ].filter(Boolean);

  if (secrets.length === 0) {
    return {
      ok: false,
      status: 503,
      error: 'Admin authorization secret is not configured on this environment.'
    };
  }

  const authHeader = request.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : '';
  if (!token) {
    return { ok: false, status: 401, error: 'Missing Bearer authorization token.' };
  }

  for (const secret of secrets) {
    if (await constantTimeEqual(token, secret)) {
      return { ok: true };
    }
  }
  return { ok: false, status: 401, error: 'Invalid authorization token.' };
}

function pruneCache(nowMs) {
  if (RECENT_SUBMISSIONS.size <= MAX_CACHE_SIZE) return;
  for (const [k, ts] of RECENT_SUBMISSIONS.entries()) {
    if (nowMs - ts >= COOLDOWN_MS) RECENT_SUBMISSIONS.delete(k);
  }
  if (RECENT_SUBMISSIONS.size > MAX_CACHE_SIZE) {
    RECENT_SUBMISSIONS.clear();
  }
}

export async function onRequestOptions(context) {
  const headers = buildHeaders(context.request);
  const origin = context.request.headers.get('origin');
  if (origin && !isAllowedOrigin(origin, context.request)) {
    return new Response(null, { status: 403, headers });
  }
  return new Response(null, { status: 204, headers });
}

export async function onRequestGet(context) {
  const { request, env = {} } = context;
  const headers = buildHeaders(request);

  const origin = request.headers.get('origin');
  if (origin && !isAllowedOrigin(origin, request)) {
    return new Response(JSON.stringify({ error: 'Origin forbidden' }), { status: 403, headers });
  }

  const auth = await authorizeRequest(request, env);
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), { status: auth.status, headers });
  }

  const key = getEnv(env, 'INDEXNOW_KEY');
  const configured = isValidIndexNowKey(key);
  const reqUrl = new URL(request.url);
  let liveCheck = null;

  if (configured && reqUrl.searchParams.get('verify') === '1') {
    liveCheck = await verifyKeyFileLive({
      key,
      keyLocation: buildKeyLocation(key, SITE_ORIGIN)
    });
  }

  return new Response(
    JSON.stringify({
      ok: configured,
      configured,
      endpoint: INDEXNOW_ENDPOINT,
      host: SITE_HOST,
      keyPreview: maskIndexNowKey(key),
      liveKeyVerification: liveCheck
    }),
    { status: 200, headers }
  );
}

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const headers = buildHeaders(request);

  const origin = request.headers.get('origin');
  if (origin && !isAllowedOrigin(origin, request)) {
    return new Response(JSON.stringify({ error: 'Origin forbidden' }), { status: 403, headers });
  }

  const auth = await authorizeRequest(request, env);
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), { status: auth.status, headers });
  }

  const key = getEnv(env, 'INDEXNOW_KEY');
  if (!isValidIndexNowKey(key)) {
    return new Response(
      JSON.stringify({ error: 'INDEXNOW_KEY environment variable is not configured on the server.' }),
      { status: 503, headers }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), { status: 400, headers });
  }

  const rawList = [];
  if (typeof body?.url === 'string') rawList.push(body.url);
  if (Array.isArray(body?.urls)) rawList.push(...body.urls);

  const normalized = deduplicateUrls(rawList, SITE_ORIGIN);
  if (normalized.length === 0) {
    return new Response(
      JSON.stringify({ error: 'Provide at least one valid public https://afriwidget.com URL.' }),
      { status: 400, headers }
    );
  }

  const force = Boolean(body?.force);
  const nowMs = Date.now();
  pruneCache(nowMs);

  const toSubmit = [];
  let skippedDuplicates = 0;

  for (const url of normalized) {
    const prevTs = RECENT_SUBMISSIONS.get(url);
    if (!force && prevTs && nowMs - prevTs < COOLDOWN_MS) {
      skippedDuplicates++;
    } else {
      toSubmit.push(url);
    }
  }

  if (toSubmit.length === 0) {
    return new Response(
      JSON.stringify({
        ok: true,
        skipped: true,
        endpoint: INDEXNOW_ENDPOINT,
        submittedCount: 0,
        skippedDuplicates,
        reason: 'All requested URLs were already submitted within the duplicate-prevention window.'
      }),
      { status: 200, headers }
    );
  }

  const result = await submitIndexNowBatch({
    urls: toSubmit,
    key,
    host: SITE_HOST,
    keyLocation: buildKeyLocation(key, SITE_ORIGIN),
    endpoint: INDEXNOW_ENDPOINT
  });

  if (result.ok) {
    for (const u of toSubmit) {
      RECENT_SUBMISSIONS.set(u, nowMs);
    }
  }

  return new Response(
    JSON.stringify({
      ok: result.ok,
      endpoint: result.endpoint,
      submittedCount: result.submittedCount,
      skippedDuplicates,
      totalBatches: result.totalBatches,
      batches: result.batches,
      errors: result.errors,
      keyPreview: result.keyPreview,
      timestamp: new Date(nowMs).toISOString()
    }),
    { status: result.ok ? 200 : 502, headers }
  );
}
