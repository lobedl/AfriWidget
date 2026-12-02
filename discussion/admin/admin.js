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

  let currentView = 'overview';
  let workerStatusFilter = 'all';
  let workerSearchQuery = '';
  let logCategoryFilter = 'all';
  let logSearchQuery = '';
  let editingWorker = null;
  let pendingDeleteWorkerId = null;
  let lastPayload = null;
  let lastAdminStatus = null;
  let lastTelemetrySignature = '';

  const expandedOverviewIds = new Set();
  const expandedWorkerTechIds = new Set();
  const sessionLogs = [];
  const recordedWorkerErrors = new Map();

  const VIEW_META = {
    overview: {
      mobileTitle: 'AfriWidget Admin',
      headingHtml: 'Afri<span>Widget</span>',
      subtitle: 'Monitor and manage your discussion infrastructure.'
    },
    workers: {
      mobileTitle: 'Worker Management',
      headingText: 'Worker Management',
      subtitle: 'Inspect node capacity, verify Cloudflare Workers, and manage traffic routing.'
    },
    analytics: {
      mobileTitle: 'Analytics',
      headingText: 'Cluster Analytics',
      subtitle: 'Live user placement distribution, room utilization, and per-node performance.'
    },
    settings: {
      mobileTitle: 'System Settings',
      headingText: 'System Settings',
      subtitle: 'Cluster authentication, ECDSA/HMAC pairing status, and telemetry privacy controls.'
    },
    logs: {
      mobileTitle: 'Operational Logs',
      headingText: 'Operational Logs',
      subtitle: 'Real-time health check results, node lifecycle actions, and WebSocket stream events.'
    }
  };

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
    adminSidebar: document.getElementById('adminSidebar'),
    sidebarBackdrop: document.getElementById('sidebarBackdrop'),
    openSidebarBtn: document.getElementById('openSidebarBtn'),
    closeSidebarBtn: document.getElementById('closeSidebarBtn'),
    mobileSectionLabel: document.getElementById('mobileSectionLabel'),
    mobileHealthChip: document.getElementById('mobileHealthChip'),
    workspaceHeading: document.getElementById('workspaceHeading'),
    workspaceSubheading: document.getElementById('workspaceSubheading'),

    secretWarningBanner: document.getElementById('secretWarningBanner'),
    actionFeedback: document.getElementById('actionFeedback'),
    logoutBtn: document.getElementById('logoutBtn'),
    healthCheckBtn: document.getElementById('healthCheckBtn'),
    refreshBtn: document.getElementById('refreshBtn'),
    workersViewHealthBtn: document.getElementById('workersViewHealthBtn'),
    workersViewRefreshBtn: document.getElementById('workersViewRefreshBtn'),
    workersViewAddBtn: document.getElementById('workersViewAddBtn'),
    settingsHealthBtn: document.getElementById('settingsHealthBtn'),
    manageWorkersNavBtn: document.getElementById('manageWorkersNavBtn'),
    openAddWorkerModalBtn: document.getElementById('openAddWorkerModalBtn'),
    autoRefreshToggle: document.getElementById('autoRefreshToggle'),
    lastScanText: document.getElementById('lastScanText'),
    liveStreamBadge: document.getElementById('liveStreamBadge'),
    liveStreamText: document.getElementById('liveStreamText'),
    systemHealthBadge: document.getElementById('systemHealthBadge'),
    systemHealthText: document.getElementById('systemHealthText'),
    monitoringStatusBadge: document.getElementById('monitoringStatusBadge'),
    monitoringStatusText: document.getElementById('monitoringStatusText'),

    statOnlineUsers: document.getElementById('statOnlineUsers'),
    statOnlineUsersSub: document.getElementById('statOnlineUsersSub'),
    statWorkersStatus: document.getElementById('statWorkersStatus'),
    statWorkersSub: document.getElementById('statWorkersSub'),
    statCapacity: document.getElementById('statCapacity'),
    statCapacitySub: document.getElementById('statCapacitySub'),
    statRooms: document.getElementById('statRooms'),
    statRoomsSub: document.getElementById('statRoomsSub'),

    clusterOperationalBadge: document.getElementById('clusterOperationalBadge'),
    clusterOperationalText: document.getElementById('clusterOperationalText'),
    healthAvailabilityLabel: document.getElementById('healthAvailabilityLabel'),
    healthAvailabilityBar: document.getElementById('healthAvailabilityBar'),
    healthCapacityLabel: document.getElementById('healthCapacityLabel'),
    healthCapacityBar: document.getElementById('healthCapacityBar'),
    healthClusterMode: document.getElementById('healthClusterMode'),

    statLobbyUsers: document.getElementById('statLobbyUsers'),
    statQueuedUsers: document.getElementById('statQueuedUsers'),
    statRandomSessions: document.getElementById('statRandomSessions'),
    statRandomUsers: document.getElementById('statRandomUsers'),
    statVoiceUsers: document.getElementById('statVoiceUsers'),
    statTextChats: document.getElementById('statTextChats'),
    statTotalRequests: document.getElementById('statTotalRequests'),
    statTotalErrors: document.getElementById('statTotalErrors'),
    statPublicLoungeUsers: document.getElementById('statPublicLoungeUsers'),
    statPublicCustomSummary: document.getElementById('statPublicCustomSummary'),
    statPublicCustomUsersSub: document.getElementById('statPublicCustomUsersSub'),
    statPrivateRoomsSummary: document.getElementById('statPrivateRoomsSummary'),
    statPrivateUsersSub: document.getElementById('statPrivateUsersSub'),

    overviewWorkersList: document.getElementById('overviewWorkersList'),
    workersCountBadge: document.getElementById('workersCountBadge'),
    workersListContainer: document.getElementById('workersListContainer'),
    workerSearchInput: document.getElementById('workerSearchInput'),
    publicSpacesBadge: document.getElementById('publicSpacesBadge'),
    publicRoomsListContainer: document.getElementById('publicRoomsListContainer'),

    analyticsTotalBadge: document.getElementById('analyticsTotalBadge'),
    analyticsDistributionList: document.getElementById('analyticsDistributionList'),
    analyticsSummaryMetrics: document.getElementById('analyticsSummaryMetrics'),
    analyticsWorkersTbody: document.getElementById('analyticsWorkersTbody'),

    settingAuthSource: document.getElementById('settingAuthSource'),
    settingClusterAuthMode: document.getElementById('settingClusterAuthMode'),
    settingClusterMode: document.getElementById('settingClusterMode'),
    settingStreamMode: document.getElementById('settingStreamMode'),

    logSearchInput: document.getElementById('logSearchInput'),
    logsTableBody: document.getElementById('logsTableBody'),
    logsEmptyState: document.getElementById('logsEmptyState'),
    clearLogsBtn: document.getElementById('clearLogsBtn'),

    workerModalBackdrop: document.getElementById('workerModalBackdrop'),
    workerModalTitle: document.getElementById('workerModalTitle'),
    workerModalNote: document.getElementById('workerModalNote'),
    closeWorkerModalBtn: document.getElementById('closeWorkerModalBtn'),
    cancelWorkerModalBtn: document.getElementById('cancelWorkerModalBtn'),
    addWorkerForm: document.getElementById('addWorkerForm'),
    workerUrlInput: document.getElementById('workerUrlInput'),
    workerLabelInput: document.getElementById('workerLabelInput'),
    workerMaxConnInput: document.getElementById('workerMaxConnInput'),
    addWorkerBtn: document.getElementById('addWorkerBtn'),
    addWorkerFeedback: document.getElementById('addWorkerFeedback')
  };

  function createEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function createSvgIcon(type) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (type === 'chevron-down') {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', 'm6 9 6 6 6-6');
      svg.appendChild(p);
    }
    return svg;
  }

  function showBoxError(el, msg, tone) {
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.style.display = 'none';
      return;
    }
    el.className = 'feedback-banner ' + (tone || 'error');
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

  function formatTimestamp(ts) {
    if (!ts) return '—';
    try {
      return new Date(Number(ts)).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return '—';
    }
  }

  function formatHeaderDateTime(ts) {
    try {
      const d = ts ? new Date(Number(ts)) : new Date();
      return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) +
        ' · ' +
        d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return 'Live';
    }
  }

  function getWorkerSourceLabel(w) {
    if (!w) return 'Node';
    if (w.source === 'system') return 'Built-in Service Binding';
    if (w.source === 'env') return 'Environment Configured';
    return 'Admin Registry';
  }

  function getStatusLabel(status) {
    if (status === 'online') return 'Online';
    if (status === 'degraded') return 'Degraded';
    return 'Offline';
  }

  function formatDurationMs(ms) {
    const val = Number(ms || 0);
    if (!Number.isFinite(val) || val <= 0) return '—';
    const sec = Math.floor(val / 1000);
    if (sec < 60) return sec + 's';
    const min = Math.floor(sec / 60);
    const remSec = sec % 60;
    if (min < 60) return min + 'm ' + remSec + 's';
    const hr = Math.floor(min / 60);
    const remMin = min % 60;
    if (hr < 24) return hr + 'h ' + remMin + 'm';
    const days = Math.floor(hr / 24);
    return days + 'd ' + (hr % 24) + 'h';
  }

  function isWorkerTelemetryAvailable(w) {
    if (!w || w.status === 'offline' || w.enabled === false) return false;
    if (typeof w.monitoringAvailable === 'boolean') return w.monitoringAvailable;
    return w.monitoringState !== 'unavailable';
  }

  function renderMonitoringChip(w) {
    const state = w && w.monitoringState
      ? w.monitoringState
      : (w && w.status === 'offline' ? 'unavailable' : 'live');
    let cls = 'status-online';
    let label = 'Telemetry Live';
    if (state === 'stale') {
      cls = 'status-degraded';
      label = 'Heartbeat Stale';
    } else if (state === 'unavailable') {
      cls = 'status-offline';
      label = 'Unavailable';
    }
    const chip = createEl('span', 'status-chip ' + cls);
    chip.appendChild(createEl('span', 'status-dot'));
    chip.appendChild(createEl('span', null, label));
    return chip;
  }

  function addLog(category, level, message, ts) {
    sessionLogs.unshift({
      id: Date.now() + '-' + Math.random().toString(16).slice(2, 7),
      ts: ts || Date.now(),
      category: category || 'system',
      level: level || 'info',
      message: String(message || '')
    });
    if (sessionLogs.length > 200) {
      sessionLogs.length = 200;
    }
    if (currentView === 'logs') {
      renderLogsView();
    }
  }

  function setStreamState(state, labelText) {
    if (els.liveStreamBadge && els.liveStreamText) {
      els.liveStreamBadge.className = 'stream-pill ' + state;
      els.liveStreamText.textContent = labelText;
    }
    if (els.settingStreamMode) {
      els.settingStreamMode.textContent = labelText;
    }
  }

  function setMobileDrawerOpen(isOpen) {
    if (!els.adminSidebar || !els.sidebarBackdrop || !els.openSidebarBtn) return;
    if (isOpen) {
      els.adminSidebar.classList.add('open');
      els.sidebarBackdrop.classList.add('open');
      els.openSidebarBtn.setAttribute('aria-expanded', 'true');
    } else {
      els.adminSidebar.classList.remove('open');
      els.sidebarBackdrop.classList.remove('open');
      els.openSidebarBtn.setAttribute('aria-expanded', 'false');
    }
  }

  function switchView(viewName) {
    if (!VIEW_META[viewName]) viewName = 'overview';
    currentView = viewName;

    const navButtons = document.querySelectorAll('[data-nav-view]');
    navButtons.forEach((btn) => {
      const target = btn.getAttribute('data-nav-view');
      if (target === viewName) {
        btn.classList.add('active');
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.classList.remove('active');
        btn.removeAttribute('aria-current');
      }
    });

    const panels = document.querySelectorAll('.view-panel');
    panels.forEach((panel) => {
      panel.classList.toggle('active', panel.id === 'view-' + viewName);
    });

    const meta = VIEW_META[viewName];
    if (els.mobileSectionLabel) els.mobileSectionLabel.textContent = meta.mobileTitle;
    if (els.workspaceHeading) {
      if (meta.headingHtml) {
        els.workspaceHeading.innerHTML = meta.headingHtml;
      } else {
        els.workspaceHeading.textContent = meta.headingText;
      }
    }
    if (els.workspaceSubheading) els.workspaceSubheading.textContent = meta.subtitle;

    setMobileDrawerOpen(false);

    if (viewName === 'logs') renderLogsView();
    if (viewName === 'analytics' && lastPayload) renderAnalyticsView(lastPayload);
    if (viewName === 'workers' && lastPayload) renderWorkersManagement(lastPayload);
    if (viewName === 'settings') renderSettingsView(lastPayload);
  }

  function openWorkerModal(mode, worker) {
    if (!els.workerModalBackdrop) return;
    showBoxError(els.addWorkerFeedback, '');
    if (mode === 'edit' && worker) {
      editingWorker = worker;
      els.workerModalTitle.textContent = 'Edit Worker Node';
      els.workerUrlInput.value = worker.url || '';
      els.workerLabelInput.value = worker.label || '';
      els.workerMaxConnInput.value = String(worker.maxConnections || 250);
      els.addWorkerBtn.textContent = 'Save & Re-Verify Worker';
      els.workerModalNote.textContent =
        'Updating this node re-verifies its ECDSA pairing and capacity limits through the cluster coordinator with automatic rollback if unreachable.';
    } else {
      editingWorker = null;
      els.workerModalTitle.textContent = 'Add Worker Node';
      els.workerUrlInput.value = '';
      els.workerLabelInput.value = '';
      els.workerMaxConnInput.value = '250';
      els.addWorkerBtn.textContent = 'Verify & Add Worker';
      els.workerModalNote.textContent =
        'Registration automatically verifies HTTPS validity, ECDSA P-256 cryptographic pairing, and Durable Object readiness before routing live users.';
    }
    els.workerModalBackdrop.classList.add('open');
    setTimeout(() => {
      if (mode === 'edit' && els.workerLabelInput) {
        els.workerLabelInput.focus();
      } else if (els.workerUrlInput) {
        els.workerUrlInput.focus();
      }
    }, 30);
  }

  function closeWorkerModal() {
    if (!els.workerModalBackdrop) return;
    els.workerModalBackdrop.classList.remove('open');
    editingWorker = null;
    showBoxError(els.addWorkerFeedback, '');
  }

  async function apiFetch(path, options) {
    const opts = options || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (adminToken) {
      headers['Authorization'] = 'Bearer ' + adminToken;
    }
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: headers,
      cache: 'no-store',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data: data };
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
      addLog('stream', 'warn', 'WebSocket initialization failed; falling back to HTTP polling.');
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
        addLog('stream', 'ok', 'Authenticated live WebSocket telemetry stream (/ws/discussion-admin).');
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
        addLog('stream', 'error', (msg && msg.error) || 'Admin stream authentication rejected.');
        closeAdminStream();
        checkStatus();
        return;
      }

      if (msg.type === 'admin:telemetry') {
        lastLiveTelemetryAt = Date.now();
        wsAuthenticated = true;
        setStreamState('live', 'Live Stream Connected');
        showBoxError(els.actionFeedback, '');
        renderDashboard(msg, 'stream');
      }
    };

    ws.onclose = () => {
      if (adminWs !== ws) return;
      adminWs = null;
      const wasAuthed = wsAuthenticated;
      wsAuthenticated = false;
      if (wsKeepaliveTimer) {
        clearInterval(wsKeepaliveTimer);
        wsKeepaliveTimer = null;
      }
      if (wasAuthed) {
        addLog('stream', 'warn', 'Live telemetry stream closed; reconnecting with polling fallback.');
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
    lastPayload = null;
    closeAdminStream();
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    els.dashboardSection.style.display = 'none';
    els.authSection.style.display = 'flex';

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

  function renderStatusChip(status) {
    const normalized = status === 'online' || status === 'degraded' ? status : 'offline';
    const chip = createEl('span', 'status-chip status-' + normalized);
    chip.appendChild(createEl('span', 'status-dot'));
    chip.appendChild(createEl('span', null, getStatusLabel(normalized)));
    return chip;
  }

  function renderPublicSpaces(summary, activePublicRooms) {
    if (!els.publicRoomsListContainer) return;
    const rooms = Array.isArray(activePublicRooms) ? activePublicRooms : [];
    const loungeCount = Number(summary.publicRoomCount || 0);
    const totalOpen = 1 + rooms.length;
    const monitoringStatus = summary.monitoringStatus || (summary.monitoringAvailable === false ? 'unavailable' : 'live');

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
    loungeMeta.appendChild(createEl('span', null, 'Global Coordinator'));
    loungeMeta.appendChild(createEl('span', null, '·'));
    const loungeStatus = createEl(
      'span',
      monitoringStatus === 'unavailable'
        ? 'status-chip status-offline'
        : (loungeCount > 0 ? 'status-chip status-online' : 'status-chip status-neutral')
    );
    loungeStatus.textContent = monitoringStatus === 'unavailable'
      ? 'Unavailable'
      : String(loungeCount) + ' online';
    loungeMeta.appendChild(loungeStatus);
    loungeRow.appendChild(loungeMeta);
    fragment.appendChild(loungeRow);

    if (rooms.length === 0) {
      const emptyMsg = monitoringStatus === 'unavailable'
        ? 'Public custom room telemetry is currently unavailable while Worker monitoring is offline.'
        : 'No user-created public custom rooms are currently active (verified zero active rooms).';
      fragment.appendChild(createEl('div', 'empty-state', emptyMsg));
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
        meta.appendChild(createEl('span', null, 'Host Worker: ' + (rm.workerLabel || rm.workerId || 'Worker')));
        meta.appendChild(createEl('span', null, '·'));
        const cnt = Number(rm.participantCount || 0);
        const memberBadge = createEl('span', 'status-chip status-online', String(cnt) + ' member' + (cnt === 1 ? '' : 's'));
        meta.appendChild(memberBadge);
        row.appendChild(meta);

        fragment.appendChild(row);
      }
    }

    els.publicRoomsListContainer.replaceChildren(fragment);
  }

  function buildTechDetailsDrawer(w, isOpen) {
    const drawer = createEl('div', 'worker-tech-drawer' + (isOpen ? ' open' : ''));
    const grid = createEl('div', 'tech-kv-grid');
    const telemetryOk = isWorkerTelemetryAvailable(w);
    const monLabel = w.monitoringState === 'live'
      ? 'Live (Verified)'
      : (w.monitoringState === 'stale' ? 'Stale Heartbeat' : 'Unavailable (Worker Offline)');

    const pairs = [
      ['Worker ID', w.id || '—', true],
      ['HTTP Endpoint', w.url || 'Same-origin /ws/discussion', true],
      ['WebSocket URL', w.wsUrl || 'Same-origin /ws/discussion', true],
      ['Registration Source', getWorkerSourceLabel(w) + (w.envKey ? ' (' + w.envKey + ')' : ''), false],
      ['Monitoring Status', monLabel, false],
      ['Node Uptime', telemetryOk ? formatDurationMs(w.uptimeMs) : 'Unavailable', true],
      ['Requests Handled', String(Number(w.requestsHandled || 0)), true],
      ['Errors / Failed Connects', String(Number(w.errorCount || 0)) + ' errors · ' + String(Number(w.failedConnections || 0)) + ' failed', true],
      ['Last Heartbeat', w.lastHeartbeatAt ? formatRelativeTime(w.lastHeartbeatAt) + ' (' + formatTimestamp(w.lastHeartbeatAt) + ')' : 'No heartbeat received', true],
      ['Last Health Check', w.lastCheckedAt ? formatRelativeTime(w.lastCheckedAt) + ' (' + formatTimestamp(w.lastCheckedAt) + ')' : '—', true],
      ['Consecutive Errors', String(w.consecutiveErrors || 0) + ' (Recent: ' + String(w.recentErrors || 0) + ')', true],
      ['Storage Quota Warning', telemetryOk ? (w.quotaWarning ? 'Active warning' : 'Normal') : 'Unavailable', false]
    ];

    for (const [label, val, isMono] of pairs) {
      const item = createEl('div', 'tech-kv-item');
      item.appendChild(createEl('div', 'tech-kv-label', label));
      item.appendChild(createEl('div', 'tech-kv-value' + (isMono ? ' mono' : ''), val));
      grid.appendChild(item);
    }

    drawer.appendChild(grid);
    return drawer;
  }

  function renderOverviewWorkers(workers) {
    if (!els.overviewWorkersList) return;
    const list = Array.isArray(workers) ? workers : [];
    const fragment = document.createDocumentFragment();

    if (list.length === 0) {
      fragment.appendChild(createEl('div', 'empty-state', 'No Worker nodes registered yet. Click Add Worker below to register a node.'));
      els.overviewWorkersList.replaceChildren(fragment);
      return;
    }

    list.forEach((w, idx) => {
      const card = createEl('article', 'worker-row-card');
      const isExpanded = expandedOverviewIds.has(w.id);
      const telemetryOk = isWorkerTelemetryAvailable(w);

      const head = createEl('div', 'worker-row-head');
      const left = createEl('div', 'worker-row-left');
      left.appendChild(createEl('span', 'worker-index-badge tnum', String(idx + 1)));

      const titleBlock = createEl('div', 'worker-title-block');
      titleBlock.appendChild(createEl('div', 'worker-name', w.label || w.id));

      const activeConn = Number(w.activeConnections || 0);
      const maxConn = Math.max(1, Number(w.maxConnections || 250));
      const sub = createEl('div', 'worker-submeta tnum');
      sub.appendChild(createEl('span', null, getWorkerSourceLabel(w)));
      sub.appendChild(createEl('span', null, '·'));
      sub.appendChild(createEl('span', null, telemetryOk ? (activeConn + ' / ' + maxConn + ' connections') : 'Telemetry unavailable'));
      sub.appendChild(createEl('span', null, '·'));
      sub.appendChild(createEl('span', null, 'Uptime ' + (telemetryOk ? formatDurationMs(w.uptimeMs) : '—')));
      if (w.latencyMs) {
        sub.appendChild(createEl('span', null, '·'));
        sub.appendChild(createEl('span', null, w.latencyMs + ' ms'));
      }
      if (Number(w.errorCount || 0) > 0) {
        sub.appendChild(createEl('span', null, '·'));
        sub.appendChild(createEl('span', null, Number(w.errorCount || 0) + ' errors'));
      }
      titleBlock.appendChild(sub);
      left.appendChild(titleBlock);
      head.appendChild(left);

      const right = createEl('div', 'worker-row-right');
      if (w.monitoringState && w.monitoringState !== 'live' && w.status !== 'offline') {
        right.appendChild(renderMonitoringChip(w));
      }
      right.appendChild(renderStatusChip(w.status));

      const expandBtn = createEl('button', 'expand-btn');
      expandBtn.type = 'button';
      expandBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
      expandBtn.setAttribute('aria-label', 'Toggle details for ' + (w.label || w.id));
      expandBtn.appendChild(createSvgIcon('chevron-down'));
      expandBtn.addEventListener('click', () => {
        if (expandedOverviewIds.has(w.id)) expandedOverviewIds.delete(w.id);
        else expandedOverviewIds.add(w.id);
        renderOverviewWorkers(workers);
      });
      right.appendChild(expandBtn);
      head.appendChild(right);
      card.appendChild(head);

      if (isExpanded) {
        const statsGrid = createEl('div', 'worker-stats-grid tnum');
        const c1 = createEl('div');
        c1.appendChild(createEl('div', 'w-stat-label', 'Lobby / Queue / 1-on-1'));
        c1.appendChild(createEl(
          'div',
          'w-stat-val',
          telemetryOk
            ? (Number(w.lobbyCount || 0) + ' · ' + Number(w.queueLength || 0) + ' · ' + Number(w.activeRandomSessions || 0) + ' sess')
            : 'Unavailable'
        ));
        statsGrid.appendChild(c1);

        const c2 = createEl('div');
        c2.appendChild(createEl('div', 'w-stat-label', 'Lounge / Public / Private'));
        c2.appendChild(createEl(
          'div',
          'w-stat-val',
          telemetryOk
            ? (Number(w.publicRoomCount || 0) + ' · ' + Number(w.publicCustomRoomsCount || 0) + ' · ' + Number(w.privateRoomsCount || 0))
            : 'Unavailable'
        ));
        statsGrid.appendChild(c2);

        const c3 = createEl('div');
        c3.appendChild(createEl('div', 'w-stat-label', 'Voice / Text Chats'));
        c3.appendChild(createEl(
          'div',
          'w-stat-val',
          telemetryOk
            ? (Number(w.voiceJoinedCount || 0) + ' voice · ' + Number(w.textConversationsCount || 0) + ' text')
            : 'Unavailable'
        ));
        statsGrid.appendChild(c3);

        const c4 = createEl('div');
        c4.appendChild(createEl('div', 'w-stat-label', 'Requests / Errors / Heartbeat'));
        c4.appendChild(createEl(
          'div',
          'w-stat-val',
          Number(w.requestsHandled || 0) + ' req · ' + Number(w.errorCount || 0) + ' err · ' + formatRelativeTime(w.lastHeartbeatAt || w.lastCheckedAt)
        ));
        statsGrid.appendChild(c4);

        card.appendChild(statsGrid);
        card.appendChild(buildTechDetailsDrawer(w, true));
      }

      if (w.lastError) {
        card.appendChild(
          createEl(
            'div',
            'worker-error-banner',
            'Error (' + (w.consecutiveErrors || 1) + ' failed probe' + ((w.consecutiveErrors || 1) === 1 ? '' : 's') + '): ' + w.lastError
          )
        );
      } else if (w.monitoringState === 'stale') {
        card.appendChild(
          createEl(
            'div',
            'worker-error-banner',
            'Missing periodic heartbeat (last seen ' + formatRelativeTime(w.lastHeartbeatAt) + '). Running live verification check.'
          )
        );
      } else if (w.status === 'offline') {
        card.appendChild(
          createEl(
            'div',
            'worker-error-banner',
            'Worker monitoring unavailable — node is offline or disconnected.'
          )
        );
      }

      fragment.appendChild(card);
    });

    els.overviewWorkersList.replaceChildren(fragment);
  }

  function renderWorkersManagement(payload) {
    if (!els.workersListContainer) return;
    const allWorkers = Array.isArray(payload && payload.workers) ? payload.workers : [];
    const q = workerSearchQuery.trim().toLowerCase();

    const filtered = allWorkers.filter((w) => {
      const st = w.status || 'offline';
      if (workerStatusFilter !== 'all' && st !== workerStatusFilter) return false;
      if (!q) return true;
      const hay = [w.label, w.id, w.url, w.wsUrl, getWorkerSourceLabel(w)].join(' ').toLowerCase();
      return hay.includes(q);
    });

    if (els.workersCountBadge) {
      els.workersCountBadge.textContent =
        filtered.length === allWorkers.length
          ? String(allWorkers.length) + ' node' + (allWorkers.length === 1 ? '' : 's')
          : String(filtered.length) + ' of ' + String(allWorkers.length) + ' nodes';
    }

    const fragment = document.createDocumentFragment();
    if (allWorkers.length === 0) {
      fragment.appendChild(createEl('div', 'empty-state', 'No Worker nodes registered yet.'));
      els.workersListContainer.replaceChildren(fragment);
      return;
    }
    if (filtered.length === 0) {
      fragment.appendChild(createEl('div', 'empty-state', 'No Worker nodes match the current search or status filter.'));
      els.workersListContainer.replaceChildren(fragment);
      return;
    }

    filtered.forEach((w, idx) => {
      const card = createEl('article', 'worker-row-card');
      const techOpen = expandedWorkerTechIds.has(w.id);
      const telemetryOk = isWorkerTelemetryAvailable(w);

      const head = createEl('div', 'worker-row-head');
      const left = createEl('div', 'worker-row-left');
      left.appendChild(createEl('span', 'worker-index-badge tnum', String(idx + 1)));

      const titleBlock = createEl('div', 'worker-title-block');
      titleBlock.appendChild(createEl('div', 'worker-name', w.label || w.id));

      const roleText = w.id === 'local-primary'
        ? 'Primary Coordinator · ' + getWorkerSourceLabel(w)
        : 'Edge Worker · ' + getWorkerSourceLabel(w);
      const sub = createEl('div', 'worker-submeta');
      sub.appendChild(createEl('span', null, roleText));
      titleBlock.appendChild(sub);
      left.appendChild(titleBlock);
      head.appendChild(left);

      const right = createEl('div', 'worker-row-right');
      right.appendChild(renderMonitoringChip(w));
      right.appendChild(renderStatusChip(w.status));
      head.appendChild(right);
      card.appendChild(head);

      // Core metrics grid
      const activeConn = Number(w.activeConnections || 0);
      const maxConn = Math.max(1, Number(w.maxConnections || 250));
      const pct = telemetryOk ? Math.min(100, Math.round((activeConn / maxConn) * 100)) : 0;

      const statsGrid = createEl('div', 'worker-stats-grid tnum');

      const mConn = createEl('div');
      mConn.appendChild(createEl('div', 'w-stat-label', 'Connections & Capacity'));
      mConn.appendChild(createEl(
        'div',
        'w-stat-val',
        telemetryOk ? (activeConn + ' / ' + maxConn + ' (' + pct + '%)') : ('Unavailable (max ' + maxConn + ')')
      ));
      const track = createEl('div', 'progress-track');
      track.style.height = '5px';
      track.style.marginTop = '5px';
      const fill = createEl('div', 'progress-fill ' + (telemetryOk ? (pct >= 85 ? 'degraded' : 'navy') : 'offline'));
      fill.style.width = pct + '%';
      track.appendChild(fill);
      mConn.appendChild(track);
      statsGrid.appendChild(mConn);

      const mActivity = createEl('div');
      mActivity.appendChild(createEl('div', 'w-stat-label', 'Lobby · Queue · 1-on-1 Sessions'));
      mActivity.appendChild(
        createEl(
          'div',
          'w-stat-val',
          telemetryOk
            ? (Number(w.lobbyCount || 0) + ' · ' + Number(w.queueLength || 0) + ' · ' + Number(w.activeRandomSessions || 0) + ' (' + Number(w.randomSessionCount || 0) + 'u)')
            : 'Unavailable'
        )
      );
      statsGrid.appendChild(mActivity);

      const mSpaces = createEl('div');
      mSpaces.appendChild(createEl('div', 'w-stat-label', 'Lounge · Pub · Priv · Voice · Text'));
      mSpaces.appendChild(
        createEl(
          'div',
          'w-stat-val',
          telemetryOk
            ? (Number(w.publicRoomCount || 0) + ' · ' + Number(w.publicCustomRoomsCount || 0) + ' · ' + Number(w.privateRoomsCount || 0) + ' · ' + Number(w.voiceJoinedCount || 0) + 'v · ' + Number(w.textConversationsCount || 0) + 't')
            : 'Unavailable'
        )
      );
      statsGrid.appendChild(mSpaces);

      const mLatency = createEl('div');
      mLatency.appendChild(createEl('div', 'w-stat-label', 'Uptime · Reqs · Errors · Heartbeat'));
      mLatency.appendChild(
        createEl(
          'div',
          'w-stat-val',
          (telemetryOk ? formatDurationMs(w.uptimeMs) : 'Down') +
            ' · ' + Number(w.requestsHandled || 0) + ' req · ' +
            Number(w.errorCount || 0) + ' err · ' +
            formatRelativeTime(w.lastHeartbeatAt || w.lastCheckedAt)
        )
      );
      statsGrid.appendChild(mLatency);

      card.appendChild(statsGrid);

      if (w.lastError) {
        card.appendChild(
          createEl(
            'div',
            'worker-error-banner',
            'Error (' + (w.consecutiveErrors || 1) + ' failed probe' + ((w.consecutiveErrors || 1) === 1 ? '' : 's') + ' · ' + Number(w.failedConnections || 0) + ' failed connects): ' + w.lastError
          )
        );
      } else if (w.monitoringState === 'stale') {
        card.appendChild(
          createEl(
            'div',
            'worker-error-banner',
            'Missing periodic heartbeat (last seen ' + formatRelativeTime(w.lastHeartbeatAt) + ').'
          )
        );
      } else if (w.status === 'offline') {
        card.appendChild(
          createEl(
            'div',
            'worker-error-banner',
            'Monitoring unavailable — worker node is offline.'
          )
        );
      }

      // Expandable technical details
      card.appendChild(buildTechDetailsDrawer(w, techOpen));

      // Action bar
      const actionsBar = createEl('div', 'worker-actions-bar');

      const toggleTechBtn = createEl('button', 'btn btn-outline btn-sm', techOpen ? 'Hide Technical Details' : 'Technical Details');
      toggleTechBtn.type = 'button';
      toggleTechBtn.setAttribute('aria-expanded', techOpen ? 'true' : 'false');
      toggleTechBtn.addEventListener('click', () => {
        if (expandedWorkerTechIds.has(w.id)) expandedWorkerTechIds.delete(w.id);
        else expandedWorkerTechIds.add(w.id);
        renderWorkersManagement(payload);
      });
      actionsBar.appendChild(toggleTechBtn);

      const rightActions = createEl('div', 'worker-actions-group');
      if (w.source === 'runtime') {
        const editBtn = createEl('button', 'btn btn-outline btn-sm', 'Edit Node');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openWorkerModal('edit', w));
        rightActions.appendChild(editBtn);

        if (pendingDeleteWorkerId === w.id) {
          const confirmBtn = createEl('button', 'btn btn-danger btn-sm', 'Confirm Remove');
          confirmBtn.type = 'button';
          confirmBtn.addEventListener('click', () => handleRemoveWorker(w));
          rightActions.appendChild(confirmBtn);

          const cancelBtn = createEl('button', 'btn btn-outline btn-sm', 'Cancel');
          cancelBtn.type = 'button';
          cancelBtn.addEventListener('click', () => {
            pendingDeleteWorkerId = null;
            renderWorkersManagement(payload);
          });
          rightActions.appendChild(cancelBtn);
        } else {
          const removeBtn = createEl('button', 'btn btn-danger-outline btn-sm', 'Remove Worker');
          removeBtn.type = 'button';
          removeBtn.addEventListener('click', () => {
            pendingDeleteWorkerId = w.id;
            renderWorkersManagement(payload);
          });
          rightActions.appendChild(removeBtn);
        }
      } else {
        const managedNote = createEl(
          'span',
          'field-hint',
          w.source === 'system' ? 'Built-in Coordinator (managed automatically)' : 'Managed via environment variables'
        );
        rightActions.appendChild(managedNote);
      }

      actionsBar.appendChild(rightActions);
      card.appendChild(actionsBar);

      fragment.appendChild(card);
    });

    els.workersListContainer.replaceChildren(fragment);
  }

  function renderAnalyticsView(payload) {
    if (!els.analyticsDistributionList || !els.analyticsSummaryMetrics || !els.analyticsWorkersTbody) return;
    const summary = (payload && payload.summary) || {};
    const workers = Array.isArray(payload && payload.workers) ? payload.workers : [];
    const totalUsers = Math.max(0, Number(summary.totalOnlineUsers || 0));
    const monStatus = summary.monitoringStatus || (summary.monitoringAvailable === false ? 'unavailable' : 'live');

    if (els.analyticsTotalBadge) {
      els.analyticsTotalBadge.textContent = monStatus === 'unavailable'
        ? 'Monitoring unavailable'
        : String(totalUsers) + ' online';
    }

    const placements = [
      { label: 'In Lobby (Browsing / Idle)', count: Number(summary.lobbyUsersCount || 0), fill: 'navy' },
      { label: 'Random Connect Queue', count: Number(summary.queuedUsersCount || 0), fill: 'yellow' },
      { label: '1-on-1 Random Sessions (' + Number(summary.activeRandomSessions || 0) + ' active)', count: Number(summary.randomSessionUsersCount || 0), fill: 'navy' },
      { label: 'Public Lounge (Global)', count: Number(summary.publicRoomCount || 0), fill: '' },
      { label: 'Public Custom Rooms (' + Number(summary.customPublicRoomsCount || 0) + ')', count: Number(summary.customPublicUsersCount || 0), fill: '' },
      { label: 'Private Custom Rooms (' + Number(summary.customPrivateRoomsCount || 0) + ' · Hidden)', count: Number(summary.customPrivateUsersCount || 0), fill: 'navy' }
    ];

    const distFrag = document.createDocumentFragment();
    for (const item of placements) {
      const pct = totalUsers > 0 ? Math.min(100, Math.round((item.count / totalUsers) * 100)) : 0;
      const row = createEl('div', 'dist-row');
      const head = createEl('div', 'dist-head tnum');
      head.appendChild(createEl('span', 'dist-label', item.label));
      head.appendChild(createEl('span', 'dist-val', monStatus === 'unavailable' ? 'Unavailable' : (item.count + ' (' + pct + '%)')));
      row.appendChild(head);
      const track = createEl('div', 'progress-track');
      const bar = createEl('div', 'progress-fill ' + item.fill);
      bar.style.width = pct + '%';
      track.appendChild(bar);
      row.appendChild(track);
      distFrag.appendChild(row);
    }
    els.analyticsDistributionList.replaceChildren(distFrag);

    const voiceUsers = Number(summary.voiceJoinedCount || 0);
    const voicePct = totalUsers > 0 ? Math.min(100, Math.round((voiceUsers / totalUsers) * 100)) : 0;
    const textChats = Number(summary.activeTextConversations || 0);
    const capPct = Math.min(100, Number(summary.utilizationPct || 0));
    const totalWorkers = Math.max(1, Number(summary.totalWorkers || 0));
    const healthyWorkers = Number(summary.onlineWorkers || 0) + Number(summary.degradedWorkers || 0);
    const healthyPct = Math.min(100, Math.round((healthyWorkers / totalWorkers) * 100));
    const errRatePct = Number(summary.totalRequestsHandled || 0) > 0
      ? Math.min(100, Math.round((Number(summary.totalErrors || 0) / Number(summary.totalRequestsHandled || 1)) * 100))
      : 0;

    const summaryMetrics = [
      { label: 'Voice Audio Connections', value: monStatus === 'unavailable' ? 'Unavailable' : (voiceUsers + ' of ' + totalUsers + ' users (' + voicePct + '%)'), pct: voicePct, fill: '' },
      { label: 'Active Text Conversations', value: monStatus === 'unavailable' ? 'Unavailable' : (textChats + ' active session' + (textChats === 1 ? '' : 's')), pct: Math.min(100, textChats * 10), fill: 'navy' },
      { label: 'Cluster Connection Utilization', value: totalUsers + ' of ' + (summary.totalCapacity || 0) + ' slots (' + capPct + '%)', pct: capPct, fill: 'navy' },
      { label: 'Worker Node Availability', value: healthyWorkers + ' of ' + (summary.totalWorkers || 0) + ' nodes (' + healthyPct + '%)', pct: healthyPct, fill: healthyPct < 100 ? 'degraded' : '' },
      { label: 'Requests & Errors', value: Number(summary.totalRequestsHandled || 0) + ' requests · ' + Number(summary.totalErrors || 0) + ' errors (' + Number(summary.totalFailedConnections || 0) + ' failed connects)', pct: errRatePct, fill: errRatePct > 0 ? 'offline' : '' }
    ];

    const sumFrag = document.createDocumentFragment();
    for (const sm of summaryMetrics) {
      const row = createEl('div', 'dist-row');
      const head = createEl('div', 'dist-head tnum');
      head.appendChild(createEl('span', 'dist-label', sm.label));
      head.appendChild(createEl('span', 'dist-val', sm.value));
      row.appendChild(head);
      const track = createEl('div', 'progress-track');
      const bar = createEl('div', 'progress-fill ' + sm.fill);
      bar.style.width = sm.pct + '%';
      track.appendChild(bar);
      row.appendChild(track);
      sumFrag.appendChild(row);
    }
    els.analyticsSummaryMetrics.replaceChildren(sumFrag);

    const tbodyFrag = document.createDocumentFragment();
    if (workers.length === 0) {
      const tr = createEl('tr');
      const td = createEl('td', null, 'No worker telemetry available.');
      td.colSpan = 16;
      tr.appendChild(td);
      tbodyFrag.appendChild(tr);
    } else {
      for (const w of workers) {
        const telemetryOk = isWorkerTelemetryAvailable(w);
        const activeConn = Number(w.activeConnections || 0);
        const maxConn = Math.max(1, Number(w.maxConnections || 250));
        const pct = telemetryOk ? Math.min(100, Math.round((activeConn / maxConn) * 100)) : 0;
        const tr = createEl('tr');
        tr.appendChild(createEl('td', null, w.label || w.id));

        const tdStatus = createEl('td');
        tdStatus.appendChild(renderStatusChip(w.status));
        tr.appendChild(tdStatus);

        const tdMonitor = createEl('td');
        tdMonitor.appendChild(renderMonitoringChip(w));
        tr.appendChild(tdMonitor);

        tr.appendChild(createEl('td', 'num', telemetryOk ? (activeConn + ' / ' + maxConn) : 'Unavailable'));
        tr.appendChild(createEl('td', 'num', telemetryOk ? (pct + '%') : '—'));
        tr.appendChild(createEl('td', 'num', telemetryOk ? String(Number(w.lobbyCount || 0)) : '—'));
        tr.appendChild(createEl('td', 'num', telemetryOk ? String(Number(w.queueLength || 0)) : '—'));
        tr.appendChild(createEl('td', 'num', telemetryOk ? (Number(w.activeRandomSessions || 0) + ' / ' + Number(w.randomSessionCount || 0) + 'u') : '—'));
        tr.appendChild(createEl('td', 'num', telemetryOk ? (Number(w.publicCustomRoomsCount || 0) + ' / ' + Number(w.privateRoomsCount || 0)) : '—'));
        tr.appendChild(createEl('td', 'num', telemetryOk ? String(Number(w.voiceJoinedCount || 0)) : '—'));
        tr.appendChild(createEl('td', 'num', telemetryOk ? String(Number(w.textConversationsCount || 0)) : '—'));
        tr.appendChild(createEl('td', 'num', String(Number(w.requestsHandled || 0))));
        tr.appendChild(createEl('td', 'num', Number(w.errorCount || 0) + ' / ' + Number(w.failedConnections || 0)));
        tr.appendChild(createEl('td', 'num', telemetryOk ? formatDurationMs(w.uptimeMs) : '—'));
        tr.appendChild(createEl('td', 'num', w.latencyMs ? w.latencyMs + ' ms' : '—'));
        tr.appendChild(createEl('td', 'num', formatRelativeTime(w.lastHeartbeatAt || w.lastCheckedAt)));
        tbodyFrag.appendChild(tr);
      }
    }
    els.analyticsWorkersTbody.replaceChildren(tbodyFrag);
  }

  function renderSettingsView(payload) {
    const summary = (payload && payload.summary) || {};
    if (els.settingAuthSource && lastAdminStatus) {
      els.settingAuthSource.textContent =
        lastAdminStatus.authSource === 'env'
          ? 'DISCUSSION_ADMIN_PASSWORD (Environment)'
          : 'PBKDF2 First-Run Setup Password';
    }
    if (els.settingClusterAuthMode && lastAdminStatus) {
      els.settingClusterAuthMode.textContent = lastAdminStatus.clusterAuthMode || 'auto-ecdsa-hmac';
    }
    if (els.settingClusterMode) {
      els.settingClusterMode.textContent = summary.clusterActive
        ? 'Multi-Worker Load Balanced (' + (summary.totalWorkers || 1) + ' nodes)'
        : 'Single Primary Node';
    }
  }

  function renderLogsView() {
    if (!els.logsTableBody || !els.logsEmptyState) return;
    const q = logSearchQuery.trim().toLowerCase();
    const filtered = sessionLogs.filter((entry) => {
      if (logCategoryFilter !== 'all') {
        if (logCategoryFilter === 'error') {
          if (entry.level !== 'error' && entry.level !== 'warn') return false;
        } else if (entry.category !== logCategoryFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (entry.message + ' ' + entry.category + ' ' + entry.level).toLowerCase().includes(q);
    });

    const frag = document.createDocumentFragment();
    for (const entry of filtered) {
      const tr = createEl('tr');
      tr.appendChild(createEl('td', 'mono tnum', formatTimestamp(entry.ts)));
      tr.appendChild(createEl('td', null, entry.category));
      const tdLevel = createEl('td');
      tdLevel.appendChild(createEl('span', 'log-level log-level-' + entry.level, entry.level.toUpperCase()));
      tr.appendChild(tdLevel);
      tr.appendChild(createEl('td', null, entry.message));
      frag.appendChild(tr);
    }
    els.logsTableBody.replaceChildren(frag);
    els.logsEmptyState.style.display = filtered.length === 0 ? 'block' : 'none';
  }

  function renderDashboard(payload, source) {
    lastPayload = payload;
    const summary = (payload && payload.summary) || {};
    const workers = Array.isArray(payload && payload.workers) ? payload.workers : [];
    const activePublicRooms = Array.isArray(payload && payload.activePublicRooms) ? payload.activePublicRooms : [];

    const totalWorkers = Number(summary.totalWorkers || 0);
    const onlineWorkers = Number(summary.onlineWorkers || 0);
    const degradedWorkers = Number(summary.degradedWorkers || 0);
    const offlineWorkers = Number(summary.offlineWorkers || 0);
    const healthyWorkers = onlineWorkers + degradedWorkers;

    // Record new worker probe errors into operational logs
    for (const w of workers) {
      const prevErr = recordedWorkerErrors.get(w.id) || '';
      if (w.lastError && w.lastError !== prevErr) {
        recordedWorkerErrors.set(w.id, w.lastError);
        addLog('health', 'error', 'Worker "' + (w.label || w.id) + '" probe error: ' + w.lastError);
      } else if (!w.lastError && prevErr) {
        recordedWorkerErrors.delete(w.id);
        addLog('health', 'ok', 'Worker "' + (w.label || w.id) + '" recovered and is responding normally.');
      }
    }

    const signature = [
      summary.totalOnlineUsers,
      healthyWorkers,
      totalWorkers,
      summary.customPublicRoomsCount,
      summary.customPrivateRoomsCount,
      summary.publicRoomCount,
      summary.activeRandomSessions,
      summary.activeTextConversations,
      summary.monitoringStatus
    ].join(':');
    if (signature !== lastTelemetrySignature) {
      if (lastTelemetrySignature !== '') {
        addLog(
          'stream',
          'info',
          'Cluster state updated: ' +
            (summary.totalOnlineUsers || 0) + ' online, ' +
            healthyWorkers + '/' + totalWorkers + ' healthy workers, ' +
            (summary.activeRandomSessions || 0) + ' 1-on-1 sessions, ' +
            (summary.activeTextConversations || 0) + ' text chats.'
        );
      }
      lastTelemetrySignature = signature;
    } else if (source === 'manual') {
      addLog('health', 'info', 'Manual telemetry refresh completed.');
    }

    // Overall system health & monitoring verification badges
    const monitoringStatus = summary.monitoringStatus || (summary.monitoringAvailable === false ? 'unavailable' : 'live');
    let overallClass = 'status-online';
    let overallLabel = 'System Healthy';
    let clusterLabel = 'All Systems Operational';
    if (totalWorkers > 0 && healthyWorkers === 0) {
      overallClass = 'status-offline';
      overallLabel = 'System Offline';
      clusterLabel = 'All Nodes Unreachable';
    } else if (offlineWorkers > 0 || degradedWorkers > 0 || Number(summary.errorWorkers || 0) > 0) {
      overallClass = 'status-degraded';
      overallLabel = 'Partial Degradation';
      clusterLabel = offlineWorkers + ' offline · ' + degradedWorkers + ' degraded';
    }

    if (els.monitoringStatusBadge && els.monitoringStatusText) {
      if (monitoringStatus === 'unavailable') {
        els.monitoringStatusBadge.className = 'status-chip status-offline';
        els.monitoringStatusText.textContent = 'Monitoring Unavailable';
      } else if (monitoringStatus === 'partial') {
        els.monitoringStatusBadge.className = 'status-chip status-degraded';
        const unavailCnt = Number(summary.unavailableWorkers || 0);
        const staleCnt = Number(summary.staleWorkers || 0);
        els.monitoringStatusText.textContent =
          'Partial Monitoring (' + unavailCnt + ' offline · ' + staleCnt + ' stale)';
      } else {
        els.monitoringStatusBadge.className = 'status-chip status-online';
        els.monitoringStatusText.textContent = 'Live Monitoring Verified';
      }
    }

    if (els.systemHealthBadge && els.systemHealthText) {
      els.systemHealthBadge.className = 'status-chip ' + overallClass;
      els.systemHealthText.textContent = overallLabel;
    }
    if (els.mobileHealthChip) {
      els.mobileHealthChip.className = 'status-chip ' + overallClass;
      const spans = els.mobileHealthChip.querySelectorAll('span');
      if (spans[1]) spans[1].textContent = overallClass === 'status-online' ? 'Healthy' : (overallClass === 'status-degraded' ? 'Degraded' : 'Offline');
    }
    if (els.clusterOperationalBadge && els.clusterOperationalText) {
      els.clusterOperationalBadge.className = 'status-chip ' + overallClass;
      els.clusterOperationalText.textContent = clusterLabel;
    }

    // Top 4 KPI Cards (clearly distinguish verified zero vs unavailable monitoring)
    els.statWorkersStatus.textContent = healthyWorkers + ' / ' + totalWorkers;
    if (els.statWorkersSub) {
      els.statWorkersSub.textContent = onlineWorkers + ' online · ' + offlineWorkers + ' offline';
    }

    els.statOnlineUsers.textContent = monitoringStatus === 'unavailable'
      ? 'Unavailable'
      : String(summary.totalOnlineUsers || 0);
    if (els.statOnlineUsersSub) {
      if (monitoringStatus === 'unavailable') {
        els.statOnlineUsersSub.textContent = 'No reporting workers online';
      } else if (monitoringStatus === 'partial') {
        els.statOnlineUsersSub.textContent =
          (summary.voiceJoinedCount || 0) + ' in voice · ' + (summary.queuedUsersCount || 0) + ' queued (partial)';
      } else {
        els.statOnlineUsersSub.textContent =
          (summary.voiceJoinedCount || 0) + ' in voice · ' + (summary.queuedUsersCount || 0) + ' queued · Live';
      }
    }

    const capPct = Math.min(100, Number(summary.utilizationPct || 0));
    els.statCapacity.textContent = monitoringStatus === 'unavailable' ? '—' : (capPct + '%');
    if (els.statCapacitySub) {
      els.statCapacitySub.textContent = monitoringStatus === 'unavailable'
        ? 'Worker capacity unavailable'
        : ((summary.totalOnlineUsers || 0) + ' / ' + (summary.totalCapacity || 0) + ' connections');
    }

    const totalPublicSpaces = 1 + Number(summary.customPublicRoomsCount || 0);
    els.statRooms.textContent = monitoringStatus === 'unavailable' ? '—' : String(totalPublicSpaces);
    if (els.statRoomsSub) {
      els.statRoomsSub.textContent = monitoringStatus === 'unavailable'
        ? 'Monitoring unavailable'
        : ((summary.customPublicRoomsCount || 0) + ' public · ' + (summary.publicRoomCount || 0) + ' lounge');
    }

    // Cluster Health Bars
    const availPct = totalWorkers > 0 ? Math.min(100, Math.round((healthyWorkers / totalWorkers) * 100)) : 0;
    if (els.healthAvailabilityLabel) {
      els.healthAvailabilityLabel.textContent = healthyWorkers + ' of ' + totalWorkers + ' online';
      els.healthAvailabilityLabel.className =
        'health-metric-val tnum' + (overallClass === 'status-degraded' ? ' degraded' : (overallClass === 'status-offline' ? ' offline' : ''));
    }
    if (els.healthAvailabilityBar) {
      els.healthAvailabilityBar.style.width = availPct + '%';
      els.healthAvailabilityBar.className =
        'progress-fill' + (overallClass === 'status-degraded' ? ' degraded' : (overallClass === 'status-offline' ? ' offline' : ''));
    }
    if (els.healthCapacityLabel) {
      els.healthCapacityLabel.textContent =
        (summary.totalOnlineUsers || 0) + ' / ' + (summary.totalCapacity || 0) + ' active (' + capPct + '%)';
    }
    if (els.healthCapacityBar) {
      els.healthCapacityBar.style.width = capPct + '%';
    }
    if (els.healthClusterMode) {
      els.healthClusterMode.textContent = summary.clusterActive ? 'Multi-Worker Cluster' : 'Single Primary Node';
    }

    // Placement summary counts
    if (els.statLobbyUsers) els.statLobbyUsers.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.lobbyUsersCount || 0);
    if (els.statQueuedUsers) els.statQueuedUsers.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.queuedUsersCount || 0);
    if (els.statRandomSessions) els.statRandomSessions.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.activeRandomSessions || 0);
    if (els.statRandomUsers) els.statRandomUsers.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.randomSessionUsersCount || 0);
    if (els.statVoiceUsers) els.statVoiceUsers.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.voiceJoinedCount || 0);
    if (els.statTextChats) els.statTextChats.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.activeTextConversations || 0);
    if (els.statTotalRequests) els.statTotalRequests.textContent = String(summary.totalRequestsHandled || 0);
    if (els.statTotalErrors) {
      els.statTotalErrors.textContent =
        Number(summary.totalErrors || 0) + ' / ' + Number(summary.totalFailedConnections || 0);
    }

    if (els.statPublicLoungeUsers) els.statPublicLoungeUsers.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.publicRoomCount || 0);
    if (els.statPublicCustomSummary) els.statPublicCustomSummary.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.customPublicRoomsCount || 0);
    if (els.statPublicCustomUsersSub) {
      const pubUsers = Number(summary.customPublicUsersCount || 0);
      els.statPublicCustomUsersSub.textContent = monitoringStatus === 'unavailable'
        ? 'Monitoring unavailable'
        : (pubUsers + ' active member' + (pubUsers === 1 ? '' : 's'));
    }
    if (els.statPrivateRoomsSummary) els.statPrivateRoomsSummary.textContent = monitoringStatus === 'unavailable' ? '—' : String(summary.customPrivateRoomsCount || 0);
    if (els.statPrivateUsersSub) {
      const privUsers = Number(summary.customPrivateUsersCount || 0);
      els.statPrivateUsersSub.textContent = monitoringStatus === 'unavailable'
        ? 'Monitoring unavailable'
        : (privUsers + ' member' + (privUsers === 1 ? '' : 's') + ' · Details hidden');
    }

    if (els.lastScanText) {
      const updatedTs = summary.lastUpdatedAt || lastLiveTelemetryAt || Date.now();
      const probeText = summary.lastHealthScanAt ? ' · Probe ' + formatRelativeTime(summary.lastHealthScanAt) : '';
      els.lastScanText.textContent = 'Updated ' + formatTimestamp(updatedTs) + probeText;
    }

    renderOverviewWorkers(workers);
    renderPublicSpaces(summary, activePublicRooms);
    renderWorkersManagement(payload);
    renderAnalyticsView(payload);
    renderSettingsView(payload);
  }

  async function refreshWorkers(manual) {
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
      addLog('system', 'warn', 'Admin session expired or unauthorized (401).');
      await checkStatus();
      return;
    }
    if (!res.ok) {
      const msg = (res.data && res.data.error) || 'Failed to load Worker status.';
      showBoxError(els.actionFeedback, msg);
      addLog('workers', 'error', msg);
      return;
    }
    showBoxError(els.actionFeedback, '');
    renderDashboard(res.data, manual ? 'manual' : 'poll');
  }

  async function runHealthCheck(triggerBtn) {
    if (!adminToken) return;
    const btns = [els.healthCheckBtn, els.workersViewHealthBtn, els.settingsHealthBtn].filter(Boolean);
    btns.forEach((b) => { b.disabled = true; });
    const btnTextEl = triggerBtn ? (triggerBtn.querySelector('span') || triggerBtn) : null;
    const origText = btnTextEl ? btnTextEl.textContent : '';
    if (btnTextEl) btnTextEl.textContent = 'Checking Health...';

    try {
      const res = await apiFetch('/api/discussion/workers/health-check', { method: 'POST', body: {} });
      if (res.status === 401) {
        await checkStatus();
        return;
      }
      if (!res.ok) {
        const errMsg = (res.data && res.data.error) || 'Health check failed.';
        showBoxError(els.actionFeedback, errMsg);
        addLog('health', 'error', errMsg);
        return;
      }
      showBoxError(els.actionFeedback, '');
      const s = (res.data && res.data.summary) || {};
      addLog(
        'health',
        (s.offlineWorkers || 0) > 0 ? 'warn' : 'ok',
        'Health check complete: ' + (s.onlineWorkers || 0) + ' online, ' + (s.degradedWorkers || 0) + ' degraded, ' + (s.offlineWorkers || 0) + ' offline.'
      );
      renderDashboard(res.data, 'health');
    } finally {
      btns.forEach((b) => { b.disabled = false; });
      if (btnTextEl && origText) btnTextEl.textContent = origText;
    }
  }

  function startDashboard() {
    els.authSection.style.display = 'none';
    els.dashboardSection.style.display = 'flex';
    if (els.secretWarningBanner) {
      els.secretWarningBanner.style.display = 'none';
    }
    switchView(currentView || 'overview');
    addLog('system', 'ok', 'Signed in to AfriWidget Discussion Admin Control Plane.');
    refreshWorkers(false);
    connectAdminStream();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (autoRefreshEnabled && adminToken && !wsAuthenticated) {
        refreshWorkers(false);
      }
    }, 10000);
  }

  async function handleRemoveWorker(w) {
    showBoxError(els.actionFeedback, '');
    pendingDeleteWorkerId = null;
    const res = await apiFetch('/api/discussion/workers/' + encodeURIComponent(w.id), {
      method: 'DELETE'
    });
    if (res.status === 401) {
      await checkStatus();
      return;
    }
    if (!res.ok) {
      const errMsg = (res.data && res.data.error) || 'Unable to remove Worker.';
      showBoxError(els.actionFeedback, errMsg);
      addLog('workers', 'error', 'Failed to remove "' + (w.label || w.id) + '": ' + errMsg);
      return;
    }
    addLog('workers', 'warn', 'Removed Worker node "' + (w.label || w.id) + '" (' + w.id + ').');
    renderDashboard(res.data);
  }

  async function checkStatus() {
    const res = await apiFetch('/api/discussion/admin/status');
    if (!res.ok) {
      showAuthScreen('login', 'env');
      showBoxError(els.loginError, (res.data && res.data.error) || 'Discussion admin backend unavailable.');
      return;
    }
    lastAdminStatus = res.data;
    if (!res.data.adminConfigured) {
      showAuthScreen('setup', 'none');
    } else if (!adminToken) {
      showAuthScreen('login', res.data.authSource);
    } else {
      startDashboard();
    }
  }

  // ==================== EVENT LISTENERS ====================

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
      await checkStatus();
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
      const targetUrl = String(els.workerUrlInput.value || '').trim();
      const targetLabel = String(els.workerLabelInput.value || '').trim();
      const targetMaxConn = Number(els.workerMaxConnInput.value || 250);

      els.addWorkerBtn.disabled = true;
      els.addWorkerBtn.textContent = editingWorker ? 'Updating & Verifying...' : 'Verifying & Connecting...';

      try {
        if (editingWorker) {
          const prev = editingWorker;
          if (
            targetUrl === prev.url &&
            targetLabel === (prev.label || '') &&
            targetMaxConn === Number(prev.maxConnections || 250)
          ) {
            closeWorkerModal();
            return;
          }

          const delRes = await apiFetch('/api/discussion/workers/' + encodeURIComponent(prev.id), {
            method: 'DELETE'
          });
          if (delRes.status === 401) {
            closeWorkerModal();
            await checkStatus();
            return;
          }
          if (!delRes.ok) {
            showBoxError(els.addWorkerFeedback, (delRes.data && delRes.data.error) || 'Failed to update existing worker.');
            return;
          }

          const addRes = await apiFetch('/api/discussion/workers', {
            method: 'POST',
            body: { url: targetUrl, label: targetLabel, maxConnections: targetMaxConn }
          });

          if (!addRes.ok) {
            // Attempt automatic rollback to previous worker config
            await apiFetch('/api/discussion/workers', {
              method: 'POST',
              body: {
                url: prev.url,
                label: prev.label || '',
                maxConnections: Number(prev.maxConnections || 250)
              }
            }).catch(() => {});
            const errMsg = (addRes.data && addRes.data.error) || 'Updated endpoint failed verification; restored previous node.';
            showBoxError(els.addWorkerFeedback, errMsg);
            addLog('workers', 'error', 'Worker update failed for "' + (prev.label || prev.id) + '": ' + errMsg);
            await refreshWorkers(false);
            return;
          }

          addLog('workers', 'ok', 'Updated Worker node "' + (targetLabel || targetUrl) + '" (max ' + targetMaxConn + ' connections).');
          renderDashboard(addRes.data);
          closeWorkerModal();
          showBoxError(els.actionFeedback, 'Worker node updated and re-verified.', 'success');
          return;
        }

        const res = await apiFetch('/api/discussion/workers', {
          method: 'POST',
          body: {
            url: targetUrl,
            label: targetLabel,
            maxConnections: targetMaxConn
          }
        });
        if (res.status === 401) {
          closeWorkerModal();
          await checkStatus();
          return;
        }
        if (!res.ok) {
          const errMsg = (res.data && res.data.error) || 'Worker verification failed.';
          showBoxError(els.addWorkerFeedback, errMsg);
          addLog('workers', 'error', 'Worker registration failed for "' + targetUrl + '": ' + errMsg);
          return;
        }

        addLog('workers', 'ok', 'Registered & verified Worker "' + (targetLabel || targetUrl) + '" (max ' + targetMaxConn + ' connections).');
        renderDashboard(res.data);
        closeWorkerModal();
        showBoxError(els.actionFeedback, 'Worker verified, authenticated, and activated in the live network.', 'success');
      } finally {
        els.addWorkerBtn.disabled = false;
        els.addWorkerBtn.textContent = editingWorker ? 'Save & Re-Verify Worker' : 'Verify & Add Worker';
      }
    });
  }

  // Sidebar & Mobile Drawer
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.getAttribute('data-nav-view'));
    });
  });

  if (els.openSidebarBtn) {
    els.openSidebarBtn.addEventListener('click', () => setMobileDrawerOpen(true));
  }
  if (els.closeSidebarBtn) {
    els.closeSidebarBtn.addEventListener('click', () => setMobileDrawerOpen(false));
  }
  if (els.sidebarBackdrop) {
    els.sidebarBackdrop.addEventListener('click', () => setMobileDrawerOpen(false));
  }

  if (els.manageWorkersNavBtn) {
    els.manageWorkersNavBtn.addEventListener('click', () => switchView('workers'));
  }

  // Modal Triggers
  if (els.openAddWorkerModalBtn) {
    els.openAddWorkerModalBtn.addEventListener('click', () => openWorkerModal('add'));
  }
  if (els.workersViewAddBtn) {
    els.workersViewAddBtn.addEventListener('click', () => openWorkerModal('add'));
  }
  if (els.closeWorkerModalBtn) {
    els.closeWorkerModalBtn.addEventListener('click', closeWorkerModal);
  }
  if (els.cancelWorkerModalBtn) {
    els.cancelWorkerModalBtn.addEventListener('click', closeWorkerModal);
  }
  if (els.workerModalBackdrop) {
    els.workerModalBackdrop.addEventListener('click', (e) => {
      if (e.target === els.workerModalBackdrop) closeWorkerModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeWorkerModal();
      setMobileDrawerOpen(false);
    }
  });

  // Health Checks & Refreshes
  if (els.healthCheckBtn) {
    els.healthCheckBtn.addEventListener('click', () => runHealthCheck(els.healthCheckBtn));
  }
  if (els.workersViewHealthBtn) {
    els.workersViewHealthBtn.addEventListener('click', () => runHealthCheck(els.workersViewHealthBtn));
  }
  if (els.settingsHealthBtn) {
    els.settingsHealthBtn.addEventListener('click', () => runHealthCheck(els.settingsHealthBtn));
  }
  if (els.refreshBtn) {
    els.refreshBtn.addEventListener('click', () => refreshWorkers(true));
  }
  if (els.workersViewRefreshBtn) {
    els.workersViewRefreshBtn.addEventListener('click', () => refreshWorkers(true));
  }

  if (els.autoRefreshToggle) {
    els.autoRefreshToggle.addEventListener('change', () => {
      autoRefreshEnabled = Boolean(els.autoRefreshToggle.checked);
      if (autoRefreshEnabled) {
        addLog('stream', 'info', 'Live telemetry stream resumed.');
        if (adminToken) connectAdminStream();
      } else {
        addLog('stream', 'warn', 'Live telemetry stream paused by operator.');
        closeAdminStream();
        setStreamState('polling', 'Live stream paused');
      }
    });
  }

  // Filters & Search
  if (els.workerSearchInput) {
    els.workerSearchInput.addEventListener('input', () => {
      workerSearchQuery = els.workerSearchInput.value || '';
      if (lastPayload) renderWorkersManagement(lastPayload);
    });
  }

  document.querySelectorAll('[data-worker-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      workerStatusFilter = btn.getAttribute('data-worker-filter') || 'all';
      document.querySelectorAll('[data-worker-filter]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      if (lastPayload) renderWorkersManagement(lastPayload);
    });
  });

  if (els.logSearchInput) {
    els.logSearchInput.addEventListener('input', () => {
      logSearchQuery = els.logSearchInput.value || '';
      renderLogsView();
    });
  }

  document.querySelectorAll('[data-log-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      logCategoryFilter = btn.getAttribute('data-log-filter') || 'all';
      document.querySelectorAll('[data-log-filter]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderLogsView();
    });
  });

  if (els.clearLogsBtn) {
    els.clearLogsBtn.addEventListener('click', () => {
      sessionLogs.length = 0;
      addLog('system', 'info', 'Operational log cleared.');
      renderLogsView();
    });
  }

  if (els.logoutBtn) {
    els.logoutBtn.addEventListener('click', () => {
      setMobileDrawerOpen(false);
      checkStatusForLogout();
    });
  }

  async function checkStatusForLogout() {
    adminToken = '';
    currentView = 'overview';
    pendingDeleteWorkerId = null;
    lastTelemetrySignature = '';
    sessionLogs.length = 0;
    recordedWorkerErrors.clear();
    closeAdminStream();
    showBoxError(els.actionFeedback, '');
    showBoxError(els.loginError, '');
    if (els.loginPassword) els.loginPassword.value = '';
    const res = await apiFetch('/api/discussion/admin/status');
    showAuthScreen('login', (res.data && res.data.authSource) || 'setup');
  }

  checkStatus();
})();
