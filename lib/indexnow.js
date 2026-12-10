export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/IndexNow';
export const SITE_ORIGIN = 'https://afriwidget.com';
export const SITE_HOST = 'afriwidget.com';
export const MAX_URLS_PER_BATCH = 10000;

const BLOCKED_PATH_PREFIXES = [
  '/api/',
  '/ws/',
  '/.netlify/',
  '/community/admin',
  '/discussion/admin',
  '/discussion/room/'
];

const BLOCKED_EXACT_PATHS = new Set([
  '/_headers',
  '/_redirects',
  '/_routes.json',
  '/404',
  '/404.html'
]);

const PRIVATE_QUERY_KEYS = ['room', 'invite', 'session', 'code', 'token'];

export function isValidIndexNowKey(key) {
  return typeof key === 'string' && /^[a-zA-Z0-9-]{8,128}$/.test(key.trim());
}

export function maskIndexNowKey(key) {
  const s = String(key || '').trim();
  if (!s) return '(missing)';
  if (s.length <= 8) return `${s.slice(0, 2)}***`;
  return `${s.slice(0, 4)}***${s.slice(-4)}`;
}

export function buildKeyLocation(key, origin = SITE_ORIGIN) {
  const cleanOrigin = String(origin || SITE_ORIGIN).replace(/\/+$/, '');
  return `${cleanOrigin}/${String(key || '').trim()}.txt`;
}

export function normalizeAfriWidgetUrl(input, origin = SITE_ORIGIN) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  let parsed;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      parsed = new URL(trimmed);
    } else if (trimmed.startsWith('/')) {
      parsed = new URL(trimmed, origin);
    } else {
      parsed = new URL(`/${trimmed}`, origin);
    }
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const targetHost = new URL(origin).hostname.toLowerCase();
  const urlHost = parsed.hostname.toLowerCase();
  if (urlHost !== targetHost && urlHost !== `www.${targetHost}`) {
    return null;
  }

  parsed.protocol = 'https:';
  parsed.hostname = targetHost;
  parsed.port = '';
  parsed.hash = '';

  const p = parsed.pathname || '/';
  if (BLOCKED_EXACT_PATHS.has(p)) return null;
  for (const prefix of BLOCKED_PATH_PREFIXES) {
    if (p.startsWith(prefix)) return null;
  }
  if (/^\/google[a-z0-9]+\.html$/i.test(p)) return null;

  for (const qk of PRIVATE_QUERY_KEYS) {
    if (parsed.searchParams.has(qk)) return null;
  }
  if (parsed.searchParams.get('mode') === 'private') return null;

  return parsed.toString();
}

export function deduplicateUrls(urls, origin = SITE_ORIGIN) {
  const seen = new Set();
  const clean = [];
  for (const raw of urls || []) {
    const normalized = normalizeAfriWidgetUrl(raw, origin);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      clean.push(normalized);
    }
  }
  return clean;
}

export function chunkUrls(urls, chunkSize = MAX_URLS_PER_BATCH) {
  const size = Math.max(1, Math.min(MAX_URLS_PER_BATCH, Number(chunkSize) || MAX_URLS_PER_BATCH));
  const chunks = [];
  for (let i = 0; i < urls.length; i += size) {
    chunks.push(urls.slice(i, i + size));
  }
  return chunks;
}

export function interpretIndexNowResponse(status, rawBody = '') {
  const code = Number(status);
  const snippet = String(rawBody || '').trim().slice(0, 300);
  if (code === 200) {
    return { ok: true, retryable: false, meaning: 'OK — URL(s) submitted successfully.', body: snippet };
  }
  if (code === 202) {
    return {
      ok: true,
      retryable: false,
      meaning: 'Accepted — URL(s) received; IndexNow key verification pending or queued.',
      body: snippet
    };
  }
  if (code === 400) {
    return { ok: false, retryable: false, meaning: 'Bad Request — Invalid JSON payload or URL syntax.', body: snippet };
  }
  if (code === 403) {
    return {
      ok: false,
      retryable: false,
      meaning: 'Forbidden — IndexNow key invalid or verification file not accessible at keyLocation.',
      body: snippet
    };
  }
  if (code === 422) {
    return {
      ok: false,
      retryable: false,
      meaning: 'Unprocessable Entity — Submitted URLs do not match host or key schema.',
      body: snippet
    };
  }
  if (code === 429) {
    return {
      ok: false,
      retryable: true,
      meaning: 'Too Many Requests — Rate limit or duplicate spam guard triggered; retry with backoff.',
      body: snippet
    };
  }
  if (code >= 500) {
    return {
      ok: false,
      retryable: true,
      meaning: `Server Error (HTTP ${code}) — Transient IndexNow endpoint issue; retryable.`,
      body: snippet
    };
  }
  return {
    ok: false,
    retryable: false,
    meaning: `Unexpected HTTP ${code} response from IndexNow.`,
    body: snippet
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function verifyKeyFileLive({
  key,
  keyLocation,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000
}) {
  const cleanKey = String(key || '').trim();
  if (!isValidIndexNowKey(cleanKey)) {
    return { ok: false, status: 0, matched: false, error: 'Invalid IndexNow API key format.' };
  }
  const url = keyLocation || buildKeyLocation(cleanKey);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { 'User-Agent': 'AfriWidget-IndexNow-Verifier/1.0' },
      signal: controller ? controller.signal : undefined
    });
    const text = (await res.text()).trim();
    const matched = res.status === 200 && text === cleanKey;
    return {
      ok: matched,
      status: res.status,
      matched,
      contentType: res.headers?.get?.('content-type') || '',
      bodyLength: text.length,
      error: matched ? null : `HTTP ${res.status}; body ${text === cleanKey ? 'matches' : 'does not match expected key'}.`
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      matched: false,
      error: err?.message || 'Network error fetching key verification file'
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function submitIndexNowBatch({
  urls,
  key,
  host = SITE_HOST,
  keyLocation,
  endpoint = INDEXNOW_ENDPOINT,
  fetchImpl = globalThis.fetch,
  maxRetries = 2,
  retryBaseDelayMs = 1200,
  timeoutMs = 15000
}) {
  const cleanKey = String(key || '').trim();
  if (!isValidIndexNowKey(cleanKey)) {
    return {
      ok: false,
      endpoint,
      submittedCount: 0,
      batches: [],
      errors: ['IndexNow API key is missing or invalid.']
    };
  }

  const origin = `https://${host}`;
  const cleanUrls = deduplicateUrls(urls, origin);
  if (cleanUrls.length === 0) {
    return {
      ok: true,
      endpoint,
      submittedCount: 0,
      batches: [],
      errors: []
    };
  }

  const resolvedKeyLocation = keyLocation || buildKeyLocation(cleanKey, origin);
  const chunks = chunkUrls(cleanUrls, MAX_URLS_PER_BATCH);
  const batchReports = [];
  const errors = [];
  let submittedCount = 0;

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    const payload = {
      host,
      key: cleanKey,
      keyLocation: resolvedKeyLocation,
      urlList: chunk
    };

    let attempt = 0;
    let finalReport = null;

    while (attempt <= maxRetries) {
      attempt++;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'User-Agent': 'AfriWidget-IndexNow-Client/1.0'
          },
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined
        });

        const rawBody = await res.text().catch(() => '');
        const parsed = interpretIndexNowResponse(res.status, rawBody);
        finalReport = {
          batchIndex: idx + 1,
          urlCount: chunk.length,
          status: res.status,
          statusText: res.statusText || '',
          ok: parsed.ok,
          retryable: parsed.retryable,
          meaning: parsed.meaning,
          body: parsed.body,
          attempts: attempt
        };

        if (parsed.ok || !parsed.retryable || attempt > maxRetries) {
          break;
        }

        const retryAfterRaw = res.headers?.get?.('retry-after');
        const retryAfterSec = retryAfterRaw && /^\d+$/.test(retryAfterRaw.trim()) ? Number(retryAfterRaw.trim()) : 0;
        const delay = retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 10000) : retryBaseDelayMs * Math.pow(2, attempt - 1);
        await sleep(delay);
      } catch (err) {
        finalReport = {
          batchIndex: idx + 1,
          urlCount: chunk.length,
          status: 0,
          statusText: '',
          ok: false,
          retryable: true,
          meaning: `Network error: ${err?.message || 'Request failed'}`,
          body: '',
          attempts: attempt
        };
        if (attempt > maxRetries) break;
        await sleep(retryBaseDelayMs * Math.pow(2, attempt - 1));
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    batchReports.push(finalReport);
    if (finalReport.ok) {
      submittedCount += chunk.length;
    } else {
      errors.push(`Batch ${idx + 1}: ${finalReport.meaning}`);
    }
  }

  return {
    ok: errors.length === 0,
    endpoint,
    submittedCount,
    totalBatches: chunks.length,
    batches: batchReports,
    errors,
    keyPreview: maskIndexNowKey(cleanKey)
  };
}
