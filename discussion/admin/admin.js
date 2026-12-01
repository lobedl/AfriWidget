(function () {
  'use strict';

  let adminToken = '';
  let pollTimer = null;
  let autoRefreshEnabled = true;

  let adminWs = null;
  let wsAuthenticated = false;
  let wsKeepaliveTimer = null;
  let wsReconnectTimer = null;
  let wsReconnectAttempt = 0;
  let lastLiveTelemetryAt = 0;

  const els = {
    authSection: document.getElementById('authSection'),
    setupCard: document.getElementById('setupCard'),
    loginCard: document.getElementById('loginCard'),
    setupForm: document.getElementById('setupForm'),
    setupPassword: document.getElementById('setupPassword'),
    setupPasswordConfirm: document.getElementById('setupPasswordConfirm'),
    setupError: document.getElementById('setupError'),
    loginForm: document.getElementById('loginForm'),
    loginPassword: document.getElementById('loginPassword'),
    loginError: document.getElementById('loginError'),
    loginSourceHint: document.getElementById('loginSourceHint'),

    dashboardSection: document.getElementById('dashboardSection'),
    secretWarningBanner: document.getElementById('secretWarningBanner'),
    logoutBtn: document.getElementById('logoutBtn'),
    healthCheckBtn: document.getElementById('healthCheckBtn'),
    refreshBtn: document.getElementById('refreshBtn'),
    autoRefreshToggle: document.getElementById('autoRefreshToggle'),
    lastScanText: document.getElementById('lastScanText'),
    liveStreamBadge: document.getElementById('liveStreamBadge'),
    liveStreamText: document.getElementById('liveStreamText'),

    statOnlineUsers: document.getElementById('statOnlineUsers'),
    statWorkersStatus: document.getElementById('statWorkersStatus'),
    statCapacity: document.getElementById('statCapacity'),
    statRooms: document.getElementById('statRooms'),

    statLobbyUsers: document.getElementById('statLobbyUsers'),
    statQueuedUsers: document.getElementById('statQueuedUsers'),
    statRandomUsers: document.getElementById('statRandomUsers'),
    statPublicLoungeUsers: document.getElementById('statPublicLoungeUsers'),
    statPublicCustomSummary: document.getElementById('statPublicCustomSummary'),
    statPrivateRoomsSummary: document.getElementById('statPrivateRoomsSummary'),
    statVoiceUsers: document.getElementById('statVoiceUsers'),

    addWorkerForm: document.getElementById('addWorkerForm'),
    workerUrlInput: document.getElementById('workerUrlInput'),
    workerLabelInput: document.getElementById('workerLabelInput'),
    workerMaxConnInput: document.getElementById('workerMaxConnInput'),
    addWorkerBtn: document.getElementById('addWorkerBtn'),
    addWorkerFeedback: document.getElementById('addWorkerFeedback'),

    workersCountBadge: document.getElementById('workersCountBadge'),
    workersListContainer: document.getElementById('workersListContainer'),
    publicSpacesBadge: document.getElementById('publicSpacesBadge'),
    publicRoomsListContainer: document.getElementById('publicRoomsListContainer'),
    actionFeedback: document.getElementById('actionFeedback')
  };

  function setStreamState(state, labelText) {
    if (!els.liveStreamBadge || !els.liveStreamText) return;
    els.liveStreamBadge.className = 'stream-pill ' + state;
    els.liveStreamText.textContent = labelText;
  }

  function showBoxError(el, msg) {
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.style.display = 'none';
      return;
    }
    el.textContent = msg;
    el.style.display = 'block';
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'Never';
    const diffSec = Math.max(0, Math.round((Date.now() - Number(ts)) / 1000));
    if (diffSec < 5) return 'Just now';
    if (diffSec < 60) return diffSec + 's ago';
    const min = Math.floor(diffSec / 60);
    if (min < 60) return min + 'm ago';
    const hr = Math.floor(min / 60);
    return hr + 'h ago';
  }

  async function apiFetch(path, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (adminToken) {
      headers['Authorization'] = 'Bearer ' + adminToken;
    }
    const res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      cache: 'no-store',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function closeAdminStream() {
    wsAuthenticated = false;
    if (wsKeepaliveTimer) {
      clearInterval(wsKeepaliveTimer);
      wsKeepaliveTimer = null;
    }
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    if (adminWs) {
      const sock = adminWs;
      adminWs = null;
      try {
        sock.onopen = null;
        sock.onmessage = null;
        sock.onclose = null;
        sock.onerror = null;
        sock.close(1000, 'Admin closed');
      } catch {
        // ignore
      }
    }
  }

  function scheduleAdminReconnect() {
    if (!adminToken || !autoRefreshEnabled || wsReconnectTimer) return;
    const delayMs = Math.min(15000, 1000 * Math.pow(1.6, Math.min(wsReconnectAttempt, 5)));
    wsReconnectAttempt += 1;
    setStreamState('polling', 'Polling fallback (reconnecting...)');
    wsReconnectTimer = setTimeout(() => {
      wsReconnectTimer = null;
      connectAdminStream();
    }, delayMs);
  }

  function connectAdminStream() {
    if (!adminToken || !autoRefreshEnabled) {
      setStreamState('polling', autoRefreshEnabled ? 'Polling fallback' : 'Live updates paused');
      return;
    }
    if (adminWs && (adminWs.readyState === WebSocket.OPEN || adminWs.readyState === WebSocket.CONNECTING)) {
      return;
    }

    closeAdminStream();
    setStreamState('connecting', 'Connecting Live Stream...');

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = proto + '//' + window.location.host + '/ws/discussion-admin';

    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      scheduleAdminReconnect();
      return;
    }
    adminWs = ws;

    ws.onopen = () => {
      if (adminWs !== ws) return;
      try {
        ws.send(JSON.stringify({ type: 'auth', token: adminToken }));
      } catch {
        ws.close();
      }
    };

    ws.onmessage = (event) => {
      if (adminWs !== ws) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'auth:ok') {
        wsAuthenticated = true;
        wsReconnectAttempt = 0;
        setStreamState('live', 'Live Stream Connected');
        if (wsKeepaliveTimer) clearInterval(wsKeepaliveTimer);
        wsKeepaliveTimer = setInterval(() => {
          if (adminWs === ws && ws.readyState === WebSocket.OPEN && wsAuthenticated) {
            try {
              ws.send(JSON.stringify({ type: 'watch:keepalive', refresh: true }));
            } catch {
              // ignore
            }
          }
        }, 15000);
        return;
      }

      if (msg.type === 'auth:error') {
        closeAdminStream();
        checkStatus();
        return;
      }

      if (msg.type === 'admin:telemetry') {
        lastLiveTelemetryAt = Date.now();
        wsAuthenticated = true;
        setStreamState('live', 'Live Stream Connected');
        showBoxError(els.actionFeedback, '');
        renderDashboard(msg);
      }
    };

    ws.onclose = () => {
      if (adminWs !== ws) return;
      adminWs = null;
      wsAuthenticated = false;
      if (wsKeepaliveTimer) {
        clearInterval(wsKeepaliveTimer);
        wsKeepaliveTimer = null;
      }
      if (adminToken && autoRefreshEnabled) {
        scheduleAdminReconnect();
      }
    };

    ws.onerror = () => {
      // handled cleanly by onclose
    };
  }

  function showAuthScreen(mode, authSource) {
    adminToken = '';
    closeAdminStream();
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    els.dashboardSection.style.display = 'none';
    els.authSection.style.display = 'block';

    if (mode === 'setup') {
      els.setupCard.style.display = 'block';
      els.loginCard.style.display = 'none';
    } else {
      els.setupCard.style.display = 'none';
      els.loginCard.style.display = 'block';
      if (els.loginSourceHint) {
        els.loginSourceHint.textContent = authSource === 'env'
          ? 'Sign in with your DISCUSSION_ADMIN_PASSWORD configured in Cloudflare Pages.'
          : 'Sign in with your configured Discussion Worker admin password.';
      }
    }
  }

  function createEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function renderPublicSpaces(summary, activePublicRooms) {
    if (!els.publicRoomsListContainer) return;
    const rooms = Array.isArray(activePublicRooms) ? activePublicRooms : [];
    const loungeCount = Number(summary.publicRoomCount || 0);
    const totalOpen = 1 + rooms.length;
    if (els.publicSpacesBadge) {
      els.publicSpacesBadge.textContent = String(totalOpen) + ' open space' + (totalOpen === 1 ? '' : 's');
    }

    const fragment = document.createDocumentFragment();

    const loungeRow = createEl('div', 'public-room-row');
    const loungeMain = createEl('div', 'public-room-main');
    loungeMain.appendChild(createEl('div', 'public-room-name', 'Public Lounge (Shared Global Room)'));
    loungeMain.appendChild(createEl('div', 'public-room-topic', 'Always-open community voice & text lounge'));
    loungeRow.appendChild(loungeMain);
    const loungeMeta = createEl('div', 'public-room-meta');
    loungeMeta.appendChild(createEl('span', 'badge badge-source', 'Global Coordinator'));
    loungeMeta.appendChild(createEl('span', loungeCount > 0 ? 'badge badge-online' : 'badge badge-source', String(loungeCount) + ' online'));
    loungeRow.appendChild(loungeMeta);
    fragment.appendChild(loungeRow);

    if (rooms.length === 0) {
      fragment.appendChild(createEl('div', 'help-note', 'No user-created public custom rooms are currently active.'));
    } else {
      for (const rm of rooms) {
        const row = createEl('div', 'public-room-row');
        const main = createEl('div', 'public-room-main');
        main.appendChild(createEl('div', 'public-room-name', rm.name || 'Public Room'));
        if (rm.topic) {
          main.appendChild(createEl('div', 'public-room-topic', rm.topic));
        }
        row.appendChild(main);

        const meta = createEl('div', 'public-room-meta');
        meta.appendChild(createEl('span', 'badge badge-source', rm.workerLabel || rm.workerId || 'Worker'));
        const cnt = Number(rm.participantCount || 0);
        meta.appendChild(createEl('span', 'badge badge-online', String(cnt) + ' member' + (cnt === 1 ? '' : 's')));
        row.appendChild(meta);

        fragment.appendChild(row);
      }
    }

    els.publicRoomsListContainer.replaceChildren(fragment);
  }

  function renderDashboard(payload) {
    const summary = (payload && payload.summary) || {};
    const workers = Array.isArray(payload && payload.workers) ? payload.workers : [];
    const activePublicRooms = Array.isArray(payload && payload.activePublicRooms) ? payload.activePublicRooms : [];

    els.statOnlineUsers.textContent = String(summary.totalOnlineUsers || 0);
    els.statWorkersStatus.textContent =
      String((summary.onlineWorkers || 0) + (summary.degradedWorkers || 0)) + ' / ' + String(summary.totalWorkers || 0);
    els.statCapacity.textContent =
      String(summary.utilizationPct || 0) + '% (' + String(summary.totalOnlineUsers || 0) + '/' + String(summary.totalCapacity || 0) + ')';
    els.statRooms.textContent =
      String(summary.customPublicRoomsCount || 0) + ' public · ' + String(summary.publicRoomCount || 0) + ' lounge';

    if (els.statLobbyUsers) els.statLobbyUsers.textContent = String(summary.lobbyUsersCount || 0);
    if (els.statQueuedUsers) els.statQueuedUsers.textContent = String(summary.queuedUsersCount || 0);
    if (els.statRandomUsers) els.statRandomUsers.textContent = String(summary.randomSessionUsersCount || 0);
    if (els.statPublicLoungeUsers) els.statPublicLoungeUsers.textContent = String(summary.publicRoomCount || 0);
    if (els.statPublicCustomSummary) {
      els.statPublicCustomSummary.textContent =
        String(summary.customPublicRoomsCount || 0) + ' (' + String(summary.customPublicUsersCount || 0) + ' users)';
    }
    if (els.statPrivateRoomsSummary) {
      els.statPrivateRoomsSummary.textContent =
        String(summary.customPrivateRoomsCount || 0) + ' (' + String(summary.customPrivateUsersCount || 0) + ' users)';
    }
    if (els.statVoiceUsers) els.statVoiceUsers.textContent = String(summary.voiceJoinedCount || 0);

    if (els.lastScanText) {
      if (wsAuthenticated && lastLiveTelemetryAt) {
        els.lastScanText.textContent = 'Updated ' + formatRelativeTime(lastLiveTelemetryAt) + (summary.lastHealthScanAt ? ' · Last probe: ' + formatRelativeTime(summary.lastHealthScanAt) : '');
      } else {
        els.lastScanText.textContent = summary.lastHealthScanAt
          ? 'Last health probe: ' + formatRelativeTime(summary.lastHealthScanAt)
          : 'Real-time heartbeat sync active';
      }
    }

    renderPublicSpaces(summary, activePublicRooms);

    els.workersCountBadge.textContent = String(workers.length) + ' node' + (workers.length === 1 ? '' : 's');
    const fragment = document.createDocumentFragment();

    if (workers.length === 0) {
      fragment.appendChild(createEl('div', 'empty-state', 'No Worker nodes registered yet.'));
      els.workersListContainer.replaceChildren(fragment);
      return;
    }

    for (const w of workers) {
      const card = createEl('article', 'worker-card status-' + (w.status || 'offline'));

      const top = createEl('div', 'worker-card-top');
      const titleGroup = createEl('div', 'worker-title-group');

      const nameRow = createEl('div', 'worker-name-row');
      nameRow.appendChild(createEl('h3', 'worker-name', w.label || w.id));

      const statusBadge = createEl('span', 'badge badge-' + (w.status || 'offline'), (w.status || 'offline').toUpperCase());
      nameRow.appendChild(statusBadge);

      const sourceLabel = w.source === 'system' ? 'Built-in Service Binding' : (w.source === 'env' ? 'Env Config' : 'Admin Registry');
      nameRow.appendChild(createEl('span', 'badge badge-source', sourceLabel));

      titleGroup.appendChild(nameRow);
      titleGroup.appendChild(createEl('div', 'worker-url', w.url || 'Same-origin /ws/discussion'));
      titleGroup.appendChild(createEl('div', 'worker-id-line', 'ID: ' + w.id + (w.wsUrl ? ' · WSS: ' + w.wsUrl : '')));

      top.appendChild(titleGroup);

      const actions = createEl('div', 'worker-actions');
      if (w.source === 'runtime') {
        const removeBtn = createEl('button', 'btn-remove-worker', 'Remove Worker');
        removeBtn.type = 'button';
        removeBtn.addEventListener('click', () => handleRemoveWorker(w));
        actions.appendChild(removeBtn);
      }
      top.appendChild(actions);
      card.appendChild(top);

      const metrics = createEl('div', 'worker-metrics');

      const activeConn = Number(w.activeConnections || 0);
      const maxConn = Math.max(1, Number(w.maxConnections || 250));
      const pct = Math.min(100, Math.round((activeConn / maxConn) * 100));

      const mConn = createEl('div', 'metric-box');
      mConn.appendChild(createEl('div', 'metric-label', 'Connections'));
      mConn.appendChild(createEl('div', 'metric-val', activeConn + ' / ' + maxConn + ' (' + pct + '%)'));
      const bar = createEl('div', 'cap-bar');
      const fill = createEl('div', 'cap-fill');
      fill.style.width = pct + '%';
      bar.appendChild(fill);
      mConn.appendChild(bar);
      metrics.appendChild(mConn);

      const mActivity = createEl('div', 'metric-box');
      mActivity.appendChild(createEl('div', 'metric-label', 'User States'));
      mActivity.appendChild(
        createEl(
          'div',
          'metric-val',
          Number(w.lobbyCount || 0) + ' lobby · ' + Number(w.queueLength || 0) + ' queued · ' + Number(w.randomSessionCount || 0) + ' random'
        )
      );
      metrics.appendChild(mActivity);

      const mRooms = createEl('div', 'metric-box');
      mRooms.appendChild(createEl('div', 'metric-label', 'Spaces & Voice'));
      mRooms.appendChild(
        createEl(
          'div',
          'metric-val',
          Number(w.publicRoomCount || 0) + ' lounge · ' + Number(w.publicCustomRoomsCount || 0) + ' pub · ' + Number(w.privateRoomsCount || 0) + ' priv · ' + Number(w.voiceJoinedCount || 0) + ' voice'
        )
      );
      metrics.appendChild(mRooms);

      const mLatency = createEl('div', 'metric-box');
      mLatency.appendChild(createEl('div', 'metric-label', 'Latency & Seen'));
      mLatency.appendChild(
        createEl(
          'div',
          'metric-val',
          (w.latencyMs ? w.latencyMs + ' ms' : '—') + ' · ' + formatRelativeTime(w.lastHeartbeatAt || w.lastCheckedAt)
        )
      );
      metrics.appendChild(mLatency);

      card.appendChild(metrics);

      if (w.lastError) {
        const errBox = createEl(
          'div',
          'worker-error-box',
          'Error (' + (w.consecutiveErrors || 1) + ' failed probe' + ((w.consecutiveErrors || 1) === 1 ? '' : 's') + '): ' + w.lastError
        );
        card.appendChild(errBox);
      }

      fragment.appendChild(card);
    }

    els.workersListContainer.replaceChildren(fragment);
  }

  async function refreshWorkers() {
    if (!adminToken) return;
    if (wsAuthenticated && adminWs && adminWs.readyState === WebSocket.OPEN) {
      try {
        adminWs.send(JSON.stringify({ type: 'watch:keepalive', refresh: true }));
      } catch {
        // fallback to HTTP below
      }
    }
    const res = await apiFetch('/api/discussion/workers');
    if (res.status === 401) {
      await checkStatus();
      return;
    }
    if (!res.ok) {
      showBoxError(els.actionFeedback, (res.data && res.data.error) || 'Failed to load Worker status.');
      return;
    }
    showBoxError(els.actionFeedback, '');
    renderDashboard(res.data);
  }

  function startDashboard() {
    els.authSection.style.display = 'none';
    els.dashboardSection.style.display = 'block';
    if (els.secretWarningBanner) {
      els.secretWarningBanner.style.display = 'none';
    }
    refreshWorkers();
    connectAdminStream();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (autoRefreshEnabled && adminToken && !wsAuthenticated) {
        refreshWorkers();
      }
    }, 10000);
  }

  async function handleRemoveWorker(w) {
    showBoxError(els.actionFeedback, '');
    const res = await apiFetch('/api/discussion/workers/' + encodeURIComponent(w.id), {
      method: 'DELETE'
    });
    if (res.status === 401) {
      await checkStatus();
      return;
    }
    if (!res.ok) {
      showBoxError(els.actionFeedback, (res.data && res.data.error) || 'Unable to remove Worker.');
      return;
    }
    renderDashboard(res.data);
  }

  async function checkStatus() {
    const res = await apiFetch('/api/discussion/admin/status');
    if (!res.ok) {
      showAuthScreen('login', 'env');
      showBoxError(els.loginError, (res.data && res.data.error) || 'Discussion admin backend unavailable.');
      return;
    }
    if (!res.data.adminConfigured) {
      showAuthScreen('setup', 'none');
    } else if (!adminToken) {
      showAuthScreen('login', res.data.authSource);
    } else {
      startDashboard();
    }
  }

  if (els.setupForm) {
    els.setupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showBoxError(els.setupError, '');
      const pwd = String(els.setupPassword.value || '');
      const confirm = String(els.setupPasswordConfirm.value || '');
      if (pwd.length < 10) {
        showBoxError(els.setupError, 'Password must be at least 10 characters.');
        return;
      }
      if (pwd !== confirm) {
        showBoxError(els.setupError, 'Passwords do not match.');
        return;
      }
      const res = await apiFetch('/api/discussion/admin/bootstrap', {
        method: 'POST',
        body: { password: pwd }
      });
      if (!res.ok || !res.data.token) {
        showBoxError(els.setupError, (res.data && res.data.error) || 'Failed to save admin password.');
        return;
      }
      adminToken = res.data.token;
      els.setupPassword.value = '';
      els.setupPasswordConfirm.value = '';
      startDashboard();
    });
  }

  if (els.loginForm) {
    els.loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showBoxError(els.loginError, '');
      const pwd = String(els.loginPassword.value || '');
      if (!pwd) {
        showBoxError(els.loginError, 'Enter your admin password.');
        return;
      }
      const res = await apiFetch('/api/discussion/admin/login', {
        method: 'POST',
        body: { password: pwd }
      });
      if (!res.ok || !res.data.token) {
        showBoxError(els.loginError, (res.data && res.data.error) || 'Sign in failed.');
        return;
      }
      adminToken = res.data.token;
      els.loginPassword.value = '';
      startDashboard();
    });
  }

  if (els.addWorkerForm) {
    els.addWorkerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showBoxError(els.addWorkerFeedback, '');
      els.addWorkerFeedback.className = 'feedback-banner error';
      els.addWorkerBtn.disabled = true;
      els.addWorkerBtn.textContent = 'Verifying & Connecting...';

      try {
        const res = await apiFetch('/api/discussion/workers', {
          method: 'POST',
          body: {
            url: String(els.workerUrlInput.value || '').trim(),
            label: String(els.workerLabelInput.value || '').trim(),
            maxConnections: Number(els.workerMaxConnInput.value || 250)
          }
        });
        if (res.status === 401) {
          await checkStatus();
          return;
        }
        if (!res.ok) {
          showBoxError(els.addWorkerFeedback, (res.data && res.data.error) || 'Worker verification failed.');
          return;
        }
        els.workerUrlInput.value = '';
        els.workerLabelInput.value = '';
        els.addWorkerFeedback.className = 'feedback-banner success';
        showBoxError(els.addWorkerFeedback, 'Worker verified, authenticated, and activated in the live network.');
        renderDashboard(res.data);
      } finally {
        els.addWorkerBtn.disabled = false;
        els.addWorkerBtn.textContent = 'Verify & Add Worker';
      }
    });
  }

  if (els.healthCheckBtn) {
    els.healthCheckBtn.addEventListener('click', async () => {
      els.healthCheckBtn.disabled = true;
      els.healthCheckBtn.textContent = 'Checking Health...';
      try {
        const res = await apiFetch('/api/discussion/workers/health-check', { method: 'POST', body: {} });
        if (res.status === 401) {
          await checkStatus();
          return;
        }
        if (!res.ok) {
          showBoxError(els.actionFeedback, (res.data && res.data.error) || 'Health check failed.');
          return;
        }
        showBoxError(els.actionFeedback, '');
        renderDashboard(res.data);
      } finally {
        els.healthCheckBtn.disabled = false;
        els.healthCheckBtn.textContent = 'Run Health Check';
      }
    });
  }

  if (els.refreshBtn) {
    els.refreshBtn.addEventListener('click', refreshWorkers);
  }

  if (els.autoRefreshToggle) {
    els.autoRefreshToggle.addEventListener('change', () => {
      autoRefreshEnabled = Boolean(els.autoRefreshToggle.checked);
      if (autoRefreshEnabled) {
        if (adminToken) connectAdminStream();
      } else {
        closeAdminStream();
        setStreamState('polling', 'Live stream paused');
      }
    });
  }

  if (els.logoutBtn) {
    els.logoutBtn.addEventListener('click', () => {
      checkStatusForLogout();
    });
  }

  async function checkStatusForLogout() {
    adminToken = '';
    closeAdminStream();
    const res = await apiFetch('/api/discussion/admin/status');
    showAuthScreen('login', (res.data && res.data.authSource) || 'setup');
  }

  checkStatus();
})();
