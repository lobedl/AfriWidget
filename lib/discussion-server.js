import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { buildIceConfig } from '../functions/api/discussion/ice-config.js';
import {
  DEFAULT_RANDOM_USERNAME,
  DEFAULT_WORKER_MAX_CONNECTIONS,
  RANDOM_PAIR_COOLDOWN_MS,
  UNKNOWN_COUNTRY_LABEL,
  clampMaxConnections,
  constantTimeEqualStrings,
  deriveParticipantSessionKeyFromSecret,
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
  randomHex,
  sanitizeParticipantKey,
  sanitizeWorkerLabel,
  selectWorkerCandidates,
  signEcdsaPayload,
  signedWorkerFetch,
  verifyAdminToken,
  verifyEcdsaPayload,
  verifyEcdsaSignedRequest,
  verifyParticipantSessionToken,
  verifyPasswordPbkdf2,
  verifySignedRequest
} from './multi-worker-shared.js';

const PUBLIC_ROOM_ID = 'public-lounge';
const MAX_ROOM_PARTICIPANTS = 30;
const MAX_USERNAME_LENGTH = 24;
const MIN_USERNAME_LENGTH = 2;
const MAX_ROOM_NAME_LENGTH = 48;
const MIN_ROOM_NAME_LENGTH = 3;
const MAX_TOPIC_LENGTH = 100;
const MAX_CONNECTIONS = 500;
const MAX_CONNECTIONS_PER_IP = 25;
const HEARTBEAT_INTERVAL_MS = 25000;
const HEARTBEAT_STALE_MS = 40000;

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

export async function getIceConfig(request = null) {
  return buildIceConfig(process.env, request);
}

function getClientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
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

function expressReqToWebRequest(req, pathnameOverride = null) {
  const host = req.headers.host || '127.0.0.1';
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const origUrl = new URL(req.originalUrl || req.url, `${proto}://${host}`);
  const finalUrl = pathnameOverride
    ? `${proto}://${host}${pathnameOverride}${origUrl.search}`
    : origUrl.toString();

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (v !== undefined) {
      headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    }
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const bodyText = hasBody
    ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}))
    : undefined;
  return {
    webReq: new Request(finalUrl, {
      method: req.method,
      headers,
      body: hasBody ? bodyText : undefined
    }),
    bodyText: bodyText || '',
    jsonBody: hasBody && req.body && typeof req.body === 'object' ? req.body : (() => {
      try { return bodyText ? JSON.parse(bodyText) : {}; } catch { return null; }
    })()
  };
}

function hashSessionRef(roomId) {
  if (!roomId) return '';
  return crypto.createHash('sha256').update(String(roomId)).digest('hex').slice(0, 16);
}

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

export function attachDiscussionServer(httpServer, options = {}) {
  const allowInsecureLocalDev = Boolean(options.allowInsecureLocalDev);
  const env = options.env || process.env;
  const w1Cfg = getWorker1UrlConfig(env, { allowInsecureLocalDev });
  const nodeConfig = {
    workerId: options.workerId || 'local-primary',
    coordinatorUrl: options.coordinatorUrl || '',
    selfWorkerUrl: options.selfWorkerUrl || (w1Cfg.ok ? w1Cfg.httpOrigin : ''),
    clusterActive: Boolean(options.clusterActive || options.coordinatorUrl),
    secret: options.clusterSecret || getEnvValue(env, 'WORKER_CLUSTER_SECRET') || ''
  };
  const isCoordinator = options.isCoordinator !== undefined
    ? Boolean(options.isCoordinator)
    : !nodeConfig.coordinatorUrl;
  const randomCooldownMs = (Number.isFinite(Number(options.randomCooldownMs)) && Number(options.randomCooldownMs) > 0)
    ? Math.min(Number(options.randomCooldownMs), 24 * 60 * 60 * 1000)
    : RANDOM_PAIR_COOLDOWN_MS;
  const heartbeatStaleMs = (Number.isFinite(Number(options.heartbeatStaleMs)) && Number(options.heartbeatStaleMs) >= 100)
    ? Number(options.heartbeatStaleMs)
    : HEARTBEAT_STALE_MS;
  const edgeHeartbeatIntervalMs = (Number.isFinite(Number(options.edgeHeartbeatIntervalMs)) && Number(options.edgeHeartbeatIntervalMs) >= 100)
    ? Number(options.edgeHeartbeatIntervalMs)
    : 12000;
  const healthMonitorIntervalMs = (Number.isFinite(Number(options.healthMonitorIntervalMs)) && Number(options.healthMonitorIntervalMs) >= 100)
    ? Number(options.healthMonitorIntervalMs)
    : 30000;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    perMessageDeflate: false
  });

  wss.on('error', (err) => {
    console.error('Discussion WSS error:', err);
  });

  const adminWss = isCoordinator
    ? new WebSocketServer({
      noServer: true,
      maxPayload: 4096,
      perMessageDeflate: false
    })
    : null;

  if (adminWss) {
    adminWss.on('error', (err) => {
      console.error('Discussion Admin WSS error:', err);
    });
  }

  function handleHttpUpgrade(request, socket, head) {
    let pathname = '';
    try {
      pathname = new URL(request.url, 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname === '/ws/discussion') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
      return;
    }
    if (pathname === '/ws/discussion-admin' && adminWss) {
      adminWss.handleUpgrade(request, socket, head, (ws) => {
        adminWss.emit('connection', ws, request);
      });
      return;
    }
    socket.destroy();
  }

  if (httpServer && typeof httpServer.on === 'function') {
    httpServer.on('upgrade', handleHttpUpgrade);
  }

  // Edge state
  const startedAt = Date.now();
  let requestsHandled = 0;
  let errorCount = 0;
  let failedConnections = 0;
  const clients = new Map();
  const ipConnectionCounts = new Map();
  const rooms = new Map();
  const remoteRooms = new Map();
  const randomQueue = [];
  const localRandomCooldowns = new Map();
  let clusterLobby = null;
  let lastHeartbeatSentAt = 0;
  let adminWatchUntil = 0;
  let heartbeatDebounceTimer = null;
  let edgeHeartbeatTimer = null;
  let adminTelemetryTimer = null;
  const adminSockets = new Map();

  rooms.set(PUBLIC_ROOM_ID, {
    id: PUBLIC_ROOM_ID,
    name: 'Public Lounge',
    topic: 'Open community voice and text discussion',
    mode: 'public',
    access: 'public',
    permanent: true,
    creatorId: null,
    createdAt: Date.now(),
    participants: new Map(),
    kickedIds: new Set()
  });

  // Coordinator / Registry state (only populated when isCoordinator === true)
  const workerRegistry = new Map();
  const workerSessionRefs = new Map();
  const roomDirectory = new Map();
  const globalRandomQueue = [];
  const globalRandomCooldowns = new Map();
  const publicParticipants = new Map();
  const seenNonces = new Map();
  const pendingPairings = new Map();
  const recentDispatches = new Map();
  let adminPasswordHash = '';
  const clusterTransportSecret = isCoordinator ? (nodeConfig.secret || randomHex(32)) : '';
  const clusterParticipantKey = isCoordinator ? randomHex(32) : '';
  let coordKeyPairPromise = null;
  let workerKeyPairPromise = null;
  let registeredWorkerSecret = '';
  let registeredParticipantKey = '';
  let registeredCoordPubKeyJwk = null;
  const sessionSigningKey = nodeConfig.secret
    ? crypto.createHmac('sha256', nodeConfig.secret).update('afriwidget-admin-session-v1').digest('hex')
    : randomHex(32);
  const fallbackParticipantSigningKey = randomHex(32);
  let pagesOriginCached = nodeConfig.selfWorkerUrl || '';
  let lastHealthScanAt = null;
  let healthMonitorTimer = null;

  async function ensureCoordinatorAuth() {
    if (!coordKeyPairPromise) {
      coordKeyPairPromise = generateEcdsaKeyPairJwks();
    }
    const pair = await coordKeyPairPromise;
    return {
      clusterTransportSecret,
      clusterParticipantKey,
      coordPrivateKeyJwk: pair.privateKeyJwk,
      coordPublicKeyJwk: pair.publicKeyJwk
    };
  }

  async function ensureWorkerKeyPair() {
    if (!workerKeyPairPromise) {
      workerKeyPairPromise = generateEcdsaKeyPairJwks();
    }
    return workerKeyPairPromise;
  }

  function updateWorkerSessionRefs(workerId, randomHashes, textHashes) {
    if (!workerId) return;
    workerSessionRefs.set(workerId, {
      randomHashes: sanitizeSessionHashList(randomHashes),
      textHashes: sanitizeSessionHashList(textHashes)
    });
  }

  function clearWorkerActiveGauges(w) {
    if (!w) return;
    w.activeConnections = 0;
    w.roomsCount = 0;
    w.publicRoomCount = 0;
    w.queueLength = 0;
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
    if (w.id) workerSessionRefs.delete(w.id);
  }

  function ensureLocalPrimaryRecord(pagesOrigin = '') {
    if (!isCoordinator) return;
    if (pagesOrigin) pagesOriginCached = pagesOrigin.replace(/\/+$/, '');
    const freshW1 = getWorker1UrlConfig(env, { allowInsecureLocalDev });
    const primaryUrl = nodeConfig.selfWorkerUrl ||
      (freshW1.ok ? freshW1.httpOrigin : '') ||
      (pagesOriginCached ? `${pagesOriginCached}/api/discussion/edge/primary` : 'binding://local-primary');
    const wsUrl = freshW1.ok ? freshW1.wsUrl : null;
    if (!nodeConfig.selfWorkerUrl && primaryUrl && primaryUrl.startsWith('http')) {
      nodeConfig.selfWorkerUrl = primaryUrl;
    }
    const label = freshW1.ok ? 'Worker 1 (Coordinator)' : 'Primary Node';
    const now = Date.now();
    const snap = getEdgeTelemetrySnapshot();
    const existing = workerRegistry.get('local-primary');
    const maxConn = MAX_CONNECTIONS;
    if (!existing) {
      workerRegistry.set('local-primary', {
        id: 'local-primary',
        url: primaryUrl,
        wsUrl,
        label,
        source: 'system',
        envKey: null,
        enabled: true,
        status: 'online',
        activeConnections: snap.connections,
        maxConnections: maxConn,
        roomsCount: snap.roomsCount,
        publicRoomCount: snap.publicRoomLocalCount,
        queueLength: snap.queuedCount,
        lobbyCount: snap.lobbyCount,
        randomSessionCount: snap.randomSessionCount,
        activeRandomSessions: snap.activeRandomSessions,
        customClientCount: snap.customClientCount,
        customPublicClients: snap.customPublicClients,
        customPrivateClients: snap.customPrivateClients,
        publicCustomRoomsCount: snap.publicCustomRoomsCount,
        privateRoomsCount: snap.privateRoomsCount,
        voiceJoinedCount: snap.voiceJoinedCount,
        textConversationsCount: snap.textConversationsCount,
        startedAt: snap.startedAt,
        uptimeMs: snap.uptimeMs,
        requestsHandled: snap.requestsHandled,
        workerErrorCount: snap.errorCount,
        probeErrorCount: 0,
        errorCount: snap.errorCount,
        failedConnections: snap.failedConnections,
        latencyMs: 1,
        consecutive_errors: 0,
        consecutiveErrors: 0,
        recentErrors: 0,
        lastError: null,
        lastErrorAt: null,
        cooldownUntil: null,
        quotaWarning: false,
        lastHeartbeatAt: now,
        lastTelemetryAt: now,
        lastCheckedAt: now,
        verifiedAt: now,
        createdAt: now,
        updatedAt: now
      });
    } else {
      existing.url = primaryUrl;
      existing.wsUrl = wsUrl || existing.wsUrl;
      existing.label = label;
      existing.maxConnections = maxConn;
      existing.activeConnections = snap.connections;
      existing.roomsCount = snap.roomsCount;
      existing.publicRoomCount = snap.publicRoomLocalCount;
      existing.queueLength = snap.queuedCount;
      existing.lobbyCount = snap.lobbyCount;
      existing.randomSessionCount = snap.randomSessionCount;
      existing.activeRandomSessions = snap.activeRandomSessions;
      existing.customClientCount = snap.customClientCount;
      existing.customPublicClients = snap.customPublicClients;
      existing.customPrivateClients = snap.customPrivateClients;
      existing.publicCustomRoomsCount = snap.publicCustomRoomsCount;
      existing.privateRoomsCount = snap.privateRoomsCount;
      existing.voiceJoinedCount = snap.voiceJoinedCount;
      existing.textConversationsCount = snap.textConversationsCount;
      existing.startedAt = snap.startedAt;
      existing.uptimeMs = snap.uptimeMs;
      existing.requestsHandled = snap.requestsHandled;
      existing.workerErrorCount = snap.errorCount;
      existing.errorCount = snap.errorCount + Number(existing.probeErrorCount || 0);
      existing.failedConnections = snap.failedConnections;
      existing.lastHeartbeatAt = now;
      existing.lastTelemetryAt = now;
    }
    updateWorkerSessionRefs('local-primary', snap.randomRoomHashes, snap.textSessionHashes);
  }

  function getAcceptedSecrets() {
    const secrets = [];
    if (nodeConfig.secret) secrets.push(nodeConfig.secret);
    const envPrimary = getEnvValue(env, 'WORKER_CLUSTER_SECRET');
    if (envPrimary && !secrets.includes(envPrimary)) secrets.push(envPrimary);
    if (clusterTransportSecret && !secrets.includes(clusterTransportSecret)) secrets.push(clusterTransportSecret);
    if (registeredWorkerSecret && !secrets.includes(registeredWorkerSecret)) secrets.push(registeredWorkerSecret);
    return secrets;
  }

  function getPrimarySecret() {
    return (
      nodeConfig.secret ||
      getEnvValue(env, 'WORKER_CLUSTER_SECRET') ||
      clusterTransportSecret ||
      registeredWorkerSecret ||
      ''
    );
  }

  async function getParticipantTokenSecrets() {
    const out = [];
    if (registeredParticipantKey) out.push(registeredParticipantKey);
    if (clusterParticipantKey && !out.includes(clusterParticipantKey)) out.push(clusterParticipantKey);
    const clusterSecrets = getAcceptedSecrets();
    for (const secret of clusterSecrets) {
      const derived = await deriveParticipantSessionKeyFromSecret(secret);
      if (derived && !out.includes(derived)) {
        out.push(derived);
      }
    }
    if (!out.includes(fallbackParticipantSigningKey)) {
      out.push(fallbackParticipantSigningKey);
    }
    return out;
  }

  function pruneCooldownMap(cooldownMap, now = Date.now()) {
    for (const [pairKey, rec] of cooldownMap.entries()) {
      if (!rec || rec.expiresAt <= now) {
        cooldownMap.delete(pairKey);
      }
    }
  }

  function upsertCooldownInMap(cooldownMap, keyA, keyB, expiresAt, reason = 'ended', now = Date.now()) {
    const norm = normalizeRandomPairKey(keyA, keyB);
    if (!norm) return null;
    const targetExp = Number(expiresAt);
    if (!Number.isFinite(targetExp) || targetExp <= now) return null;
    pruneCooldownMap(cooldownMap, now);
    const existing = cooldownMap.get(norm.pairKey);
    if (existing && existing.expiresAt > now) {
      return existing.expiresAt;
    }
    cooldownMap.set(norm.pairKey, {
      pairKey: norm.pairKey,
      peerA: norm.peerA,
      peerB: norm.peerB,
      expiresAt: targetExp,
      reason: String(reason || 'ended').slice(0, 32),
      updatedAt: now
    });
    return targetExp;
  }

  function getBlockedKeysFromMap(cooldownMap, callerKey, now = Date.now()) {
    const blocked = new Set();
    const cleanCaller = sanitizeParticipantKey(callerKey);
    if (!cleanCaller) return blocked;
    pruneCooldownMap(cooldownMap, now);
    for (const rec of cooldownMap.values()) {
      if (rec.expiresAt <= now) continue;
      if (rec.peerA === cleanCaller && rec.peerB) blocked.add(rec.peerB);
      else if (rec.peerB === cleanCaller && rec.peerA) blocked.add(rec.peerA);
    }
    return blocked;
  }

  async function recordRandomPairCooldown(keyA, keyB, reason = 'ended') {
    const norm = normalizeRandomPairKey(keyA, keyB);
    if (!norm) return false;
    const now = Date.now();
    const expiresAt = now + randomCooldownMs;
    if (isCoordinatedMode()) {
      try {
        const res = await callCoordinator('/internal/coord/match/cooldown', 'POST', {
          keyA: norm.peerA,
          keyB: norm.peerB,
          reason: String(reason || 'ended').slice(0, 32),
          expiresAt
        });
        return Boolean(res && res.ok);
      } catch {
        upsertCooldownInMap(localRandomCooldowns, norm.peerA, norm.peerB, expiresAt, reason, now);
        return false;
      }
    }
    upsertCooldownInMap(localRandomCooldowns, norm.peerA, norm.peerB, expiresAt, reason, now);
    return true;
  }

  function checkReplayNonce(nonce, ts) {
    const now = Date.now();
    for (const [k, exp] of seenNonces.entries()) {
      if (exp < now) seenNonces.delete(k);
    }
    if (seenNonces.has(nonce)) return false;
    seenNonces.set(nonce, Number(ts || now) + 120000);
    return true;
  }

  function isCoordinatedMode() {
    return Boolean(nodeConfig.clusterActive && (isCoordinator || nodeConfig.coordinatorUrl));
  }

  function send(ws, payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function sendError(client, message, code = 'BAD_REQUEST') {
    send(client.ws, { type: 'error', code, message });
  }

  function buildParticipantFromClient(client, fallbackUsername = null) {
    return {
      id: client.id,
      username: client.username || fallbackUsername || null,
      country: client.country || UNKNOWN_COUNTRY_LABEL,
      muted: Boolean(client.muted || client.hostMuted),
      hostMuted: Boolean(client.hostMuted),
      speaking: Boolean(client.speaking && !client.muted && !client.hostMuted),
      voiceJoined: Boolean(client.voiceJoined),
      micActive: Boolean(client.micActive),
      joinedAt: client.joinedAt || Date.now(),
      workerId: nodeConfig.workerId,
      workerUrl: nodeConfig.selfWorkerUrl
    };
  }

  function serializeParticipant(p, options = {}) {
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

  function extractPeerRoutes(room) {
    const routes = {};
    for (const p of room.participants.values()) {
      const localClient = clients.get(p.id);
      const pKey = sanitizeParticipantKey((localClient && localClient.participantKey) || p.participantKey || '');
      routes[p.id] = {
        workerId: p.workerId || nodeConfig.workerId,
        workerUrl: p.workerUrl || nodeConfig.selfWorkerUrl,
        ...(pKey ? { participantKey: pKey } : {})
      };
    }
    return routes;
  }

  function stripSnapshot(snapshot, viewerId) {
    const isRandom = snapshot.mode === 'random';
    const participants = Array.isArray(snapshot.participants)
      ? snapshot.participants.map((p) => serializeParticipant(p, {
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
      participantCount: participants.length || Number(snapshot.participantCount || 0),
      participants,
      partnerDisconnected: Boolean(snapshot.partnerDisconnected)
    };
  }

  function serializeRoomSnapshot(room, viewerId, includeRoutes = false) {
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
      participants: Array.from(room.participants.values()).map((p) => serializeParticipant(p, {
        includeCountry: isRandom ? (includeRoutes ? true : Boolean(viewerId && p.id !== viewerId)) : false
      })),
      partnerDisconnected: Boolean(room.partnerDisconnected)
    };
    if (includeRoutes) {
      base.peerRoutes = extractPeerRoutes(room);
    }
    return base;
  }

  function getLobbyState() {
    if (isCoordinatedMode() && isCoordinator) {
      return buildGlobalLobbyState();
    }
    if (isCoordinatedMode() && clusterLobby) {
      return {
        type: 'lobby:update',
        publicRoomCount: clusterLobby.publicRoomCount,
        onlineCount: Math.max(clusterLobby.onlineCount, clients.size),
        publicRooms: clusterLobby.publicRooms
      };
    }

    const publicRoom = rooms.get(PUBLIC_ROOM_ID);
    const customPublicRooms = [];
    for (const room of rooms.values()) {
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
      onlineCount: clients.size,
      publicRooms: customPublicRooms
    };
  }

  function broadcastLobbyUpdate(excludeClientId = null) {
    const payload = JSON.stringify(getLobbyState());
    for (const client of clients.values()) {
      if (excludeClientId && client.id === excludeClientId) continue;
      if (!client.roomId && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  async function callPeerWorker(targetWorkerId, targetWorkerUrl, endpointPath, method = 'POST', body = null) {
    if (!targetWorkerUrl || targetWorkerId === nodeConfig.workerId || targetWorkerUrl === nodeConfig.selfWorkerUrl) {
      return handleLocalEdgeInternal(endpointPath, method, body);
    }
    const secret = getPrimarySecret();
    try {
      const res = await signedWorkerFetch(targetWorkerUrl, endpointPath, {
        method,
        body,
        secret,
        senderId: nodeConfig.workerId,
        timeoutMs: 6000
      });
      if (!res.ok && res.status >= 500) {
        errorCount += 1;
        failedConnections += 1;
      }
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      errorCount += 1;
      failedConnections += 1;
      return { ok: false, status: 503, data: { error: err && err.message ? err.message : 'Peer Worker unreachable', code: 'PEER_UNREACHABLE' } };
    }
  }

  async function callCoordinator(endpointPath, method = 'POST', body = null) {
    if (isCoordinator) {
      const parsed = new URL(endpointPath, 'http://local.internal');
      return handleLocalCoordInternal(parsed.pathname, method, body, parsed.searchParams);
    }
    const secret = getPrimarySecret();
    try {
      const res = await signedWorkerFetch(nodeConfig.coordinatorUrl, endpointPath, {
        method,
        body,
        secret,
        senderId: nodeConfig.workerId,
        timeoutMs: 6000
      });
      if (!res.ok && res.status >= 500) {
        errorCount += 1;
        failedConnections += 1;
      }
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      errorCount += 1;
      failedConnections += 1;
      return { ok: false, status: 503, data: { error: err && err.message ? err.message : 'Coordinator unreachable', code: 'COORDINATOR_UNREACHABLE' } };
    }
  }

  function broadcastToRoom(room, payload, excludeClientId = null) {
    const serialized = JSON.stringify(payload);
    const remoteWorkers = new Map();
    for (const p of room.participants.values()) {
      if (excludeClientId && p.id === excludeClientId) continue;
      const localClient = clients.get(p.id);
      if (localClient && localClient.ws.readyState === WebSocket.OPEN) {
        localClient.ws.send(serialized);
      } else if (p.workerId && p.workerId !== nodeConfig.workerId && p.workerUrl && !remoteWorkers.has(p.workerId)) {
        remoteWorkers.set(p.workerId, p.workerUrl);
      }
    }
    if (remoteWorkers.size > 0) {
      const envelope = {
        roomId: room.id,
        event: payload,
        excludeClientId,
        peerRoutes: extractPeerRoutes(room)
      };
      Promise.allSettled(
        Array.from(remoteWorkers.entries()).map(([wId, wUrl]) =>
          callPeerWorker(wId, wUrl, '/internal/room/event', 'POST', envelope)
        )
      ).catch(() => {});
    }
  }

  function isAdminWatchActive(now = Date.now()) {
    return Number.isFinite(adminWatchUntil) && adminWatchUntil > now;
  }

  function setAdminWatchUntil(untilMs) {
    adminWatchUntil = Number.isFinite(Number(untilMs)) ? Math.max(0, Number(untilMs)) : 0;
  }

  function getEdgeTelemetrySnapshot() {
    let lobbyCount = 0;
    let queuedCount = 0;
    let publicRoomLocalCount = 0;
    let randomSessionCount = 0;
    let customClientCount = 0;
    let customPublicClients = 0;
    let customPrivateClients = 0;
    let voiceJoinedCount = 0;
    const randomRoomHashSet = new Set();
    const textSessionHashSet = new Set();

    for (const c of clients.values()) {
      if (c.voiceJoined) voiceJoinedCount += 1;
      if (c.roomId && c.textChatActive) {
        textSessionHashSet.add(hashSessionRef(c.roomId));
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
        randomRoomHashSet.add(hashSessionRef(c.roomId));
        continue;
      }
      if (c.remoteMode === 'custom') {
        customClientCount += 1;
        const rr = remoteRooms.get(c.roomId);
        const access = rr && rr.snapshot && rr.snapshot.access;
        if (access === 'public') customPublicClients += 1;
        else customPrivateClients += 1;
        continue;
      }
      const localRoom = rooms.get(c.roomId);
      if (localRoom && localRoom.mode === 'random') {
        randomSessionCount += 1;
        randomRoomHashSet.add(hashSessionRef(c.roomId));
      } else if (localRoom && localRoom.mode === 'custom') {
        customClientCount += 1;
        if (localRoom.access === 'public') customPublicClients += 1;
        else customPrivateClients += 1;
      } else {
        lobbyCount += 1;
      }
    }

    queuedCount = Math.max(queuedCount, randomQueue.length);

    let publicCustomRoomsCount = 0;
    let privateRoomsCount = 0;
    const localCustomRooms = [];
    for (const room of rooms.values()) {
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

    const now = Date.now();
    return {
      startedAt,
      uptimeMs: Math.max(0, now - startedAt),
      requestsHandled,
      errorCount,
      failedConnections,
      connections: clients.size,
      maxConnections: MAX_CONNECTIONS,
      lobbyCount,
      queuedCount,
      publicRoomLocalCount,
      randomSessionCount,
      activeRandomSessions: randomRoomHashSet.size,
      randomRoomHashes: Array.from(randomRoomHashSet),
      customClientCount,
      customPublicClients,
      customPrivateClients,
      roomsCount: localCustomRooms.length,
      publicCustomRoomsCount,
      privateRoomsCount,
      voiceJoinedCount,
      textConversationsCount: textSessionHashSet.size,
      textSessionHashes: Array.from(textSessionHashSet),
      localCustomRooms
    };
  }

  function scheduleHeartbeat(immediate = false) {
    const watching = isAdminWatchActive();
    if (!isCoordinatedMode() && !watching) return;
    if (immediate) {
      if (heartbeatDebounceTimer) {
        clearTimeout(heartbeatDebounceTimer);
        heartbeatDebounceTimer = null;
      }
      sendHeartbeatNow().catch(() => {});
      return;
    }
    if (heartbeatDebounceTimer) return;
    heartbeatDebounceTimer = setTimeout(() => {
      heartbeatDebounceTimer = null;
      sendHeartbeatNow().catch(() => {});
    }, watching ? 60 : 250);
  }

  async function sendHeartbeatNow() {
    if (httpServer && !httpServer.listening) return;
    const watching = isAdminWatchActive();
    if (!isCoordinatedMode() && !watching) return;
    lastHeartbeatSentAt = Date.now();
    const snap = getEdgeTelemetrySnapshot();
    const res = await callCoordinator('/internal/coord/heartbeat', 'POST', {
      telemetryVersion: 2,
      workerId: nodeConfig.workerId,
      workerUrl: nodeConfig.selfWorkerUrl,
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
      quotaWarning: false,
      customRooms: snap.localCustomRooms
    }).catch(() => ({ ok: false }));
    if (res.ok && res.data) {
      if (res.data.lobby) {
        clusterLobby = res.data.lobby;
      }
      if (typeof res.data.adminWatchUntil === 'number') {
        setAdminWatchUntil(res.data.adminWatchUntil);
      }
    }
  }

  function removeFromRandomQueue(clientId, notify = false) {
    const idx = randomQueue.indexOf(clientId);
    const client = clients.get(clientId);
    let removed = false;
    if (idx !== -1) {
      randomQueue.splice(idx, 1);
      removed = true;
    }
    const wasCoordinated = Boolean(client && client.inRandomQueue && isCoordinatedMode());
    if (client) {
      if (client.inRandomQueue) {
        client.inRandomQueue = false;
        removed = true;
      }
      if (notify && removed) {
        send(client.ws, { type: 'random:cancelled' });
      }
    }
    if (wasCoordinated) {
      callCoordinator('/internal/coord/match/remove', 'POST', { clientId }).catch(() => {});
    }
    if (removed) {
      scheduleHeartbeat();
    }
    return removed;
  }

  function hasOtherLocalInRoom(roomId, excludeId) {
    for (const c of clients.values()) {
      if (c.id !== excludeId && c.roomId === roomId) return true;
    }
    return false;
  }

  async function leaveCurrentRoom(client, reason = 'left') {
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

    if (remoteMode === 'public-lounge') {
      if (!hasOtherLocalInRoom(roomId, client.id)) remoteRooms.delete(roomId);
      await callCoordinator('/internal/coord/public-room/leave', 'POST', { clientId: client.id, reason });
      await sendHeartbeatNow();
      return true;
    }

    if (remoteMode === 'custom' && homeWorkerUrl) {
      if (!hasOtherLocalInRoom(roomId, client.id)) remoteRooms.delete(roomId);
      await callPeerWorker(homeWorkerId, homeWorkerUrl, '/internal/room/action', 'POST', {
        roomId,
        actorId: client.id,
        action: 'leave',
        reason
      });
      await sendHeartbeatNow();
      return true;
    }

    if (remoteMode === 'random') {
      const rr = remoteRooms.get(roomId);
      remoteRooms.delete(roomId);
      let resolvedPartnerKey = randomPartnerKey;
      if (rr && rr.peerRoutes) {
        for (const [peerId, route] of Object.entries(rr.peerRoutes)) {
          if (peerId === client.id) continue;
          if (!resolvedPartnerKey && route && route.participantKey) {
            resolvedPartnerKey = sanitizeParticipantKey(route.participantKey);
          }
          if (!route || !route.workerUrl) continue;
          await callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
            roomId,
            toId: peerId,
            fromId: client.id,
            markPartnerDisconnected: true,
            events: [
              { type: 'peer:left', roomId, peerId: client.id, username: client.username || DEFAULT_RANDOM_USERNAME, participantCount: 1, reason },
              { type: 'random:partner-left', roomId, peerId: client.id, username: client.username || DEFAULT_RANDOM_USERNAME, reason }
            ]
          });
        }
      }
      if (client.participantKey && resolvedPartnerKey) {
        await recordRandomPairCooldown(client.participantKey, resolvedPartnerKey, reason);
      }
      await sendHeartbeatNow();
      return true;
    }

    const room = rooms.get(roomId);
    if (!room) {
      if (client.participantKey && randomPartnerKey) {
        await recordRandomPairCooldown(client.participantKey, randomPartnerKey, reason);
      }
      return false;
    }
    const participant = room.participants.get(client.id);
    if (!participant) {
      if (room.mode === 'random' && client.participantKey && randomPartnerKey) {
        await recordRandomPairCooldown(client.participantKey, randomPartnerKey, reason);
      }
      return false;
    }

    let resolvedPartnerKey = randomPartnerKey;
    if (room.mode === 'random' && !resolvedPartnerKey) {
      for (const [pid, p] of room.participants.entries()) {
        if (pid === client.id) continue;
        const pClient = clients.get(pid);
        const candidateKey = sanitizeParticipantKey((pClient && pClient.participantKey) || p.participantKey || '');
        if (candidateKey) {
          resolvedPartnerKey = candidateKey;
          break;
        }
      }
    }

    room.participants.delete(client.id);
    broadcastToRoom(room, {
      type: 'peer:left',
      roomId: room.id,
      peerId: client.id,
      username: participant.username,
      participantCount: room.participants.size,
      reason
    });

    if (room.mode === 'random' && room.participants.size > 0) {
      room.partnerDisconnected = true;
      broadcastToRoom(room, {
        type: 'random:partner-left',
        roomId: room.id,
        peerId: client.id,
        username: participant.username,
        reason
      });
    }

    if (room.mode === 'random' && client.participantKey && resolvedPartnerKey) {
      await recordRandomPairCooldown(client.participantKey, resolvedPartnerKey, reason);
    }

    if (room.mode === 'custom' && room.creatorId === client.id && room.participants.size > 0) {
      const nextHost = room.participants.values().next().value;
      if (nextHost) {
        room.creatorId = nextHost.id;
        broadcastToRoom(room, {
          type: 'room:host-changed',
          roomId: room.id,
          creatorId: nextHost.id,
          creatorName: nextHost.username
        });
      }
    }

    if (!room.permanent && room.participants.size === 0) {
      rooms.delete(room.id);
      if (isCoordinatedMode() && room.mode === 'custom') {
        await callCoordinator('/internal/coord/rooms/delete', 'POST', { roomId: room.id });
      }
    } else if (isCoordinatedMode() && room.mode === 'custom') {
      const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
      await callCoordinator('/internal/coord/rooms/upsert', 'POST', {
        roomId: room.id,
        name: room.name,
        topic: room.topic,
        mode: room.mode,
        access: room.access,
        hostName: creator ? creator.username : 'Member',
        participantCount: room.participants.size,
        workerId: nodeConfig.workerId,
        workerUrl: nodeConfig.selfWorkerUrl,
        createdAt: room.createdAt
      });
    }

    broadcastLobbyUpdate();
    await sendHeartbeatNow();
    return true;
  }

  async function joinRoom(client, room) {
    if (!client.username) {
      sendError(client, 'Enter a username before joining a room.', 'USERNAME_REQUIRED');
      return false;
    }
    if (room.kickedIds.has(client.id)) {
      sendError(client, 'You were removed from this room by the host.', 'ROOM_BANNED');
      return false;
    }
    if (room.participants.size >= MAX_ROOM_PARTICIPANTS) {
      sendError(client, 'This room is currently full.', 'ROOM_FULL');
      return false;
    }

    removeFromRandomQueue(client.id, false);
    if (client.roomId && client.roomId !== room.id) {
      await leaveCurrentRoom(client, 'switched');
    }

    if (room.id === PUBLIC_ROOM_ID && isCoordinatedMode()) {
      const res = await callCoordinator('/internal/coord/public-room/join', 'POST', {
        participant: {
          id: client.id,
          username: client.username,
          workerId: nodeConfig.workerId,
          workerUrl: nodeConfig.selfWorkerUrl,
          joinedAt: Date.now()
        }
      });
      if (!res.ok || !res.data || !res.data.ok) {
        sendError(client, (res.data && res.data.error) || 'Public Lounge unavailable.', (res.data && res.data.code) || 'ROOM_FULL');
        return false;
      }
      const snap = res.data.room;
      client.roomId = PUBLIC_ROOM_ID;
      client.remoteMode = 'public-lounge';
      client.homeWorkerId = 'coord:room:public-lounge';
      client.homeWorkerUrl = nodeConfig.coordinatorUrl;
      client.voiceJoined = false;
      client.micActive = false;
      client.muted = true;
      client.hostMuted = false;
      client.speaking = false;
      client.textChatActive = false;
      client.joinedAt = Date.now();
      remoteRooms.set(PUBLIC_ROOM_ID, {
        roomId: PUBLIC_ROOM_ID,
        mode: 'public',
        homeWorkerId: 'coord:room:public-lounge',
        homeWorkerUrl: nodeConfig.coordinatorUrl,
        snapshot: stripSnapshot(snap, client.id),
        peerRoutes: snap.peerRoutes || {}
      });
      send(client.ws, { type: 'room:joined', room: stripSnapshot(snap, client.id) });
      await sendHeartbeatNow();
      return true;
    }

    if (room.participants.has(client.id)) {
      send(client.ws, { type: 'room:joined', room: serializeRoomSnapshot(room, client.id) });
      return true;
    }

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
    client.joinedAt = Date.now();

    const participant = buildParticipantFromClient(client);
    room.participants.set(client.id, participant);

    if (isCoordinatedMode() && room.mode === 'custom') {
      const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
      await callCoordinator('/internal/coord/rooms/upsert', 'POST', {
        roomId: room.id,
        name: room.name,
        topic: room.topic,
        mode: room.mode,
        access: room.access,
        hostName: creator ? creator.username : 'Member',
        participantCount: room.participants.size,
        workerId: nodeConfig.workerId,
        workerUrl: nodeConfig.selfWorkerUrl,
        createdAt: room.createdAt
      });
    }

    send(client.ws, { type: 'room:joined', room: serializeRoomSnapshot(room, client.id) });
    broadcastToRoom(room, {
      type: 'peer:joined',
      roomId: room.id,
      participant: serializeParticipant(participant),
      participantCount: room.participants.size
    }, client.id);

    broadcastLobbyUpdate();
    await sendHeartbeatNow();
    return true;
  }

  async function joinRemoteCustomRoom(client, roomId) {
    const resolved = await callCoordinator(`/internal/coord/rooms/resolve?roomId=${encodeURIComponent(roomId)}`, 'GET');
    if (!resolved.ok || !resolved.data || !resolved.data.found || !resolved.data.workerUrl) {
      sendError(client, 'That room does not exist or has already closed.', 'ROOM_NOT_FOUND');
      return false;
    }

    const { workerId: homeWorkerId, workerUrl: homeWorkerUrl } = resolved.data;
    if (homeWorkerId === nodeConfig.workerId && rooms.has(roomId)) {
      return joinRoom(client, rooms.get(roomId));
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
      workerId: nodeConfig.workerId,
      workerUrl: nodeConfig.selfWorkerUrl
    };

    const res = await callPeerWorker(homeWorkerId, homeWorkerUrl, '/internal/room/join', 'POST', { roomId, participant });
    if (!res.ok || !res.data || !res.data.ok) {
      sendError(client, (res.data && res.data.error) || 'Unable to join room.', (res.data && res.data.code) || 'ROOM_NOT_FOUND');
      return false;
    }

    removeFromRandomQueue(client.id, false);
    if (client.roomId && client.roomId !== roomId) {
      await leaveCurrentRoom(client, 'switched');
    }

    const snap = res.data.room;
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

    remoteRooms.set(roomId, {
      roomId,
      mode: 'custom',
      homeWorkerId,
      homeWorkerUrl,
      snapshot: stripSnapshot(snap, client.id),
      peerRoutes: snap.peerRoutes || {}
    });

    send(client.ws, { type: 'room:joined', room: stripSnapshot(snap, client.id) });
    await sendHeartbeatNow();
    return true;
  }

  function tryMatchRandomPairLocal() {
    const now = Date.now();
    pruneCooldownMap(localRandomCooldowns, now);

    for (let i = randomQueue.length - 1; i >= 0; i--) {
      const id = randomQueue[i];
      const c = clients.get(id);
      if (!c || c.ws.readyState !== WebSocket.OPEN || c.roomId) {
        randomQueue.splice(i, 1);
        if (c) c.inRandomQueue = false;
      }
    }

    let i = 0;
    while (i < randomQueue.length - 1) {
      const idA = randomQueue[i];
      const clientA = clients.get(idA);
      if (!clientA || clientA.ws.readyState !== WebSocket.OPEN || clientA.roomId) {
        randomQueue.splice(i, 1);
        continue;
      }

      const blockedForA = clientA.participantKey
        ? getBlockedKeysFromMap(localRandomCooldowns, clientA.participantKey, now)
        : new Set();

      let matchIdx = -1;
      let clientB = null;
      for (let j = i + 1; j < randomQueue.length; j++) {
        const idB = randomQueue[j];
        if (!idB || idB === idA) continue;
        const candidateB = clients.get(idB);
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

      randomQueue.splice(matchIdx, 1);
      randomQueue.splice(i, 1);
      clientA.inRandomQueue = false;
      clientB.inRandomQueue = false;
      clientA.randomPartnerKey = clientB.participantKey || null;
      clientB.randomPartnerKey = clientA.participantKey || null;

      const roomId = `rc-${crypto.randomBytes(6).toString('hex')}`;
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
      rooms.set(roomId, room);

      for (const c of [clientA, clientB]) {
        c.roomId = roomId;
        c.remoteMode = null;
        c.voiceJoined = false;
        c.micActive = false;
        c.muted = true;
        c.hostMuted = false;
        c.speaking = false;
        c.textChatActive = false;
        c.joinedAt = now;
        room.participants.set(c.id, buildParticipantFromClient(c, DEFAULT_RANDOM_USERNAME));
      }

      send(clientA.ws, { type: 'random:matched', room: serializeRoomSnapshot(room, clientA.id) });
      send(clientB.ws, { type: 'random:matched', room: serializeRoomSnapshot(room, clientB.id) });
    }

    broadcastLobbyUpdate();
    scheduleHeartbeat();
  }

  async function handleRandomJoin(client, options = {}) {
    if (options && options.hasExplicitUsernameInput) {
      const rawCandidate = String(options.username ?? '').trim();
      if (!rawCandidate) {
        if (client.username) {
          client.username = null;
          send(client.ws, { type: 'username:accepted', clientId: client.id, username: '' });
        }
      } else {
        const cleaned = sanitizeUsername(rawCandidate);
        if (cleaned && cleaned !== client.username) {
          client.username = cleaned;
          send(client.ws, { type: 'username:accepted', clientId: client.id, username: cleaned });
        }
      }
    }

    const effectiveUsername = client.username || DEFAULT_RANDOM_USERNAME;
    const effectiveCountry = client.country || UNKNOWN_COUNTRY_LABEL;

    if (client.roomId) {
      await leaveCurrentRoom(client, 'requeued');
    }

    if (isCoordinatedMode()) {
      client.inRandomQueue = true;
      send(client.ws, { type: 'random:queued' });
      const res = await callCoordinator('/internal/coord/match/enqueue', 'POST', {
        clientId: client.id,
        participantKey: client.participantKey,
        username: effectiveUsername,
        country: effectiveCountry,
        workerId: nodeConfig.workerId,
        workerUrl: nodeConfig.selfWorkerUrl
      });
      if (res.ok && res.data && res.data.matched && res.data.roomSnapshot) {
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

        if (client.ws.readyState !== WebSocket.OPEN || !client.inRandomQueue) {
          if (client.participantKey && partnerKey) {
            await recordRandomPairCooldown(client.participantKey, partnerKey, 'disconnected');
          }
          for (const [peerId, route] of Object.entries(peerRoutes)) {
            if (peerId !== client.id && route && route.workerUrl) {
              await callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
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

        const allSameWorker = partnerIds.every((id) => peerRoutes[id].workerId === nodeConfig.workerId);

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

        if (allSameWorker && rooms.has(snap.id)) {
          client.remoteMode = null;
          client.homeWorkerId = null;
          client.homeWorkerUrl = null;
        } else {
          client.remoteMode = 'random';
          client.homeWorkerId = 'random-peer';
          client.homeWorkerUrl = '';
          remoteRooms.set(snap.id, {
            roomId: snap.id,
            mode: 'random',
            homeWorkerId: 'random-peer',
            homeWorkerUrl: '',
            snapshot: stripSnapshot(snap, client.id),
            peerRoutes
          });
        }

        send(client.ws, { type: 'random:matched', room: stripSnapshot(snap, client.id) });
        await sendHeartbeatNow();
      } else {
        scheduleHeartbeat();
      }
      return;
    }

    if (!randomQueue.includes(client.id)) {
      randomQueue.push(client.id);
    }
    client.inRandomQueue = true;
    send(client.ws, { type: 'random:queued' });
    tryMatchRandomPairLocal();
    scheduleHeartbeat();
  }

  async function relayRtcToPeer(client, targetId, payload) {
    const roomId = client.roomId;
    if (!roomId) return;

    const localTarget = clients.get(targetId);
    if (localTarget && localTarget.roomId === roomId) {
      send(localTarget.ws, payload);
      return;
    }

    let route = null;
    const localRoom = rooms.get(roomId);
    if (localRoom && localRoom.participants.has(targetId)) {
      const rp = localRoom.participants.get(targetId);
      if (rp.workerId && rp.workerUrl) {
        route = { workerId: rp.workerId, workerUrl: rp.workerUrl };
      }
    }
    if (!route) {
      const rr = remoteRooms.get(roomId);
      if (rr && rr.peerRoutes && rr.peerRoutes[targetId]) {
        route = rr.peerRoutes[targetId];
      }
    }
    if (!route || !route.workerUrl) return;

    await callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
      roomId,
      toId: targetId,
      fromId: client.id,
      events: [payload]
    });
  }

  async function applyHostMute(room, actorName, targetId, shouldMute) {
    const targetParticipant = room.participants.get(targetId);
    if (!targetParticipant) return false;
    targetParticipant.hostMuted = shouldMute;
    if (shouldMute) {
      targetParticipant.muted = true;
      targetParticipant.speaking = false;
    }
    const mutePayload = { type: 'moderation:muted', roomId: room.id, muted: shouldMute, by: actorName };
    const targetClient = clients.get(targetId);
    if (targetClient) {
      targetClient.hostMuted = shouldMute;
      if (shouldMute) {
        targetClient.muted = true;
        targetClient.speaking = false;
      }
      send(targetClient.ws, mutePayload);
    } else if (targetParticipant.workerUrl) {
      await callPeerWorker(targetParticipant.workerId, targetParticipant.workerUrl, '/internal/relay', 'POST', {
        roomId: room.id,
        toId: targetId,
        hostMuted: shouldMute,
        events: [mutePayload]
      });
    }
    broadcastToRoom(room, {
      type: 'participant:updated',
      roomId: room.id,
      moderatedBy: actorName,
      participant: serializeParticipant(targetParticipant)
    });
    return true;
  }

  async function applyHostKick(room, actorName, targetId) {
    const targetParticipant = room.participants.get(targetId);
    if (!targetParticipant) return false;
    room.kickedIds.add(targetId);
    const kickedPayload = { type: 'moderation:kicked', roomId: room.id, roomName: room.name, by: actorName };
    const targetClient = clients.get(targetId);
    if (targetClient) {
      await leaveCurrentRoom(targetClient, 'kicked');
      send(targetClient.ws, kickedPayload);
      return true;
    }
    room.participants.delete(targetId);
    if (targetParticipant.workerUrl) {
      await callPeerWorker(targetParticipant.workerId, targetParticipant.workerUrl, '/internal/relay', 'POST', {
        roomId: room.id,
        toId: targetId,
        forceLeaveRoomId: room.id,
        events: [kickedPayload]
      });
    }
    broadcastToRoom(room, {
      type: 'peer:left',
      roomId: room.id,
      peerId: targetId,
      username: targetParticipant.username,
      participantCount: room.participants.size,
      reason: 'kicked'
    });
    if (isCoordinatedMode()) {
      const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
      await callCoordinator('/internal/coord/rooms/upsert', 'POST', {
        roomId: room.id,
        name: room.name,
        topic: room.topic,
        mode: room.mode,
        access: room.access,
        hostName: creator ? creator.username : 'Member',
        participantCount: room.participants.size,
        workerId: nodeConfig.workerId,
        workerUrl: nodeConfig.selfWorkerUrl,
        createdAt: room.createdAt
      });
    }
    return true;
  }

  async function applyHostClose(room, actorName) {
    const remoteWorkers = new Map();
    for (const p of room.participants.values()) {
      if (p.workerId && p.workerId !== nodeConfig.workerId && p.workerUrl && !remoteWorkers.has(p.workerId)) {
        remoteWorkers.set(p.workerId, p.workerUrl);
      }
    }
    for (const memberId of Array.from(room.participants.keys())) {
      const memberClient = clients.get(memberId);
      if (memberClient) {
        memberClient.roomId = null;
        memberClient.remoteMode = null;
        memberClient.voiceJoined = false;
        memberClient.micActive = false;
        memberClient.muted = true;
        memberClient.hostMuted = false;
        memberClient.speaking = false;
        memberClient.textChatActive = false;
        send(memberClient.ws, { type: 'room:closed', roomId: room.id, roomName: room.name, by: actorName });
      }
    }
    if (remoteWorkers.size > 0) {
      await Promise.allSettled(
        Array.from(remoteWorkers.entries()).map(([wId, wUrl]) =>
          callPeerWorker(wId, wUrl, '/internal/room/event', 'POST', {
            roomId: room.id,
            closeRoom: true,
            event: { type: 'room:closed', roomId: room.id, roomName: room.name, by: actorName }
          })
        )
      );
    }
    room.participants.clear();
    rooms.delete(room.id);
    if (isCoordinatedMode()) {
      await callCoordinator('/internal/coord/rooms/delete', 'POST', { roomId: room.id });
    }
    broadcastLobbyUpdate();
    await sendHeartbeatNow();
  }

  async function handleMessage(client, rawData) {
    let msg;
    try {
      const str = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      msg = JSON.parse(str);
    } catch {
      sendError(client, 'Invalid message format.');
      return;
    }

    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      sendError(client, 'Invalid event payload.');
      return;
    }

    requestsHandled += 1;

    if (isCoordinatedMode() && Date.now() - lastHeartbeatSentAt > edgeHeartbeatIntervalMs) {
      sendHeartbeatNow().catch(() => {});
    }

    switch (msg.type) {
      case 'ping': {
        send(client.ws, { type: 'pong', ts: Date.now() });
        return;
      }

      case 'set-username': {
        const rawInput = String(msg.username ?? '').trim();
        if (!rawInput && !client.roomId) {
          client.username = null;
          send(client.ws, { type: 'username:accepted', clientId: client.id, username: '' });
          broadcastLobbyUpdate();
          return;
        }
        const username = sanitizeUsername(msg.username);
        if (!username) {
          sendError(client, 'Username must be 2 to 24 characters using letters, numbers, spaces, dots, hyphens, or underscores.');
          return;
        }
        const previous = client.username;
        client.username = username;

        if (client.roomId) {
          if (client.remoteMode === 'public-lounge') {
            await callCoordinator('/internal/coord/public-room/action', 'POST', {
              clientId: client.id,
              action: 'set-username',
              username,
              previousUsername: previous && previous !== username ? previous : null
            });
          } else if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
            await callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
              roomId: client.roomId,
              actorId: client.id,
              action: 'set-username',
              username,
              previousUsername: previous && previous !== username ? previous : null
            });
          } else if (client.remoteMode === 'random') {
            const rr = remoteRooms.get(client.roomId);
            const evt = {
              type: 'participant:updated',
              roomId: client.roomId,
              previousUsername: previous && previous !== username ? previous : null,
              participant: serializeParticipant(buildParticipantFromClient(client))
            };
            send(client.ws, evt);
            if (rr && rr.peerRoutes) {
              for (const [peerId, route] of Object.entries(rr.peerRoutes)) {
                if (peerId !== client.id && route && route.workerUrl) {
                  await callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
                    roomId: client.roomId,
                    toId: peerId,
                    fromId: client.id,
                    events: [evt]
                  });
                }
              }
            }
          } else {
            const room = rooms.get(client.roomId);
            if (room && room.participants.has(client.id)) {
              const p = room.participants.get(client.id);
              p.username = username;
              broadcastToRoom(room, {
                type: 'participant:updated',
                roomId: room.id,
                previousUsername: previous && previous !== username ? previous : null,
                participant: serializeParticipant(p)
              });
            }
          }
        }

        send(client.ws, { type: 'username:accepted', clientId: client.id, username });
        broadcastLobbyUpdate();
        return;
      }

      case 'room:join': {
        const roomId = sanitizeRoomId(msg.roomId);
        if (!roomId) {
          sendError(client, 'Invalid room code.');
          return;
        }
        if (roomId === PUBLIC_ROOM_ID && isCoordinatedMode()) {
          await joinRoom(client, rooms.get(PUBLIC_ROOM_ID));
          return;
        }
        const room = rooms.get(roomId);
        if (room) {
          if (room.mode === 'random') {
            sendError(client, 'Random Connect sessions cannot be joined directly.', 'FORBIDDEN');
            return;
          }
          await joinRoom(client, room);
          return;
        }
        if (isCoordinatedMode()) {
          if (!client.username) {
            sendError(client, 'Enter a username before joining a room.', 'USERNAME_REQUIRED');
            return;
          }
          await joinRemoteCustomRoom(client, roomId);
          return;
        }
        sendError(client, 'That room does not exist or has already closed.', 'ROOM_NOT_FOUND');
        return;
      }

      case 'room:leave': {
        removeFromRandomQueue(client.id, false);
        const left = await leaveCurrentRoom(client, 'left');
        send(client.ws, { type: 'room:left', left, lobby: getLobbyState() });
        broadcastLobbyUpdate();
        return;
      }

      case 'room:create': {
        if (!client.username) {
          sendError(client, 'Enter a username before creating a room.', 'USERNAME_REQUIRED');
          return;
        }
        if (!checkSlidingRateLimit(client.createRoomTimestamps, 5, 60000)) {
          sendError(client, 'You are creating rooms too quickly. Wait a minute and try again.', 'RATE_LIMIT');
          return;
        }
        const name = sanitizeRoomName(msg.name);
        if (!name) {
          sendError(client, 'Room name must be between 3 and 48 characters.');
          return;
        }
        const access = msg.access === 'private' ? 'private' : msg.access === 'public' ? 'public' : null;
        if (!access) {
          sendError(client, 'Room access must be public or private.');
          return;
        }
        const topic = sanitizeTopic(msg.topic);
        const prefix = access === 'private' ? 'priv' : 'room';
        const roomId = `${prefix}-${crypto.randomBytes(access === 'private' ? 6 : 4).toString('hex')}`;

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
        rooms.set(roomId, room);
        await joinRoom(client, room);
        return;
      }

      case 'random:join': {
        await handleRandomJoin(client, {
          username: msg.username,
          hasExplicitUsernameInput: Boolean(msg.hasExplicitUsernameInput)
        });
        return;
      }

      case 'random:cancel': {
        removeFromRandomQueue(client.id, true);
        broadcastLobbyUpdate();
        return;
      }

      case 'random:next': {
        await handleRandomJoin(client, {
          username: msg.username,
          hasExplicitUsernameInput: Boolean(msg.hasExplicitUsernameInput)
        });
        return;
      }

      case 'voice:state': {
        if (!client.roomId) return;
        const patch = {};
        if (typeof msg.voiceJoined === 'boolean') {
          client.voiceJoined = msg.voiceJoined;
          patch.voiceJoined = msg.voiceJoined;
        }
        if (typeof msg.micActive === 'boolean') {
          client.micActive = msg.micActive;
          patch.micActive = msg.micActive;
        }
        if (typeof msg.muted === 'boolean') {
          client.muted = client.hostMuted ? true : msg.muted;
          patch.muted = client.muted;
        }
        if (typeof msg.speaking === 'boolean') {
          client.speaking = (!client.muted && !client.hostMuted && client.micActive) ? msg.speaking : false;
          patch.speaking = client.speaking;
        }

        if (client.remoteMode === 'public-lounge') {
          await callCoordinator('/internal/coord/public-room/action', 'POST', {
            clientId: client.id,
            action: 'voice:state',
            ...patch
          });
          if (patch.voiceJoined !== undefined) scheduleHeartbeat();
          return;
        }
        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          await callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'voice:state',
            ...patch
          });
          if (patch.voiceJoined !== undefined) scheduleHeartbeat();
          return;
        }
        if (client.remoteMode === 'random') {
          const rr = remoteRooms.get(client.roomId);
          const evt = {
            type: 'participant:updated',
            roomId: client.roomId,
            participant: serializeParticipant(buildParticipantFromClient(client))
          };
          send(client.ws, evt);
          if (rr && rr.peerRoutes) {
            for (const [peerId, route] of Object.entries(rr.peerRoutes)) {
              if (peerId !== client.id && route && route.workerUrl) {
                await callPeerWorker(route.workerId, route.workerUrl, '/internal/relay', 'POST', {
                  roomId: client.roomId,
                  toId: peerId,
                  fromId: client.id,
                  events: [evt]
                });
              }
            }
          }
          if (patch.voiceJoined !== undefined) scheduleHeartbeat();
          return;
        }

        const room = rooms.get(client.roomId);
        if (!room) return;
        const p = room.participants.get(client.id);
        if (!p) return;
        p.voiceJoined = client.voiceJoined;
        p.micActive = client.micActive;
        p.muted = client.muted;
        p.speaking = client.speaking;
        broadcastToRoom(room, { type: 'participant:updated', roomId: room.id, participant: serializeParticipant(p) });
        if (patch.voiceJoined !== undefined) scheduleHeartbeat();
        return;
      }

      case 'chat:active': {
        if (!client.roomId) return;
        const active = msg.active !== false;
        if (Boolean(client.textChatActive) !== active) {
          client.textChatActive = active;
          scheduleHeartbeat();
        }
        return;
      }

      case 'host:mute': {
        if (!client.roomId) return;
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        if (!targetId || targetId === client.id) return;
        const shouldMute = msg.muted !== false;
        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          const res = await callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'host:mute',
            targetId,
            muted: shouldMute
          });
          if (!res.ok && res.data && res.data.error) sendError(client, res.data.error, res.data.code || 'FORBIDDEN');
          return;
        }
        const room = rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          sendError(client, 'Only the room creator can mute participants.', 'FORBIDDEN');
          return;
        }
        await applyHostMute(room, client.username, targetId, shouldMute);
        return;
      }

      case 'host:kick': {
        if (!client.roomId) return;
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        if (!targetId || targetId === client.id) return;
        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          const res = await callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'host:kick',
            targetId
          });
          if (!res.ok && res.data && res.data.error) sendError(client, res.data.error, res.data.code || 'FORBIDDEN');
          return;
        }
        const room = rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          sendError(client, 'Only the room creator can remove participants.', 'FORBIDDEN');
          return;
        }
        await applyHostKick(room, client.username, targetId);
        return;
      }

      case 'host:close': {
        if (!client.roomId) return;
        if (client.remoteMode === 'custom' && client.homeWorkerUrl) {
          const res = await callPeerWorker(client.homeWorkerId, client.homeWorkerUrl, '/internal/room/action', 'POST', {
            roomId: client.roomId,
            actorId: client.id,
            action: 'host:close'
          });
          if (!res.ok && res.data && res.data.error) sendError(client, res.data.error, res.data.code || 'FORBIDDEN');
          return;
        }
        const room = rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          sendError(client, 'Only the room creator can close this room.', 'FORBIDDEN');
          return;
        }
        await applyHostClose(room, client.username);
        return;
      }

      case 'rtc:offer':
      case 'rtc:answer':
      case 'rtc:ice-candidate': {
        if (!client.roomId) return;
        if (!checkSlidingRateLimit(client.signalTimestamps, 240, 10000)) {
          sendError(client, 'Voice signaling rate limit reached briefly; retrying.', 'RTC_RATE_LIMIT');
          return;
        }
        const targetId = typeof msg.toId === 'string' ? msg.toId : '';
        if (!targetId || targetId === client.id) return;

        const localRoom = !client.remoteMode ? rooms.get(client.roomId) : null;
        const remoteRoom = client.remoteMode ? remoteRooms.get(client.roomId) : null;
        if (localRoom && (!localRoom.participants.has(client.id) || !localRoom.participants.has(targetId))) return;
        if (remoteRoom && (!remoteRoom.peerRoutes || !remoteRoom.peerRoutes[targetId])) return;
        if (!localRoom && !remoteRoom) return;

        if (msg.type === 'rtc:ice-candidate') {
          if (!msg.candidate || typeof msg.candidate !== 'object') return;
          const candStr = typeof msg.candidate.candidate === 'string' ? msg.candidate.candidate.slice(0, 2048) : '';
          await relayRtcToPeer(client, targetId, {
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
            sendError(client, 'Malformed voice session description payload.', 'RTC_INVALID_SDP');
            return;
          }
          if (msg.sdp.type !== 'offer' && msg.sdp.type !== 'answer' && msg.sdp.type !== 'pranswer' && msg.sdp.type !== 'rollback') {
            sendError(client, 'Unsupported voice session description type.', 'RTC_INVALID_SDP');
            return;
          }
          if (msg.sdp.sdp.length > 32000) {
            sendError(client, 'Voice SDP payload exceeded size limit.', 'RTC_SDP_TOO_LARGE');
            return;
          }
          await relayRtcToPeer(client, targetId, {
            type: msg.type,
            roomId: client.roomId,
            fromId: client.id,
            sdp: { type: msg.sdp.type, sdp: msg.sdp.sdp }
          });
        }
        return;
      }

      default:
        sendError(client, 'Unsupported action.');
    }
  }

  // ==================== LOCAL EDGE & COORDINATOR INTERNAL HANDLERS ====================

  async function handleLocalEdgeInternal(pathname, method, body) {
    if (pathname === '/internal/admin-watch') {
      const until = body && typeof body.until === 'number' ? body.until : (body && body.active ? Date.now() + 120000 : 0);
      setAdminWatchUntil(until);
      if (isAdminWatchActive()) {
        scheduleHeartbeat(true);
      }
      return { ok: true, status: 200, data: { ok: true, adminWatchUntil } };
    }

    if (pathname === '/internal/health') {
      const snap = getEdgeTelemetrySnapshot();
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          telemetryVersion: 2,
          workerId: nodeConfig.workerId,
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
          storageQuotaExceeded: false,
          ts: Date.now()
        }
      };
    }

    if (pathname === '/internal/verify') {
      if (!body || typeof body.challenge !== 'string' || !body.challenge) {
        return { ok: false, status: 400, data: { error: 'Challenge required', code: 'BAD_REQUEST' } };
      }
      if (typeof body.clusterTransportSecret === 'string' && body.clusterTransportSecret.trim().length >= 32) {
        registeredWorkerSecret = body.clusterTransportSecret.trim();
      }
      if (typeof body.clusterParticipantKey === 'string' && body.clusterParticipantKey.trim().length >= 32) {
        registeredParticipantKey = body.clusterParticipantKey.trim();
      }
      if (isValidEcdsaPublicKeyJwk(body.coordPublicKeyJwk)) {
        registeredCoordPubKeyJwk = body.coordPublicKeyJwk;
      }

      if (body.workerId) nodeConfig.workerId = body.workerId;
      if (typeof body.coordinatorUrl === 'string') nodeConfig.coordinatorUrl = body.coordinatorUrl;
      if (typeof body.selfWorkerUrl === 'string') nodeConfig.selfWorkerUrl = body.selfWorkerUrl;
      nodeConfig.clusterActive = body.clusterActive !== false;

      const workerKeys = await ensureWorkerKeyPair();
      const secret = getPrimarySecret();
      const proof = secret
        ? await hmacSha256Hex(secret, `${body.challenge}:${nodeConfig.selfWorkerUrl}:${nodeConfig.workerId}`)
        : '';
      const pairNonceStr = typeof body.pairNonce === 'string' ? body.pairNonce : '';
      const workerProofSig = await signEcdsaPayload(
        workerKeys.privateKeyJwk,
        `${body.challenge}:${nodeConfig.selfWorkerUrl}:${nodeConfig.workerId}:${pairNonceStr}`
      );

      if (nodeConfig.clusterActive) {
        sendHeartbeatNow().catch(() => {});
      }

      const snap = getEdgeTelemetrySnapshot();
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          challengeEcho: body.challenge,
          proof,
          workerPublicKeyJwk: workerKeys.publicKeyJwk,
          workerProofSig,
          workerId: nodeConfig.workerId,
          health: {
            telemetryVersion: 2,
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
            storageQuotaExceeded: false
          }
        }
      };
    }

    if (pathname === '/internal/unpair') {
      nodeConfig.coordinatorUrl = '';
      nodeConfig.clusterActive = false;
      registeredWorkerSecret = '';
      registeredParticipantKey = '';
      registeredCoordPubKeyJwk = null;
      return { ok: true, status: 200, data: { ok: true } };
    }

    if (pathname === '/internal/lobby/push') {
      if (body && body.lobby) {
        clusterLobby = body.lobby;
        broadcastLobbyUpdate();
      }
      return { ok: true, status: 200, data: { ok: true } };
    }

    if (pathname === '/internal/random/reserve') {
      const targetId = body && body.targetClientId;
      const roomId = body && body.roomId;
      const partner = body && body.partner;
      const client = targetId ? clients.get(targetId) : null;
      if (!client || client.ws.readyState !== WebSocket.OPEN || client.roomId || !client.inRandomQueue) {
        return { ok: true, status: 200, data: { ok: false, reason: 'GONE' } };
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
          workerId: nodeConfig.workerId,
          workerUrl: nodeConfig.selfWorkerUrl,
          ...(client.participantKey ? { participantKey: client.participantKey } : {})
        },
        [partner.id]: {
          workerId: partner.workerId,
          workerUrl: partner.workerUrl,
          ...(partnerKey ? { participantKey: partnerKey } : {})
        }
      };
      const selfPart = buildParticipantFromClient(client, DEFAULT_RANDOM_USERNAME);
      const partnerPart = {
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
      if (partner.workerId === nodeConfig.workerId && clients.has(partner.id)) {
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
          participants: new Map([[client.id, selfPart], [partner.id, partnerPart]]),
          kickedIds: new Set()
        };
        rooms.set(roomId, room);
        client.remoteMode = null;
        fullSnapshot = serializeRoomSnapshot(room, client.id, true);
      } else {
        client.remoteMode = 'random';
        client.homeWorkerId = 'random-peer';
        client.homeWorkerUrl = '';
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
          participants: [selfPart, partnerPart],
          partnerDisconnected: false,
          peerRoutes
        };
        remoteRooms.set(roomId, {
          roomId,
          mode: 'random',
          homeWorkerId: 'random-peer',
          homeWorkerUrl: '',
          snapshot: stripSnapshot(fullSnapshot, client.id),
          peerRoutes
        });
      }

      send(client.ws, { type: 'random:matched', room: stripSnapshot(fullSnapshot, client.id) });
      scheduleHeartbeat(isAdminWatchActive());
      return { ok: true, status: 200, data: { ok: true, participant: selfPart, roomSnapshot: fullSnapshot } };
    }

    if (pathname === '/internal/room/join') {
      const room = body && body.roomId ? rooms.get(body.roomId) : null;
      const incoming = body && body.participant;
      if (!room || room.mode === 'random') {
        return { ok: false, status: 404, data: { error: 'Room not found.', code: 'ROOM_NOT_FOUND' } };
      }
      if (!incoming || !incoming.id || !incoming.username) {
        return { ok: false, status: 400, data: { error: 'Invalid participant.', code: 'BAD_REQUEST' } };
      }
      if (room.kickedIds.has(incoming.id)) {
        return { ok: false, status: 403, data: { error: 'You were removed from this room by the host.', code: 'ROOM_BANNED' } };
      }
      if (!room.participants.has(incoming.id) && room.participants.size >= MAX_ROOM_PARTICIPANTS) {
        return { ok: false, status: 429, data: { error: 'Room is full.', code: 'ROOM_FULL' } };
      }
      const p = {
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
      const isNew = !room.participants.has(p.id);
      room.participants.set(p.id, p);

      if (isCoordinatedMode()) {
        const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
        await callCoordinator('/internal/coord/rooms/upsert', 'POST', {
          roomId: room.id,
          name: room.name,
          topic: room.topic,
          mode: room.mode,
          access: room.access,
          hostName: creator ? creator.username : 'Member',
          participantCount: room.participants.size,
          workerId: nodeConfig.workerId,
          workerUrl: nodeConfig.selfWorkerUrl,
          createdAt: room.createdAt
        });
      }

      if (isNew) {
        broadcastToRoom(room, {
          type: 'peer:joined',
          roomId: room.id,
          participant: serializeParticipant(p),
          participantCount: room.participants.size
        }, p.id);
      }
      return { ok: true, status: 200, data: { ok: true, room: serializeRoomSnapshot(room, p.id, true) } };
    }

    if (pathname === '/internal/room/action') {
      const room = body && body.roomId ? rooms.get(body.roomId) : null;
      if (!room) return { ok: false, status: 404, data: { error: 'Room not found.', code: 'ROOM_NOT_FOUND' } };
      const { actorId, action } = body;

      if (action === 'leave') {
        const p = room.participants.get(actorId);
        if (!p) return { ok: true, status: 200, data: { ok: true } };
        room.participants.delete(actorId);
        broadcastToRoom(room, {
          type: 'peer:left',
          roomId: room.id,
          peerId: actorId,
          username: p.username,
          participantCount: room.participants.size,
          reason: body.reason || 'left'
        });
        if (room.mode === 'custom' && room.creatorId === actorId && room.participants.size > 0) {
          const nextHost = room.participants.values().next().value;
          if (nextHost) {
            room.creatorId = nextHost.id;
            broadcastToRoom(room, {
              type: 'room:host-changed',
              roomId: room.id,
              creatorId: nextHost.id,
              creatorName: nextHost.username
            });
          }
        }
        if (!room.permanent && room.participants.size === 0) {
          rooms.delete(room.id);
          if (isCoordinatedMode()) await callCoordinator('/internal/coord/rooms/delete', 'POST', { roomId: room.id });
        } else if (isCoordinatedMode()) {
          const creator = room.creatorId ? room.participants.get(room.creatorId) : null;
          await callCoordinator('/internal/coord/rooms/upsert', 'POST', {
            roomId: room.id,
            name: room.name,
            topic: room.topic,
            mode: room.mode,
            access: room.access,
            hostName: creator ? creator.username : 'Member',
            participantCount: room.participants.size,
            workerId: nodeConfig.workerId,
            workerUrl: nodeConfig.selfWorkerUrl,
            createdAt: room.createdAt
          });
        }
        return { ok: true, status: 200, data: { ok: true } };
      }

      if (action === 'voice:state') {
        const p = room.participants.get(actorId);
        if (!p) return { ok: false, status: 404, data: { error: 'Not in room' } };
        if (typeof body.voiceJoined === 'boolean') p.voiceJoined = body.voiceJoined;
        if (typeof body.micActive === 'boolean') p.micActive = body.micActive;
        if (typeof body.muted === 'boolean') p.muted = p.hostMuted ? true : body.muted;
        if (typeof body.speaking === 'boolean') p.speaking = (!p.muted && !p.hostMuted && p.micActive) ? body.speaking : false;
        broadcastToRoom(room, { type: 'participant:updated', roomId: room.id, participant: serializeParticipant(p) });
        return { ok: true, status: 200, data: { ok: true } };
      }

      if (action === 'set-username') {
        const p = room.participants.get(actorId);
        if (!p || !body.username) return { ok: false, status: 404, data: { error: 'Not in room' } };
        p.username = body.username;
        broadcastToRoom(room, {
          type: 'participant:updated',
          roomId: room.id,
          previousUsername: body.previousUsername || null,
          participant: serializeParticipant(p)
        });
        return { ok: true, status: 200, data: { ok: true } };
      }

      if (action === 'host:mute') {
        if (room.mode !== 'custom' || room.creatorId !== actorId) {
          return { ok: false, status: 403, data: { error: 'Only the room creator can mute participants.', code: 'FORBIDDEN' } };
        }
        await applyHostMute(room, room.participants.get(actorId)?.username || 'Host', body.targetId, body.muted !== false);
        return { ok: true, status: 200, data: { ok: true } };
      }

      if (action === 'host:kick') {
        if (room.mode !== 'custom' || room.creatorId !== actorId) {
          return { ok: false, status: 403, data: { error: 'Only the room creator can remove participants.', code: 'FORBIDDEN' } };
        }
        await applyHostKick(room, room.participants.get(actorId)?.username || 'Host', body.targetId);
        return { ok: true, status: 200, data: { ok: true } };
      }

      if (action === 'host:close') {
        if (room.mode !== 'custom' || room.creatorId !== actorId) {
          return { ok: false, status: 403, data: { error: 'Only the room creator can close this room.', code: 'FORBIDDEN' } };
        }
        await applyHostClose(room, room.participants.get(actorId)?.username || 'Host');
        return { ok: true, status: 200, data: { ok: true } };
      }

      return { ok: false, status: 400, data: { error: 'Unknown action' } };
    }

    if (pathname === '/internal/room/event') {
      const { roomId, event, peerRoutes, excludeClientId, closeRoom } = body || {};
      if (!roomId || !event) return { ok: true, status: 200, data: { ok: true } };
      const rr = remoteRooms.get(roomId);
      if (rr) {
        if (peerRoutes && typeof peerRoutes === 'object') {
          rr.peerRoutes = { ...rr.peerRoutes, ...peerRoutes };
        }
        if (event.type === 'peer:left' && event.peerId && rr.peerRoutes) {
          delete rr.peerRoutes[event.peerId];
        }
        if (closeRoom) remoteRooms.delete(roomId);
      }
      for (const c of clients.values()) {
        if (c.roomId !== roomId) continue;
        if (excludeClientId && c.id === excludeClientId) continue;
        if (closeRoom) {
          c.roomId = null;
          c.remoteMode = null;
          c.voiceJoined = false;
          c.micActive = false;
          c.muted = true;
          c.hostMuted = false;
          c.speaking = false;
          c.textChatActive = false;
        }
        send(c.ws, event);
      }
      if (closeRoom) {
        scheduleHeartbeat();
      }
      return { ok: true, status: 200, data: { ok: true } };
    }

    if (pathname === '/internal/relay') {
      const { roomId, toId, hostMuted, forceLeaveRoomId, markPartnerDisconnected, events } = body || {};
      const target = toId ? clients.get(toId) : null;
      if (!target || target.roomId !== roomId) {
        return { ok: true, status: 200, data: { ok: false, reason: 'PEER_NOT_FOUND' } };
      }
      if (typeof hostMuted === 'boolean') {
        target.hostMuted = hostMuted;
        if (hostMuted) {
          target.muted = true;
          target.speaking = false;
        }
      }
      if (forceLeaveRoomId && target.roomId === forceLeaveRoomId) {
        target.roomId = null;
        target.remoteMode = null;
        target.randomPartnerKey = null;
        target.voiceJoined = false;
        target.micActive = false;
        target.muted = true;
        target.hostMuted = false;
        target.speaking = false;
        target.textChatActive = false;
        scheduleHeartbeat();
      }
      if (markPartnerDisconnected) {
        const localRoom = rooms.get(roomId);
        if (localRoom) localRoom.partnerDisconnected = true;
      }
      if (Array.isArray(events)) {
        for (const evt of events) send(target.ws, evt);
      }
      return { ok: true, status: 200, data: { ok: true } };
    }

    return { ok: false, status: 404, data: { error: 'Not found', code: 'NOT_FOUND' } };
  }

  // ==================== COORDINATOR LOGIC (WHEN isCoordinator === true) ====================

  function buildGlobalLobbyState() {
    ensureLocalPrimaryRecord();
    const now = Date.now();
    let onlineCount = 0;
    for (const w of workerRegistry.values()) {
      if (w.enabled && w.status !== 'offline') {
        if (w.id === 'local-primary' || now - w.lastHeartbeatAt < HEARTBEAT_STALE_MS * 2) {
          onlineCount += Math.max(0, Number(w.activeConnections || 0));
        }
      }
    }
    const publicRoomsList = [];
    for (const rm of roomDirectory.values()) {
      if (rm.mode === 'custom' && rm.access === 'public' && rm.participantCount > 0) {
        publicRoomsList.push({
          id: rm.roomId,
          name: rm.name,
          topic: rm.topic,
          hostName: rm.hostName || 'Member',
          participantCount: rm.participantCount,
          createdAt: rm.createdAt
        });
      }
    }
    publicRoomsList.sort((a, b) => b.participantCount - a.participantCount || b.createdAt - a.createdAt);
    return {
      type: 'lobby:update',
      publicRoomCount: publicParticipants.size,
      onlineCount,
      publicRooms: publicRoomsList
    };
  }

  function pushClusterLobby(excludeWorkerId = null) {
    const lobby = buildGlobalLobbyState();
    if (!excludeWorkerId || excludeWorkerId !== nodeConfig.workerId) {
      clusterLobby = lobby;
      broadcastLobbyUpdate();
    }
    const secret = getPrimarySecret();
    for (const w of workerRegistry.values()) {
      if (!w.enabled || w.status === 'offline' || w.id === 'local-primary' || w.id === excludeWorkerId) continue;
      if (w.activeConnections <= 0) continue;
      signedWorkerFetch(w.url, '/internal/lobby/push', {
        method: 'POST',
        body: { lobby },
        secret,
        senderId: 'coord:registry',
        timeoutMs: 4000
      }).catch(() => {});
    }
  }

  function buildPublicSnapshot() {
    const peerRoutes = {};
    const participants = [];
    for (const p of publicParticipants.values()) {
      peerRoutes[p.id] = { workerId: p.workerId, workerUrl: p.workerUrl };
      participants.push(serializeParticipant(p));
    }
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
      peerRoutes
    };
  }

  function broadcastPublicRoomEvent(event, peerRoutes, excludeClientId = null) {
    const sentWorkers = new Set();
    const secret = getPrimarySecret();
    for (const p of publicParticipants.values()) {
      if (sentWorkers.has(p.workerId)) continue;
      sentWorkers.add(p.workerId);
      if (p.workerId === nodeConfig.workerId) {
        handleLocalEdgeInternal('/internal/room/event', 'POST', {
          roomId: PUBLIC_ROOM_ID,
          event,
          peerRoutes,
          excludeClientId
        }).catch(() => {});
      } else {
        signedWorkerFetch(p.workerUrl, '/internal/room/event', {
          method: 'POST',
          body: { roomId: PUBLIC_ROOM_ID, event, peerRoutes, excludeClientId },
          secret,
          senderId: 'coord:public-room',
          timeoutMs: 4000
        }).catch(() => {});
      }
    }
  }

  function pruneDeadWorkerInCoordinator(workerId) {
    workerSessionRefs.delete(workerId);
    for (const [rmId, rm] of roomDirectory.entries()) {
      if (rm.workerId === workerId) roomDirectory.delete(rmId);
    }
    for (let i = globalRandomQueue.length - 1; i >= 0; i--) {
      if (globalRandomQueue[i].workerId === workerId) globalRandomQueue.splice(i, 1);
    }
    const removedPub = [];
    for (const [cid, p] of publicParticipants.entries()) {
      if (p.workerId === workerId) {
        publicParticipants.delete(cid);
        removedPub.push(p);
      }
    }
    if (removedPub.length > 0) {
      const snap = buildPublicSnapshot();
      for (const r of removedPub) {
        broadcastPublicRoomEvent({
          type: 'peer:left',
          roomId: PUBLIC_ROOM_ID,
          peerId: r.id,
          username: r.username,
          participantCount: snap.participantCount,
          reason: 'disconnected'
        }, snap.peerRoutes);
      }
    }
    pushClusterLobby();
  }

  async function verifyExternalWorker(workerId, httpOrigin, coordUrl) {
    const clusterAuth = await ensureCoordinatorAuth();
    const secret = clusterAuth.clusterTransportSecret;
    const challenge = randomHex(24);
    const pairNonce = randomHex(24);
    const now = Date.now();
    for (const [k, row] of pendingPairings.entries()) {
      if (!row || row.expiresAt <= now) pendingPairings.delete(k);
    }
    pendingPairings.set(pairNonce, {
      pairNonce,
      workerId,
      workerUrl: httpOrigin,
      expiresAt: now + 30000
    });

    const started = Date.now();
    try {
      const response = await signedWorkerFetch(httpOrigin, '/internal/verify', {
        method: 'POST',
        body: {
          challenge,
          pairNonce,
          workerId,
          coordinatorUrl: coordUrl,
          selfWorkerUrl: httpOrigin,
          clusterActive: true,
          coordPublicKeyJwk: clusterAuth.coordPublicKeyJwk,
          clusterTransportSecret: secret,
          clusterParticipantKey: clusterAuth.clusterParticipantKey
        },
        secret,
        ecdsaPrivateKeyJwk: clusterAuth.coordPrivateKeyJwk,
        senderId: 'coord:registry',
        timeoutMs: 6500
      });
      const latencyMs = Date.now() - started;
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        return { ok: false, latencyMs, code: data.code || `HTTP_${response.status}`, error: data.error || `HTTP ${response.status}` };
      }
      if (!data.ok || data.challengeEcho !== challenge) {
        return { ok: false, latencyMs, code: 'CHALLENGE_MISMATCH', error: 'Worker failed challenge verification.' };
      }
      const expectedProof = await hmacSha256Hex(secret, `${challenge}:${httpOrigin}:${workerId}`);
      if (!data.proof || !constantTimeEqualStrings(String(data.proof).toLowerCase(), expectedProof)) {
        return { ok: false, latencyMs, code: 'PROOF_INVALID', error: 'Worker cryptographic ownership proof invalid.' };
      }
      if (data.workerPublicKeyJwk || data.workerProofSig) {
        if (!isValidEcdsaPublicKeyJwk(data.workerPublicKeyJwk) || typeof data.workerProofSig !== 'string') {
          return { ok: false, latencyMs, code: 'PROOF_INVALID', error: 'Worker ECDSA ownership signature malformed.' };
        }
        const sigValid = await verifyEcdsaPayload(
          data.workerPublicKeyJwk,
          `${challenge}:${httpOrigin}:${workerId}:${pairNonce}`,
          data.workerProofSig
        );
        if (!sigValid) {
          return { ok: false, latencyMs, code: 'PROOF_INVALID', error: 'Worker ECDSA ownership signature did not match.' };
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
        error: err && err.message ? err.message : 'Worker unreachable'
      };
    } finally {
      pendingPairings.delete(pairNonce);
    }
  }

  async function syncEnvWorkersCoordinator() {
    if (!isCoordinator) return;
    ensureLocalPrimaryRecord();
    const freshW1 = getWorker1UrlConfig(env, { allowInsecureLocalDev });
    const envWorkers = extractEnvWorkerConfigs(env, { allowInsecureLocalDev })
      .filter((w) => w.workerNumber >= 2);
    const coordUrl = nodeConfig.coordinatorUrl ||
      (freshW1.ok ? freshW1.httpOrigin : '') ||
      (pagesOriginCached ? `${pagesOriginCached}/api/discussion/coord` : '');
    const envOriginSet = new Set(envWorkers.map((w) => w.httpOrigin));

    for (const ew of envWorkers) {
      if (pagesOriginCached && ew.httpOrigin === pagesOriginCached) continue;
      if (freshW1.ok && ew.httpOrigin === freshW1.httpOrigin) continue;
      const workerId = await deriveWorkerIdFromUrl(ew.httpOrigin);
      if (!workerRegistry.has(workerId)) {
        const vRes = coordUrl
          ? await verifyExternalWorker(workerId, ew.httpOrigin, coordUrl)
          : { ok: false, latencyMs: 0, error: 'Waiting for coordinator origin URL.' };
        const now = Date.now();
        const vh = vRes.health || {};
        const vErrCount = vRes.ok ? Number(vh.errorCount || 0) : 1;
        workerRegistry.set(workerId, {
          id: workerId,
          url: ew.httpOrigin,
          wsUrl: ew.wsUrl,
          label: ew.label,
          source: 'env',
          envKey: ew.envKey,
          enabled: true,
          status: vRes.ok ? 'online' : 'offline',
          activeConnections: vRes.ok ? Number(vh.connections || 0) : 0,
          maxConnections: ew.maxConnections,
          roomsCount: vRes.ok ? Number(vh.rooms || 0) : 0,
          publicRoomCount: vRes.ok ? Number(vh.publicRoomLocalCount || 0) : 0,
          queueLength: vRes.ok ? Number(vh.queueLength || 0) : 0,
          lobbyCount: vRes.ok ? Number(vh.lobbyCount || 0) : 0,
          randomSessionCount: vRes.ok ? Number(vh.randomSessionCount || 0) : 0,
          activeRandomSessions: vRes.ok ? Number(vh.activeRandomSessions || 0) : 0,
          customClientCount: vRes.ok ? Number(vh.customClientCount || 0) : 0,
          customPublicClients: vRes.ok ? Number(vh.customPublicClients || 0) : 0,
          customPrivateClients: vRes.ok ? Number(vh.customPrivateClients || 0) : 0,
          publicCustomRoomsCount: vRes.ok ? Number(vh.publicCustomRoomsCount || 0) : 0,
          privateRoomsCount: vRes.ok ? Number(vh.privateRoomsCount || 0) : 0,
          voiceJoinedCount: vRes.ok ? Number(vh.voiceJoinedCount || 0) : 0,
          textConversationsCount: vRes.ok ? Number(vh.textConversationsCount || 0) : 0,
          startedAt: vRes.ok && vh.startedAt ? Number(vh.startedAt) : 0,
          uptimeMs: vRes.ok ? Number(vh.uptimeMs || 0) : 0,
          requestsHandled: vRes.ok ? Number(vh.requestsHandled || 0) : 0,
          workerErrorCount: vRes.ok ? Number(vh.errorCount || 0) : 0,
          probeErrorCount: vRes.ok ? 0 : 1,
          errorCount: vErrCount,
          failedConnections: vRes.ok ? Number(vh.failedConnections || 0) : 1,
          latencyMs: vRes.latencyMs || 0,
          consecutiveErrors: vRes.ok ? 0 : 1,
          recentErrors: vRes.ok ? 0 : 1,
          lastError: vRes.ok ? null : vRes.error,
          lastErrorAt: vRes.ok ? null : now,
          cooldownUntil: null,
          quotaWarning: false,
          lastHeartbeatAt: vRes.ok ? now : 0,
          lastTelemetryAt: vRes.ok ? now : 0,
          lastCheckedAt: now,
          verifiedAt: vRes.ok ? now : null,
          createdAt: now,
          updatedAt: now
        });
        if (vRes.ok) {
          updateWorkerSessionRefs(workerId, vh.randomRoomHashes, vh.textSessionHashes);
        }
      }
    }

    const staleClusterAuth = await ensureCoordinatorAuth();
    for (const [id, w] of workerRegistry.entries()) {
      if (w.source === 'env' && !envOriginSet.has(w.url)) {
        workerRegistry.delete(id);
        pruneDeadWorkerInCoordinator(id);
        if (w.url && w.url.startsWith('http')) {
          signedWorkerFetch(w.url, '/internal/unpair', {
            method: 'POST',
            body: { workerId: id },
            secret: staleClusterAuth.clusterTransportSecret,
            ecdsaPrivateKeyJwk: staleClusterAuth.coordPrivateKeyJwk,
            senderId: 'coord:registry',
            timeoutMs: 3000
          }).catch(() => {});
        }
      }
    }

    const extCount = Array.from(workerRegistry.values()).filter((w) => w.id !== 'local-primary' && w.enabled).length;
    nodeConfig.clusterActive = extCount > 0;
  }

  async function probeWorkerInCoordinator(w) {
    const now = Date.now();
    if (w.id === 'local-primary') {
      const snap = getEdgeTelemetrySnapshot();
      w.activeConnections = snap.connections;
      w.roomsCount = snap.roomsCount;
      w.publicRoomCount = snap.publicRoomLocalCount;
      w.queueLength = snap.queuedCount;
      w.lobbyCount = snap.lobbyCount;
      w.randomSessionCount = snap.randomSessionCount;
      w.activeRandomSessions = snap.activeRandomSessions;
      w.customClientCount = snap.customClientCount;
      w.customPublicClients = snap.customPublicClients;
      w.customPrivateClients = snap.customPrivateClients;
      w.publicCustomRoomsCount = snap.publicCustomRoomsCount;
      w.privateRoomsCount = snap.privateRoomsCount;
      w.voiceJoinedCount = snap.voiceJoinedCount;
      w.textConversationsCount = snap.textConversationsCount;
      w.startedAt = snap.startedAt;
      w.uptimeMs = snap.uptimeMs;
      w.requestsHandled = snap.requestsHandled;
      w.workerErrorCount = snap.errorCount;
      w.errorCount = snap.errorCount + Number(w.probeErrorCount || 0);
      w.failedConnections = snap.failedConnections;
      w.status = 'online';
      w.consecutiveErrors = 0;
      w.lastError = null;
      w.lastCheckedAt = now;
      w.lastHeartbeatAt = now;
      w.lastTelemetryAt = now;
      updateWorkerSessionRefs('local-primary', snap.randomRoomHashes, snap.textSessionHashes);
      return;
    }

    const freshW1 = getWorker1UrlConfig(env, { allowInsecureLocalDev });
    const coordUrl = nodeConfig.coordinatorUrl ||
      (freshW1.ok ? freshW1.httpOrigin : '') ||
      (pagesOriginCached ? `${pagesOriginCached}/api/discussion/coord` : '');
    const authSecret = getPrimarySecret();
    if (!w.verifiedAt || w.status === 'offline') {
      const vRes = await verifyExternalWorker(w.id, w.url, coordUrl);
      w.latencyMs = vRes.latencyMs || 0;
      w.lastCheckedAt = now;
      w.updatedAt = now;
      if (vRes.ok) {
        const vh = vRes.health || {};
        w.status = vh.storageQuotaExceeded ? 'degraded' : 'online';
        w.activeConnections = Number(vh.connections || 0);
        w.roomsCount = Number(vh.rooms || 0);
        w.publicRoomCount = Number(vh.publicRoomLocalCount || 0);
        w.queueLength = Number(vh.queueLength || 0);
        w.lobbyCount = Number(vh.lobbyCount || 0);
        w.randomSessionCount = Number(vh.randomSessionCount || 0);
        w.activeRandomSessions = Number(vh.activeRandomSessions || 0);
        w.customClientCount = Number(vh.customClientCount || 0);
        w.customPublicClients = Number(vh.customPublicClients || 0);
        w.customPrivateClients = Number(vh.customPrivateClients || 0);
        w.publicCustomRoomsCount = Number(vh.publicCustomRoomsCount || 0);
        w.privateRoomsCount = Number(vh.privateRoomsCount || 0);
        w.voiceJoinedCount = Number(vh.voiceJoinedCount || 0);
        w.textConversationsCount = Number(vh.textConversationsCount || 0);
        if (vh.startedAt) w.startedAt = Number(vh.startedAt);
        if (typeof vh.uptimeMs === 'number') w.uptimeMs = Math.max(0, Number(vh.uptimeMs));
        if (typeof vh.requestsHandled === 'number') w.requestsHandled = Math.max(0, Number(vh.requestsHandled));
        if (typeof vh.errorCount === 'number') w.workerErrorCount = Math.max(0, Number(vh.errorCount));
        if (typeof vh.failedConnections === 'number') w.failedConnections = Math.max(0, Number(vh.failedConnections));
        w.errorCount = Number(w.workerErrorCount || 0) + Number(w.probeErrorCount || 0);
        w.quotaWarning = Boolean(vh.storageQuotaExceeded);
        w.consecutiveErrors = 0;
        w.recentErrors = 0;
        w.cooldownUntil = null;
        w.lastError = null;
        w.lastHeartbeatAt = now;
        w.lastTelemetryAt = now;
        w.verifiedAt = now;
        updateWorkerSessionRefs(w.id, vh.randomRoomHashes, vh.textSessionHashes);
      } else {
        w.status = 'offline';
        clearWorkerActiveGauges(w);
        w.consecutiveErrors += 1;
        w.recentErrors = Math.min(w.recentErrors + 1, 10);
        w.probeErrorCount = Number(w.probeErrorCount || 0) + 1;
        w.failedConnections = Number(w.failedConnections || 0) + 1;
        w.errorCount = Number(w.workerErrorCount || 0) + w.probeErrorCount;
        w.uptimeMs = 0;
        w.lastError = vRes.error;
        w.lastErrorAt = now;
      }
      return;
    }

    const started = Date.now();
    try {
      const response = await signedWorkerFetch(w.url, '/internal/health', {
        method: 'GET',
        secret: authSecret,
        senderId: 'coord:registry',
        timeoutMs: 5000
      });
      const data = await response.json().catch(() => ({}));
      w.latencyMs = Date.now() - started;
      w.lastCheckedAt = now;
      w.updatedAt = now;
      if (response.ok && data.ok) {
        w.status = data.storageQuotaExceeded ? 'degraded' : 'online';
        w.activeConnections = Number(data.connections || 0);
        w.roomsCount = Number(data.rooms || 0);
        w.publicRoomCount = Number(data.publicRoomLocalCount || 0);
        w.queueLength = Number(data.queueLength || 0);
        w.lobbyCount = Number(data.lobbyCount || 0);
        w.randomSessionCount = Number(data.randomSessionCount || 0);
        w.activeRandomSessions = Number(data.activeRandomSessions || 0);
        w.customClientCount = Number(data.customClientCount || 0);
        w.customPublicClients = Number(data.customPublicClients || 0);
        w.customPrivateClients = Number(data.customPrivateClients || 0);
        w.publicCustomRoomsCount = Number(data.publicCustomRoomsCount || 0);
        w.privateRoomsCount = Number(data.privateRoomsCount || 0);
        w.voiceJoinedCount = Number(data.voiceJoinedCount || 0);
        w.textConversationsCount = Number(data.textConversationsCount || 0);
        if (data.startedAt) w.startedAt = Number(data.startedAt);
        if (typeof data.uptimeMs === 'number') w.uptimeMs = Math.max(0, Number(data.uptimeMs));
        if (typeof data.requestsHandled === 'number') w.requestsHandled = Math.max(0, Number(data.requestsHandled));
        if (typeof data.errorCount === 'number') w.workerErrorCount = Math.max(0, Number(data.errorCount));
        if (typeof data.failedConnections === 'number') w.failedConnections = Math.max(0, Number(data.failedConnections));
        w.errorCount = Number(w.workerErrorCount || 0) + Number(w.probeErrorCount || 0);
        w.quotaWarning = Boolean(data.storageQuotaExceeded);
        w.consecutiveErrors = 0;
        w.recentErrors = Math.max(0, w.recentErrors - 1);
        w.lastError = null;
        w.lastHeartbeatAt = now;
        w.lastTelemetryAt = now;
        updateWorkerSessionRefs(w.id, data.randomRoomHashes, data.textSessionHashes);
      } else {
        throw new Error(data.error || `HTTP ${response.status}`);
      }
    } catch (err) {
      w.latencyMs = Date.now() - started;
      w.consecutiveErrors += 1;
      w.recentErrors = Math.min(w.recentErrors + 1, 10);
      w.probeErrorCount = Number(w.probeErrorCount || 0) + 1;
      w.failedConnections = Number(w.failedConnections || 0) + 1;
      w.errorCount = Number(w.workerErrorCount || 0) + w.probeErrorCount;
      w.status = w.consecutiveErrors >= 2 ? 'offline' : 'degraded';
      if (w.status === 'offline') {
        clearWorkerActiveGauges(w);
        w.uptimeMs = 0;
      }
      w.lastError = err && err.message ? err.message : 'Health probe failed';
      w.lastErrorAt = now;
      w.cooldownUntil = now + 15000;
      w.lastCheckedAt = now;
      w.updatedAt = now;
      if (w.status === 'offline') pruneDeadWorkerInCoordinator(w.id);
    }
  }

  async function probeWorkersForLiveView(maxAgeMs = 2000) {
    if (!isCoordinator) return;
    ensureLocalPrimaryRecord();
    const now = Date.now();
    const list = Array.from(workerRegistry.values()).filter((w) => {
      if (!w.enabled) return false;
      if (w.id === 'local-primary') return true;
      if (maxAgeMs <= 0) return true;
      if (w.status === 'offline') {
        return now - Number(w.lastCheckedAt || 0) >= Math.max(maxAgeMs, 2500);
      }
      if (w.status !== 'online') return true;
      if (now - Number(w.lastHeartbeatAt || 0) >= heartbeatStaleMs) return true;
      const lastSeen = Math.max(Number(w.lastCheckedAt || 0), Number(w.lastHeartbeatAt || 0));
      return now - lastSeen >= maxAgeMs;
    });
    if (list.length > 0) {
      await Promise.allSettled(list.map(probeWorkerInCoordinator));
    }
  }

  async function runHealthCheckAllCoordinator(forceAll = true) {
    if (!isCoordinator) return;
    ensureLocalPrimaryRecord();
    lastHealthScanAt = Date.now();
    const now = Date.now();
    const list = Array.from(workerRegistry.values()).filter((w) => {
      if (!w.enabled) return false;
      if (forceAll) return true;
      if (w.status !== 'online') return true;
      if (now - w.lastHeartbeatAt > heartbeatStaleMs) return true;
      return false;
    });
    if (list.length > 0) {
      await Promise.allSettled(list.map(probeWorkerInCoordinator));
      pushClusterLobby();
      scheduleAdminBroadcast();
    }
  }

  function sanitizeWorkerPublicView(w) {
    const {
      randomRoomHashes: _ignoredRandomHashes,
      textSessionHashes: _ignoredTextHashes,
      secretOverride: _ignoredSecret,
      ...safe
    } = w;
    return safe;
  }

  function buildNetworkSummary() {
    ensureLocalPrimaryRecord();
    const now = Date.now();
    const list = Array.from(workerRegistry.values()).map(sanitizeWorkerPublicView);
    const clusterActive = list.some((w) => w.id !== 'local-primary' && w.enabled);

    const queueByWorker = new Map();
    const pubByWorker = new Map();
    if (clusterActive) {
      for (const q of globalRandomQueue) {
        if (!q || now - q.queuedAt > 30 * 60000) continue;
        if (q.workerId) queueByWorker.set(q.workerId, (queueByWorker.get(q.workerId) || 0) + 1);
      }
      for (const p of publicParticipants.values()) {
        if (p && p.workerId) pubByWorker.set(p.workerId, (pubByWorker.get(p.workerId) || 0) + 1);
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
    const dedupRandomHashes = new Set();
    const dedupTextHashes = new Set();

    const workerLabelMap = new Map();
    const onlineWorkerIds = new Set();
    for (const w of list) {
      workerLabelMap.set(w.id, w.label || w.id);
      const isOffline = !w.enabled || w.status === 'offline';
      const lastHb = Number(w.lastHeartbeatAt || 0);
      const heartbeatAgeMs = lastHb > 0 ? Math.max(0, now - lastHb) : null;
      const isStale = !isOffline && w.id !== 'local-primary' && (heartbeatAgeMs === null || heartbeatAgeMs > heartbeatStaleMs);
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
        if (clusterActive) {
          w.queueLength = queueByWorker.get(w.id) || 0;
          w.publicRoomCount = pubByWorker.get(w.id) || 0;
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
          lobbyUsersCount += Number(w.lobbyCount || 0);
          queuedUsersCount += Number(w.queueLength || 0);
          randomSessionUsersCount += Number(w.randomSessionCount || 0);
          publicRoomCount += Number(w.publicRoomCount || 0);
          customPublicRoomsCount += Number(w.publicCustomRoomsCount || 0);
          customPublicUsersCount += Number(w.customPublicClients || 0);
          customPrivateRoomsCount += Number(w.privateRoomsCount || 0);
          customPrivateUsersCount += Number(w.customPrivateClients || 0);
          voiceJoinedCount += Number(w.voiceJoinedCount || 0);
          fallbackRandomSessions += Number(w.activeRandomSessions || 0);
          fallbackTextConversations += Number(w.textConversationsCount || 0);

          const refs = workerSessionRefs.get(w.id);
          if (refs) {
            for (const h of refs.randomHashes) dedupRandomHashes.add(h);
            for (const h of refs.textHashes) dedupTextHashes.add(h);
          }
        }
        if (w.lastError || w.consecutiveErrors > 0 || Number(w.errorCount || 0) > 0) errorWorkers += 1;
      }
    }

    // Strictly filter activePublicRooms to ONLY custom public rooms on online workers
    const activePublicRooms = [];
    if (clusterActive) {
      for (const rm of roomDirectory.values()) {
        if (rm && rm.mode === 'custom' && rm.access === 'public' && Number(rm.participantCount || 0) > 0 && onlineWorkerIds.has(rm.workerId)) {
          activePublicRooms.push({
            id: rm.roomId,
            name: rm.name,
            topic: rm.topic || '',
            participantCount: Number(rm.participantCount || 0),
            workerId: rm.workerId,
            workerLabel: workerLabelMap.get(rm.workerId) || rm.workerId,
            createdAt: Number(rm.createdAt || 0)
          });
        }
      }
    } else {
      for (const room of rooms.values()) {
        if (room.mode === 'custom' && room.access === 'public' && room.participants.size > 0) {
          activePublicRooms.push({
            id: room.id,
            name: room.name,
            topic: room.topic || '',
            participantCount: room.participants.size,
            workerId: nodeConfig.workerId,
            workerLabel: workerLabelMap.get(nodeConfig.workerId) || nodeConfig.workerId,
            createdAt: Number(room.createdAt || 0)
          });
        }
      }
    }
    activePublicRooms.sort((a, b) => b.participantCount - a.participantCount || b.createdAt - a.createdAt);

    const enabledCount = onlineWorkers + degradedWorkers + offlineWorkers;
    const activeRandomSessions = dedupRandomHashes.size > 0
      ? dedupRandomHashes.size
      : (fallbackRandomSessions > 0 ? fallbackRandomSessions : 0);
    const activeTextConversations = dedupTextHashes.size > 0
      ? dedupTextHashes.size
      : fallbackTextConversations;
    const monitoringAvailable = enabledCount > 0 && unavailableWorkers === 0 && staleWorkers === 0;
    const monitoringStatus = enabledCount === 0 || unavailableWorkers === enabledCount
      ? 'unavailable'
      : (unavailableWorkers > 0 || staleWorkers > 0 ? 'partial' : 'live');

    return {
      summary: {
        totalWorkers: list.length,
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
        customPublicUsersCount,
        customPrivateRoomsCount,
        customPrivateUsersCount,
        voiceJoinedCount,
        activeTextConversations,
        totalRequestsHandled,
        totalErrors,
        totalFailedConnections,
        clusterActive,
        lastHealthScanAt,
        lastUpdatedAt: now
      },
      workers: list,
      activePublicRooms
    };
  }

  function hasAuthenticatedAdminSockets() {
    if (!isCoordinator || adminSockets.size === 0) return false;
    const now = Date.now();
    for (const entry of adminSockets.values()) {
      if (entry.authenticated && (!entry.expiresAt || now <= entry.expiresAt)) {
        return true;
      }
    }
    return false;
  }

  function scheduleAdminBroadcast(immediate = false) {
    if (!hasAuthenticatedAdminSockets()) return;
    if (immediate) {
      if (adminTelemetryTimer) {
        clearTimeout(adminTelemetryTimer);
        adminTelemetryTimer = null;
      }
      broadcastAdminTelemetry();
      return;
    }
    if (adminTelemetryTimer) return;
    adminTelemetryTimer = setTimeout(() => {
      adminTelemetryTimer = null;
      broadcastAdminTelemetry();
    }, 60);
  }

  function broadcastAdminTelemetry() {
    if (!hasAuthenticatedAdminSockets()) return;
    const lp = workerRegistry.get('local-primary');
    if (lp) {
      const snap = getEdgeTelemetrySnapshot();
      const now = Date.now();
      lp.activeConnections = snap.connections;
      lp.roomsCount = snap.roomsCount;
      lp.publicRoomCount = snap.publicRoomLocalCount;
      lp.queueLength = snap.queuedCount;
      lp.lobbyCount = snap.lobbyCount;
      lp.randomSessionCount = snap.randomSessionCount;
      lp.activeRandomSessions = snap.activeRandomSessions;
      lp.customClientCount = snap.customClientCount;
      lp.customPublicClients = snap.customPublicClients;
      lp.customPrivateClients = snap.customPrivateClients;
      lp.publicCustomRoomsCount = snap.publicCustomRoomsCount;
      lp.privateRoomsCount = snap.privateRoomsCount;
      lp.voiceJoinedCount = snap.voiceJoinedCount;
      lp.textConversationsCount = snap.textConversationsCount;
      lp.startedAt = snap.startedAt;
      lp.uptimeMs = snap.uptimeMs;
      lp.requestsHandled = snap.requestsHandled;
      lp.workerErrorCount = snap.errorCount;
      lp.errorCount = snap.errorCount + Number(lp.probeErrorCount || 0);
      lp.failedConnections = snap.failedConnections;
      lp.lastHeartbeatAt = now;
      lp.lastTelemetryAt = now;
      updateWorkerSessionRefs('local-primary', snap.randomRoomHashes, snap.textSessionHashes);
    }
    const snapshot = buildNetworkSummary();
    const payload = JSON.stringify({
      type: 'admin:telemetry',
      ...snapshot,
      ts: Date.now()
    });
    const now = Date.now();
    for (const [id, entry] of Array.from(adminSockets.entries())) {
      if (!entry.authenticated) continue;
      if (entry.expiresAt && now > entry.expiresAt) {
        adminSockets.delete(id);
        try {
          if (entry.ws.readyState === WebSocket.OPEN) {
            entry.ws.send(JSON.stringify({ type: 'auth:error', code: 'SESSION_EXPIRED', error: 'Admin session expired.' }));
            entry.ws.close(1008, 'Admin session expired');
          }
        } catch {
          // ignore
        }
        continue;
      }
      if (entry.ws && entry.ws.readyState === WebSocket.OPEN) {
        entry.ws.send(payload);
      } else {
        adminSockets.delete(id);
      }
    }
  }

  async function activateAdminWatchOnCluster(durationMs = 120000) {
    if (!isCoordinator) return;
    const until = Date.now() + durationMs;
    setAdminWatchUntil(until);
    const lp = workerRegistry.get('local-primary');
    if (lp) {
      await probeWorkerInCoordinator(lp);
    }
    const secret = getPrimarySecret();
    const tasks = [];
    for (const w of workerRegistry.values()) {
      if (w.id === 'local-primary' || !w.enabled || w.status === 'offline' || !w.url || !w.url.startsWith('http')) continue;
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
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  }

  if (adminWss) {
    adminWss.on('connection', (ws) => {
      if (adminSockets.size >= 20) {
        ws.close(1013, 'Too many open admin telemetry connections.');
        return;
      }
      const adminId = `adm_${randomHex(12)}`;
      const entry = {
        id: adminId,
        ws,
        authenticated: false,
        expiresAt: 0,
        connectedAt: Date.now()
      };
      adminSockets.set(adminId, entry);

      ws.on('message', async (rawData) => {
        const str = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        if (!str || str.length > 4096) return;
        let msg = null;
        try {
          msg = JSON.parse(str);
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'auth') {
          const token = typeof msg.token === 'string' ? msg.token.trim() : '';
          const verified = token ? await verifyAdminToken(token, sessionSigningKey) : null;
          if (!verified) {
            adminSockets.delete(adminId);
            send(ws, { type: 'auth:error', code: 'SESSION_EXPIRED', error: 'Invalid or expired admin session.' });
            ws.close(1008, 'Unauthorized');
            return;
          }
          entry.authenticated = true;
          entry.expiresAt = Number(verified.exp || 0) * 1000;
          await activateAdminWatchOnCluster(120000);
          await probeWorkersForLiveView(2000);
          send(ws, { type: 'auth:ok', expiresAt: entry.expiresAt });
          send(ws, { type: 'admin:telemetry', ...buildNetworkSummary(), ts: Date.now() });
          return;
        }

        if (!entry.authenticated || (entry.expiresAt && Date.now() > entry.expiresAt)) {
          adminSockets.delete(adminId);
          send(ws, { type: 'auth:error', code: 'SESSION_EXPIRED', error: 'Admin session expired.' });
          ws.close(1008, 'Unauthorized');
          return;
        }

        if (msg.type === 'watch:keepalive' || msg.type === 'ping') {
          if (adminWatchUntil - Date.now() < 80000) {
            activateAdminWatchOnCluster(120000).catch(() => {});
          } else {
            setAdminWatchUntil(Date.now() + 120000);
          }
          if (msg.refresh === true) {
            await probeWorkersForLiveView(2000);
            send(ws, { type: 'admin:telemetry', ...buildNetworkSummary(), ts: Date.now() });
          } else {
            send(ws, { type: 'pong', ts: Date.now() });
          }
        }
      });

      const cleanupAdmin = () => {
        adminSockets.delete(adminId);
        if (!hasAuthenticatedAdminSockets()) {
          setAdminWatchUntil(0);
        }
      };
      ws.on('close', cleanupAdmin);
      ws.on('error', cleanupAdmin);
    });
  }

  async function handleLocalCoordInternal(pathname, method, body, queryParams = null) {
    ensureLocalPrimaryRecord();
    if (pathname.startsWith('/internal/coord/public-room/')) {
      if (pathname === '/internal/coord/public-room/join') {
        const p = body && body.participant;
        if (!p || !p.id || !p.username) return { ok: false, status: 400, data: { error: 'Invalid participant' } };
        const isExisting = publicParticipants.has(p.id);
        if (!isExisting && publicParticipants.size >= MAX_ROOM_PARTICIPANTS) {
          return { ok: false, status: 429, data: { error: 'Public Lounge is currently full.', code: 'ROOM_FULL' } };
        }
        publicParticipants.set(p.id, {
          id: p.id,
          username: p.username,
          workerId: p.workerId,
          workerUrl: p.workerUrl,
          muted: p.muted !== false,
          hostMuted: Boolean(p.hostMuted),
          voiceJoined: Boolean(p.voiceJoined),
          micActive: Boolean(p.micActive),
          speaking: Boolean(p.speaking),
          joinedAt: p.joinedAt || Date.now()
        });
        const snap = buildPublicSnapshot();
        if (!isExisting) {
          broadcastPublicRoomEvent({
            type: 'peer:joined',
            roomId: PUBLIC_ROOM_ID,
            participant: serializeParticipant(publicParticipants.get(p.id)),
            participantCount: snap.participantCount
          }, snap.peerRoutes, p.id);
          pushClusterLobby();
        }
        scheduleAdminBroadcast();
        return { ok: true, status: 200, data: { ok: true, room: snap } };
      }
      if (pathname === '/internal/coord/public-room/leave') {
        const cid = body && body.clientId;
        const p = cid ? publicParticipants.get(cid) : null;
        if (!p) return { ok: true, status: 200, data: { ok: true } };
        publicParticipants.delete(cid);
        const snap = buildPublicSnapshot();
        broadcastPublicRoomEvent({
          type: 'peer:left',
          roomId: PUBLIC_ROOM_ID,
          peerId: cid,
          username: p.username,
          participantCount: snap.participantCount,
          reason: (body && body.reason) || 'left'
        }, snap.peerRoutes);
        pushClusterLobby();
        scheduleAdminBroadcast();
        return { ok: true, status: 200, data: { ok: true } };
      }
      if (pathname === '/internal/coord/public-room/action') {
        const p = body && body.clientId ? publicParticipants.get(body.clientId) : null;
        if (!p) return { ok: false, status: 404, data: { error: 'Not in room' } };
        if (body.action === 'set-username' && body.username) p.username = body.username;
        if (body.action === 'voice:state') {
          if (typeof body.voiceJoined === 'boolean') p.voiceJoined = body.voiceJoined;
          if (typeof body.micActive === 'boolean') p.micActive = body.micActive;
          if (typeof body.muted === 'boolean') p.muted = p.hostMuted ? true : body.muted;
          if (typeof body.speaking === 'boolean') p.speaking = (!p.muted && !p.hostMuted && p.micActive) ? body.speaking : false;
        }
        const snap = buildPublicSnapshot();
        broadcastPublicRoomEvent({
          type: 'participant:updated',
          roomId: PUBLIC_ROOM_ID,
          previousUsername: body.previousUsername || null,
          participant: serializeParticipant(p)
        }, snap.peerRoutes);
        if (body.action === 'voice:state') scheduleAdminBroadcast();
        return { ok: true, status: 200, data: { ok: true } };
      }
    }

    if (pathname === '/internal/coord/match/enqueue') {
      const { clientId, participantKey, username, country, workerId, workerUrl } = body || {};
      if (!clientId || !workerId || !workerUrl) {
        return { ok: false, status: 400, data: { error: 'Missing client details' } };
      }
      const now = Date.now();
      const callerKey = sanitizeParticipantKey(participantKey);
      const effectiveUsername = sanitizeUsername(username) || DEFAULT_RANDOM_USERNAME;
      const effectiveCountry = (typeof country === 'string' && country.trim()) ? country.trim() : UNKNOWN_COUNTRY_LABEL;

      pruneCooldownMap(globalRandomCooldowns, now);
      for (let i = globalRandomQueue.length - 1; i >= 0; i--) {
        if (globalRandomQueue[i].clientId === clientId || now - globalRandomQueue[i].queuedAt > 30 * 60000) {
          globalRandomQueue.splice(i, 1);
        }
      }

      const blockedKeys = callerKey
        ? getBlockedKeysFromMap(globalRandomCooldowns, callerKey, now)
        : new Set();

      const secret = getPrimarySecret();
      for (let i = 0; i < globalRandomQueue.length; i++) {
        const peerB = globalRandomQueue[i];
        if (!peerB || peerB.clientId === clientId) continue;

        const peerBKey = sanitizeParticipantKey(peerB.participantKey || '');
        if (callerKey && peerBKey && (peerBKey === callerKey || blockedKeys.has(peerBKey))) {
          // Leave peerB in queue so they can match with other users
          continue;
        }

        // Remove candidate peerB when attempting reservation (or if stale/gone)
        globalRandomQueue.splice(i, 1);
        i -= 1;

        const roomId = `rc-${crypto.randomBytes(6).toString('hex')}`;
        let reserveOk = false;
        let reserveData = {};
        try {
          if (peerB.workerId === nodeConfig.workerId) {
            const localRes = await handleLocalEdgeInternal('/internal/random/reserve', 'POST', {
              roomId,
              targetClientId: peerB.clientId,
              partner: {
                id: clientId,
                participantKey: callerKey,
                username: effectiveUsername,
                country: effectiveCountry,
                workerId,
                workerUrl
              }
            });
            reserveData = localRes.data;
            reserveOk = Boolean(localRes.ok && reserveData.ok);
          } else {
            const rRes = await signedWorkerFetch(peerB.workerUrl, '/internal/random/reserve', {
              method: 'POST',
              body: {
                roomId,
                targetClientId: peerB.clientId,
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
            reserveData = await rRes.json().catch(() => ({}));
            reserveOk = Boolean(rRes.ok && reserveData.ok);
          }
        } catch {
          reserveOk = false;
        }
        if (reserveOk && reserveData.roomSnapshot) {
          scheduleAdminBroadcast();
          return { ok: true, status: 200, data: { ok: true, matched: true, roomId, roomSnapshot: reserveData.roomSnapshot } };
        }
      }

      globalRandomQueue.push({
        clientId,
        participantKey: callerKey || '',
        username: effectiveUsername,
        country: effectiveCountry,
        workerId,
        workerUrl,
        queuedAt: now
      });
      scheduleAdminBroadcast();
      return { ok: true, status: 200, data: { ok: true, matched: false, queued: true } };
    }

    if (pathname === '/internal/coord/match/cooldown') {
      const { keyA, keyB, reason, expiresAt } = body || {};
      const norm = normalizeRandomPairKey(keyA, keyB);
      if (!norm) {
        return { ok: false, status: 400, data: { error: 'Valid pair participant keys required', code: 'BAD_REQUEST' } };
      }
      const now = Date.now();
      const targetExpiresAt = Number.isFinite(Number(expiresAt)) && Number(expiresAt) > now
        ? Math.min(Number(expiresAt), now + Math.max(randomCooldownMs, 60000))
        : now + randomCooldownMs;
      const finalExpiresAt = upsertCooldownInMap(globalRandomCooldowns, norm.peerA, norm.peerB, targetExpiresAt, reason || 'ended', now);
      return { ok: true, status: 200, data: { ok: true, pairKey: norm.pairKey, expiresAt: finalExpiresAt } };
    }

    if (pathname === '/internal/coord/match/remove') {
      const cid = body && body.clientId;
      for (let i = globalRandomQueue.length - 1; i >= 0; i--) {
        if (globalRandomQueue[i].clientId === cid) globalRandomQueue.splice(i, 1);
      }
      scheduleAdminBroadcast();
      return { ok: true, status: 200, data: { ok: true } };
    }

    if (pathname === '/internal/coord/heartbeat') {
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
        customRooms = []
      } = body || {};
      const w = workerId ? workerRegistry.get(workerId) : null;
      if (!w) return { ok: false, status: 404, data: { error: 'Worker not registered' } };
      const now = Date.now();
      w.status = body.quotaWarning ? 'degraded' : 'online';
      w.activeConnections = Math.max(0, Number(activeConnections || 0));
      if (maxConnections) w.maxConnections = clampMaxConnections(maxConnections);
      w.roomsCount = Math.max(0, Number(roomsCount || 0));
      w.publicRoomCount = Math.max(0, Number(publicRoomLocalCount || 0));
      w.queueLength = Math.max(0, Number(queueLength || 0));
      w.lobbyCount = Math.max(0, Number(lobbyCount || 0));
      w.randomSessionCount = Math.max(0, Number(randomSessionCount || 0));
      w.activeRandomSessions = Math.max(0, Number(activeRandomSessions || 0));
      w.customClientCount = Math.max(0, Number(customClientCount || 0));
      w.customPublicClients = Math.max(0, Number(customPublicClients || 0));
      w.customPrivateClients = Math.max(0, Number(customPrivateClients || 0));
      w.publicCustomRoomsCount = Math.max(0, Number(publicCustomRoomsCount || 0));
      w.privateRoomsCount = Math.max(0, Number(privateRoomsCount || 0));
      w.voiceJoinedCount = Math.max(0, Number(voiceJoinedCount || 0));
      w.textConversationsCount = Math.max(0, Number(textConversationsCount || 0));
      if (reportedStartedAt) w.startedAt = Number(reportedStartedAt);
      if (typeof reportedUptimeMs === 'number') w.uptimeMs = Math.max(0, Number(reportedUptimeMs));
      if (typeof reportedRequests === 'number') w.requestsHandled = Math.max(0, Number(reportedRequests));
      if (typeof reportedErrors === 'number') {
        w.workerErrorCount = Math.max(0, Number(reportedErrors));
        w.errorCount = w.workerErrorCount + Number(w.probeErrorCount || 0);
      }
      if (typeof reportedFailed === 'number') w.failedConnections = Math.max(0, Number(reportedFailed));
      w.quotaWarning = Boolean(body.quotaWarning);
      w.consecutiveErrors = 0;
      w.lastError = null;
      w.lastHeartbeatAt = now;
      w.lastTelemetryAt = now;
      w.updatedAt = now;
      updateWorkerSessionRefs(workerId, randomRoomHashes, textSessionHashes);

      for (const [rmId, rm] of roomDirectory.entries()) {
        if (rm.workerId === workerId) roomDirectory.delete(rmId);
      }
      const wUrl = (body && body.workerUrl) || w.url;
      for (const rm of Array.isArray(customRooms) ? customRooms : []) {
        if (!rm || !rm.roomId) continue;
        roomDirectory.set(rm.roomId, { ...rm, workerId, workerUrl: wUrl });
      }
      pushClusterLobby(workerId);
      scheduleAdminBroadcast();
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          lobby: buildGlobalLobbyState(),
          adminWatchUntil: isAdminWatchActive() ? Number(adminWatchUntil || 0) : 0
        }
      };
    }

    if (pathname === '/internal/coord/rooms/upsert') {
      const rm = body || {};
      if (rm.roomId && rm.workerId) {
        const w = workerRegistry.get(rm.workerId);
        roomDirectory.set(rm.roomId, { ...rm, workerUrl: rm.workerUrl || (w ? w.url : '') });
        if (rm.access === 'public') pushClusterLobby();
        scheduleAdminBroadcast();
      }
      return { ok: true, status: 200, data: { ok: true } };
    }

    if (pathname === '/internal/coord/rooms/delete') {
      if (body && body.roomId) {
        roomDirectory.delete(body.roomId);
        pushClusterLobby();
        scheduleAdminBroadcast();
      }
      return { ok: true, status: 200, data: { ok: true } };
    }

    if (pathname.startsWith('/internal/coord/rooms/resolve')) {
      const roomId = queryParams ? queryParams.get('roomId') : '';
      const rm = roomId ? roomDirectory.get(roomId) : null;
      if (!rm) return { ok: true, status: 200, data: { ok: true, found: false } };
      return { ok: true, status: 200, data: { ok: true, found: true, roomId: rm.roomId, workerId: rm.workerId, workerUrl: rm.workerUrl } };
    }

    return { ok: false, status: 404, data: { error: 'Not found' } };
  }

  function isAdminConfigured() {
    const envPwd = getEnvValue(env, 'DISCUSSION_ADMIN_PASSWORD');
    return {
      configured: Boolean(envPwd || adminPasswordHash),
      source: envPwd ? 'env' : (adminPasswordHash ? 'setup' : 'none')
    };
  }

  async function requireAdmin(req) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) return null;
    return verifyAdminToken(token, sessionSigningKey);
  }

  async function dispatchIceConfigForRequest(req) {
    const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    const host = req.headers.host || '127.0.0.1';
    const origin = `${proto}://${host}`;
    ensureLocalPrimaryRecord(origin);
    await syncEnvWorkersCoordinator();

    const extEnabled = Array.from(workerRegistry.values()).filter((w) => w.id !== 'local-primary' && w.enabled);
    if (extEnabled.length === 0) {
      return buildIceConfig(env, new Request(`${origin}/api/discussion/ice-config`));
    }

    const baseCfg = await buildIceConfig(env, new Request(`${origin}/api/discussion/ice-config`));
    const candidates = selectWorkerCandidates(Array.from(workerRegistry.values()), {
      recentDispatchPenaltyFn: (id) => {
        const list = recentDispatches.get(id) || [];
        const now = Date.now();
        while (list.length > 0 && now - list[0] > 8000) list.shift();
        return list.length;
      },
      maxCandidates: 6
    });

    if (candidates.length === 0) {
      return {
        ...baseCfg,
        wsConfigured: true,
        wsMode: 'service-binding',
        wsUrl: null,
        wsCandidates: [{ workerId: 'local-primary', wsUrl: null, mode: 'service-binding' }]
      };
    }

    const primary = candidates[0];
    const rList = recentDispatches.get(primary.id) || [];
    rList.push(Date.now());
    recentDispatches.set(primary.id, rList);

    const protocolWs = primary.wsUrl || `${proto === 'https' ? 'wss' : 'ws'}://${host}/ws/discussion`;
    return {
      ...baseCfg,
      wsConfigured: true,
      wsMode: 'multi-worker',
      wsDiagnostic: {
        status: 'ok',
        message: `Load-balanced across ${candidates.length} active Worker route(s).`
      },
      wsUrl: primary.wsUrl ? protocolWs : null,
      wsCandidates: candidates.map((w) => ({
        workerId: w.id,
        wsUrl: w.wsUrl,
        mode: w.wsUrl ? 'external' : 'service-binding'
      }))
    };
  }

  // ==================== WEBSOCKET CONNECTION LIFECYCLE ====================

  wss.on('connection', (ws, req) => {
    requestsHandled += 1;
    const ip = getClientIp(req);
    const currentIpCount = ipConnectionCounts.get(ip) || 0;

    if (clients.size >= MAX_CONNECTIONS || currentIpCount >= MAX_CONNECTIONS_PER_IP) {
      failedConnections += 1;
      ws.close(1013, 'Server busy');
      return;
    }

    ipConnectionCounts.set(ip, currentIpCount + 1);
    const country = detectCountryFromRequest(req);
    const clientId = crypto.randomUUID();
    let client = null;
    let closedEarly = false;

    const cleanup = () => {
      closedEarly = true;
      if (!client || !clients.has(clientId)) {
        if (!client) {
          const remainingIp = (ipConnectionCounts.get(ip) || 1) - 1;
          if (remainingIp <= 0) ipConnectionCounts.delete(ip);
          else ipConnectionCounts.set(ip, remainingIp);
        }
        return;
      }
      clients.delete(clientId);
      const remainingIp = (ipConnectionCounts.get(ip) || 1) - 1;
      if (remainingIp <= 0) ipConnectionCounts.delete(ip);
      else ipConnectionCounts.set(ip, remainingIp);
      removeFromRandomQueue(clientId, false);
      leaveCurrentRoom(client, 'disconnected').catch(() => {});
      broadcastLobbyUpdate();
      scheduleHeartbeat();
    };

    const initPromise = (async () => {
      const tokenSecrets = await getParticipantTokenSecrets();
      const incomingToken = extractSessionTokenFromRequest(req);
      const verifiedSession = incomingToken
        ? await verifyParticipantSessionToken(incomingToken, tokenSecrets)
        : null;
      const participantKey = verifiedSession ? verifiedSession.participantKey : `p_${randomHex(16)}`;
      const sessionRestored = Boolean(verifiedSession);
      const mintedSession = await mintParticipantSessionToken(participantKey, tokenSecrets);

      if (closedEarly || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        return;
      }

      client = {
        id: clientId,
        participantKey,
        randomPartnerKey: null,
        ip,
        country,
        ws,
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
        lastSeenAt: Date.now(),
        isAlive: true,
        createRoomTimestamps: [],
        signalTimestamps: []
      };

      clients.set(clientId, client);
      send(ws, {
        type: 'session:init',
        clientId,
        participantKey,
        sessionToken: mintedSession.sessionToken,
        sessionRestored,
        workerId: nodeConfig.workerId,
        lobby: getLobbyState()
      });
      broadcastLobbyUpdate(clientId);
      scheduleHeartbeat();
    })();

    ws.on('pong', () => {
      if (client) {
        client.isAlive = true;
        client.lastSeenAt = Date.now();
      }
    });
    ws.on('message', async (data) => {
      await initPromise;
      if (!client || closedEarly) return;
      client.isAlive = true;
      client.lastSeenAt = Date.now();
      handleMessage(client, data).catch((err) => {
        errorCount += 1;
        console.error('Discussion WS message error:', err);
        sendError(client, 'Signaling action could not be completed.');
      });
    });

    ws.on('close', cleanup);
    ws.on('error', () => {
      errorCount += 1;
      failedConnections += 1;
      cleanup();
    });
  });

  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const client of clients.values()) {
      const idleMs = now - (client.lastSeenAt || client.joinedAt || now);
      if (!client.isAlive && idleMs > heartbeatStaleMs * 1.5) {
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  edgeHeartbeatTimer = setInterval(() => {
    if (isCoordinatedMode() && !isCoordinator) {
      sendHeartbeatNow().catch(() => {});
    }
  }, edgeHeartbeatIntervalMs);

  if (isCoordinator) {
    healthMonitorTimer = setInterval(() => {
      const hasExternal = Array.from(workerRegistry.values()).some((w) => w.id !== 'local-primary' && w.enabled);
      if (hasExternal) {
        runHealthCheckAllCoordinator(false).catch(() => {});
      }
    }, healthMonitorIntervalMs);
  }

  wss.on('close', () => {
    clearInterval(heartbeat);
    if (edgeHeartbeatTimer) clearInterval(edgeHeartbeatTimer);
    if (healthMonitorTimer) clearInterval(healthMonitorTimer);
  });

  function attachRoutes(app, routeOptions = {}) {
    const exposeRootHealthRoute = routeOptions.exposeRootHealthRoute !== false;
    const handleHealthJson = (req, res) => {
      requestsHandled += 1;
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, workerId: nodeConfig.workerId, mode: 'multi-worker-node' });
    };
    // Public Worker endpoints for multi-Worker HTTP communication
    app.get('/api/discussion/health', handleHealthJson);
    if (exposeRootHealthRoute) {
      app.get('/health', handleHealthJson);
    }

    const handlePairConfirmRequest = async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const pairNonce = typeof body.pairNonce === 'string' ? body.pairNonce.trim() : '';
      const workerId = typeof body.workerId === 'string' ? body.workerId.trim() : '';
      const selfWorkerUrl = typeof body.selfWorkerUrl === 'string' ? body.selfWorkerUrl.trim() : '';
      const workerPublicKeyJwk = body.workerPublicKeyJwk || null;

      if (!/^[0-9a-f]{24,128}$/.test(pairNonce) || !workerId || !isValidEcdsaPublicKeyJwk(workerPublicKeyJwk)) {
        return res.status(400).json({ error: 'Invalid pairing confirmation payload.', code: 'BAD_REQUEST' });
      }
      const normSelf = normalizeWorkerBaseUrl(selfWorkerUrl, { allowInsecureLocalDev });
      if (!normSelf.ok) {
        return res.status(400).json({ error: normSelf.error, code: 'INVALID_WORKER_URL' });
      }
      const now = Date.now();
      for (const [k, row] of pendingPairings.entries()) {
        if (!row || row.expiresAt <= now) pendingPairings.delete(k);
      }
      const pending = pendingPairings.get(pairNonce);
      if (!pending || pending.expiresAt <= now || pending.workerId !== workerId || pending.workerUrl !== normSelf.httpOrigin) {
        return res.status(401).json({ error: 'No active pairing challenge matches this Worker.', code: 'PAIR_CONFIRM_REJECTED' });
      }
      pendingPairings.delete(pairNonce);
      const clusterAuth = await ensureCoordinatorAuth();
      const confirmMsg = `${pairNonce}:${workerId}:${normSelf.httpOrigin}:${workerPublicKeyJwk.x}:${workerPublicKeyJwk.y}`;
      const sig = await signEcdsaPayload(clusterAuth.coordPrivateKeyJwk, confirmMsg);
      return res.json({
        ok: true,
        pairNonce,
        workerId,
        selfWorkerUrl: normSelf.httpOrigin,
        sig
      });
    };

    app.use('/internal', async (req, res) => {
      requestsHandled += 1;
      if (isCoordinator && req.path === '/coord/pair-confirm' && req.method === 'POST') {
        return handlePairConfirmRequest(req, res);
      }

      const secrets = getAcceptedSecrets();
      const { webReq, bodyText, jsonBody } = expressReqToWebRequest(req, `/internal${req.path}`);
      let auth = await verifySignedRequest(webReq, bodyText, secrets, checkReplayNonce);
      if (!auth.ok && registeredCoordPubKeyJwk) {
        auth = await verifyEcdsaSignedRequest(webReq, bodyText, registeredCoordPubKeyJwk, checkReplayNonce);
      }

      if (!auth.ok && req.path === '/verify' && req.method === 'POST') {
        const envSecret = getEnvValue(env, 'WORKER_CLUSTER_SECRET');
        const isAlreadyPaired = Boolean(
          isCoordinator ||
          nodeConfig.secret ||
          envSecret ||
          registeredWorkerSecret ||
          registeredCoordPubKeyJwk
        );
        if (isAlreadyPaired) {
          return res.status(auth.status).json({ error: auth.error, code: auth.code });
        }
        if (!jsonBody || !isValidEcdsaPublicKeyJwk(jsonBody.coordPublicKeyJwk)) {
          return res.status(401).json({ error: 'Valid Coordinator ECDSA public key required for pairing.', code: 'UNAUTHORIZED' });
        }
        const ecdsaAuth = await verifyEcdsaSignedRequest(webReq, bodyText, jsonBody.coordPublicKeyJwk, checkReplayNonce);
        if (!ecdsaAuth.ok) {
          return res.status(ecdsaAuth.status).json({ error: ecdsaAuth.error, code: ecdsaAuth.code });
        }
        const pairNonce = typeof jsonBody.pairNonce === 'string' ? jsonBody.pairNonce.trim() : '';
        const incomingTransportSecret = typeof jsonBody.clusterTransportSecret === 'string' ? jsonBody.clusterTransportSecret.trim() : '';
        const incomingParticipantKey = typeof jsonBody.clusterParticipantKey === 'string' ? jsonBody.clusterParticipantKey.trim() : '';
        if (!/^[0-9a-f]{24,128}$/.test(pairNonce) || incomingTransportSecret.length < 32 || incomingParticipantKey.length < 32) {
          return res.status(400).json({ error: 'Valid pairing parameters required.', code: 'BAD_REQUEST' });
        }
        const normSelf = normalizeWorkerBaseUrl(jsonBody.selfWorkerUrl, { allowInsecureLocalDev });
        if (!normSelf.ok) {
          return res.status(400).json({ error: normSelf.error, code: 'INVALID_WORKER_URL' });
        }
        let reqOrigin = '';
        try {
          reqOrigin = new URL(webReq.url).origin;
        } catch {
          reqOrigin = '';
        }
        if (!reqOrigin || reqOrigin !== new URL(normSelf.httpOrigin).origin) {
          return res.status(400).json({ error: 'selfWorkerUrl does not match Worker request origin.', code: 'ORIGIN_MISMATCH' });
        }
        const normCoord = normalizeWorkerBaseUrl(jsonBody.coordinatorUrl, { allowInsecureLocalDev });
        if (!normCoord.ok) {
          return res.status(400).json({ error: normCoord.error, code: 'INVALID_COORDINATOR_URL' });
        }
        const workerKeys = await ensureWorkerKeyPair();
        const confirmUrl = `${normCoord.httpOrigin.replace(/\/+$/, '')}/internal/coord/pair-confirm`;
        let confirmData = null;
        try {
          const confirmRes = await fetch(confirmUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({
              pairNonce,
              workerId: jsonBody.workerId || nodeConfig.workerId,
              selfWorkerUrl: normSelf.httpOrigin,
              workerPublicKeyJwk: workerKeys.publicKeyJwk
            })
          });
          confirmData = await confirmRes.json().catch(() => null);
          if (!confirmRes.ok || !confirmData || !confirmData.ok || confirmData.pairNonce !== pairNonce) {
            return res.status(401).json({
              error: (confirmData && confirmData.error) || 'Coordinator declined pairing confirmation.',
              code: 'PAIR_CONFIRM_FAILED'
            });
          }
        } catch {
          return res.status(401).json({ error: 'Unable to verify pairing confirmation with Coordinator.', code: 'PAIR_CONFIRM_UNREACHABLE' });
        }
        const confirmMsg = `${pairNonce}:${jsonBody.workerId || nodeConfig.workerId}:${normSelf.httpOrigin}:${workerKeys.publicKeyJwk.x}:${workerKeys.publicKeyJwk.y}`;
        const confirmSigValid = await verifyEcdsaPayload(jsonBody.coordPublicKeyJwk, confirmMsg, confirmData.sig);
        if (!confirmSigValid) {
          return res.status(401).json({ error: 'Coordinator confirmation signature failed verification.', code: 'PAIR_CONFIRM_INVALID_SIG' });
        }
      } else if (!auth.ok) {
        return res.status(auth.status).json({ error: auth.error, code: auth.code });
      }

      if (req.path.startsWith('/coord/') && isCoordinator) {
        const result = await handleLocalCoordInternal(`/internal${req.path}`, req.method, jsonBody, new URL(webReq.url).searchParams);
        return res.status(result.status).json(result.data);
      }
      const result = await handleLocalEdgeInternal(`/internal${req.path}`, req.method, jsonBody);
      return res.status(result.status).json(result.data);
    });

    if (!isCoordinator) return;

    // Pages Coordinator & Primary Edge Proxy Routes (HMAC enforced!)
    app.use('/api/discussion/coord', async (req, res) => {
      const secrets = getAcceptedSecrets();
      const forwardPath = req.path.startsWith('/internal/coord/') ? req.path : `/internal/coord${req.path}`;
      if (forwardPath === '/internal/coord/pair-confirm' && req.method === 'POST') {
        return handlePairConfirmRequest(req, res);
      }
      const { webReq, bodyText, jsonBody } = expressReqToWebRequest(req, forwardPath);
      const auth = await verifySignedRequest(webReq, bodyText, secrets, checkReplayNonce);
      if (!auth.ok) {
        return res.status(auth.status).json({ error: auth.error, code: auth.code });
      }
      const result = await handleLocalCoordInternal(forwardPath, req.method, jsonBody, new URL(webReq.url).searchParams);
      return res.status(result.status).json(result.data);
    });

    app.use('/api/discussion/edge/primary', async (req, res) => {
      const secrets = getAcceptedSecrets();
      const forwardPath = req.path.startsWith('/internal/') ? req.path : `/internal${req.path}`;
      const { webReq, bodyText, jsonBody } = expressReqToWebRequest(req, forwardPath);
      const auth = await verifySignedRequest(webReq, bodyText, secrets, checkReplayNonce);
      if (!auth.ok) {
        return res.status(auth.status).json({ error: auth.error, code: auth.code });
      }
      const result = await handleLocalEdgeInternal(forwardPath, req.method, jsonBody);
      return res.status(result.status).json(result.data);
    });

    // Admin Endpoints
    app.get('/api/discussion/admin/status', async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const cfg = isAdminConfigured();
      const session = await requireAdmin(req);
      await ensureCoordinatorAuth();
      res.json({
        adminConfigured: cfg.configured,
        authSource: cfg.source,
        authenticated: Boolean(session),
        clusterSecretConfigured: true,
        clusterAuthMode: 'auto-ecdsa-hmac'
      });
    });

    app.post('/api/discussion/admin/bootstrap', async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const cfg = isAdminConfigured();
      if (cfg.configured) {
        return res.status(409).json({ error: 'Admin credentials are already configured.', code: 'ADMIN_ALREADY_CONFIGURED' });
      }
      const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';
      if (password.length < 10 || password.length > 128) {
        return res.status(400).json({ error: 'Choose an admin password between 10 and 128 characters.', code: 'WEAK_PASSWORD' });
      }
      adminPasswordHash = await hashPasswordPbkdf2(password);
      const token = await mintAdminToken(sessionSigningKey);
      return res.json({ ok: true, token, expiresInSec: 7200 });
    });

    app.post('/api/discussion/admin/login', async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const cfg = isAdminConfigured();
      if (!cfg.configured) {
        return res.status(409).json({ error: 'Admin setup has not been completed yet.', code: 'ADMIN_NOT_CONFIGURED' });
      }
      const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';
      if (!password) return res.status(400).json({ error: 'Password is required.', code: 'BAD_REQUEST' });

      const envPwd = getEnvValue(env, 'DISCUSSION_ADMIN_PASSWORD');
      const valid = envPwd
        ? constantTimeEqualStrings(password, envPwd)
        : await verifyPasswordPbkdf2(password, adminPasswordHash);
      if (!valid) return res.status(401).json({ error: 'Incorrect admin password.', code: 'INVALID_CREDENTIALS' });
      const token = await mintAdminToken(sessionSigningKey);
      return res.json({ ok: true, token, expiresInSec: 7200 });
    });

    const handleWorkersList = async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!(await requireAdmin(req))) return res.status(401).json({ error: 'Admin authentication required.', code: 'UNAUTHORIZED' });
      const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
      pagesOriginCached = `${proto}://${req.headers.host}`;
      await syncEnvWorkersCoordinator();
      await activateAdminWatchOnCluster(120000);
      await probeWorkersForLiveView(2000);
      return res.json(buildNetworkSummary());
    };

    const handleWorkersHealthCheck = async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!(await requireAdmin(req))) return res.status(401).json({ error: 'Admin authentication required.', code: 'UNAUTHORIZED' });
      await runHealthCheckAllCoordinator(true);
      scheduleAdminBroadcast();
      return res.json({ ok: true, ...buildNetworkSummary() });
    };

    const handleWorkersAdd = async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!(await requireAdmin(req))) return res.status(401).json({ error: 'Admin authentication required.', code: 'UNAUTHORIZED' });
      const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
      const origin = `${proto}://${req.headers.host}`;
      pagesOriginCached = origin;
      ensureLocalPrimaryRecord(origin);

      const norm = normalizeWorkerBaseUrl(req.body && req.body.url, { allowInsecureLocalDev });
      if (!norm.ok) return res.status(400).json({ error: norm.error, code: 'INVALID_WORKER_URL' });
      if (norm.httpOrigin === origin) {
        return res.status(400).json({ error: 'Cannot register main origin as an external Worker.', code: 'SELF_REGISTRATION_BLOCKED' });
      }

      const freshW1 = getWorker1UrlConfig(env, { allowInsecureLocalDev });
      if (freshW1.ok && norm.httpOrigin === freshW1.httpOrigin) {
        return res.status(400).json({ error: 'Worker 1 (Coordinator) is already registered as the primary node.', code: 'SELF_REGISTRATION_BLOCKED' });
      }

      const workerId = await deriveWorkerIdFromUrl(norm.httpOrigin);
      if (workerRegistry.has(workerId)) {
        return res.status(409).json({ error: 'Worker endpoint is already registered.', code: 'ALREADY_REGISTERED' });
      }

      const label = sanitizeWorkerLabel(req.body && req.body.label, norm.host);
      const maxConnections = clampMaxConnections(req.body && req.body.maxConnections, DEFAULT_WORKER_MAX_CONNECTIONS);
      const coordUrl = nodeConfig.coordinatorUrl || (freshW1.ok ? freshW1.httpOrigin : '') || `${origin}/api/discussion/coord`;

      const vRes = await verifyExternalWorker(workerId, norm.httpOrigin, coordUrl);
      if (!vRes.ok) {
        return res.status(422).json({ error: vRes.error, code: vRes.code || 'VERIFICATION_FAILED' });
      }

      const now = Date.now();
      const vh = vRes.health || {};
      const workerRecord = {
        id: workerId,
        url: norm.httpOrigin,
        wsUrl: norm.wsUrl,
        label,
        source: 'runtime',
        envKey: null,
        enabled: true,
        status: 'online',
        activeConnections: Number(vh.connections || 0),
        maxConnections,
        roomsCount: Number(vh.rooms || 0),
        publicRoomCount: Number(vh.publicRoomLocalCount || 0),
        queueLength: Number(vh.queueLength || 0),
        lobbyCount: Number(vh.lobbyCount || 0),
        randomSessionCount: Number(vh.randomSessionCount || 0),
        activeRandomSessions: Number(vh.activeRandomSessions || 0),
        customClientCount: Number(vh.customClientCount || 0),
        customPublicClients: Number(vh.customPublicClients || 0),
        customPrivateClients: Number(vh.customPrivateClients || 0),
        publicCustomRoomsCount: Number(vh.publicCustomRoomsCount || 0),
        privateRoomsCount: Number(vh.privateRoomsCount || 0),
        voiceJoinedCount: Number(vh.voiceJoinedCount || 0),
        textConversationsCount: Number(vh.textConversationsCount || 0),
        startedAt: vh.startedAt ? Number(vh.startedAt) : 0,
        uptimeMs: Number(vh.uptimeMs || 0),
        requestsHandled: Number(vh.requestsHandled || 0),
        workerErrorCount: Number(vh.errorCount || 0),
        probeErrorCount: 0,
        errorCount: Number(vh.errorCount || 0),
        failedConnections: Number(vh.failedConnections || 0),
        latencyMs: vRes.latencyMs || 0,
        consecutiveErrors: 0,
        recentErrors: 0,
        lastError: null,
        lastErrorAt: null,
        cooldownUntil: null,
        quotaWarning: Boolean(vh.storageQuotaExceeded),
        lastHeartbeatAt: now,
        lastTelemetryAt: now,
        lastCheckedAt: now,
        verifiedAt: now,
        createdAt: now,
        updatedAt: now
      };
      workerRegistry.set(workerId, workerRecord);
      updateWorkerSessionRefs(workerId, vh.randomRoomHashes, vh.textSessionHashes);
      nodeConfig.clusterActive = true;
      pushClusterLobby();
      if (isAdminWatchActive()) {
        await activateAdminWatchOnCluster(120000);
        scheduleAdminBroadcast();
      }

      return res.status(201).json({
        ok: true,
        worker: sanitizeWorkerPublicView(workerRecord),
        ...buildNetworkSummary()
      });
    };

    const handleWorkerDelete = async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!(await requireAdmin(req))) return res.status(401).json({ error: 'Admin authentication required.', code: 'UNAUTHORIZED' });
      const targetId = decodeURIComponent(req.params.workerId || '');
      if (!targetId || targetId === 'local-primary') {
        return res.status(400).json({ error: 'Primary Node cannot be deleted.', code: 'CANNOT_DELETE_PRIMARY' });
      }
      const w = workerRegistry.get(targetId);
      if (!w) return res.status(404).json({ error: 'Worker not found.', code: 'WORKER_NOT_FOUND' });
      if (w.source === 'env') {
        return res.status(409).json({ error: 'Environment-configured Workers must be removed via env settings.', code: 'ENV_MANAGED_WORKER' });
      }
      workerRegistry.delete(targetId);
      pruneDeadWorkerInCoordinator(targetId);
      if (w.url && w.url.startsWith('http')) {
        const clusterAuth = await ensureCoordinatorAuth();
        await signedWorkerFetch(w.url, '/internal/unpair', {
          method: 'POST',
          body: { workerId: w.id },
          secret: clusterAuth.clusterTransportSecret,
          ecdsaPrivateKeyJwk: clusterAuth.coordPrivateKeyJwk,
          senderId: 'coord:registry',
          timeoutMs: 3000
        }).catch(() => {});
      }
      nodeConfig.clusterActive = Array.from(workerRegistry.values()).some((item) => item.id !== 'local-primary' && item.enabled);
      scheduleAdminBroadcast();
      return res.json({ ok: true, ...buildNetworkSummary() });
    };

    app.get('/api/discussion/workers', handleWorkersList);
    app.post('/api/discussion/workers', handleWorkersAdd);
    app.post('/api/discussion/workers/health-check', handleWorkersHealthCheck);
    app.delete('/api/discussion/workers/:workerId', handleWorkerDelete);

    app.get('/api/discussion/admin/workers', handleWorkersList);
    app.post('/api/discussion/admin/workers', handleWorkersAdd);
    app.post('/api/discussion/admin/workers/health-check', handleWorkersHealthCheck);
    app.delete('/api/discussion/admin/workers/:workerId', handleWorkerDelete);
  }

  return {
    wss,
    adminWss,
    attachRoutes,
    dispatchIceConfigForRequest,
    runHealthCheckAllCoordinator,
    getStats: () => ({
      connections: clients.size,
      rooms: rooms.size,
      randomQueue: randomQueue.length
    }),
    shutdown: () => {
      clearInterval(heartbeat);
      if (edgeHeartbeatTimer) clearInterval(edgeHeartbeatTimer);
      if (healthMonitorTimer) clearInterval(healthMonitorTimer);
      if (heartbeatDebounceTimer) clearTimeout(heartbeatDebounceTimer);
      if (adminTelemetryTimer) clearTimeout(adminTelemetryTimer);
      if (httpServer && typeof httpServer.off === 'function') {
        httpServer.off('upgrade', handleHttpUpgrade);
      }
      for (const clientWs of wss.clients) {
        try {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(1012, 'Server restarting');
          } else {
            clientWs.terminate();
          }
        } catch {
          // ignore
        }
      }
      wss.close();
      if (adminWss) {
        for (const aWs of adminWss.clients) {
          try {
            if (aWs.readyState === WebSocket.OPEN) {
              aWs.close(1012, 'Server restarting');
            } else {
              aWs.terminate();
            }
          } catch {
            // ignore
          }
        }
        adminWss.close();
      }
    }
  };
}
