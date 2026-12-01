(function () {
  'use strict';

  let adminToken = '';
  let pollTimer = null;
  let autoRefreshEnabled = true;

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

    statOnlineUsers: document.getElementById('statOnlineUsers'),
    statWorkersStatus: document.getElementById('statWorkersStatus'),
    statCapacity: document.getElementById('statCapacity'),
    statRooms: document.getElementById('statRooms'),

    addWorkerForm: document.getElementById('addWorkerForm'),
    workerUrlInput: document.getElementById('workerUrlInput'),
    workerLabelInput: document.getElementById('workerLabelInput'),
    workerMaxConnInput: document.getElementById('workerMaxConnInput'),
    addWorkerBtn: document.getElementById('addWorkerBtn'),
    addWorkerFeedback: document.getElementById('addWorkerFeedback'),

    workersCountBadge: document.getElementById('workersCountBadge'),
    workersListContainer: document.getElementById('workersListContainer'),
    actionFeedback: document.getElementById('actionFeedback')
  };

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

  function showAuthScreen(mode, authSource) {
    adminToken = '';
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

  function renderDashboard(payload) {
    const summary = (payload && payload.summary) || {};
    const workers = Array.isArray(payload && payload.workers) ? payload.workers : [];

    els.statOnlineUsers.textContent = String(summary.totalOnlineUsers || 0);
    els.statWorkersStatus.textContent =
      String((summary.onlineWorkers || 0) + (summary.degradedWorkers || 0)) + ' / ' + String(summary.totalWorkers || 0);
    els.statCapacity.textContent =
      String(summary.utilizationPct || 0) + '% (' + String(summary.totalOnlineUsers || 0) + '/' + String(summary.totalCapacity || 0) + ')';
    els.statRooms.textContent =
      String(summary.customPublicRoomsCount || 0) + ' rooms · ' + String(summary.publicRoomCount || 0) + ' lounge';

    if (els.lastScanText) {
      els.lastScanText.textContent = summary.lastHealthScanAt
        ? 'Last health probe: ' + formatRelativeTime(summary.lastHealthScanAt)
        : 'Real-time heartbeat sync active';
    }

    els.workersCountBadge.textContent = String(workers.length) + ' node' + (workers.length === 1 ? '' : 's');
    els.workersListContainer.innerHTML = '';

    if (workers.length === 0) {
      els.workersListContainer.appendChild(
        createEl('div', 'empty-state', 'No Worker nodes registered yet.')
      );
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

      const mRooms = createEl('div', 'metric-box');
      mRooms.appendChild(createEl('div', 'metric-label', 'Rooms & Queue'));
      mRooms.appendChild(createEl('div', 'metric-val', (w.roomsCount || 0) + ' custom · ' + (w.queueLength || 0) + ' queued'));
      metrics.appendChild(mRooms);

      const mLatency = createEl('div', 'metric-box');
      mLatency.appendChild(createEl('div', 'metric-label', 'Latency'));
      mLatency.appendChild(createEl('div', 'metric-val', w.latencyMs ? w.latencyMs + ' ms' : '—'));
      metrics.appendChild(mLatency);

      const mSeen = createEl('div', 'metric-box');
      mSeen.appendChild(createEl('div', 'metric-label', 'Last Seen'));
      mSeen.appendChild(createEl('div', 'metric-val', formatRelativeTime(w.lastHeartbeatAt || w.lastCheckedAt)));
      metrics.appendChild(mSeen);

      card.appendChild(metrics);

      if (w.lastError) {
        const errBox = createEl(
          'div',
          'worker-error-box',
          'Error (' + (w.consecutiveErrors || 1) + ' failed probe' + ((w.consecutiveErrors || 1) === 1 ? '' : 's') + '): ' + w.lastError
        );
        card.appendChild(errBox);
      }

      els.workersListContainer.appendChild(card);
    }
  }

  async function refreshWorkers() {
    if (!adminToken) return;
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

  function startDashboard(clusterSecretConfigured) {
    els.authSection.style.display = 'none';
    els.dashboardSection.style.display = 'block';
    if (els.secretWarningBanner) {
      els.secretWarningBanner.style.display = clusterSecretConfigured ? 'none' : 'block';
    }
    refreshWorkers();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (autoRefreshEnabled && adminToken) {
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
      startDashboard(Boolean(res.data.clusterSecretConfigured));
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
      const statusRes = await apiFetch('/api/discussion/admin/status');
      startDashboard(Boolean(statusRes.data && statusRes.data.clusterSecretConfigured));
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
      const statusRes = await apiFetch('/api/discussion/admin/status');
      startDashboard(Boolean(statusRes.data && statusRes.data.clusterSecretConfigured));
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
    });
  }

  if (els.logoutBtn) {
    els.logoutBtn.addEventListener('click', () => {
      checkStatusForLogout();
    });
  }

  async function checkStatusForLogout() {
    adminToken = '';
    const res = await apiFetch('/api/discussion/admin/status');
    showAuthScreen('login', (res.data && res.data.authSource) || 'setup');
  }

  checkStatus();
})();
