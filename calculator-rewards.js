(function () {
  'use strict';

  if (window.__afriCalcRewardsLoaded) return;
  window.__afriCalcRewardsLoaded = true;

  var API_BASE = '/api/community';
  var IDENTITY_KEY = 'aw_community_identity_v1';
  var INIT_LOCK_KEY = 'aw_community_init_lock_v1';
  var DAILY_STATE_KEY = 'aw_calc_daily_state_v1';
  var CHANNEL_NAME = 'aw_community_points';
  var LOCALE_PREFIX_RE = /^(?:de|fr|es|pt|sw)\//i;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var state = {
    slug: getCanonicalSlug(),
    totalPoints: 0,
    dailyPoints: 0,
    dailyMax: 20,
    rewardPerCalculator: 2,
    claimedThisCalculator: false,
    dayKey: '',
    resetAt: 0,
    authenticated: false,
    inFlightClaim: false,
    claimLockedUntil: 0,
    resetTimer: null,
    toastTimer: null,
    cookieObserver: null,
    channel: null,
    els: null
  };

  function getCanonicalSlug() {
    var path = '';
    try {
      path = decodeURIComponent(window.location.pathname || '');
    } catch {
      path = window.location.pathname || '';
    }
    path = path.trim().replace(/^\/+|\/+$/g, '').replace(/\.html?$/i, '');
    path = path.replace(/\/index$/i, '');
    path = path.replace(LOCALE_PREFIX_RE, '');
    return path.toLowerCase();
  }

  function safeJsonParse(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function loadStoredIdentity() {
    try {
      var parsed = safeJsonParse(localStorage.getItem(IDENTITY_KEY));
      if (parsed && typeof parsed.playerId === 'string' && typeof parsed.playerKey === 'string' && parsed.playerId && parsed.playerKey) {
        return parsed;
      }
    } catch {
      // Storage may be blocked in strict privacy modes.
    }
    return null;
  }

  function saveStoredIdentity(player) {
    if (!player || !player.playerId) return;
    try {
      var existing = loadStoredIdentity();
      var merged = existing && existing.playerId === player.playerId
        ? Object.assign({}, existing, player, { playerKey: player.playerKey || existing.playerKey })
        : player;
      if (merged.playerId && merged.playerKey) {
        localStorage.setItem(IDENTITY_KEY, JSON.stringify(merged));
      }
    } catch {
      // Ignore storage quota errors.
    }
  }

  function clearStoredIdentity() {
    try {
      localStorage.removeItem(IDENTITY_KEY);
    } catch {
      // Ignore.
    }
  }

  function loadCachedDailyState() {
    try {
      var cached = safeJsonParse(localStorage.getItem(DAILY_STATE_KEY));
      if (cached && typeof cached === 'object') return cached;
    } catch {
      // Ignore.
    }
    return null;
  }

  function broadcastState(payload) {
    var message = Object.assign({
      type: 'daily_points_update',
      playerId: payload.playerId || '',
      totalPoints: state.totalPoints,
      dailyPoints: state.dailyPoints,
      dailyMax: state.dailyMax,
      dayKey: state.dayKey,
      resetAt: state.resetAt,
      claimedSlug: payload.claimedSlug || '',
      claimedThisCalculator: Boolean(payload.claimedThisCalculator),
      updatedAt: Date.now()
    }, payload || {});

    try {
      localStorage.setItem(DAILY_STATE_KEY, JSON.stringify(message));
    } catch {
      // Ignore.
    }
    if (state.channel) {
      try {
        state.channel.postMessage(message);
      } catch {
        // Ignore.
      }
    }
  }

  function applyRemoteState(msg) {
    if (!msg || typeof msg !== 'object') return;
    var identity = loadStoredIdentity();
    if (msg.playerId && identity && identity.playerId && msg.playerId !== identity.playerId) {
      return;
    }
    if (typeof msg.totalPoints === 'number' && Number.isFinite(msg.totalPoints)) {
      state.totalPoints = Math.max(0, Math.round(msg.totalPoints));
    }
    if (typeof msg.dayKey === 'string' && msg.dayKey && (!state.dayKey || msg.dayKey >= state.dayKey)) {
      if (state.dayKey && msg.dayKey > state.dayKey) {
        state.claimedThisCalculator = false;
        state.dailyPoints = 0;
      }
      state.dayKey = msg.dayKey;
    }
    if (typeof msg.dailyPoints === 'number' && Number.isFinite(msg.dailyPoints)) {
      if (!msg.dayKey || !state.dayKey || msg.dayKey === state.dayKey) {
        state.dailyPoints = Math.max(0, Math.min(state.dailyMax, Math.round(msg.dailyPoints)));
      }
    }
    if (typeof msg.dailyMax === 'number' && msg.dailyMax > 0) {
      state.dailyMax = Math.round(msg.dailyMax);
    }
    if (typeof msg.resetAt === 'number' && msg.resetAt > 0) {
      state.resetAt = msg.resetAt;
      scheduleMidnightRefresh();
    }
    if (msg.claimedSlug && msg.claimedSlug === state.slug && (!msg.dayKey || !state.dayKey || msg.dayKey === state.dayKey)) {
      state.claimedThisCalculator = true;
    }
    if (Array.isArray(msg.claimedSlugs) && msg.claimedSlugs.indexOf(state.slug) !== -1 && (!msg.dayKey || !state.dayKey || msg.dayKey === state.dayKey)) {
      state.claimedThisCalculator = true;
    }
    if (identity) {
      state.authenticated = true;
    }
    renderBadge();
  }

  function hydrateInitialPreview() {
    var identity = loadStoredIdentity();
    if (identity) {
      state.authenticated = true;
      if (typeof identity.totalPoints === 'number' && Number.isFinite(identity.totalPoints)) {
        state.totalPoints = Math.max(0, Math.round(identity.totalPoints));
      }
    }
    var cached = loadCachedDailyState();
    if (cached && (!cached.playerId || !identity || cached.playerId === identity.playerId)) {
      if (cached.resetAt && Date.now() < Number(cached.resetAt)) {
        if (typeof cached.dailyPoints === 'number' && Number.isFinite(cached.dailyPoints)) {
          state.dailyPoints = Math.max(0, Math.min(state.dailyMax, Math.round(cached.dailyPoints)));
        }
        if (typeof cached.dailyMax === 'number' && cached.dailyMax > 0) {
          state.dailyMax = Math.round(cached.dailyMax);
        }
        if (typeof cached.dayKey === 'string') state.dayKey = cached.dayKey;
        state.resetAt = Number(cached.resetAt);
        if (cached.claimedSlug === state.slug) {
          state.claimedThisCalculator = true;
        }
      }
    }
  }

  function formatNumber(n) {
    try {
      return Number(n || 0).toLocaleString();
    } catch {
      return String(Math.round(Number(n || 0)));
    }
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function createSvgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    var keys = Object.keys(attrs || {});
    for (var i = 0; i < keys.length; i++) {
      el.setAttribute(keys[i], String(attrs[keys[i]]));
    }
    return el;
  }

  function injectStyles() {
    if (document.getElementById('awCalcRewardsStyles')) return;
    var style = document.createElement('style');
    style.id = 'awCalcRewardsStyles';
    style.textContent = [
      '.aw-calc-rewards-wrap{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:9900;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;transition:bottom .2s ease;}',
      '.aw-calc-rewards-wrap.aw-shifted-up{bottom:calc(96px + env(safe-area-inset-bottom,0px));}',
      '.aw-calc-points-badge{pointer-events:auto;position:relative;display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:8px 13px 10px 11px;border-radius:999px;background:#FFFFFF;color:#111111;border:1.5px solid #111111;box-shadow:0 6px 20px rgba(17,17,17,0.14);text-decoration:none;font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px;font-weight:700;line-height:1;letter-spacing:-0.01em;overflow:hidden;white-space:nowrap;transition:transform .16s ease,box-shadow .16s ease,background-color .16s ease;-webkit-tap-highlight-color:transparent;}',
      '.aw-calc-points-badge:hover{transform:translateY(-1px);box-shadow:0 8px 24px rgba(17,17,17,0.18);background:#FFFDF0;}',
      '.aw-calc-points-badge:focus-visible{outline:2px solid #111111;outline-offset:2px;box-shadow:0 0 0 4px #FFD500;}',
      '.aw-calc-points-badge.aw-pulse{transform:scale(1.04);box-shadow:0 8px 26px rgba(17,17,17,0.22);background:#FFF9D6;}',
      '.aw-calc-badge-icon{width:20px;height:20px;border-radius:999px;background:#FFD500;color:#111111;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;}',
      '.aw-calc-badge-total{color:#111111;font-variant-numeric:tabular-nums;}',
      '.aw-calc-badge-sep{color:#94A3B8;font-weight:600;}',
      '.aw-calc-badge-daily{color:#334155;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;}',
      '.aw-calc-badge-daily.aw-complete{color:#111111;}',
      '.aw-calc-badge-check{width:15px;height:15px;border-radius:999px;background:#111111;color:#FFD500;display:none;align-items:center;justify-content:center;flex-shrink:0;}',
      '.aw-calc-points-badge.aw-claimed .aw-calc-badge-check{display:inline-flex;}',
      '.aw-calc-badge-track{position:absolute;left:0;right:0;bottom:0;height:3px;background:#E2E8F0;pointer-events:none;}',
      '.aw-calc-badge-fill{height:100%;width:0%;background:#FFD500;transition:width .28s ease;}',
      '.aw-calc-points-toast{pointer-events:none;background:#111111;color:#FFFFFF;border:1px solid #111111;border-radius:10px;padding:7px 11px;font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;font-weight:600;line-height:1.25;box-shadow:0 8px 20px rgba(17,17,17,0.2);opacity:0;transform:translateY(6px);transition:opacity .18s ease,transform .18s ease;max-width:260px;text-align:right;}',
      '.aw-calc-points-toast.aw-show{opacity:1;transform:translateY(0);}',
      '.aw-calc-points-toast-accent{color:#FFD500;font-weight:800;}',
      '@media (max-width:640px){.aw-calc-rewards-wrap{right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));}.aw-calc-rewards-wrap.aw-shifted-up{bottom:calc(112px + env(safe-area-inset-bottom,0px));}.aw-calc-points-badge{padding:8px 11px 10px 10px;font-size:12px;gap:6px;}.aw-calc-badge-daily{font-size:11px;}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function buildBadge() {
    if (document.getElementById('awCalcPointsBadge')) return;
    if (!document.body) return;

    injectStyles();

    var wrap = document.createElement('div');
    wrap.id = 'awCalcRewardsWrap';
    wrap.className = 'aw-calc-rewards-wrap';

    var toast = document.createElement('div');
    toast.id = 'awCalcPointsToast';
    toast.className = 'aw-calc-points-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    var badge = document.createElement('a');
    badge.id = 'awCalcPointsBadge';
    badge.className = 'aw-calc-points-badge';
    badge.href = '/community/?view=profile';

    var iconWrap = document.createElement('span');
    iconWrap.className = 'aw-calc-badge-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    var starSvg = createSvgEl('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: '#111111' });
    starSvg.appendChild(createSvgEl('path', {
      d: 'M12 2.4l2.92 5.91 6.53.95-4.72 4.6 1.11 6.5L12 17.29l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z'
    }));
    iconWrap.appendChild(starSvg);

    var totalEl = document.createElement('span');
    totalEl.className = 'aw-calc-badge-total';
    totalEl.textContent = '0 pts';

    var sepEl = document.createElement('span');
    sepEl.className = 'aw-calc-badge-sep';
    sepEl.setAttribute('aria-hidden', 'true');
    sepEl.textContent = '\u00B7';

    var dailyEl = document.createElement('span');
    dailyEl.className = 'aw-calc-badge-daily';
    dailyEl.textContent = '0/20';

    var checkWrap = document.createElement('span');
    checkWrap.className = 'aw-calc-badge-check';
    checkWrap.setAttribute('aria-hidden', 'true');
    var checkSvg = createSvgEl('svg', { width: 10, height: 10, viewBox: '0 0 24 24', fill: 'none', stroke: '#FFD500', 'stroke-width': 3.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    checkSvg.appendChild(createSvgEl('path', { d: 'M20 6L9 17l-5-5' }));
    checkWrap.appendChild(checkSvg);

    var track = document.createElement('span');
    track.className = 'aw-calc-badge-track';
    track.setAttribute('aria-hidden', 'true');
    var fill = document.createElement('span');
    fill.className = 'aw-calc-badge-fill';
    track.appendChild(fill);

    badge.appendChild(iconWrap);
    badge.appendChild(totalEl);
    badge.appendChild(sepEl);
    badge.appendChild(dailyEl);
    badge.appendChild(checkWrap);
    badge.appendChild(track);

    wrap.appendChild(toast);
    wrap.appendChild(badge);
    document.body.appendChild(wrap);

    state.els = { wrap: wrap, toast: toast, badge: badge, totalEl: totalEl, dailyEl: dailyEl, fill: fill };

    renderBadge();
    syncCookieBannerOffset();
    watchCookieBanner();
  }

  function renderBadge() {
    if (!state.els) return;
    var pct = state.dailyMax > 0 ? Math.min(100, Math.max(0, (state.dailyPoints / state.dailyMax) * 100)) : 0;
    state.els.totalEl.textContent = formatNumber(state.totalPoints) + ' pts';
    state.els.dailyEl.textContent = state.dailyPoints + '/' + state.dailyMax;
    state.els.dailyEl.classList.toggle('aw-complete', state.dailyPoints >= state.dailyMax);
    state.els.badge.classList.toggle('aw-claimed', Boolean(state.claimedThisCalculator));
    state.els.fill.style.width = pct.toFixed(1) + '%';

    var statusText;
    if (state.dailyPoints >= state.dailyMax) {
      statusText = 'Daily limit reached (' + state.dailyPoints + '/' + state.dailyMax + '). Resets 00:00 GMT.';
    } else if (state.claimedThisCalculator) {
      statusText = 'Claimed today (' + state.dailyPoints + '/' + state.dailyMax + '). Resets 00:00 GMT.';
    } else {
      statusText = 'Complete a calculation to earn +' + state.rewardPerCalculator + ' pts (' + state.dailyPoints + '/' + state.dailyMax + ' today).';
    }
    state.els.badge.title = statusText;
    state.els.badge.setAttribute(
      'aria-label',
      'Community Points: ' + formatNumber(state.totalPoints) + ' points, daily calculator progress ' + state.dailyPoints + ' of ' + state.dailyMax + '. ' + statusText + ' View Community Points profile.'
    );
  }

  function pulseBadge() {
    if (!state.els) return;
    state.els.badge.classList.remove('aw-pulse');
    void state.els.badge.offsetWidth;
    state.els.badge.classList.add('aw-pulse');
    setTimeout(function () {
      if (state.els && state.els.badge) {
        state.els.badge.classList.remove('aw-pulse');
      }
    }, 360);
  }

  function showToast(highlightText, bodyText) {
    if (!state.els) return;
    var toast = state.els.toast;
    while (toast.firstChild) toast.removeChild(toast.firstChild);
    if (highlightText) {
      var accent = document.createElement('span');
      accent.className = 'aw-calc-points-toast-accent';
      accent.textContent = highlightText;
      toast.appendChild(accent);
    }
    if (bodyText) {
      toast.appendChild(document.createTextNode(highlightText ? ' ' + bodyText : bodyText));
    }
    toast.classList.add('aw-show');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      if (state.els && state.els.toast) {
        state.els.toast.classList.remove('aw-show');
      }
    }, 3600);
  }

  function syncCookieBannerOffset() {
    if (!state.els || !state.els.wrap) return;
    var banner = document.getElementById('cookieBanner');
    var visible = false;
    if (banner) {
      if (banner.classList.contains('visible')) {
        visible = true;
      } else {
        try {
          var cs = window.getComputedStyle(banner);
          visible = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || 1) > 0 && banner.offsetHeight > 0;
        } catch {
          visible = false;
        }
      }
    }
    state.els.wrap.classList.toggle('aw-shifted-up', visible);
  }

  function watchCookieBanner() {
    if (state.cookieObserver || !document.body || typeof MutationObserver === 'undefined') return;
    state.cookieObserver = new MutationObserver(syncCookieBannerOffset);
    state.cookieObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style']
    });
    window.addEventListener('resize', syncCookieBannerOffset);
  }

  function scheduleMidnightRefresh() {
    if (state.resetTimer) {
      clearTimeout(state.resetTimer);
      state.resetTimer = null;
    }
    if (!state.resetAt || state.resetAt <= 0) return;
    var delay = Math.max(1500, (state.resetAt - Date.now()) + 1500);
    // Avoid exceeding 32-bit signed int max (~24.8 days).
    if (delay > 2147483000) delay = 2147483000;
    state.resetTimer = setTimeout(function () {
      state.claimedThisCalculator = false;
      state.dailyPoints = 0;
      renderBadge();
      fetchDailyStatus();
    }, delay);
  }

  function buildAuthHeaders(identity) {
    var headers = { Accept: 'application/json' };
    if (identity && identity.playerId && identity.playerKey) {
      headers['X-Afri-Player-Id'] = identity.playerId;
      headers['X-Afri-Player-Key'] = identity.playerKey;
    }
    return headers;
  }

  async function initIdentityUnprotected() {
    var existing = loadStoredIdentity();
    if (existing) return existing;

    var res = await fetch(API_BASE + '/player/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}'
    });
    if (!res.ok) return null;
    var data = await res.json();
    if (data && data.player && data.player.playerId && data.player.playerKey) {
      saveStoredIdentity(data.player);
      state.authenticated = true;
      state.totalPoints = Math.max(0, Number(data.player.totalPoints || 0));
      broadcastState({ playerId: data.player.playerId, totalPoints: state.totalPoints });
      return data.player;
    }
    return null;
  }

  async function withLocalStorageInitLock(fn) {
    var token = Date.now() + ':' + Math.random().toString(36).slice(2);
    var deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      var stored = loadStoredIdentity();
      if (stored) return stored;
      var rawLock = null;
      try {
        rawLock = safeJsonParse(localStorage.getItem(INIT_LOCK_KEY));
      } catch {
        return fn();
      }
      var lockActive = rawLock && rawLock.expiresAt && Number(rawLock.expiresAt) > Date.now();
      if (!lockActive) {
        try {
          localStorage.setItem(INIT_LOCK_KEY, JSON.stringify({ token: token, expiresAt: Date.now() + 4000 }));
        } catch {
          return fn();
        }
        await sleep(30 + Math.floor(Math.random() * 40));
        var check = safeJsonParse(localStorage.getItem(INIT_LOCK_KEY));
        if (check && check.token === token) {
          try {
            return await fn();
          } finally {
            try {
              var cur = safeJsonParse(localStorage.getItem(INIT_LOCK_KEY));
              if (cur && cur.token === token) localStorage.removeItem(INIT_LOCK_KEY);
            } catch {
              // Ignore.
            }
          }
        }
      }
      await sleep(120);
    }
    return loadStoredIdentity() || fn();
  }

  var initPromise = null;
  async function ensurePlayerIdentity(forceFresh) {
    if (forceFresh) {
      clearStoredIdentity();
    } else {
      var stored = loadStoredIdentity();
      if (stored) return stored;
    }

    if (initPromise) return initPromise;

    initPromise = (async function () {
      try {
        if (navigator && navigator.locks && typeof navigator.locks.request === 'function') {
          return await navigator.locks.request('aw_community_identity_init', async function () {
            if (!forceFresh) {
              var recheck = loadStoredIdentity();
              if (recheck) return recheck;
            }
            return initIdentityUnprotected();
          });
        }
        return await withLocalStorageInitLock(initIdentityUnprotected);
      } catch {
        return null;
      } finally {
        initPromise = null;
      }
    })();

    return initPromise;
  }

  function applyServerPayload(data) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.dailyMax === 'number' && data.dailyMax > 0) {
      state.dailyMax = Math.round(data.dailyMax);
    }
    if (typeof data.rewardPerCalculator === 'number' && data.rewardPerCalculator > 0) {
      state.rewardPerCalculator = Math.round(data.rewardPerCalculator);
    }
    if (typeof data.dailyPoints === 'number' && Number.isFinite(data.dailyPoints)) {
      state.dailyPoints = Math.max(0, Math.min(state.dailyMax, Math.round(data.dailyPoints)));
    }
    if (typeof data.dayKey === 'string') {
      state.dayKey = data.dayKey;
    }
    if (typeof data.resetAt === 'number' && data.resetAt > 0) {
      state.resetAt = data.resetAt;
      scheduleMidnightRefresh();
    }
    if (typeof data.claimedThisCalculator === 'boolean') {
      state.claimedThisCalculator = data.claimedThisCalculator;
    }
    if (data.player && typeof data.player === 'object') {
      state.authenticated = true;
      if (typeof data.player.totalPoints === 'number' && Number.isFinite(data.player.totalPoints)) {
        state.totalPoints = Math.max(0, Math.round(data.player.totalPoints));
      }
      saveStoredIdentity(data.player);
    } else if (data.authenticated === false) {
      state.authenticated = false;
    }
    renderBadge();
  }

  async function fetchDailyStatus() {
    if (!state.slug) return;
    var identity = loadStoredIdentity();
    var url = API_BASE + '/calculators/daily-status?slug=' + encodeURIComponent(state.slug);
    try {
      var res = await fetch(url, {
        method: 'GET',
        headers: buildAuthHeaders(identity),
        cache: 'no-store'
      });
      if (!res.ok) return;
      var data = await res.json();
      if (identity && data && data.authenticated === false) {
        // Stored credentials are no longer valid; let user re-init on next calculation.
        clearStoredIdentity();
        state.authenticated = false;
        state.totalPoints = 0;
      }
      applyServerPayload(data);
      if (data && data.authenticated && data.player) {
        broadcastState({
          playerId: data.player.playerId,
          claimedSlug: data.claimedThisCalculator ? state.slug : '',
          claimedSlugs: Array.isArray(data.claimedSlugs) ? data.claimedSlugs : undefined
        });
      }
    } catch {
      // Non-fatal; keep existing UI visible.
    }
  }

  function makeResultSignature(detail) {
    var base = (detail && detail.toolSlug) ? String(detail.toolSlug) : state.slug;
    return (base + ':' + Date.now().toString(36) + ':' + Math.random().toString(36).slice(2, 8)).slice(0, 120);
  }

  async function claimRewardForCalculation(detail) {
    if (!state.slug) return;
    var now = Date.now();
    if (state.inFlightClaim || now < state.claimLockedUntil) return;
    if (state.claimedThisCalculator && state.resetAt > now) return;
    if (state.dailyPoints >= state.dailyMax && state.resetAt > now) return;

    state.inFlightClaim = true;
    state.claimLockedUntil = now + 2000;

    try {
      var identity = await ensurePlayerIdentity(false);
      if (!identity) return;

      var attemptClaim = async function (activeIdentity) {
        var headers = buildAuthHeaders(activeIdentity);
        headers['Content-Type'] = 'application/json';
        return fetch(API_BASE + '/calculators/claim', {
          method: 'POST',
          headers: headers,
          body: JSON.stringify({
            calculatorSlug: state.slug,
            resultSignature: makeResultSignature(detail)
          })
        });
      };

      var res = await attemptClaim(identity);
      if (res.status === 401) {
        var fresh = await ensurePlayerIdentity(true);
        if (!fresh) return;
        identity = fresh;
        res = await attemptClaim(fresh);
      }

      if (!res.ok) return;
      var data = await res.json();
      applyServerPayload(data);

      broadcastState({
        playerId: (data.player && data.player.playerId) || identity.playerId,
        claimedSlug: data.claimedThisCalculator ? state.slug : ''
      });

      if (data.rewarded) {
        pulseBadge();
        showToast(
          '+' + (data.pointsAwarded || state.rewardPerCalculator) + ' pts',
          '\u00B7 ' + data.dailyPoints + '/' + data.dailyMax + ' today'
        );
      } else if (data.reason === 'daily_cap_reached' && state.dailyPoints >= state.dailyMax) {
        showToast(state.dailyPoints + '/' + state.dailyMax, 'Daily calculator limit reached');
      }
    } catch {
      // Never break the calculator experience if network is down.
    } finally {
      state.inFlightClaim = false;
    }
  }

  function setupCrossTabSync() {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        state.channel = new BroadcastChannel(CHANNEL_NAME);
        state.channel.addEventListener('message', function (event) {
          applyRemoteState(event.data);
        });
      } catch {
        state.channel = null;
      }
    }

    window.addEventListener('storage', function (event) {
      if (event.key === DAILY_STATE_KEY && event.newValue) {
        applyRemoteState(safeJsonParse(event.newValue));
      } else if (event.key === IDENTITY_KEY) {
        var id = loadStoredIdentity();
        if (id && typeof id.totalPoints === 'number' && Number.isFinite(id.totalPoints)) {
          state.authenticated = true;
          state.totalPoints = Math.max(0, Math.round(id.totalPoints));
          renderBadge();
        } else if (!id) {
          state.authenticated = false;
          state.totalPoints = 0;
          state.dailyPoints = 0;
          state.claimedThisCalculator = false;
          renderBadge();
        }
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        fetchDailyStatus();
      }
    });

    window.addEventListener('pageshow', function (event) {
      if (event.persisted) {
        fetchDailyStatus();
      }
    });
  }

  function init() {
    if (!state.slug) return;
    hydrateInitialPreview();
    buildBadge();
    setupCrossTabSync();

    window.addEventListener('afriwidget:calculation_completed', function (event) {
      claimRewardForCalculation(event && event.detail ? event.detail : null);
    });

    // Public hook for inspecting current badge state without touching internals.
    window.afriCalcRewards = {
      refresh: fetchDailyStatus
    };

    fetchDailyStatus();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
