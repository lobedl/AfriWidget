const TEXT_ENCODER = new TextEncoder();

export const DEFAULT_WORKER_MAX_CONNECTIONS = 250;
export const DEFAULT_MAX_REPLAY_SKEW_MS = 60000;
export const DEFAULT_ADMIN_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const DEFAULT_ANON_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const RANDOM_PAIR_COOLDOWN_MS = 5 * 60 * 1000;

export function getEnvValue(env, key) {
  if (env && typeof env === 'object' && env[key] !== undefined && env[key] !== null) {
    const v = String(env[key]).trim();
    if (v) return v;
  }
  if (typeof globalThis.process !== 'undefined' && globalThis.process && globalThis.process.env) {
    const pv = globalThis.process.env[key];
    if (pv !== undefined && pv !== null) {
      const v = String(pv).trim();
      if (v) return v;
    }
  }
  return '';
}

export function stripControlChars(value) {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F-\u009F]/g, '');
}

export function sanitizeWorkerLabel(raw, fallback = '') {
  const cleaned = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 64);
}

export function clampMaxConnections(raw, fallback = DEFAULT_WORKER_MAX_CONNECTIONS) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 10) return fallback;
  return Math.min(Math.floor(num), 100000);
}

export const UNKNOWN_COUNTRY_LABEL = 'Unknown country';
export const DEFAULT_RANDOM_USERNAME = 'Anonymous';

let cachedRegionDisplayNames = null;
function getRegionDisplayNames() {
  if (cachedRegionDisplayNames) return cachedRegionDisplayNames;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      cachedRegionDisplayNames = new Intl.DisplayNames(['en'], { type: 'region' });
      return cachedRegionDisplayNames;
    }
  } catch {
    cachedRegionDisplayNames = null;
  }
  return null;
}

export function resolveCountryNameFromCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1' || code === 'XZ' || code === 'ZZ') {
    return UNKNOWN_COUNTRY_LABEL;
  }
  try {
    const formatter = getRegionDisplayNames();
    const resolved = formatter ? formatter.of(code) : '';
    if (resolved && resolved.toUpperCase() !== code && !/unknown region/i.test(resolved)) {
      return resolved;
    }
  } catch {
    // ignore Intl lookup failures
  }
  return UNKNOWN_COUNTRY_LABEL;
}

export function detectCountryFromRequest(request) {
  if (!request) return UNKNOWN_COUNTRY_LABEL;
  const cfCountry = request.cf && typeof request.cf === 'object' ? request.cf.country : '';
  let headerCountry = '';
  if (request.headers) {
    if (typeof request.headers.get === 'function') {
      headerCountry = request.headers.get('cf-ipcountry') || request.headers.get('CF-IPCountry') || '';
    } else if (typeof request.headers === 'object') {
      headerCountry = request.headers['cf-ipcountry'] || request.headers['CF-IPCountry'] || '';
    }
  }
  return resolveCountryNameFromCode(cfCountry || headerCountry);
}

export function isPrivateOrBlockedHostname(hostname, allowLoopback = false) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  const isLoopbackName =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

  if (isLoopbackName) {
    return !allowLoopback;
  }

  if (
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }

  if (host.includes(':')) {
    if (
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('ff') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }

  return false;
}

export function normalizeWorkerBaseUrl(rawInput, options = {}) {
  const allowInsecureLocalDev = Boolean(options && options.allowInsecureLocalDev);
  const raw = String(rawInput || '').trim();
  if (!raw || raw.length > 512) {
    return { ok: false, error: 'Worker URL must be a non-empty HTTPS endpoint URL.' };
  }

  let candidate = raw;
  if (/^wss:\/\//i.test(candidate)) {
    candidate = 'https://' + candidate.slice('wss://'.length);
  } else if (/^ws:\/\//i.test(candidate)) {
    candidate = 'http://' + candidate.slice('ws://'.length);
  } else if (!/^https?:\/\//i.test(candidate) && /^[a-z0-9.-]+(?::\d+)?(\/.*)?$/i.test(candidate)) {
    candidate = 'https://' + candidate;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Worker URL is not a valid URL.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Worker URL must not contain embedded credentials.' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'Worker URL must not include query strings or hash fragments.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

  if (parsed.protocol !== 'https:') {
    if (!(allowInsecureLocalDev && parsed.protocol === 'http:' && isLoopback)) {
      return { ok: false, error: 'Worker URL must use HTTPS (or wss://).' };
    }
  }

  if (isPrivateOrBlockedHostname(host, allowInsecureLocalDev)) {
    return { ok: false, error: 'Worker URL points to a blocked private or internal network address.' };
  }

  let cleanPath = (parsed.pathname || '').replace(/\/+$/, '');
  if (cleanPath.endsWith('/ws/discussion')) {
    cleanPath = cleanPath.slice(0, -'/ws/discussion'.length);
  } else if (cleanPath.endsWith('/health')) {
    cleanPath = cleanPath.slice(0, -'/health'.length);
  }

  const httpOrigin = `${parsed.protocol}//${parsed.host}${cleanPath}`;
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${wsProto}//${parsed.host}${cleanPath}/ws/discussion`;

  return {
    ok: true,
    httpOrigin,
    wsUrl,
    host: parsed.host.toLowerCase(),
    hostname: host
  };
}

export async function sha256Hex(input) {
  const bytes = typeof input === 'string' ? TEXT_ENCODER.encode(input) : new Uint8Array(input || 0);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

export async function deriveWorkerIdFromUrl(httpOrigin) {
  const hex = await sha256Hex(httpOrigin);
  let hostPart = 'worker';
  try {
    hostPart = new URL(httpOrigin).hostname.replace(/[^a-z0-9]/gi, '').slice(0, 14).toLowerCase() || 'worker';
  } catch {
    hostPart = 'worker';
  }
  return `w_${hostPart}_${hex.slice(0, 8)}`;
}

export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex) {
  const clean = String(hex || '').trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
    return null;
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomHex(byteLength = 16) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function constantTimeEqualStrings(a, b) {
  const strA = String(a ?? '');
  const strB = String(b ?? '');
  const bytesA = TEXT_ENCODER.encode(strA);
  const bytesB = TEXT_ENCODER.encode(strB);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] || 0) ^ (bytesB[i] || 0);
  }
  return diff === 0;
}

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, TEXT_ENCODER.encode(String(message)));
  return bytesToHex(new Uint8Array(sig));
}

export function bytesToBase64Url(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64u) {
  const clean = String(b64u || '').trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(clean)) return null;
  const padded = clean.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((clean.length + 3) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function isValidEcdsaPublicKeyJwk(jwk) {
  if (!jwk || typeof jwk !== 'object') return false;
  return (
    jwk.kty === 'EC' &&
    jwk.crv === 'P-256' &&
    typeof jwk.x === 'string' &&
    /^[a-zA-Z0-9_-]{32,128}$/.test(jwk.x) &&
    typeof jwk.y === 'string' &&
    /^[a-zA-Z0-9_-]{32,128}$/.test(jwk.y)
  );
}

export async function generateEcdsaKeyPairJwks() {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return { privateKeyJwk, publicKeyJwk };
}

export async function signEcdsaPayload(privateKeyJwk, message) {
  const key = await crypto.subtle.importKey(
    'jwk',
    privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    TEXT_ENCODER.encode(String(message))
  );
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function verifyEcdsaPayload(publicKeyJwk, message, sigB64Url) {
  if (!isValidEcdsaPublicKeyJwk(publicKeyJwk)) return false;
  const sigBytes = base64UrlToBytes(sigB64Url);
  if (!sigBytes || sigBytes.length === 0) return false;
  try {
    const publicOnly = {
      kty: 'EC',
      crv: 'P-256',
      x: publicKeyJwk.x,
      y: publicKeyJwk.y,
      ext: true
    };
    const key = await crypto.subtle.importKey(
      'jwk',
      publicOnly,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      sigBytes,
      TEXT_ENCODER.encode(String(message))
    );
  } catch {
    return false;
  }
}

export async function buildEcdsaSignedHeaders({
  privateKeyJwk,
  senderId = 'coord',
  method = 'POST',
  pathAndQuery = '/',
  bodyText = '',
  timestamp = null,
  nonce = null
}) {
  const ts = timestamp ? String(timestamp) : String(Date.now());
  const reqNonce = nonce ? String(nonce) : randomHex(16);
  const bodyHash = await sha256Hex(bodyText || '');
  const canonical = `${ts}\n${reqNonce}\n${method.toUpperCase()}\n${pathAndQuery}\n${bodyHash}`;
  const coordSig = await signEcdsaPayload(privateKeyJwk, canonical);
  return {
    'X-Afri-Timestamp': ts,
    'X-Afri-Nonce': reqNonce,
    'X-Afri-Sender': String(senderId || 'coord'),
    'X-Afri-Coord-Sig': coordSig
  };
}

export async function verifyEcdsaSignedRequest(request, bodyText, publicKeyJwk, replayChecker, maxSkewMs = DEFAULT_MAX_REPLAY_SKEW_MS) {
  if (!isValidEcdsaPublicKeyJwk(publicKeyJwk)) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Invalid Coordinator public key.' };
  }
  const tsRaw = request.headers.get('x-afri-timestamp');
  const nonce = String(request.headers.get('x-afri-nonce') || '').trim();
  const sender = String(request.headers.get('x-afri-sender') || '').trim();
  const coordSig = String(request.headers.get('x-afri-coord-sig') || '').trim();

  if (!tsRaw || !nonce || !sender || !coordSig || !/^[0-9a-f]{16,128}$/.test(nonce) || !/^[a-zA-Z0-9_-]{32,256}$/.test(coordSig)) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Missing or malformed Coordinator signature headers.' };
  }

  const ts = Number(tsRaw);
  const now = Date.now();
  if (!Number.isFinite(ts) || Math.abs(now - ts) > maxSkewMs) {
    return { ok: false, status: 401, code: 'TIMESTAMP_EXPIRED', error: 'Signed request timestamp outside allowed window.' };
  }

  const url = new URL(request.url);
  const pathAndQuery = `${url.pathname}${url.search}`;
  const bodyHash = await sha256Hex(bodyText || '');
  const canonical = `${tsRaw}\n${nonce}\n${request.method.toUpperCase()}\n${pathAndQuery}\n${bodyHash}`;

  const valid = await verifyEcdsaPayload(publicKeyJwk, canonical, coordSig);
  if (!valid) {
    return { ok: false, status: 401, code: 'INVALID_SIGNATURE', error: 'Invalid Coordinator ECDSA signature.' };
  }

  if (typeof replayChecker === 'function') {
    const fresh = await replayChecker(nonce, ts);
    if (!fresh) {
      return { ok: false, status: 401, code: 'REPLAY_DETECTED', error: 'Replayed signed request nonce rejected.' };
    }
  }

  return { ok: true, sender, nonce, timestamp: ts };
}

export async function buildSignedHeaders({
  secret,
  senderId = 'coord',
  method = 'POST',
  pathAndQuery = '/',
  bodyText = ''
}) {
  const timestamp = String(Date.now());
  const nonce = randomHex(16);
  const bodyHash = await sha256Hex(bodyText || '');
  const canonical = `${timestamp}\n${nonce}\n${method.toUpperCase()}\n${pathAndQuery}\n${bodyHash}`;
  const signature = await hmacSha256Hex(secret, canonical);
  return {
    'X-Afri-Timestamp': timestamp,
    'X-Afri-Nonce': nonce,
    'X-Afri-Sender': String(senderId || 'coord'),
    'X-Afri-Signature': signature
  };
}

export async function verifySignedRequest(request, bodyText, secrets, replayChecker, maxSkewMs = DEFAULT_MAX_REPLAY_SKEW_MS) {
  const validSecrets = Array.isArray(secrets)
    ? secrets.map((s) => String(s || '').trim()).filter(Boolean)
    : (secrets ? [String(secrets).trim()].filter(Boolean) : []);

  if (validSecrets.length === 0) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Worker authentication is required.' };
  }

  const tsRaw = request.headers.get('x-afri-timestamp');
  const nonce = String(request.headers.get('x-afri-nonce') || '').trim();
  const sender = String(request.headers.get('x-afri-sender') || '').trim();
  const signature = String(request.headers.get('x-afri-signature') || '').trim().toLowerCase();

  if (!tsRaw || !nonce || !sender || !signature || !/^[0-9a-f]{16,128}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(signature)) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Missing or malformed Worker signature headers.' };
  }

  const ts = Number(tsRaw);
  const now = Date.now();
  if (!Number.isFinite(ts) || Math.abs(now - ts) > maxSkewMs) {
    return { ok: false, status: 401, code: 'TIMESTAMP_EXPIRED', error: 'Signed request timestamp outside allowed window.' };
  }

  const url = new URL(request.url);
  const pathAndQuery = `${url.pathname}${url.search}`;
  const bodyHash = await sha256Hex(bodyText || '');
  const canonical = `${tsRaw}\n${nonce}\n${request.method.toUpperCase()}\n${pathAndQuery}\n${bodyHash}`;

  let signatureMatched = false;
  for (const secret of validSecrets) {
    const expected = await hmacSha256Hex(secret, canonical);
    if (constantTimeEqualStrings(expected, signature)) {
      signatureMatched = true;
      break;
    }
  }

  if (!signatureMatched) {
    return { ok: false, status: 401, code: 'INVALID_SIGNATURE', error: 'Invalid Worker HMAC signature.' };
  }

  if (typeof replayChecker === 'function') {
    const fresh = await replayChecker(nonce, ts);
    if (!fresh) {
      return { ok: false, status: 401, code: 'REPLAY_DETECTED', error: 'Replayed signed request nonce rejected.' };
    }
  }

  return { ok: true, sender, nonce, timestamp: ts };
}

export async function signedWorkerFetch(baseUrl, pathAndQuery, options = {}) {
  const {
    method = 'POST',
    body = undefined,
    secret,
    ecdsaPrivateKeyJwk = null,
    senderId = 'coord',
    timeoutMs = 6000,
    headers: extraHeaders = {}
  } = options;

  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const normalizedPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  const targetUrl = `${cleanBase}${normalizedPath}`;

  let bodyText = '';
  const headers = { ...extraHeaders };
  if (body !== undefined && body !== null && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
    bodyText = typeof body === 'string' ? body : JSON.stringify(body);
    if (!headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
    }
  }

  if (secret || ecdsaPrivateKeyJwk) {
    const timestamp = String(Date.now());
    const nonce = randomHex(16);
    const bodyHash = await sha256Hex(bodyText || '');
    const canonical = `${timestamp}\n${nonce}\n${method.toUpperCase()}\n${normalizedPath}\n${bodyHash}`;
    headers['X-Afri-Timestamp'] = timestamp;
    headers['X-Afri-Nonce'] = nonce;
    headers['X-Afri-Sender'] = String(senderId || 'coord');
    if (secret) {
      headers['X-Afri-Signature'] = await hmacSha256Hex(secret, canonical);
    }
    if (ecdsaPrivateKeyJwk) {
      headers['X-Afri-Coord-Sig'] = await signEcdsaPayload(ecdsaPrivateKeyJwk, canonical);
    }
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller && timeoutMs > 0
    ? setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore
        }
      }, timeoutMs)
    : null;

  try {
    const init = {
      method: method.toUpperCase(),
      headers
    };
    if (controller) {
      init.signal = controller.signal;
    }
    if (bodyText && init.method !== 'GET' && init.method !== 'HEAD') {
      init.body = bodyText;
    }
    const response = await fetch(targetUrl, init);
    return response;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function hashPasswordPbkdf2(password, existingSaltHex = null) {
  const saltHex = existingSaltHex || randomHex(16);
  const saltBytes = hexToBytes(saltHex);
  const iterations = 100000;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(String(password)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  return `pbkdf2_sha256$${iterations}$${saltHex}$${hashHex}`;
}

export async function verifyPasswordPbkdf2(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
    return false;
  }
  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  const saltBytes = hexToBytes(saltHex);
  if (!Number.isFinite(iterations) || iterations < 10000 || !saltBytes || !expectedHex) {
    return false;
  }
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(String(password)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
  const actualHex = bytesToHex(new Uint8Array(derivedBits));
  return constantTimeEqualStrings(actualHex, expectedHex);
}

export async function mintAdminToken(signingSecret, ttlMs = DEFAULT_ADMIN_SESSION_TTL_MS) {
  const now = Date.now();
  const payload = {
    sub: 'afriwidget-admin',
    iat: now,
    exp: now + ttlMs,
    jti: randomHex(12)
  };
  const payloadStr = JSON.stringify(payload);
  const payloadB64 = btoa(payloadStr).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sigHex = await hmacSha256Hex(signingSecret, payloadB64);
  return `${payloadB64}.${sigHex}`;
}

export async function verifyAdminToken(token, signingSecret) {
  if (!token || !signingSecret || typeof token !== 'string') {
    return null;
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigHex = token.slice(dotIdx + 1).trim().toLowerCase();
  if (!/^[a-zA-Z0-9_-]+$/.test(payloadB64) || !/^[0-9a-f]{64}$/.test(sigHex)) {
    return null;
  }
  const expectedSig = await hmacSha256Hex(signingSecret, payloadB64);
  if (!constantTimeEqualStrings(expectedSig, sigHex)) {
    return null;
  }
  try {
    const padded = payloadB64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((payloadB64.length + 3) % 4);
    const parsed = JSON.parse(atob(padded));
    if (!parsed || parsed.sub !== 'afriwidget-admin' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function deriveSessionKeyFromSecret(clusterSecret) {
  if (!clusterSecret) return '';
  return hmacSha256Hex(clusterSecret, 'afriwidget-admin-session-v1');
}

export async function deriveParticipantSessionKeyFromSecret(clusterSecret) {
  if (!clusterSecret) return '';
  return hmacSha256Hex(clusterSecret, 'afriwidget-rc-session-v1');
}

export function sanitizeParticipantKey(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^p_[a-zA-Z0-9_-]{8,64}$/.test(trimmed)) return '';
  return trimmed;
}

export function normalizeRandomPairKey(keyA, keyB) {
  const a = sanitizeParticipantKey(keyA);
  const b = sanitizeParticipantKey(keyB);
  if (!a || !b || a === b) return null;
  const [peerA, peerB] = a < b ? [a, b] : [b, a];
  return {
    pairKey: `${peerA}::${peerB}`,
    peerA,
    peerB
  };
}

export function extractSessionTokenFromRequest(request) {
  if (!request) return '';
  try {
    if (request.url) {
      const parsedUrl = new URL(request.url, 'http://localhost');
      const qp = parsedUrl.searchParams.get('session');
      if (qp && qp.trim() && qp.length <= 1024) {
        return qp.trim();
      }
    }
  } catch {
    // ignore malformed URL
  }
  try {
    if (request.headers) {
      const hdr = typeof request.headers.get === 'function'
        ? request.headers.get('x-afri-session-token')
        : request.headers['x-afri-session-token'];
      if (typeof hdr === 'string' && hdr.trim() && hdr.length <= 1024) {
        return hdr.trim();
      }
    }
  } catch {
    // ignore header read failures
  }
  return '';
}

export async function mintParticipantSessionToken(participantKey, signingSecrets, ttlMs = DEFAULT_ANON_SESSION_TTL_MS) {
  const validSecrets = Array.isArray(signingSecrets)
    ? signingSecrets.map((s) => String(s || '').trim()).filter(Boolean)
    : (signingSecrets ? [String(signingSecrets).trim()].filter(Boolean) : []);
  const pid = sanitizeParticipantKey(participantKey) || `p_${randomHex(16)}`;
  const signingSecret = validSecrets[0] || '';
  const now = Date.now();
  const safeTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
    ? Number(ttlMs)
    : DEFAULT_ANON_SESSION_TTL_MS;
  const exp = now + safeTtl;
  if (!signingSecret) {
    return { participantKey: pid, sessionToken: '', expiresAt: exp };
  }
  const payload = {
    sub: 'afriwidget-rc-peer',
    pid,
    iat: now,
    exp
  };
  const payloadStr = JSON.stringify(payload);
  const payloadB64 = btoa(payloadStr).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sigHex = await hmacSha256Hex(signingSecret, payloadB64);
  return {
    participantKey: pid,
    sessionToken: `${payloadB64}.${sigHex}`,
    expiresAt: exp
  };
}

export async function verifyParticipantSessionToken(token, signingSecrets) {
  if (!token || typeof token !== 'string') return null;
  const validSecrets = Array.isArray(signingSecrets)
    ? signingSecrets.map((s) => String(s || '').trim()).filter(Boolean)
    : (signingSecrets ? [String(signingSecrets).trim()].filter(Boolean) : []);
  if (validSecrets.length === 0) return null;

  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigHex = token.slice(dotIdx + 1).trim().toLowerCase();
  if (!/^[a-zA-Z0-9_-]+$/.test(payloadB64) || !/^[0-9a-f]{64}$/.test(sigHex)) {
    return null;
  }

  let matched = false;
  for (const secret of validSecrets) {
    const expectedSig = await hmacSha256Hex(secret, payloadB64);
    if (constantTimeEqualStrings(expectedSig, sigHex)) {
      matched = true;
      break;
    }
  }
  if (!matched) return null;

  try {
    const padded = payloadB64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((payloadB64.length + 3) % 4);
    const parsed = JSON.parse(atob(padded));
    const pid = parsed ? sanitizeParticipantKey(parsed.pid) : '';
    if (!parsed || parsed.sub !== 'afriwidget-rc-peer' || !pid || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return {
      participantKey: pid,
      issuedAt: typeof parsed.iat === 'number' ? parsed.iat : 0,
      expiresAt: parsed.exp
    };
  } catch {
    return null;
  }
}

export function getWorker1UrlConfig(rawEnv, options = {}) {
  const rawUrl = getEnvValue(rawEnv, 'WORKER_1_URL');
  if (!rawUrl) {
    return { configured: false, ok: false, httpOrigin: '', wsUrl: null, host: '' };
  }
  const norm = normalizeWorkerBaseUrl(rawUrl, options);
  if (!norm.ok) {
    return { configured: true, ok: false, error: norm.error, httpOrigin: '', wsUrl: null, host: '' };
  }
  return {
    configured: true,
    ok: true,
    httpOrigin: norm.httpOrigin,
    wsUrl: norm.wsUrl,
    host: norm.host
  };
}

export function extractEnvWorkerConfigs(rawEnv, options = {}) {
  const env = rawEnv || {};
  const entries = [];
  const seenUrls = new Set();

  const allKeys = new Set([
    ...Object.keys(env || {}),
    ...(typeof globalThis.process !== 'undefined' && globalThis.process && globalThis.process.env
      ? Object.keys(globalThis.process.env)
      : [])
  ]);

  const sortedUrlKeys = Array.from(allKeys)
    .filter((k) => /^WORKER_([1-9]\d*)_URL$/.test(k))
    .sort((a, b) => {
      const numA = Number(a.match(/^WORKER_([1-9]\d*)_URL$/)[1]);
      const numB = Number(b.match(/^WORKER_([1-9]\d*)_URL$/)[1]);
      return numA - numB;
    });

  for (const urlKey of sortedUrlKeys) {
    const match = urlKey.match(/^WORKER_([1-9]\d*)_URL$/);
    if (!match) continue;
    const workerNumber = Number(match[1]);
    const rawUrl = getEnvValue(env, urlKey);
    if (!rawUrl) continue;

    const norm = normalizeWorkerBaseUrl(rawUrl, options);
    if (!norm.ok || seenUrls.has(norm.httpOrigin)) continue;
    seenUrls.add(norm.httpOrigin);

    entries.push({
      workerNumber,
      httpOrigin: norm.httpOrigin,
      wsUrl: norm.wsUrl,
      host: norm.host,
      label: workerNumber === 1 ? 'Worker 1 (Coordinator)' : `Worker ${workerNumber}`,
      maxConnections: DEFAULT_WORKER_MAX_CONNECTIONS,
      envKey: urlKey,
      source: 'env'
    });
  }

  return entries;
}

export function parseEnvWorkersHeader(rawHeader, options = {}) {
  if (!rawHeader || typeof rawHeader !== 'string' || rawHeader.length > 16384) {
    return [];
  }
  try {
    const parsed = JSON.parse(rawHeader);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    const seen = new Set();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const num = Number(item.workerNumber);
      if (!Number.isInteger(num) || num < 2 || num > 1000) continue;
      const norm = normalizeWorkerBaseUrl(item.httpOrigin || item.url, options);
      if (!norm.ok || seen.has(norm.httpOrigin)) continue;
      seen.add(norm.httpOrigin);
      out.push({
        workerNumber: num,
        httpOrigin: norm.httpOrigin,
        wsUrl: norm.wsUrl,
        host: norm.host,
        label: sanitizeWorkerLabel(item.label, `Worker ${num}`),
        maxConnections: clampMaxConnections(item.maxConnections, DEFAULT_WORKER_MAX_CONNECTIONS),
        envKey: /^WORKER_([1-9]\d*)_URL$/.test(String(item.envKey || '')) ? String(item.envKey) : `WORKER_${num}_URL`,
        source: 'env'
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function selectWorkerCandidates(workers, options = {}) {
  const {
    now = Date.now(),
    maxCandidates = 6,
    recentDispatchPenaltyFn = null
  } = options;

  const eligible = [];
  for (const w of workers || []) {
    if (!w || w.enabled === false) continue;
    if (w.status === 'offline') continue;
    if (w.cooldownUntil && w.cooldownUntil > now) continue;

    const maxConn = clampMaxConnections(w.maxConnections, DEFAULT_WORKER_MAX_CONNECTIONS);
    const active = Math.max(0, Number(w.activeConnections || 0));
    if (active >= maxConn) continue;

    const dispatchPenalty = typeof recentDispatchPenaltyFn === 'function'
      ? Math.max(0, Number(recentDispatchPenaltyFn(w.id) || 0))
      : 0;
    const effectiveConn = active + dispatchPenalty * 1.5;
    const utilizationScore = (effectiveConn / maxConn) * 100;
    const healthPenalty = w.status === 'degraded' ? 35 : 0;
    const errorPenalty = Math.min(Number(w.recentErrors || 0) * 12, 45);
    const latencyPenalty = Math.min(Number(w.latencyMs || 40) / 25, 20);
    const quotaPenalty = w.quotaWarning ? 90 : 0;
    const tieJitter = Math.random() * 0.5;

    const score = utilizationScore + healthPenalty + errorPenalty + latencyPenalty + quotaPenalty + tieJitter;

    eligible.push({
      worker: w,
      score
    });
  }

  eligible.sort((a, b) => a.score - b.score);
  return eligible.slice(0, maxCandidates).map((item) => item.worker);
}
