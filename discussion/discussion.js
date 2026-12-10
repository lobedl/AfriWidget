(function () {
  'use strict';

  const DEFAULT_ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
  ];
  const STORAGE_USERNAME_KEY = 'afriwidget_discussion_username';
  const STORAGE_THEME_KEY = 'afriwidget_discussion_theme';
  const STORAGE_SESSION_KEY = 'afriwidget_discussion_rc_session';
  const RECONNECT_MAX_MS = 8000;
  const SPEAK_THRESHOLD = 0.024;
  const SPEAK_HANG_MS = 450;

  const ICE_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
  const WS_HANDSHAKE_TIMEOUT_MS = 8000;
  const ICE_CONNECT_WATCHDOG_MS = 12000;
  const ICE_DISCONNECT_GRACE_MS = 1800;
  const P2P_RECONNECT_DELAYS_MS = [1200, 2500, 4000, 6000, 8000];
  const P2P_MAX_RECONNECT_ATTEMPTS = P2P_RECONNECT_DELAYS_MS.length;
  const MAX_DIAG_LOGS = 120;
  const IS_AR = Boolean(
    (typeof document !== 'undefined' && document.documentElement && String(document.documentElement.getAttribute('lang') || '').toLowerCase().split('-')[0] === 'ar') ||
    (typeof window !== 'undefined' && window.location && /^\/ar\//.test(window.location.pathname))
  );
  function dt(enText, arText) {
    return IS_AR ? arText : enText;
  }

  const state = {
    ws: null,
    wsUrl: null,
    wsCandidates: [],
    wsCandidateIndex: 0,
    wsConfigured: false,
    wsMode: 'same-origin',
    wsDiagnostic: null,
    wsPrimaryFailed: false,
    wsTrySameOriginFallback: false,
    wsHandshakeTimer: null,
    wsOpenedOnce: false,
    wsConsecutiveFailures: 0,
    wsLastTarget: '',
    wsLastError: '',
    isUnloading: false,
    iceServers: DEFAULT_ICE_SERVERS,
    iceServersLoadedAt: 0,
    stunSource: 'default-google-stun',
    iceConfigError: '',
    clientId: null,
    participantKey: null,
    sessionToken: '',
    username: '',
    connected: false,
    reconnectDelay: 1000,
    reconnectTimer: null,
    heartbeatTimer: null,
    lobby: {
      publicRoomCount: 0,
      onlineCount: 0,
      publicRooms: []
    },
    inRandomQueue: false,
    queueStartedAt: 0,
    queueTimer: null,
    room: null,
    participants: new Map(),
    peers: new Map(),
    peerInitPromises: new Map(),
    peerReconnectCounts: new Map(),
    peerReconnectTimers: new Map(),
    skippedPeers: new Set(),
    localStream: null,
    micActive: false,
    muted: true,
    hostMuted: false,
    speaking: false,
    audioCtx: null,
    analyserTimer: null,
    lastSpeakSignalAt: 0,
    autoplayBlocked: false,
    lastVoiceError: '',
    diagLogs: [],
    pendingAction: null,
    callStartedAt: 0,
    callTimerInterval: null,
    callChatOpen: false,
    mobileRoomTab: 'stage',
    unreadMessages: 0,
    textChatActive: false,
    lastTextChatPingAt: 0,
    theme: 'light'
  };

  function rtcLog(stage, detail, level) {
    const entry = {
      ts: new Date().toISOString(),
      stage: String(stage || 'rtc'),
      level: level || 'info',
      detail: detail && typeof detail === 'object' ? detail : { message: String(detail || '') }
    };
    state.diagLogs.push(entry);
    if (state.diagLogs.length > MAX_DIAG_LOGS) {
      state.diagLogs.shift();
    }
    const prefix = '[AfriWidget RTC][' + entry.stage + ']';
    if (entry.level === 'error') {
      console.error(prefix, entry.detail);
    } else if (entry.level === 'warn') {
      console.warn(prefix, entry.detail);
    } else {
      console.info(prefix, entry.detail);
    }
  }

  function sanitizeIceServersForLog(servers) {
    if (!Array.isArray(servers)) return [];
    return servers.map((s) => ({
      urls: s && s.urls ? s.urls : null
    }));
  }

  function filterStunOnlyIceServers(servers) {
    if (!Array.isArray(servers)) return [];
    const stunOnly = [];
    for (const entry of servers) {
      if (!entry || typeof entry !== 'object') continue;
      const rawUrls = Array.isArray(entry.urls) ? entry.urls : (typeof entry.urls === 'string' ? [entry.urls] : []);
      const validStun = rawUrls
        .filter((u) => typeof u === 'string')
        .map((u) => u.trim())
        .filter((u) => /^stuns?:[^\s]+$/i.test(u));
      if (validStun.length > 0) {
        stunOnly.push({ urls: validStun });
      }
    }
    return stunOnly;
  }

  function parseIceCandidateSummary(candidateStr) {
    const raw = String(candidateStr || '');
    const typMatch = raw.match(/\btyp\s+(host|srflx|prflx|relay)\b/i);
    const parts = raw.split(/\s+/);
    const protocol = parts.length >= 3 ? String(parts[2] || '').toLowerCase() : 'unknown';
    return {
      type: typMatch ? typMatch[1].toLowerCase() : 'unknown',
      protocol
    };
  }

  function getAggregateVoiceStatus() {
    if (state.lastVoiceError) {
      return { phase: 'error', message: state.lastVoiceError };
    }
    const peers = Array.from(state.peers.values()).filter((peer) => !state.skippedPeers.has(peer.id));
    if (peers.length === 0 && state.peerReconnectTimers.size === 0) {
      return { phase: 'idle', message: '' };
    }
    let connectedCount = 0;
    let reconnectingPeer = null;
    let failedPeer = null;
    let checkingCount = 0;
    for (const peer of peers) {
      const pc = peer.pc;
      if (!pc) continue;
      const dcOpen = Boolean(peer.dataChannel && peer.dataChannel.readyState === 'open');
      if ((pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') && (dcOpen || !peer.reconnecting)) {
        connectedCount += 1;
      } else if (peer.reconnecting || state.peerReconnectTimers.has(peer.id)) {
        reconnectingPeer = peer;
      } else if (pc.connectionState === 'failed' || pc.iceConnectionState === 'failed' || peer.failed || peer.lastError) {
        failedPeer = peer;
      } else {
        checkingCount += 1;
      }
    }
    if (reconnectingPeer || state.peerReconnectTimers.size > 0) {
      return { phase: 'reconnecting', message: 'Connection interrupted. Reconnecting...' };
    }
    if (connectedCount > 0 && failedPeer === null) {
      return { phase: 'connected', message: '' };
    }
    if (failedPeer) {
      return { phase: 'failed', message: 'Connection interrupted.' };
    }
    if (checkingCount > 0) {
      return { phase: 'connecting', message: 'Connecting peer-to-peer...' };
    }
    return { phase: 'idle', message: '' };
  }

  function getP2PInterruptionSummary() {
    if (!state.room || (state.room.mode === 'random' && state.room.partnerDisconnected)) {
      return { active: false, reconnecting: false, exhausted: false, peerIds: [] };
    }
    const peerIds = [];
    let anyReconnecting = false;
    let anyExhausted = false;

    for (const p of state.participants.values()) {
      if (p.id === state.clientId || state.skippedPeers.has(p.id)) continue;
      const peer = state.peers.get(p.id);
      const timerActive = state.peerReconnectTimers.has(p.id);
      const isReconnecting = Boolean(timerActive || (peer && peer.reconnecting));
      const isExhausted = Boolean(!isReconnecting && peer && (peer.failed || peer.pc.connectionState === 'failed' || peer.pc.iceConnectionState === 'failed'));
      if (isReconnecting || isExhausted || (peer && peer.interrupted)) {
        peerIds.push(p.id);
        if (isReconnecting) anyReconnecting = true;
        else if (isExhausted) anyExhausted = true;
      }
    }

    return {
      active: peerIds.length > 0,
      reconnecting: anyReconnecting,
      exhausted: !anyReconnecting && anyExhausted,
      peerIds
    };
  }

  function renderReconnectBanner() {
    const summary = getP2PInterruptionSummary();
    if (els.callChatSheetSub) {
      if (summary.active) {
        els.callChatSheetSub.textContent = summary.reconnecting
          ? dt('Connection interrupted · Reconnecting...', 'انقطع الاتصال · جارٍ إعادة الاتصال...')
          : dt('Connection interrupted · Unable to reconnect', 'انقطع الاتصال · تعذرت إعادة الاتصال');
      } else {
        els.callChatSheetSub.textContent = dt('Private to this call session', 'خاصة بجلسة المكالمة هذه');
      }
    }
    if (!els.p2pReconnectBanner) return;

    if (!summary.active) {
      els.p2pReconnectBanner.style.display = 'none';
      els.p2pReconnectBanner.classList.remove('is-paused');
      if (els.p2pRetryBtn) els.p2pRetryBtn.style.display = 'none';
      return;
    }

    els.p2pReconnectBanner.style.display = 'flex';
    els.p2pReconnectBanner.classList.toggle('is-paused', Boolean(summary.exhausted));

    if (els.p2pReconnectText) {
      els.p2pReconnectText.textContent = summary.reconnecting
        ? dt('Connection interrupted. Reconnecting...', 'انقطع الاتصال. جارٍ إعادة الاتصال...')
        : dt('Connection interrupted. Unable to reconnect.', 'انقطع الاتصال. تعذرت إعادة الاتصال.');
    }
    if (els.p2pRetryBtn) {
      els.p2pRetryBtn.style.display = summary.exhausted ? 'inline-flex' : 'none';
    }
  }

  try {
    Object.defineProperty(window, '__afriwidgetRtcDebug', {
      configurable: true,
      get: function () {
        const peers = {};
        for (const [id, peer] of state.peers.entries()) {
          peers[id] = {
            polite: peer.polite,
            iceGatheringState: peer.pc ? peer.pc.iceGatheringState : 'closed',
            iceConnectionState: peer.pc ? peer.pc.iceConnectionState : 'closed',
            connectionState: peer.pc ? peer.pc.connectionState : 'closed',
            signalingState: peer.pc ? peer.pc.signalingState : 'closed',
            dataChannelState: peer.dataChannel ? peer.dataChannel.readyState : 'none',
            localCandidates: { ...peer.localCandidateCounts },
            remoteCandidates: { ...peer.remoteCandidateCounts },
            iceErrors: peer.iceErrors.slice(-10),
            lastError: peer.lastError || null
          };
        }
        return {
          connected: state.connected,
          wsTarget: state.wsLastTarget,
          wsConfigured: state.wsConfigured,
          wsDiagnostic: state.wsDiagnostic,
          wsLastError: state.wsLastError || null,
          iceMode: 'stun-only',
          stunSource: state.stunSource,
          iceServers: sanitizeIceServersForLog(state.iceServers),
          roomId: state.room ? state.room.id : null,
          peers,
          logs: state.diagLogs.slice(-50)
        };
      }
    });
  } catch {
    // ignore debug hook definition error
  }

  const els = {
    app: document.getElementById('discussionApp'),
    robotsMeta: document.querySelector('meta[name="robots"]'),
    connStatusDot: document.getElementById('connStatusDot'),
    connStatusText: document.getElementById('connStatusText'),
    p2pStatusText: document.getElementById('p2pStatusText'),
    usernameForm: document.getElementById('usernameForm'),
    usernameInput: document.getElementById('usernameInput'),
    usernameSaveBtn: document.getElementById('usernameSaveBtn'),
    activeUserBadge: document.getElementById('activeUserBadge'),
    noticeBanner: document.getElementById('noticeBanner'),
    noticeText: document.getElementById('noticeText'),
    noticeDismiss: document.getElementById('noticeDismiss'),
    lobbyView: document.getElementById('lobbyView'),
    roomView: document.getElementById('roomView'),
    publicRoomCount: document.getElementById('publicRoomCount'),
    publicRoomLiveLine: document.getElementById('publicRoomLiveLine'),
    joinPublicBtn: document.getElementById('joinPublicBtn'),
    customRoomsCount: document.getElementById('customRoomsCount'),
    onlineUsersCount: document.getElementById('onlineUsersCount'),
    findSomeoneBtn: document.getElementById('findSomeoneBtn'),
    randomSearchingBox: document.getElementById('randomSearchingBox'),
    randomWaitElapsed: document.getElementById('randomWaitElapsed'),
    cancelRandomBtn: document.getElementById('cancelRandomBtn'),
    createRoomForm: document.getElementById('createRoomForm'),
    roomNameInput: document.getElementById('roomNameInput'),
    roomTopicInput: document.getElementById('roomTopicInput'),
    roomAccessSelect: document.getElementById('roomAccessSelect'),
    createRoomBtn: document.getElementById('createRoomBtn'),
    publicRoomsList: document.getElementById('publicRoomsList'),
    privateJoinForm: document.getElementById('privateJoinForm'),
    privateRoomCodeInput: document.getElementById('privateRoomCodeInput'),
    roomModeLabel: document.getElementById('roomModeLabel'),
    roomTitleHeading: document.getElementById('roomTitleHeading'),
    roomTopicText: document.getElementById('roomTopicText'),
    roomParticipantBadge: document.getElementById('roomParticipantBadge'),
    copyInviteBtn: document.getElementById('copyInviteBtn'),
    findAnotherBtn: document.getElementById('findAnotherBtn'),
    endRoomBtn: document.getElementById('endRoomBtn'),
    leaveRoomBtn: document.getElementById('leaveRoomBtn'),
    voiceStatusLabel: document.getElementById('voiceStatusLabel'),
    voiceStatusDot: document.getElementById('voiceStatusDot'),
    voicePrimaryBtn: document.getElementById('voicePrimaryBtn'),
    voicePrimaryLabel: document.getElementById('voicePrimaryLabel'),
    micStateLabel: document.getElementById('micStateLabel'),
    voiceExtraBar: document.getElementById('voiceExtraBar'),
    enableMicBtn: document.getElementById('enableMicBtn'),
    toggleMuteBtn: document.getElementById('toggleMuteBtn'),
    disableMicBtn: document.getElementById('disableMicBtn'),
    unlockAudioBtn: document.getElementById('unlockAudioBtn'),
    participantsHeadingCount: document.getElementById('participantsHeadingCount'),
    participantsList: document.getElementById('participantsList'),
    chatMessages: document.getElementById('chatMessages'),
    chatForm: document.getElementById('chatForm'),
    chatAttachBtn: document.getElementById('chatAttachBtn'),
    chatFileInput: document.getElementById('chatFileInput'),
    chatInput: document.getElementById('chatInput'),
    chatCharCount: document.getElementById('chatCharCount'),
    chatSendBtn: document.getElementById('chatSendBtn'),
    audioContainer: document.getElementById('audioContainer'),
    // Room mobile tabs & self label
    roomTabStageBtn: document.getElementById('roomTabStageBtn'),
    roomTabChatBtn: document.getElementById('roomTabChatBtn'),
    roomChatTabBadge: document.getElementById('roomChatTabBadge'),
    roomStagePane: document.getElementById('roomStagePane'),
    roomChatPane: document.getElementById('roomChatPane'),
    roomSelfLabel: document.getElementById('roomSelfLabel'),
    // iPhone Call UI elements
    callTimer: document.getElementById('callTimer'),
    callPartnerName: document.getElementById('callPartnerName'),
    callPartnerCountry: document.getElementById('callPartnerCountry'),
    callPartnerCountryText: document.getElementById('callPartnerCountryText'),
    callPartnerInitials: document.getElementById('callPartnerInitials'),
    callPartnerStatus: document.getElementById('callPartnerStatus'),
    callAvatarRing: document.getElementById('callAvatarRing'),
    callVoiceBars: document.getElementById('callVoiceBars'),
    callMuteCaption: document.getElementById('callMuteCaption'),
    callChatSheet: document.getElementById('callChatSheet'),
    callChatSheetSub: document.querySelector('.call-chat-sheet-sub'),
    toggleCallChatBtn: document.getElementById('toggleCallChatBtn'),
    closeCallChatBtn: document.getElementById('closeCallChatBtn'),
    callChatBadge: document.getElementById('callChatBadge'),
    callLastMsgPreview: document.getElementById('callLastMsgPreview'),
    p2pReconnectBanner: document.getElementById('p2pReconnectBanner'),
    p2pReconnectText: document.getElementById('p2pReconnectText'),
    p2pRetryBtn: document.getElementById('p2pRetryBtn'),
    p2pSkipUserBtn: document.getElementById('p2pSkipUserBtn'),
    p2pLeaveRoomBtn: document.getElementById('p2pLeaveRoomBtn')
  };

  function showNotice(text, tone) {
    if (!els.noticeBanner || !els.noticeText) return;
    els.noticeText.textContent = text;
    els.noticeBanner.className = 'disc-notice visible ' + (tone === 'error' ? 'disc-notice-error' : tone === 'warn' ? 'disc-notice-warn' : 'disc-notice-info');
  }

  function hideNotice() {
    if (!els.noticeBanner) return;
    els.noticeBanner.className = 'disc-notice';
    els.noticeText.textContent = '';
  }

  function applyTheme(theme) {
    const isDark = theme === 'dark';
    state.theme = isDark ? 'dark' : 'light';
    document.body.classList.toggle('disc-theme-dark', isDark);
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btn.setAttribute('aria-label', isDark
        ? dt('Switch to white background', 'التبديل إلى الخلفية البيضاء')
        : dt('Switch to dark background', 'التبديل إلى الخلفية الداكنة'));
      const labelEl = btn.querySelector('.theme-toggle-label');
      if (labelEl) {
        labelEl.textContent = isDark ? dt('White', 'أبيض') : dt('Dark', 'داكن');
      }
    });
    try {
      localStorage.setItem(STORAGE_THEME_KEY, state.theme);
    } catch {
      // ignore storage error
    }
  }

  function toggleTheme() {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  }

  function formatTime(isoString) {
    try {
      const date = new Date(isoString);
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function getPageMode() {
    const mode = els.app ? els.app.getAttribute('data-page-mode') : '';
    if (mode === 'public' || mode === 'random' || mode === 'rooms' || mode === 'hub') {
      return mode;
    }
    return 'hub';
  }

  function getPageBasePath() {
    const mode = getPageMode();
    if (mode === 'public') return '/discussion/public-room/';
    if (mode === 'random') return IS_AR ? '/ar/discussion/random-connect/' : '/discussion/random-connect/';
    if (mode === 'rooms') return '/discussion/rooms/';
    return '/discussion/';
  }

  function updateRobotsDirective() {
    if (!els.robotsMeta) return;
    const params = new URLSearchParams(window.location.search);
    const hasSessionUrl = Boolean(
      params.get('room') ||
      params.get('invite') ||
      params.get('session') ||
      params.get('mode') === 'private' ||
      window.location.pathname.indexOf('/discussion/room/') === 0
    );
    const inTempRoom = Boolean(state.room && !state.room.permanent);
    if (hasSessionUrl || inTempRoom) {
      els.robotsMeta.setAttribute('content', 'noindex, nofollow');
    } else {
      els.robotsMeta.setAttribute('content', 'index, follow, max-image-preview:large, max-snippet:-1');
    }
  }

  function updateConnectionUI() {
    if (!els.connStatusDot || !els.connStatusText) return;
    if (state.connected) {
      els.connStatusDot.className = 'status-dot online';
      els.connStatusText.textContent = state.wsPrimaryFailed && state.wsTrySameOriginFallback
        ? (state.wsMode === 'multi-worker'
          ? dt('Connected to live server via automatic failover', 'متصل بالخادم المباشر عبر التحويل التلقائي')
          : dt('Connected via local fallback server', 'متصل عبر الخادم المحلي الاحتياطي'))
        : dt('Connected to live server', 'متصل بالخادم المباشر');
    } else if (state.wsLastError) {
      els.connStatusDot.className = 'status-dot offline';
      els.connStatusText.textContent = state.wsLastError;
    } else {
      els.connStatusDot.className = 'status-dot offline';
      els.connStatusText.textContent = dt('Connecting to live server...', 'جارٍ الاتصال بالخادم المباشر...');
    }
    if (els.p2pStatusText) {
      if (state.iceConfigError) {
        els.p2pStatusText.textContent = dt(
          'P2P transport: Fallback STUN-only (' + state.iceConfigError + ')',
          'نقل P2P: خادم STUN احتياطي فقط (' + state.iceConfigError + ')'
        );
      } else {
        els.p2pStatusText.textContent = dt(
          'P2P transport: STUN-only WebRTC (voice & messaging)',
          'نقل P2P: اتصال WebRTC عبر STUN فقط (صوت ورسائل)'
        );
      }
    }
  }

  function sendWs(payload) {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    state.ws.send(JSON.stringify(payload));
    return true;
  }

  function normalizeRoomCodeInput(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    try {
      if (/^https?:\/\//i.test(trimmed)) {
        const parsed = new URL(trimmed);
        const qp = parsed.searchParams.get('room') || parsed.searchParams.get('invite');
        if (qp) return qp.trim();
        const m = parsed.pathname.match(/\/discussion\/room\/([a-zA-Z0-9_-]+)/);
        if (m) return m[1];
      }
    } catch {
      // treat as plain code
    }
    return trimmed;
  }

  function getInviteRoomFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const qp = params.get('room') || params.get('invite');
    if (qp && /^[a-zA-Z0-9_-]{4,48}$/.test(qp.trim())) {
      return qp.trim();
    }
    const match = window.location.pathname.match(/\/discussion\/room\/([a-zA-Z0-9_-]{4,48})/);
    if (match) return match[1];
    return '';
  }

  function syncRandomNameButtonLabel() {
    if (!els.usernameSaveBtn || getPageMode() !== 'random') return;
    const labelEl = els.usernameSaveBtn.querySelector('.name-btn-label');
    const current = String(els.usernameInput ? els.usernameInput.value : '').trim();
    const isUnchangedSaved = Boolean(state.username && current === state.username);
    const nextLabel = isUnchangedSaved ? dt('Edit', 'تعديل') : dt('Save', 'حفظ');
    if (labelEl) {
      labelEl.textContent = nextLabel;
    } else {
      els.usernameSaveBtn.textContent = nextLabel;
    }
  }

  function syncUsernameUI() {
    if (!els.activeUserBadge) return;
    const mode = getPageMode();
    if (mode === 'random') {
      els.activeUserBadge.textContent = '';
      if (state.username) {
        els.activeUserBadge.appendChild(document.createTextNode(dt('Saved name: ', 'الاسم المحفوظ: ')));
        const strong = document.createElement('strong');
        strong.textContent = state.username;
        els.activeUserBadge.appendChild(strong);
        els.activeUserBadge.classList.add('active');
      } else {
        els.activeUserBadge.textContent = dt(
          'Optional — enter a name below or connect right away as Anonymous.',
          'اختياري — أدخل اسماً أدناه أو اتصل مباشرة كـ «مجهول».'
        );
        els.activeUserBadge.classList.remove('active');
      }
      syncRandomNameButtonLabel();
      return;
    }
    const isPublicMode = mode === 'public';
    if (state.username) {
      els.activeUserBadge.textContent = isPublicMode
        ? ('Ready to join as ' + state.username + ' — tap Join Room to enter.')
        : ('Chatting as ' + state.username);
      els.activeUserBadge.classList.add('active');
    } else {
      els.activeUserBadge.textContent = isPublicMode
        ? 'Enter a display name to join and start chatting.'
        : 'Pick a temporary name to talk or message (no sign-up needed).';
      els.activeUserBadge.classList.remove('active');
    }
  }

  function ensureUsername(actionFn) {
    const candidate = String(els.usernameInput ? els.usernameInput.value : '').trim();
    if (state.username && (!candidate || candidate === state.username)) {
      return true;
    }
    if (candidate.length >= 2) {
      state.pendingAction = actionFn || null;
      sendWs({ type: 'set-username', username: candidate });
      return false;
    }
    state.pendingAction = actionFn || null;
    showNotice(dt('Please enter a display name (2 to 24 characters) first.', 'يُرجى إدخال اسم عرض (من 2 إلى 24 حرفاً) أولاً.'), 'warn');
    if (els.usernameInput) {
      els.usernameInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      els.usernameInput.focus();
    }
    return false;
  }

  function createPeopleCountNode(text) {
    const wrap = document.createElement('span');
    wrap.className = 'live-metric-inline';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z');
    svg.appendChild(path);
    const label = document.createElement('span');
    label.textContent = text;
    wrap.appendChild(svg);
    wrap.appendChild(label);
    return wrap;
  }

  function renderLobby() {
    const pageMode = getPageMode();
    if (els.publicRoomCount) {
      const n = state.lobby.publicRoomCount || 0;
      els.publicRoomCount.textContent = (pageMode === 'hub' || pageMode === 'public')
        ? (n + ' online')
        : (n + (n === 1 ? ' participant online' : ' participants online'));
    }
    if (els.publicRoomLiveLine) {
      const n = state.lobby.publicRoomCount || 0;
      els.publicRoomLiveLine.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = n + (n === 1 ? ' person' : ' people');
      els.publicRoomLiveLine.appendChild(strong);
      els.publicRoomLiveLine.appendChild(document.createTextNode(n === 1 ? ' is online right now' : ' are online right now'));
    }
    if (els.onlineUsersCount) {
      const online = state.lobby.onlineCount || 0;
      if (pageMode === 'random') {
        els.onlineUsersCount.textContent = String(online);
      } else {
        els.onlineUsersCount.textContent = online + ' online';
      }
    }
    if (els.customRoomsCount) {
      const c = Array.isArray(state.lobby.publicRooms) ? state.lobby.publicRooms.length : 0;
      els.customRoomsCount.textContent = c + (c === 1 ? ' room active' : ' rooms active');
    }

    if (els.findSomeoneBtn && els.randomSearchingBox) {
      els.findSomeoneBtn.style.display = state.inRandomQueue ? 'none' : 'inline-flex';
      els.randomSearchingBox.style.display = state.inRandomQueue ? 'block' : 'none';
    }

    if (els.publicRoomsList) {
      els.publicRoomsList.textContent = '';
      const rooms = Array.isArray(state.lobby.publicRooms) ? state.lobby.publicRooms : [];
      if (rooms.length === 0) {
        if (pageMode === 'hub') {
          const emptyRow = document.createElement('div');
          emptyRow.className = 'popular-empty-row';

          const copy = document.createElement('div');
          copy.className = 'popular-empty-copy';
          const title = document.createElement('div');
          title.className = 'popular-room-title';
          title.textContent = 'No custom group rooms open yet';
          const sub = document.createElement('div');
          sub.className = 'popular-room-sub';
          sub.textContent = 'Start a public or private group room for friends, study partners or colleagues.';
          copy.appendChild(title);
          copy.appendChild(sub);

          const cta = document.createElement('a');
          cta.href = '/discussion/rooms/';
          cta.className = 'btn-yellow-sm disc-persist-nav';
          cta.textContent = 'Create Room';

          emptyRow.appendChild(copy);
          emptyRow.appendChild(cta);
          els.publicRoomsList.appendChild(emptyRow);
        } else if (pageMode === 'rooms') {
          const emptyText = document.createElement('p');
          emptyText.className = 'explore-empty-text';
          emptyText.textContent = 'No public rooms are active right now.';
          els.publicRoomsList.appendChild(emptyText);

          const ctaWrap = document.createElement('div');
          const ctaBtn = document.createElement('button');
          ctaBtn.type = 'button';
          ctaBtn.className = 'explore-empty-cta';
          const ctaLabel = document.createElement('span');
          ctaLabel.textContent = 'Be the first to create one.';
          const arrowSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          arrowSvg.setAttribute('width', '16');
          arrowSvg.setAttribute('height', '16');
          arrowSvg.setAttribute('fill', 'none');
          arrowSvg.setAttribute('stroke', 'currentColor');
          arrowSvg.setAttribute('stroke-width', '2.2');
          arrowSvg.setAttribute('viewBox', '0 0 24 24');
          arrowSvg.setAttribute('aria-hidden', 'true');
          const arrowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          arrowPath.setAttribute('stroke-linecap', 'round');
          arrowPath.setAttribute('stroke-linejoin', 'round');
          arrowPath.setAttribute('d', 'M5 12h14M13 6l6 6-6 6');
          arrowSvg.appendChild(arrowPath);
          ctaBtn.appendChild(ctaLabel);
          ctaBtn.appendChild(arrowSvg);
          ctaBtn.addEventListener('click', () => {
            if (els.roomNameInput) {
              els.roomNameInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
              els.roomNameInput.focus();
            }
          });
          ctaWrap.appendChild(ctaBtn);
          els.publicRoomsList.appendChild(ctaWrap);
        } else {
          const empty = document.createElement('p');
          empty.className = 'empty-list-msg';
          empty.textContent = 'No active public custom rooms right now. Create one to get started.';
          els.publicRoomsList.appendChild(empty);
        }
      } else {
        rooms.forEach((r) => {
          const row = document.createElement('div');
          row.className = 'public-room-row';

          const info = document.createElement('div');
          info.className = 'public-room-info';

          const title = document.createElement('div');
          title.className = 'public-room-title';
          title.textContent = r.name;

          if (pageMode === 'hub') {
            const sub = document.createElement('div');
            sub.className = 'popular-room-sub';
            sub.textContent = r.topic && r.topic !== 'General discussion' ? r.topic : 'Open group conversation';

            const countMeta = document.createElement('div');
            countMeta.className = 'public-room-meta';
            countMeta.appendChild(createPeopleCountNode(r.participantCount + ' online'));

            info.appendChild(title);
            info.appendChild(sub);
            info.appendChild(countMeta);
          } else {
            const meta = document.createElement('div');
            meta.className = 'public-room-meta';
            meta.textContent = r.topic + ' · Host: ' + r.hostName + ' · ' + r.participantCount + ' in room';

            info.appendChild(title);
            info.appendChild(meta);
          }

          if (pageMode === 'hub') {
            const joinLink = document.createElement('a');
            joinLink.href = '/discussion/rooms/?room=' + encodeURIComponent(r.id);
            joinLink.className = 'btn-yellow-sm disc-persist-nav';
            joinLink.textContent = 'Join Room';
            row.appendChild(info);
            row.appendChild(joinLink);
          } else {
            const joinBtn = document.createElement('button');
            joinBtn.type = 'button';
            joinBtn.className = 'btn-yellow-sm';
            joinBtn.textContent = 'Join Room';
            joinBtn.addEventListener('click', () => {
              hideNotice();
              const doJoin = () => sendWs({ type: 'room:join', roomId: r.id });
              if (ensureUsername(doJoin)) {
                doJoin();
              }
            });
            row.appendChild(info);
            row.appendChild(joinBtn);
          }

          els.publicRoomsList.appendChild(row);
        });
      }
    }
  }

  function getInitials(name) {
    const clean = String(name || '').trim();
    if (!clean) return '?';
    const parts = clean.split(/[\s_.-]+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function updateUnreadBadges() {
    const countStr = state.unreadMessages > 99 ? '99+' : String(state.unreadMessages);
    if (els.callChatBadge) {
      els.callChatBadge.textContent = countStr;
      els.callChatBadge.style.display = state.unreadMessages > 0 ? 'inline-flex' : 'none';
    }
    if (els.roomChatTabBadge) {
      els.roomChatTabBadge.textContent = countStr;
      els.roomChatTabBadge.style.display = state.unreadMessages > 0 ? 'inline-flex' : 'none';
    }
  }

  function setCallChatOpen(open) {
    state.callChatOpen = Boolean(open);
    if (els.callChatSheet) {
      els.callChatSheet.classList.toggle('open', state.callChatOpen);
    }
    if (els.toggleCallChatBtn) {
      els.toggleCallChatBtn.classList.toggle('is-active', state.callChatOpen);
    }
    if (state.callChatOpen) {
      state.unreadMessages = 0;
      updateUnreadBadges();
      if (els.callLastMsgPreview) {
        els.callLastMsgPreview.style.display = 'none';
      }
      if (els.chatMessages) {
        els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
      }
      if (els.chatInput && !els.chatInput.disabled) {
        setTimeout(() => { try { els.chatInput.focus(); } catch {} }, 60);
      }
    }
  }

  function setMobileRoomTab(tab) {
    state.mobileRoomTab = tab === 'chat' ? 'chat' : 'stage';
    const isChat = state.mobileRoomTab === 'chat';
    if (els.roomStagePane) {
      els.roomStagePane.classList.toggle('mobile-hidden', isChat);
      els.roomStagePane.classList.toggle('pane-hidden', isChat);
    }
    if (els.roomChatPane) {
      els.roomChatPane.classList.toggle('mobile-hidden', !isChat);
      els.roomChatPane.classList.toggle('pane-hidden', !isChat);
    }
    if (els.roomTabStageBtn) {
      els.roomTabStageBtn.classList.toggle('active', !isChat);
      els.roomTabStageBtn.setAttribute('aria-selected', !isChat ? 'true' : 'false');
    }
    if (els.roomTabChatBtn) {
      els.roomTabChatBtn.classList.toggle('active', isChat);
      els.roomTabChatBtn.setAttribute('aria-selected', isChat ? 'true' : 'false');
    }
    if (isChat) {
      state.unreadMessages = 0;
      updateUnreadBadges();
      if (els.chatMessages) {
        els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
      }
    }
  }

  function stopCallTimer() {
    if (state.callTimerInterval) {
      clearInterval(state.callTimerInterval);
      state.callTimerInterval = null;
    }
  }

  function startCallTimer() {
    stopCallTimer();
    state.callStartedAt = Date.now();
    const renderTimer = () => {
      if (!els.callTimer) return;
      const elapsed = Math.max(0, Math.floor((Date.now() - state.callStartedAt) / 1000));
      const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
      const secs = String(elapsed % 60).padStart(2, '0');
      els.callTimer.textContent = mins + ':' + secs;
    };
    renderTimer();
    state.callTimerInterval = setInterval(renderTimer, 1000);
  }

  function renderCallScreenPartner() {
    if (!state.room || getPageMode() !== 'random') return;
    const list = Array.from(state.participants.values());
    const partner = list.find((p) => p.id !== state.clientId) || null;
    const self = state.participants.get(state.clientId) || null;

    if (state.room.partnerDisconnected || !partner) {
      if (els.callPartnerName && !partner) {
        els.callPartnerName.textContent = dt('Call Ended', 'انتهت المكالمة');
      }
      if (els.callPartnerInitials && !partner) {
        els.callPartnerInitials.textContent = '--';
      }
      if (els.callPartnerCountry && !partner) {
        els.callPartnerCountry.style.display = 'none';
        if (els.callPartnerCountryText) els.callPartnerCountryText.textContent = '';
      }
      if (els.callPartnerStatus) {
        els.callPartnerStatus.textContent = dt(
          'Partner disconnected · Tap Next Match or End Call',
          'غادر الطرف الآخر · اضغط مطابقة جديدة أو إنهاء المكالمة'
        );
      }
      if (els.callAvatarRing) {
        els.callAvatarRing.classList.remove('is-speaking');
        els.callAvatarRing.classList.add('is-ended');
      }
      if (els.callVoiceBars) {
        els.callVoiceBars.classList.remove('active');
      }
      return;
    }

    const partnerName = partner.username || dt('Anonymous', 'مجهول');
    const partnerCountry = (typeof partner.country === 'string' && partner.country.trim())
      ? partner.country.trim()
      : dt('Unknown country', 'دولة غير محددة');

    if (els.callAvatarRing) {
      els.callAvatarRing.classList.remove('is-ended');
    }
    if (els.callPartnerName) {
      els.callPartnerName.textContent = partnerName;
    }
    if (els.callPartnerCountry && els.callPartnerCountryText) {
      els.callPartnerCountryText.textContent = partnerCountry;
      els.callPartnerCountry.setAttribute('aria-label', dt('Partner country: ', 'دولة المتصل: ') + partnerCountry);
      els.callPartnerCountry.style.display = 'inline-flex';
    }
    if (els.callPartnerInitials) {
      els.callPartnerInitials.textContent = getInitials(partnerName);
    }

    const voiceState = getAggregateVoiceStatus();
    let statusLine = dt('Connected · Listening', 'متصل · وضع الاستماع');
    if (voiceState.phase === 'reconnecting') {
      statusLine = dt('Connection interrupted · Reconnecting...', 'انقطع الاتصال · جارٍ إعادة الاتصال...');
    } else if (voiceState.phase === 'error' || voiceState.phase === 'failed') {
      statusLine = dt('Connection interrupted', 'انقطع الاتصال');
    } else if (partner.speaking) {
      statusLine = partnerName + dt(' is speaking...', ' يتحدث الآن...');
    } else if (voiceState.phase === 'connecting' && !partner.micActive && !state.micActive) {
      statusLine = dt('Establishing peer-to-peer connection...', 'جارٍ إنشاء اتصال مباشر بين الطرفين...');
    } else if (partner.micActive && !partner.muted) {
      statusLine = dt('Partner mic active', 'ميكروفون الطرف الآخر مفعّل');
    } else if (partner.muted && partner.micActive) {
      statusLine = dt('Partner muted mic', 'الطرف الآخر كتم الميكروفون');
    } else if (self && self.speaking) {
      statusLine = dt('You are speaking...', 'أنت تتحدث الآن...');
    } else if (state.micActive && !state.muted) {
      statusLine = dt('Connected · Your mic is live', 'متصل · الميكروفون نشط الآن');
    } else {
      statusLine = dt('Connected · Tap Mic to speak', 'متصل · اضغط على الميكروفون للتحدث');
    }
    if (els.callPartnerStatus) {
      els.callPartnerStatus.textContent = statusLine;
    }

    const anyoneSpeaking = Boolean(partner.speaking || (self && self.speaking));
    if (els.callAvatarRing) {
      els.callAvatarRing.classList.toggle('is-speaking', Boolean(partner.speaking));
    }
    if (els.callVoiceBars) {
      els.callVoiceBars.classList.toggle('active', anyoneSpeaking);
    }
  }

  function renderParticipants() {
    if (!state.room) return;
    if (getPageMode() === 'random') {
      renderCallScreenPartner();
    }
    if (!els.participantsList) return;
    els.participantsList.textContent = '';

    const list = Array.from(state.participants.values()).sort((a, b) => {
      if (a.id === state.clientId) return -1;
      if (b.id === state.clientId) return 1;
      if (a.id === state.room.creatorId) return -1;
      if (b.id === state.room.creatorId) return 1;
      return (a.joinedAt || 0) - (b.joinedAt || 0);
    });

    const count = list.length;
    if (els.participantsHeadingCount) {
      els.participantsHeadingCount.textContent = String(count);
    }
    if (els.roomParticipantBadge) {
      els.roomParticipantBadge.textContent = getPageMode() === 'random'
        ? (count + (count === 1 ? ' participant online' : ' participants online'))
        : (count + ' online');
    }
    if (els.roomSelfLabel && state.username) {
      els.roomSelfLabel.textContent = 'You: ' + state.username;
    }

    const iAmCreator = Boolean(state.room.mode === 'custom' && state.room.creatorId === state.clientId);

    list.forEach((p) => {
      const item = document.createElement('li');
      item.className = 'seat-card' + (p.speaking ? ' is-speaking' : '') + (p.id === state.clientId ? ' is-self' : '');

      const seatTop = document.createElement('div');
      seatTop.className = 'seat-top';

      const avatar = document.createElement('div');
      avatar.className = 'seat-avatar' + (p.speaking ? ' is-speaking' : (p.micActive && !p.muted ? ' is-live' : ''));
      avatar.textContent = getInitials(p.username);
      avatar.setAttribute('aria-hidden', 'true');

      const badges = document.createElement('div');
      badges.className = 'seat-badges';
      if (state.room.mode === 'custom' && p.id === state.room.creatorId) {
        const hostTag = document.createElement('span');
        hostTag.className = 'seat-badge seat-badge-host';
        hostTag.textContent = 'Host';
        badges.appendChild(hostTag);
      }
      if (p.id === state.clientId) {
        const youTag = document.createElement('span');
        youTag.className = 'seat-badge seat-badge-you';
        youTag.textContent = 'You';
        badges.appendChild(youTag);
      }

      seatTop.appendChild(avatar);
      seatTop.appendChild(badges);
      item.appendChild(seatTop);

      const nameSpan = document.createElement('div');
      nameSpan.className = 'seat-name';
      nameSpan.textContent = p.username;
      item.appendChild(nameSpan);

      const statusLine = document.createElement('div');
      statusLine.className = 'seat-status' + (p.speaking ? ' is-speaking' : '');

      const indicator = document.createElement('span');
      indicator.className = p.speaking ? 'speak-indicator active' : (p.micActive && !p.muted ? 'speak-indicator ready' : 'speak-indicator');
      indicator.setAttribute('aria-hidden', 'true');

      const statusText = document.createElement('span');
      const peerEntry = p.id !== state.clientId ? state.peers.get(p.id) : null;
      if (p.id !== state.clientId && state.skippedPeers.has(p.id)) {
        statusText.textContent = 'Skipped';
      } else if (p.id !== state.clientId && (state.peerReconnectTimers.has(p.id) || (peerEntry && peerEntry.reconnecting))) {
        statusText.textContent = 'Reconnecting...';
      } else if (p.speaking) {
        statusText.textContent = 'Speaking live';
      } else if (p.hostMuted) {
        statusText.textContent = 'Muted by host';
      } else if (!p.micActive) {
        statusText.textContent = 'Listening only';
      } else if (p.muted) {
        statusText.textContent = 'Mic muted';
      } else {
        statusText.textContent = 'Mic on';
      }

      statusLine.appendChild(indicator);
      statusLine.appendChild(statusText);
      item.appendChild(statusLine);

      if (iAmCreator && p.id !== state.clientId) {
        const actions = document.createElement('div');
        actions.className = 'participant-host-actions';

        const muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'btn-mini-outline';
        muteBtn.textContent = p.hostMuted ? 'Allow Unmute' : 'Mute';
        muteBtn.addEventListener('click', () => {
          sendWs({
            type: 'host:mute',
            targetId: p.id,
            muted: !p.hostMuted
          });
        });

        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'btn-mini-danger';
        kickBtn.textContent = 'Remove';
        kickBtn.addEventListener('click', () => {
          sendWs({
            type: 'host:kick',
            targetId: p.id
          });
        });

        actions.appendChild(muteBtn);
        actions.appendChild(kickBtn);
        item.appendChild(actions);
      }

      els.participantsList.appendChild(item);
    });
  }

  function appendChatMessage(msg, shouldScroll = true, isLiveEvent = false) {
    if (!els.chatMessages) return;
    const isModernRoom = Boolean(els.voicePrimaryBtn);
    const row = document.createElement('div');

    if (msg.system) {
      row.className = 'chat-msg chat-msg-system';
      const textSpan = document.createElement('span');
      textSpan.className = 'chat-system-text';
      textSpan.textContent = msg.text;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'chat-time';
      timeSpan.textContent = formatTime(msg.timestamp);

      row.appendChild(textSpan);
      row.appendChild(timeSpan);
    } else if (isModernRoom) {
      const isSelf = msg.senderId === state.clientId;
      if (isSelf) {
        row.className = 'chat-msg chat-msg-self chat-row-out';
        const bubble = document.createElement('div');
        bubble.className = 'chat-bubble-out';

        const body = document.createElement('span');
        body.className = 'chat-body-out';
        body.textContent = msg.text;

        const meta = document.createElement('span');
        meta.className = 'chat-out-meta';

        const timeSpan = document.createElement('span');
        timeSpan.className = 'chat-time-out';
        timeSpan.textContent = formatTime(msg.timestamp);

        const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        checkSvg.setAttribute('width', '14');
        checkSvg.setAttribute('height', '14');
        checkSvg.setAttribute('fill', 'none');
        checkSvg.setAttribute('stroke', 'currentColor');
        checkSvg.setAttribute('stroke-width', '2.2');
        checkSvg.setAttribute('viewBox', '0 0 24 24');
        checkSvg.setAttribute('aria-hidden', 'true');
        const checkPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        checkPath.setAttribute('stroke-linecap', 'round');
        checkPath.setAttribute('stroke-linejoin', 'round');
        checkPath.setAttribute('d', 'M2 12.5l4 4 8-8M9 16.5l2 2 11-11');
        checkSvg.appendChild(checkPath);

        meta.appendChild(timeSpan);
        meta.appendChild(checkSvg);
        bubble.appendChild(body);
        bubble.appendChild(meta);
        row.appendChild(bubble);
      } else {
        row.className = 'chat-msg chat-row-in';

        const avatar = document.createElement('div');
        avatar.className = 'chat-avatar';
        avatar.textContent = getInitials(msg.username);
        avatar.setAttribute('aria-hidden', 'true');

        const bubble = document.createElement('div');
        bubble.className = 'chat-bubble-in';

        const author = document.createElement('div');
        author.className = 'chat-author';
        author.textContent = msg.username;

        const body = document.createElement('div');
        body.className = 'chat-body';
        body.textContent = msg.text;

        bubble.appendChild(author);
        bubble.appendChild(body);

        const timeSpan = document.createElement('span');
        timeSpan.className = 'chat-time';
        timeSpan.textContent = formatTime(msg.timestamp);

        row.appendChild(avatar);
        row.appendChild(bubble);
        row.appendChild(timeSpan);
      }

      if (isLiveEvent && msg.senderId !== state.clientId && state.mobileRoomTab !== 'chat') {
        state.unreadMessages += 1;
        updateUnreadBadges();
      }
    } else {
      row.className = msg.senderId === state.clientId ? 'chat-msg chat-msg-self' : 'chat-msg';
      const header = document.createElement('div');
      header.className = 'chat-msg-head';

      const author = document.createElement('span');
      author.className = 'chat-author';
      author.textContent = msg.username + (msg.senderId === state.clientId ? dt(' (You)', ' (أنت)') : '');

      const timeSpan = document.createElement('span');
      timeSpan.className = 'chat-time';
      timeSpan.textContent = formatTime(msg.timestamp);

      header.appendChild(author);
      header.appendChild(timeSpan);

      const body = document.createElement('div');
      body.className = 'chat-body';
      body.textContent = msg.text;

      row.appendChild(header);
      row.appendChild(body);

      if (isLiveEvent && msg.senderId !== state.clientId) {
        const mode = getPageMode();
        if (mode === 'random' && !state.callChatOpen) {
          state.unreadMessages += 1;
          updateUnreadBadges();
          if (els.callLastMsgPreview) {
            els.callLastMsgPreview.textContent = msg.username + ': ' + msg.text;
            els.callLastMsgPreview.style.display = 'block';
          }
        } else if (mode !== 'random' && state.mobileRoomTab !== 'chat') {
          state.unreadMessages += 1;
          updateUnreadBadges();
        }
      }
    }

    els.chatMessages.appendChild(row);
    if (shouldScroll) {
      els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
    }
  }

  function renderVoiceControls() {
    if (els.voicePrimaryBtn) {
      els.voicePrimaryBtn.disabled = state.hostMuted;
      els.voicePrimaryBtn.classList.toggle('is-active', Boolean(state.micActive && !state.muted));
      els.voicePrimaryBtn.classList.toggle('is-muted', Boolean(state.micActive && state.muted));
      els.voicePrimaryBtn.classList.toggle('is-speaking', Boolean(state.speaking));

      if (els.voicePrimaryLabel) {
        if (state.hostMuted) {
          els.voicePrimaryLabel.textContent = 'Host Muted';
        } else if (!state.micActive) {
          els.voicePrimaryLabel.textContent = 'Tap to Speak';
        } else if (state.muted) {
          els.voicePrimaryLabel.textContent = 'Tap to Unmute';
        } else {
          els.voicePrimaryLabel.textContent = 'Tap to Mute';
        }
      }
      const aggVoice = getAggregateVoiceStatus();
      if (els.voiceStatusLabel) {
        if (aggVoice.phase === 'reconnecting') {
          els.voiceStatusLabel.textContent = 'Reconnecting';
        } else if (aggVoice.phase === 'failed' || aggVoice.phase === 'error') {
          els.voiceStatusLabel.textContent = 'Interrupted';
        } else if (aggVoice.phase === 'connecting') {
          els.voiceStatusLabel.textContent = 'Connecting P2P';
        } else if (state.hostMuted) {
          els.voiceStatusLabel.textContent = 'Host Muted';
        } else if (state.speaking) {
          els.voiceStatusLabel.textContent = 'Speaking';
        } else {
          els.voiceStatusLabel.textContent = 'Listening';
        }
      }
      if (els.voiceStatusDot) {
        els.voiceStatusDot.className = 'voice-status-dot' + ((state.hostMuted || aggVoice.phase === 'failed' || aggVoice.phase === 'error' || aggVoice.phase === 'reconnecting') ? ' is-host-muted' : ' is-listening');
      }
      if (els.micStateLabel) {
        if (!state.micActive) {
          els.micStateLabel.textContent = 'Mic Off';
        } else if (state.muted || state.hostMuted) {
          els.micStateLabel.textContent = 'Muted';
        } else {
          els.micStateLabel.textContent = 'Mic On';
        }
      }
      if (els.voiceExtraBar) {
        els.voiceExtraBar.style.display = (state.micActive || state.autoplayBlocked) ? 'flex' : 'none';
      }
      if (els.disableMicBtn) {
        els.disableMicBtn.style.display = state.micActive ? 'inline-flex' : 'none';
      }
      if (els.unlockAudioBtn) {
        els.unlockAudioBtn.style.display = state.autoplayBlocked ? 'inline-flex' : 'none';
      }
      return;
    }

    const aggVoiceLegacy = getAggregateVoiceStatus();
    if (els.voiceStatusLabel) {
      if (aggVoiceLegacy.phase === 'reconnecting') {
        els.voiceStatusLabel.textContent = dt('Voice: Reconnecting...', 'الصوت: جارٍ إعادة الاتصال...');
      } else if (aggVoiceLegacy.phase === 'failed' || aggVoiceLegacy.phase === 'error') {
        els.voiceStatusLabel.textContent = dt('Voice: Connection paused', 'الصوت: الاتصال متوقف مؤقتاً');
      } else if (aggVoiceLegacy.phase === 'connecting') {
        els.voiceStatusLabel.textContent = dt('Connecting peer-to-peer...', 'جارٍ الاتصال المباشر بين الطرفين...');
      } else if (state.hostMuted) {
        els.voiceStatusLabel.textContent = dt('Voice: Muted by room host', 'الصوت: مكتوم من قِبل المضيف');
      } else if (!state.micActive) {
        els.voiceStatusLabel.textContent = dt('Voice: Listening (microphone off)', 'الصوت: استماع فقط (الميكروفون مغلق)');
      } else if (state.muted) {
        els.voiceStatusLabel.textContent = dt('Voice: Microphone muted', 'الصوت: الميكروفون مكتوم');
      } else if (state.speaking) {
        els.voiceStatusLabel.textContent = dt('Voice: Speaking live', 'الصوت: تتحدث مباشرة');
      } else {
        els.voiceStatusLabel.textContent = dt('Voice: Microphone live', 'الصوت: الميكروفون نشط');
      }
    }

    if (els.enableMicBtn) {
      const wrap = els.enableMicBtn.closest('.call-action-cell');
      if (wrap) {
        wrap.style.display = state.micActive ? 'none' : 'flex';
      } else {
        els.enableMicBtn.style.display = state.micActive ? 'none' : 'inline-flex';
      }
      els.enableMicBtn.disabled = state.hostMuted;
    }
    if (els.toggleMuteBtn) {
      const wrap = els.toggleMuteBtn.closest('.call-action-cell');
      if (wrap) {
        wrap.style.display = state.micActive ? 'flex' : 'none';
      } else {
        els.toggleMuteBtn.style.display = state.micActive ? 'inline-flex' : 'none';
      }
      els.toggleMuteBtn.disabled = state.hostMuted;
      if (els.toggleMuteBtn.hasAttribute('data-call-btn')) {
        els.toggleMuteBtn.classList.toggle('is-active', !state.muted && state.micActive);
        els.toggleMuteBtn.classList.toggle('is-muted', Boolean(state.muted));
        if (els.callMuteCaption) {
          els.callMuteCaption.textContent = state.muted ? dt('Unmute', 'إلغاء الكتم') : dt('Mute', 'كتم');
        }
      } else {
        els.toggleMuteBtn.textContent = state.muted ? dt('Unmute Mic', 'إلغاء كتم الميكروفون') : dt('Mute Mic', 'كتم الميكروفون');
        els.toggleMuteBtn.className = state.muted ? 'btn-room-yellow' : 'btn-room-black';
      }
    }
    if (els.disableMicBtn) {
      const wrap = els.disableMicBtn.closest('.call-action-cell');
      if (wrap) {
        wrap.style.display = state.micActive ? 'flex' : 'none';
      } else {
        els.disableMicBtn.style.display = state.micActive ? 'inline-flex' : 'none';
      }
    }
    if (els.unlockAudioBtn) {
      const wrap = els.unlockAudioBtn.closest('.call-action-cell');
      if (wrap) {
        wrap.style.display = state.autoplayBlocked ? 'flex' : 'none';
      } else {
        els.unlockAudioBtn.style.display = state.autoplayBlocked ? 'inline-flex' : 'none';
      }
    }

    if (getPageMode() === 'random') {
      renderCallScreenPartner();
    }
  }

  function renderRoomHeader() {
    if (!state.room) return;
    const r = state.room;
    if (els.roomModeLabel) {
      if (r.mode === 'public') {
        els.roomModeLabel.textContent = 'LIVE PUBLIC ROOM · OPEN LOUNGE';
      } else if (r.mode === 'random') {
        els.roomModeLabel.textContent = dt('Private 1-on-1 Call', 'مكالمة خاصة 1 ضد 1');
      } else if (r.access === 'private') {
        els.roomModeLabel.textContent = 'LIVE PRIVATE ROOM · INVITE ONLY';
      } else {
        els.roomModeLabel.textContent = 'LIVE GROUP ROOM · PUBLIC';
      }
    }
    if (els.roomTitleHeading) els.roomTitleHeading.textContent = r.name;
    if (els.roomTopicText) els.roomTopicText.textContent = r.topic;

    if (els.copyInviteBtn) {
      els.copyInviteBtn.style.display = r.mode === 'custom' ? 'inline-flex' : 'none';
    }
    if (els.findAnotherBtn) {
      els.findAnotherBtn.style.display = r.mode === 'random' ? 'inline-flex' : 'none';
    }
    if (els.endRoomBtn) {
      const showEnd = r.mode === 'custom' && r.creatorId === state.clientId;
      els.endRoomBtn.style.display = showEnd ? 'inline-flex' : 'none';
    }
    if (els.leaveRoomBtn && !els.leaveRoomBtn.hasAttribute('data-call-btn')) {
      const labelEl = els.leaveRoomBtn.querySelector('.leave-btn-label');
      const labelText = r.mode === 'random' ? dt('Disconnect', 'قطع الاتصال') : dt('Leave Room', 'مغادرة الغرفة');
      if (labelEl) {
        labelEl.textContent = labelText;
      } else {
        els.leaveRoomBtn.textContent = labelText;
      }
    }
    renderChatAvailability();
  }

  function renderChatAvailability() {
    if (!els.chatInput || !els.chatSendBtn || !state.room) return;
    const r = state.room;
    const partnerDisconnected = Boolean(r.mode === 'random' && r.partnerDisconnected);
    els.chatInput.disabled = partnerDisconnected;
    els.chatSendBtn.disabled = partnerDisconnected;

    if (partnerDisconnected) {
      els.chatInput.placeholder = dt('Partner disconnected. Tap Next Match or End Call.', 'غادر الطرف الآخر. اضغط مطابقة جديدة أو إنهاء المكالمة.');
      return;
    }

    const otherCount = Array.from(state.participants.values()).filter((p) => p.id !== state.clientId).length;
    if (otherCount === 0) {
      els.chatInput.placeholder = dt('Waiting for someone to join for direct P2P chat...', 'بانتظار انضمام شخص ما للدردشة المباشرة...');
      return;
    }

    let openCount = 0;
    for (const peer of state.peers.values()) {
      if (peer.dataChannel && peer.dataChannel.readyState === 'open') {
        openCount += 1;
      }
    }

    const agg = getAggregateVoiceStatus();
    if (openCount > 0) {
      els.chatInput.placeholder = r.mode === 'random'
        ? dt('Send a 1-on-1 P2P message...', 'أرسل رسالة خاصة مباشرة...')
        : 'Type a P2P message...';
    } else if (agg.phase === 'reconnecting') {
      els.chatInput.placeholder = dt('Connection interrupted. Reconnecting...', 'انقطع الاتصال. جارٍ إعادة الاتصال...');
    } else if (agg.phase === 'failed' || agg.phase === 'error') {
      els.chatInput.placeholder = dt('Connection interrupted. Tap Retry or Skip User.', 'انقطع الاتصال. اضغط إعادة المحاولة أو تخطي المستخدم.');
    } else {
      els.chatInput.placeholder = dt('Connecting peer-to-peer chat...', 'جارٍ تهيئة الدردشة المباشرة...');
    }
  }

  function appendLocalSystemMessage(text) {
    if (!state.room || !text) return;
    appendChatMessage({
      id: 'sys-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      system: true,
      username: 'System',
      text,
      timestamp: new Date().toISOString()
    }, true, false);
  }

  function emitTextChatActive() {
    if (!state.room) return;
    const now = Date.now();
    if (state.textChatActive && now - state.lastTextChatPingAt < 25000) return;
    state.textChatActive = true;
    state.lastTextChatPingAt = now;
    sendWs({ type: 'chat:active', active: true });
  }

  function sendP2PChatMessage(text) {
    if (!state.room) return false;
    if (state.room.mode === 'random' && state.room.partnerDisconnected) {
      showNotice(dt('Your partner disconnected. Tap Next Match or End Call.', 'غادر الطرف الآخر. اضغط مطابقة جديدة أو إنهاء المكالمة.'), 'warn');
      return false;
    }

    const otherParticipants = Array.from(state.participants.values()).filter((p) => p.id !== state.clientId && !state.skippedPeers.has(p.id));
    if (otherParticipants.length === 0) {
      showNotice(dt('Waiting for another participant to join.', 'بانتظار انضمام مشارك آخر.'), 'info');
      return false;
    }

    const openChannels = [];
    for (const p of otherParticipants) {
      const peer = state.peers.get(p.id);
      if (peer && peer.dataChannel && peer.dataChannel.readyState === 'open') {
        openChannels.push(peer.dataChannel);
      }
    }

    if (openChannels.length === 0) {
      for (const p of otherParticipants) {
        const peer = state.peers.get(p.id);
        if (!peer) {
          ensurePeerConnection(p.id);
        } else if (
          peer.failed ||
          peer.pc.connectionState === 'failed' ||
          peer.pc.iceConnectionState === 'failed' ||
          peer.pc.iceConnectionState === 'disconnected' ||
          (peer.dataChannel && peer.dataChannel.readyState === 'closed')
        ) {
          schedulePeerReconnect(p.id, 'chat_send_unavailable');
        }
      }
      renderReconnectBanner();
      return false;
    }

    const msgId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? ('p2p-' + crypto.randomUUID())
      : ('p2p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
    const msgObj = {
      id: msgId,
      system: false,
      senderId: state.clientId,
      username: state.username || dt('You', 'أنت'),
      text,
      timestamp: new Date().toISOString()
    };

    const wirePayload = JSON.stringify({
      type: 'chat',
      id: msgObj.id,
      username: msgObj.username,
      text: msgObj.text,
      timestamp: msgObj.timestamp
    });

    let deliveredCount = 0;
    for (const p of otherParticipants) {
      const peer = state.peers.get(p.id);
      if (!peer || !peer.dataChannel || peer.dataChannel.readyState !== 'open') continue;
      try {
        peer.dataChannel.send(wirePayload);
        deliveredCount += 1;
      } catch (err) {
        rtcLog('datachannel', { event: 'send_error', peerId: p.id, error: err && err.message ? err.message : String(err) }, 'warn');
        schedulePeerReconnect(p.id, 'datachannel_send_failed');
      }
    }

    if (deliveredCount === 0) {
      renderReconnectBanner();
      return false;
    }

    emitTextChatActive();
    appendChatMessage(msgObj, true, false);
    return true;
  }

  function syncSessionViewportHeight() {
    const inSession = document.body.classList.contains('in-room-session') || document.body.classList.contains('in-call-session');
    if (!inSession) {
      document.documentElement.style.removeProperty('--disc-vh');
      document.body.classList.remove('disc-kbd-open');
      return;
    }
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    if (h && h > 160) {
      document.documentElement.style.setProperty('--disc-vh', Math.round(h) + 'px');
    }
    const activeEl = document.activeElement;
    const inputFocused = Boolean(activeEl && (activeEl === els.chatInput || activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA'));
    const kbdShrink = vv ? ((window.innerHeight - vv.height > 120) || vv.height < 480) : (window.innerHeight < 480);
    document.body.classList.toggle('disc-kbd-open', Boolean(inputFocused && kbdShrink));
    if ((window.scrollY !== 0 || window.scrollX !== 0) && !inputFocused) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }

  function showRoomView() {
    const isCall = getPageMode() === 'random';
    if (els.lobbyView) els.lobbyView.style.display = 'none';
    if (els.roomView) els.roomView.style.display = 'flex';
    document.documentElement.classList.add('in-room-session');
    document.body.classList.add('in-room-session');
    document.documentElement.classList.toggle('in-call-session', isCall);
    document.body.classList.toggle('in-call-session', isCall);
    syncSessionViewportHeight();
    window.scrollTo(0, 0);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(syncSessionViewportHeight);
    }
    setTimeout(syncSessionViewportHeight, 120);
    updateRobotsDirective();
  }

  function showLobbyView() {
    document.documentElement.classList.remove('in-room-session', 'in-call-session');
    document.body.classList.remove('in-room-session', 'in-call-session', 'disc-kbd-open');
    if (els.roomView) els.roomView.style.display = 'none';
    if (els.lobbyView) els.lobbyView.style.display = 'block';
    syncSessionViewportHeight();
    updateRobotsDirective();
    renderLobby();
  }

  function emitVoiceState() {
    if (!state.room) return;
    const effectiveMuted = Boolean(state.muted || state.hostMuted || !state.micActive);
    const effectiveSpeaking = Boolean(state.speaking && !effectiveMuted);

    const selfParticipant = state.participants.get(state.clientId);
    if (selfParticipant) {
      selfParticipant.voiceJoined = true;
      selfParticipant.micActive = state.micActive;
      selfParticipant.muted = effectiveMuted;
      selfParticipant.speaking = effectiveSpeaking;
      renderParticipants();
    }
    renderVoiceControls();

    sendWs({
      type: 'voice:state',
      voiceJoined: true,
      micActive: state.micActive,
      muted: effectiveMuted,
      speaking: effectiveSpeaking
    });
  }

  function stopVoiceMonitor() {
    if (state.analyserTimer) {
      clearInterval(state.analyserTimer);
      state.analyserTimer = null;
    }
    if (state.audioCtx) {
      state.audioCtx.close().catch(() => {});
      state.audioCtx = null;
    }
    state.speaking = false;
  }

  function startVoiceMonitor(stream) {
    stopVoiceMonitor();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const data = new Uint8Array(analyser.fftSize);
      state.audioCtx = ctx;

      state.analyserTimer = setInterval(() => {
        if (!state.micActive || state.muted || state.hostMuted) {
          if (state.speaking) {
            state.speaking = false;
            emitVoiceState();
          }
          return;
        }
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const centered = (data[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const now = Date.now();
        if (rms > SPEAK_THRESHOLD) {
          state.lastSpeakSignalAt = now;
          if (!state.speaking) {
            state.speaking = true;
            emitVoiceState();
          }
        } else if (state.speaking && now - state.lastSpeakSignalAt > SPEAK_HANG_MS) {
          state.speaking = false;
          emitVoiceState();
        }
      }, 100);
    } catch {
      // AudioContext unavailable
    }
  }

  function playRemoteAudio(audioEl) {
    if (!audioEl) return;
    audioEl.play().then(() => {
      state.autoplayBlocked = false;
      renderVoiceControls();
    }).catch((err) => {
      rtcLog('media', { event: 'autoplay_blocked', error: err && err.message ? err.message : 'play blocked' }, 'warn');
      state.autoplayBlocked = true;
      showNotice(dt(
        'Speaker audio was paused by browser autoplay rules. Tap "Enable Speaker Audio" to hear participants.',
        'تم إيقاف صوت السماعة مؤقتاً بسبب قواعد التشغيل التلقائي في المتصفح. اضغط زر «الصوت» لسماع الطرف الآخر.'
      ), 'warn');
      renderVoiceControls();
    });
  }

  function clearPeerTimers(peer) {
    if (!peer) return;
    if (peer.connectWatchdog) {
      clearTimeout(peer.connectWatchdog);
      peer.connectWatchdog = null;
    }
    if (peer.disconnectGraceTimer) {
      clearTimeout(peer.disconnectGraceTimer);
      peer.disconnectGraceTimer = null;
    }
  }

  function clearPeerReconnectTimer(peerId) {
    const tid = state.peerReconnectTimers.get(peerId);
    if (tid) {
      clearTimeout(tid);
      state.peerReconnectTimers.delete(peerId);
    }
  }

  function clearPeerReconnectState(peerId) {
    clearPeerReconnectTimer(peerId);
    state.peerReconnectCounts.delete(peerId);
    const peer = state.peers.get(peerId);
    if (peer) {
      clearPeerTimers(peer);
      peer.lastError = '';
      peer.lastSignalingError = '';
      peer.interrupted = false;
      peer.reconnecting = false;
      peer.failed = false;
    }
    state.lastVoiceError = '';
    renderReconnectBanner();
    renderVoiceControls();
    renderChatAvailability();
    renderParticipants();
    if (getPageMode() === 'random') {
      renderCallScreenPartner();
    }
  }

  function cleanupPeer(peerId, options) {
    const keepReconnectState = Boolean(options && options.keepReconnectState);
    state.peerInitPromises.delete(peerId);
    if (!keepReconnectState) {
      clearPeerReconnectTimer(peerId);
      state.peerReconnectCounts.delete(peerId);
    }
    const peer = state.peers.get(peerId);
    if (!peer) return;
    clearPeerTimers(peer);
    if (peer.dataChannel) {
      try {
        peer.dataChannel.onopen = null;
        peer.dataChannel.onclose = null;
        peer.dataChannel.onerror = null;
        peer.dataChannel.onmessage = null;
        peer.dataChannel.close();
      } catch {
        // ignore dataChannel close errors
      }
    }
    try {
      peer.pc.onicecandidate = null;
      peer.pc.onicecandidateerror = null;
      peer.pc.onicegatheringstatechange = null;
      peer.pc.oniceconnectionstatechange = null;
      peer.pc.onsignalingstatechange = null;
      peer.pc.ontrack = null;
      peer.pc.onnegotiationneeded = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.close();
    } catch {
      // ignore close errors
    }
    if (peer.audioEl && peer.audioEl.parentNode) {
      peer.audioEl.srcObject = null;
      peer.audioEl.parentNode.removeChild(peer.audioEl);
    }
    state.peers.delete(peerId);
    if (!keepReconnectState) {
      renderReconnectBanner();
    }
    renderChatAvailability();
  }

  function cleanupAllPeers() {
    state.peerInitPromises.clear();
    for (const timerId of state.peerReconnectTimers.values()) {
      clearTimeout(timerId);
    }
    state.peerReconnectTimers.clear();
    state.peerReconnectCounts.clear();
    state.skippedPeers.clear();
    state.lastVoiceError = '';
    for (const peerId of Array.from(state.peers.keys())) {
      cleanupPeer(peerId);
    }
    state.autoplayBlocked = false;
    renderReconnectBanner();
  }

  function buildPeerFailureReason(peerId, peer) {
    const pc = peer.pc;
    const p = state.participants.get(peerId);
    const peerLabel = (p && p.username) ? p.username : 'participant';
    const localTotal = peer.localCandidateCounts.host + peer.localCandidateCounts.srflx + peer.localCandidateCounts.prflx;
    const remoteTotal = peer.remoteCandidateCounts.host + peer.remoteCandidateCounts.srflx + peer.remoteCandidateCounts.prflx;

    if (peer.lastSignalingError) {
      return 'Peer-to-peer signaling failed with ' + peerLabel + ': ' + peer.lastSignalingError + '.';
    }
    if (pc.signalingState !== 'stable') {
      return 'Direct peer-to-peer connection with ' + peerLabel + ' did not finish signaling (state: "' + pc.signalingState + '").';
    }
    if (localTotal === 0) {
      return 'Direct peer-to-peer connection failed: browser gathered 0 network ICE candidates (iceGatheringState: ' + pc.iceGatheringState + ').';
    }
    if (remoteTotal === 0) {
      return 'Direct peer-to-peer connection failed: no network ICE candidates arrived from ' + peerLabel + '.';
    }
    return 'Direct peer-to-peer connection with ' + peerLabel + ' was interrupted (STUN-only WebRTC).';
  }

  async function executePeerReconnect(peerId, attemptNumber) {
    if (!state.room || !peerId || peerId === state.clientId) return;
    if (state.room.mode === 'random' && state.room.partnerDisconnected) return;
    if (!state.participants.has(peerId) || state.skippedPeers.has(peerId)) return;

    const existing = state.peers.get(peerId);
    if (existing && existing.pc) {
      const dcOpen = Boolean(existing.dataChannel && existing.dataChannel.readyState === 'open');
      if ((existing.pc.connectionState === 'connected' || existing.pc.iceConnectionState === 'connected' || existing.pc.iceConnectionState === 'completed') && dcOpen) {
        clearPeerReconnectState(peerId);
        return;
      }
    }

    rtcLog('peer-reconnect', { peerId, event: 'attempt_start', attempt: attemptNumber }, 'info');

    if (
      attemptNumber === 1 &&
      existing &&
      existing.pc &&
      existing.pc.signalingState === 'stable' &&
      existing.pc.connectionState !== 'closed' &&
      existing.pc.connectionState !== 'failed' &&
      existing.pc.iceConnectionState !== 'failed' &&
      (!existing.dataChannel || existing.dataChannel.readyState !== 'closed') &&
      typeof existing.pc.restartIce === 'function'
    ) {
      try {
        existing.interrupted = true;
        existing.reconnecting = true;
        existing.failed = false;
        existing.pc.restartIce();
        schedulePeerWatchdog(peerId, existing);
        await triggerOffer(peerId, existing, { iceRestart: true });
        return;
      } catch (err) {
        rtcLog('peer-reconnect', { peerId, event: 'ice_restart_fallback', error: err && err.message ? err.message : String(err) }, 'warn');
      }
    }

    cleanupPeer(peerId, { keepReconnectState: true });
    if (state.iceServersLoadedAt === 0 || (Date.now() - state.iceServersLoadedAt > ICE_REFRESH_INTERVAL_MS)) {
      await loadIceConfig(true);
    }
    const rebuilt = await ensurePeerConnection(peerId);
    if (rebuilt) {
      rebuilt.interrupted = true;
      rebuilt.reconnecting = true;
      rebuilt.failed = false;
      renderReconnectBanner();
      renderVoiceControls();
      renderChatAvailability();
      renderParticipants();
      if (getPageMode() === 'random') {
        renderCallScreenPartner();
      }
    }
  }

  function schedulePeerReconnect(peerId, reasonDetail) {
    if (!state.room || !peerId || peerId === state.clientId) return;
    if (state.room.mode === 'random' && state.room.partnerDisconnected) return;
    if (!state.participants.has(peerId) || state.skippedPeers.has(peerId)) return;
    if (state.peerReconnectTimers.has(peerId)) return;

    const currentPeer = state.peers.get(peerId);
    if (currentPeer && currentPeer.pc) {
      const pc = currentPeer.pc;
      const dcOpen = Boolean(currentPeer.dataChannel && currentPeer.dataChannel.readyState === 'open');
      if ((pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') && dcOpen) {
        return;
      }
    }

    const attemptsSoFar = state.peerReconnectCounts.get(peerId) || 0;
    if (attemptsSoFar >= P2P_MAX_RECONNECT_ATTEMPTS) {
      if (currentPeer) {
        currentPeer.reconnecting = false;
        currentPeer.interrupted = true;
        currentPeer.failed = true;
      }
      rtcLog('peer-reconnect', { peerId, event: 'retries_exhausted', attempts: attemptsSoFar, reason: reasonDetail || '' }, 'warn');
      renderReconnectBanner();
      renderVoiceControls();
      renderChatAvailability();
      renderParticipants();
      if (getPageMode() === 'random') {
        renderCallScreenPartner();
      }
      return;
    }

    const nextAttempt = attemptsSoFar + 1;
    state.peerReconnectCounts.set(peerId, nextAttempt);
    if (currentPeer) {
      currentPeer.interrupted = true;
      currentPeer.reconnecting = true;
      currentPeer.failed = false;
    }

    const delayMs = P2P_RECONNECT_DELAYS_MS[Math.min(nextAttempt - 1, P2P_RECONNECT_DELAYS_MS.length - 1)];
    rtcLog('peer-reconnect', { peerId, event: 'scheduled', attempt: nextAttempt, delayMs, reason: reasonDetail || '' }, 'warn');

    renderReconnectBanner();
    renderVoiceControls();
    renderChatAvailability();
    renderParticipants();
    if (getPageMode() === 'random') {
      renderCallScreenPartner();
    }

    const timerId = setTimeout(() => {
      state.peerReconnectTimers.delete(peerId);
      executePeerReconnect(peerId, nextAttempt);
    }, delayMs);
    state.peerReconnectTimers.set(peerId, timerId);
  }

  function scheduleDisconnectGrace(peerId, peer) {
    if (!peer || peer.disconnectGraceTimer) return;
    if (!state.room || (state.room.mode === 'random' && state.room.partnerDisconnected)) return;
    if (!state.participants.has(peerId) || state.skippedPeers.has(peerId)) return;

    peer.disconnectGraceTimer = setTimeout(() => {
      peer.disconnectGraceTimer = null;
      if (!state.room || state.peers.get(peerId) !== peer || !peer.pc) return;
      const pc = peer.pc;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed' || pc.connectionState === 'connected') {
        return;
      }
      schedulePeerReconnect(peerId, 'ice_disconnected');
    }, ICE_DISCONNECT_GRACE_MS);
  }

  function surfacePeerFailure(peerId, peer) {
    clearPeerTimers(peer);
    if (!state.room || !state.participants.has(peerId) || state.skippedPeers.has(peerId)) return;
    if (state.room.mode === 'random' && state.room.partnerDisconnected) return;

    const reason = buildPeerFailureReason(peerId, peer);
    peer.lastError = reason;
    peer.interrupted = true;
    rtcLog('peer-failure', {
      peerId,
      iceGatheringState: peer.pc.iceGatheringState,
      iceConnectionState: peer.pc.iceConnectionState,
      connectionState: peer.pc.connectionState,
      signalingState: peer.pc.signalingState,
      dataChannelState: peer.dataChannel ? peer.dataChannel.readyState : 'none',
      localCandidates: peer.localCandidateCounts,
      remoteCandidates: peer.remoteCandidateCounts,
      iceErrors: peer.iceErrors.slice(-5),
      reason
    }, 'warn');
    schedulePeerReconnect(peerId, reason);
  }

  function schedulePeerWatchdog(peerId, peer) {
    clearPeerTimers(peer);
    peer.connectWatchdog = setTimeout(() => {
      if (!state.room || state.peers.get(peerId) !== peer || !peer.pc) return;
      const pc = peer.pc;
      const dcOpen = Boolean(peer.dataChannel && peer.dataChannel.readyState === 'open');
      if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed' || dcOpen) {
        return;
      }

      rtcLog('watchdog', {
        peerId,
        iceGatheringState: pc.iceGatheringState,
        iceConnectionState: pc.iceConnectionState,
        connectionState: pc.connectionState,
        signalingState: pc.signalingState,
        dataChannelState: peer.dataChannel ? peer.dataChannel.readyState : 'none',
        localCandidates: peer.localCandidateCounts,
        remoteCandidates: peer.remoteCandidateCounts,
        iceErrors: peer.iceErrors.slice(-5)
      }, 'warn');

      surfacePeerFailure(peerId, peer);
    }, ICE_CONNECT_WATCHDOG_MS);
  }

  async function applyLocalTrackToPeers() {
    const track = state.micActive && state.localStream ? state.localStream.getAudioTracks()[0] || null : null;
    if (track) {
      track.enabled = !(state.muted || state.hostMuted);
    }

    const peerIds = new Set([
      ...Array.from(state.peers.keys()),
      ...Array.from(state.peerInitPromises.keys())
    ]);

    for (const peerId of peerIds) {
      try {
        const peer = state.peers.get(peerId) || await ensurePeerConnection(peerId);
        if (!peer || !peer.transceiver) continue;
        const desiredDirection = track ? 'sendrecv' : 'recvonly';
        await peer.transceiver.sender.replaceTrack(track);
        const dirChanged = peer.transceiver.direction !== desiredDirection;
        if (dirChanged) {
          peer.transceiver.direction = desiredDirection;
        }
        if (dirChanged || !peer.hasNegotiatedSendrecv) {
          if (track) peer.hasNegotiatedSendrecv = true;
          peer.pendingNegotiation = true;
          if (peer.pc.signalingState === 'stable' && !peer.makingOffer) {
            await triggerOffer(peerId, peer);
          }
        }
      } catch (err) {
        rtcLog('media', { event: 'track_update_error', peerId, error: err && err.message ? err.message : String(err) }, 'warn');
      }
    }
  }

  async function triggerOffer(peerId, peer, offerOptions) {
    if (!peer || !peer.pc || peer.pc.signalingState === 'closed') return;
    if (peer.makingOffer || peer.isSettingRemoteDescription) {
      peer.pendingNegotiation = true;
      return;
    }
    if (peer.pc.signalingState !== 'stable') {
      peer.pendingNegotiation = true;
      rtcLog('signaling', { event: 'offer_deferred', peerId, signalingState: peer.pc.signalingState });
      return;
    }

    try {
      peer.makingOffer = true;
      peer.pendingNegotiation = false;
      const offer = await peer.pc.createOffer(offerOptions);
      if (peer.isSettingRemoteDescription || peer.pc.signalingState !== 'stable') {
        peer.pendingNegotiation = true;
        rtcLog('signaling', { event: 'offer_aborted_unstable', peerId, signalingState: peer.pc.signalingState });
        return;
      }
      await peer.pc.setLocalDescription(offer);
      const sent = sendWs({
        type: 'rtc:offer',
        toId: peerId,
        sdp: peer.pc.localDescription
      });
      rtcLog('signaling', {
        event: 'rtc:offer_sent',
        peerId,
        sent,
        iceRestart: Boolean(offerOptions && offerOptions.iceRestart),
        signalingState: peer.pc.signalingState,
        sdpBytes: peer.pc.localDescription && peer.pc.localDescription.sdp ? peer.pc.localDescription.sdp.length : 0
      });
    } catch (err) {
      if (peer.pc.signalingState !== 'stable' || peer.isSettingRemoteDescription) {
        peer.pendingNegotiation = true;
        rtcLog('signaling', { event: 'offer_glare_deferred', peerId, signalingState: peer.pc.signalingState }, 'info');
        return;
      }
      peer.lastSignalingError = err && err.message ? err.message : 'Offer creation failed';
      rtcLog('signaling', { event: 'offer_error', peerId, error: peer.lastSignalingError }, 'warn');
      schedulePeerReconnect(peerId, peer.lastSignalingError);
    } finally {
      peer.makingOffer = false;
    }
  }

  async function ensurePeerConnection(peerId) {
    if (!state.room || !peerId || peerId === state.clientId) return null;
    if (state.peers.has(peerId)) return state.peers.get(peerId);
    if (state.peerInitPromises.has(peerId)) {
      return state.peerInitPromises.get(peerId);
    }

    const initPromise = (async () => {
      if (typeof RTCPeerConnection === 'undefined') {
        const msg = dt(
          'Your browser does not support WebRTC voice connections (RTCPeerConnection unavailable).',
          'متصفحك لا يدعم المكالمات الصوتية عبر WebRTC (RTCPeerConnection غير متاح).'
        );
        state.lastVoiceError = msg;
        showNotice(msg, 'error');
        return null;
      }

      if (state.iceServersLoadedAt === 0 || (Date.now() - state.iceServersLoadedAt > ICE_REFRESH_INTERVAL_MS)) {
        await loadIceConfig();
      }

      if (!state.room || !state.participants.has(peerId)) {
        return null;
      }
      if (state.peers.has(peerId)) {
        return state.peers.get(peerId);
      }

      rtcLog('peer-init', {
        peerId,
        iceMode: 'stun-only',
        stunSource: state.stunSource,
        iceServers: sanitizeIceServersForLog(state.iceServers)
      });

      const pc = new RTCPeerConnection({
        iceServers: state.iceServers
      });

      const dataChannel = pc.createDataChannel('afriwidget-chat', {
        ordered: true,
        negotiated: true,
        id: 0
      });

      const polite = String(state.clientId) < String(peerId);
      const peer = {
        id: peerId,
        pc,
        dataChannel,
        polite,
        makingOffer: false,
        pendingNegotiation: false,
        hasNegotiatedSendrecv: false,
        ignoreOffer: false,
        isSettingRemoteDescription: false,
        isSettingRemoteAnswerPending: false,
        pendingCandidates: [],
        transceiver: null,
        audioEl: null,
        localCandidateCounts: { host: 0, srflx: 0, prflx: 0, relay: 0, unknown: 0 },
        remoteCandidateCounts: { host: 0, srflx: 0, prflx: 0, relay: 0, unknown: 0 },
        iceErrors: [],
        lastError: '',
        lastSignalingError: '',
        interrupted: false,
        reconnecting: Boolean(state.peerReconnectCounts.get(peerId) || state.peerReconnectTimers.has(peerId)),
        failed: false,
        connectWatchdog: null,
        disconnectGraceTimer: null
      };

      dataChannel.onopen = () => {
        rtcLog('datachannel', { event: 'open', peerId });
        clearPeerReconnectState(peerId);
      };

      dataChannel.onclose = () => {
        rtcLog('datachannel', { event: 'close', peerId });
        renderChatAvailability();
        if (
          state.room &&
          !(state.room.mode === 'random' && state.room.partnerDisconnected) &&
          state.participants.has(peerId) &&
          !state.skippedPeers.has(peerId) &&
          pc.connectionState !== 'closed' &&
          (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected' || pc.connectionState === 'failed')
        ) {
          scheduleDisconnectGrace(peerId, peer);
        }
      };

      dataChannel.onerror = (event) => {
        const errMsg = event && event.error && event.error.message ? event.error.message : 'DataChannel error';
        rtcLog('datachannel', { event: 'error', peerId, error: errMsg }, 'warn');
        renderChatAvailability();
      };

      dataChannel.onmessage = (event) => {
        if (!state.room || typeof event.data !== 'string') return;
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!payload || payload.type !== 'chat' || typeof payload.text !== 'string') return;
        const cleanedText = payload.text.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').replace(/\r\n?/g, '\n').trim();
        if (!cleanedText || cleanedText.length > 500) return;

        const sender = state.participants.get(peerId);
        const senderName = sender
          ? sender.username
          : (typeof payload.username === 'string' && payload.username.trim() ? payload.username.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, 24) : 'Participant');

        emitTextChatActive();
        appendChatMessage({
          id: typeof payload.id === 'string' ? payload.id.slice(0, 64) : ('p2p-' + Date.now()),
          system: false,
          senderId: peerId,
          username: senderName,
          text: cleanedText,
          timestamp: typeof payload.timestamp === 'string' ? payload.timestamp : new Date().toISOString()
        }, true, true);
      };

      const localTrack = state.micActive && state.localStream ? state.localStream.getAudioTracks()[0] || null : null;
      if (localTrack) {
        localTrack.enabled = !(state.muted || state.hostMuted);
        peer.transceiver = pc.addTransceiver(localTrack, {
          direction: 'sendrecv',
          streams: state.localStream ? [state.localStream] : []
        });
        peer.hasNegotiatedSendrecv = true;
      } else {
        peer.transceiver = pc.addTransceiver('audio', {
          direction: 'recvonly'
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const candJson = event.candidate.toJSON ? event.candidate.toJSON() : event.candidate;
          const summary = parseIceCandidateSummary(candJson.candidate);
          peer.localCandidateCounts[summary.type] = (peer.localCandidateCounts[summary.type] || 0) + 1;
          rtcLog('ice-local', {
            peerId,
            type: summary.type,
            protocol: summary.protocol,
            iceGatheringState: pc.iceGatheringState
          });
          sendWs({
            type: 'rtc:ice-candidate',
            toId: peerId,
            candidate: candJson
          });
        } else {
          rtcLog('ice-local', {
            peerId,
            event: 'end-of-candidates',
            iceGatheringState: pc.iceGatheringState,
            counts: { ...peer.localCandidateCounts }
          });
        }
      };

      pc.onicecandidateerror = (event) => {
        const entry = {
          errorCode: event && typeof event.errorCode === 'number' ? event.errorCode : null,
          errorText: event && event.errorText ? String(event.errorText) : 'ICE candidate error',
          url: event && event.url ? String(event.url).split('?')[0] : ''
        };
        peer.iceErrors.push(entry);
        if (peer.iceErrors.length > 20) peer.iceErrors.shift();
        rtcLog('icecandidateerror', { peerId, ...entry }, 'warn');
      };

      pc.onicegatheringstatechange = () => {
        rtcLog('iceGatheringState', { peerId, iceGatheringState: pc.iceGatheringState, counts: { ...peer.localCandidateCounts } });
      };

      pc.oniceconnectionstatechange = () => {
        rtcLog('iceConnectionState', {
          peerId,
          iceConnectionState: pc.iceConnectionState,
          connectionState: pc.connectionState,
          iceGatheringState: pc.iceGatheringState,
          signalingState: pc.signalingState
        }, pc.iceConnectionState === 'failed' ? 'error' : 'info');

        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          clearPeerReconnectState(peerId);
        } else if (pc.iceConnectionState === 'failed') {
          surfacePeerFailure(peerId, peer);
        } else if (pc.iceConnectionState === 'disconnected') {
          scheduleDisconnectGrace(peerId, peer);
        }
      };

      pc.onsignalingstatechange = () => {
        rtcLog('signalingState', { peerId, signalingState: pc.signalingState });
        if (pc.signalingState === 'stable' && peer.pendingNegotiation && !peer.makingOffer) {
          queueMicrotask(() => triggerOffer(peerId, peer));
        }
      };

      pc.ontrack = (event) => {
        rtcLog('media', { event: 'remote_track_received', peerId, kind: event.track ? event.track.kind : 'audio' });
        const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
        if (!peer.audioEl && els.audioContainer) {
          const audio = document.createElement('audio');
          audio.autoplay = true;
          audio.playsInline = true;
          audio.setAttribute('data-peer-id', peerId);
          els.audioContainer.appendChild(audio);
          peer.audioEl = audio;
        }
        if (peer.audioEl) {
          peer.audioEl.srcObject = stream;
          playRemoteAudio(peer.audioEl);
        }
      };

      pc.onnegotiationneeded = () => {
        rtcLog('signaling', { event: 'negotiationneeded', peerId, signalingState: pc.signalingState });
        triggerOffer(peerId, peer);
      };

      pc.onconnectionstatechange = () => {
        rtcLog('connectionState', {
          peerId,
          connectionState: pc.connectionState,
          iceConnectionState: pc.iceConnectionState,
          iceGatheringState: pc.iceGatheringState,
          signalingState: pc.signalingState
        }, pc.connectionState === 'failed' ? 'error' : 'info');

        if (pc.connectionState === 'connected') {
          clearPeerReconnectState(peerId);
          return;
        }
        if (pc.connectionState === 'failed') {
          surfacePeerFailure(peerId, peer);
          return;
        }
        if (pc.connectionState === 'disconnected') {
          scheduleDisconnectGrace(peerId, peer);
        }
        renderVoiceControls();
        renderChatAvailability();
        if (getPageMode() === 'random') {
          renderCallScreenPartner();
        }
      };

      state.peers.set(peerId, peer);
      schedulePeerWatchdog(peerId, peer);
      renderVoiceControls();
      if (getPageMode() === 'random') {
        renderCallScreenPartner();
      }
      return peer;
    })();

    state.peerInitPromises.set(peerId, initPromise);
    try {
      return await initPromise;
    } finally {
      if (state.peerInitPromises.get(peerId) === initPromise) {
        state.peerInitPromises.delete(peerId);
      }
    }
  }

  function extractSdpFingerprint(sdpText) {
    const match = String(sdpText || '').match(/^a=fingerprint:([^\r\n]+)/m);
    return match ? match[1].trim() : '';
  }

  async function handleRtcOfferOrAnswer(msg) {
    if (!state.room || msg.roomId !== state.room.id) return;
    if (state.skippedPeers.has(msg.fromId)) return;

    if (msg.sdp && msg.sdp.type === 'offer') {
      const existing = state.peers.get(msg.fromId);
      if (existing && existing.pc) {
        const currentRemoteFp = existing.pc.remoteDescription ? extractSdpFingerprint(existing.pc.remoteDescription.sdp) : '';
        const incomingFp = extractSdpFingerprint(msg.sdp.sdp);
        const fpChanged = Boolean(currentRemoteFp && incomingFp && currentRemoteFp !== incomingFp);
        const brokenPc = (
          existing.pc.connectionState === 'failed' ||
          existing.pc.connectionState === 'closed' ||
          existing.pc.iceConnectionState === 'failed' ||
          (existing.dataChannel && existing.dataChannel.readyState === 'closed')
        );
        if (fpChanged || brokenPc) {
          rtcLog('signaling', { event: 'rebuild_peer_for_fresh_offer', fromId: msg.fromId, fpChanged, brokenPc }, 'info');
          cleanupPeer(msg.fromId, { keepReconnectState: true });
        }
      }
    }

    const peer = await ensurePeerConnection(msg.fromId);
    if (!peer || !msg.sdp) return;

    const pc = peer.pc;
    const description = new RTCSessionDescription(msg.sdp);

    try {
      const readyForOffer = !peer.makingOffer && (pc.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
      const offerCollision = description.type === 'offer' && !readyForOffer;

      rtcLog('signaling', {
        event: msg.type + '_received',
        fromId: msg.fromId,
        signalingState: pc.signalingState,
        offerCollision,
        polite: peer.polite
      });

      peer.ignoreOffer = !peer.polite && offerCollision;
      if (peer.ignoreOffer) {
        rtcLog('signaling', { event: 'glare_ignored_impolite', fromId: msg.fromId });
        return;
      }

      peer.isSettingRemoteDescription = true;
      peer.isSettingRemoteAnswerPending = description.type === 'answer';
      await pc.setRemoteDescription(description);
      peer.isSettingRemoteAnswerPending = false;
      peer.lastSignalingError = '';

      while (peer.pendingCandidates.length > 0) {
        const candidate = peer.pendingCandidates.shift();
        await pc.addIceCandidate(candidate).catch((err) => {
          rtcLog('ice-remote', { event: 'queued_candidate_error', fromId: msg.fromId, error: err && err.message ? err.message : String(err) }, 'warn');
        });
      }

      if (description.type === 'offer') {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({
          type: 'rtc:answer',
          toId: msg.fromId,
          sdp: pc.localDescription
        });
        rtcLog('signaling', {
          event: 'rtc:answer_sent',
          toId: msg.fromId,
          signalingState: pc.signalingState
        });
      }

      peer.isSettingRemoteDescription = false;
      if (pc.signalingState === 'stable' && peer.pendingNegotiation && !peer.makingOffer) {
        queueMicrotask(() => triggerOffer(msg.fromId, peer));
      }
    } catch (err) {
      peer.isSettingRemoteAnswerPending = false;
      peer.isSettingRemoteDescription = false;
      const errMsg = err && err.message ? err.message : String(err);
      peer.lastSignalingError = errMsg;
      rtcLog('signaling', { event: 'signaling_error', fromId: msg.fromId, error: errMsg }, 'warn');
      schedulePeerReconnect(msg.fromId, errMsg);
    }
  }

  async function handleRtcIceCandidate(msg) {
    if (!state.room || msg.roomId !== state.room.id) return;
    const peer = state.peers.get(msg.fromId) || await ensurePeerConnection(msg.fromId);
    if (!peer || !msg.candidate) return;

    if (!msg.candidate.candidate) {
      if (peer.pc.remoteDescription && peer.pc.remoteDescription.type) {
        peer.pc.addIceCandidate(null).catch(() => {});
      }
      rtcLog('ice-remote', { fromId: msg.fromId, event: 'end-of-candidates' });
      return;
    }

    const summary = parseIceCandidateSummary(msg.candidate.candidate);
    peer.remoteCandidateCounts[summary.type] = (peer.remoteCandidateCounts[summary.type] || 0) + 1;
    rtcLog('ice-remote', {
      fromId: msg.fromId,
      type: summary.type,
      protocol: summary.protocol
    });

    try {
      const ice = new RTCIceCandidate(msg.candidate);
      if (peer.pc.remoteDescription && peer.pc.remoteDescription.type) {
        await peer.pc.addIceCandidate(ice);
      } else {
        peer.pendingCandidates.push(ice);
      }
    } catch (err) {
      if (!peer.ignoreOffer) {
        rtcLog('ice-remote', { event: 'add_candidate_error', fromId: msg.fromId, type: summary.type, error: err && err.message ? err.message : String(err) }, 'warn');
      }
    }
  }

  async function enableMic() {
    if (!state.room) return;
    if (state.hostMuted) {
      showNotice(dt('You are muted by the room host.', 'تم كتم صوتك من قِبل مضيف الغرفة.'), 'warn');
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showNotice(dt(
        'Your browser does not support microphone capture (requires HTTPS and WebRTC audio support).',
        'متصفحك لا يدعم التقاط الميكروفون (يتطلب HTTPS ودعم صوت WebRTC).'
      ), 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      if (state.localStream) {
        state.localStream.getTracks().forEach((t) => t.stop());
      }
      state.localStream = stream;
      state.micActive = true;
      state.muted = false;
      rtcLog('media', { event: 'mic_enabled', tracks: stream.getAudioTracks().length });
      startVoiceMonitor(stream);
      await applyLocalTrackToPeers();
      emitVoiceState();
      if (!state.lastVoiceError) {
        hideNotice();
      }
    } catch (err) {
      const errName = err && err.name ? err.name : 'Error';
      let msg = dt(
        'Microphone could not be accessed (' + errName + '). You can still listen and chat.',
        'تعذر الوصول إلى الميكروفون (' + errName + '). لا يزال بإمكانك الاستماع والدردشة نصياً.'
      );
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        msg = dt(
          'Microphone permission was denied in your browser settings. Allow microphone access for this site to speak.',
          'تم رفض إذن الميكروفون في إعدادات المتصفح. اسمح بالوصول إلى الميكروفون لهذا الموقع للتحدث.'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        msg = dt(
          'No microphone device was detected on this device. Connect a mic to speak.',
          'لم يتم العثور على ميكروفون متصل بهذا الجهاز. وصّل ميكروفوناً للتحدث.'
        );
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        msg = dt(
          'Your microphone is busy or blocked by another app/OS setting.',
          'الميكروفون مشغول أو محظور بواسطة تطبيق آخر أو إعدادات النظام.'
        );
      }
      rtcLog('media', { event: 'mic_error', errorName: errName, message: err && err.message ? err.message : '' }, 'warn');
      showNotice(msg, 'warn');
    }
  }

  async function disableMic() {
    stopVoiceMonitor();
    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
      state.localStream = null;
    }
    state.micActive = false;
    state.muted = true;
    await applyLocalTrackToPeers();
    emitVoiceState();
  }

  async function toggleMute() {
    if (!state.micActive) {
      await enableMic();
      return;
    }
    if (state.hostMuted) {
      showNotice(dt('You cannot unmute while muted by the room host.', 'لا يمكنك إلغاء الكتم أثناء كتمك من قِبل المضيف.'), 'warn');
      return;
    }
    state.muted = !state.muted;
    if (state.localStream) {
      state.localStream.getAudioTracks().forEach((t) => {
        t.enabled = !state.muted;
      });
    }
    if (state.muted) {
      state.speaking = false;
    }
    emitVoiceState();
  }

  function stopQueueTimer() {
    state.inRandomQueue = false;
    if (state.queueTimer) {
      clearInterval(state.queueTimer);
      state.queueTimer = null;
    }
  }

  function startQueueTimer() {
    stopQueueTimer();
    state.inRandomQueue = true;
    state.queueStartedAt = Date.now();
    const updateElapsed = () => {
      if (!els.randomWaitElapsed) return;
      const secs = Math.max(0, Math.floor((Date.now() - state.queueStartedAt) / 1000));
      els.randomWaitElapsed.textContent = dt('Searching... ' + secs + 's', 'جارٍ البحث... ' + secs + 'ث');
    };
    updateElapsed();
    state.queueTimer = setInterval(updateElapsed, 1000);
  }

  function enterRoomSession(roomSnapshot) {
    stopQueueTimer();
    cleanupAllPeers();
    state.room = roomSnapshot;
    state.hostMuted = false;
    state.unreadMessages = 0;
    state.textChatActive = false;
    state.lastTextChatPingAt = 0;
    updateUnreadBadges();
    if (els.callLastMsgPreview) els.callLastMsgPreview.style.display = 'none';
    state.participants.clear();

    (roomSnapshot.participants || []).forEach((p) => {
      state.participants.set(p.id, p);
      if (p.id === state.clientId) {
        state.hostMuted = Boolean(p.hostMuted);
      }
    });

    if (els.chatMessages) {
      els.chatMessages.textContent = '';
      if (roomSnapshot.mode === 'random') {
        const partner = (roomSnapshot.participants || []).find((p) => p.id !== state.clientId);
        const partnerLabel = (partner && partner.username) ? partner.username : dt('Anonymous', 'مجهول');
        appendLocalSystemMessage(dt(
          'Connected 1-on-1 with ' + partnerLabel + '. Voice and messages are sent directly peer-to-peer.',
          'تم الاتصال 1 ضد 1 مع ' + partnerLabel + '. يتم إرسال الصوت والرسائل مباشرة بين الطرفين.'
        ));
      } else {
        appendLocalSystemMessage('Joined "' + roomSnapshot.name + '". Voice and messages are sent directly peer-to-peer.');
      }
      els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
    }

    const basePath = getPageBasePath();
    if (roomSnapshot.mode === 'custom') {
      const cleanUrl = basePath + '?room=' + encodeURIComponent(roomSnapshot.id);
      try {
        window.history.replaceState({}, '', cleanUrl);
      } catch {
        // ignore history error
      }
    } else {
      try {
        window.history.replaceState({}, '', basePath);
      } catch {
        // ignore
      }
    }

    if (getPageMode() === 'random') {
      setCallChatOpen(false);
      startCallTimer();
    } else {
      setMobileRoomTab('chat');
    }

    showRoomView();
    renderRoomHeader();
    renderParticipants();
    renderVoiceControls();

    // Open receive/send peer connections for existing participants immediately
    for (const p of state.participants.values()) {
      if (p.id !== state.clientId) {
        ensurePeerConnection(p.id);
      }
    }
    emitVoiceState();
  }

  async function resetActiveRoomState(keepMic = false) {
    stopCallTimer();
    setCallChatOpen(false);
    cleanupAllPeers();
    if (!keepMic && state.micActive) {
      await disableMic();
    }
    state.room = null;
    state.hostMuted = false;
    state.unreadMessages = 0;
    state.textChatActive = false;
    state.lastTextChatPingAt = 0;
    updateUnreadBadges();
    state.participants.clear();
    if (els.callPartnerCountry) {
      els.callPartnerCountry.style.display = 'none';
      if (els.callPartnerCountryText) els.callPartnerCountryText.textContent = '';
    }
    const basePath = getPageBasePath();
    try {
      if (window.location.search || window.location.pathname.indexOf('/discussion/room/') === 0) {
        window.history.replaceState({}, '', basePath);
      }
    } catch {
      // ignore
    }
    showLobbyView();
  }

  function handleWsEvent(msg) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'pong':
        return;

      case 'session:init': {
        state.clientId = msg.clientId;
        if (typeof msg.participantKey === 'string' && msg.participantKey) {
          state.participantKey = msg.participantKey;
        }
        if (typeof msg.sessionToken === 'string' && msg.sessionToken) {
          state.sessionToken = msg.sessionToken;
          try {
            localStorage.setItem(STORAGE_SESSION_KEY, msg.sessionToken);
          } catch {
            // ignore localStorage error
          }
          try {
            sessionStorage.setItem(STORAGE_SESSION_KEY, msg.sessionToken);
          } catch {
            // ignore sessionStorage error
          }
        }
        if (msg.lobby) {
          state.lobby = msg.lobby;
          renderLobby();
        }
        if (state.username) {
          sendWs({ type: 'set-username', username: state.username });
        } else {
          const inviteRoom = getInviteRoomFromUrl();
          if (inviteRoom) {
            showNotice('Enter a display name above to join the invited room (' + inviteRoom + ').', 'info');
            if (els.usernameInput) els.usernameInput.focus();
          }
        }
        return;
      }

      case 'username:accepted': {
        state.username = msg.username || '';
        if (els.usernameInput) els.usernameInput.value = state.username;
        try {
          if (state.username) {
            sessionStorage.setItem(STORAGE_USERNAME_KEY, state.username);
          } else {
            sessionStorage.removeItem(STORAGE_USERNAME_KEY);
          }
        } catch {
          // ignore storage quota errors
        }
        syncUsernameUI();
        hideNotice();

        if (typeof state.pendingAction === 'function') {
          const fn = state.pendingAction;
          state.pendingAction = null;
          fn();
        } else {
          const inviteRoom = getInviteRoomFromUrl();
          if (inviteRoom && !state.room) {
            sendWs({ type: 'room:join', roomId: inviteRoom });
          }
        }
        return;
      }

      case 'lobby:update': {
        state.lobby = {
          publicRoomCount: msg.publicRoomCount || 0,
          onlineCount: msg.onlineCount || 0,
          publicRooms: msg.publicRooms || []
        };
        if (!state.room) {
          renderLobby();
        }
        return;
      }

      case 'random:queued': {
        startQueueTimer();
        renderLobby();
        return;
      }

      case 'random:cancelled': {
        stopQueueTimer();
        renderLobby();
        return;
      }

      case 'random:matched':
      case 'room:joined': {
        hideNotice();
        if (msg.room) {
          enterRoomSession(msg.room);
        }
        return;
      }

      case 'room:left': {
        if (msg.lobby) {
          state.lobby = msg.lobby;
        }
        resetActiveRoomState(false);
        return;
      }

      case 'peer:joined': {
        if (!state.room || msg.roomId !== state.room.id || !msg.participant) return;
        const incoming = msg.participant.id === state.clientId && msg.participant.country
          ? { ...msg.participant, country: undefined }
          : msg.participant;
        state.participants.set(msg.participant.id, incoming);
        renderParticipants();
        renderChatAvailability();
        if (msg.participant.id !== state.clientId) {
          if (state.room.mode !== 'random') {
            appendLocalSystemMessage(msg.participant.username + ' joined the room.');
          }
          ensurePeerConnection(msg.participant.id);
        }
        return;
      }

      case 'peer:left': {
        if (!state.room || msg.roomId !== state.room.id) return;
        const departing = state.participants.get(msg.peerId);
        const departingName = (departing && departing.username) || msg.username || 'Participant';
        state.participants.delete(msg.peerId);
        state.skippedPeers.delete(msg.peerId);
        cleanupPeer(msg.peerId);
        renderReconnectBanner();
        renderParticipants();
        renderVoiceControls();
        renderChatAvailability();
        if (state.room.mode !== 'random') {
          if (msg.reason === 'kicked') {
            appendLocalSystemMessage(departingName + ' was removed by the room host.');
          } else {
            appendLocalSystemMessage(departingName + ' left the room.');
          }
        }
        return;
      }

      case 'participant:updated': {
        if (!state.room || msg.roomId !== state.room.id || !msg.participant) return;
        const existing = state.participants.get(msg.participant.id);
        const merged = { ...msg.participant };
        if (msg.participant.id === state.clientId) {
          delete merged.country;
        } else if (!merged.country && existing && existing.country) {
          merged.country = existing.country;
        }
        state.participants.set(msg.participant.id, merged);
        if (msg.previousUsername && msg.previousUsername !== msg.participant.username) {
          appendLocalSystemMessage(msg.previousUsername + ' changed their display name to ' + msg.participant.username + '.');
        }
        if (msg.moderatedBy) {
          appendLocalSystemMessage(
            msg.participant.username +
            (msg.participant.hostMuted ? ' was muted by host ' : ' was allowed to unmute by host ') +
            msg.moderatedBy + '.'
          );
        }
        if (msg.participant.id === state.clientId) {
          state.hostMuted = Boolean(msg.participant.hostMuted);
          if (state.hostMuted) {
            state.muted = true;
            state.speaking = false;
            if (state.localStream) {
              state.localStream.getAudioTracks().forEach((t) => { t.enabled = false; });
            }
          }
          renderVoiceControls();
        }
        renderParticipants();
        return;
      }

      case 'room:host-changed': {
        if (!state.room || msg.roomId !== state.room.id) return;
        state.room.creatorId = msg.creatorId;
        state.room.isCreator = msg.creatorId === state.clientId;
        renderRoomHeader();
        renderParticipants();
        if (msg.creatorName) {
          appendLocalSystemMessage(msg.creatorName + ' is now the room host.');
        }
        return;
      }

      case 'random:partner-left': {
        if (!state.room || msg.roomId !== state.room.id) return;
        state.room.partnerDisconnected = true;
        stopCallTimer();
        cleanupAllPeers();
        renderRoomHeader();
        renderParticipants();
        appendLocalSystemMessage(dt(
          (msg.username || 'Partner') + ' ended the session. Tap Next Match or End Call.',
          'أنهى ' + (msg.username || 'الطرف الآخر') + ' الجلسة. اضغط مطابقة جديدة أو إنهاء المكالمة.'
        ));
        showNotice(dt(
          'Your Random Connect partner ended the session. Tap Next Match or End Call.',
          'أنهى الطرف الآخر جلسة المحادثة العشوائية. اضغط مطابقة جديدة أو إنهاء المكالمة.'
        ), 'warn');
        return;
      }

      case 'moderation:muted': {
        if (!state.room || msg.roomId !== state.room.id) return;
        state.hostMuted = Boolean(msg.muted);
        if (state.hostMuted) {
          state.muted = true;
          state.speaking = false;
          if (state.localStream) {
            state.localStream.getAudioTracks().forEach((t) => { t.enabled = false; });
          }
          showNotice('You were muted by room host ' + (msg.by || '') + '.', 'warn');
        } else {
          showNotice('Room host ' + (msg.by || '') + ' allowed you to unmute your microphone.', 'info');
        }
        renderVoiceControls();
        return;
      }

      case 'moderation:kicked': {
        resetActiveRoomState(false);
        showNotice('You were removed from "' + (msg.roomName || 'the room') + '" by the host.', 'error');
        return;
      }

      case 'room:closed': {
        resetActiveRoomState(false);
        showNotice('Room "' + (msg.roomName || 'Session') + '" was closed by the host.', 'info');
        return;
      }

      case 'rtc:offer':
      case 'rtc:answer': {
        handleRtcOfferOrAnswer(msg);
        return;
      }

      case 'rtc:ice-candidate': {
        handleRtcIceCandidate(msg);
        return;
      }

      case 'error': {
        rtcLog('signaling', { event: 'server_error', code: msg.code || 'ERROR', message: msg.message || '' }, 'error');
        if (msg.code === 'QUOTA_EXCEEDED' || msg.code === 'CONNECTION_LIMIT') {
          stopQueueTimer();
          state.reconnectDelay = 30000;
          renderLobby();
        }
        showNotice(msg.message || dt('Action could not be completed.', 'تعذر إتمام الإجراء.'), 'error');
        return;
      }
    }
  }

  function clearWsHandshakeTimer() {
    if (state.wsHandshakeTimer) {
      clearTimeout(state.wsHandshakeTimer);
      state.wsHandshakeTimer = null;
    }
  }

  function formatWsFailureMessage(targetUrl, code, reason, wasClean) {
    let targetHost = targetUrl;
    try {
      targetHost = new URL(targetUrl).host;
    } catch {
      // keep raw
    }
    if (IS_AR) {
      if (code === 1013) {
        return 'خادم الإشارة المباشرة مشغول مؤقتاً (رمز ' + code + '). جارٍ إعادة المحاولة...';
      }
      if (code === 1009) {
        return 'تجاوزت رسالة الإشارة الحد الأقصى للحجم (رمز 1009). جارٍ إعادة الاتصال...';
      }
      return 'تعذر الوصول إلى الخادم المباشر على ' + targetHost + '. جارٍ إعادة المحاولة...';
    }
    if (state.wsDiagnostic && state.wsDiagnostic.status === 'auth-walled-preview' && (targetUrl === state.wsUrl || state.wsPrimaryFailed)) {
      let configuredHost = 'configured host';
      try {
        if (state.wsUrl) configuredHost = new URL(state.wsUrl).host;
      } catch {
        // keep default
      }
      return 'Live server handshake blocked by preview auth on ' + configuredHost + ' (and same-origin /ws/discussion on ' + targetHost + ' is unavailable). Configure WORKER_1_URL with your public Worker URL.';
    }
    if (code === 1013) {
      return 'Live discussion signaling at ' + targetHost + ' is temporarily busy or reached its free-tier limit (code 1013). Retrying shortly...';
    }
    if (code === 1009) {
      return 'Live signaling message exceeded size limit on ' + targetHost + ' (code 1009). Reconnecting...';
    }
    if (!state.wsConfigured) {
      return 'Live WebSocket signaling unreachable at ' + targetHost + '/ws/discussion (code ' + (code || 'error') + '). Ensure WORKER_1_URL or Cloudflare DISCUSSION_WORKER service binding is configured.';
    }
    if (state.wsPrimaryFailed && state.wsUrl && targetUrl !== state.wsUrl) {
      return 'Cannot reach live server at ' + state.wsUrl + ' or fallback ' + targetHost + ' (WebSocket ' + (code ? 'code ' + code : 'handshake error') + '). Retrying...';
    }
    return 'Cannot reach live server at ' + targetHost + ' (WebSocket ' + (code ? 'code ' + code : 'handshake error') + (reason ? ': ' + reason : '') + (wasClean === false ? ', connection dropped' : '') + '). Retrying...';
  }

  function getWsTargetCandidates() {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    const sameOriginUrl = wsProtocol + window.location.host + '/ws/discussion';
    const targets = [];
    const seen = new Set();

    function pushTarget(u) {
      const resolved = u || sameOriginUrl;
      if (!seen.has(resolved)) {
        seen.add(resolved);
        targets.push(resolved);
      }
    }

    if (Array.isArray(state.wsCandidates) && state.wsCandidates.length > 0) {
      for (let i = 0; i < state.wsCandidates.length; i++) {
        const entry = state.wsCandidates[i];
        if (entry && typeof entry === 'object') {
          pushTarget(entry.wsUrl || sameOriginUrl);
        } else if (typeof entry === 'string') {
          pushTarget(entry);
        }
      }
    } else if (state.wsUrl) {
      pushTarget(state.wsUrl);
    }

    pushTarget(sameOriginUrl);
    return { sameOriginUrl, targets };
  }

  function connectWebSocket() {
    if (state.isUnloading) {
      return;
    }
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const { sameOriginUrl, targets } = getWsTargetCandidates();
    if (state.wsCandidateIndex >= targets.length) {
      state.wsCandidateIndex = 0;
    }
    const targetUrl = state.wsTrySameOriginFallback
      ? sameOriginUrl
      : (targets[state.wsCandidateIndex] || state.wsUrl || sameOriginUrl);
    let wsConnectUrl = targetUrl;
    if (state.sessionToken) {
      try {
        const parsedWs = new URL(targetUrl);
        parsedWs.searchParams.set('session', state.sessionToken);
        wsConnectUrl = parsedWs.toString();
      } catch {
        const sep = targetUrl.includes('?') ? '&' : '?';
        wsConnectUrl = targetUrl + sep + 'session=' + encodeURIComponent(state.sessionToken);
      }
    }
    state.wsLastTarget = targetUrl;
    let openedThisAttempt = false;
    let errorSeenThisAttempt = false;

    rtcLog('ws', { event: 'connecting', targetUrl, candidateIndex: state.wsCandidateIndex, totalCandidates: targets.length });

    try {
      const ws = new WebSocket(wsConnectUrl);
      state.ws = ws;
      clearWsHandshakeTimer();
      state.wsHandshakeTimer = setTimeout(() => {
        if (state.isUnloading) return;
        if (!openedThisAttempt && state.ws === ws && ws.readyState === WebSocket.CONNECTING) {
          const hasFallbackCandidate = targets.length > 1 && state.wsCandidateIndex + 1 < targets.length;
          const isPersistentFailure = !hasFallbackCandidate && state.wsConsecutiveFailures >= 1;
          const timeoutMsg = dt(
            'Live server connection timed out after ' + (WS_HANDSHAKE_TIMEOUT_MS / 1000) + 's connecting to ' + targetUrl + '.',
            'انتهت مهلة الاتصال بالخادم المباشر بعد ' + (WS_HANDSHAKE_TIMEOUT_MS / 1000) + ' ثوانٍ.'
          );
          state.wsLastError = timeoutMsg;
          rtcLog('ws', { event: 'handshake_timeout', targetUrl }, isPersistentFailure ? 'error' : 'warn');
          updateConnectionUI();
          if (isPersistentFailure) {
            showNotice(timeoutMsg, 'error');
          }
          try { ws.close(); } catch {}
        }
      }, WS_HANDSHAKE_TIMEOUT_MS);

      ws.addEventListener('open', () => {
        if (state.isUnloading || state.ws !== ws) {
          try { ws.close(1000, 'Stale socket'); } catch {}
          return;
        }
        openedThisAttempt = true;
        state.wsOpenedOnce = true;
        state.wsConsecutiveFailures = 0;
        clearWsHandshakeTimer();
        state.connected = true;
        state.wsLastError = '';
        state.reconnectDelay = 1000;
        rtcLog('ws', { event: 'open', targetUrl });
        updateConnectionUI();
        if (!state.room && !state.lastVoiceError) {
          hideNotice();
        }
        if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
        state.heartbeatTimer = setInterval(() => {
          sendWs({ type: 'ping' });
        }, 20000);
      });

      ws.addEventListener('message', (event) => {
        if (state.isUnloading || state.ws !== ws) return;
        try {
          const parsed = JSON.parse(event.data);
          handleWsEvent(parsed);
        } catch {
          // ignore malformed messages
        }
      });

      ws.addEventListener('error', () => {
        if (state.isUnloading || state.ws !== ws) return;
        errorSeenThisAttempt = true;
        const hasFallbackCandidate = !openedThisAttempt && targets.length > 1 && state.wsCandidateIndex + 1 < targets.length;
        const logLevel = (openedThisAttempt || hasFallbackCandidate || state.wsConsecutiveFailures < 1) ? 'warn' : 'error';
        rtcLog('ws', { event: 'error', targetUrl, openedThisAttempt }, logLevel);
      });

      ws.addEventListener('close', (event) => {
        clearWsHandshakeTimer();
        if (state.ws === ws) {
          state.ws = null;
        }
        state.connected = false;
        if (state.heartbeatTimer) {
          clearInterval(state.heartbeatTimer);
          state.heartbeatTimer = null;
        }
        stopQueueTimer();

        if (state.isUnloading) {
          return;
        }

        const code = event && typeof event.code === 'number' ? event.code : 0;
        const reason = event && event.reason ? String(event.reason) : '';
        const wasClean = Boolean(event && event.wasClean);
        const isGracefulRestart = code === 1000 || code === 1001 || code === 1012;

        if (!openedThisAttempt && !isGracefulRestart) {
          state.wsConsecutiveFailures += 1;
        }

        const canRotateCandidate = !openedThisAttempt && targets.length > 1 && state.wsCandidateIndex + 1 < targets.length;
        const closeLogLevel = (isGracefulRestart || openedThisAttempt || canRotateCandidate || state.wsConsecutiveFailures < 2) ? 'warn' : 'error';
        rtcLog('ws', { event: 'close', targetUrl, code, reason, wasClean, openedThisAttempt, errorSeenThisAttempt }, closeLogLevel);

        if (canRotateCandidate) {
          state.wsCandidateIndex += 1;
          state.wsPrimaryFailed = true;
          const nextUrl = targets[state.wsCandidateIndex];
          state.wsTrySameOriginFallback = nextUrl === sameOriginUrl;
          const diagMsg = formatWsFailureMessage(targetUrl, code, reason, wasClean);
          state.wsLastError = diagMsg;
          rtcLog('ws', { event: 'failover_next_candidate', nextUrl, candidateIndex: state.wsCandidateIndex }, 'warn');
          updateConnectionUI();
          if (!state.reconnectTimer) {
            state.reconnectTimer = setTimeout(() => {
              state.reconnectTimer = null;
              connectWebSocket();
            }, 350);
          }
          return;
        }

        const shouldAlertUser = Boolean(state.room) || (!openedThisAttempt && !isGracefulRestart && state.wsConsecutiveFailures >= 2);
        if (shouldAlertUser) {
          const diagMsg = isGracefulRestart && state.room
            ? dt('Live server restarted during your session. Reconnecting...', 'أُعيد تشغيل الخادم المباشر أثناء جلستك. جارٍ إعادة الاتصال...')
            : formatWsFailureMessage(targetUrl, code, reason, wasClean);
          state.wsLastError = diagMsg;
          if (state.room) {
            resetActiveRoomState(false);
          }
          showNotice(diagMsg, isGracefulRestart ? 'warn' : 'error');
        } else if (openedThisAttempt || isGracefulRestart) {
          state.wsLastError = '';
        }
        updateConnectionUI();

        if (!state.reconnectTimer) {
          const isBusyOrQuota = code === 1013 || code === 1008;
          const maxBackoff = isBusyOrQuota ? 30000 : RECONNECT_MAX_MS;
          const waitMs = isGracefulRestart ? 350 : (isBusyOrQuota ? Math.max(state.reconnectDelay, 5000) : state.reconnectDelay);
          state.reconnectTimer = setTimeout(async () => {
            state.reconnectTimer = null;
            state.reconnectDelay = isGracefulRestart ? 1000 : Math.min(waitMs * 1.5, maxBackoff);
            state.wsCandidateIndex = 0;
            state.wsTrySameOriginFallback = false;
            try {
              await loadIceConfig(true);
            } catch {
              // keep previous candidates on network error
            }
            connectWebSocket();
          }, waitMs);
        }
      });
    } catch (err) {
      clearWsHandshakeTimer();
      state.wsConsecutiveFailures += 1;
      const errMsg = dt(
        'WebSocket initialization failed: ' + (err && err.message ? err.message : String(err)),
        'فشلت تهيئة اتصال WebSocket: ' + (err && err.message ? err.message : String(err))
      );
      state.wsLastError = errMsg;
      rtcLog('ws', { event: 'constructor_error', targetUrl, error: errMsg }, 'error');
      updateConnectionUI();
      showNotice(errMsg, 'error');
    }
  }

  let iceConfigPromise = null;

  async function loadIceConfig(forceRefresh) {
    if (iceConfigPromise && !forceRefresh) {
      return iceConfigPromise;
    }

    const reqPromise = (async () => {
      try {
        const res = await fetch('/api/discussion/ice-config', { cache: 'no-store' });
        if (!res.ok) {
          state.iceConfigError = 'HTTP ' + res.status;
          rtcLog('ice-config', { event: 'http_error', status: res.status }, 'error');
          updateConnectionUI();
          return;
        }
        const cfg = await res.json();
        state.iceConfigError = '';
        const returnedServers = Array.isArray(cfg.iceServers)
          ? cfg.iceServers
          : (cfg.iceServers && typeof cfg.iceServers === 'object' && cfg.iceServers.urls ? [cfg.iceServers] : null);
        const stunOnlyServers = filterStunOnlyIceServers(returnedServers);
        state.iceServers = stunOnlyServers.length > 0 ? stunOnlyServers : DEFAULT_ICE_SERVERS;
        state.iceServersLoadedAt = Date.now();
        state.stunSource = cfg.stunSource || 'default-google-stun';
        state.wsConfigured = Boolean(cfg.wsConfigured);
        state.wsMode = cfg.wsMode || (cfg.wsUrl ? 'external' : 'same-origin');
        state.wsDiagnostic = cfg.wsDiagnostic || null;
        state.wsUrl = cfg.wsUrl || null;
        state.wsCandidates = Array.isArray(cfg.wsCandidates) ? cfg.wsCandidates : [];
        state.wsCandidateIndex = 0;
        rtcLog('ice-config', {
          iceMode: 'stun-only',
          stunSource: state.stunSource,
          wsConfigured: state.wsConfigured,
          wsMode: state.wsMode,
          wsDiagnostic: state.wsDiagnostic,
          wsUrl: state.wsUrl || 'same-origin /ws/discussion',
          wsCandidatesCount: state.wsCandidates.length,
          iceServers: sanitizeIceServersForLog(state.iceServers)
        }, 'info');
        updateConnectionUI();
      } catch (err) {
        state.iceConfigError = err && err.message ? err.message : 'Network error';
        rtcLog('ice-config', { event: 'fetch_error', error: state.iceConfigError }, 'error');
        updateConnectionUI();
      } finally {
        if (iceConfigPromise === reqPromise) {
          iceConfigPromise = null;
        }
      }
    })();

    iceConfigPromise = reqPromise;
    return reqPromise;
  }

  async function init() {
    const pageMode = getPageMode();
    const initialInviteRoom = getInviteRoomFromUrl();
    if (pageMode === 'hub' && initialInviteRoom) {
      window.location.replace('/discussion/rooms/?room=' + encodeURIComponent(initialInviteRoom));
      return;
    }

    updateRobotsDirective();

    try {
      const savedTheme = localStorage.getItem(STORAGE_THEME_KEY);
      applyTheme(savedTheme === 'dark' ? 'dark' : 'light');
    } catch {
      applyTheme('light');
    }

    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', toggleTheme);
    });

    try {
      const savedSession = localStorage.getItem(STORAGE_SESSION_KEY) || sessionStorage.getItem(STORAGE_SESSION_KEY) || '';
      if (savedSession && savedSession.length <= 1024) {
        state.sessionToken = savedSession.trim();
      }
    } catch {
      try {
        const fallbackSession = sessionStorage.getItem(STORAGE_SESSION_KEY) || '';
        if (fallbackSession && fallbackSession.length <= 1024) {
          state.sessionToken = fallbackSession.trim();
        }
      } catch {
        // ignore storage error
      }
    }

    try {
      const savedName = sessionStorage.getItem(STORAGE_USERNAME_KEY);
      if (savedName && savedName.trim().length >= 2) {
        state.username = savedName.trim();
        if (els.usernameInput) els.usernameInput.value = state.username;
      }
    } catch {
      // ignore sessionStorage error
    }
    syncUsernameUI();

    document.querySelectorAll('.disc-persist-nav').forEach((link) => {
      link.addEventListener('click', () => {
        const typed = String(els.usernameInput ? els.usernameInput.value : '').trim();
        if (typed.length >= 2 && typed.length <= 24) {
          try {
            sessionStorage.setItem(STORAGE_USERNAME_KEY, typed);
          } catch {
            // ignore storage error
          }
        }
      });
    });

    await loadIceConfig();

    updateConnectionUI();
    renderLobby();
    connectWebSocket();

    if (els.noticeDismiss) {
      els.noticeDismiss.addEventListener('click', hideNotice);
    }

    if (els.usernameInput && getPageMode() === 'random') {
      els.usernameInput.addEventListener('input', syncRandomNameButtonLabel);
    }

    if (els.usernameForm) {
      els.usernameForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (getPageMode() === 'public' && els.joinPublicBtn) {
          els.joinPublicBtn.click();
          return;
        }
        const val = String(els.usernameInput.value || '').trim();
        if (getPageMode() === 'random' && state.username && val === state.username) {
          els.usernameInput.focus();
          els.usernameInput.select();
          const labelEl = els.usernameSaveBtn ? els.usernameSaveBtn.querySelector('.name-btn-label') : null;
          if (labelEl) labelEl.textContent = dt('Save', 'حفظ');
          return;
        }
        if (getPageMode() === 'random' && !val) {
          if (!sendWs({ type: 'set-username', username: '' })) {
            showNotice(dt(
              'Connecting to live server, please try again in a moment.',
              'جارٍ الاتصال بالخادم المباشر، يُرجى المحاولة مرة أخرى بعد لحظات.'
            ), 'warn');
          }
          return;
        }
        if (val.length < 2) {
          showNotice(dt('Display name must be at least 2 characters.', 'يجب أن يكون اسم العرض حرفين على الأقل.'), 'warn');
          els.usernameInput.focus();
          return;
        }
        if (!sendWs({ type: 'set-username', username: val })) {
          showNotice(dt(
            'Connecting to live server, please try again in a moment.',
            'جارٍ الاتصال بالخادم المباشر، يُرجى المحاولة مرة أخرى بعد لحظات.'
          ), 'warn');
        }
      });
    }

    if (els.joinPublicBtn) {
      els.joinPublicBtn.addEventListener('click', () => {
        hideNotice();
        if (!state.connected) {
          showNotice(state.wsLastError || 'Connecting to live server, please try again in a moment.', state.wsLastError ? 'error' : 'warn');
          return;
        }
        const action = () => sendWs({ type: 'room:join', roomId: 'public-lounge' });
        if (ensureUsername(action)) action();
      });
    }

    if (els.findSomeoneBtn) {
      els.findSomeoneBtn.addEventListener('click', () => {
        hideNotice();
        if (!state.connected) {
          showNotice(
            state.wsLastError || dt(
              'Connecting to live server, please try again in a moment.',
              'جارٍ الاتصال بالخادم المباشر، يُرجى المحاولة مرة أخرى بعد لحظات.'
            ),
            state.wsLastError ? 'error' : 'warn'
          );
          return;
        }
        const candidate = String(els.usernameInput ? els.usernameInput.value : '').trim();
        sendWs({
          type: 'random:join',
          username: candidate,
          hasExplicitUsernameInput: Boolean(els.usernameInput)
        });
      });
    }

    if (els.cancelRandomBtn) {
      els.cancelRandomBtn.addEventListener('click', () => {
        sendWs({ type: 'random:cancel' });
        stopQueueTimer();
        renderLobby();
      });
    }

    const accessButtons = document.querySelectorAll('[data-room-access]');
    if (accessButtons.length && els.roomAccessSelect) {
      accessButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
          const chosen = btn.getAttribute('data-room-access') === 'private' ? 'private' : 'public';
          els.roomAccessSelect.value = chosen;
          accessButtons.forEach((other) => {
            const isMatch = other === btn;
            other.classList.toggle('active', isMatch);
            other.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
          });
        });
      });
    }

    document.querySelectorAll('[data-focus-create-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (els.roomNameInput) {
          els.roomNameInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          els.roomNameInput.focus();
        }
      });
    });

    if (els.createRoomForm) {
      els.createRoomForm.addEventListener('submit', (e) => {
        e.preventDefault();
        hideNotice();
        const name = String(els.roomNameInput.value || '').trim();
        const topic = String(els.roomTopicInput.value || '').trim();
        const access = els.roomAccessSelect.value === 'private' ? 'private' : 'public';

        if (name.length < 3) {
          showNotice('Room name must be at least 3 characters.', 'warn');
          els.roomNameInput.focus();
          return;
        }

        if (!state.connected) {
          showNotice(state.wsLastError || 'Connecting to live server, please try again in a moment.', state.wsLastError ? 'error' : 'warn');
          return;
        }
        const action = () => sendWs({ type: 'room:create', name, topic, access });
        if (ensureUsername(action)) action();
      });
    }

    if (els.privateJoinForm) {
      els.privateJoinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        hideNotice();
        const roomId = normalizeRoomCodeInput(els.privateRoomCodeInput.value);
        if (!roomId || !/^[a-zA-Z0-9_-]{4,48}$/.test(roomId)) {
          showNotice('Enter a valid room code or invite link.', 'warn');
          els.privateRoomCodeInput.focus();
          return;
        }
        if (getPageMode() === 'hub') {
          const typed = String(els.usernameInput ? els.usernameInput.value : '').trim();
          if (typed.length >= 2 && typed.length <= 24) {
            try {
              sessionStorage.setItem(STORAGE_USERNAME_KEY, typed);
            } catch {
              // ignore storage error
            }
          }
          window.location.href = '/discussion/rooms/?room=' + encodeURIComponent(roomId);
          return;
        }
        const action = () => sendWs({ type: 'room:join', roomId });
        if (ensureUsername(action)) action();
      });
    }

    if (els.copyInviteBtn) {
      els.copyInviteBtn.addEventListener('click', async () => {
        if (!state.room) return;
        const shareUrl = window.location.origin + '/discussion/rooms/?room=' + encodeURIComponent(state.room.id);
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(shareUrl);
            const orig = els.copyInviteBtn.textContent;
            els.copyInviteBtn.textContent = 'Invite Link Copied';
            setTimeout(() => {
              els.copyInviteBtn.textContent = orig;
            }, 2200);
          } else {
            showNotice('Share this invite link: ' + shareUrl, 'info');
          }
        } catch {
          showNotice('Share this invite link: ' + shareUrl, 'info');
        }
      });
    }

    async function findNextMatchSession() {
      hideNotice();
      stopCallTimer();
      setCallChatOpen(false);
      cleanupAllPeers();
      state.room = null;
      showLobbyView();
      sendWs({ type: 'random:next' });
    }

    async function leaveCurrentSession() {
      hideNotice();
      sendWs({ type: 'room:leave' });
      await resetActiveRoomState(false);
    }

    function skipInterruptedPeers() {
      if (!state.room) return;
      if (state.room.mode === 'random' || getPageMode() === 'random') {
        findNextMatchSession();
        return;
      }
      const summary = getP2PInterruptionSummary();
      const targetIds = summary.peerIds.length > 0
        ? summary.peerIds
        : Array.from(state.peers.keys());
      for (const peerId of targetIds) {
        state.skippedPeers.add(peerId);
        cleanupPeer(peerId);
      }
      renderReconnectBanner();
      renderParticipants();
      renderVoiceControls();
      renderChatAvailability();
    }

    function retryInterruptedPeers() {
      if (!state.room) return;
      const summary = getP2PInterruptionSummary();
      const targetIds = summary.peerIds.length > 0
        ? summary.peerIds
        : Array.from(state.peers.keys());
      for (const peerId of targetIds) {
        if (state.skippedPeers.has(peerId)) continue;
        clearPeerReconnectTimer(peerId);
        state.peerReconnectCounts.set(peerId, 0);
        schedulePeerReconnect(peerId, 'manual_retry');
      }
    }

    if (els.findAnotherBtn) {
      els.findAnotherBtn.addEventListener('click', findNextMatchSession);
    }
    if (els.p2pSkipUserBtn) {
      els.p2pSkipUserBtn.addEventListener('click', skipInterruptedPeers);
    }
    if (els.p2pLeaveRoomBtn) {
      els.p2pLeaveRoomBtn.addEventListener('click', leaveCurrentSession);
    }
    if (els.p2pRetryBtn) {
      els.p2pRetryBtn.addEventListener('click', retryInterruptedPeers);
    }

    if (els.toggleCallChatBtn) {
      els.toggleCallChatBtn.addEventListener('click', () => {
        setCallChatOpen(!state.callChatOpen);
      });
    }
    if (els.closeCallChatBtn) {
      els.closeCallChatBtn.addEventListener('click', () => {
        setCallChatOpen(false);
      });
    }
    if (els.callLastMsgPreview) {
      els.callLastMsgPreview.addEventListener('click', () => {
        setCallChatOpen(true);
      });
    }

    if (els.roomTabStageBtn) {
      els.roomTabStageBtn.addEventListener('click', () => setMobileRoomTab('stage'));
    }
    if (els.roomTabChatBtn) {
      els.roomTabChatBtn.addEventListener('click', () => setMobileRoomTab('chat'));
    }

    if (els.endRoomBtn) {
      els.endRoomBtn.addEventListener('click', () => {
        sendWs({ type: 'host:close' });
      });
    }

    if (els.leaveRoomBtn) {
      els.leaveRoomBtn.addEventListener('click', leaveCurrentSession);
    }

    if (els.voicePrimaryBtn) {
      els.voicePrimaryBtn.addEventListener('click', toggleMute);
    }
    if (els.enableMicBtn) {
      els.enableMicBtn.addEventListener('click', enableMic);
    }
    if (els.toggleMuteBtn) {
      els.toggleMuteBtn.addEventListener('click', toggleMute);
    }
    if (els.disableMicBtn) {
      els.disableMicBtn.addEventListener('click', disableMic);
    }
    if (els.unlockAudioBtn) {
      els.unlockAudioBtn.addEventListener('click', () => {
        state.autoplayBlocked = false;
        for (const peer of state.peers.values()) {
          if (peer.audioEl) {
            playRemoteAudio(peer.audioEl);
          }
        }
        renderVoiceControls();
      });
    }

    if (els.chatAttachBtn && els.chatFileInput) {
      els.chatAttachBtn.addEventListener('click', () => {
        els.chatFileInput.click();
      });
      els.chatFileInput.addEventListener('change', () => {
        const file = els.chatFileInput.files && els.chatFileInput.files[0];
        if (!file || !els.chatInput) return;
        const kb = Math.max(1, Math.round(file.size / 1024));
        const tag = '[File: ' + file.name + ' (' + kb + ' KB)] ';
        const nextVal = (tag + els.chatInput.value).slice(0, 500);
        els.chatInput.value = nextVal;
        if (els.chatCharCount) {
          els.chatCharCount.textContent = String(nextVal.length) + ' / 500';
        }
        els.chatFileInput.value = '';
        els.chatInput.focus();
      });
    }

    if (els.chatInput) {
      els.chatInput.addEventListener('input', () => {
        if (els.chatCharCount) {
          els.chatCharCount.textContent = String(els.chatInput.value.length) + ' / 500';
        }
      });
      els.chatInput.addEventListener('focus', () => {
        setTimeout(() => {
          syncSessionViewportHeight();
          if (els.chatMessages) {
            els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
          }
        }, 80);
      });
      els.chatInput.addEventListener('blur', () => {
        setTimeout(syncSessionViewportHeight, 80);
      });
    }

    window.addEventListener('resize', syncSessionViewportHeight);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncSessionViewportHeight);
      window.visualViewport.addEventListener('scroll', syncSessionViewportHeight);
    }

    if (els.chatForm) {
      els.chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = String(els.chatInput.value || '').trim();
        if (!text) return;
        if (sendP2PChatMessage(text)) {
          els.chatInput.value = '';
          if (els.chatCharCount) els.chatCharCount.textContent = '0 / 500';
        }
      });
    }

    function teardownConnectionForUnload() {
      state.isUnloading = true;
      clearWsHandshakeTimer();
      if (state.reconnectTimer) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = null;
      }
      if (state.heartbeatTimer) {
        clearInterval(state.heartbeatTimer);
        state.heartbeatTimer = null;
      }
      try {
        if (state.localStream) {
          state.localStream.getTracks().forEach((t) => t.stop());
        }
        if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
          state.ws.close(1000, 'Page unload');
        }
      } catch {
        // ignore unload errors
      }
    }

    window.addEventListener('beforeunload', teardownConnectionForUnload);
    window.addEventListener('pagehide', teardownConnectionForUnload);
    window.addEventListener('pageshow', (event) => {
      if (event && event.persisted && state.isUnloading) {
        state.isUnloading = false;
        connectWebSocket();
      }
    });
  }

  init();
})();
