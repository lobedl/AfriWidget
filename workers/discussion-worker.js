import { DurableObject } from 'cloudflare:workers';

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
const STUN_URL_PATTERN = /^stuns?:[^\s]+$/i;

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

function buildWorkerIceConfigResponse(request, env, isOptions = false) {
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
  const rawStun = String((env && env.STUN_URLS) || '').trim();
  const customStun = rawStun
    ? rawStun.split(',').map((u) => u.trim()).filter((u) => STUN_URL_PATTERN.test(u))
    : [];
  const stunUrls = customStun.length > 0 ? customStun : DEFAULT_STUN_URLS;
  return new Response(
    JSON.stringify({
      iceServers: [{ urls: stunUrls }],
      iceMode: 'stun-only',
      stunSource: customStun.length > 0 ? 'custom-env' : 'default-google-stun',
      wsConfigured: true,
      wsMode: 'worker',
      wsDiagnostic: {
        status: 'ok',
        message: 'Cloudflare Worker STUN-only WebRTC signaling ready.'
      },
      wsUrl: null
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

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function jsonErrorResponse(status, code, error, extraHeaders = {}) {
  return new Response(
    JSON.stringify({ error, code }),
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Robots-Tag': 'noindex, nofollow',
        ...extraHeaders
      }
    }
  );
}

export class DiscussionHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.clients = new Map();
    this.ipConnectionCounts = new Map();
    this.rooms = new Map();
    this.randomQueue = [];
    this.storageQuotaExceeded = false;

    // Answer heartbeats at the edge without waking the Durable Object from hibernation
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(PING_MESSAGE, PONG_MESSAGE)
    );

    this.ctx.blockConcurrencyWhile(async () => {
      this.rehydrateFromStorage();
    });
  }

  rehydrateFromStorage() {
    try {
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
          kicked_ids TEXT NOT NULL DEFAULT '[]'
        );
        CREATE TABLE IF NOT EXISTS random_queue (
          client_id TEXT PRIMARY KEY,
          queued_at INTEGER NOT NULL
        );
      `);

      this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO rooms
         (id, name, topic, mode, access, permanent, creator_id, created_at, partner_disconnected, kicked_ids)
         VALUES (?, ?, ?, ?, ?, 1, NULL, ?, 0, '[]')`,
        PUBLIC_ROOM_ID,
        'Public Lounge',
        'Open community voice and text discussion',
        'public',
        'public',
        Date.now()
      );

      this.clients.clear();
      this.ipConnectionCounts.clear();
      this.rooms.clear();
      this.randomQueue = [];

      const activeSockets = this.ctx.getWebSockets();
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
            // ignore close error
          }
          continue;
        }
        const client = {
          id: meta.id,
          ip: meta.ip || 'unknown',
          ws,
          username: meta.username || null,
          roomId: meta.roomId || null,
          inRandomQueue: Boolean(meta.inRandomQueue),
          voiceJoined: Boolean(meta.voiceJoined),
          micActive: Boolean(meta.micActive),
          muted: meta.muted !== false,
          hostMuted: Boolean(meta.hostMuted),
          speaking: false,
          joinedAt: meta.joinedAt || Date.now(),
          createRoomTimestamps: [],
          signalTimestamps: []
        };
        this.clients.set(client.id, client);
        this.ipConnectionCounts.set(client.ip, (this.ipConnectionCounts.get(client.ip) || 0) + 1);
      }

      const roomRows = this.ctx.storage.sql.exec('SELECT * FROM rooms').toArray();
      for (const row of roomRows) {
        let kickedArr = [];
        try {
          const parsed = JSON.parse(row.kicked_ids || '[]');
          if (Array.isArray(parsed)) kickedArr = parsed;
        } catch {
          kickedArr = [];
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
        this.rooms.set(room.id, room);
      }

      for (const client of this.clients.values()) {
        if (client.roomId) {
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
        if (client && client.username && !client.roomId) {
          this.randomQueue.push(client.id);
          client.inRandomQueue = true;
        } else {
          this.ctx.storage.sql.exec('DELETE FROM random_queue WHERE client_id = ?', row.client_id);
        }
      }

      this.storageQuotaExceeded = false;
    } catch (err) {
      if (isQuotaOrLimitError(err)) {
        this.storageQuotaExceeded = true;
      }
      console.error('DiscussionHub rehydration failed:', err);
    }
  }

  buildParticipantFromClient(client) {
    return {
      id: client.id,
      username: client.username,
      muted: Boolean(client.muted || client.hostMuted),
      hostMuted: Boolean(client.hostMuted),
      speaking: Boolean(client.speaking && !client.muted && !client.hostMuted),
      voiceJoined: Boolean(client.voiceJoined),
      micActive: Boolean(client.micActive),
      joinedAt: client.joinedAt
    };
  }

  saveClientAttachment(client) {
    try {
      client.ws.serializeAttachment({
        id: client.id,
        ip: client.ip,
        username: client.username,
        roomId: client.roomId,
        inRandomQueue: Boolean(client.inRandomQueue),
        voiceJoined: Boolean(client.voiceJoined),
        micActive: Boolean(client.micActive),
        muted: Boolean(client.muted),
        hostMuted: Boolean(client.hostMuted),
        joinedAt: client.joinedAt
      });
    } catch {
      // ignore if socket is already closing/closed
    }
  }

  persistRoom(room) {
    if (!room) return;
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO rooms
       (id, name, topic, mode, access, permanent, creator_id, created_at, partner_disconnected, kicked_ids)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      room.id,
      room.name,
      room.topic,
      room.mode,
      room.access,
      room.permanent ? 1 : 0,
      room.creatorId || null,
      room.createdAt,
      room.partnerDisconnected ? 1 : 0,
      JSON.stringify(Array.from(room.kickedIds))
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

  serializeParticipant(p) {
    return {
      id: p.id,
      username: p.username,
      muted: Boolean(p.muted || p.hostMuted),
      hostMuted: Boolean(p.hostMuted),
      speaking: Boolean(p.speaking && !p.muted && !p.hostMuted),
      voiceJoined: Boolean(p.voiceJoined),
      micActive: Boolean(p.micActive),
      joinedAt: p.joinedAt
    };
  }

  serializeRoomSnapshot(room, viewerId) {
    return {
      id: room.id,
      name: room.name,
      topic: room.topic,
      mode: room.mode,
      access: room.access,
      permanent: Boolean(room.permanent),
      creatorId: room.creatorId,
      isCreator: Boolean(room.creatorId && room.creatorId === viewerId),
      participantCount: room.participants.size,
      participants: Array.from(room.participants.values()).map((p) => this.serializeParticipant(p)),
      partnerDisconnected: Boolean(room.partnerDisconnected)
    };
  }

  getLobbyState() {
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
      randomQueueCount: this.randomQueue.length,
      publicRooms: customPublicRooms
    };
  }

  broadcastLobbyUpdate() {
    const payload = JSON.stringify(this.getLobbyState());
    for (const client of this.clients.values()) {
      // Only send lobby updates to clients not currently inside a room to save free-tier messages
      if (!client.roomId && client.ws.readyState === WebSocket.OPEN) {
        try {
          client.ws.send(payload);
        } catch {
          // ignore closed socket
        }
      }
    }
  }

  broadcastToRoom(room, payload, excludeClientId = null) {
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

    if (client) {
      if (client.inRandomQueue) {
        client.inRandomQueue = false;
        this.saveClientAttachment(client);
      }
      if (notify && removed) {
        this.send(client.ws, { type: 'random:cancelled' });
      }
    }
    return removed;
  }

  leaveCurrentRoom(client, reason = 'left') {
    if (!client.roomId) return false;
    const room = this.rooms.get(client.roomId);
    client.roomId = null;
    client.voiceJoined = false;
    client.micActive = false;
    client.muted = true;
    client.hostMuted = false;
    client.speaking = false;
    this.saveClientAttachment(client);

    if (!room) return false;

    const participant = room.participants.get(client.id);
    if (!participant) return false;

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

    // If custom room creator leaves while others remain, promote longest-standing member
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

    // Auto-close temporary rooms when empty
    if (!room.permanent && room.participants.size === 0) {
      this.rooms.delete(room.id);
      this.deleteRoomRow(room.id);
    } else if (!room.permanent) {
      this.persistRoom(room);
    }

    return true;
  }

  joinRoom(client, room) {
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
      this.leaveCurrentRoom(client, 'switched');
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
    client.voiceJoined = false;
    client.micActive = false;
    client.muted = true;
    client.hostMuted = false;
    client.speaking = false;
    client.joinedAt = now;
    this.saveClientAttachment(client);

    const participant = this.buildParticipantFromClient(client);
    room.participants.set(client.id, participant);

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
    return true;
  }

  tryMatchRandomPair() {
    for (let i = this.randomQueue.length - 1; i >= 0; i--) {
      const id = this.randomQueue[i];
      const c = this.clients.get(id);
      if (!c || c.ws.readyState !== WebSocket.OPEN || !c.username || c.roomId) {
        this.randomQueue.splice(i, 1);
        this.deleteQueueRow(id);
        if (c && c.inRandomQueue) {
          c.inRandomQueue = false;
          this.saveClientAttachment(c);
        }
      }
    }

    while (this.randomQueue.length >= 2) {
      const idA = this.randomQueue.shift();
      const idB = this.randomQueue.shift();
      if (idA) this.deleteQueueRow(idA);
      if (idB) this.deleteQueueRow(idB);
      if (!idA || !idB || idA === idB) continue;

      const clientA = this.clients.get(idA);
      const clientB = this.clients.get(idB);
      if (!clientA || !clientB) {
        if (clientA && clientA.ws.readyState === WebSocket.OPEN) {
          this.randomQueue.unshift(idA);
          this.addQueueRow(idA);
        }
        if (clientB && clientB.ws.readyState === WebSocket.OPEN) {
          this.randomQueue.unshift(idB);
          this.addQueueRow(idB);
        }
        continue;
      }

      const now = Date.now();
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

      for (const c of [clientA, clientB]) {
        c.inRandomQueue = false;
        c.roomId = roomId;
        c.voiceJoined = false;
        c.micActive = false;
        c.muted = true;
        c.hostMuted = false;
        c.speaking = false;
        c.joinedAt = now;
        this.saveClientAttachment(c);
        room.participants.set(c.id, this.buildParticipantFromClient(c));
      }

      this.send(clientA.ws, {
        type: 'random:matched',
        room: this.serializeRoomSnapshot(room, clientA.id)
      });
      this.send(clientB.ws, {
        type: 'random:matched',
        room: this.serializeRoomSnapshot(room, clientB.id)
      });
    }

    this.broadcastLobbyUpdate();
  }

  handleRandomJoin(client) {
    if (!client.username) {
      this.sendError(client, 'Enter a username before starting Random Connect.', 'USERNAME_REQUIRED');
      return;
    }

    if (client.roomId) {
      this.leaveCurrentRoom(client, 'requeued');
    }

    if (!this.randomQueue.includes(client.id)) {
      this.randomQueue.push(client.id);
      this.addQueueRow(client.id);
    }
    client.inRandomQueue = true;
    this.saveClientAttachment(client);

    this.send(client.ws, {
      type: 'random:queued',
      queueCount: this.randomQueue.length
    });

    this.tryMatchRandomPair();
  }

  handleMessage(client, rawData) {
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

    switch (msg.type) {
      case 'ping': {
        this.send(client.ws, { type: 'pong', ts: Date.now() });
        return;
      }

      case 'set-username': {
        const username = sanitizeUsername(msg.username);
        if (!username) {
          this.sendError(client, 'Username must be 2 to 24 characters using letters, numbers, spaces, dots, hyphens, or underscores.');
          return;
        }
        const previous = client.username;
        client.username = username;
        this.saveClientAttachment(client);

        let needLobbyUpdate = false;
        if (client.roomId) {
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
              needLobbyUpdate = true;
            }
          }
        }

        this.send(client.ws, {
          type: 'username:accepted',
          clientId: client.id,
          username
        });
        if (needLobbyUpdate) {
          this.broadcastLobbyUpdate();
        }
        return;
      }

      case 'room:join': {
        const roomId = sanitizeRoomId(msg.roomId);
        if (!roomId) {
          this.sendError(client, 'Invalid room code.');
          return;
        }
        const room = this.rooms.get(roomId);
        if (!room) {
          this.sendError(client, 'That room does not exist or has already closed.', 'ROOM_NOT_FOUND');
          return;
        }
        if (room.mode === 'random') {
          this.sendError(client, 'Random Connect sessions cannot be joined directly.', 'FORBIDDEN');
          return;
        }
        this.joinRoom(client, room);
        return;
      }

      case 'room:leave': {
        const removedQueue = this.removeFromRandomQueue(client.id, false);
        const left = this.leaveCurrentRoom(client, 'left');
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
        this.joinRoom(client, room);
        return;
      }

      case 'random:join': {
        this.handleRandomJoin(client);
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
        this.handleRandomJoin(client);
        return;
      }

      case 'voice:state': {
        if (!client.roomId) return;
        const room = this.rooms.get(client.roomId);
        if (!room) return;
        const participant = room.participants.get(client.id);
        if (!participant) return;

        let attachmentDirty = false;
        if (typeof msg.voiceJoined === 'boolean' && participant.voiceJoined !== msg.voiceJoined) {
          participant.voiceJoined = msg.voiceJoined;
          client.voiceJoined = msg.voiceJoined;
          attachmentDirty = true;
        }
        if (typeof msg.micActive === 'boolean' && participant.micActive !== msg.micActive) {
          participant.micActive = msg.micActive;
          client.micActive = msg.micActive;
          attachmentDirty = true;
        }
        if (typeof msg.muted === 'boolean') {
          const nextMuted = participant.hostMuted ? true : msg.muted;
          if (participant.muted !== nextMuted) {
            participant.muted = nextMuted;
            client.muted = nextMuted;
            attachmentDirty = true;
          }
        }
        if (typeof msg.speaking === 'boolean') {
          participant.speaking = (!participant.muted && !participant.hostMuted && participant.micActive) ? msg.speaking : false;
          client.speaking = participant.speaking;
        }

        if (attachmentDirty) {
          this.saveClientAttachment(client);
        }

        this.broadcastToRoom(room, {
          type: 'participant:updated',
          roomId: room.id,
          participant: this.serializeParticipant(participant)
        });
        return;
      }

      case 'host:mute': {
        if (!client.roomId) return;
        const room = this.rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          this.sendError(client, 'Only the room creator can mute participants.', 'FORBIDDEN');
          return;
        }
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        if (!targetId || targetId === client.id) return;
        const targetParticipant = room.participants.get(targetId);
        const targetClient = this.clients.get(targetId);
        if (!targetParticipant || !targetClient) return;

        const shouldMute = msg.muted !== false;
        targetParticipant.hostMuted = shouldMute;
        targetClient.hostMuted = shouldMute;
        if (shouldMute) {
          targetParticipant.muted = true;
          targetParticipant.speaking = false;
          targetClient.muted = true;
          targetClient.speaking = false;
        }
        this.saveClientAttachment(targetClient);

        this.send(targetClient.ws, {
          type: 'moderation:muted',
          roomId: room.id,
          muted: shouldMute,
          by: client.username
        });

        this.broadcastToRoom(room, {
          type: 'participant:updated',
          roomId: room.id,
          moderatedBy: client.username,
          participant: this.serializeParticipant(targetParticipant)
        });
        return;
      }

      case 'host:kick': {
        if (!client.roomId) return;
        const room = this.rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          this.sendError(client, 'Only the room creator can remove participants.', 'FORBIDDEN');
          return;
        }
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        if (!targetId || targetId === client.id) return;
        const targetParticipant = room.participants.get(targetId);
        const targetClient = this.clients.get(targetId);
        if (!targetParticipant || !targetClient) return;

        room.kickedIds.add(targetId);
        this.persistRoom(room);
        this.leaveCurrentRoom(targetClient, 'kicked');

        this.send(targetClient.ws, {
          type: 'moderation:kicked',
          roomId: room.id,
          roomName: room.name,
          by: client.username
        });
        this.broadcastLobbyUpdate();
        return;
      }

      case 'host:close': {
        if (!client.roomId) return;
        const room = this.rooms.get(client.roomId);
        if (!room || room.mode !== 'custom' || room.creatorId !== client.id) {
          this.sendError(client, 'Only the room creator can close this room.', 'FORBIDDEN');
          return;
        }
        const memberIds = Array.from(room.participants.keys());
        for (const memberId of memberIds) {
          const memberClient = this.clients.get(memberId);
          if (memberClient) {
            memberClient.roomId = null;
            memberClient.voiceJoined = false;
            memberClient.micActive = false;
            memberClient.muted = true;
            memberClient.hostMuted = false;
            memberClient.speaking = false;
            this.saveClientAttachment(memberClient);
            this.send(memberClient.ws, {
              type: 'room:closed',
              roomId: room.id,
              roomName: room.name,
              by: client.username
            });
          }
        }
        room.participants.clear();
        this.rooms.delete(room.id);
        this.deleteRoomRow(room.id);
        this.broadcastLobbyUpdate();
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
        const room = this.rooms.get(client.roomId);
        if (!room || !room.participants.has(client.id)) return;

        const targetId = typeof msg.toId === 'string' ? msg.toId : '';
        if (!targetId || targetId === client.id || !room.participants.has(targetId)) {
          return;
        }

        const targetClient = this.clients.get(targetId);
        if (!targetClient || targetClient.roomId !== client.roomId) return;

        if (msg.type === 'rtc:ice-candidate') {
          if (!msg.candidate || typeof msg.candidate !== 'object') return;
          const candStr = typeof msg.candidate.candidate === 'string' ? msg.candidate.candidate.slice(0, 2048) : '';
          this.send(targetClient.ws, {
            type: 'rtc:ice-candidate',
            roomId: room.id,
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
          this.send(targetClient.ws, {
            type: msg.type,
            roomId: room.id,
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

    const removedQueue = this.removeFromRandomQueue(client.id, false);
    const leftRoom = this.leaveCurrentRoom(client, 'disconnected');
    if (removedQueue || leftRoom) {
      this.broadcastLobbyUpdate();
    }
  }

  async fetch(request) {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return jsonErrorResponse(426, 'UPGRADE_REQUIRED', 'Expected Upgrade: websocket', {
        Upgrade: 'websocket'
      });
    }

    if (this.storageQuotaExceeded) {
      return jsonErrorResponse(
        429,
        'QUOTA_EXCEEDED',
        'Live discussion free-tier quota has been reached. Please try again later.',
        { 'Retry-After': '60' }
      );
    }

    const ip = getClientIp(request);
    const currentIpCount = this.ipConnectionCounts.get(ip) || 0;
    if (this.clients.size >= MAX_CONNECTIONS || currentIpCount >= MAX_CONNECTIONS_PER_IP) {
      return jsonErrorResponse(
        429,
        'CONNECTION_LIMIT',
        'Live discussion server is at capacity. Please try again in a moment.',
        { 'Retry-After': '30' }
      );
    }

    try {
      const pair = new WebSocketPair();
      const [clientWs, serverWs] = Object.values(pair);

      this.ctx.acceptWebSocket(serverWs);

      const clientId = crypto.randomUUID();
      const client = {
        id: clientId,
        ip,
        ws: serverWs,
        username: null,
        roomId: null,
        inRandomQueue: false,
        voiceJoined: false,
        micActive: false,
        muted: true,
        hostMuted: false,
        speaking: false,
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
        lobby: this.getLobbyState()
      });

      return new Response(null, {
        status: 101,
        webSocket: clientWs
      });
    } catch (err) {
      const isQuota = isQuotaOrLimitError(err);
      if (isQuota) this.storageQuotaExceeded = true;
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
      this.handleMessage(client, rawData);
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
      this.cleanupSocket(ws);
    } catch (err) {
      console.error('DiscussionHub webSocketClose error:', err);
    }
  }

  async webSocketError(ws) {
    try {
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
        return buildWorkerIceConfigResponse(request, env, true);
      }
      if (request.method === 'GET') {
        return buildWorkerIceConfigResponse(request, env, false);
      }
      return jsonErrorResponse(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    }

    if (url.pathname === '/health') {
      return new Response(
        JSON.stringify({ ok: true, mode: 'stun-only-hibernation' }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow'
          }
        }
      );
    }

    if (url.pathname === '/ws/discussion' || url.pathname === '/') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return jsonErrorResponse(426, 'UPGRADE_REQUIRED', 'Expected WebSocket upgrade on /ws/discussion.', {
          Upgrade: 'websocket'
        });
      }

      if (!env || !env.DISCUSSION_HUB) {
        return jsonErrorResponse(
          503,
          'DO_BINDING_MISSING',
          'DISCUSSION_HUB Durable Object binding is not configured.'
        );
      }

      try {
        const id = env.DISCUSSION_HUB.idFromName('global');
        const stub = env.DISCUSSION_HUB.get(id);
        return await stub.fetch(request);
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
