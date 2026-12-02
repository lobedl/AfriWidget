import { DurableObject } from 'cloudflare:workers';
import {
  DEFAULT_RANDOM_USERNAME,
  DEFAULT_WORKER_MAX_CONNECTIONS,
  RANDOM_PAIR_COOLDOWN_MS,
  UNKNOWN_COUNTRY_LABEL,
  buildEcdsaSignedHeaders,
  buildSignedHeaders,
  clampMaxConnections,
  constantTimeEqualStrings,
  deriveParticipantSessionKeyFromSecret,
  deriveSessionKeyFromSecret,
  deriveWorkerIdFromUrl,
  detectCountryFromRequest,
  extractEnvWorkerConfigs,
  extractSessionTokenFromRequest,
  generateEcdsaKeyPairJwks,
  getEnvValue,
  getWorker1UrlConfig,
  hashPasswordPbkdf2,
  hmacSha256Hex,
  isValidEcdsaPublicKeyJwk,
  mintAdminToken,
  mintParticipantSessionToken,
  normalizeRandomPairKey,
  normalizeWorkerBaseUrl,
  parseEnvWorkersHeader,
  randomHex,
  sanitizeParticipantKey,
  sanitizeWorkerLabel,
  selectWorkerCandidates,
  sha256Hex,
  signEcdsaPayload,
  signedWorkerFetch,
  verifyAdminToken,
  verifyEcdsaPayload,
  verifyEcdsaSignedRequest,
  verifyParticipantSessionToken,
  verifyPasswordPbkdf2,
  verifySignedRequest
} from '../lib/multi-worker-shared.js';

const PUBLIC_ROOM_ID = 'public-lounge';
const MAX_ROOM_PARTICIPANTS = 30;
const MAX_USERNAME_LENGTH = 24;
const MIN_USERNAME_LENGTH = 2;
const MAX_ROOM_NAME_LENGTH = 48;
const MIN_ROOM_NAME_LENGTH = 3;
const MAX_TOPIC_LENGTH = 100;
const MAX_CONNECTIONS = 250;
const MAX_CONNECTIONS_PER_IP = 10;
const MAX_MESSAGE_BYTES = 64 * 1024;
const PING_MESSAGE = '{"type":"ping"}';
const PONG_MESSAGE = '{"type":"pong"}';
const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302'
];
const HEARTBEAT_STALE_MS = 40000;
const EDGE_HEARTBEAT_INTERVAL_MS = 15000;
const HEALTH_ALARM_ONLINE_MS = 35000;
const HEALTH_ALARM_OFFLINE_MS = 30000;
const HEALTH_ALARM_MAX_MS = 120000;
let runtimeProcessCap = null;
function sanitizeSessionHashList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().toLowerCase();
    if (!/^[0-9a-f]{8,32}$/.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 500) break;
  }
  return out;
}
function getRuntimeProcessCap() {
  if (!runtimeProcessCap) {
    runtimeProcessCap = randomHex(24);
  }
  return runtimeProcessCap;
}
const SERVICE_BINDING_HOST = 'pages-binding.afri-internal';
const INTERNAL_DO_ONLY_HOSTS = new Set([
  'primary.internal',
  'primary-edge.internal',
  'registry.internal',
  'coordinator.internal',
  'edge.internal',
  'matchmaker.internal',
  'public-room.internal'
]);

function isAllowedWorkerOrigin(origin) {
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname.toLowerCase();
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

function buildWorkerIceConfigResponse(request, isOptions = false) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Robots-Tag': 'noindex, nofollow',
    'Vary': 'Origin'
  };
  const origin = request && request.headers ? request.headers.get('origin') : null;
  if (origin && isAllowedWorkerOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  if (isOptions) {
    return new Response(null, { status: 204, headers });
  }
  return new Response(
    JSON.stringify({
      iceServers: [{ urls: DEFAULT_STUN_URLS }],
      iceMode: 'stun-only',
      stunSource: 'default-google-stun',
      wsConfigured: true,
      wsMode: 'worker',
      wsDiagnostic: {
        status: 'ok',
        message: 'Cloudflare Worker STUN-only WebRTC signaling ready.'
      },
      wsUrl: null,
      wsCandidates: []
    }),
    { status: 200, headers }
  );
}

function stripControlChars(value) {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F-\u009F]/g, '');
}

function sanitizeUsername(raw) {
  const cleaned = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  if (cleaned.length < MIN_USERNAME_LENGTH || cleaned.length > MAX_USERNAME_LENGTH) {
    return null;
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]*$/.test(cleaned)) {
    return null;
  }
  const lower = cleaned.toLowerCase();
  if (lower === 'system' || lower === 'moderator' || lower === 'admin' || lower === 'afriwidget') {
    return null;
  }
  return cleaned;
}

function sanitizeRoomName(raw) {
  const cleaned = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  if (cleaned.length < MIN_ROOM_NAME_LENGTH || cleaned.length > MAX_ROOM_NAME_LENGTH) {
    return null;
  }
  return cleaned;
}

function sanitizeTopic(raw) {
  const cleaned = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Open discussion';
  return cleaned.slice(0, MAX_TOPIC_LENGTH);
}

function sanitizeRoomId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_-]{4,48}$/.test(trimmed)) return null;
  return trimmed;
}

function getClientIp(request) {
  const cf = request.headers.get('cf-connecting-ip');
  if (cf && cf.trim()) return cf.trim();
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd && fwd.trim()) return fwd.split(',')[0].trim();
  return 'unknown';
}

function checkSlidingRateLimit(timestamps, limit, windowMs, now = Date.now()) {
  while (timestamps.length > 0 && now - timestamps[0] > windowMs) {
    timestamps.shift();
  }
  if (timestamps.length >= limit) {
    return false;
  }
  timestamps.push(now);
  return true;
}

function isQuotaOrLimitError(err) {
  const msg = String(err && err.message ? err.message : err || '');
  return /quota|exceeded|limit|overload|storage|sqlite|too many|1102|429/i.test(msg);
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow',
      ...extraHeaders
    }
  });
}

function jsonErrorResponse(status, code, error, extraHeaders = {}) {
  return jsonResponse({ error, code }, status, extraHeaders);
}

async function readJsonBody(request) {
  const text = await request.text();
  if (!text) return { text: '', json: {} };
  try {
    return { text, json: JSON.parse(text) };
  } catch {
    return { text, json: null };
  }
}

export class DiscussionHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.role = null;
    this.instanceId = randomHex(6);
    this.storageQuotaExceeded = false;

    // Edge Hub state
    this.startedAt = Date.now();
    this.requestsHandled = 0;
    this.errorCount = 0;
    this.failedConnections = 0;
    this.clients = new Map();
    this.ipConnectionCounts = new Map();
    this.rooms = new Map();
    this.remoteRooms = new Map();
    this.randomQueue = [];
    this.clusterLobby = null;
    const w1Cfg = getWorker1UrlConfig(env, { allowInsecureLocalDev: false });
    this.nodeConfig = {
      workerId: 'local-primary',
      coordinatorUrl: '',
      selfWorkerUrl: w1Cfg.ok ? w1Cfg.httpOrigin : '',
      clusterActive: false
    };
    this.lastHeartbeatSentAt = 0;
    this.heartbeatDebounceTimer = null;
    this.heartbeatInFlight = null;
    this.heartbeatDirty = false;

    // Registry DO state
    this.recentDispatches = new Map();
    this.adminSockets = new Map();
    this.adminTelemetryTimer = null;
    this.adminBroadcastInFlight = null;
    this.adminBroadcastDirty = false;
    this.adminWatchUntil = 0;
    this.lastAdminNotifyAt = 0;

    // Auto-respond ping/pong at the WebSocket Hibernation edge without waking DO
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(PING_MESSAGE, PONG_MESSAGE)
    );

    this.ctx.blockConcurrencyWhile(async () => {
      this.rehydrateFromStorage();
    });
  }

  getClusterSecrets() {
    const secrets = [];
    const envPrimary = getEnvValue(this.env, 'WORKER_CLUSTER_SECRET');
    if (envPrimary) secrets.push(envPrimary);
    const regTransport = this.getMeta('cluster_transport_secret');
    if (regTransport && !secrets.includes(regTransport)) {
      secrets.push(regTransport);
    }
    const metaSecret = this.getMeta('registered_worker_secret');
    if (metaSecret && !secrets.includes(metaSecret)) {
      secrets.push(metaSecret);
    }
    return secrets;
  }

  getPrimaryClusterSecret() {
    return (
      getEnvValue(this.env, 'WORKER_CLUSTER_SECRET') ||
      this.getMeta('cluster_transport_secret') ||
      this.getMeta('registered_worker_secret') ||
      ''
    );
  }

  async ensureRegistryClusterAuth() {
    const envTransport = getEnvValue(this.env, 'WORKER_CLUSTER_SECRET');
    let clusterTransportSecret = envTransport || this.getMeta('cluster_transport_secret');
    if (!clusterTransportSecret) {
      clusterTransportSecret = randomHex(32);
      this.setMeta('cluster_transport_secret', clusterTransportSecret);
    }
    let clusterParticipantKey = this.getMeta('cluster_participant_key');
    if (!clusterParticipantKey) {
      clusterParticipantKey = randomHex(32);
      this.setMeta('cluster_participant_key', clusterParticipantKey);
    }
    let coordPrivateKeyJwk = null;
    let coordPublicKeyJwk = null;
    try {
      const privRaw = this.getMeta('coord_ecdsa_private_jwk');
      const pubRaw = this.getMeta('coord_ecdsa_public_jwk');
      if (privRaw && pubRaw) {
        coordPrivateKeyJwk = JSON.parse(privRaw);
        coordPublicKeyJwk = JSON.parse(pubRaw);
      }
    } catch {
      coordPrivateKeyJwk = null;
      coordPublicKeyJwk = null;
    }
    if (!coordPrivateKeyJwk || !isValidEcdsaPublicKeyJwk(coordPublicKeyJwk)) {
      const pair = await generateEcdsaKeyPairJwks();
      coordPrivateKeyJwk = pair.privateKeyJwk;
      coordPublicKeyJwk = pair.publicKeyJwk;
      this.setMeta('coord_ecdsa_private_jwk', JSON.stringify(coordPrivateKeyJwk));
      this.setMeta('coord_ecdsa_public_jwk', JSON.stringify(coordPublicKeyJwk));
    }
    return {
      clusterTransportSecret,
      clusterParticipantKey,
      coordPrivateKeyJwk,
      coordPublicKeyJwk
    };
  }

  async ensureWorkerKeyPair() {
    let privateKeyJwk = null;
    let publicKeyJwk = null;
    try {
      const privRaw = this.getMeta('worker_ecdsa_private_jwk');
      const pubRaw = this.getMeta('worker_ecdsa_public_jwk');
      if (privRaw && pubRaw) {
        privateKeyJwk = JSON.parse(privRaw);
        publicKeyJwk = JSON.parse(pubRaw);
      }
    } catch {
      privateKeyJwk = null;
      publicKeyJwk = null;
    }
    if (!privateKeyJwk || !isValidEcdsaPublicKeyJwk(publicKeyJwk)) {
      const pair = await generateEcdsaKeyPairJwks();
      privateKeyJwk = pair.privateKeyJwk;
      publicKeyJwk = pair.publicKeyJwk;
      this.setMeta('worker_ecdsa_private_jwk', JSON.stringify(privateKeyJwk));
      this.setMeta('worker_ecdsa_public_jwk', JSON.stringify(publicKeyJwk));
    }
    return { privateKeyJwk, publicKeyJwk };
  }

  getStoredCoordPublicKeyJwk() {
    try {
      const raw = this.getMeta('registered_coord_pubkey_jwk');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return isValidEcdsaPublicKeyJwk(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  async syncPrimaryClusterKeysIfNeeded(forceRefresh = false) {
    if (this.role === 'registry') {
      return this.ensureRegistryClusterAuth();
    }
    if (this.getMeta('coordinator_url')) {
      return null;
    }
    if (this.role === 'edge' && this.getMeta('is_primary_node') !== '1') {
      return null;
    }
    if (
      !forceRefresh &&
      this.getPrimaryClusterSecret() &&
      this.getMeta('registered_participant_key') &&
      this.getStoredCoordPublicKeyJwk()
    ) {
      return null;
    }
    if (!this.env || !this.env.DISCUSSION_HUB) {
      return null;
    }
    try {
      const id = this.env.DISCUSSION_HUB.idFromName('coord:registry');
      const stub = this.env.DISCUSSION_HUB.get(id);
      const res = await stub.fetch(
        new Request('https://registry.internal/internal/coord/cluster-keys', {
          method: 'GET',
          headers: {
            'X-Afri-DO-Role': 'registry',
            'X-Afri-DO-Bridge': '1',
            'X-Afri-Process-Cap': getRuntimeProcessCap(),
            'X-Afri-Sender': this.role || 'edge'
          }
        })
      );
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return null;
      if (data.clusterTransportSecret) {
        this.setMeta('registered_worker_secret', data.clusterTransportSecret);
      }
      if (data.clusterParticipantKey) {
        this.setMeta('registered_participant_key', data.clusterParticipantKey);
      }
      if (data.coordPublicKeyJwk && isValidEcdsaPublicKeyJwk(data.coordPublicKeyJwk)) {
        this.setMeta('registered_coord_pubkey_jwk', JSON.stringify(data.coordPublicKeyJwk));
      }
      return data;
    } catch {
      return null;
    }
  }

  async getAdminSigningKey() {
    const cluster = getEnvValue(this.env, 'WORKER_CLUSTER_SECRET');
    if (cluster) {
      return deriveSessionKeyFromSecret(cluster);
    }
    let persisted = this.getMeta('session_signing_key');
    if (!persisted) {
      persisted = randomHex(32);
      this.setMeta('session_signing_key', persisted);
    }
    return persisted;
  }

  async getParticipantTokenSecrets() {
    if (!this.getMeta('coordinator_url') && this.getMeta('is_primary_node') === '1') {
      await this.syncPrimaryClusterKeysIfNeeded();
    }
    const out = [];
    const clusterPartKey = this.getMeta('registered_participant_key');
    if (clusterPartKey) {
      out.push(clusterPartKey);
    }
    const clusterSecrets = this.getClusterSecrets();
    for (const secret of clusterSecrets) {
      const derived = await deriveParticipantSessionKeyFromSecret(secret);
      if (derived && !out.includes(derived)) {
        out.push(derived);
      }
    }
    let localFallback = this.getMeta('participant_signing_key');
    if (!localFallback) {
      localFallback = randomHex(32);
      this.setMeta('participant_signing_key', localFallback);
    }
    if (!out.includes(localFallback)) {
      out.push(localFallback);
    }
    return out;
  }

  getCooldownDurationMs() {
    const rawOverride = Number(getEnvValue(this.env, 'RANDOM_COOLDOWN_MS'));
    if (Number.isFinite(rawOverride) && rawOverride > 0) {
      return Math.min(rawOverride, 24 * 60 * 60 * 1000);
    }
    return RANDOM_PAIR_COOLDOWN_MS;
  }

  purgeExpiredCooldowns(now = Date.now()) {
    try {
      this.ctx.storage.sql.exec('DELETE FROM random_pair_cooldowns WHERE expires_at <= ?', now);
    } catch {
      // ignore if table not initialized for another role
    }
  }

  upsertCooldownRow(keyA, keyB, expiresAt, reason = 'ended', now = Date.now()) {
    const norm = normalizeRandomPairKey(keyA, keyB);
    if (!norm) return null;
    const targetExp = Number(expiresAt);
    if (!Number.isFinite(targetExp) || targetExp <= now) return null;
    this.purgeExpiredCooldowns(now);
    const existing = this.ctx.storage.sql
      .exec('SELECT expires_at FROM random_pair_cooldowns WHERE pair_key = ? AND expires_at > ?', norm.pairKey, now)
      .toArray()[0];
    if (existing) {
      return Number(existing.expires_at);
    }
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO random_pair_cooldowns
       (pair_key, peer_a, peer_b, expires_at, reason, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      norm.pairKey,
      norm.peerA,
      norm.peerB,
      targetExp,
      String(reason || 'ended').slice(0, 32),
      now
    );
    return targetExp;
  }

  getBlockedParticipantKeys(callerKey, now = Date.now()) {
    const blocked = new Set();
    const cleanCaller = sanitizeParticipantKey(callerKey);
    if (!cleanCaller) return blocked;
    this.purgeExpiredCooldowns(now);
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT peer_a, peer_b FROM random_pair_cooldowns WHERE expires_at > ? AND (peer_a = ? OR peer_b = ?)',
        now,
        cleanCaller,
        cleanCaller
      )
      .toArray();
    for (const r of rows) {
      if (r.peer_a === cleanCaller && r.peer_b) blocked.add(r.peer_b);
      else if (r.peer_b === cleanCaller && r.peer_a) blocked.add(r.peer_a);
    }
    return blocked;
  }

  async scheduleMatchmakerCooldownAlarm() {
    if (this.role !== 'matchmaker') return;
    try {
      const row = this.ctx.storage.sql
        .exec('SELECT MIN(expires_at) AS next_exp FROM random_pair_cooldowns WHERE expires_at > ?', Date.now())
        .toArray()[0];
      const nextExp = row && row.next_exp ? Number(row.next_exp) : 0;
      if (nextExp > 0) {
        await this.ctx.storage.setAlarm(nextExp + 50);
      } else {
        await this.ctx.storage.deleteAlarm();
      }
    } catch {
      // ignore alarm scheduling errors
    }
  }

  async recordRandomPairCooldown(keyA, keyB, reason = 'ended') {
    const norm = normalizeRandomPairKey(keyA, keyB);
    if (!norm) return false;
    const now = Date.now();
    const expiresAt = now + this.getCooldownDurationMs();
    if (this.isCoordinatedMode()) {
      try {
        const res = await this.callCoordinatorDo('coord:matchmaker', '/internal/coord/match/cooldown', 'POST', {
          keyA: norm.peerA,
          keyB: norm.peerB,
          reason: String(reason || 'ended').slice(0, 32),
          expiresAt
        });
        return Boolean(res && res.ok);
      } catch {
        // Fallback locally if coordinator is transiently unreachable
        this.upsertCooldownRow(norm.peerA, norm.peerB, expiresAt, reason, now);
        return false;
      }
    }
    this.upsertCooldownRow(norm.peerA, norm.peerB, expiresAt, reason, now);
    return true;
  }

  resolveWorker1Origin(request = null) {
    const headerW1 = request && request.headers ? request.headers.get('x-afri-worker1-url') : '';
    if (headerW1) {
      const norm = normalizeWorkerBaseUrl(headerW1, { allowInsecureLocalDev: false });
      if (norm.ok) {
        if (this.getMeta('worker_1_url') !== norm.httpOrigin) {
          this.setMeta('worker_1_url', norm.httpOrigin);
        }
        return norm.httpOrigin;
      }
    }
    const envW1 = getWorker1UrlConfig(this.env, { allowInsecureLocalDev: false });
    if (envW1.ok) return envW1.httpOrigin;
    return this.getMeta('worker_1_url') || '';
  }

  getMeta(key) {
    try {
      const row = this.ctx.storage.sql.exec('SELECT value FROM meta WHERE key = ?', key).toArray()[0];
      return row ? row.value : '';
    } catch {
      return '';
    }
  }

  setMeta(key, value) {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
      key,
      String(value ?? '')
    );
  }

  async checkReplayNonce(nonce, ts) {
    const now = Date.now();
    this.ctx.storage.sql.exec('DELETE FROM nonce_cache WHERE expires_at < ?', now);
    const existing = this.ctx.storage.sql
      .exec('SELECT nonce FROM nonce_cache WHERE nonce = ?', nonce)
      .toArray();
    if (existing.length > 0) {
      return false;
    }
    this.ctx.storage.sql.exec(
      'INSERT INTO nonce_cache (nonce, expires_at) VALUES (?, ?)',
      nonce,
      Number(ts || now) + 120000
    );
    return true;
  }

  async verifyInternalCaller(request, bodyText, allowServiceBindingHost = false) {
    const procCap = request.headers.get('x-afri-process-cap');
    if (procCap && constantTimeEqualStrings(procCap, getRuntimeProcessCap())) {
      return { ok: true, viaProcessCap: true, sender: request.headers.get('x-afri-sender') || 'do-internal' };
    }
    let reqHost = '';
    try {
      reqHost = new URL(request.url).hostname.toLowerCase();
    } catch {
      reqHost = '';
    }
    if (
      INTERNAL_DO_ONLY_HOSTS.has(reqHost) &&
      request.headers.get('x-afri-do-bridge') === '1'
    ) {
      return { ok: true, viaDoBridge: true, viaProcessCap: true, sender: request.headers.get('x-afri-sender') || 'do-internal' };
    }
    if (
      allowServiceBindingHost &&
      reqHost === SERVICE_BINDING_HOST &&
      request.headers.get('x-afri-internal-binding') === '1'
    ) {
      return { ok: true, viaServiceBinding: true, sender: request.headers.get('x-afri-sender') || 'pages-binding' };
    }

    const isPrimaryManagedDo =
      this.role === 'matchmaker' ||
      this.role === 'public-room' ||
      (this.role === 'edge' && this.getMeta('is_primary_node') === '1');

    if (this.role === 'registry' && !this.getMeta('cluster_transport_secret')) {
      await this.ensureRegistryClusterAuth();
    } else if (
      isPrimaryManagedDo &&
      !this.getMeta('coordinator_url') &&
      this.getClusterSecrets().length === 0
    ) {
      await this.syncPrimaryClusterKeysIfNeeded();
    }

    let secrets = this.getClusterSecrets();
    if (secrets.length > 0 && request.headers.get('x-afri-signature')) {
      const hmacRes = await verifySignedRequest(request, bodyText, secrets, (nonce, ts) => this.checkReplayNonce(nonce, ts));
      if (hmacRes.ok) return hmacRes;
      if (isPrimaryManagedDo && !this.getMeta('coordinator_url')) {
        await this.syncPrimaryClusterKeysIfNeeded(true);
        secrets = this.getClusterSecrets();
        if (secrets.length > 0) {
          const retryRes = await verifySignedRequest(request, bodyText, secrets, (nonce, ts) => this.checkReplayNonce(nonce, ts));
          if (retryRes.ok) return retryRes;
        }
      }
      return hmacRes;
    }

    const storedPubKey = this.getStoredCoordPublicKeyJwk();
    if (storedPubKey && request.headers.get('x-afri-coord-sig')) {
      return verifyEcdsaSignedRequest(request, bodyText, storedPubKey, (nonce, ts) => this.checkReplayNonce(nonce, ts));
    }

    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      error: 'Worker authentication is required.'
    };
  }

  rehydrateFromStorage() {
    try {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS nonce_cache (
          nonce TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL
        );
      `);

      const savedRole = this.getMeta('role');
      const existingSockets = this.ctx.getWebSockets();
      const savedWatchUntil = Number(this.getMeta('admin_watch_until') || 0);
      if (Number.isFinite(savedWatchUntil)) {
        this.adminWatchUntil = savedWatchUntil;
      }

      if (savedRole) {
        this.role = savedRole;
      } else if (existingSockets.length > 0) {
        let firstMeta = null;
        try {
          firstMeta = existingSockets[0].deserializeAttachment();
        } catch {
          firstMeta = null;
        }
        if (firstMeta && firstMeta.kind === 'admin') {
          this.role = 'registry';
          this.setMeta('role', 'registry');
        } else {
          this.role = 'edge';
          this.setMeta('role', 'edge');
        }
      }

      if (this.role === 'registry') {
        this.initRegistryTables();
        this.rehydrateRegistryAdminSockets(existingSockets);
        return;
      }
      if (this.role === 'matchmaker') {
        this.initMatchmakerTables();
        return;
      }
      if (this.role === 'public-room') {
        this.initPublicRoomTables();
        return;
      }

      const savedStartedAt = Number(this.getMeta('started_at') || 0);
      if (savedStartedAt > 0) {
        this.startedAt = savedStartedAt;
      } else {
        this.startedAt = Date.now();
        this.setMeta('started_at', String(this.startedAt));
      }
      this.requestsHandled = Number(this.getMeta('requests_handled') || 0) || 0;
      this.errorCount = Number(this.getMeta('error_count') || 0) || 0;
      this.failedConnections = Number(this.getMeta('failed_connections') || 0) || 0;

      // Default / edge tables
      this.initEdgeTables();
      this.rehydrateEdgeState(existingSockets);
      this.storageQuotaExceeded = false;
    } catch (err) {
      if (isQuotaOrLimitError(err)) {
        this.storageQuotaExceeded = true;
      }
      console.error('DiscussionHub rehydration failed:', err);
    }
  }

  initRegistryTables() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS worker_registry (
        id TEXT PRIMARY KEY,
        url TEXT UNIQUE NOT NULL,
        ws_url TEXT,
        label TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'runtime',
        env_key TEXT,
        secret_override TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'online',
        active_connections INTEGER NOT NULL DEFAULT 0,
        max_connections INTEGER NOT NULL DEFAULT 250,
        rooms_count INTEGER NOT NULL DEFAULT 0,
        public_room_count INTEGER NOT NULL DEFAULT 0,
        queue_length INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        consecutive_errors INTEGER NOT NULL DEFAULT 0,
        recent_errors INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        last_error_at INTEGER,
        cooldown_until INTEGER,
        quota_warning INTEGER NOT NULL DEFAULT 0,
        last_heartbeat_at INTEGER NOT NULL DEFAULT 0,
        last_checked_at INTEGER,
        verified_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS worker_session_refs (
        worker_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        session_hash TEXT NOT NULL,
        PRIMARY KEY (worker_id, kind, session_hash)
      );
      CREATE TABLE IF NOT EXISTS room_directory (
        room_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        topic TEXT NOT NULL,
        mode TEXT NOT NULL,
        access TEXT NOT NULL,
        host_name TEXT,
        participant_count INTEGER NOT NULL DEFAULT 0,
        worker_id TEXT NOT NULL,
        worker_url TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending_pairings (
        pair_nonce TEXT PRIMARY KEY,
        worker_id TEXT NOT NULL,
        worker_url TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);
    try {
      this.ctx.storage.sql.exec('ALTER TABLE worker_registry ADD COLUMN worker_public_key_jwk TEXT');
    } catch {
      // Column already exists
    }
    const telemetryColumns = [
      'lobby_count INTEGER NOT NULL DEFAULT 0',
      'random_session_count INTEGER NOT NULL DEFAULT 0',
      'custom_client_count INTEGER NOT NULL DEFAULT 0',
      'custom_public_clients INTEGER NOT NULL DEFAULT 0',
      'custom_private_clients INTEGER NOT NULL DEFAULT 0',
      'public_custom_rooms_count INTEGER NOT NULL DEFAULT 0',
      'private_rooms_count INTEGER NOT NULL DEFAULT 0',
      'voice_joined_count INTEGER NOT NULL DEFAULT 0',
      'started_at INTEGER NOT NULL DEFAULT 0',
      'uptime_ms INTEGER NOT NULL DEFAULT 0',
      'requests_handled INTEGER NOT NULL DEFAULT 0',
      'worker_error_count INTEGER NOT NULL DEFAULT 0',
      'probe_error_count INTEGER NOT NULL DEFAULT 0',
      'error_count INTEGER NOT NULL DEFAULT 0',
      'failed_connections INTEGER NOT NULL DEFAULT 0',
      'active_random_sessions INTEGER NOT NULL DEFAULT 0',
      'text_conversations_count INTEGER NOT NULL DEFAULT 0',
      'last_telemetry_at INTEGER NOT NULL DEFAULT 0'
    ];
    for (const colDef of telemetryColumns) {
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE worker_registry ADD COLUMN ${colDef}`);
      } catch {
        // Column already exists
      }
    }
  }

  rehydrateRegistryAdminSockets(sockets) {
    this.adminSockets.clear();
    const now = Date.now();
    for (const ws of sockets) {
      let meta = null;
      try {
        meta = ws.deserializeAttachment();
      } catch {
        meta = null;
      }
      if (!meta || meta.kind !== 'admin' || !meta.id) continue;
      if (meta.authenticated && meta.expiresAt && now > Number(meta.expiresAt)) {
        try {
          ws.close(1008, 'Admin session expired');
        } catch {
          // ignore
        }
        continue;
      }
      this.adminSockets.set(meta.id, {
        id: meta.id,
        ws,
        authenticated: Boolean(meta.authenticated),
        expiresAt: Number(meta.expiresAt || 0),
        connectedAt: Number(meta.connectedAt || now)
      });
    }
  }

  initMatchmakerTables() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS random_queue_global (
        client_id TEXT PRIMARY KEY,
        participant_key TEXT NOT NULL DEFAULT '',
        username TEXT NOT NULL,
        country TEXT NOT NULL DEFAULT 'Unknown country',
        worker_id TEXT NOT NULL,
        worker_url TEXT NOT NULL,
        queued_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS random_pair_cooldowns (
        pair_key TEXT PRIMARY KEY,
        peer_a TEXT NOT NULL,
        peer_b TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        reason TEXT NOT NULL DEFAULT 'ended',
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_random_pair_cooldowns_exp ON random_pair_cooldowns (expires_at);
    `);
    try {
      this.ctx.storage.sql.exec("ALTER TABLE random_queue_global ADD COLUMN country TEXT NOT NULL DEFAULT 'Unknown country'");
    } catch {
      // Column already exists
    }
    try {
      this.ctx.storage.sql.exec("ALTER TABLE random_queue_global ADD COLUMN participant_key TEXT NOT NULL DEFAULT ''");
    } catch {
      // Column already exists
    }
  }

  initPublicRoomTables() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS public_participants (
        client_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        worker_id TEXT NOT NULL,
        worker_url TEXT NOT NULL,
        muted INTEGER NOT NULL DEFAULT 1,
        host_muted INTEGER NOT NULL DEFAULT 0,
        voice_joined INTEGER NOT NULL DEFAULT 0,
        mic_active INTEGER NOT NULL DEFAULT 0,
        speaking INTEGER NOT NULL DEFAULT 0,
        joined_at INTEGER NOT NULL
      );
    `);
  }

  initEdgeTables() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        topic TEXT NOT NULL,
        mode TEXT NOT NULL,
        access TEXT NOT NULL,
        permanent INTEGER NOT NULL DEFAULT 0,
        creator_id TEXT,
        created_at INTEGER NOT NULL,
        partner_disconnected INTEGER NOT NULL DEFAULT 0,
        kicked_ids TEXT NOT NULL DEFAULT '[]',
        remote_participants TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS random_queue (
        client_id TEXT PRIMARY KEY,
        queued_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS remote_rooms (
        room_id TEXT PRIMARY KEY,
        mode TEXT NOT NULL,
        home_worker_id TEXT NOT NULL,
        home_worker_url TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        peer_routes_json TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS random_pair_cooldowns (
        pair_key TEXT PRIMARY KEY,
        peer_a TEXT NOT NULL,
        peer_b TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        reason TEXT NOT NULL DEFAULT 'ended',
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_edge_random_pair_cooldowns_exp ON random_pair_cooldowns (expires_at);
    `);

    // Add remote_participants column cleanly if upgrading an existing v1 DO table
    try {
      this.ctx.storage.sql.exec("ALTER TABLE rooms ADD COLUMN remote_participants TEXT NOT NULL DEFAULT '[]'");
    } catch {
      // Column already exists
    }

    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO rooms
       (id, name, topic, mode, access, permanent, creator_id, created_at, partner_disconnected, kicked_ids, remote_participants)
       VALUES (?, ?, ?, ?, ?, 1, NULL, ?, 0, '[]', '[]')`,
      PUBLIC_ROOM_ID,
      'Public Lounge',
      'Open community voice and text discussion',
      'public',
      'public',
      Date.now()
    );
  }

  ensureRole(targetRole) {
    if (this.role === targetRole) return;
    this.role = targetRole;
    this.setMeta('role', targetRole);
    if (targetRole === 'registry') {
      this.initRegistryTables();
    } else if (targetRole === 'matchmaker') {
      this.initMatchmakerTables();
    } else if (targetRole === 'public-room') {
      this.initPublicRoomTables();
    } else {
      this.initEdgeTables();
    }
  }

  rehydrateEdgeState(activeSockets) {
    const savedWorkerId = this.getMeta('worker_id');
    const savedCoordUrl = this.getMeta('coordinator_url');
    const savedSelfUrl = this.getMeta('self_worker_url');
    const savedClusterActive = this.getMeta('cluster_active') === '1';
    const envW1 = getWorker1UrlConfig(this.env, { allowInsecureLocalDev: false });

    this.nodeConfig = {
      workerId: savedWorkerId || 'local-primary',
      coordinatorUrl: savedCoordUrl || '',
      selfWorkerUrl: savedSelfUrl || (envW1.ok ? envW1.httpOrigin : ''),
      clusterActive: savedClusterActive || Boolean(savedCoordUrl)
    };

    const cachedLobbyRaw = this.getMeta('cluster_lobby');
    if (cachedLobbyRaw) {
      try {
        this.clusterLobby = JSON.parse(cachedLobbyRaw);
      } catch {
        this.clusterLobby = null;
      }
    }

    this.clients.clear();
    this.ipConnectionCounts.clear();
    this.rooms.clear();
    this.remoteRooms.clear();
    this.randomQueue = [];

    for (const ws of activeSockets) {
      let meta = null;
      try {
        meta = ws.deserializeAttachment();
      } catch {
        meta = null;
      }
      if (!meta || typeof meta.id !== 'string') {
        try {
          ws.close(1011, 'Session expired');
        } catch {
          // ignore
        }
        continue;
      }
      const client = {
        id: meta.id,
        participantKey: sanitizeParticipantKey(meta.participantKey) || `p_${randomHex(16)}`,
        randomPartnerKey: sanitizeParticipantKey(meta.randomPartnerKey) || null,
        ip: meta.ip || 'unknown',
        country: meta.country || UNKNOWN_COUNTRY_LABEL,
        ws,
        username: meta.username || null,
        roomId: meta.roomId || null,
        remoteMode: meta.remoteMode || null,
        homeWorkerId: meta.homeWorkerId || null,
        homeWorkerUrl: meta.homeWorkerUrl || null,
        inRandomQueue: Boolean(meta.inRandomQueue),
        voiceJoined: Boolean(meta.voiceJoined),
        micActive: Boolean(meta.micActive),
        muted: meta.muted !== false,
        hostMuted: Boolean(meta.hostMuted),
        speaking: false,
        textChatActive: Boolean(meta.textChatActive),
        joinedAt: meta.joinedAt || Date.now(),
        createRoomTimestamps: [],
        signalTimestamps: []
      };
      this.clients.set(client.id, client);
      this.ipConnectionCounts.set(client.ip, (this.ipConnectionCounts.get(client.ip) || 0) + 1);
    }

    const remoteRows = this.ctx.storage.sql.exec('SELECT * FROM remote_rooms').toArray();
    for (const row of remoteRows) {
      try {
        const snapshot = JSON.parse(row.snapshot_json || '{}');
        const peerRoutes = JSON.parse(row.peer_routes_json || '{}');
        this.remoteRooms.set(row.room_id, {
          roomId: row.room_id,
          mode: row.mode,
          homeWorkerId: row.home_worker_id,
          homeWorkerUrl: row.home_worker_url,
          snapshot,
          peerRoutes
        });
      } catch {
        // ignore invalid cached remote room
      }
    }

    const roomRows = this.ctx.storage.sql.exec('SELECT * FROM rooms').toArray();
    for (const row of roomRows) {
      let kickedArr = [];
      let remoteParts = [];
      try {
        const parsed = JSON.parse(row.kicked_ids || '[]');
        if (Array.isArray(parsed)) kickedArr = parsed;
      } catch {
        kickedArr = [];
      }
      try {
        const parsedRemote = JSON.parse(row.remote_participants || '[]');
        if (Array.isArray(parsedRemote)) remoteParts = parsedRemote;
      } catch {
        remoteParts = [];
      }
      const room = {
        id: row.id,
        name: row.name,
        topic: row.topic,
        mode: row.mode,
        access: row.access,
        permanent: Boolean(row.permanent),
        creatorId: row.creator_id || null,
        createdAt: Number(row.created_at) || Date.now(),
        partnerDisconnected: Boolean(row.partner_disconnected),
        participants: new Map(),
        kickedIds: new Set(kickedArr)
      };
      for (const rp of remoteParts) {
        if (rp && rp.id && rp.workerUrl) {
          room.participants.set(rp.id, rp);
        }
      }
      this.rooms.set(room.id, room);
    }

    for (const client of this.clients.values()) {
      if (client.roomId && !client.remoteMode) {
        const room = this.rooms.get(client.roomId);
        if (room) {
          room.participants.set(client.id, this.buildParticipantFromClient(client));
        } else {
          client.roomId = null;
          this.saveClientAttachment(client);
        }
      }
    }

    for (const [roomId, room] of this.rooms.entries()) {
      if (!room.permanent && room.participants.size === 0) {
        this.rooms.delete(roomId);
        this.ctx.storage.sql.exec('DELETE FROM rooms WHERE id = ?', roomId);
      }
    }

    const queueRows = this.ctx.storage.sql
      .exec('SELECT client_id FROM random_queue ORDER BY queued_at ASC')
      .toArray();
    for (const row of queueRows) {
      const client = this.clients.get(row.client_id);
      if (client && !client.roomId) {
        this.randomQueue.push(client.id);
        client.inRandomQueue = true;
      } else {
        this.ctx.storage.sql.exec('DELETE FROM random_queue WHERE client_id = ?', row.client_id);
      }
    }
  }

  isCoordinatedMode() {
    return Boolean(this.nodeConfig.clusterActive && (this.nodeConfig.coordinatorUrl || this.isPrimaryNode()));
  }

  isPrimaryNode() {
    return this.nodeConfig.workerId === 'local-primary' && !this.nodeConfig.coordinatorUrl;
  }

  persistEdgeCounters() {
    try {
      this.setMeta('requests_handled', String(this.requestsHandled));
      this.setMeta('error_count', String(this.errorCount));
      this.setMeta('failed_connections', String(this.failedConnections));
    } catch {
      // ignore meta write errors
    }
  }

  recordEdgeError(isConnectionFailure = false) {
    this.errorCount += 1;
    if (isConnectionFailure) this.failedConnections += 1;
    this.persistEdgeCounters();
  }

  async callCoordinatorDo(doName, path, method = 'POST', body = null, senderWorkerId = null) {
    const sender = senderWorkerId || this.nodeConfig.workerId || 'local-primary';
    const bodyText = body !== null && body !== undefined && method !== 'GET' ? JSON.stringify(body) : '';
    const coordUrl = this.nodeConfig.coordinatorUrl;

    // External Workers talk to Coordinator via HTTPS; local-primary can invoke Coordinator DO directly in-process
    if (coordUrl && !this.isPrimaryNode()) {
      const secret = this.getPrimaryClusterSecret();
      try {
        const response = await signedWorkerFetch(coordUrl, path, {
          method,
          body: bodyText || undefined,
          secret,
          senderId: sender,
          timeoutMs: 6500
        });
        if (!response.ok && response.status >= 500) {
          this.recordEdgeError(true);
        }
        const data = await response.json().catch(() => ({}));
        return { ok: response.ok, status: response.status, data };
      } catch (err) {
        this.recordEdgeError(true);
        return { ok: false, status: 503, data: { error: err && err.message ? err.message : 'Coordinator unreachable', code: 'COORDINATOR_UNREACHABLE' } };
      }
    }

    await this.syncPrimaryClusterKeysIfNeeded();
    const roleHeader =
      doName === 'coord:matchmaker' ? 'matchmaker' :
      doName === 'coord:room:public-lounge' ? 'public-room' : 'registry';

    const id = this.env.DISCUSSION_HUB.idFromName(doName);
    const stub = this.env.DISCUSSION_HUB.get(id);
    const secret = this.getPrimaryClusterSecret();
    const headers = {
      'X-Afri-DO-Role': roleHeader,
      'X-Afri-DO-Bridge': '1',
      'X-Afri-Process-Cap': getRuntimeProcessCap(),
      'X-Afri-Sender': sender
    };
    if (bodyText) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
    }
    if (secret) {
      const signed = await buildSignedHeaders({
        secret,
        senderId: sender,
        method,
        pathAndQuery: path,
        bodyText
      });
      Object.assign(headers, signed);
    }

    const req = new Request(`https://coordinator.internal${path}`, {
      method,
      headers,
      body: bodyText && method !== 'GET' ? bodyText : undefined
    });
    const res = await stub.fetch(req);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async callPeerWorker(targetWorkerId, targetWorkerUrl, path, method = 'POST', body = null) {
    // Same Worker instance
    if (!targetWorkerUrl || targetWorkerId === this.nodeConfig.workerId || targetWorkerUrl === this.nodeConfig.selfWorkerUrl) {
      const req = new Request(`https://self.internal${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Afri-DO-Role': 'edge',
          'X-Afri-Process-Cap': getRuntimeProcessCap(),
          'X-Afri-Sender': this.nodeConfig.workerId
        },
        body: body !== null && body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined
      });
      const res = await this.handleEdgeInternalRequest(req, new URL(req.url));
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    }

    // If local node IS primary coordinator and target is 'local-primary' edge inside same binding
    if (targetWorkerId === 'local-primary' && this.isPrimaryNode()) {
      const stub = this.env.DISCUSSION_HUB.get(this.env.DISCUSSION_HUB.idFromName('global'));
      const secret = this.getPrimaryClusterSecret();
      const bodyText = body !== null && body !== undefined && method !== 'GET' ? JSON.stringify(body) : '';
      const headers = {
        'X-Afri-DO-Role': 'edge',
        'X-Afri-DO-Bridge': '1',
        'X-Afri-Process-Cap': getRuntimeProcessCap(),
        'X-Afri-Sender': this.nodeConfig.workerId
      };
      if (bodyText) headers['Content-Type'] = 'application/json; charset=utf-8';
      if (secret) {
        Object.assign(headers, await buildSignedHeaders({ secret, senderId: this.nodeConfig.workerId, method, pathAndQuery: path, bodyText }));
      }
      const res = await stub.fetch(new Request(`https://primary-edge.internal${path}`, {
        method,
        headers,
        body: bodyText && method !== 'GET' ? bodyText : undefined
      }));
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    }

    await this.syncPrimaryClusterKeysIfNeeded();
    const secret = this.getPrimaryClusterSecret();
    try {
      const res = await signedWorkerFetch(targetWorkerUrl, path, {
        method,
        body,
        secret,
        senderId: this.nodeConfig.workerId,
        timeoutMs: 6000
      });
      if (!res.ok && res.status >= 500) {
        this.recordEdgeError(true);
      }
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      this.recordEdgeError(true);
      return { ok: false, status: 503, data: { error: err && err.message ? err.message : 'Peer Worker unreachable', code: 'PEER_UNREACHABLE' } };
    }
  }

  isAdminWatchActive(now = Date.now()) {
    const persisted = Number(this.adminWatchUntil || this.getMeta('admin_watch_until') || 0);
    return Number.isFinite(persisted) && persisted > now;
  }

  setAdminWatchUntil(untilMs) {
    const clean = Number.isFinite(Number(untilMs)) ? Math.max(0, Number(untilMs)) : 0;
    this.adminWatchUntil = clean;
    try {
      this.setMeta('admin_watch_until', String(clean));
    } catch {
      // ignore meta write error
    }
  }

  async getEdgeTelemetrySnapshot() {
    let lobbyCount = 0;
    let queuedCount = 0;
    let publicRoomLocalCount = 0;
    let randomSessionCount = 0;
    let customClientCount = 0;
    let customPublicClients = 0;
    let customPrivateClients = 0;
    let voiceJoinedCount = 0;
    const randomRoomIdsToHash = new Set();
    const textRoomIdsToHash = new Set();

    for (const c of this.clients.values()) {
      if (c.voiceJoined) voiceJoinedCount += 1;
      if (c.roomId && c.textChatActive) {
        textRoomIdsToHash.add(c.roomId);
      }
      if (!c.roomId) {
        if (c.inRandomQueue) queuedCount += 1;
        else lobbyCount += 1;
        continue;
      }
      if (c.roomId === PUBLIC_ROOM_ID) {
        publicRoomLocalCount += 1;
        continue;
      }
      if (c.remoteMode === 'random') {
        randomSessionCount += 1;
        randomRoomIdsToHash.add(c.roomId);
        continue;
      }
      if (c.remoteMode === 'custom') {
        customClientCount += 1;
        const rr = this.remoteRooms.get(c.roomId);
        const access = rr && rr.snapshot && rr.snapshot.access;
        if (access === 'public') customPublicClients += 1;
        else customPrivateClients += 1;
        continue;
      }
      const localRoom = this.rooms.get(c.roomId);
      if (localRoom && localRoom.mode === 'random') {
        randomSessionCount += 1;
        randomRoomIdsToHash.add(c.roomId);
      } else if (localRoom && localRoom.mode === 'custom') {
        customClientCount += 1;
        if (localRoom.access === 'public') customPublicClients += 1;
        else customPrivateClients += 1;
      } else {
        lobbyCount += 1;
      }
    }

    queuedCount = Math.max(queuedCount, this.randomQueue.length);

    let publicCustomRoomsCount = 0;
    let privateRoomsCount = 0;
    const localCustomRooms = [];
    for (const room of this.rooms.values()) {
      if (room.mode === 'custom' && room.participants.size > 0) {
        if (room.access === 'public') {
          publicCustomRoomsCount += 1;
        } else {
          privateRoomsCount += 1;
        }
        const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
        localCustomRooms.push({
          roomId: room.id,
          name: room.name,
          topic: room.topic,
          mode: room.mode,
          access: room.access,
          hostName: creator ? creator.username : 'Member',
          participantCount: room.participants.size,
          createdAt: room.createdAt
        });
      }
    }

    const randomRoomHashes = await Promise.all(
      Array.from(randomRoomIdsToHash).map(async (id) => (await sha256Hex(id)).slice(0, 16))
    );
    const textSessionHashes = await Promise.all(
      Array.from(textRoomIdsToHash).map(async (id) => (await sha256Hex(id)).slice(0, 16))
    );
    const now = Date.now();

    return {
      startedAt: this.startedAt,
      uptimeMs: Math.max(0, now - this.startedAt),
      requestsHandled: this.requestsHandled,
      errorCount: this.errorCount,
      failedConnections: this.failedConnections,
      connections: this.clients.size,
      maxConnections: MAX_CONNECTIONS,
      lobbyCount,
      queuedCount,
      publicRoomLocalCount,
      randomSessionCount,
      activeRandomSessions: randomRoomHashes.length,
      randomRoomHashes,
      customClientCount,
      customPublicClients,
      customPrivateClients,
      roomsCount: localCustomRooms.length,
      publicCustomRoomsCount,
      privateRoomsCount,
      voiceJoinedCount,
      textConversationsCount: textSessionHashes.length,
      textSessionHashes,
      localCustomRooms
    };
  }

  async scheduleEdgeHeartbeatAlarm() {
    if (this.role !== 'edge') return;
    try {
      if (this.isCoordinatedMode() && (this.clients.size > 0 || this.isAdminWatchActive())) {
        await this.ctx.storage.setAlarm(Date.now() + EDGE_HEARTBEAT_INTERVAL_MS);
      } else {
        await this.ctx.storage.deleteAlarm();
      }
    } catch {
      // ignore alarm scheduling failures
    }
  }

  scheduleHeartbeat(immediate = false) {
    const adminWatching = this.isAdminWatchActive();
    if (!this.isCoordinatedMode() && !adminWatching) return;
    if (this.heartbeatInFlight) {
      this.heartbeatDirty = true;
      return;
    }
    if (this.heartbeatDebounceTimer) {
      clearTimeout(this.heartbeatDebounceTimer);
      this.heartbeatDebounceTimer = null;
    }
    const run = async () => {
      try {
        if (!immediate) {
          await new Promise((r) => setTimeout(r, adminWatching ? 40 : 120));
        }
        do {
          this.heartbeatDirty = false;
          await this.sendHeartbeatNow();
        } while (this.heartbeatDirty && (this.isCoordinatedMode() || this.isAdminWatchActive()));
        await this.scheduleEdgeHeartbeatAlarm();
      } finally {
        this.heartbeatInFlight = null;
      }
    };
    this.heartbeatInFlight = run();
    this.ctx.waitUntil(this.heartbeatInFlight);
  }

  async sendHeartbeatNow() {
    const adminWatching = this.isAdminWatchActive();
    if (!this.isCoordinatedMode() && !adminWatching) return;
    try {
      this.lastHeartbeatSentAt = Date.now();
      this.persistEdgeCounters();
      const snap = await this.getEdgeTelemetrySnapshot();
      const res = await this.callCoordinatorDo('coord:registry', '/internal/coord/heartbeat', 'POST', {
        telemetryVersion: 2,
        workerId: this.nodeConfig.workerId,
        workerUrl: this.nodeConfig.selfWorkerUrl,
        startedAt: snap.startedAt,
        uptimeMs: snap.uptimeMs,
        requestsHandled: snap.requestsHandled,
        errorCount: snap.errorCount,
        failedConnections: snap.failedConnections,
        activeConnections: snap.connections,
        maxConnections: snap.maxConnections,
        roomsCount: snap.roomsCount,
        publicRoomLocalCount: snap.publicRoomLocalCount,
        queueLength: snap.queuedCount,
        lobbyCount: snap.lobbyCount,
        randomSessionCount: snap.randomSessionCount,
        activeRandomSessions: snap.activeRandomSessions,
        randomRoomHashes: snap.randomRoomHashes,
        customClientCount: snap.customClientCount,
        customPublicClients: snap.customPublicClients,
        customPrivateClients: snap.customPrivateClients,
        publicCustomRoomsCount: snap.publicCustomRoomsCount,
        privateRoomsCount: snap.privateRoomsCount,
        voiceJoinedCount: snap.voiceJoinedCount,
        textConversationsCount: snap.textConversationsCount,
        textSessionHashes: snap.textSessionHashes,
        quotaWarning: this.storageQuotaExceeded,
        customRooms: snap.localCustomRooms
      });
      if (res.ok && res.data) {
        if (res.data.lobby) {
          this.applyClusterLobby(res.data.lobby);
        }
        if (typeof res.data.adminWatchUntil === 'number') {
          this.setAdminWatchUntil(res.data.adminWatchUntil);
        }
      }
    } catch {
      // non-fatal heartbeat failure; coordinator adaptive alarm will probe
    }
  }

  applyClusterLobby(lobby) {
    if (!lobby || typeof lobby !== 'object') return;
    this.clusterLobby = {
      type: 'lobby:update',
      publicRoomCount: Number(lobby.publicRoomCount || 0),
      onlineCount: Number(lobby.onlineCount || 0),
      publicRooms: Array.isArray(lobby.publicRooms) ? lobby.publicRooms : []
    };
    try {
      this.setMeta('cluster_lobby', JSON.stringify(this.clusterLobby));
    } catch {
      // ignore cache write failure
    }
  }

  saveRemoteRoomCache(remoteRoom) {
    if (!remoteRoom) return;
    this.remoteRooms.set(remoteRoom.roomId, remoteRoom);
    try {
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO remote_rooms
         (room_id, mode, home_worker_id, home_worker_url, snapshot_json, peer_routes_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        remoteRoom.roomId,
        remoteRoom.mode,
        remoteRoom.homeWorkerId,
        remoteRoom.homeWorkerUrl,
        JSON.stringify(remoteRoom.snapshot || {}),
        JSON.stringify(remoteRoom.peerRoutes || {}),
        Date.now()
      );
    } catch {
      // ignore cache write error
    }
  }

  deleteRemoteRoomCache(roomId) {
    this.remoteRooms.delete(roomId);
    try {
      this.ctx.storage.sql.exec('DELETE FROM remote_rooms WHERE room_id = ?', roomId);
    } catch {
      // ignore
    }
  }

  buildParticipantFromClient(client, fallbackUsername = null) {
    return {
      id: client.id,
      username: client.username || fallbackUsername || null,
      country: client.country || UNKNOWN_COUNTRY_LABEL,
      muted: Boolean(client.muted || client.hostMuted),
      hostMuted: Boolean(client.hostMuted),
      speaking: Boolean(client.speaking && !client.muted && !client.hostMuted),
      voiceJoined: Boolean(client.voiceJoined),
      micActive: Boolean(client.micActive),
      joinedAt: client.joinedAt,
      workerId: this.nodeConfig.workerId,
      workerUrl: this.nodeConfig.selfWorkerUrl
    };
  }

  saveClientAttachment(client) {
    try {
      client.ws.serializeAttachment({
        id: client.id,
        participantKey: client.participantKey || null,
        randomPartnerKey: client.randomPartnerKey || null,
        ip: client.ip,
        country: client.country || UNKNOWN_COUNTRY_LABEL,
        username: client.username,
        roomId: client.roomId,
        remoteMode: client.remoteMode || null,
        homeWorkerId: client.homeWorkerId || null,
        homeWorkerUrl: client.homeWorkerUrl || null,
        inRandomQueue: Boolean(client.inRandomQueue),
        voiceJoined: Boolean(client.voiceJoined),
        micActive: Boolean(client.micActive),
        muted: Boolean(client.muted),
        hostMuted: Boolean(client.hostMuted),
        textChatActive: Boolean(client.textChatActive),
        joinedAt: client.joinedAt
      });
    } catch {
      // ignore if socket is already closing/closed
    }
  }

  persistRoom(room) {
    if (!room) return;
    const remoteParts = [];
    for (const p of room.participants.values()) {
      if (p.workerId && p.workerId !== this.nodeConfig.workerId) {
        remoteParts.push(p);
      }
    }
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO rooms
       (id, name, topic, mode, access, permanent, creator_id, created_at, partner_disconnected, kicked_ids, remote_participants)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      room.id,
      room.name,
      room.topic,
      room.mode,
      room.access,
      room.permanent ? 1 : 0,
      room.creatorId || null,
      room.createdAt,
      room.partnerDisconnected ? 1 : 0,
      JSON.stringify(Array.from(room.kickedIds)),
      JSON.stringify(remoteParts)
    );
  }

  deleteRoomRow(roomId) {
    this.ctx.storage.sql.exec('DELETE FROM rooms WHERE id = ?', roomId);
  }

  addQueueRow(clientId) {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO random_queue (client_id, queued_at) VALUES (?, ?)',
      clientId,
      Date.now()
    );
  }

  deleteQueueRow(clientId) {
    this.ctx.storage.sql.exec('DELETE FROM random_queue WHERE client_id = ?', clientId);
  }

  send(ws, payload) {
    if (!ws) return;
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    } catch {
      // ignore send errors on closed sockets
    }
  }

  sendError(client, message, code = 'BAD_REQUEST') {
    this.send(client.ws, {
      type: 'error',
      code,
      message
    });
  }

  serializeParticipant(p, options = {}) {
    const serialized = {
      id: p.id,
      username: p.username,
      muted: Boolean(p.muted || p.hostMuted),
      hostMuted: Boolean(p.hostMuted),
      speaking: Boolean(p.speaking && !p.muted && !p.hostMuted),
      voiceJoined: Boolean(p.voiceJoined),
      micActive: Boolean(p.micActive),
      joinedAt: p.joinedAt
    };
    if (options.includeCountry) {
      serialized.country = (typeof p.country === 'string' && p.country.trim()) ? p.country.trim() : UNKNOWN_COUNTRY_LABEL;
    }
    return serialized;
  }

  extractPeerRoutesFromRoom(room) {
    const routes = {};
    for (const p of room.participants.values()) {
      const localClient = this.clients.get(p.id);
      const pKey = sanitizeParticipantKey((localClient && localClient.participantKey) || p.participantKey || '');
      routes[p.id] = {
        workerId: p.workerId || this.nodeConfig.workerId,
        workerUrl: p.workerUrl || this.nodeConfig.selfWorkerUrl,
        ...(pKey ? { participantKey: pKey } : {})
      };
    }
    return routes;
  }

  stripSnapshotForClient(snapshot, viewerId) {
    if (!snapshot) return null;
    const isRandom = snapshot.mode === 'random';
    const cleanParticipants = Array.isArray(snapshot.participants)
      ? snapshot.participants.map((p) => this.serializeParticipant(p, {
          includeCountry: Boolean(isRandom && viewerId && p.id !== viewerId)
        }))
      : [];
    return {
      id: snapshot.id,
      name: snapshot.name,
      topic: snapshot.topic,
      mode: snapshot.mode,
      access: snapshot.access,
      permanent: Boolean(snapshot.permanent),
      creatorId: snapshot.creatorId || null,
      isCreator: Boolean(snapshot.creatorId && snapshot.creatorId === viewerId),
      participantCount: cleanParticipants.length || Number(snapshot.participantCount || 0),
      participants: cleanParticipants,
      partnerDisconnected: Boolean(snapshot.partnerDisconnected)
    };
  }

  serializeRoomSnapshot(room, viewerId, includePeerRoutes = false) {
    const isRandom = room.mode === 'random';
    const base = {
      id: room.id,
      name: room.name,
      topic: room.topic,
      mode: room.mode,
      access: room.access,
      permanent: Boolean(room.permanent),
      creatorId: room.creatorId,
      isCreator: Boolean(room.creatorId && room.creatorId === viewerId),
      participantCount: room.participants.size,
      participants: Array.from(room.participants.values()).map((p) => this.serializeParticipant(p, {
        includeCountry: isRandom ? (includePeerRoutes ? true : Boolean(viewerId && p.id !== viewerId)) : false
      })),
      partnerDisconnected: Boolean(room.partnerDisconnected)
    };
    if (includePeerRoutes) {
      base.peerRoutes = this.extractPeerRoutesFromRoom(room);
    }
    return base;
  }

  getLobbyState() {
    if (this.isCoordinatedMode() && this.clusterLobby) {
      return {
        type: 'lobby:update',
        publicRoomCount: this.clusterLobby.publicRoomCount,
        onlineCount: Math.max(this.clusterLobby.onlineCount, this.clients.size),
        publicRooms: this.clusterLobby.publicRooms
      };
    }

    const publicRoom = this.rooms.get(PUBLIC_ROOM_ID);
    const customPublicRooms = [];

    for (const room of this.rooms.values()) {
      if (room.mode === 'custom' && room.access === 'public' && room.participants.size > 0) {
        const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
        customPublicRooms.push({
          id: room.id,
          name: room.name,
          topic: room.topic,
          hostName: creator ? creator.username : 'Member',
          participantCount: room.participants.size,
          createdAt: room.createdAt
        });
      }
    }

    customPublicRooms.sort((a, b) => b.participantCount - a.participantCount || b.createdAt - a.createdAt);

    return {
      type: 'lobby:update',
      publicRoomCount: publicRoom ? publicRoom.participants.size : 0,
      onlineCount: this.clients.size,
      publicRooms: customPublicRooms
    };
  }

  broadcastLobbyUpdate(excludeClientId = null) {
    const payload = JSON.stringify(this.getLobbyState());
    for (const client of this.clients.values()) {
      if (excludeClientId && client.id === excludeClientId) continue;
      if (!client.roomId && client.ws.readyState === WebSocket.OPEN) {
        try {
          client.ws.send(payload);
        } catch {
          // ignore closed socket
        }
      }
    }
  }

  getDistinctRemoteWorkersInRoom(room, excludeWorkerId = null) {
    const workers = new Map();
    for (const p of room.participants.values()) {
      const wId = p.workerId || this.nodeConfig.workerId;
      const wUrl = p.workerUrl || this.nodeConfig.selfWorkerUrl;
      if (wId === this.nodeConfig.workerId) continue;
      if (excludeWorkerId && wId === excludeWorkerId) continue;
      if (wUrl && !workers.has(wId)) {
        workers.set(wId, wUrl);
      }
    }
    return workers;
  }

  broadcastToRoom(room, payload, excludeClientId = null, extraPeerRoute = null) {
    const serialized = JSON.stringify(payload);
    for (const participant of room.participants.values()) {
      if (excludeClientId && participant.id === excludeClientId) continue;
      const targetClient = this.clients.get(participant.id);
      if (targetClient && targetClient.ws.readyState === WebSocket.OPEN) {
        try {
          targetClient.ws.send(serialized);
        } catch {
          // ignore closed socket
        }
      }
    }

    // Deliver cleanly to any remote Workers hosting participants of this room
    const remoteWorkers = this.getDistinctRemoteWorkersInRoom(room);
    if (remoteWorkers.size > 0) {
      const eventEnvelope = {
        roomId: room.id,
        event: payload,
        excludeClientId,
        peerRoutes: extraPeerRoute || this.extractPeerRoutesFromRoom(room)
      };
      this.ctx.waitUntil(
        Promise.allSettled(
          Array.from(remoteWorkers.entries()).map(([wId, wUrl]) =>
            this.callPeerWorker(wId, wUrl, '/internal/room/event', 'POST', eventEnvelope)
          )
        )
      );
    }
  }

  syncRoomToDirectory(room, deleted = false) {
    if (!this.isCoordinatedMode() || !room || room.mode !== 'custom') return;
    const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
    this.ctx.waitUntil(
      this.callCoordinatorDo('coord:registry', deleted ? '/internal/coord/rooms/delete' : '/internal/coord/rooms/upsert', 'POST', {
        roomId: room.id,
        name: room.name,
        topic: room.topic,
        mode: room.mode,
        access: room.access,
        hostName: creator ? creator.username : 'Member',
        participantCount: room.participants.size,
        workerId: this.nodeConfig.workerId,
        workerUrl: this.nodeConfig.selfWorkerUrl,
        createdAt: room.createdAt
      })
    );
  }

  removeFromRandomQueue(clientId, notify = false) {
    const idx = this.randomQueue.indexOf(clientId);
    const client = this.clients.get(clientId);
    let removed = false;

    if (idx !== -1) {
      this.randomQueue.splice(idx, 1);
      this.deleteQueueRow(clientId);
      removed = true;
    }

    const wasCoordinatedQueued = Boolean(client && client.inRandomQueue && this.isCoordinatedMode());

    if (client) {
      if (client.inRandomQueue) {
        client.inRandomQueue = false;
        this.saveClientAttachment(client);
        removed = true;
      }
      if (notify && removed) {
        this.send(client.ws, { type: 'random:cancelled' });
      }
    }

    if (wasCoordinatedQueued) {
      this.ctx.waitUntil(
        this.callCoordinatorDo('coord:matchmaker', '/internal/coord/match/remove', 'POST', { clientId })
      );
    }

    if (removed) {
      this.scheduleHeartbeat();
    }

    return removed;
  }

  async leaveCurrentRoom(client, reason = 'left') {
    if (!client.roomId) return false;
    const roomId = client.roomId;
    const remoteMode = client.remoteMode;
    const homeWorkerId = client.homeWorkerId;
    const homeWorkerUrl = client.homeWorkerUrl;
    const randomPartnerKey = sanitizeParticipantKey(client.randomPartnerKey || '');

    client.roomId = null;
    client.remoteMode = null;
    client.homeWorkerId = null;
    client.homeWorkerUrl = null;
    client.randomPartnerKey = null;
    client.voiceJoined = false;
    client.micActive = false;
    client.muted = true;
    client.hostMuted = false;
    client.speaking = false;
    client.textChatActive = false;
    this.saveClientAttachment(client);

    // Handle remote room leave cleanly
    if (remoteMode === 'public-lounge') {
      const rr = this.remoteRooms.get(roomId);
      if (rr && rr.snapshot && Array.isArray(rr.snapshot.participants)) {
        rr.snapshot.participants = rr.snapshot.participants.filter((p) => p.id !== client.id);
      }
      if (!this.hasOtherLocalClientsInRoom(roomId, client.id)) {
        this.deleteRemoteRoomCache(roomId);
      } else if (rr) {
        this.saveRemoteRoomCache(rr);
      }
      await this.callCoordinatorDo('coord:room:public-lounge', '/internal/coord/public-room/leave', 'POST', {
        clientId: client.id,
        reason
      });
      this.scheduleHeartbeat();
      return true;
    }

    if (remoteMode === 'custom' && homeWorkerUrl) {
      if (!this.hasOtherLocalClientsInRoom(roomId, client.id)) {
        this.deleteRemoteRoomCache(roomId);
      }
      await this.callPeerWorker(homeWorkerId, homeWorkerUrl, '/internal/room/action', 'POST', {
        roomId,
        actorId: client.id,
        action: 'leave',
        reason
      });
      this.scheduleHeartbeat();
      return true;
    }

    if (remoteMode === 'random') {
      const rr = this.remoteRooms.get(roomId);
      this.deleteRemoteRoomCache(roomId);
      let resolvedPartnerKey = randomPartnerKey;
      if (rr && rr.peerRoutes) {
        for (const [peerId, route] of Object.entries(rr.peerRoutes)) {
          if (peerId === client.id) continue;
          if (!resolvedPartnerKey && route && route.participantKey) {
            resolvedPartnerKey = sanitizeParticipantKey(route.participantKey);
          }
          if (!route || !route.workerUrl) continue;
          await this.callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
            roomId,
            toId: peerId,
            fromId: client.id,
            markPartnerDisconnected: true,
            events: [
              {
                type: 'peer:left',
                roomId,
                peerId: client.id,
                username: client.username || DEFAULT_RANDOM_USERNAME,
                participantCount: 1,
                reason
              },
              {
                type: 'random:partner-left',
                roomId,
                peerId: client.id,
                username: client.username || DEFAULT_RANDOM_USERNAME,
                reason
              }
            ]
          });
        }
      }
      if (client.participantKey && resolvedPartnerKey) {
        await this.recordRandomPairCooldown(client.participantKey, resolvedPartnerKey, reason);
      }
      this.scheduleHeartbeat();
      return true;
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      if (client.participantKey && randomPartnerKey) {
        await this.recordRandomPairCooldown(client.participantKey, randomPartnerKey, reason);
      }
      return false;
    }

    const participant = room.participants.get(client.id);
    if (!participant) {
      if (room.mode === 'random' && client.participantKey && randomPartnerKey) {
        await this.recordRandomPairCooldown(client.participantKey, randomPartnerKey, reason);
      }
      return false;
    }

    let resolvedPartnerKey = randomPartnerKey;
    if (room.mode === 'random' && !resolvedPartnerKey) {
      for (const [pid, p] of room.participants.entries()) {
        if (pid === client.id) continue;
        const pClient = this.clients.get(pid);
        const candidateKey = sanitizeParticipantKey((pClient && pClient.participantKey) || p.participantKey || '');
        if (candidateKey) {
          resolvedPartnerKey = candidateKey;
          break;
        }
      }
    }

    room.participants.delete(client.id);

    this.broadcastToRoom(room, {
      type: 'peer:left',
      roomId: room.id,
      peerId: client.id,
      username: participant.username,
      participantCount: room.participants.size,
      reason
    });

    if (room.mode === 'random' && room.participants.size > 0) {
      room.partnerDisconnected = true;
      this.broadcastToRoom(room, {
        type: 'random:partner-left',
        roomId: room.id,
        peerId: client.id,
        username: participant.username,
        reason
      });
    }

    if (room.mode === 'random' && client.participantKey && resolvedPartnerKey) {
      await this.recordRandomPairCooldown(client.participantKey, resolvedPartnerKey, reason);
    }

    if (room.mode === 'custom' && room.creatorId === client.id && room.participants.size > 0) {
      const nextHost = room.participants.values().next().value;
      if (nextHost) {
        room.creatorId = nextHost.id;
        this.broadcastToRoom(room, {
          type: 'room:host-changed',
          roomId: room.id,
          creatorId: nextHost.id,
          creatorName: nextHost.username
        });
      }
    }

    if (!room.permanent && room.participants.size === 0) {
      this.rooms.delete(room.id);
      this.deleteRoomRow(room.id);
      this.syncRoomToDirectory(room, true);
    } else if (!room.permanent) {
      this.persistRoom(room);
      this.syncRoomToDirectory(room, false);
    }

    this.scheduleHeartbeat();
    return true;
  }

  hasOtherLocalClientsInRoom(roomId, excludeClientId) {
    for (const c of this.clients.values()) {
      if (c.id !== excludeClientId && c.roomId === roomId) {
        return true;
      }
    }
    return false;
  }

  async joinPublicLoungeCoordinated(client) {
    const res = await this.callCoordinatorDo('coord:room:public-lounge', '/internal/coord/public-room/join', 'POST', {
      participant: {
        id: client.id,
        username: client.username,
        workerId: this.nodeConfig.workerId,
        workerUrl: this.nodeConfig.selfWorkerUrl,
        joinedAt: Date.now()
      }
    });

    if (!res.ok || !res.data || !res.data.ok) {
      const code = (res.data && res.data.code) || 'ROOM_FULL';
      const errMsg = (res.data && res.data.error) || 'Public Lounge is temporarily full or unavailable.';
      this.sendError(client, errMsg, code);
      return false;
    }

    const fullSnapshot = res.data.room;
    client.roomId = PUBLIC_ROOM_ID;
    client.remoteMode = 'public-lounge';
    client.homeWorkerId = 'coord:room:public-lounge';
    client.homeWorkerUrl = this.nodeConfig.coordinatorUrl;
    client.voiceJoined = false;
    client.micActive = false;
    client.muted = true;
    client.hostMuted = false;
    client.speaking = false;
    client.textChatActive = false;
    client.joinedAt = Date.now();
    this.saveClientAttachment(client);

    this.saveRemoteRoomCache({
      roomId: PUBLIC_ROOM_ID,
      mode: 'public',
      homeWorkerId: 'coord:room:public-lounge',
      homeWorkerUrl: this.nodeConfig.coordinatorUrl,
      snapshot: this.stripSnapshotForClient(fullSnapshot, client.id),
      peerRoutes: fullSnapshot.peerRoutes || {}
    });

    this.send(client.ws, {
      type: 'room:joined',
      room: this.stripSnapshotForClient(fullSnapshot, client.id)
    });

    this.scheduleHeartbeat();
    return true;
  }

  async joinRoom(client, room) {
    if (!client.username) {
      this.sendError(client, 'Enter a username before joining a room.', 'USERNAME_REQUIRED');
      return false;
    }
    if (room.kickedIds.has(client.id)) {
      this.sendError(client, 'You were removed from this room by the host.', 'ROOM_BANNED');
      return false;
    }
    if (room.participants.size >= MAX_ROOM_PARTICIPANTS) {
      this.sendError(client, 'This room is currently full.', 'ROOM_FULL');
      return false;
    }

    this.removeFromRandomQueue(client.id, false);
    if (client.roomId && client.roomId !== room.id) {
      await this.leaveCurrentRoom(client, 'switched');
    }

    if (room.id === PUBLIC_ROOM_ID && this.isCoordinatedMode()) {
      return this.joinPublicLoungeCoordinated(client);
    }

    if (room.participants.has(client.id)) {
      this.send(client.ws, {
        type: 'room:joined',
        room: this.serializeRoomSnapshot(room, client.id)
      });
      return true;
    }

    const now = Date.now();
    client.roomId = room.id;
    client.remoteMode = null;
    client.homeWorkerId = null;
    client.homeWorkerUrl = null;
    client.voiceJoined = false;
    client.micActive = false;
    client.muted = true;
    client.hostMuted = false;
    client.speaking = false;
    client.textChatActive = false;
    client.joinedAt = now;
    this.saveClientAttachment(client);

    const participant = this.buildParticipantFromClient(client);
    room.participants.set(client.id, participant);
    if (!room.permanent) {
      this.persistRoom(room);
      this.syncRoomToDirectory(room, false);
    }

    this.send(client.ws, {
      type: 'room:joined',
      room: this.serializeRoomSnapshot(room, client.id)
    });

    this.broadcastToRoom(room, {
      type: 'peer:joined',
      roomId: room.id,
      participant: this.serializeParticipant(participant),
      participantCount: room.participants.size
    }, client.id);

    this.broadcastLobbyUpdate();
    this.scheduleHeartbeat();
    return true;
  }

  async joinRemoteCustomRoom(client, roomId) {
    const resolved = await this.callCoordinatorDo(
      'coord:registry',
      `/internal/coord/rooms/resolve?roomId=${encodeURIComponent(roomId)}`,
      'GET'
    );
    if (!resolved.ok || !resolved.data || !resolved.data.found || !resolved.data.workerUrl) {
      this.sendError(client, 'That room does not exist or has already closed.', 'ROOM_NOT_FOUND');
      return false;
    }

    const homeWorkerId = resolved.data.workerId;
    const homeWorkerUrl = resolved.data.workerUrl;

    // If it actually belongs to us locally
    if (homeWorkerId === this.nodeConfig.workerId && this.rooms.has(roomId)) {
      return this.joinRoom(client, this.rooms.get(roomId));
    }

    const participant = {
      id: client.id,
      username: client.username,
      muted: true,
      hostMuted: false,
      speaking: false,
      voiceJoined: false,
      micActive: false,
      joinedAt: Date.now(),
      workerId: this.nodeConfig.workerId,
      workerUrl: this.nodeConfig.selfWorkerUrl
    };

    const res = await this.callPeerWorker(homeWorkerId, homeWorkerUrl, '/internal/room/join', 'POST', {
      roomId,
      participant
    });

    if (!res.ok || !res.data || !res.data.ok) {
      const code = (res.data && res.data.code) || 'ROOM_NOT_FOUND';
      const errMsg = (res.data && res.data.error) || 'Unable to join that room right now.';
      this.sendError(client, errMsg, code);
      return false;
    }

    this.removeFromRandomQueue(client.id, false);
    if (client.roomId && client.roomId !== roomId) {
      await this.leaveCurrentRoom(client, 'switched');
    }

    const fullSnapshot = res.data.room;
    client.roomId = roomId;
    client.remoteMode = 'custom';
    client.homeWorkerId = homeWorkerId;
    client.homeWorkerUrl = homeWorkerUrl;
    client.voiceJoined = false;
    client.micActive = false;
    client.muted = true;
    client.hostMuted = false;
    client.speaking = false;
    client.textChatActive = false;
    client.joinedAt = participant.joinedAt;
    this.saveClientAttachment(client);

    this.saveRemoteRoomCache({
      roomId,
      mode: 'custom',
      homeWorkerId,
      homeWorkerUrl,
      snapshot: this.stripSnapshotForClient(fullSnapshot, client.id),
      peerRoutes: fullSnapshot.peerRoutes || {}
    });

    this.send(client.ws, {
      type: 'room:joined',
      room: this.stripSnapshotForClient(fullSnapshot, client.id)
    });

    this.scheduleHeartbeat();
    return true;
  }

  tryMatchRandomPairLocal() {
    const now = Date.now();
    this.purgeExpiredCooldowns(now);

    for (let i = this.randomQueue.length - 1; i >= 0; i--) {
      const id = this.randomQueue[i];
      const c = this.clients.get(id);
      if (!c || c.ws.readyState !== WebSocket.OPEN || c.roomId) {
        this.randomQueue.splice(i, 1);
        this.deleteQueueRow(id);
        if (c && c.inRandomQueue) {
          c.inRandomQueue = false;
          this.saveClientAttachment(c);
        }
      }
    }

    let matchedAny = false;
    let i = 0;
    while (i < this.randomQueue.length - 1) {
      const idA = this.randomQueue[i];
      const clientA = this.clients.get(idA);
      if (!clientA || clientA.ws.readyState !== WebSocket.OPEN || clientA.roomId) {
        this.randomQueue.splice(i, 1);
        this.deleteQueueRow(idA);
        continue;
      }

      const blockedForA = clientA.participantKey
        ? this.getBlockedParticipantKeys(clientA.participantKey, now)
        : new Set();

      let matchIdx = -1;
      let clientB = null;
      for (let j = i + 1; j < this.randomQueue.length; j++) {
        const idB = this.randomQueue[j];
        if (!idB || idB === idA) continue;
        const candidateB = this.clients.get(idB);
        if (!candidateB || candidateB.ws.readyState !== WebSocket.OPEN || candidateB.roomId) {
          continue;
        }
        if (
          clientA.participantKey &&
          candidateB.participantKey &&
          (clientA.participantKey === candidateB.participantKey || blockedForA.has(candidateB.participantKey))
        ) {
          continue;
        }
        matchIdx = j;
        clientB = candidateB;
        break;
      }

      if (matchIdx === -1 || !clientB) {
        i += 1;
        continue;
      }

      this.randomQueue.splice(matchIdx, 1);
      this.randomQueue.splice(i, 1);
      this.deleteQueueRow(clientA.id);
      this.deleteQueueRow(clientB.id);

      const roomId = `rc-${randomHex(6)}`;
      const room = {
        id: roomId,
        name: 'Random Connect Session',
        topic: 'Private 1-on-1 voice and text conversation',
        mode: 'random',
        access: 'private',
        permanent: false,
        creatorId: null,
        createdAt: now,
        partnerDisconnected: false,
        participants: new Map(),
        kickedIds: new Set()
      };
      this.rooms.set(roomId, room);
      this.persistRoom(room);

      clientA.randomPartnerKey = clientB.participantKey || null;
      clientB.randomPartnerKey = clientA.participantKey || null;

      for (const c of [clientA, clientB]) {
        c.inRandomQueue = false;
        c.roomId = roomId;
        c.remoteMode = null;
        c.homeWorkerId = null;
        c.homeWorkerUrl = null;
        c.voiceJoined = false;
        c.micActive = false;
        c.muted = true;
        c.hostMuted = false;
        c.speaking = false;
        c.textChatActive = false;
        c.joinedAt = now;
        this.saveClientAttachment(c);
        room.participants.set(c.id, this.buildParticipantFromClient(c, DEFAULT_RANDOM_USERNAME));
      }

      this.send(clientA.ws, {
        type: 'random:matched',
        room: this.serializeRoomSnapshot(room, clientA.id)
      });
      this.send(clientB.ws, {
        type: 'random:matched',
        room: this.serializeRoomSnapshot(room, clientB.id)
      });
      matchedAny = true;
    }

    this.broadcastLobbyUpdate();
    this.scheduleHeartbeat();
  }

  async handleRandomJoin(client, options = {}) {
    if (options && options.hasExplicitUsernameInput) {
      const rawCandidate = String(options.username ?? '').trim();
      if (!rawCandidate) {
        if (client.username) {
          client.username = null;
          this.saveClientAttachment(client);
          this.send(client.ws, {
            type: 'username:accepted',
            clientId: client.id,
            username: ''
          });
        }
      } else {
        const cleaned = sanitizeUsername(rawCandidate);
        if (cleaned && cleaned !== client.username) {
          client.username = cleaned;
          this.saveClientAttachment(client);
          this.send(client.ws, {
            type: 'username:accepted',
            clientId: client.id,
            username: cleaned
          });
        }
      }
    }

    const effectiveUsername = client.username || DEFAULT_RANDOM_USERNAME;
    const effectiveCountry = client.country || UNKNOWN_COUNTRY_LABEL;

    if (client.roomId) {
      await this.leaveCurrentRoom(client, 'requeued');
    }

    if (this.isCoordinatedMode()) {
      client.inRandomQueue = true;
      this.saveClientAttachment(client);
      this.send(client.ws, { type: 'random:queued' });

      const res = await this.callCoordinatorDo('coord:matchmaker', '/internal/coord/match/enqueue', 'POST', {
        clientId: client.id,
        participantKey: client.participantKey,
        username: effectiveUsername,
        country: effectiveCountry,
        workerId: this.nodeConfig.workerId,
        workerUrl: this.nodeConfig.selfWorkerUrl
      });

      if (!res.ok || !res.data) {
        this.sendError(client, 'Random Connect matchmaker is temporarily busy; retrying.', 'MATCHMAKER_BUSY');
        return;
      }

      if (res.data.matched && res.data.roomSnapshot) {
        const snap = res.data.roomSnapshot;
        const peerRoutes = snap.peerRoutes || {};
        const partnerIds = Object.keys(peerRoutes).filter((id) => id !== client.id);
        let partnerKey = '';
        for (const pid of partnerIds) {
          const pk = peerRoutes[pid] && peerRoutes[pid].participantKey;
          if (pk) {
            partnerKey = sanitizeParticipantKey(pk);
            break;
          }
        }

        // Verify client is still connected & waiting before committing
        if (client.ws.readyState !== WebSocket.OPEN || !client.inRandomQueue) {
          if (client.participantKey && partnerKey) {
            await this.recordRandomPairCooldown(client.participantKey, partnerKey, 'disconnected');
          }
          for (const [peerId, route] of Object.entries(peerRoutes)) {
            if (peerId !== client.id && route && route.workerUrl) {
              await this.callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
                roomId: snap.id,
                toId: peerId,
                fromId: client.id,
                markPartnerDisconnected: true,
                events: [
                  { type: 'peer:left', roomId: snap.id, peerId: client.id, username: effectiveUsername, participantCount: 1, reason: 'disconnected' },
                  { type: 'random:partner-left', roomId: snap.id, peerId: client.id, username: effectiveUsername, reason: 'disconnected' }
                ]
              });
            }
          }
          return;
        }

        const allSameWorker = partnerIds.every((id) => peerRoutes[id].workerId === this.nodeConfig.workerId);

        client.inRandomQueue = false;
        client.roomId = snap.id;
        client.randomPartnerKey = partnerKey || null;
        client.voiceJoined = false;
        client.micActive = false;
        client.muted = true;
        client.hostMuted = false;
        client.speaking = false;
        client.textChatActive = false;
        client.joinedAt = Date.now();

        if (allSameWorker && this.rooms.has(snap.id)) {
          // Reserve already created local room on this same Worker
          client.remoteMode = null;
          client.homeWorkerId = null;
          client.homeWorkerUrl = null;
          this.saveClientAttachment(client);
        } else {
          client.remoteMode = 'random';
          client.homeWorkerId = 'random-peer';
          client.homeWorkerUrl = null;
          this.saveClientAttachment(client);
          this.saveRemoteRoomCache({
            roomId: snap.id,
            mode: 'random',
            homeWorkerId: 'random-peer',
            homeWorkerUrl: '',
            snapshot: this.stripSnapshotForClient(snap, client.id),
            peerRoutes
          });
        }

        this.send(client.ws, {
          type: 'random:matched',
          room: this.stripSnapshotForClient(snap, client.id)
        });
      }
      this.scheduleHeartbeat();
      return;
    }

    if (!this.randomQueue.includes(client.id)) {
      this.randomQueue.push(client.id);
      this.addQueueRow(client.id);
    }
    client.inRandomQueue = true;
    this.saveClientAttachment(client);

    this.send(client.ws, { type: 'random:queued' });
    this.tryMatchRandomPairLocal();
    this.scheduleHeartbeat();
  }

  async relayRtcToPeer(client, targetId, payload) {
    const roomId = client.roomId;
    if (!roomId) return;

    // 1. Check local WebSocket first
    const localTarget = this.clients.get(targetId);
    if (localTarget && localTarget.roomId === roomId) {
      this.send(localTarget.ws, payload);
      return;
    }

    // 2. Check local Room's remoteParticipants or cached remoteRooms peerRoutes
    let route = null;
    const localRoom = this.rooms.get(roomId);
    if (localRoom && localRoom.participants.has(targetId)) {
      const rp = localRoom.participants.get(targetId);
      if (rp.workerId && rp.workerUrl) {
        route = { workerId: rp.workerId, workerUrl: rp.workerUrl };
      }
    }

    if (!route) {
      const rr = this.remoteRooms.get(roomId);
      if (rr && rr.peerRoutes && rr.peerRoutes[targetId]) {
        route = rr.peerRoutes[targetId];
      }
    }

    if (!route || !route.workerUrl) return;

    await this.callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
      roomId,
      toId: targetId,
      fromId: client.id,
      events: [payload]
    });
  }

  async handleMessage(client, rawData) {
    let msg;
    try {
      const str = typeof rawData === 'string'
        ? rawData
        : new TextDecoder().decode(rawData);
      if (str.length > MAX_MESSAGE_BYTES) {
        this.sendError(client, 'Signaling payload exceeded size limit.', 'PAYLOAD_TOO_LARGE');
        return;
      }
      msg = JSON.parse(str);
    } catch {
      this.sendError(client, 'Invalid message format.');
      return;
    }

    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      this.sendError(client, 'Invalid event payload.');
      return;
    }

    this.requestsHandled += 1;
    if (this.requestsHandled % 20 === 0) {
      this.persistEdgeCounters();
    }

    if (this.isCoordinatedMode() && Date.now() - this.lastHeartbeatSentAt > 25000) {
      this.ctx.waitUntil(this.sendHeartbeatNow());
    }

    switch (msg.type) {
      case 'ping': {
        this.send(client.ws, { type: 'pong', ts: Date.now() });
        return;
      }

      case 'chat:active': {
        if (!client.roomId) return;
        const nextActive = msg.active !== false;
        if (client.textChatActive !== nextActive) {
          client.textChatActive = nextActive;
          this.saveClientAttachment(client);
          this.scheduleHeartbeat();
        }
        return;
      }

      case 'set-username': {
        const rawInput = String(msg.username ?? '').trim();
        if (!rawInput && !client.roomId) {
          client.username = null;
          this.saveClientAttachment(client);
          this.send(client.ws, {
            type: 'username:accepted',
            clientId: client.id,
            username: ''
          });
          return;
        }
        const username = sanitizeUsername(msg.username);
        if (!username) {
          this.sendError(client, 'Username must be 2 to 24 characters using letters, numbers, spaces, dots, hyphens, or underscores.');
          return;
        }
        const previous = client.username;
        client.username = username;
        this.saveClientAttachment(client);

        if (client.roomId) {
          if (client.remoteMode === 'public-lounge') {
            await this.callCoordinatorDo('coord:room:public-lounge', '/internal/coord/public-room/action', 'POST', {
              clientId: client.id,
              action: 'set-username',
              username,
              previousUsername: previous && previous !== username ? previous : null
            });
          } else if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
            await this.callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
              roomId: client.roomId,
              actorId: client.id,
              action: 'set-username',
              username,
              previousUsername: previous && previous !== username ? previous : null
            });
          } else if (client.remoteMode === 'random') {
            const rr = this.remoteRooms.get(client.roomId);
            if (rr && rr.peerRoutes) {
              const evt = {
                type: 'participant:updated',
                roomId: client.roomId,
                previousUsername: previous && previous !== username ? previous : null,
                participant: this.serializeParticipant(this.buildParticipantFromClient(client))
              };
              this.send(client.ws, evt);
              for (const [peerId, route] of Object.entries(rr.peerRoutes)) {
                if (peerId !== client.id && route && route.workerUrl) {
                  await this.callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
                    roomId: client.roomId,
                    toId: peerId,
                    fromId: client.id,
                    events: [evt]
                  });
                }
              }
            }
          } else {
            const room = this.rooms.get(client.roomId);
            if (room && room.participants.has(client.id)) {
              const p = room.participants.get(client.id);
              p.username = username;
              this.broadcastToRoom(room, {
                type: 'participant:updated',
                roomId: room.id,
                previousUsername: previous && previous !== username ? previous : null,
                participant: this.serializeParticipant(p)
              });
              if (room.mode === 'custom' && room.access === 'public' && room.creatorId === client.id) {
                this.persistRoom(room);
                this.syncRoomToDirectory(room, false);
                this.broadcastLobbyUpdate();
              }
            }
          }
        }

        this.send(client.ws, {
          type: 'username:accepted',
          clientId: client.id,
          username
        });
        return;
      }

      case 'room:join': {
        const roomId = sanitizeRoomId(msg.roomId);
        if (!roomId) {
          this.sendError(client, 'Invalid room code.');
          return;
        }
        if (roomId === PUBLIC_ROOM_ID && this.isCoordinatedMode()) {
          await this.joinRoom(client, this.rooms.get(PUBLIC_ROOM_ID));
          return;
        }
        const localRoom = this.rooms.get(roomId);
        if (localRoom) {
          if (localRoom.mode === 'random') {
            this.sendError(client, 'Random Connect sessions cannot be joined directly.', 'FORBIDDEN');
            return;
          }
          await this.joinRoom(client, localRoom);
          return;
        }
        if (this.isCoordinatedMode()) {
          if (!client.username) {
            this.sendError(client, 'Enter a username before joining a room.', 'USERNAME_REQUIRED');
            return;
          }
          await this.joinRemoteCustomRoom(client, roomId);
          return;
        }
        this.sendError(client, 'That room does not exist or has already closed.', 'ROOM_NOT_FOUND');
        return;
      }

      case 'room:leave': {
        const removedQueue = this.removeFromRandomQueue(client.id, false);
        const left = await this.leaveCurrentRoom(client, 'left');
        this.send(client.ws, {
          type: 'room:left',
          left,
          lobby: this.getLobbyState()
        });
        if (left || removedQueue) {
          this.broadcastLobbyUpdate();
        }
        return;
      }

      case 'room:create': {
        if (!client.username) {
          this.sendError(client, 'Enter a username before creating a room.', 'USERNAME_REQUIRED');
          return;
        }
        if (!checkSlidingRateLimit(client.createRoomTimestamps, 5, 60000)) {
          this.sendError(client, 'You are creating rooms too quickly. Wait a minute and try again.', 'RATE_LIMIT');
          return;
        }

        const name = sanitizeRoomName(msg.name);
        if (!name) {
          this.sendError(client, 'Room name must be between 3 and 48 characters.');
          return;
        }

        const access = msg.access === 'private' ? 'private' : msg.access === 'public' ? 'public' : null;
        if (!access) {
          this.sendError(client, 'Room access must be public or private.');
          return;
        }

        const topic = sanitizeTopic(msg.topic);
        const prefix = access === 'private' ? 'priv' : 'room';
        const roomId = `${prefix}-${randomHex(access === 'private' ? 6 : 4)}`;

        const room = {
          id: roomId,
          name,
          topic,
          mode: 'custom',
          access,
          permanent: false,
          creatorId: client.id,
          createdAt: Date.now(),
          partnerDisconnected: false,
          participants: new Map(),
          kickedIds: new Set()
        };
        this.rooms.set(roomId, room);
        this.persistRoom(room);
        await this.joinRoom(client, room);
        return;
      }

      case 'random:join': {
        await this.handleRandomJoin(client, {
          username: msg.username,
          hasExplicitUsernameInput: Boolean(msg.hasExplicitUsernameInput)
        });
        return;
      }

      case 'random:cancel': {
        const removed = this.removeFromRandomQueue(client.id, true);
        if (removed) {
          this.broadcastLobbyUpdate();
        }
        return;
      }

      case 'random:next': {
        await this.handleRandomJoin(client, {
          username: msg.username,
          hasExplicitUsernameInput: Boolean(msg.hasExplicitUsernameInput)
        });
        return;
      }

      case 'voice:state': {
        if (!client.roomId) return;
        let attachmentDirty = false;
        const patch = {};
        if (typeof msg.voiceJoined === 'boolean' && client.voiceJoined !== msg.voiceJoined) {
          client.voiceJoined = msg.voiceJoined;
          patch.voiceJoined = msg.voiceJoined;
          attachmentDirty = true;
        }
        if (typeof msg.micActive === 'boolean' && client.micActive !== msg.micActive) {
          client.micActive = msg.micActive;
          patch.micActive = msg.micActive;
          attachmentDirty = true;
        }
        if (typeof msg.muted === 'boolean') {
          const nextMuted = client.hostMuted ? true : msg.muted;
          if (client.muted !== nextMuted) {
            client.muted = nextMuted;
            patch.muted = nextMuted;
            attachmentDirty = true;
          }
        }
        if (typeof msg.speaking === 'boolean') {
          client.speaking = (!client.muted && !client.hostMuted && client.micActive) ? msg.speaking : false;
          patch.speaking = client.speaking;
        }
        if (attachmentDirty) {
          this.saveClientAttachment(client);
        }

        if (client.remoteMode === 'public-lounge') {
          await this.callCoordinatorDo('coord:room:public-lounge', '/internal/coord/public-room/action', 'POST', {
            clientId: client.id,
            action: 'voice:state',
            ...patch
          });
          if (patch.voiceJoined !== undefined) this.scheduleHeartbeat();
          return;
        }

        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          await this.callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'voice:state',
            ...patch
          });
          if (patch.voiceJoined !== undefined) this.scheduleHeartbeat();
          return;
        }

        if (client.remoteMode === 'random') {
          const rr = this.remoteRooms.get(client.roomId);
          const evt = {
            type: 'participant:updated',
            roomId: client.roomId,
            participant: this.serializeParticipant(this.buildParticipantFromClient(client))
          };
          this.send(client.ws, evt);
          if (rr && rr.peerRoutes) {
            for (const [peerId, route] of Object.entries(rr.peerRoutes)) {
              if (peerId !== client.id && route && route.workerUrl) {
                await this.callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
                  roomId: client.roomId,
                  toId: peerId,
                  fromId: client.id,
                  events: [evt]
                });
              }
            }
          }
          if (patch.voiceJoined !== undefined) this.scheduleHeartbeat();
          return;
        }

        const room = this.rooms.get(client.roomId);
        if (!room) return;
        const participant = room.participants.get(client.id);
        if (!participant) return;

        participant.voiceJoined = client.voiceJoined;
        participant.micActive = client.micActive;
        participant.muted = client.muted;
        participant.speaking = client.speaking;

        this.broadcastToRoom(room, {
          type: 'participant:updated',
          roomId: room.id,
          participant: this.serializeParticipant(participant)
        });
        if (patch.voiceJoined !== undefined) {
          this.scheduleHeartbeat();
        }
        return;
      }

      case 'host:mute': {
        if (!client.roomId) return;
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        if (!targetId || targetId === client.id) return;
        const shouldMute = msg.muted !== false;

        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          const res = await this.callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'host:mute',
            targetId,
            muted: shouldMute
          });
          if (!res.ok && res.data && res.data.error) {
            this.sendError(client, res.data.error, res.data.code || 'FORBIDDEN');
          }
          return;
        }

        const room = this.rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          this.sendError(client, 'Only the room creator can mute participants.', 'FORBIDDEN');
          return;
        }
        await this.applyHostMuteOnHomeRoom(room, client.username, targetId, shouldMute);
        return;
      }

      case 'host:kick': {
        if (!client.roomId) return;
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        if (!targetId || targetId === client.id) return;

        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          const res = await this.callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'host:kick',
            targetId
          });
          if (!res.ok && res.data && res.data.error) {
            this.sendError(client, res.data.error, res.data.code || 'FORBIDDEN');
          }
          return;
        }

        const room = this.rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          this.sendError(client, 'Only the room creator can remove participants.', 'FORBIDDEN');
          return;
        }
        await this.applyHostKickOnHomeRoom(room, client.username, targetId);
        return;
      }

      case 'host:close': {
        if (!client.roomId) return;
        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          const res = await this.callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'host:close'
          });
          if (!res.ok && res.data && res.data.error) {
            this.sendError(client, res.data.error, res.data.code || 'FORBIDDEN');
          }
          return;
        }

        const room = this.rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          this.sendError(client, 'Only the room creator can close this room.', 'FORBIDDEN');
          return;
        }
        await this.applyHostCloseOnHomeRoom(room, client.username);
        return;
      }

      case 'rtc:offer':
      case 'rtc:answer':
      case 'rtc:ice-candidate': {
        if (!client.roomId) return;
        if (!checkSlidingRateLimit(client.signalTimestamps, 240, 10000)) {
          this.sendError(client, 'WebRTC signaling rate limit reached briefly; retrying.', 'RTC_RATE_LIMIT');
          return;
        }
        const targetId = typeof msg.toId === 'string' ? msg.toId : '';
        if (!targetId || targetId === client.id) return;

        // Verify local or cached room membership
        const localRoom = !client.remoteMode ? this.rooms.get(client.roomId) : null;
        const remoteRoom = client.remoteMode ? this.remoteRooms.get(client.roomId) : null;
        if (localRoom && (!localRoom.participants.has(client.id) || !localRoom.participants.has(targetId))) {
          return;
        }
        if (remoteRoom && (!remoteRoom.peerRoutes || !remoteRoom.peerRoutes[targetId])) {
          return;
        }
        if (!localRoom && !remoteRoom) return;

        if (msg.type === 'rtc:ice-candidate') {
          if (!msg.candidate || typeof msg.candidate !== 'object') return;
          const candStr = typeof msg.candidate.candidate === 'string' ? msg.candidate.candidate.slice(0, 2048) : '';
          await this.relayRtcToPeer(client, targetId, {
            type: 'rtc:ice-candidate',
            roomId: client.roomId,
            fromId: client.id,
            candidate: {
              candidate: candStr,
              sdpMid: typeof msg.candidate.sdpMid === 'string' ? msg.candidate.sdpMid.slice(0, 64) : null,
              sdpMLineIndex: typeof msg.candidate.sdpMLineIndex === 'number' ? msg.candidate.sdpMLineIndex : null,
              usernameFragment: typeof msg.candidate.usernameFragment === 'string' ? msg.candidate.usernameFragment.slice(0, 64) : null
            }
          });
        } else {
          if (!msg.sdp || typeof msg.sdp !== 'object' || typeof msg.sdp.sdp !== 'string' || typeof msg.sdp.type !== 'string') {
            this.sendError(client, 'Malformed WebRTC session description payload.', 'RTC_INVALID_SDP');
            return;
          }
          if (msg.sdp.type !== 'offer' && msg.sdp.type !== 'answer' && msg.sdp.type !== 'pranswer' && msg.sdp.type !== 'rollback') {
            this.sendError(client, 'Unsupported WebRTC session description type.', 'RTC_INVALID_SDP');
            return;
          }
          if (msg.sdp.sdp.length > 32000) {
            this.sendError(client, 'WebRTC SDP payload exceeded size limit.', 'RTC_SDP_TOO_LARGE');
            return;
          }
          await this.relayRtcToPeer(client, targetId, {
            type: msg.type,
            roomId: client.roomId,
            fromId: client.id,
            sdp: {
              type: msg.sdp.type,
              sdp: msg.sdp.sdp
            }
          });
        }
        return;
      }

      default:
        this.sendError(client, 'Unsupported action.');
    }
  }

  async applyHostMuteOnHomeRoom(room, actorName, targetId, shouldMute) {
    const targetParticipant = room.participants.get(targetId);
    if (!targetParticipant) return false;
    targetParticipant.hostMuted = shouldMute;
    if (shouldMute) {
      targetParticipant.muted = true;
      targetParticipant.speaking = false;
    }

    const targetClient = this.clients.get(targetId);
    const mutePayload = {
      type: 'moderation:muted',
      roomId: room.id,
      muted: shouldMute,
      by: actorName
    };
    if (targetClient) {
      targetClient.hostMuted = shouldMute;
      if (shouldMute) {
        targetClient.muted = true;
        targetClient.speaking = false;
      }
      this.saveClientAttachment(targetClient);
      this.send(targetClient.ws, mutePayload);
    } else if (targetParticipant.workerUrl) {
      await this.callPeerWorker(targetParticipant.workerId, targetParticipant.workerUrl, '/internal/relay', 'POST', {
        roomId: room.id,
        toId: targetId,
        hostMuted: shouldMute,
        events: [mutePayload]
      });
    }

    this.persistRoom(room);
    this.broadcastToRoom(room, {
      type: 'participant:updated',
      roomId: room.id,
      moderatedBy: actorName,
      participant: this.serializeParticipant(targetParticipant)
    });
    return true;
  }

  async applyHostKickOnHomeRoom(room, actorName, targetId) {
    const targetParticipant = room.participants.get(targetId);
    if (!targetParticipant) return false;

    room.kickedIds.add(targetId);
    const targetClient = this.clients.get(targetId);
    const kickedPayload = {
      type: 'moderation:kicked',
      roomId: room.id,
      roomName: room.name,
      by: actorName
    };

    if (targetClient) {
      this.persistRoom(room);
      await this.leaveCurrentRoom(targetClient, 'kicked');
      this.send(targetClient.ws, kickedPayload);
      this.broadcastLobbyUpdate();
      return true;
    }

    room.participants.delete(targetId);
    this.persistRoom(room);
    this.syncRoomToDirectory(room, room.participants.size === 0);

    if (targetParticipant.workerUrl) {
      await this.callPeerWorker(targetParticipant.workerId, targetParticipant.workerUrl, '/internal/relay', 'POST', {
        roomId: room.id,
        toId: targetId,
        forceLeaveRoomId: room.id,
        events: [kickedPayload]
      });
    }

    this.broadcastToRoom(room, {
      type: 'peer:left',
      roomId: room.id,
      peerId: targetId,
      username: targetParticipant.username,
      participantCount: room.participants.size,
      reason: 'kicked'
    });
    this.broadcastLobbyUpdate();
    return true;
  }

  async applyHostCloseOnHomeRoom(room, actorName) {
    const remoteWorkers = this.getDistinctRemoteWorkersInRoom(room);
    for (const memberId of Array.from(room.participants.keys())) {
      const memberClient = this.clients.get(memberId);
      if (memberClient) {
        memberClient.roomId = null;
        memberClient.remoteMode = null;
        memberClient.homeWorkerId = null;
        memberClient.homeWorkerUrl = null;
        memberClient.voiceJoined = false;
        memberClient.micActive = false;
        memberClient.muted = true;
        memberClient.hostMuted = false;
        memberClient.speaking = false;
        memberClient.textChatActive = false;
        this.saveClientAttachment(memberClient);
        this.send(memberClient.ws, {
          type: 'room:closed',
          roomId: room.id,
          roomName: room.name,
          by: actorName
        });
      }
    }

    if (remoteWorkers.size > 0) {
      await Promise.allSettled(
        Array.from(remoteWorkers.entries()).map(([wId, wUrl]) =>
          this.callPeerWorker(wId, wUrl, '/internal/room/event', 'POST', {
            roomId: room.id,
            closeRoom: true,
            event: {
              type: 'room:closed',
              roomId: room.id,
              roomName: room.name,
              by: actorName
            }
          })
        )
      );
    }

    room.participants.clear();
    this.rooms.delete(room.id);
    this.deleteRoomRow(room.id);
    this.syncRoomToDirectory(room, true);
    this.broadcastLobbyUpdate();
    this.scheduleHeartbeat();
  }

  cleanupSocket(ws) {
    let meta = null;
    try {
      meta = ws.deserializeAttachment();
    } catch {
      meta = null;
    }
    let client = meta && meta.id ? this.clients.get(meta.id) : null;
    if (!client) {
      for (const candidate of this.clients.values()) {
        if (candidate.ws === ws) {
          client = candidate;
          break;
        }
      }
    }
    if (!client) return;

    this.clients.delete(client.id);

    const remainingIp = (this.ipConnectionCounts.get(client.ip) || 1) - 1;
    if (remainingIp <= 0) {
      this.ipConnectionCounts.delete(client.ip);
    } else {
      this.ipConnectionCounts.set(client.ip, remainingIp);
    }

    this.removeFromRandomQueue(client.id, false);
    this.ctx.waitUntil(
      this.leaveCurrentRoom(client, 'disconnected').then(() => {
        this.broadcastLobbyUpdate();
        if (this.clients.size === 0) {
          return this.sendHeartbeatNow();
        }
        this.scheduleHeartbeat();
      })
    );
  }

  async syncStateOnPromotion() {
    if (!this.isCoordinatedMode()) return;
    await this.sendHeartbeatNow();
    const now = Date.now();
    this.purgeExpiredCooldowns(now);
    try {
      const localCooldowns = this.ctx.storage.sql
        .exec('SELECT peer_a, peer_b, expires_at, reason FROM random_pair_cooldowns WHERE expires_at > ?', now)
        .toArray();
      for (const cd of localCooldowns) {
        await this.callCoordinatorDo('coord:matchmaker', '/internal/coord/match/cooldown', 'POST', {
          keyA: cd.peer_a,
          keyB: cd.peer_b,
          reason: cd.reason || 'ended',
          expiresAt: Number(cd.expires_at)
        });
      }
    } catch {
      // ignore cooldown migration failures
    }
    // Push any pre-existing random queue entries cleanly
    for (const cid of this.randomQueue) {
      const c = this.clients.get(cid);
      if (c && !c.roomId) {
        await this.callCoordinatorDo('coord:matchmaker', '/internal/coord/match/enqueue', 'POST', {
          clientId: c.id,
          participantKey: c.participantKey,
          username: c.username || DEFAULT_RANDOM_USERNAME,
          country: c.country || UNKNOWN_COUNTRY_LABEL,
          workerId: this.nodeConfig.workerId,
          workerUrl: this.nodeConfig.selfWorkerUrl
        });
      }
    }
    // Push pre-existing public-lounge members cleanly without dropping sockets
    const pubRoom = this.rooms.get(PUBLIC_ROOM_ID);
    if (pubRoom && pubRoom.participants.size > 0) {
      for (const [cid, p] of Array.from(pubRoom.participants.entries())) {
        const c = this.clients.get(cid);
        if (c && !c.remoteMode) {
          c.remoteMode = 'public-lounge';
          c.homeWorkerId = 'coord:room:public-lounge';
          c.homeWorkerUrl = this.nodeConfig.coordinatorUrl;
          this.saveClientAttachment(c);
          await this.callCoordinatorDo('coord:room:public-lounge', '/internal/coord/public-room/join', 'POST', {
            participant: {
              id: c.id,
              username: c.username,
              muted: p.muted,
              hostMuted: p.hostMuted,
              voiceJoined: p.voiceJoined,
              micActive: p.micActive,
              speaking: p.speaking,
              workerId: this.nodeConfig.workerId,
              workerUrl: this.nodeConfig.selfWorkerUrl,
              joinedAt: p.joinedAt
            }
          });
        }
      }
      pubRoom.participants.clear();
      this.persistRoom(pubRoom);
    }
  }

  async handleEdgeInternalRequest(request, url) {
    this.requestsHandled += 1;
    const { text, json: body } = await readJsonBody(request);
    const auth = await this.verifyInternalCaller(request, text, false);

    if (url.pathname === '/internal/verify') {
      if (!body || typeof body.challenge !== 'string' || !body.challenge) {
        return jsonErrorResponse(400, 'BAD_REQUEST', 'Verification challenge required.');
      }

      const envSecret = getEnvValue(this.env, 'WORKER_CLUSTER_SECRET');
      const isAlreadyPaired = Boolean(
        envSecret ||
        this.getMeta('is_primary_node') === '1' ||
        this.getMeta('registered_worker_secret') ||
        this.getMeta('registered_coord_pubkey_jwk')
      );

      let pairedPublicKeyJwk = null;
      if (!auth.ok) {
        if (isAlreadyPaired) {
          return jsonErrorResponse(auth.status || 401, auth.code || 'UNAUTHORIZED', auth.error || 'Worker already paired.');
        }

        // First-time automatic pairing: require valid ECDSA signature, replay nonce, origin binding, and reverse pair-confirm
        if (!isValidEcdsaPublicKeyJwk(body.coordPublicKeyJwk)) {
          return jsonErrorResponse(401, 'UNAUTHORIZED', 'Valid Coordinator ECDSA public key required for pairing.');
        }
        const ecdsaAuth = await verifyEcdsaSignedRequest(
          request,
          text,
          body.coordPublicKeyJwk,
          (nonce, ts) => this.checkReplayNonce(nonce, ts)
        );
        if (!ecdsaAuth.ok) {
          return jsonErrorResponse(ecdsaAuth.status, ecdsaAuth.code, ecdsaAuth.error);
        }

        const pairNonce = typeof body.pairNonce === 'string' ? body.pairNonce.trim() : '';
        const incomingTransportSecret = typeof body.clusterTransportSecret === 'string' ? body.clusterTransportSecret.trim() : '';
        const incomingParticipantKey = typeof body.clusterParticipantKey === 'string' ? body.clusterParticipantKey.trim() : '';
        if (!/^[0-9a-f]{24,128}$/.test(pairNonce) || incomingTransportSecret.length < 32 || incomingParticipantKey.length < 32) {
          return jsonErrorResponse(400, 'BAD_REQUEST', 'Valid pairing parameters required.');
        }

        const normSelf = normalizeWorkerBaseUrl(body.selfWorkerUrl, { allowInsecureLocalDev: false });
        if (!normSelf.ok) {
          return jsonErrorResponse(400, 'INVALID_WORKER_URL', normSelf.error);
        }
        let reqOrigin = '';
        try {
          reqOrigin = new URL(request.url).origin;
        } catch {
          reqOrigin = '';
        }
        if (!reqOrigin || reqOrigin !== new URL(normSelf.httpOrigin).origin) {
          return jsonErrorResponse(400, 'ORIGIN_MISMATCH', 'selfWorkerUrl does not match Worker request origin.');
        }

        const normCoord = normalizeWorkerBaseUrl(body.coordinatorUrl, { allowInsecureLocalDev: false });
        if (!normCoord.ok) {
          return jsonErrorResponse(400, 'INVALID_COORDINATOR_URL', normCoord.error);
        }

        const workerKeys = await this.ensureWorkerKeyPair();
        const confirmUrl = `${normCoord.httpOrigin.replace(/\/+$/, '')}/internal/coord/pair-confirm`;
        let confirmData = null;
        try {
          const confirmRes = await fetch(confirmUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({
              pairNonce,
              workerId: body.workerId || this.nodeConfig.workerId,
              selfWorkerUrl: normSelf.httpOrigin,
              workerPublicKeyJwk: workerKeys.publicKeyJwk
            })
          });
          confirmData = await confirmRes.json().catch(() => null);
          if (!confirmRes.ok || !confirmData || !confirmData.ok || confirmData.pairNonce !== pairNonce) {
            return jsonErrorResponse(401, 'PAIR_CONFIRM_FAILED', (confirmData && confirmData.error) || 'Coordinator declined pairing confirmation.');
          }
        } catch {
          return jsonErrorResponse(401, 'PAIR_CONFIRM_UNREACHABLE', 'Unable to verify pairing confirmation with Coordinator.');
        }

        const confirmMsg = `${pairNonce}:${body.workerId || this.nodeConfig.workerId}:${normSelf.httpOrigin}:${workerKeys.publicKeyJwk.x}:${workerKeys.publicKeyJwk.y}`;
        const confirmSigValid = await verifyEcdsaPayload(body.coordPublicKeyJwk, confirmMsg, confirmData.sig);
        if (!confirmSigValid) {
          return jsonErrorResponse(401, 'PAIR_CONFIRM_INVALID_SIG', 'Coordinator confirmation signature failed verification.');
        }

        this.setMeta('registered_worker_secret', incomingTransportSecret);
        this.setMeta('registered_participant_key', incomingParticipantKey);
        this.setMeta('registered_coord_pubkey_jwk', JSON.stringify(body.coordPublicKeyJwk));
        pairedPublicKeyJwk = workerKeys.publicKeyJwk;
      } else {
        if (auth.viaProcessCap && !body.coordinatorUrl && body.workerId === 'local-primary') {
          this.setMeta('is_primary_node', '1');
        }
        if (typeof body.clusterTransportSecret === 'string' && body.clusterTransportSecret.trim().length >= 32) {
          this.setMeta('registered_worker_secret', body.clusterTransportSecret.trim());
        }
        if (typeof body.clusterParticipantKey === 'string' && body.clusterParticipantKey.trim().length >= 32) {
          this.setMeta('registered_participant_key', body.clusterParticipantKey.trim());
        }
        if (isValidEcdsaPublicKeyJwk(body.coordPublicKeyJwk)) {
          this.setMeta('registered_coord_pubkey_jwk', JSON.stringify(body.coordPublicKeyJwk));
        }
      }

      const nextWorkerId = body.workerId || this.nodeConfig.workerId;
      const coordUrl = typeof body.coordinatorUrl === 'string' ? body.coordinatorUrl : this.nodeConfig.coordinatorUrl;
      const selfUrl = typeof body.selfWorkerUrl === 'string' ? body.selfWorkerUrl : this.nodeConfig.selfWorkerUrl;
      const wasCoordinated = this.isCoordinatedMode();

      this.nodeConfig.workerId = nextWorkerId;
      this.nodeConfig.coordinatorUrl = coordUrl;
      this.nodeConfig.selfWorkerUrl = selfUrl;
      this.nodeConfig.clusterActive = body.clusterActive !== false;

      this.setMeta('worker_id', this.nodeConfig.workerId);
      this.setMeta('coordinator_url', this.nodeConfig.coordinatorUrl);
      this.setMeta('self_worker_url', this.nodeConfig.selfWorkerUrl);
      this.setMeta('cluster_active', this.nodeConfig.clusterActive ? '1' : '0');

      const workerKeys = pairedPublicKeyJwk
        ? { ...(await this.ensureWorkerKeyPair()), publicKeyJwk: pairedPublicKeyJwk }
        : await this.ensureWorkerKeyPair();
      const usedSecret = this.getPrimaryClusterSecret();
      const proof = usedSecret
        ? await hmacSha256Hex(usedSecret, `${body.challenge}:${selfUrl}:${nextWorkerId}`)
        : '';
      const pairNonceStr = typeof body.pairNonce === 'string' ? body.pairNonce : '';
      const workerProofSig = await signEcdsaPayload(
        workerKeys.privateKeyJwk,
        `${body.challenge}:${selfUrl}:${nextWorkerId}:${pairNonceStr}`
      );

      if (!wasCoordinated && this.isCoordinatedMode()) {
        this.ctx.waitUntil(this.syncStateOnPromotion());
      } else {
        this.scheduleHeartbeat(true);
      }

      const snap = await this.getEdgeTelemetrySnapshot();
      return jsonResponse({
        ok: true,
        challengeEcho: body.challenge,
        proof,
        workerPublicKeyJwk: workerKeys.publicKeyJwk,
        workerProofSig,
        workerId: this.nodeConfig.workerId,
        instanceId: this.instanceId,
        health: {
          startedAt: snap.startedAt,
          uptimeMs: snap.uptimeMs,
          requestsHandled: snap.requestsHandled,
          errorCount: snap.errorCount,
          failedConnections: snap.failedConnections,
          connections: snap.connections,
          maxConnections: snap.maxConnections,
          rooms: snap.roomsCount,
          queueLength: snap.queuedCount,
          publicRoomLocalCount: snap.publicRoomLocalCount,
          lobbyCount: snap.lobbyCount,
          randomSessionCount: snap.randomSessionCount,
          activeRandomSessions: snap.activeRandomSessions,
          randomRoomHashes: snap.randomRoomHashes,
          customClientCount: snap.customClientCount,
          customPublicClients: snap.customPublicClients,
          customPrivateClients: snap.customPrivateClients,
          publicCustomRoomsCount: snap.publicCustomRoomsCount,
          privateRoomsCount: snap.privateRoomsCount,
          voiceJoinedCount: snap.voiceJoinedCount,
          textConversationsCount: snap.textConversationsCount,
          textSessionHashes: snap.textSessionHashes,
          storageQuotaExceeded: this.storageQuotaExceeded
        }
      });
    }

    if (!auth.ok) {
      return jsonErrorResponse(auth.status, auth.code, auth.error);
    }

    if (url.pathname === '/internal/unpair') {
      this.nodeConfig.coordinatorUrl = '';
      this.nodeConfig.clusterActive = false;
      this.setMeta('coordinator_url', '');
      this.setMeta('cluster_active', '0');
      this.setMeta('registered_worker_secret', '');
      this.setMeta('registered_participant_key', '');
      this.setMeta('registered_coord_pubkey_jwk', '');
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/admin-watch') {
      const until = body && typeof body.until === 'number' ? body.until : (body && body.active ? Date.now() + 120000 : 0);
      this.setAdminWatchUntil(until);
      if (this.isAdminWatchActive()) {
        this.scheduleHeartbeat(true);
      }
      return jsonResponse({ ok: true, adminWatchUntil: this.adminWatchUntil });
    }

    if (url.pathname === '/internal/health') {
      if (auth.viaDoBridge && !this.getMeta('coordinator_url') && this.getMeta('is_primary_node') !== '1') {
        this.setMeta('is_primary_node', '1');
        this.ctx.waitUntil(this.syncPrimaryClusterKeysIfNeeded().catch(() => {}));
      }
      const snap = await this.getEdgeTelemetrySnapshot();
      return jsonResponse({
        ok: true,
        telemetryVersion: 2,
        workerId: this.nodeConfig.workerId,
        instanceId: this.instanceId,
        startedAt: snap.startedAt,
        uptimeMs: snap.uptimeMs,
        requestsHandled: snap.requestsHandled,
        errorCount: snap.errorCount,
        failedConnections: snap.failedConnections,
        connections: snap.connections,
        maxConnections: snap.maxConnections,
        rooms: snap.roomsCount,
        publicRoomLocalCount: snap.publicRoomLocalCount,
        queueLength: snap.queuedCount,
        lobbyCount: snap.lobbyCount,
        randomSessionCount: snap.randomSessionCount,
        activeRandomSessions: snap.activeRandomSessions,
        randomRoomHashes: snap.randomRoomHashes,
        customClientCount: snap.customClientCount,
        customPublicClients: snap.customPublicClients,
        customPrivateClients: snap.customPrivateClients,
        publicCustomRoomsCount: snap.publicCustomRoomsCount,
        privateRoomsCount: snap.privateRoomsCount,
        voiceJoinedCount: snap.voiceJoinedCount,
        textConversationsCount: snap.textConversationsCount,
        textSessionHashes: snap.textSessionHashes,
        storageQuotaExceeded: this.storageQuotaExceeded,
        mode: this.isCoordinatedMode() ? 'multi-worker' : 'standalone',
        ts: Date.now()
      });
    }

    if (url.pathname === '/internal/lobby/push') {
      if (body && body.lobby) {
        this.applyClusterLobby(body.lobby);
        this.broadcastLobbyUpdate();
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/random/reserve') {
      const targetId = body && body.targetClientId;
      const roomId = body && body.roomId;
      const partner = body && body.partner;
      const client = targetId ? this.clients.get(targetId) : null;

      if (!client || client.ws.readyState !== WebSocket.OPEN || client.roomId || !client.inRandomQueue) {
        return jsonResponse({ ok: false, reason: 'GONE' });
      }

      const now = Date.now();
      const partnerKey = partner && partner.participantKey ? sanitizeParticipantKey(partner.participantKey) : '';
      client.inRandomQueue = false;
      client.roomId = roomId;
      client.randomPartnerKey = partnerKey || null;
      client.voiceJoined = false;
      client.micActive = false;
      client.muted = true;
      client.hostMuted = false;
      client.speaking = false;
      client.textChatActive = false;
      client.joinedAt = now;

      const peerRoutes = {
        [client.id]: {
          workerId: this.nodeConfig.workerId,
          workerUrl: this.nodeConfig.selfWorkerUrl,
          ...(client.participantKey ? { participantKey: client.participantKey } : {})
        },
        [partner.id]: {
          workerId: partner.workerId,
          workerUrl: partner.workerUrl,
          ...(partnerKey ? { participantKey: partnerKey } : {})
        }
      };

      const selfParticipant = this.buildParticipantFromClient(client, DEFAULT_RANDOM_USERNAME);
      const partnerParticipant = {
        id: partner.id,
        username: sanitizeUsername(partner.username) || DEFAULT_RANDOM_USERNAME,
        country: (typeof partner.country === 'string' && partner.country.trim()) ? partner.country.trim() : UNKNOWN_COUNTRY_LABEL,
        muted: true,
        hostMuted: false,
        speaking: false,
        voiceJoined: false,
        micActive: false,
        joinedAt: now,
        workerId: partner.workerId,
        workerUrl: partner.workerUrl
      };

      let fullSnapshot;
      if (partner.workerId === this.nodeConfig.workerId && this.clients.has(partner.id)) {
        const room = {
          id: roomId,
          name: 'Random Connect Session',
          topic: 'Private 1-on-1 voice and text conversation',
          mode: 'random',
          access: 'private',
          permanent: false,
          creatorId: null,
          createdAt: now,
          partnerDisconnected: false,
          participants: new Map([[client.id, selfParticipant], [partner.id, partnerParticipant]]),
          kickedIds: new Set()
        };
        this.rooms.set(roomId, room);
        this.persistRoom(room);
        client.remoteMode = null;
        client.homeWorkerId = null;
        client.homeWorkerUrl = null;
        this.saveClientAttachment(client);
        fullSnapshot = this.serializeRoomSnapshot(room, client.id, true);
      } else {
        client.remoteMode = 'random';
        client.homeWorkerId = 'random-peer';
        client.homeWorkerUrl = '';
        this.saveClientAttachment(client);
        fullSnapshot = {
          id: roomId,
          name: 'Random Connect Session',
          topic: 'Private 1-on-1 voice and text conversation',
          mode: 'random',
          access: 'private',
          permanent: false,
          creatorId: null,
          isCreator: false,
          participantCount: 2,
          participants: [selfParticipant, partnerParticipant],
          partnerDisconnected: false,
          peerRoutes
        };
        this.saveRemoteRoomCache({
          roomId,
          mode: 'random',
          homeWorkerId: 'random-peer',
          homeWorkerUrl: '',
          snapshot: this.stripSnapshotForClient(fullSnapshot, client.id),
          peerRoutes
        });
      }

      this.send(client.ws, {
        type: 'random:matched',
        room: this.stripSnapshotForClient(fullSnapshot, client.id)
      });
      this.scheduleHeartbeat();
      return jsonResponse({ ok: true, participant: selfParticipant, roomSnapshot: fullSnapshot });
    }

    if (url.pathname === '/internal/room/join') {
      const roomId = body && body.roomId;
      const incoming = body && body.participant;
      const room = roomId ? this.rooms.get(roomId) : null;
      if (!room || room.mode === 'random') {
        return jsonErrorResponse(404, 'ROOM_NOT_FOUND', 'That room does not exist or has already closed.');
      }
      if (!incoming || !incoming.id || !incoming.username) {
        return jsonErrorResponse(400, 'BAD_REQUEST', 'Invalid participant payload.');
      }
      if (room.kickedIds.has(incoming.id)) {
        return jsonErrorResponse(403, 'ROOM_BANNED', 'You were removed from this room by the host.');
      }
      if (!room.participants.has(incoming.id) && room.participants.size >= MAX_ROOM_PARTICIPANTS) {
        return jsonErrorResponse(429, 'ROOM_FULL', 'This room is currently full.');
      }

      const participant = {
        id: incoming.id,
        username: incoming.username,
        muted: incoming.muted !== false,
        hostMuted: Boolean(incoming.hostMuted),
        speaking: false,
        voiceJoined: Boolean(incoming.voiceJoined),
        micActive: Boolean(incoming.micActive),
        joinedAt: incoming.joinedAt || Date.now(),
        workerId: incoming.workerId,
        workerUrl: incoming.workerUrl
      };

      const isNew = !room.participants.has(participant.id);
      room.participants.set(participant.id, participant);
      this.persistRoom(room);
      this.syncRoomToDirectory(room, false);

      if (isNew) {
        this.broadcastToRoom(room, {
          type: 'peer:joined',
          roomId: room.id,
          participant: this.serializeParticipant(participant),
          participantCount: room.participants.size
        }, participant.id);
        this.broadcastLobbyUpdate();
      }

      return jsonResponse({
        ok: true,
        room: this.serializeRoomSnapshot(room, participant.id, true)
      });
    }

    if (url.pathname === '/internal/room/action') {
      const roomId = body && body.roomId;
      const actorId = body && body.actorId;
      const action = body && body.action;
      const room = roomId ? this.rooms.get(roomId) : null;
      if (!room) {
        return jsonErrorResponse(404, 'ROOM_NOT_FOUND', 'Room no longer exists.');
      }

      if (action === 'leave') {
        const participant = room.participants.get(actorId);
        if (!participant) return jsonResponse({ ok: true, left: false });
        room.participants.delete(actorId);

        this.broadcastToRoom(room, {
          type: 'peer:left',
          roomId: room.id,
          peerId: actorId,
          username: participant.username,
          participantCount: room.participants.size,
          reason: body.reason || 'left'
        });

        if (room.mode === 'custom' && room.creatorId === actorId && room.participants.size > 0) {
          const nextHost = room.participants.values().next().value;
          if (nextHost) {
            room.creatorId = nextHost.id;
            this.broadcastToRoom(room, {
              type: 'room:host-changed',
              roomId: room.id,
              creatorId: nextHost.id,
              creatorName: nextHost.username
            });
          }
        }

        if (!room.permanent && room.participants.size === 0) {
          this.rooms.delete(room.id);
          this.deleteRoomRow(room.id);
          this.syncRoomToDirectory(room, true);
        } else {
          this.persistRoom(room);
          this.syncRoomToDirectory(room, false);
        }
        this.broadcastLobbyUpdate();
        return jsonResponse({ ok: true, left: true });
      }

      if (action === 'voice:state') {
        const participant = room.participants.get(actorId);
        if (!participant) return jsonErrorResponse(404, 'NOT_IN_ROOM', 'Participant not found.');
        if (typeof body.voiceJoined === 'boolean') participant.voiceJoined = body.voiceJoined;
        if (typeof body.micActive === 'boolean') participant.micActive = body.micActive;
        if (typeof body.muted === 'boolean') participant.muted = participant.hostMuted ? true : body.muted;
        if (typeof body.speaking === 'boolean') {
          participant.speaking = (!participant.muted && !participant.hostMuted && participant.micActive) ? body.speaking : false;
        }
        this.persistRoom(room);
        this.broadcastToRoom(room, {
          type: 'participant:updated',
          roomId: room.id,
          participant: this.serializeParticipant(participant)
        });
        return jsonResponse({ ok: true });
      }

      if (action === 'set-username') {
        const participant = room.participants.get(actorId);
        if (!participant || !body.username) return jsonErrorResponse(404, 'NOT_IN_ROOM', 'Participant not found.');
        participant.username = body.username;
        this.persistRoom(room);
        this.broadcastToRoom(room, {
          type: 'participant:updated',
          roomId: room.id,
          previousUsername: body.previousUsername || null,
          participant: this.serializeParticipant(participant)
        });
        if (room.creatorId === actorId) {
          this.syncRoomToDirectory(room, false);
          this.broadcastLobbyUpdate();
        }
        return jsonResponse({ ok: true });
      }

      if (action === 'host:mute') {
        if (room.mode !== 'custom' || room.creatorId !== actorId) {
          return jsonErrorResponse(403, 'FORBIDDEN', 'Only the room creator can mute participants.');
        }
        await this.applyHostMuteOnHomeRoom(room, room.participants.get(actorId)?.username || 'Host', body.targetId, body.muted !== false);
        return jsonResponse({ ok: true });
      }

      if (action === 'host:kick') {
        if (room.mode !== 'custom' || room.creatorId !== actorId) {
          return jsonErrorResponse(403, 'FORBIDDEN', 'Only the room creator can remove participants.');
        }
        await this.applyHostKickOnHomeRoom(room, room.participants.get(actorId)?.username || 'Host', body.targetId);
        return jsonResponse({ ok: true });
      }

      if (action === 'host:close') {
        if (room.mode !== 'custom' || room.creatorId !== actorId) {
          return jsonErrorResponse(403, 'FORBIDDEN', 'Only the room creator can close this room.');
        }
        await this.applyHostCloseOnHomeRoom(room, room.participants.get(actorId)?.username || 'Host');
        return jsonResponse({ ok: true });
      }

      return jsonErrorResponse(400, 'BAD_ACTION', 'Unknown room action.');
    }

    if (url.pathname === '/internal/room/event') {
      const roomId = body && body.roomId;
      const event = body && body.event;
      const peerRoutes = body && body.peerRoutes;
      const excludeClientId = body && body.excludeClientId;

      if (!roomId || !event) return jsonResponse({ ok: true });

      const rr = this.remoteRooms.get(roomId);
      if (rr) {
        if (peerRoutes && typeof peerRoutes === 'object') {
          rr.peerRoutes = { ...rr.peerRoutes, ...peerRoutes };
        }
        if (event.type === 'peer:left' && event.peerId && rr.peerRoutes) {
          delete rr.peerRoutes[event.peerId];
        }
        if (body.closeRoom) {
          this.deleteRemoteRoomCache(roomId);
        } else {
          this.saveRemoteRoomCache(rr);
        }
      }

      for (const client of this.clients.values()) {
        if (client.roomId !== roomId) continue;
        if (excludeClientId && client.id === excludeClientId) continue;
        if (body.closeRoom) {
          client.roomId = null;
          client.remoteMode = null;
          client.homeWorkerId = null;
          client.homeWorkerUrl = null;
          client.voiceJoined = false;
          client.micActive = false;
          client.muted = true;
          client.hostMuted = false;
          client.speaking = false;
          client.textChatActive = false;
          this.saveClientAttachment(client);
        }
        this.send(client.ws, event);
      }
      if (body.closeRoom) {
        this.scheduleHeartbeat();
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/relay') {
      const roomId = body && body.roomId;
      const toId = body && body.toId;
      const targetClient = toId ? this.clients.get(toId) : null;
      if (!targetClient || targetClient.roomId !== roomId) {
        return jsonResponse({ ok: false, reason: 'PEER_NOT_FOUND' });
      }

      if (typeof body.hostMuted === 'boolean') {
        targetClient.hostMuted = body.hostMuted;
        if (body.hostMuted) {
          targetClient.muted = true;
          targetClient.speaking = false;
        }
        this.saveClientAttachment(targetClient);
      }

      if (body.forceLeaveRoomId && targetClient.roomId === body.forceLeaveRoomId) {
        targetClient.roomId = null;
        targetClient.remoteMode = null;
        targetClient.homeWorkerId = null;
        targetClient.homeWorkerUrl = null;
        targetClient.randomPartnerKey = null;
        targetClient.voiceJoined = false;
        targetClient.micActive = false;
        targetClient.muted = true;
        targetClient.hostMuted = false;
        targetClient.speaking = false;
        targetClient.textChatActive = false;
        this.saveClientAttachment(targetClient);
        this.scheduleHeartbeat();
      }

      if (body.markPartnerDisconnected) {
        const localRoom = this.rooms.get(roomId);
        if (localRoom) {
          localRoom.partnerDisconnected = true;
          this.persistRoom(localRoom);
        }
      }

      if (Array.isArray(body.events)) {
        for (const evt of body.events) {
          this.send(targetClient.ws, evt);
        }
      }
      return jsonResponse({ ok: true });
    }

    return jsonErrorResponse(404, 'NOT_FOUND', 'Unknown internal edge endpoint.');
  }

  // ==================== COORDINATOR: PUBLIC LOUNGE ====================

  getPublicRoomSnapshot(viewerId = null) {
    const rows = this.ctx.storage.sql
      .exec('SELECT * FROM public_participants ORDER BY joined_at ASC')
      .toArray();
    const peerRoutes = {};
    const participants = rows.map((r) => {
      peerRoutes[r.client_id] = {
        workerId: r.worker_id,
        workerUrl: r.worker_url
      };
      return {
        id: r.client_id,
        username: r.username,
        muted: Boolean(r.muted || r.host_muted),
        hostMuted: Boolean(r.host_muted),
        speaking: Boolean(r.speaking && !r.muted && !r.host_muted),
        voiceJoined: Boolean(r.voice_joined),
        micActive: Boolean(r.mic_active),
        joinedAt: Number(r.joined_at)
      };
    });

    return {
      id: PUBLIC_ROOM_ID,
      name: 'Public Lounge',
      topic: 'Open community voice and text discussion',
      mode: 'public',
      access: 'public',
      permanent: true,
      creatorId: null,
      isCreator: false,
      participantCount: participants.length,
      participants,
      partnerDisconnected: false,
      peerRoutes,
      viewerId
    };
  }

  getDistinctPublicRoomWorkers(excludeWorkerId = null) {
    const rows = this.ctx.storage.sql
      .exec('SELECT DISTINCT worker_id, worker_url FROM public_participants')
      .toArray();
    return rows.filter((r) => r.worker_url && (!excludeWorkerId || r.worker_id !== excludeWorkerId));
  }

  async broadcastPublicRoomEvent(event, peerRoutes, excludeWorkerId = null, excludeClientId = null) {
    const targets = this.getDistinctPublicRoomWorkers(excludeWorkerId);
    if (targets.length === 0) return;
    await this.syncPrimaryClusterKeysIfNeeded();
    const secret = this.getPrimaryClusterSecret();

    await Promise.allSettled(
      targets.map((t) => {
        if (t.worker_id === 'local-primary' && !t.worker_url.startsWith('http')) {
          return this.callEdgeFromCoordinator('/internal/room/event', {
            roomId: PUBLIC_ROOM_ID,
            event,
            peerRoutes,
            excludeClientId
          });
        }
        return signedWorkerFetch(t.worker_url, '/internal/room/event', {
          method: 'POST',
          body: { roomId: PUBLIC_ROOM_ID, event, peerRoutes, excludeClientId },
          secret,
          senderId: 'coord:public-room',
          timeoutMs: 5000
        });
      })
    );
  }

  async syncPublicCountToRegistry(count) {
    await this.syncPrimaryClusterKeysIfNeeded();
    const id = this.env.DISCUSSION_HUB.idFromName('coord:registry');
    const stub = this.env.DISCUSSION_HUB.get(id);
    const body = JSON.stringify({ publicRoomCount: count });
    const secret = this.getPrimaryClusterSecret();
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Afri-DO-Role': 'registry',
      'X-Afri-DO-Bridge': '1',
      'X-Afri-Process-Cap': getRuntimeProcessCap(),
      'X-Afri-Sender': 'coord:public-room'
    };
    if (secret) {
      Object.assign(headers, await buildSignedHeaders({ secret, senderId: 'coord:public-room', method: 'POST', pathAndQuery: '/internal/coord/public-count', bodyText: body }));
    }
    await stub.fetch(new Request('https://registry.internal/internal/coord/public-count', { method: 'POST', headers, body }));
  }

  async notifyRegistryTelemetryDirty() {
    if (!this.isAdminWatchActive()) return;
    const now = Date.now();
    if (now - this.lastAdminNotifyAt < 120) return;
    this.lastAdminNotifyAt = now;
    try {
      await this.syncPrimaryClusterKeysIfNeeded();
      const id = this.env.DISCUSSION_HUB.idFromName('coord:registry');
      const stub = this.env.DISCUSSION_HUB.get(id);
      const body = JSON.stringify({ source: this.role, ts: now });
      const secret = this.getPrimaryClusterSecret();
      const senderId = this.role === 'matchmaker' ? 'coord:matchmaker' : 'coord:public-room';
      const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Afri-DO-Role': 'registry',
        'X-Afri-DO-Bridge': '1',
        'X-Afri-Process-Cap': getRuntimeProcessCap(),
        'X-Afri-Sender': senderId
      };
      if (secret) {
        Object.assign(headers, await buildSignedHeaders({ secret, senderId, method: 'POST', pathAndQuery: '/internal/coord/telemetry-ping', bodyText: body }));
      }
      await stub.fetch(new Request('https://registry.internal/internal/coord/telemetry-ping', { method: 'POST', headers, body }));
    } catch {
      // non-fatal admin telemetry ping failure
    }
  }

  async callEdgeFromCoordinator(path, body) {
    const stub = this.env.DISCUSSION_HUB.get(this.env.DISCUSSION_HUB.idFromName('global'));
    const bodyText = JSON.stringify(body);
    const secret = this.getPrimaryClusterSecret();
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Afri-DO-Role': 'edge',
      'X-Afri-DO-Bridge': '1',
      'X-Afri-Process-Cap': getRuntimeProcessCap(),
      'X-Afri-Sender': 'coord'
    };
    if (secret) {
      Object.assign(headers, await buildSignedHeaders({ secret, senderId: 'coord', method: 'POST', pathAndQuery: path, bodyText }));
    }
    const res = await stub.fetch(new Request(`https://edge.internal${path}`, { method: 'POST', headers, body: bodyText }));
    return res.json().catch(() => ({}));
  }

  async handlePublicRoomRequest(request, url) {
    const { text, json: body } = await readJsonBody(request);
    const auth = await this.verifyInternalCaller(request, text, true);
    if (!auth.ok) {
      return jsonErrorResponse(auth.status, auth.code, auth.error);
    }

    if (url.pathname === '/internal/coord/public-room/join') {
      const p = body && body.participant;
      if (!p || !p.id || !p.username || !p.workerId || !p.workerUrl) {
        return jsonErrorResponse(400, 'BAD_REQUEST', 'Invalid public participant payload.');
      }

      const existing = this.ctx.storage.sql.exec('SELECT client_id FROM public_participants WHERE client_id = ?', p.id).toArray();
      const countRow = this.ctx.storage.sql.exec('SELECT COUNT(*) AS cnt FROM public_participants').toArray()[0];
      const currentCount = countRow ? Number(countRow.cnt) : 0;

      if (existing.length === 0 && currentCount >= MAX_ROOM_PARTICIPANTS) {
        return jsonErrorResponse(429, 'ROOM_FULL', 'Public Lounge is currently full.');
      }

      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO public_participants
         (client_id, username, worker_id, worker_url, muted, host_muted, voice_joined, mic_active, speaking, joined_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        p.id,
        p.username,
        p.workerId,
        p.workerUrl,
        p.muted === false ? 0 : 1,
        p.hostMuted ? 1 : 0,
        p.voiceJoined ? 1 : 0,
        p.micActive ? 1 : 0,
        p.speaking ? 1 : 0,
        p.joinedAt || Date.now()
      );

      const snapshot = this.getPublicRoomSnapshot(p.id);
      if (existing.length === 0) {
        const joinedPart = snapshot.participants.find((item) => item.id === p.id);
        this.ctx.waitUntil((async () => {
          await this.broadcastPublicRoomEvent({
            type: 'peer:joined',
            roomId: PUBLIC_ROOM_ID,
            participant: joinedPart,
            participantCount: snapshot.participantCount
          }, snapshot.peerRoutes, null, p.id);
          await this.syncPublicCountToRegistry(snapshot.participantCount);
        })());
      }

      return jsonResponse({ ok: true, room: snapshot });
    }

    if (url.pathname === '/internal/coord/public-room/leave') {
      const clientId = body && body.clientId;
      if (!clientId) return jsonResponse({ ok: true });
      const row = this.ctx.storage.sql.exec('SELECT username FROM public_participants WHERE client_id = ?', clientId).toArray()[0];
      if (!row) return jsonResponse({ ok: true });

      this.ctx.storage.sql.exec('DELETE FROM public_participants WHERE client_id = ?', clientId);
      const snapshot = this.getPublicRoomSnapshot();

      this.ctx.waitUntil((async () => {
        await this.broadcastPublicRoomEvent({
          type: 'peer:left',
          roomId: PUBLIC_ROOM_ID,
          peerId: clientId,
          username: row.username,
          participantCount: snapshot.participantCount,
          reason: (body && body.reason) || 'left'
        }, snapshot.peerRoutes);
        await this.syncPublicCountToRegistry(snapshot.participantCount);
      })());
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/public-room/action') {
      const clientId = body && body.clientId;
      const row = clientId ? this.ctx.storage.sql.exec('SELECT * FROM public_participants WHERE client_id = ?', clientId).toArray()[0] : null;
      if (!row) return jsonErrorResponse(404, 'NOT_IN_ROOM', 'Not in public lounge.');

      if (body.action === 'set-username' && body.username) {
        this.ctx.storage.sql.exec('UPDATE public_participants SET username = ? WHERE client_id = ?', body.username, clientId);
      } else if (body.action === 'voice:state') {
        const hostMuted = Boolean(row.host_muted);
        const voiceJoined = typeof body.voiceJoined === 'boolean' ? (body.voiceJoined ? 1 : 0) : row.voice_joined;
        const micActive = typeof body.micActive === 'boolean' ? (body.micActive ? 1 : 0) : row.mic_active;
        const muted = typeof body.muted === 'boolean' ? (hostMuted || body.muted ? 1 : 0) : row.muted;
        const speaking = typeof body.speaking === 'boolean' ? (!muted && !hostMuted && micActive && body.speaking ? 1 : 0) : row.speaking;
        this.ctx.storage.sql.exec(
          'UPDATE public_participants SET voice_joined = ?, mic_active = ?, muted = ?, speaking = ? WHERE client_id = ?',
          voiceJoined,
          micActive,
          muted,
          speaking,
          clientId
        );
      }

      const snapshot = this.getPublicRoomSnapshot();
      const updated = snapshot.participants.find((p) => p.id === clientId);
      if (updated) {
        this.ctx.waitUntil((async () => {
          await this.broadcastPublicRoomEvent({
            type: 'participant:updated',
            roomId: PUBLIC_ROOM_ID,
            previousUsername: body.previousUsername || null,
            participant: updated
          }, snapshot.peerRoutes);
          if (body.action === 'voice:state') {
            await this.notifyRegistryTelemetryDirty();
          }
        })());
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/public-room/admin-watch') {
      const until = body && typeof body.until === 'number' ? body.until : 0;
      this.setAdminWatchUntil(until);
      return jsonResponse({ ok: true, adminWatchUntil: this.adminWatchUntil });
    }

    if (url.pathname === '/internal/coord/public-room/stats' && request.method === 'GET') {
      const rows = this.ctx.storage.sql
        .exec('SELECT worker_id, COUNT(*) AS cnt, SUM(CASE WHEN voice_joined = 1 THEN 1 ELSE 0 END) AS voice_cnt FROM public_participants GROUP BY worker_id')
        .toArray();
      const byWorker = {};
      let totalCount = 0;
      let voiceCount = 0;
      for (const r of rows) {
        const cnt = Number(r.cnt || 0);
        const vCnt = Number(r.voice_cnt || 0);
        totalCount += cnt;
        voiceCount += vCnt;
        if (r.worker_id) {
          byWorker[r.worker_id] = { count: cnt, voiceCount: vCnt };
        }
      }
      return jsonResponse({ ok: true, totalCount, voiceCount, byWorker });
    }

    if (url.pathname === '/internal/coord/public-room/prune-worker') {
      const workerId = body && body.workerId;
      if (!workerId) return jsonResponse({ ok: true, removed: 0 });
      const removedRows = this.ctx.storage.sql
        .exec('SELECT client_id, username FROM public_participants WHERE worker_id = ?', workerId)
        .toArray();
      if (removedRows.length === 0) return jsonResponse({ ok: true, removed: 0 });

      this.ctx.storage.sql.exec('DELETE FROM public_participants WHERE worker_id = ?', workerId);
      const snapshot = this.getPublicRoomSnapshot();

      this.ctx.waitUntil((async () => {
        for (const r of removedRows) {
          await this.broadcastPublicRoomEvent({
            type: 'peer:left',
            roomId: PUBLIC_ROOM_ID,
            peerId: r.client_id,
            username: r.username,
            participantCount: snapshot.participantCount,
            reason: 'disconnected'
          }, snapshot.peerRoutes);
        }
        await this.syncPublicCountToRegistry(snapshot.participantCount);
      })());

      return jsonResponse({ ok: true, removed: removedRows.length });
    }

    return jsonErrorResponse(404, 'NOT_FOUND', 'Unknown public room endpoint.');
  }

  // ==================== COORDINATOR: ATOMIC RANDOM MATCHMAKER ====================

  async handleMatchmakerRequest(request, url) {
    const { text, json: body } = await readJsonBody(request);
    const auth = await this.verifyInternalCaller(request, text, true);
    if (!auth.ok) {
      return jsonErrorResponse(auth.status, auth.code, auth.error);
    }

    if (url.pathname === '/internal/coord/match/enqueue') {
      const { clientId, participantKey, username, country, workerId, workerUrl } = body || {};
      if (!clientId || !workerId || !workerUrl) {
        return jsonErrorResponse(400, 'BAD_REQUEST', 'Missing client details for Random Connect queue.');
      }
      const now = Date.now();
      const callerKey = sanitizeParticipantKey(participantKey);
      const effectiveUsername = sanitizeUsername(username) || DEFAULT_RANDOM_USERNAME;
      const effectiveCountry = (typeof country === 'string' && country.trim()) ? country.trim() : UNKNOWN_COUNTRY_LABEL;

      // Purge expired cooldowns & stale queue entries (>30 min) or existing entry for caller
      this.purgeExpiredCooldowns(now);
      this.ctx.storage.sql.exec('DELETE FROM random_queue_global WHERE queued_at < ? OR client_id = ?', now - 30 * 60000, clientId);

      const blockedKeys = callerKey ? this.getBlockedParticipantKeys(callerKey, now) : new Set();

      const candidates = this.ctx.storage.sql
        .exec('SELECT * FROM random_queue_global ORDER BY queued_at ASC')
        .toArray();

      await this.syncPrimaryClusterKeysIfNeeded();
      const secret = this.getPrimaryClusterSecret();

      for (const peerB of candidates) {
        if (!peerB || !peerB.client_id || peerB.client_id === clientId) continue;

        const peerBKey = sanitizeParticipantKey(peerB.participant_key || '');
        if (callerKey && peerBKey && (peerBKey === callerKey || blockedKeys.has(peerBKey))) {
          // Leave peerB in the queue so other non-restricted users can still match with peerB
          continue;
        }

        const roomId = `rc-${randomHex(6)}`;
        let reserveOk = false;
        let reserveData = {};
        try {
          const reserveRes = await signedWorkerFetch(peerB.worker_url, '/internal/random/reserve', {
            method: 'POST',
            body: {
              roomId,
              targetClientId: peerB.client_id,
              partner: {
                id: clientId,
                participantKey: callerKey,
                username: effectiveUsername,
                country: effectiveCountry,
                workerId,
                workerUrl
              }
            },
            secret,
            senderId: 'coord:matchmaker',
            timeoutMs: 4500
          });
          reserveData = await reserveRes.json().catch(() => ({}));
          reserveOk = Boolean(reserveRes.ok && reserveData && reserveData.ok);
        } catch {
          reserveOk = false;
        }

        // Matched successfully OR peerB is stale/gone -> remove from queue
        this.ctx.storage.sql.exec('DELETE FROM random_queue_global WHERE client_id = ?', peerB.client_id);

        if (reserveOk && reserveData.roomSnapshot) {
          this.ctx.waitUntil(this.notifyRegistryTelemetryDirty());
          return jsonResponse({
            ok: true,
            matched: true,
            roomId,
            roomSnapshot: reserveData.roomSnapshot
          });
        }
      }

      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO random_queue_global (client_id, participant_key, username, country, worker_id, worker_url, queued_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        clientId,
        callerKey || '',
        effectiveUsername,
        effectiveCountry,
        workerId,
        workerUrl,
        now
      );
      this.ctx.waitUntil(this.notifyRegistryTelemetryDirty());
      return jsonResponse({ ok: true, matched: false, queued: true });
    }

    if (url.pathname === '/internal/coord/match/cooldown') {
      const { keyA, keyB, reason, expiresAt } = body || {};
      const norm = normalizeRandomPairKey(keyA, keyB);
      if (!norm) {
        return jsonErrorResponse(400, 'BAD_REQUEST', 'Valid pair participant keys required.');
      }
      const now = Date.now();
      const durationMs = this.getCooldownDurationMs();
      const targetExpiresAt = Number.isFinite(Number(expiresAt)) && Number(expiresAt) > now
        ? Math.min(Number(expiresAt), now + Math.max(durationMs, 60000))
        : now + durationMs;
      const finalExpiresAt = this.upsertCooldownRow(norm.peerA, norm.peerB, targetExpiresAt, reason || 'ended', now);
      await this.scheduleMatchmakerCooldownAlarm();
      return jsonResponse({
        ok: true,
        pairKey: norm.pairKey,
        expiresAt: finalExpiresAt
      });
    }

    if (url.pathname === '/internal/coord/match/remove') {
      const clientId = body && body.clientId;
      if (clientId) {
        this.ctx.storage.sql.exec('DELETE FROM random_queue_global WHERE client_id = ?', clientId);
        this.ctx.waitUntil(this.notifyRegistryTelemetryDirty());
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/match/prune-worker') {
      const workerId = body && body.workerId;
      if (workerId) {
        this.ctx.storage.sql.exec('DELETE FROM random_queue_global WHERE worker_id = ?', workerId);
        this.ctx.waitUntil(this.notifyRegistryTelemetryDirty());
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/match/admin-watch') {
      const until = body && typeof body.until === 'number' ? body.until : 0;
      this.setAdminWatchUntil(until);
      return jsonResponse({ ok: true, adminWatchUntil: this.adminWatchUntil });
    }

    if (url.pathname === '/internal/coord/match/stats' && request.method === 'GET') {
      const now = Date.now();
      this.ctx.storage.sql.exec('DELETE FROM random_queue_global WHERE queued_at < ?', now - 30 * 60000);
      const rows = this.ctx.storage.sql
        .exec('SELECT worker_id, COUNT(*) AS cnt FROM random_queue_global GROUP BY worker_id')
        .toArray();
      const byWorker = {};
      let totalQueued = 0;
      for (const r of rows) {
        const cnt = Number(r.cnt || 0);
        totalQueued += cnt;
        if (r.worker_id) {
          byWorker[r.worker_id] = cnt;
        }
      }
      return jsonResponse({ ok: true, totalQueued, byWorker });
    }

    return jsonErrorResponse(404, 'NOT_FOUND', 'Unknown matchmaker endpoint.');
  }

  // ==================== COORDINATOR: CENTRAL REGISTRY, HEALTH & ADMIN ====================

  recordRecentDispatch(workerId) {
    const now = Date.now();
    const list = this.recentDispatches.get(workerId) || [];
    while (list.length > 0 && now - list[0] > 8000) {
      list.shift();
    }
    list.push(now);
    this.recentDispatches.set(workerId, list);
  }

  getRecentDispatchPenalty(workerId) {
    const now = Date.now();
    const list = this.recentDispatches.get(workerId) || [];
    while (list.length > 0 && now - list[0] > 8000) {
      list.shift();
    }
    return list.length;
  }

  upsertWorkerSessionRefs(workerId, randomHashes = [], textHashes = []) {
    if (!workerId) return;
    this.ctx.storage.sql.exec('DELETE FROM worker_session_refs WHERE worker_id = ?', workerId);
    for (const h of sanitizeSessionHashList(randomHashes)) {
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO worker_session_refs (worker_id, kind, session_hash) VALUES (?, 'random', ?)",
        workerId,
        h
      );
    }
    for (const h of sanitizeSessionHashList(textHashes)) {
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO worker_session_refs (worker_id, kind, session_hash) VALUES (?, 'text', ?)",
        workerId,
        h
      );
    }
  }

  clearWorkerRegistryActiveGauges(workerId) {
    if (!workerId) return;
    this.ctx.storage.sql.exec(
      `UPDATE worker_registry
       SET active_connections = 0, rooms_count = 0, public_room_count = 0, queue_length = 0,
           lobby_count = 0, random_session_count = 0, active_random_sessions = 0,
           custom_client_count = 0, custom_public_clients = 0, custom_private_clients = 0,
           public_custom_rooms_count = 0, private_rooms_count = 0, voice_joined_count = 0,
           text_conversations_count = 0, uptime_ms = 0
       WHERE id = ?`,
      workerId
    );
    this.ctx.storage.sql.exec('DELETE FROM worker_session_refs WHERE worker_id = ?', workerId);
  }

  ensureLocalPrimaryRow(pagesOrigin = '', w1Origin = '') {
    const now = Date.now();
    const existing = this.ctx.storage.sql.exec("SELECT id FROM worker_registry WHERE id = 'local-primary'").toArray()[0];
    const resolvedW1 = w1Origin || this.resolveWorker1Origin();
    let primaryEdgeUrl = resolvedW1 || (pagesOrigin ? `${pagesOrigin.replace(/\/+$/, '')}/api/discussion/edge/primary` : 'binding://local-primary');
    let wsUrl = null;
    if (resolvedW1) {
      const norm = normalizeWorkerBaseUrl(resolvedW1, { allowInsecureLocalDev: false });
      if (norm.ok) {
        primaryEdgeUrl = norm.httpOrigin;
        wsUrl = norm.wsUrl;
      }
    }

    const label = resolvedW1 ? 'Worker 1 (Coordinator)' : 'Primary Node';
    const maxConn = DEFAULT_WORKER_MAX_CONNECTIONS;

    if (!existing) {
      this.ctx.storage.sql.exec(
        `INSERT INTO worker_registry
         (id, url, ws_url, label, source, enabled, status, active_connections, max_connections, started_at, last_heartbeat_at, last_telemetry_at, verified_at, created_at, updated_at)
         VALUES ('local-primary', ?, ?, ?, 'system', 1, 'online', 0, ?, ?, ?, ?, ?, ?, ?)`,
        primaryEdgeUrl,
        wsUrl,
        label,
        maxConn,
        now,
        now,
        now,
        now,
        now,
        now
      );
    } else if (primaryEdgeUrl !== 'binding://local-primary') {
      this.ctx.storage.sql.exec(
        'UPDATE worker_registry SET url = ?, ws_url = COALESCE(?, ws_url), label = ?, max_connections = ?, updated_at = ? WHERE id = ?',
        primaryEdgeUrl,
        wsUrl,
        label,
        maxConn,
        now,
        'local-primary'
      );
    }
  }

  getRegisteredWorkerRows() {
    return this.ctx.storage.sql.exec('SELECT * FROM worker_registry ORDER BY source ASC, created_at ASC').toArray();
  }

  mapWorkerRowForLogic(row) {
    return {
      id: row.id,
      url: row.url,
      wsUrl: row.ws_url || null,
      label: row.label,
      source: row.source,
      envKey: row.env_key || null,
      enabled: Boolean(row.enabled),
      status: row.status,
      activeConnections: Number(row.active_connections || 0),
      maxConnections: Number(row.max_connections || DEFAULT_WORKER_MAX_CONNECTIONS),
      roomsCount: Number(row.rooms_count || 0),
      publicRoomCount: Number(row.public_room_count || 0),
      queueLength: Number(row.queue_length || 0),
      lobbyCount: Number(row.lobby_count || 0),
      randomSessionCount: Number(row.random_session_count || 0),
      activeRandomSessions: Number(row.active_random_sessions || 0),
      customClientCount: Number(row.custom_client_count || 0),
      customPublicClients: Number(row.custom_public_clients || 0),
      customPrivateClients: Number(row.custom_private_clients || 0),
      publicCustomRoomsCount: Number(row.public_custom_rooms_count || 0),
      privateRoomsCount: Number(row.private_rooms_count || 0),
      voiceJoinedCount: Number(row.voice_joined_count || 0),
      textConversationsCount: Number(row.text_conversations_count || 0),
      startedAt: Number(row.started_at || 0) || null,
      uptimeMs: Number(row.uptime_ms || 0),
      requestsHandled: Number(row.requests_handled || 0),
      workerErrorCount: Number(row.worker_error_count || 0),
      probeErrorCount: Number(row.probe_error_count || 0),
      errorCount: Number(row.error_count || 0),
      failedConnections: Number(row.failed_connections || 0),
      latencyMs: Number(row.latency_ms || 0),
      consecutiveErrors: Number(row.consecutive_errors || 0),
      recentErrors: Number(row.recent_errors || 0),
      lastError: row.last_error || null,
      lastErrorAt: row.last_error_at ? Number(row.last_error_at) : null,
      cooldownUntil: row.cooldown_until ? Number(row.cooldown_until) : null,
      quotaWarning: Boolean(row.quota_warning),
      lastHeartbeatAt: Number(row.last_heartbeat_at || 0),
      lastTelemetryAt: row.last_telemetry_at ? Number(row.last_telemetry_at) : null,
      lastCheckedAt: row.last_checked_at ? Number(row.last_checked_at) : null,
      verifiedAt: row.verified_at ? Number(row.verified_at) : null,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at)
    };
  }

  buildGlobalLobbyState() {
    const now = Date.now();
    const workers = this.getRegisteredWorkerRows();
    let onlineCount = 0;
    for (const w of workers) {
      if (w.enabled && w.status !== 'offline') {
        if (w.id === 'local-primary' || (now - Number(w.last_heartbeat_at || 0) < HEARTBEAT_STALE_MS * 2)) {
          onlineCount += Math.max(0, Number(w.active_connections || 0));
        }
      }
    }

    const publicRoomCount = Number(this.getMeta('public_room_count') || 0);
    const roomRows = this.ctx.storage.sql
      .exec("SELECT room_id, name, topic, host_name, participant_count, created_at FROM room_directory WHERE mode = 'custom' AND access = 'public' AND participant_count > 0 ORDER BY participant_count DESC, created_at DESC")
      .toArray();

    return {
      type: 'lobby:update',
      publicRoomCount,
      onlineCount,
      publicRooms: roomRows.map((r) => ({
        id: r.room_id,
        name: r.name,
        topic: r.topic,
        hostName: r.host_name || 'Member',
        participantCount: Number(r.participant_count || 0),
        createdAt: Number(r.created_at)
      }))
    };
  }

  async pushClusterLobbyToWorkers(excludeWorkerId = null) {
    const lobby = this.buildGlobalLobbyState();
    const workers = this.getRegisteredWorkerRows().filter(
      (w) => w.enabled && w.status !== 'offline' && w.id !== excludeWorkerId && (w.active_connections > 0 || w.id === 'local-primary')
    );
    const clusterAuth = await this.ensureRegistryClusterAuth();
    const clusterSecret = clusterAuth.clusterTransportSecret;

    await Promise.allSettled(
      workers.map((w) => {
        if (w.id === 'local-primary') {
          return this.callEdgeFromCoordinator('/internal/lobby/push', { lobby });
        }
        return signedWorkerFetch(w.url, '/internal/lobby/push', {
          method: 'POST',
          body: { lobby },
          secret: clusterSecret,
          senderId: 'coord:registry',
          timeoutMs: 4000
        });
      })
    );
  }

  async verifyExternalWorkerHandshake({ workerId, httpOrigin, coordinatorUrl }) {
    const challenge = randomHex(24);
    const pairNonce = randomHex(24);
    const started = Date.now();
    const clusterAuth = await this.ensureRegistryClusterAuth();
    const authSecret = clusterAuth.clusterTransportSecret;
    const now = Date.now();

    try {
      this.ctx.storage.sql.exec('DELETE FROM pending_pairings WHERE expires_at <= ?', now);
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO pending_pairings (pair_nonce, worker_id, worker_url, expires_at) VALUES (?, ?, ?, ?)',
        pairNonce,
        workerId,
        httpOrigin,
        now + 30000
      );
    } catch {
      // ignore table write errors
    }

    try {
      const response = await signedWorkerFetch(httpOrigin, '/internal/verify', {
        method: 'POST',
        body: {
          challenge,
          pairNonce,
          workerId,
          coordinatorUrl,
          selfWorkerUrl: httpOrigin,
          clusterActive: true,
          coordPublicKeyJwk: clusterAuth.coordPublicKeyJwk,
          clusterTransportSecret: authSecret,
          clusterParticipantKey: clusterAuth.clusterParticipantKey
        },
        secret: authSecret,
        ecdsaPrivateKeyJwk: clusterAuth.coordPrivateKeyJwk,
        senderId: 'coord:registry',
        timeoutMs: 6500
      });

      const latencyMs = Date.now() - started;
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        return {
          ok: false,
          latencyMs,
          code: data.code || `HTTP_${response.status}`,
          error: data.error || `Worker returned HTTP ${response.status} during ownership verification.`
        };
      }

      if (!data.ok || data.challengeEcho !== challenge) {
        return {
          ok: false,
          latencyMs,
          code: 'CHALLENGE_MISMATCH',
          error: 'Endpoint failed Worker challenge-response verification.'
        };
      }

      const expectedProof = await hmacSha256Hex(authSecret, `${challenge}:${httpOrigin}:${workerId}`);
      if (!data.proof || !constantTimeEqualStrings(String(data.proof).toLowerCase(), expectedProof)) {
        return {
          ok: false,
          latencyMs,
          code: 'PROOF_INVALID',
          error: 'Worker cryptographic ownership proof did not match.'
        };
      }

      if (data.workerPublicKeyJwk || data.workerProofSig) {
        if (!isValidEcdsaPublicKeyJwk(data.workerPublicKeyJwk) || typeof data.workerProofSig !== 'string') {
          return {
            ok: false,
            latencyMs,
            code: 'PROOF_INVALID',
            error: 'Worker ECDSA ownership signature malformed.'
          };
        }
        const sigValid = await verifyEcdsaPayload(
          data.workerPublicKeyJwk,
          `${challenge}:${httpOrigin}:${workerId}:${pairNonce}`,
          data.workerProofSig
        );
        if (!sigValid) {
          return {
            ok: false,
            latencyMs,
            code: 'PROOF_INVALID',
            error: 'Worker ECDSA ownership signature did not match.'
          };
        }
      }

      return {
        ok: true,
        latencyMs,
        workerPublicKeyJwk: data.workerPublicKeyJwk || null,
        health: data.health || {}
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        code: 'UNREACHABLE',
        error: err && err.name === 'AbortError'
          ? 'Timed out waiting for Worker verification response.'
          : (err && err.message ? err.message : 'Unable to reach Worker URL.')
      };
    } finally {
      try {
        this.ctx.storage.sql.exec('DELETE FROM pending_pairings WHERE pair_nonce = ?', pairNonce);
      } catch {
        // ignore cleanup failure
      }
    }
  }

  async notifyPrimaryOfClusterState(pagesOrigin = '', w1Origin = '') {
    const extRows = this.ctx.storage.sql
      .exec("SELECT COUNT(*) AS cnt FROM worker_registry WHERE id != 'local-primary' AND enabled = 1")
      .toArray()[0];
    const clusterActive = extRows && Number(extRows.cnt) > 0;
    const resolvedW1 = w1Origin || this.resolveWorker1Origin();
    const primarySelf = resolvedW1 || (pagesOrigin ? `${pagesOrigin.replace(/\/+$/, '')}/api/discussion/edge/primary` : '');
    const clusterAuth = await this.ensureRegistryClusterAuth();

    if (pagesOrigin) {
      this.setMeta('pages_origin', pagesOrigin.replace(/\/+$/, ''));
    }

    await this.callEdgeFromCoordinator('/internal/verify', {
      challenge: randomHex(12),
      workerId: 'local-primary',
      coordinatorUrl: '',
      selfWorkerUrl: primarySelf,
      clusterActive,
      coordPublicKeyJwk: clusterAuth.coordPublicKeyJwk,
      clusterTransportSecret: clusterAuth.clusterTransportSecret,
      clusterParticipantKey: clusterAuth.clusterParticipantKey
    });
  }

  async syncEnvWorkersIfNeeded(pagesOrigin = '', w1Origin = '', forwardedEnvWorkers = []) {
    const localEnvWorkers = extractEnvWorkerConfigs(this.env, { allowInsecureLocalDev: false })
      .filter((ew) => ew.workerNumber >= 2);
    const mergedMap = new Map();
    for (const ew of localEnvWorkers) {
      mergedMap.set(ew.httpOrigin, ew);
    }
    for (const fw of Array.isArray(forwardedEnvWorkers) ? forwardedEnvWorkers : []) {
      if (fw && fw.httpOrigin && !mergedMap.has(fw.httpOrigin)) {
        mergedMap.set(fw.httpOrigin, fw);
      }
    }
    const envWorkers = Array.from(mergedMap.values()).sort((a, b) => a.workerNumber - b.workerNumber);
    const hasUnregisteredEnv = envWorkers.some((ew) => {
      if (pagesOrigin && ew.httpOrigin === pagesOrigin.replace(/\/+$/, '')) return false;
      if (w1Origin && ew.httpOrigin === w1Origin) return false;
      const existing = this.ctx.storage.sql.exec('SELECT id FROM worker_registry WHERE url = ?', ew.httpOrigin).toArray()[0];
      return !existing;
    });

    const now = Date.now();
    const lastSync = Number(this.getMeta('last_env_sync_at') || 0);
    if (!hasUnregisteredEnv && now - lastSync < 15000) return;
    this.setMeta('last_env_sync_at', String(now));

    const resolvedW1 = w1Origin || this.resolveWorker1Origin();
    const coordUrl = resolvedW1 || (pagesOrigin ? `${pagesOrigin.replace(/\/+$/, '')}/api/discussion/coord` : '');
    const envOriginSet = new Set(envWorkers.map((w) => w.httpOrigin));

    for (const ew of envWorkers) {
      if (pagesOrigin && ew.httpOrigin === pagesOrigin.replace(/\/+$/, '')) continue;
      if (resolvedW1 && ew.httpOrigin === resolvedW1) continue;
      const workerId = await deriveWorkerIdFromUrl(ew.httpOrigin);
      const existing = this.ctx.storage.sql.exec('SELECT id FROM worker_registry WHERE id = ? OR url = ?', workerId, ew.httpOrigin).toArray()[0];
      if (!existing) {
        const res = await this.verifyExternalWorkerHandshake({
          workerId,
          httpOrigin: ew.httpOrigin,
          coordinatorUrl: coordUrl
        });
        const vh = (res.ok && res.health) ? res.health : {};
        this.ctx.storage.sql.exec(
          `INSERT INTO worker_registry
           (id, url, ws_url, label, source, env_key, secret_override, worker_public_key_jwk, enabled, status, active_connections, max_connections,
            rooms_count, public_room_count, queue_length, lobby_count, random_session_count, active_random_sessions, custom_client_count,
            custom_public_clients, custom_private_clients, public_custom_rooms_count, private_rooms_count, voice_joined_count, text_conversations_count,
            started_at, uptime_ms, requests_handled, worker_error_count, probe_error_count, error_count, failed_connections,
            latency_ms, consecutive_errors, recent_errors, quota_warning, last_error, last_error_at, last_heartbeat_at, last_telemetry_at, last_checked_at, verified_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'env', ?, NULL, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          workerId,
          ew.httpOrigin,
          ew.wsUrl,
          ew.label,
          ew.envKey,
          res.workerPublicKeyJwk ? JSON.stringify(res.workerPublicKeyJwk) : null,
          res.ok ? (vh.storageQuotaExceeded ? 'degraded' : 'online') : 'offline',
          res.ok ? Number(vh.connections || 0) : 0,
          ew.maxConnections,
          res.ok ? Number(vh.rooms || 0) : 0,
          res.ok ? Number(vh.publicRoomLocalCount || 0) : 0,
          res.ok ? Number(vh.queueLength || 0) : 0,
          res.ok ? Number(vh.lobbyCount || 0) : 0,
          res.ok ? Number(vh.randomSessionCount || 0) : 0,
          res.ok ? Number(vh.activeRandomSessions || 0) : 0,
          res.ok ? Number(vh.customClientCount || 0) : 0,
          res.ok ? Number(vh.customPublicClients || 0) : 0,
          res.ok ? Number(vh.customPrivateClients || 0) : 0,
          res.ok ? Number(vh.publicCustomRoomsCount || 0) : 0,
          res.ok ? Number(vh.privateRoomsCount || 0) : 0,
          res.ok ? Number(vh.voiceJoinedCount || 0) : 0,
          res.ok ? Number(vh.textConversationsCount || 0) : 0,
          res.ok ? Number(vh.startedAt || 0) : 0,
          res.ok ? Number(vh.uptimeMs || 0) : 0,
          res.ok ? Number(vh.requestsHandled || 0) : 0,
          res.ok ? Number(vh.errorCount || 0) : 0,
          res.ok ? 0 : 1,
          res.ok ? Number(vh.errorCount || 0) : 1,
          res.ok ? Number(vh.failedConnections || 0) : 1,
          res.latencyMs || 0,
          res.ok ? 0 : 1,
          res.ok ? 0 : 1,
          res.ok && vh.storageQuotaExceeded ? 1 : 0,
          res.ok ? null : res.error,
          res.ok ? null : now,
          res.ok ? now : 0,
          res.ok ? now : 0,
          now,
          res.ok ? now : null,
          now,
          now
        );
        if (res.ok) {
          this.upsertWorkerSessionRefs(workerId, vh.randomRoomHashes, vh.textSessionHashes);
        }
      } else {
        this.ctx.storage.sql.exec(
          'UPDATE worker_registry SET label = ?, max_connections = ?, env_key = ?, secret_override = NULL, updated_at = ? WHERE id = ?',
          ew.label,
          ew.maxConnections,
          ew.envKey,
          now,
          existing.id
        );
      }
    }

    // Remove stale env workers no longer in environment config
    const existingEnvRows = this.ctx.storage.sql.exec("SELECT id, url FROM worker_registry WHERE source = 'env'").toArray();
    const clusterAuth = existingEnvRows.length > 0 ? await this.ensureRegistryClusterAuth() : null;
    for (const row of existingEnvRows) {
      if (!envOriginSet.has(row.url) || (resolvedW1 && row.url === resolvedW1)) {
        this.ctx.storage.sql.exec('DELETE FROM worker_registry WHERE id = ?', row.id);
        this.ctx.storage.sql.exec('DELETE FROM room_directory WHERE worker_id = ?', row.id);
        this.ctx.storage.sql.exec('DELETE FROM worker_session_refs WHERE worker_id = ?', row.id);
        await this.pruneDeadWorkerState(row.id);
        if (row.url && row.url.startsWith('http') && clusterAuth) {
          signedWorkerFetch(row.url, '/internal/unpair', {
            method: 'POST',
            body: { workerId: row.id },
            secret: clusterAuth.clusterTransportSecret,
            ecdsaPrivateKeyJwk: clusterAuth.coordPrivateKeyJwk,
            senderId: 'coord:registry',
            timeoutMs: 3000
          }).catch(() => {});
        }
      }
    }

    await this.notifyPrimaryOfClusterState(pagesOrigin || this.getMeta('pages_origin'), resolvedW1);
    await this.scheduleAdaptiveHealthAlarm();
  }

  async pruneDeadWorkerState(workerId) {
    this.ctx.storage.sql.exec('DELETE FROM room_directory WHERE worker_id = ?', workerId);
    this.ctx.storage.sql.exec('DELETE FROM worker_session_refs WHERE worker_id = ?', workerId);
    const clusterAuth = await this.ensureRegistryClusterAuth();
    const secret = clusterAuth.clusterTransportSecret;

    const mStub = this.env.DISCUSSION_HUB.get(this.env.DISCUSSION_HUB.idFromName('coord:matchmaker'));
    const pStub = this.env.DISCUSSION_HUB.get(this.env.DISCUSSION_HUB.idFromName('coord:room:public-lounge'));

    const mBody = JSON.stringify({ workerId });
    const mHeaders = { 'Content-Type': 'application/json', 'X-Afri-DO-Role': 'matchmaker', 'X-Afri-DO-Bridge': '1', 'X-Afri-Process-Cap': getRuntimeProcessCap(), 'X-Afri-Sender': 'coord:registry' };
    const pHeaders = { 'Content-Type': 'application/json', 'X-Afri-DO-Role': 'public-room', 'X-Afri-DO-Bridge': '1', 'X-Afri-Process-Cap': getRuntimeProcessCap(), 'X-Afri-Sender': 'coord:registry' };
    if (secret) {
      Object.assign(mHeaders, await buildSignedHeaders({ secret, senderId: 'coord:registry', method: 'POST', pathAndQuery: '/internal/coord/match/prune-worker', bodyText: mBody }));
      Object.assign(pHeaders, await buildSignedHeaders({ secret, senderId: 'coord:registry', method: 'POST', pathAndQuery: '/internal/coord/public-room/prune-worker', bodyText: mBody }));
    }

    await Promise.allSettled([
      mStub.fetch(new Request('https://matchmaker.internal/internal/coord/match/prune-worker', { method: 'POST', headers: mHeaders, body: mBody })),
      pStub.fetch(new Request('https://public-room.internal/internal/coord/public-room/prune-worker', { method: 'POST', headers: pHeaders, body: mBody }))
    ]);
  }

  async probeWorkerRow(row) {
    const now = Date.now();
    const clusterAuth = await this.ensureRegistryClusterAuth();
    if (row.id === 'local-primary') {
      const stub = this.env.DISCUSSION_HUB.get(this.env.DISCUSSION_HUB.idFromName('global'));
      const secret = clusterAuth.clusterTransportSecret;
      const headers = {
        'X-Afri-DO-Role': 'edge',
        'X-Afri-DO-Bridge': '1',
        'X-Afri-Process-Cap': getRuntimeProcessCap(),
        'X-Afri-Sender': 'coord:registry'
      };
      if (secret) {
        Object.assign(headers, await buildSignedHeaders({ secret, senderId: 'coord:registry', method: 'GET', pathAndQuery: '/internal/health', bodyText: '' }));
      }
      const started = Date.now();
      try {
        let res = await stub.fetch(new Request('https://primary.internal/internal/health', { method: 'GET', headers }));
        if (res.status === 401) {
          await this.notifyPrimaryOfClusterState(this.getMeta('pages_origin') || '', this.resolveWorker1Origin()).catch(() => {});
          res = await stub.fetch(new Request('https://primary.internal/internal/health', { method: 'GET', headers }));
        }
        const data = await res.json().catch(() => ({}));
        const latency = Date.now() - started;
        if (res.ok && data && data.ok) {
          const workerErrCnt = Number(data.errorCount || 0);
          const probeErrCnt = Number(row.probe_error_count || 0);
          this.ctx.storage.sql.exec(
            `UPDATE worker_registry
             SET status = ?, active_connections = ?, rooms_count = ?, public_room_count = ?, queue_length = ?,
                 lobby_count = ?, random_session_count = ?, active_random_sessions = ?, custom_client_count = ?, custom_public_clients = ?,
                 custom_private_clients = ?, public_custom_rooms_count = ?, private_rooms_count = ?, voice_joined_count = ?, text_conversations_count = ?,
                 started_at = CASE WHEN ? > 0 THEN ? ELSE started_at END,
                 uptime_ms = ?, requests_handled = ?, worker_error_count = ?, error_count = ?, failed_connections = ?,
                 latency_ms = ?, quota_warning = ?, consecutive_errors = 0, recent_errors = 0, last_error = NULL, last_checked_at = ?, last_heartbeat_at = ?, last_telemetry_at = ?, updated_at = ?
             WHERE id = 'local-primary'`,
            data.storageQuotaExceeded ? 'degraded' : 'online',
            Number(data.connections || 0),
            Number(data.rooms || 0),
            Number(data.publicRoomLocalCount || 0),
            Number(data.queueLength || 0),
            Number(data.lobbyCount || 0),
            Number(data.randomSessionCount || 0),
            Number(data.activeRandomSessions || 0),
            Number(data.customClientCount || 0),
            Number(data.customPublicClients || 0),
            Number(data.customPrivateClients || 0),
            Number(data.publicCustomRoomsCount || 0),
            Number(data.privateRoomsCount || 0),
            Number(data.voiceJoinedCount || 0),
            Number(data.textConversationsCount || 0),
            Number(data.startedAt || 0),
            Number(data.startedAt || 0),
            Number(data.uptimeMs || 0),
            Number(data.requestsHandled || 0),
            workerErrCnt,
            workerErrCnt + probeErrCnt,
            Number(data.failedConnections || 0),
            latency,
            data.storageQuotaExceeded ? 1 : 0,
            now,
            now,
            now,
            now
          );
          this.upsertWorkerSessionRefs('local-primary', data.randomRoomHashes, data.textSessionHashes);
          return;
        }
        throw new Error((data && data.error) || `HTTP ${res.status}`);
      } catch (err) {
        const latency = Date.now() - started;
        const nextErrs = Number(row.consecutive_errors || 0) + 1;
        const nextProbeErrs = Number(row.probe_error_count || 0) + 1;
        const totalErrCnt = Number(row.worker_error_count || 0) + nextProbeErrs;
        const nextFailed = Number(row.failed_connections || 0) + 1;
        const errMsg = err && err.message ? err.message : 'Primary edge health check failed';
        this.ctx.storage.sql.exec(
          `UPDATE worker_registry
           SET status = 'offline', latency_ms = ?, consecutive_errors = ?, recent_errors = MIN(10, recent_errors + 1),
               probe_error_count = ?, error_count = ?, failed_connections = ?,
               last_error = ?, last_error_at = ?, last_checked_at = ?, updated_at = ?
           WHERE id = 'local-primary'`,
          latency,
          nextErrs,
          nextProbeErrs,
          totalErrCnt,
          nextFailed,
          errMsg,
          now,
          now,
          now
        );
        this.clearWorkerRegistryActiveGauges('local-primary');
        return;
      }
    }

    const pagesOrigin = this.getMeta('pages_origin');
    const resolvedW1 = this.resolveWorker1Origin();
    const coordUrl = resolvedW1 || (pagesOrigin ? `${pagesOrigin}/api/discussion/coord` : '');
    const authSecret = clusterAuth.clusterTransportSecret;

    // If never verified yet or currently offline, run verify handshake so recovering workers get coord credentials cleanly
    if (!row.verified_at || row.status === 'offline') {
      const vRes = await this.verifyExternalWorkerHandshake({
        workerId: row.id,
        httpOrigin: row.url,
        coordinatorUrl: coordUrl
      });
      if (vRes.ok) {
        const h = vRes.health || {};
        const workerErrCnt = Number(h.errorCount || 0);
        const probeErrCnt = Number(row.probe_error_count || 0);
        this.ctx.storage.sql.exec(
          `UPDATE worker_registry
           SET status = ?, active_connections = ?, rooms_count = ?, public_room_count = ?, queue_length = ?,
               lobby_count = ?, random_session_count = ?, active_random_sessions = ?, custom_client_count = ?, custom_public_clients = ?,
               custom_private_clients = ?, public_custom_rooms_count = ?, private_rooms_count = ?, voice_joined_count = ?, text_conversations_count = ?,
               started_at = CASE WHEN ? > 0 THEN ? ELSE started_at END,
               uptime_ms = ?, requests_handled = ?, worker_error_count = ?, error_count = ?, failed_connections = ?,
               latency_ms = ?, quota_warning = ?, consecutive_errors = 0, recent_errors = 0, cooldown_until = NULL, last_error = NULL,
               last_checked_at = ?, last_heartbeat_at = ?, last_telemetry_at = ?, verified_at = ?, updated_at = ?
           WHERE id = ?`,
          h.storageQuotaExceeded ? 'degraded' : 'online',
          Number(h.connections || 0),
          Number(h.rooms || 0),
          Number(h.publicRoomLocalCount || 0),
          Number(h.queueLength || 0),
          Number(h.lobbyCount || 0),
          Number(h.randomSessionCount || 0),
          Number(h.activeRandomSessions || 0),
          Number(h.customClientCount || 0),
          Number(h.customPublicClients || 0),
          Number(h.customPrivateClients || 0),
          Number(h.publicCustomRoomsCount || 0),
          Number(h.privateRoomsCount || 0),
          Number(h.voiceJoinedCount || 0),
          Number(h.textConversationsCount || 0),
          Number(h.startedAt || 0),
          Number(h.startedAt || 0),
          Number(h.uptimeMs || 0),
          Number(h.requestsHandled || 0),
          workerErrCnt,
          workerErrCnt + probeErrCnt,
          Number(h.failedConnections || row.failed_connections || 0),
          vRes.latencyMs || 0,
          h.storageQuotaExceeded ? 1 : 0,
          now,
          now,
          now,
          now,
          now,
          row.id
        );
        this.upsertWorkerSessionRefs(row.id, h.randomRoomHashes, h.textSessionHashes);
      } else {
        const nextErrs = Number(row.consecutive_errors || 0) + 1;
        const nextProbeErrs = Number(row.probe_error_count || 0) + 1;
        const nextFailed = Number(row.failed_connections || 0) + 1;
        this.ctx.storage.sql.exec(
          `UPDATE worker_registry
           SET status = 'offline', latency_ms = ?, consecutive_errors = ?, recent_errors = ?,
               probe_error_count = ?, error_count = ?, failed_connections = ?,
               last_error = ?, last_error_at = ?, last_checked_at = ?, updated_at = ?
           WHERE id = ?`,
          vRes.latencyMs || 0,
          nextErrs,
          Math.min(Number(row.recent_errors || 0) + 1, 10),
          nextProbeErrs,
          Number(row.worker_error_count || 0) + nextProbeErrs,
          nextFailed,
          vRes.error,
          now,
          now,
          now,
          row.id
        );
        this.clearWorkerRegistryActiveGauges(row.id);
      }
      return;
    }

    const started = Date.now();
    try {
      const response = await signedWorkerFetch(row.url, '/internal/health', {
        method: 'GET',
        secret: authSecret,
        senderId: 'coord:registry',
        timeoutMs: (this.isAdminWatchActive() || this.hasAuthenticatedAdminSockets()) ? 3500 : 5500
      });
      const latency = Date.now() - started;
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.ok) {
        const status = data.storageQuotaExceeded ? 'degraded' : 'online';
        const hasFullTelemetry = typeof data.lobbyCount === 'number';
        let pubRoomsCnt = Number(data.publicCustomRoomsCount || 0);
        let pubClientsCnt = Number(data.customPublicClients || 0);
        let privRoomsCnt = Number(data.privateRoomsCount || 0);
        let privClientsCnt = Number(data.customPrivateClients || 0);
        let customClientsCnt = Number(data.customClientCount || 0);
        if (!hasFullTelemetry) {
          const dirSummary = this.getDirectoryCountsForWorker(row.id);
          pubRoomsCnt = dirSummary.publicCustomRoomsCount;
          pubClientsCnt = dirSummary.customPublicClients;
          privRoomsCnt = dirSummary.privateRoomsCount;
          privClientsCnt = dirSummary.customPrivateClients;
          customClientsCnt = pubClientsCnt + privClientsCnt;
        }
        const workerErrCnt = typeof data.errorCount === 'number' ? Number(data.errorCount || 0) : Number(row.worker_error_count || 0);
        const probeErrCnt = Number(row.probe_error_count || 0);
        this.ctx.storage.sql.exec(
          `UPDATE worker_registry
           SET status = ?, active_connections = ?, rooms_count = ?, public_room_count = ?, queue_length = ?,
               lobby_count = ?, random_session_count = ?, active_random_sessions = ?, custom_client_count = ?, custom_public_clients = ?,
               custom_private_clients = ?, public_custom_rooms_count = ?, private_rooms_count = ?, voice_joined_count = ?, text_conversations_count = ?,
               started_at = CASE WHEN ? > 0 THEN ? ELSE started_at END,
               uptime_ms = ?, requests_handled = ?, worker_error_count = ?, error_count = ?, failed_connections = ?,
               latency_ms = ?, quota_warning = ?, consecutive_errors = 0, recent_errors = MAX(0, recent_errors - 1),
               cooldown_until = NULL, last_error = NULL, last_checked_at = ?, last_heartbeat_at = ?, last_telemetry_at = ?, updated_at = ?
           WHERE id = ?`,
          status,
          Number(data.connections || 0),
          Number(data.rooms || 0),
          Number(data.publicRoomLocalCount || 0),
          Number(data.queueLength || 0),
          hasFullTelemetry ? Number(data.lobbyCount || 0) : Number(row.lobby_count || 0),
          hasFullTelemetry ? Number(data.randomSessionCount || 0) : Number(row.random_session_count || 0),
          typeof data.activeRandomSessions === 'number' ? Number(data.activeRandomSessions || 0) : Number(row.active_random_sessions || 0),
          customClientsCnt,
          pubClientsCnt,
          privClientsCnt,
          pubRoomsCnt,
          privRoomsCnt,
          hasFullTelemetry ? Number(data.voiceJoinedCount || 0) : Number(row.voice_joined_count || 0),
          typeof data.textConversationsCount === 'number' ? Number(data.textConversationsCount || 0) : Number(row.text_conversations_count || 0),
          Number(data.startedAt || 0),
          Number(data.startedAt || 0),
          typeof data.uptimeMs === 'number' ? Number(data.uptimeMs || 0) : Number(row.uptime_ms || 0),
          typeof data.requestsHandled === 'number' ? Number(data.requestsHandled || 0) : Number(row.requests_handled || 0),
          workerErrCnt,
          workerErrCnt + probeErrCnt,
          typeof data.failedConnections === 'number' ? Number(data.failedConnections || 0) : Number(row.failed_connections || 0),
          latency,
          data.storageQuotaExceeded ? 1 : 0,
          now,
          now,
          now,
          now,
          row.id
        );
        if (Array.isArray(data.randomRoomHashes) || Array.isArray(data.textSessionHashes)) {
          this.upsertWorkerSessionRefs(row.id, data.randomRoomHashes, data.textSessionHashes);
        }
      } else {
        throw new Error(data.error || `HTTP ${response.status}`);
      }
    } catch (err) {
      const latency = Date.now() - started;
      const nextErrs = Number(row.consecutive_errors || 0) + 1;
      const nextStatus = nextErrs >= 2 ? 'offline' : 'degraded';
      const nextProbeErrs = Number(row.probe_error_count || 0) + 1;
      const nextFailed = Number(row.failed_connections || 0) + 1;
      const errMsg = err && err.name === 'AbortError' ? 'Health probe timed out.' : (err && err.message ? err.message : 'Health probe failed');
      this.ctx.storage.sql.exec(
        `UPDATE worker_registry
         SET status = ?, active_connections = ?, latency_ms = ?, consecutive_errors = ?, recent_errors = MIN(10, recent_errors + 1),
             probe_error_count = ?, error_count = ?, failed_connections = ?,
             cooldown_until = ?, last_error = ?, last_error_at = ?, last_checked_at = ?, updated_at = ?
         WHERE id = ?`,
        nextStatus,
        nextStatus === 'offline' ? 0 : Number(row.active_connections || 0),
        latency,
        nextErrs,
        nextProbeErrs,
        Number(row.worker_error_count || 0) + nextProbeErrs,
        nextFailed,
        now + 15000,
        errMsg,
        now,
        now,
        now,
        row.id
      );
      if (nextStatus === 'offline') {
        this.clearWorkerRegistryActiveGauges(row.id);
        await this.pruneDeadWorkerState(row.id);
      }
    }
  }

  getDirectoryCountsForWorker(workerId) {
    const rows = this.ctx.storage.sql
      .exec(
        `SELECT access, COUNT(*) AS rooms_cnt, COALESCE(SUM(participant_count), 0) AS users_cnt
         FROM room_directory
         WHERE worker_id = ? AND mode = 'custom' AND participant_count > 0
         GROUP BY access`,
        workerId
      )
      .toArray();
    let publicCustomRoomsCount = 0;
    let customPublicClients = 0;
    let privateRoomsCount = 0;
    let customPrivateClients = 0;
    for (const r of rows) {
      if (r.access === 'public') {
        publicCustomRoomsCount += Number(r.rooms_cnt || 0);
        customPublicClients += Number(r.users_cnt || 0);
      } else {
        privateRoomsCount += Number(r.rooms_cnt || 0);
        customPrivateClients += Number(r.users_cnt || 0);
      }
    }
    return { publicCustomRoomsCount, customPublicClients, privateRoomsCount, customPrivateClients };
  }

  async probeWorkersForLiveView(maxAgeMs = 3000) {
    const rows = this.getRegisteredWorkerRows().filter((r) => r.enabled);
    const now = Date.now();
    const toProbe = rows.filter((r) => {
      if (r.id === 'local-primary') return true;
      if (maxAgeMs <= 0) return true;
      if (r.status === 'offline') {
        return now - Number(r.last_checked_at || 0) >= Math.max(maxAgeMs, 2500);
      }
      if (r.status !== 'online') return true;
      if (now - Number(r.last_heartbeat_at || 0) >= HEARTBEAT_STALE_MS) return true;
      const lastSeen = Math.max(Number(r.last_checked_at || 0), Number(r.last_heartbeat_at || 0));
      return now - lastSeen >= maxAgeMs;
    });
    if (toProbe.length > 0) {
      await Promise.allSettled(toProbe.map((r) => this.probeWorkerRow(r)));
    }
  }

  async runHealthCheckAll(forceAll = false) {
    const rows = this.getRegisteredWorkerRows();
    const now = Date.now();
    this.setMeta('last_health_scan_at', String(now));

    const toProbe = rows.filter((r) => {
      if (!r.enabled) return false;
      if (forceAll) return true;
      if (r.status !== 'online') return true;
      if (now - Number(r.last_heartbeat_at || 0) > HEARTBEAT_STALE_MS) return true;
      return false;
    });

    if (toProbe.length > 0) {
      await Promise.allSettled(toProbe.map((r) => this.probeWorkerRow(r)));
      await this.pushClusterLobbyToWorkers();
    }
    this.scheduleAdminTelemetryBroadcast();
    await this.scheduleAdaptiveHealthAlarm();
  }

  async scheduleAdaptiveHealthAlarm() {
    const rows = this.getRegisteredWorkerRows().filter((w) => w.id !== 'local-primary' && w.enabled);
    const adminWatching = this.isAdminWatchActive() || this.hasAuthenticatedAdminSockets();
    if (rows.length === 0 && !adminWatching) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const anyOffline = rows.some((w) => w.status === 'offline');
    const maxErr = rows.reduce((m, r) => Math.max(m, Number(r.consecutive_errors || 0)), 0);
    const delay = adminWatching
      ? 5000
      : (anyOffline
          ? Math.min(HEALTH_ALARM_OFFLINE_MS * Math.pow(1.5, Math.min(maxErr, 4)), HEALTH_ALARM_MAX_MS)
          : HEALTH_ALARM_ONLINE_MS);
    await this.ctx.storage.setAlarm(Date.now() + delay);
  }

  async alarm() {
    if (this.role === 'registry') {
      const adminWatching = this.isAdminWatchActive() || this.hasAuthenticatedAdminSockets();
      await this.runHealthCheckAll(adminWatching);
    } else if (this.role === 'matchmaker') {
      this.purgeExpiredCooldowns(Date.now());
      await this.scheduleMatchmakerCooldownAlarm();
    } else if (this.role === 'edge') {
      if (this.isCoordinatedMode() && (this.clients.size > 0 || this.isAdminWatchActive())) {
        await this.sendHeartbeatNow();
        await this.scheduleEdgeHeartbeatAlarm();
      }
    }
  }

  isAdminConfigured() {
    const envPassword = getEnvValue(this.env, 'DISCUSSION_ADMIN_PASSWORD');
    const storedHash = this.getMeta('admin_password_hash');
    return {
      configured: Boolean(envPassword || storedHash),
      source: envPassword ? 'env' : (storedHash ? 'setup' : 'none')
    };
  }

  async requireAdminAuth(request) {
    const authHeader = request.headers.get('authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearer) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Admin authentication required.' };
    }
    const verified = await verifyAdminToken(bearer, await this.getAdminSigningKey());
    if (!verified) {
      return { ok: false, status: 401, code: 'SESSION_EXPIRED', error: 'Invalid or expired admin session.' };
    }
    return { ok: true, session: verified };
  }

  async callRegistryInternalDo(doName, role, path, method = 'GET', body = null) {
    const stub = this.env.DISCUSSION_HUB.get(this.env.DISCUSSION_HUB.idFromName(doName));
    const clusterAuth = await this.ensureRegistryClusterAuth();
    const secret = clusterAuth.clusterTransportSecret;
    const bodyText = body !== null && body !== undefined && method !== 'GET' ? JSON.stringify(body) : '';
    const headers = {
      'X-Afri-DO-Role': role,
      'X-Afri-DO-Bridge': '1',
      'X-Afri-Process-Cap': getRuntimeProcessCap(),
      'X-Afri-Sender': 'coord:registry'
    };
    if (bodyText) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
    }
    if (secret) {
      Object.assign(
        headers,
        await buildSignedHeaders({ secret, senderId: 'coord:registry', method, pathAndQuery: path, bodyText })
      );
    }
    const res = await stub.fetch(new Request(`https://${role}.internal${path}`, {
      method,
      headers,
      body: bodyText && method !== 'GET' ? bodyText : undefined
    }));
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async buildLiveAdminSnapshot() {
    const now = Date.now();
    const rows = this.getRegisteredWorkerRows().map((r) => this.mapWorkerRowForLogic(r));
    const clusterActive = rows.some((w) => w.id !== 'local-primary' && w.enabled);

    let matchStats = null;
    let pubStats = null;
    if (clusterActive) {
      const [mRes, pRes] = await Promise.allSettled([
        this.callRegistryInternalDo('coord:matchmaker', 'matchmaker', '/internal/coord/match/stats', 'GET'),
        this.callRegistryInternalDo('coord:room:public-lounge', 'public-room', '/internal/coord/public-room/stats', 'GET')
      ]);
      if (mRes.status === 'fulfilled' && mRes.value && mRes.value.ok) {
        matchStats = mRes.value.data;
      }
      if (pRes.status === 'fulfilled' && pRes.value && pRes.value.ok) {
        pubStats = pRes.value.data;
      }
    }

    let totalOnlineUsers = 0;
    let totalCapacity = 0;
    let onlineWorkers = 0;
    let degradedWorkers = 0;
    let offlineWorkers = 0;
    let errorWorkers = 0;
    let liveWorkers = 0;
    let staleWorkers = 0;
    let unavailableWorkers = 0;
    let lobbyUsersCount = 0;
    let queuedUsersCount = 0;
    let randomSessionUsersCount = 0;
    let fallbackRandomSessions = 0;
    let fallbackTextConversations = 0;
    let publicRoomCount = 0;
    let customPublicRoomsCount = 0;
    let customPublicUsersCount = 0;
    let customPrivateRoomsCount = 0;
    let customPrivateUsersCount = 0;
    let voiceJoinedCount = 0;
    let totalRequestsHandled = 0;
    let totalErrors = 0;
    let totalFailedConnections = 0;

    const workerLabelMap = new Map();
    const onlineWorkerIds = new Set();
    for (const w of rows) {
      workerLabelMap.set(w.id, w.label || w.id);
      const isOffline = !w.enabled || w.status === 'offline';
      const lastHb = Number(w.lastHeartbeatAt || 0);
      const heartbeatAgeMs = lastHb > 0 ? Math.max(0, now - lastHb) : null;
      const isStale = !isOffline && w.id !== 'local-primary' && (heartbeatAgeMs === null || heartbeatAgeMs > HEARTBEAT_STALE_MS);
      w.monitoringAvailable = !isOffline && !isStale;
      w.monitoringState = isOffline ? 'unavailable' : (isStale ? 'stale' : 'live');
      w.telemetryAgeMs = w.lastTelemetryAt
        ? Math.max(0, now - Number(w.lastTelemetryAt))
        : heartbeatAgeMs;

      if (isOffline) {
        w.uptimeMs = 0;
        w.activeConnections = 0;
        w.queueLength = 0;
        w.publicRoomCount = 0;
        w.lobbyCount = 0;
        w.randomSessionCount = 0;
        w.activeRandomSessions = 0;
        w.customClientCount = 0;
        w.customPublicClients = 0;
        w.customPrivateClients = 0;
        w.publicCustomRoomsCount = 0;
        w.privateRoomsCount = 0;
        w.voiceJoinedCount = 0;
        w.textConversationsCount = 0;
      } else {
        if (w.startedAt) {
          w.uptimeMs = Math.max(Number(w.uptimeMs || 0), now - Number(w.startedAt));
        }
        if (clusterActive && matchStats && matchStats.byWorker) {
          w.queueLength = Number(matchStats.byWorker[w.id] || 0);
        }
        if (clusterActive && pubStats && pubStats.byWorker) {
          const pw = pubStats.byWorker[w.id];
          w.publicRoomCount = pw ? Number(pw.count || 0) : 0;
        }
        onlineWorkerIds.add(w.id);
      }

      if (w.enabled) {
        if (w.status === 'online') onlineWorkers += 1;
        else if (w.status === 'degraded') degradedWorkers += 1;
        else offlineWorkers += 1;

        if (w.monitoringState === 'live') liveWorkers += 1;
        else if (w.monitoringState === 'stale') staleWorkers += 1;
        else unavailableWorkers += 1;

        totalRequestsHandled += Math.max(0, Number(w.requestsHandled || 0));
        totalErrors += Math.max(0, Number(w.errorCount || 0));
        totalFailedConnections += Math.max(0, Number(w.failedConnections || 0));

        if (w.status !== 'offline') {
          totalOnlineUsers += w.activeConnections;
          totalCapacity += w.maxConnections;
          lobbyUsersCount += w.lobbyCount;
          queuedUsersCount += w.queueLength;
          randomSessionUsersCount += w.randomSessionCount;
          publicRoomCount += w.publicRoomCount;
          customPublicRoomsCount += w.publicCustomRoomsCount;
          customPublicUsersCount += w.customPublicClients;
          customPrivateRoomsCount += w.privateRoomsCount;
          customPrivateUsersCount += w.customPrivateClients;
          voiceJoinedCount += w.voiceJoinedCount;
          fallbackRandomSessions += Number(w.activeRandomSessions || 0);
          fallbackTextConversations += Number(w.textConversationsCount || 0);
        }
        if (w.lastError || w.consecutiveErrors > 0 || Number(w.errorCount || 0) > 0) {
          errorWorkers += 1;
        }
      }
    }

    if (clusterActive && matchStats && typeof matchStats.totalQueued === 'number') {
      queuedUsersCount = Number(matchStats.totalQueued || 0);
    }
    if (clusterActive && pubStats && typeof pubStats.totalCount === 'number') {
      publicRoomCount = Number(pubStats.totalCount || 0);
    }
    if (clusterActive && pubStats && typeof pubStats.voiceCount === 'number') {
      voiceJoinedCount = Math.max(voiceJoinedCount, Number(pubStats.voiceCount || 0));
    }

    // Deduplicate cross-worker active 1-on-1 random sessions & active text conversations cleanly without exposing hashes
    const dedupRandomHashes = new Set();
    const dedupTextHashes = new Set();
    try {
      const refRows = this.ctx.storage.sql.exec('SELECT worker_id, kind, session_hash FROM worker_session_refs').toArray();
      for (const rr of refRows) {
        if (!onlineWorkerIds.has(rr.worker_id)) continue;
        if (rr.kind === 'random') dedupRandomHashes.add(rr.session_hash);
        else if (rr.kind === 'text') dedupTextHashes.add(rr.session_hash);
      }
    } catch {
      // ignore if session ref query fails
    }

    const activeRandomSessions = dedupRandomHashes.size > 0
      ? dedupRandomHashes.size
      : fallbackRandomSessions;
    const activeTextConversations = dedupTextHashes.size > 0
      ? dedupTextHashes.size
      : fallbackTextConversations;

    // Strictly query ONLY public custom rooms for admin public-space overview, filtered to online workers.
    // Private custom rooms, Random Connect pairs, host identities, and conversations are NEVER returned.
    const publicCustomRoomRows = this.ctx.storage.sql
      .exec("SELECT room_id, name, topic, participant_count, worker_id, created_at FROM room_directory WHERE mode = 'custom' AND access = 'public' AND participant_count > 0 ORDER BY participant_count DESC, created_at DESC")
      .toArray();

    const privateDirRows = this.ctx.storage.sql
      .exec("SELECT participant_count, worker_id FROM room_directory WHERE mode = 'custom' AND access = 'private' AND participant_count > 0")
      .toArray();

    const activePublicRooms = publicCustomRoomRows
      .filter((r) => onlineWorkerIds.has(r.worker_id))
      .map((r) => ({
        id: r.room_id,
        name: r.name,
        topic: r.topic || '',
        participantCount: Number(r.participant_count || 0),
        workerId: r.worker_id,
        workerLabel: workerLabelMap.get(r.worker_id) || r.worker_id,
        createdAt: Number(r.created_at || 0)
      }));

    const dirPublicUsers = activePublicRooms.reduce((sum, rm) => sum + Number(rm.participantCount || 0), 0);
    let dirPrivateRooms = 0;
    let dirPrivateUsers = 0;
    for (const pr of privateDirRows) {
      if (!onlineWorkerIds.has(pr.worker_id)) continue;
      dirPrivateRooms += 1;
      dirPrivateUsers += Number(pr.participant_count || 0);
    }

    const enabledCount = onlineWorkers + degradedWorkers + offlineWorkers;
    const monitoringAvailable = enabledCount > 0 && unavailableWorkers === 0 && staleWorkers === 0;
    const monitoringStatus = enabledCount === 0 || unavailableWorkers === enabledCount
      ? 'unavailable'
      : (unavailableWorkers > 0 || staleWorkers > 0 ? 'partial' : 'live');

    return {
      summary: {
        totalWorkers: rows.length,
        onlineWorkers,
        degradedWorkers,
        offlineWorkers,
        errorWorkers,
        liveWorkers,
        staleWorkers,
        unavailableWorkers,
        monitoringAvailable,
        monitoringStatus,
        totalOnlineUsers,
        totalCapacity,
        utilizationPct: totalCapacity > 0 ? Math.round((totalOnlineUsers / totalCapacity) * 100) : 0,
        lobbyUsersCount,
        queuedUsersCount,
        randomSessionUsersCount,
        activeRandomSessions,
        publicRoomCount,
        customPublicRoomsCount: Math.max(customPublicRoomsCount, activePublicRooms.length),
        customPublicUsersCount: Math.max(customPublicUsersCount, dirPublicUsers),
        customPrivateRoomsCount: Math.max(customPrivateRoomsCount, dirPrivateRooms),
        customPrivateUsersCount: Math.max(customPrivateUsersCount, dirPrivateUsers),
        voiceJoinedCount,
        activeTextConversations,
        totalRequestsHandled,
        totalErrors,
        totalFailedConnections,
        clusterActive,
        lastHealthScanAt: Number(this.getMeta('last_health_scan_at') || 0) || null,
        lastUpdatedAt: now
      },
      workers: rows,
      activePublicRooms
    };
  }

  async activateAdminWatchOnCluster(durationMs = 120000) {
    const until = Date.now() + durationMs;
    this.setAdminWatchUntil(until);

    const tasks = [
      this.callRegistryInternalDo('global', 'edge', '/internal/admin-watch', 'POST', { until }),
      this.callRegistryInternalDo('coord:matchmaker', 'matchmaker', '/internal/coord/match/admin-watch', 'POST', { until }),
      this.callRegistryInternalDo('coord:room:public-lounge', 'public-room', '/internal/coord/public-room/admin-watch', 'POST', { until })
    ];

    const clusterAuth = await this.ensureRegistryClusterAuth();
    const secret = clusterAuth.clusterTransportSecret;
    const extWorkers = this.getRegisteredWorkerRows().filter(
      (w) => w.id !== 'local-primary' && w.enabled && w.status !== 'offline' && w.url && w.url.startsWith('http')
    );
    for (const w of extWorkers) {
      tasks.push(
        signedWorkerFetch(w.url, '/internal/admin-watch', {
          method: 'POST',
          body: { until },
          secret,
          senderId: 'coord:registry',
          timeoutMs: 3500
        }).catch(() => {})
      );
    }

    await Promise.allSettled(tasks);
    await this.scheduleAdaptiveHealthAlarm();
  }

  hasAuthenticatedAdminSockets() {
    const now = Date.now();
    for (const entry of this.adminSockets.values()) {
      if (entry.authenticated && (!entry.expiresAt || now <= entry.expiresAt)) {
        return true;
      }
    }
    return false;
  }

  scheduleAdminTelemetryBroadcast(immediate = false) {
    if (!this.hasAuthenticatedAdminSockets()) return;
    if (this.adminBroadcastInFlight) {
      this.adminBroadcastDirty = true;
      return;
    }
    if (this.adminTelemetryTimer) {
      clearTimeout(this.adminTelemetryTimer);
      this.adminTelemetryTimer = null;
    }
    const run = async () => {
      try {
        if (!immediate) {
          await new Promise((r) => setTimeout(r, 60));
        }
        do {
          this.adminBroadcastDirty = false;
          await this.broadcastAdminTelemetry();
        } while (this.adminBroadcastDirty && this.hasAuthenticatedAdminSockets());
      } finally {
        this.adminBroadcastInFlight = null;
      }
    };
    this.adminBroadcastInFlight = run();
    this.ctx.waitUntil(this.adminBroadcastInFlight);
  }

  async broadcastAdminTelemetry() {
    if (!this.hasAuthenticatedAdminSockets()) return;
    const snapshot = await this.buildLiveAdminSnapshot();
    const payload = JSON.stringify({
      type: 'admin:telemetry',
      ...snapshot,
      ts: Date.now()
    });
    const now = Date.now();
    for (const [id, entry] of Array.from(this.adminSockets.entries())) {
      if (!entry.authenticated) continue;
      if (entry.expiresAt && now > entry.expiresAt) {
        this.adminSockets.delete(id);
        try {
          entry.ws.send(JSON.stringify({ type: 'auth:error', code: 'SESSION_EXPIRED', error: 'Admin session expired.' }));
          entry.ws.close(1008, 'Admin session expired');
        } catch {
          // ignore
        }
        continue;
      }
      try {
        entry.ws.send(payload);
      } catch {
        this.adminSockets.delete(id);
      }
    }
  }

  handleAdminWsUpgrade(request) {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return jsonErrorResponse(426, 'UPGRADE_REQUIRED', 'Expected Upgrade: websocket', {
        Upgrade: 'websocket'
      });
    }
    if (this.adminSockets.size >= 20) {
      return jsonErrorResponse(429, 'ADMIN_WS_LIMIT', 'Too many open admin telemetry connections.');
    }
    const pair = new WebSocketPair();
    const [clientWs, serverWs] = Object.values(pair);
    const adminId = `adm_${randomHex(12)}`;
    const now = Date.now();
    this.ctx.acceptWebSocket(serverWs);
    try {
      serverWs.serializeAttachment({
        kind: 'admin',
        id: adminId,
        authenticated: false,
        expiresAt: 0,
        connectedAt: now
      });
    } catch {
      // ignore attachment serialization failure
    }
    this.adminSockets.set(adminId, {
      id: adminId,
      ws: serverWs,
      authenticated: false,
      expiresAt: 0,
      connectedAt: now
    });
    return new Response(null, { status: 101, webSocket: clientWs });
  }

  async handleAdminWebSocketMessage(ws, meta, rawData) {
    const adminId = meta && meta.id;
    let entry = adminId ? this.adminSockets.get(adminId) : null;
    if (!entry && adminId) {
      entry = {
        id: adminId,
        ws,
        authenticated: Boolean(meta.authenticated),
        expiresAt: Number(meta.expiresAt || 0),
        connectedAt: Number(meta.connectedAt || Date.now())
      };
      this.adminSockets.set(adminId, entry);
    }
    if (!entry) {
      try {
        ws.close(1011, 'Admin session not found');
      } catch {
        // ignore
      }
      return;
    }
    entry.ws = ws;

    let rawText = '';
    if (typeof rawData === 'string') {
      rawText = rawData;
    } else if (rawData instanceof ArrayBuffer) {
      rawText = new TextDecoder().decode(rawData);
    }
    if (!rawText || rawText.length > 4096) return;

    let msg = null;
    try {
      msg = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'auth') {
      const token = typeof msg.token === 'string' ? msg.token.trim() : '';
      const verified = token ? await verifyAdminToken(token, await this.getAdminSigningKey()) : null;
      if (!verified) {
        this.adminSockets.delete(entry.id);
        try {
          ws.send(JSON.stringify({ type: 'auth:error', code: 'SESSION_EXPIRED', error: 'Invalid or expired admin session.' }));
          ws.close(1008, 'Unauthorized');
        } catch {
          // ignore
        }
        return;
      }

      entry.authenticated = true;
      entry.expiresAt = Number(verified.exp || 0) * 1000;
      try {
        ws.serializeAttachment({
          kind: 'admin',
          id: entry.id,
          authenticated: true,
          expiresAt: entry.expiresAt,
          connectedAt: entry.connectedAt
        });
      } catch {
        // ignore
      }

      await this.activateAdminWatchOnCluster(120000);
      await this.probeWorkersForLiveView(2000);
      const snapshot = await this.buildLiveAdminSnapshot();
      try {
        ws.send(JSON.stringify({ type: 'auth:ok', expiresAt: entry.expiresAt }));
        ws.send(JSON.stringify({ type: 'admin:telemetry', ...snapshot, ts: Date.now() }));
      } catch {
        this.adminSockets.delete(entry.id);
      }
      return;
    }

    if (!entry.authenticated || (entry.expiresAt && Date.now() > entry.expiresAt)) {
      this.adminSockets.delete(entry.id);
      try {
        ws.send(JSON.stringify({ type: 'auth:error', code: 'SESSION_EXPIRED', error: 'Admin session expired.' }));
        ws.close(1008, 'Unauthorized');
      } catch {
        // ignore
      }
      return;
    }

    if (msg.type === 'watch:keepalive' || msg.type === 'ping') {
      const prevWatch = Number(this.adminWatchUntil || 0);
      if (prevWatch - Date.now() < 80000) {
        this.ctx.waitUntil(this.activateAdminWatchOnCluster(120000));
      } else {
        this.setAdminWatchUntil(Date.now() + 120000);
      }
      if (msg.refresh === true) {
        await this.probeWorkersForLiveView(2000);
        const snapshot = await this.buildLiveAdminSnapshot();
        ws.send(JSON.stringify({ type: 'admin:telemetry', ...snapshot, ts: Date.now() }));
      } else {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
    }
  }

  cleanupAdminSocket(ws) {
    let meta = null;
    try {
      meta = ws.deserializeAttachment();
    } catch {
      meta = null;
    }
    if (meta && meta.id) {
      this.adminSockets.delete(meta.id);
    }
    if (!this.hasAuthenticatedAdminSockets()) {
      this.setAdminWatchUntil(0);
      this.ctx.waitUntil(this.scheduleAdaptiveHealthAlarm());
    }
  }

  async handleRegistryRequest(request, url) {
    const pagesOrigin = request.headers.get('x-afri-pages-origin') || '';
    const w1Origin = this.resolveWorker1Origin(request);
    this.ensureLocalPrimaryRow(pagesOrigin, w1Origin);
    if (!this.getMeta('primary_notified')) {
      this.setMeta('primary_notified', '1');
      this.ctx.waitUntil(this.notifyPrimaryOfClusterState(pagesOrigin, w1Origin).catch(() => {}));
    }

    // Strictly internal in-process DO endpoint for sharing cluster keys across primary DOs
    if (url.pathname === '/internal/coord/cluster-keys' && request.method === 'GET') {
      const procCap = request.headers.get('x-afri-process-cap');
      const isSameWorkerDo =
        (procCap && constantTimeEqualStrings(procCap, getRuntimeProcessCap())) ||
        (url.hostname.toLowerCase() === 'registry.internal' && request.headers.get('x-afri-do-bridge') === '1');
      if (!isSameWorkerDo) {
        return jsonErrorResponse(401, 'UNAUTHORIZED', 'In-process DO binding required.');
      }
      const auth = await this.ensureRegistryClusterAuth();
      return jsonResponse({
        ok: true,
        clusterTransportSecret: auth.clusterTransportSecret,
        clusterParticipantKey: auth.clusterParticipantKey,
        coordPublicKeyJwk: auth.coordPublicKeyJwk
      });
    }

    // Pending pairing confirmation callback invoked by an enrolling Worker
    if (url.pathname === '/internal/coord/pair-confirm' && request.method === 'POST') {
      const { json: body } = await readJsonBody(request);
      const pairNonce = body && typeof body.pairNonce === 'string' ? body.pairNonce.trim() : '';
      const workerId = body && typeof body.workerId === 'string' ? body.workerId.trim() : '';
      const selfWorkerUrl = body && typeof body.selfWorkerUrl === 'string' ? body.selfWorkerUrl.trim() : '';
      const workerPublicKeyJwk = body ? body.workerPublicKeyJwk : null;

      if (!/^[0-9a-f]{24,128}$/.test(pairNonce) || !workerId || !isValidEcdsaPublicKeyJwk(workerPublicKeyJwk)) {
        return jsonErrorResponse(400, 'BAD_REQUEST', 'Invalid pairing confirmation payload.');
      }

      const normSelf = normalizeWorkerBaseUrl(selfWorkerUrl, { allowInsecureLocalDev: false });
      if (!normSelf.ok) {
        return jsonErrorResponse(400, 'INVALID_WORKER_URL', normSelf.error);
      }

      const now = Date.now();
      this.ctx.storage.sql.exec('DELETE FROM pending_pairings WHERE expires_at <= ?', now);
      const row = this.ctx.storage.sql
        .exec('SELECT * FROM pending_pairings WHERE pair_nonce = ?', pairNonce)
        .toArray()[0];

      if (!row || Number(row.expires_at) <= now || row.worker_id !== workerId || row.worker_url !== normSelf.httpOrigin) {
        return jsonErrorResponse(401, 'PAIR_CONFIRM_REJECTED', 'No active pairing challenge matches this Worker.');
      }

      this.ctx.storage.sql.exec('DELETE FROM pending_pairings WHERE pair_nonce = ?', pairNonce);
      const clusterAuth = await this.ensureRegistryClusterAuth();
      const confirmMsg = `${pairNonce}:${workerId}:${normSelf.httpOrigin}:${workerPublicKeyJwk.x}:${workerPublicKeyJwk.y}`;
      const sig = await signEcdsaPayload(clusterAuth.coordPrivateKeyJwk, confirmMsg);

      return jsonResponse({
        ok: true,
        pairNonce,
        workerId,
        selfWorkerUrl: normSelf.httpOrigin,
        sig
      });
    }

    // Public dispatch endpoint called internally by Pages /api/discussion/ice-config
    if (url.pathname === '/internal/coord/dispatch') {
      const dispatchAuth = await this.verifyInternalCaller(request, '', true);
      if (!dispatchAuth.ok) {
        return jsonErrorResponse(dispatchAuth.status, dispatchAuth.code || 'FORBIDDEN', 'Internal dispatch only.');
      }
      const forwardedEnvWorkers = parseEnvWorkersHeader(
        request.headers.get('x-afri-env-workers'),
        { allowInsecureLocalDev: false }
      );
      await this.syncEnvWorkersIfNeeded(pagesOrigin, w1Origin, forwardedEnvWorkers);

      const allWorkers = this.getRegisteredWorkerRows().map((r) => this.mapWorkerRowForLogic(r));
      const externalEnabled = allWorkers.filter((w) => w.id !== 'local-primary' && w.enabled);

      if (externalEnabled.length === 0) {
        const localPrimary = allWorkers.find((w) => w.id === 'local-primary');
        return jsonResponse({
          multiWorker: false,
          wsUrl: localPrimary && localPrimary.wsUrl ? localPrimary.wsUrl : null,
          wsCandidates: localPrimary && localPrimary.wsUrl
            ? [{ workerId: 'local-primary', wsUrl: localPrimary.wsUrl, mode: 'worker' }]
            : []
        });
      }

      const candidates = selectWorkerCandidates(allWorkers, {
        recentDispatchPenaltyFn: (id) => this.getRecentDispatchPenalty(id),
        maxCandidates: 6
      });

      if (candidates.length === 0) {
        return jsonResponse({
          multiWorker: true,
          allFullOrOffline: true,
          wsUrl: null,
          wsCandidates: [{ workerId: 'local-primary', wsUrl: null, mode: 'service-binding' }]
        });
      }

      const primary = candidates[0];
      this.recordRecentDispatch(primary.id);

      return jsonResponse({
        multiWorker: true,
        wsUrl: primary.wsUrl,
        wsCandidates: candidates.map((w) => ({
          workerId: w.id,
          wsUrl: w.wsUrl,
          mode: w.wsUrl ? 'external' : 'service-binding'
        }))
      });
    }

    // Coordinator admin routes (require Pages Service Binding or signed caller)
    if (url.pathname.startsWith('/internal/admin/')) {
      const { text, json: body } = await readJsonBody(request);
      const callerAuth = await this.verifyInternalCaller(request, text, true);
      if (!callerAuth.ok) {
        return jsonErrorResponse(callerAuth.status, callerAuth.code, callerAuth.error);
      }

      if (url.pathname === '/internal/admin/status' && request.method === 'GET') {
        const cfg = this.isAdminConfigured();
        const sessionCheck = await this.requireAdminAuth(request);
        await this.ensureRegistryClusterAuth();
        return jsonResponse({
          adminConfigured: cfg.configured,
          authSource: cfg.source,
          authenticated: sessionCheck.ok,
          clusterSecretConfigured: true,
          clusterAuthMode: 'auto-ecdsa-hmac'
        });
      }

      if (url.pathname === '/internal/admin/bootstrap' && request.method === 'POST') {
        const cfg = this.isAdminConfigured();
        if (cfg.configured) {
          return jsonErrorResponse(409, 'ADMIN_ALREADY_CONFIGURED', 'Admin credentials are already configured.');
        }
        const password = body && typeof body.password === 'string' ? body.password : '';
        if (password.length < 10 || password.length > 128) {
          return jsonErrorResponse(400, 'WEAK_PASSWORD', 'Choose an admin password between 10 and 128 characters.');
        }
        const hash = await hashPasswordPbkdf2(password);
        this.setMeta('admin_password_hash', hash);
        const token = await mintAdminToken(await this.getAdminSigningKey());
        return jsonResponse({ ok: true, token, expiresInSec: 7200 });
      }

      if (url.pathname === '/internal/admin/login' && request.method === 'POST') {
        const cfg = this.isAdminConfigured();
        if (!cfg.configured) {
          return jsonErrorResponse(409, 'ADMIN_NOT_CONFIGURED', 'Admin setup has not been completed yet.');
        }
        const password = body && typeof body.password === 'string' ? body.password : '';
        if (!password) {
          return jsonErrorResponse(400, 'BAD_REQUEST', 'Password is required.');
        }

        let valid = false;
        const envPassword = getEnvValue(this.env, 'DISCUSSION_ADMIN_PASSWORD');
        if (envPassword) {
          valid = constantTimeEqualStrings(password, envPassword);
        } else {
          const storedHash = this.getMeta('admin_password_hash');
          valid = await verifyPasswordPbkdf2(password, storedHash);
        }

        if (!valid) {
          return jsonErrorResponse(401, 'INVALID_CREDENTIALS', 'Incorrect admin password.');
        }
        const token = await mintAdminToken(await this.getAdminSigningKey());
        return jsonResponse({ ok: true, token, expiresInSec: 7200 });
      }

      const adminCheck = await this.requireAdminAuth(request);
      if (!adminCheck.ok) {
        return jsonErrorResponse(adminCheck.status, adminCheck.code, adminCheck.error);
      }

      if (url.pathname === '/internal/admin/workers' && request.method === 'GET') {
        const forwardedEnvWorkers = parseEnvWorkersHeader(
          request.headers.get('x-afri-env-workers'),
          { allowInsecureLocalDev: false }
        );
        await this.syncEnvWorkersIfNeeded(pagesOrigin, w1Origin, forwardedEnvWorkers);
        await this.activateAdminWatchOnCluster(120000);
        await this.probeWorkersForLiveView(2000);
        return jsonResponse(await this.buildLiveAdminSnapshot());
      }

      if (url.pathname === '/internal/admin/workers/health-check' && request.method === 'POST') {
        await this.runHealthCheckAll(true);
        this.scheduleAdminTelemetryBroadcast();
        return jsonResponse({ ok: true, ...(await this.buildLiveAdminSnapshot()) });
      }

      if (url.pathname === '/internal/admin/workers' && request.method === 'POST') {
        const norm = normalizeWorkerBaseUrl(body && body.url, { allowInsecureLocalDev: false });
        if (!norm.ok) {
          return jsonErrorResponse(400, 'INVALID_WORKER_URL', norm.error);
        }
        if (pagesOrigin && norm.httpOrigin === pagesOrigin.replace(/\/+$/, '')) {
          return jsonErrorResponse(400, 'SELF_REGISTRATION_BLOCKED', 'Cannot register the main website origin as an external Worker.');
        }
        if (w1Origin && norm.httpOrigin === w1Origin) {
          return jsonErrorResponse(400, 'SELF_REGISTRATION_BLOCKED', 'Worker 1 (Coordinator) is already built into the network.');
        }

        const workerId = await deriveWorkerIdFromUrl(norm.httpOrigin);
        const dup = this.ctx.storage.sql
          .exec('SELECT id FROM worker_registry WHERE id = ? OR url = ?', workerId, norm.httpOrigin)
          .toArray()[0];
        if (dup) {
          return jsonErrorResponse(409, 'ALREADY_REGISTERED', 'That Worker endpoint is already registered.');
        }

        const label = sanitizeWorkerLabel(body && body.label, norm.host);
        const maxConnections = clampMaxConnections(body && body.maxConnections, DEFAULT_WORKER_MAX_CONNECTIONS);
        const coordUrl = w1Origin || (pagesOrigin ? `${pagesOrigin.replace(/\/+$/, '')}/api/discussion/coord` : '');

        const verifyRes = await this.verifyExternalWorkerHandshake({
          workerId,
          httpOrigin: norm.httpOrigin,
          coordinatorUrl: coordUrl
        });

        if (!verifyRes.ok) {
          return jsonErrorResponse(422, verifyRes.code || 'VERIFICATION_FAILED', verifyRes.error, {
            'X-Worker-Verify-Latency': String(verifyRes.latencyMs || 0)
          });
        }

        const now = Date.now();
        const vh = verifyRes.health || {};
        this.ctx.storage.sql.exec(
          `INSERT INTO worker_registry
           (id, url, ws_url, label, source, secret_override, worker_public_key_jwk, enabled, status, active_connections, max_connections,
            rooms_count, public_room_count, queue_length, lobby_count, random_session_count, active_random_sessions, custom_client_count,
            custom_public_clients, custom_private_clients, public_custom_rooms_count, private_rooms_count, voice_joined_count, text_conversations_count,
            started_at, uptime_ms, requests_handled, worker_error_count, probe_error_count, error_count, failed_connections,
            latency_ms, consecutive_errors, recent_errors, quota_warning, last_heartbeat_at, last_telemetry_at, last_checked_at, verified_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'runtime', NULL, ?, 1, 'online', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?)`,
          workerId,
          norm.httpOrigin,
          norm.wsUrl,
          label,
          verifyRes.workerPublicKeyJwk ? JSON.stringify(verifyRes.workerPublicKeyJwk) : null,
          Number(vh.connections || 0),
          maxConnections,
          Number(vh.rooms || 0),
          Number(vh.publicRoomLocalCount || 0),
          Number(vh.queueLength || 0),
          Number(vh.lobbyCount || 0),
          Number(vh.randomSessionCount || 0),
          Number(vh.activeRandomSessions || 0),
          Number(vh.customClientCount || 0),
          Number(vh.customPublicClients || 0),
          Number(vh.customPrivateClients || 0),
          Number(vh.publicCustomRoomsCount || 0),
          Number(vh.privateRoomsCount || 0),
          Number(vh.voiceJoinedCount || 0),
          Number(vh.textConversationsCount || 0),
          Number(vh.startedAt || 0),
          Number(vh.uptimeMs || 0),
          Number(vh.requestsHandled || 0),
          Number(vh.errorCount || 0),
          Number(vh.errorCount || 0),
          Number(vh.failedConnections || 0),
          verifyRes.latencyMs || 0,
          vh.storageQuotaExceeded ? 1 : 0,
          now,
          now,
          now,
          now,
          now,
          now
        );
        this.upsertWorkerSessionRefs(workerId, vh.randomRoomHashes, vh.textSessionHashes);

        await this.notifyPrimaryOfClusterState(pagesOrigin, w1Origin);
        await this.scheduleAdaptiveHealthAlarm();
        await this.pushClusterLobbyToWorkers();
        if (this.isAdminWatchActive()) {
          await this.activateAdminWatchOnCluster(120000);
          this.scheduleAdminTelemetryBroadcast();
        }

        const addedRow = this.ctx.storage.sql.exec('SELECT * FROM worker_registry WHERE id = ?', workerId).toArray()[0];
        return jsonResponse({
          ok: true,
          worker: this.mapWorkerRowForLogic(addedRow),
          ...(await this.buildLiveAdminSnapshot())
        }, 201);
      }

      if (url.pathname.startsWith('/internal/admin/workers/') && request.method === 'DELETE') {
        const targetId = decodeURIComponent(url.pathname.slice('/internal/admin/workers/'.length));
        if (!targetId || targetId === 'local-primary') {
          return jsonErrorResponse(400, 'CANNOT_DELETE_PRIMARY', 'The built-in Primary Node cannot be deleted.');
        }
        const row = this.ctx.storage.sql.exec('SELECT * FROM worker_registry WHERE id = ?', targetId).toArray()[0];
        if (!row) {
          return jsonErrorResponse(404, 'WORKER_NOT_FOUND', 'Worker not found.');
        }
        if (row.source === 'env') {
          return jsonErrorResponse(409, 'ENV_MANAGED_WORKER', 'Workers defined in environment variables must be removed from your Cloudflare Pages environment settings.');
        }

        this.ctx.storage.sql.exec('DELETE FROM worker_registry WHERE id = ?', targetId);
        await this.pruneDeadWorkerState(targetId);
        if (row.url && row.url.startsWith('http')) {
          const clusterAuth = await this.ensureRegistryClusterAuth();
          signedWorkerFetch(row.url, '/internal/unpair', {
            method: 'POST',
            body: { workerId: row.id },
            secret: clusterAuth.clusterTransportSecret,
            ecdsaPrivateKeyJwk: clusterAuth.coordPrivateKeyJwk,
            senderId: 'coord:registry',
            timeoutMs: 3000
          }).catch(() => {});
        }
        await this.notifyPrimaryOfClusterState(pagesOrigin, w1Origin);
        await this.scheduleAdaptiveHealthAlarm();
        await this.pushClusterLobbyToWorkers();
        this.scheduleAdminTelemetryBroadcast();

        return jsonResponse({ ok: true, ...(await this.buildLiveAdminSnapshot()) });
      }

      return jsonErrorResponse(404, 'NOT_FOUND', 'Unknown admin endpoint.');
    }

    // Signed internal Coordinator endpoints called by Workers
    const { text, json: body } = await readJsonBody(request);
    const auth = await this.verifyInternalCaller(request, text, true);
    if (!auth.ok) {
      return jsonErrorResponse(auth.status, auth.code, auth.error);
    }

    if (url.pathname === '/internal/coord/heartbeat') {
      const {
        workerId,
        activeConnections = 0,
        maxConnections,
        roomsCount = 0,
        publicRoomLocalCount = 0,
        queueLength = 0,
        lobbyCount = 0,
        randomSessionCount = 0,
        activeRandomSessions = 0,
        randomRoomHashes = [],
        customClientCount = 0,
        customPublicClients = 0,
        customPrivateClients = 0,
        publicCustomRoomsCount = 0,
        privateRoomsCount = 0,
        voiceJoinedCount = 0,
        textConversationsCount = 0,
        textSessionHashes = [],
        startedAt: reportedStartedAt = 0,
        uptimeMs: reportedUptimeMs = 0,
        requestsHandled: reportedRequests = 0,
        errorCount: reportedErrors = 0,
        failedConnections: reportedFailed = 0,
        quotaWarning = false,
        customRooms = []
      } = body || {};

      if (!workerId) return jsonErrorResponse(400, 'BAD_REQUEST', 'Missing workerId.');
      const now = Date.now();
      const row = this.ctx.storage.sql.exec('SELECT * FROM worker_registry WHERE id = ?', workerId).toArray()[0];
      if (!row) {
        return jsonErrorResponse(404, 'WORKER_NOT_REGISTERED', 'Worker is not in central registry.');
      }

      const hasFullTelemetry = Boolean(body && (body.telemetryVersion >= 2 || typeof body.lobbyCount === 'number'));
      const customRoomList = Array.isArray(customRooms) ? customRooms : [];
      let derivedCustomPubRooms = 0;
      let derivedCustomPubUsers = 0;
      let derivedCustomPrivRooms = 0;
      let derivedCustomPrivUsers = 0;

      // Refresh custom rooms owned by this Worker
      this.ctx.storage.sql.exec('DELETE FROM room_directory WHERE worker_id = ?', workerId);
      const effectiveWorkerUrl = body.workerUrl || row.url;
      for (const rm of customRoomList) {
        if (!rm || !rm.roomId) continue;
        const pCount = Number(rm.participantCount || 0);
        const access = rm.access === 'public' ? 'public' : 'private';
        const mode = rm.mode || 'custom';
        if (mode === 'custom' && pCount > 0) {
          if (access === 'public') {
            derivedCustomPubRooms += 1;
            derivedCustomPubUsers += pCount;
          } else {
            derivedCustomPrivRooms += 1;
            derivedCustomPrivUsers += pCount;
          }
        }
        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO room_directory
           (room_id, name, topic, mode, access, host_name, participant_count, worker_id, worker_url, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          rm.roomId,
          rm.name || 'Custom Room',
          rm.topic || '',
          mode,
          access,
          rm.hostName || 'Member',
          pCount,
          workerId,
          effectiveWorkerUrl,
          Number(rm.createdAt || now),
          now
        );
      }

      const status = quotaWarning ? 'degraded' : 'online';
      const nextWorkerErrCnt = typeof reportedErrors === 'number'
        ? Math.max(0, Number(reportedErrors))
        : Number(row.worker_error_count || 0);
      const nextTotalErrCnt = nextWorkerErrCnt + Number(row.probe_error_count || 0);
      this.ctx.storage.sql.exec(
        `UPDATE worker_registry
         SET status = ?, active_connections = ?, max_connections = COALESCE(?, max_connections),
             rooms_count = ?, public_room_count = ?, queue_length = ?,
             lobby_count = ?, random_session_count = ?, active_random_sessions = ?, custom_client_count = ?,
             custom_public_clients = ?, custom_private_clients = ?, public_custom_rooms_count = ?,
             private_rooms_count = ?, voice_joined_count = ?, text_conversations_count = ?,
             started_at = CASE WHEN ? > 0 THEN ? ELSE started_at END,
             uptime_ms = ?, requests_handled = ?, worker_error_count = ?, error_count = ?, failed_connections = ?,
             quota_warning = ?, consecutive_errors = 0, last_error = NULL, last_heartbeat_at = ?, last_telemetry_at = ?, updated_at = ?
         WHERE id = ?`,
        status,
        Math.max(0, Number(activeConnections || 0)),
        maxConnections ? clampMaxConnections(maxConnections) : null,
        Math.max(0, Number(roomsCount || 0)),
        Math.max(0, Number(publicRoomLocalCount || 0)),
        Math.max(0, Number(queueLength || 0)),
        hasFullTelemetry ? Math.max(0, Number(lobbyCount || 0)) : Number(row.lobby_count || 0),
        hasFullTelemetry ? Math.max(0, Number(randomSessionCount || 0)) : Number(row.random_session_count || 0),
        Math.max(0, Number(activeRandomSessions || 0)),
        hasFullTelemetry ? Math.max(0, Number(customClientCount || 0)) : (derivedCustomPubUsers + derivedCustomPrivUsers),
        hasFullTelemetry ? Math.max(0, Number(customPublicClients || 0)) : derivedCustomPubUsers,
        hasFullTelemetry ? Math.max(0, Number(customPrivateClients || 0)) : derivedCustomPrivUsers,
        hasFullTelemetry ? Math.max(0, Number(publicCustomRoomsCount || 0)) : derivedCustomPubRooms,
        hasFullTelemetry ? Math.max(0, Number(privateRoomsCount || 0)) : derivedCustomPrivRooms,
        hasFullTelemetry ? Math.max(0, Number(voiceJoinedCount || 0)) : Number(row.voice_joined_count || 0),
        Math.max(0, Number(textConversationsCount || 0)),
        Number(reportedStartedAt || 0),
        Number(reportedStartedAt || 0),
        typeof reportedUptimeMs === 'number' ? Math.max(0, Number(reportedUptimeMs)) : Number(row.uptime_ms || 0),
        typeof reportedRequests === 'number' ? Math.max(0, Number(reportedRequests)) : Number(row.requests_handled || 0),
        nextWorkerErrCnt,
        nextTotalErrCnt,
        typeof reportedFailed === 'number' ? Math.max(0, Number(reportedFailed)) : Number(row.failed_connections || 0),
        quotaWarning ? 1 : 0,
        now,
        now,
        now,
        workerId
      );
      this.upsertWorkerSessionRefs(workerId, randomRoomHashes, textSessionHashes);

      this.ctx.waitUntil((async () => {
        await this.scheduleAdaptiveHealthAlarm();
        await this.pushClusterLobbyToWorkers(workerId);
      })());
      this.scheduleAdminTelemetryBroadcast();

      return jsonResponse({
        ok: true,
        lobby: this.buildGlobalLobbyState(),
        adminWatchUntil: this.isAdminWatchActive() ? Number(this.adminWatchUntil || 0) : 0
      });
    }

    if (url.pathname === '/internal/coord/telemetry-ping') {
      this.scheduleAdminTelemetryBroadcast();
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/public-count') {
      const cnt = Math.max(0, Number((body && body.publicRoomCount) || 0));
      this.setMeta('public_room_count', String(cnt));
      this.ctx.waitUntil(this.pushClusterLobbyToWorkers());
      this.scheduleAdminTelemetryBroadcast();
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/rooms/upsert') {
      const rm = body || {};
      if (!rm.roomId || !rm.workerId) return jsonErrorResponse(400, 'BAD_REQUEST', 'Invalid room directory entry.');
      const row = this.ctx.storage.sql.exec('SELECT url FROM worker_registry WHERE id = ?', rm.workerId).toArray()[0];
      const wUrl = rm.workerUrl || (row ? row.url : '');
      const now = Date.now();
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO room_directory
         (room_id, name, topic, mode, access, host_name, participant_count, worker_id, worker_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        rm.roomId,
        rm.name || 'Custom Room',
        rm.topic || '',
        rm.mode || 'custom',
        rm.access || 'private',
        rm.hostName || 'Member',
        Number(rm.participantCount || 0),
        rm.workerId,
        wUrl,
        Number(rm.createdAt || now),
        now
      );
      if (rm.access === 'public') {
        this.ctx.waitUntil(this.pushClusterLobbyToWorkers());
      }
      this.scheduleAdminTelemetryBroadcast();
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/rooms/delete') {
      const roomId = body && body.roomId;
      if (roomId) {
        this.ctx.storage.sql.exec('DELETE FROM room_directory WHERE room_id = ?', roomId);
        this.ctx.waitUntil(this.pushClusterLobbyToWorkers());
        this.scheduleAdminTelemetryBroadcast();
      }
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/internal/coord/rooms/resolve' && request.method === 'GET') {
      const roomId = url.searchParams.get('roomId') || '';
      const row = this.ctx.storage.sql.exec('SELECT room_id, worker_id, worker_url FROM room_directory WHERE room_id = ?', roomId).toArray()[0];
      if (!row) {
        return jsonResponse({ ok: true, found: false });
      }
      return jsonResponse({
        ok: true,
        found: true,
        roomId: row.room_id,
        workerId: row.worker_id,
        workerUrl: row.worker_url
      });
    }

    return jsonErrorResponse(404, 'NOT_FOUND', 'Unknown coordinator registry endpoint.');
  }

  // ==================== DURABLE OBJECT ENTRYPOINT ====================

  async fetch(request) {
    const url = new URL(request.url);
    const headerRole = request.headers.get('x-afri-do-role');

    if (url.pathname === '/ws/discussion-admin' || headerRole === 'admin-ws') {
      this.ensureRole('registry');
      const pagesOrigin = request.headers.get('x-afri-pages-origin') || '';
      const w1Origin = this.resolveWorker1Origin(request);
      this.ensureLocalPrimaryRow(pagesOrigin, w1Origin);
      const forwardedEnvWorkers = parseEnvWorkersHeader(
        request.headers.get('x-afri-env-workers'),
        { allowInsecureLocalDev: false }
      );
      await this.syncEnvWorkersIfNeeded(pagesOrigin, w1Origin, forwardedEnvWorkers);
      return this.handleAdminWsUpgrade(request);
    }

    if (headerRole === 'registry' || url.pathname.startsWith('/internal/admin/') || (url.pathname.startsWith('/internal/coord/') && !url.pathname.startsWith('/internal/coord/match/') && !url.pathname.startsWith('/internal/coord/public-room/'))) {
      this.ensureRole('registry');
      return this.handleRegistryRequest(request, url);
    }

    if (headerRole === 'matchmaker' || url.pathname.startsWith('/internal/coord/match/')) {
      this.ensureRole('matchmaker');
      return this.handleMatchmakerRequest(request, url);
    }

    if (headerRole === 'public-room' || url.pathname.startsWith('/internal/coord/public-room/')) {
      this.ensureRole('public-room');
      return this.handlePublicRoomRequest(request, url);
    }

    this.ensureRole('edge');

    if (url.pathname.startsWith('/internal/')) {
      return this.handleEdgeInternalRequest(request, url);
    }

    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return jsonErrorResponse(426, 'UPGRADE_REQUIRED', 'Expected Upgrade: websocket', {
        Upgrade: 'websocket'
      });
    }
    if (url.hostname.toLowerCase() === SERVICE_BINDING_HOST && this.getMeta('is_primary_node') !== '1') {
      this.setMeta('is_primary_node', '1');
    }

    if (this.storageQuotaExceeded) {
      this.recordEdgeError(true);
      return jsonErrorResponse(
        429,
        'QUOTA_EXCEEDED',
        'Live discussion free-tier quota has been reached. Please try again later.',
        { 'Retry-After': '60' }
      );
    }

    this.requestsHandled += 1;
    const ip = getClientIp(request);
    const currentIpCount = this.ipConnectionCounts.get(ip) || 0;
    if (this.clients.size >= MAX_CONNECTIONS || currentIpCount >= MAX_CONNECTIONS_PER_IP) {
      this.recordEdgeError(true);
      return jsonErrorResponse(
        429,
        'CONNECTION_LIMIT',
        'Live discussion server is at capacity. Please try again in a moment.',
        { 'Retry-After': '30' }
      );
    }

    try {
      const tokenSecrets = await this.getParticipantTokenSecrets();
      const incomingToken = extractSessionTokenFromRequest(request);
      const verifiedSession = incomingToken
        ? await verifyParticipantSessionToken(incomingToken, tokenSecrets)
        : null;
      const participantKey = verifiedSession ? verifiedSession.participantKey : `p_${randomHex(16)}`;
      const sessionRestored = Boolean(verifiedSession);
      const mintedSession = await mintParticipantSessionToken(participantKey, tokenSecrets);

      const pair = new WebSocketPair();
      const [clientWs, serverWs] = Object.values(pair);

      this.ctx.acceptWebSocket(serverWs);

      const rawHeaderCountry = request.headers.get('x-afri-client-country');
      const country = rawHeaderCountry
        ? (rawHeaderCountry === UNKNOWN_COUNTRY_LABEL ? UNKNOWN_COUNTRY_LABEL : rawHeaderCountry)
        : detectCountryFromRequest(request);
      const clientId = crypto.randomUUID();
      const client = {
        id: clientId,
        participantKey,
        randomPartnerKey: null,
        ip,
        country,
        ws: serverWs,
        username: null,
        roomId: null,
        remoteMode: null,
        homeWorkerId: null,
        homeWorkerUrl: null,
        inRandomQueue: false,
        voiceJoined: false,
        micActive: false,
        muted: true,
        hostMuted: false,
        speaking: false,
        textChatActive: false,
        joinedAt: Date.now(),
        createRoomTimestamps: [],
        signalTimestamps: []
      };

      this.clients.set(clientId, client);
      this.ipConnectionCounts.set(ip, currentIpCount + 1);
      this.saveClientAttachment(client);

      this.send(serverWs, {
        type: 'session:init',
        clientId,
        participantKey,
        sessionToken: mintedSession.sessionToken,
        sessionRestored,
        workerId: this.nodeConfig.workerId,
        lobby: this.getLobbyState()
      });
      this.broadcastLobbyUpdate(clientId);
      this.scheduleHeartbeat();
      this.ctx.waitUntil(this.scheduleEdgeHeartbeatAlarm());

      return new Response(null, {
        status: 101,
        webSocket: clientWs
      });
    } catch (err) {
      const isQuota = isQuotaOrLimitError(err);
      if (isQuota) this.storageQuotaExceeded = true;
      this.recordEdgeError(true);
      return jsonErrorResponse(
        isQuota ? 429 : 503,
        isQuota ? 'QUOTA_EXCEEDED' : 'HANDSHAKE_FAILED',
        isQuota
          ? 'Live discussion free-tier quota has been reached. Please try again later.'
          : 'Unable to open WebSocket signaling session.',
        { 'Retry-After': '60' }
      );
    }
  }

  async webSocketMessage(ws, rawData) {
    let meta = null;
    try {
      meta = ws.deserializeAttachment();
    } catch {
      meta = null;
    }

    if (this.role === 'registry' || (meta && meta.kind === 'admin')) {
      this.ensureRole('registry');
      try {
        await this.handleAdminWebSocketMessage(ws, meta, rawData);
      } catch (err) {
        console.error('DiscussionHub admin webSocketMessage error:', err);
      }
      return;
    }

    const client = meta && meta.id ? this.clients.get(meta.id) : null;
    if (!client) {
      try {
        ws.close(1011, 'Session not found');
      } catch {
        // ignore
      }
      return;
    }
    client.ws = ws;

    try {
      await this.handleMessage(client, rawData);
    } catch (err) {
      if (isQuotaOrLimitError(err)) {
        this.storageQuotaExceeded = true;
        this.sendError(
          client,
          'Cloudflare Durable Object free-tier limit reached. Please try again later.',
          'QUOTA_EXCEEDED'
        );
        return;
      }
      console.error('DiscussionHub webSocketMessage error:', err);
      this.sendError(client, 'Signaling action could not be completed.');
    }
  }

  async webSocketClose(ws) {
    try {
      let meta = null;
      try {
        meta = ws.deserializeAttachment();
      } catch {
        meta = null;
      }
      if (this.role === 'registry' || (meta && meta.kind === 'admin')) {
        this.cleanupAdminSocket(ws);
        return;
      }
      this.cleanupSocket(ws);
    } catch (err) {
      console.error('DiscussionHub webSocketClose error:', err);
    }
  }

  async webSocketError(ws) {
    try {
      let meta = null;
      try {
        meta = ws.deserializeAttachment();
      } catch {
        meta = null;
      }
      if (this.role === 'registry' || (meta && meta.kind === 'admin')) {
        this.cleanupAdminSocket(ws);
        return;
      }
      this.recordEdgeError(true);
      this.cleanupSocket(ws);
    } catch (err) {
      console.error('DiscussionHub webSocketError error:', err);
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/discussion/ice-config') {
      if (request.method === 'OPTIONS') {
        return buildWorkerIceConfigResponse(request, true);
      }
      if (request.method === 'GET') {
        return buildWorkerIceConfigResponse(request, false);
      }
      return jsonErrorResponse(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    }

    if (url.pathname === '/health') {
      return jsonResponse({
        ok: true,
        mode: 'stun-only-hibernation-multiworker',
        workerConfigured: Boolean(env && env.DISCUSSION_HUB)
      });
    }

    if (!env || !env.DISCUSSION_HUB) {
      return jsonErrorResponse(
        503,
        'DO_BINDING_MISSING',
        'DISCUSSION_HUB Durable Object binding is not configured.'
      );
    }

    // Internal cluster coordination & health/relay endpoints (authenticated inside DO)
    if (url.pathname.startsWith('/internal/')) {
      const ingressHost = url.hostname.toLowerCase();
      if (INTERNAL_DO_ONLY_HOSTS.has(ingressHost) || (ingressHost.endsWith('.internal') && ingressHost !== SERVICE_BINDING_HOST)) {
        return jsonErrorResponse(403, 'FORBIDDEN', 'Internal DO host cannot be called externally.');
      }
      try {
        let doName = 'global';
        if (url.pathname.startsWith('/internal/coord/match/')) {
          doName = 'coord:matchmaker';
        } else if (url.pathname.startsWith('/internal/coord/public-room/')) {
          doName = 'coord:room:public-lounge';
        } else if (url.pathname.startsWith('/internal/coord/') || url.pathname.startsWith('/internal/admin/')) {
          doName = 'coord:registry';
        }
        // Strip spoofable process capability and internal DO bridge headers on all network ingress;
        // only trust Service Binding host when request arrived on SERVICE_BINDING_HOST.
        const sanitizedHeaders = new Headers(request.headers);
        sanitizedHeaders.delete('x-afri-process-cap');
        sanitizedHeaders.delete('x-afri-do-bridge');
        if (ingressHost !== SERVICE_BINDING_HOST) {
          sanitizedHeaders.delete('x-afri-internal-binding');
        }
        const forwardReq = new Request(request.url, {
          method: request.method,
          headers: sanitizedHeaders,
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body
        });
        const id = env.DISCUSSION_HUB.idFromName(doName);
        const stub = env.DISCUSSION_HUB.get(id);
        return await stub.fetch(forwardReq);
      } catch (err) {
        const isQuota = isQuotaOrLimitError(err);
        return jsonErrorResponse(
          isQuota ? 429 : 503,
          isQuota ? 'QUOTA_EXCEEDED' : 'WORKER_UNAVAILABLE',
          isQuota ? 'Free-tier quota reached.' : 'Internal Worker handler unavailable.',
          { 'Retry-After': '30' }
        );
      }
    }

    if (url.pathname === '/ws/discussion-admin') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return jsonErrorResponse(426, 'UPGRADE_REQUIRED', 'Expected WebSocket upgrade on /ws/discussion-admin.', {
          Upgrade: 'websocket'
        });
      }
      const isInternalBinding = url.hostname.toLowerCase() === SERVICE_BINDING_HOST && request.headers.get('x-afri-internal-binding') === '1';
      if (!isInternalBinding) {
        return jsonErrorResponse(403, 'FORBIDDEN', 'Admin WebSocket must be accessed via AfriWidget Pages.');
      }
      try {
        const sanitizedHeaders = new Headers(request.headers);
        sanitizedHeaders.delete('x-afri-process-cap');
        sanitizedHeaders.delete('x-afri-do-bridge');
        sanitizedHeaders.set('x-afri-do-role', 'admin-ws');
        const id = env.DISCUSSION_HUB.idFromName('coord:registry');
        const stub = env.DISCUSSION_HUB.get(id);
        return await stub.fetch(new Request(request, { headers: sanitizedHeaders }));
      } catch (err) {
        const isQuota = isQuotaOrLimitError(err);
        return jsonErrorResponse(
          isQuota ? 429 : 503,
          isQuota ? 'QUOTA_EXCEEDED' : 'WORKER_UNAVAILABLE',
          isQuota
            ? 'Cloudflare Workers/Durable Objects free-tier quota reached. Please try again later.'
            : 'Admin telemetry stream temporarily unavailable.',
          { 'Retry-After': '30' }
        );
      }
    }

    if (url.pathname === '/ws/discussion' || url.pathname === '/') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return jsonErrorResponse(426, 'UPGRADE_REQUIRED', 'Expected WebSocket upgrade on /ws/discussion.', {
          Upgrade: 'websocket'
        });
      }

      try {
        const id = env.DISCUSSION_HUB.idFromName('global');
        const stub = env.DISCUSSION_HUB.get(id);
        const detectedCountry = detectCountryFromRequest(request);
        const wsHeaders = new Headers(request.headers);
        wsHeaders.set('x-afri-client-country', detectedCountry);
        return await stub.fetch(new Request(request, { headers: wsHeaders }));
      } catch (err) {
        const isQuota = isQuotaOrLimitError(err);
        return jsonErrorResponse(
          isQuota ? 429 : 503,
          isQuota ? 'QUOTA_EXCEEDED' : 'WORKER_UNAVAILABLE',
          isQuota
            ? 'Cloudflare Workers/Durable Objects free-tier quota reached. Please try again later.'
            : 'Discussion signaling service temporarily unavailable.',
          { 'Retry-After': '60' }
        );
      }
    }

    return jsonErrorResponse(404, 'NOT_FOUND', 'Endpoint not found.');
  }
};
