(function () {
  'use strict';

  const STORAGE_KEY = 'aw_community_identity_v1';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const els = {
    onlineCountText: document.getElementById('onlineCountText'),
    headerPointsBtn: document.getElementById('headerPointsBtn'),
    headerPointsVal: document.getElementById('headerPointsVal'),
    menuToggleBtn: document.getElementById('menuToggleBtn'),
    headerDrawer: document.getElementById('headerDrawer'),
    globalToast: document.getElementById('globalToast'),
    globalToastText: document.getElementById('globalToastText'),
    globalToastClose: document.getElementById('globalToastClose'),

    // Home
    barDisplayName: document.getElementById('barDisplayName'),
    barTotalPoints: document.getElementById('barTotalPoints'),
    statTotalPoints: document.getElementById('statTotalPoints'),
    statActiveMembers: document.getElementById('statActiveMembers'),
    statPublishedQuizzes: document.getElementById('statPublishedQuizzes'),
    homeQuizzesList: document.getElementById('homeQuizzesList'),
    heroPostQuizBtn: document.getElementById('heroPostQuizBtn'),
    viewAllQuizzesBtn: document.getElementById('viewAllQuizzesBtn'),

    // Browse Quizzes
    quizSearchInput: document.getElementById('quizSearchInput'),
    quizCategoryFilter: document.getElementById('quizCategoryFilter'),
    quizSortSelect: document.getElementById('quizSortSelect'),
    allQuizzesList: document.getElementById('allQuizzesList'),

    // Post Quiz
    postQuizForm: document.getElementById('postQuizForm'),
    quizTitleInput: document.getElementById('quizTitleInput'),
    quizDescInput: document.getElementById('quizDescInput'),
    quizCategorySelect: document.getElementById('quizCategorySelect'),
    questionBuilderList: document.getElementById('questionBuilderList'),
    addQuestionBtn: document.getElementById('addQuestionBtn'),
    quizPointsInput: document.getElementById('quizPointsInput'),
    quizExpirySelect: document.getElementById('quizExpirySelect'),
    previewQuizBtn: document.getElementById('previewQuizBtn'),
    publishQuizBtn: document.getElementById('publishQuizBtn'),
    postQuizError: document.getElementById('postQuizError'),
    postQuizErrorText: document.getElementById('postQuizErrorText'),

    // Published Quiz
    quizBackBtn: document.getElementById('quizBackBtn'),
    publishedQuizContainer: document.getElementById('publishedQuizContainer'),

    // Leaderboard
    refreshLeaderboardBtn: document.getElementById('refreshLeaderboardBtn'),
    myRankText: document.getElementById('myRankText'),
    leaderboardBody: document.getElementById('leaderboardBody'),

    // Activity
    actTotalPoints: document.getElementById('actTotalPoints'),
    actQuizzesAnswered: document.getElementById('actQuizzesAnswered'),
    actQuizzesPublished: document.getElementById('actQuizzesPublished'),
    activityAnsweredList: document.getElementById('activityAnsweredList'),
    activityPublishedList: document.getElementById('activityPublishedList'),

    // Profile
    profilePlayerId: document.getElementById('profilePlayerId'),
    profilePoints: document.getElementById('profilePoints'),
    profileNameForm: document.getElementById('profileNameForm'),
    profileNameInput: document.getElementById('profileNameInput'),
    generateRecoveryBtn: document.getElementById('generateRecoveryBtn'),
    recoveryCodeContainer: document.getElementById('recoveryCodeContainer'),
    recoveryCodeValue: document.getElementById('recoveryCodeValue'),
    copyRecoveryBtn: document.getElementById('copyRecoveryBtn'),
    recoverIdentityForm: document.getElementById('recoverIdentityForm'),
    recoverCodeInput: document.getElementById('recoverCodeInput'),

    // Preview Modal
    previewModal: document.getElementById('previewModal'),
    previewModalBody: document.getElementById('previewModalBody'),
    closePreviewBtn: document.getElementById('closePreviewBtn')
  };

  const DEFAULT_CATEGORIES = [
    'General Knowledge',
    'Mathematics',
    'Science',
    'Technology',
    'History & Geography',
    'Business & Finance',
    'Health & Wellness',
    'Language & Literature',
    'Current Affairs'
  ];

  let state = {
    view: 'home',
    identity: null, // { playerId, playerKey, displayName, totalPoints, ... }
    lastIdentityError: '',
    categories: [],
    answeredQuizzes: {},
    latestQuizzes: [],
    browseFilters: {
      q: '',
      category: 'All',
      difficulty: 'All',
      sort: 'latest'
    },
    postForm: {
      difficulty: 'Easy',
      questions: [
        { prompt: '', options: ['', '', '', ''], correctIndex: -1 }
      ]
    },
    activeQuiz: null, // { quiz, questions, existingSubmission, comments }
    activeQuestionIdx: 0,
    selectedAnswers: [],
    commentsExpanded: false
  };

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function createCategoryIcon(category) {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    const cat = String(category || '').toLowerCase();
    if (cat.includes('math')) {
      svg.appendChild(svgEl('rect', { x: '4', y: '2', width: '16', height: '20', rx: '2' }));
      svg.appendChild(svgEl('line', { x1: '8', y1: '6', x2: '16', y2: '6' }));
      svg.appendChild(svgEl('line', { x1: '8', y1: '10', x2: '8.01', y2: '10' }));
      svg.appendChild(svgEl('line', { x1: '12', y1: '10', x2: '12.01', y2: '10' }));
      svg.appendChild(svgEl('line', { x1: '16', y1: '10', x2: '16.01', y2: '10' }));
      svg.appendChild(svgEl('line', { x1: '8', y1: '14', x2: '8.01', y2: '14' }));
      svg.appendChild(svgEl('line', { x1: '12', y1: '14', x2: '12.01', y2: '14' }));
      svg.appendChild(svgEl('line', { x1: '16', y1: '14', x2: '16.01', y2: '14' }));
      svg.appendChild(svgEl('line', { x1: '8', y1: '18', x2: '16', y2: '18' }));
    } else if (cat.includes('science')) {
      svg.appendChild(svgEl('path', { d: 'M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2' }));
      svg.appendChild(svgEl('path', { d: 'M8.5 2h7' }));
      svg.appendChild(svgEl('path', { d: 'M7 16h10' }));
    } else if (cat.includes('tech')) {
      svg.appendChild(svgEl('rect', { x: '4', y: '4', width: '16', height: '16', rx: '2' }));
      svg.appendChild(svgEl('rect', { x: '9', y: '9', width: '6', height: '6' }));
      svg.appendChild(svgEl('path', { d: 'M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2' }));
    } else if (cat.includes('business') || cat.includes('finance')) {
      svg.appendChild(svgEl('rect', { x: '2', y: '7', width: '20', height: '14', rx: '2' }));
      svg.appendChild(svgEl('path', { d: 'M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16' }));
    } else if (cat.includes('health')) {
      svg.appendChild(svgEl('path', { d: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z' }));
    } else if (cat.includes('language') || cat.includes('history')) {
      svg.appendChild(svgEl('path', { d: 'M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20' }));
    } else {
      svg.appendChild(svgEl('circle', { cx: '12', cy: '12', r: '10' }));
      svg.appendChild(svgEl('line', { x1: '2', y1: '12', x2: '22', y2: '12' }));
      svg.appendChild(svgEl('path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }));
    }
    return svg;
  }

  function createSmallIcon(name) {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    if (name === 'doc') {
      svg.appendChild(svgEl('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }));
      svg.appendChild(svgEl('polyline', { points: '14 2 14 8 20 8' }));
      svg.appendChild(svgEl('line', { x1: '16', y1: '13', x2: '8', y2: '13' }));
      svg.appendChild(svgEl('line', { x1: '16', y1: '17', x2: '8', y2: '17' }));
    } else if (name === 'star') {
      const p = svgEl('polygon', { points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2', fill: 'currentColor' });
      svg.appendChild(p);
    } else if (name === 'clock') {
      svg.appendChild(svgEl('circle', { cx: '12', cy: '12', r: '10' }));
      svg.appendChild(svgEl('polyline', { points: '12 6 12 12 16 14' }));
    } else if (name === 'trash') {
      svg.appendChild(svgEl('polyline', { points: '3 6 5 6 21 6' }));
      svg.appendChild(svgEl('path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }));
    } else if (name === 'user') {
      svg.appendChild(svgEl('path', { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', fill: 'currentColor' }));
      svg.appendChild(svgEl('circle', { cx: '12', cy: '7', r: '4', fill: 'currentColor' }));
    } else if (name === 'comment') {
      svg.appendChild(svgEl('path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }));
    } else if (name === 'thumb') {
      svg.appendChild(svgEl('path', { d: 'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3' }));
    } else if (name === 'help') {
      svg.appendChild(svgEl('circle', { cx: '12', cy: '12', r: '10', fill: '#000000' }));
      svg.appendChild(svgEl('path', { d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', stroke: '#FFFFFF' }));
      svg.appendChild(svgEl('line', { x1: '12', y1: '17', x2: '12.01', y2: '17', stroke: '#FFFFFF' }));
    } else if (name === 'bars') {
      svg.appendChild(svgEl('line', { x1: '6', y1: '20', x2: '6', y2: '14', 'stroke-width': '3' }));
      svg.appendChild(svgEl('line', { x1: '12', y1: '20', x2: '12', y2: '9', 'stroke-width': '3' }));
      svg.appendChild(svgEl('line', { x1: '18', y1: '20', x2: '18', y2: '4', 'stroke-width': '3' }));
    }
    return svg;
  }

  function showToast(msg, type = 'warn') {
    if (!els.globalToast) return;
    if (!msg) {
      els.globalToast.className = 'toast-banner';
      return;
    }
    els.globalToastText.textContent = msg;
    els.globalToast.className = 'toast-banner visible ' + type;
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'Just now';
    const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) {
      const m = Math.floor(diffSec / 60);
      return m + (m === 1 ? ' minute ago' : ' minutes ago');
    }
    if (diffSec < 86400) {
      const h = Math.floor(diffSec / 3600);
      return h + (h === 1 ? ' hour ago' : ' hours ago');
    }
    const d = Math.floor(diffSec / 86400);
    return d + (d === 1 ? ' day ago' : ' days ago');
  }

  function formatExpiryText(expiresAt) {
    if (!expiresAt) return 'Expires in 7 days';
    const diffMs = Number(expiresAt) - Date.now();
    if (diffMs <= 0) return 'Expired';
    const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
    if (days <= 1) {
      const hrs = Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000)));
      return hrs < 24 ? ('Expires in ' + hrs + 'h') : 'Expires in 1 day';
    }
    return 'Expires in ' + days + ' days';
  }

  function loadStoredIdentity() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.playerId && parsed.playerKey) {
        return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  function saveStoredIdentity(idObj) {
    if (!idObj || !idObj.playerId || !idObj.playerKey) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        playerId: idObj.playerId,
        playerKey: idObj.playerKey,
        displayName: idObj.displayName || ''
      }));
    } catch {
      // ignore storage quota errors
    }
  }

  function clearStoredIdentity() {
    state.identity = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }

  async function apiFetch(path, options) {
    const opts = options || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (state.identity && state.identity.playerId && state.identity.playerKey) {
      headers['X-Afri-Player-Id'] = state.identity.playerId;
      headers['X-Afri-Player-Key'] = state.identity.playerKey;
    }
    try {
      const res = await fetch('/api/community' + path, {
        method: opts.method || 'GET',
        headers,
        cache: 'no-store',
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        data: { error: (err && err.message) || 'Network error reaching community API.' }
      };
    }
  }

  async function ensurePlayerIdentity(forceFresh = false) {
    if (!forceFresh && state.identity && state.identity.playerId && state.identity.playerKey) {
      return state.identity;
    }
    if (!forceFresh) {
      const stored = loadStoredIdentity();
      if (stored) {
        state.identity = stored;
        return stored;
      }
    } else {
      clearStoredIdentity();
    }
    const res = await apiFetch('/player/init', { method: 'POST', body: {} });
    if (res.ok && res.data && res.data.player) {
      state.lastIdentityError = '';
      state.identity = res.data.player;
      saveStoredIdentity(state.identity);
      updatePlayerDisplays();
      return state.identity;
    }
    state.lastIdentityError = (res.data && res.data.error) || ('Unable to initialize player identity (HTTP ' + res.status + ').');
    return null;
  }

  async function apiFetchAuthenticated(path, options) {
    const identity = await ensurePlayerIdentity();
    if (!identity) {
      return {
        ok: false,
        status: 503,
        data: { error: state.lastIdentityError || 'Could not initialize player identity in database.' }
      };
    }
    let res = await apiFetch(path, options);
    if (res.status === 401 && res.data && res.data.code === 'PLAYER_UNAUTHORIZED') {
      const refreshed = await ensurePlayerIdentity(true);
      if (refreshed) {
        res = await apiFetch(path, options);
      } else {
        return {
          ok: false,
          status: 503,
          data: { error: state.lastIdentityError || 'Player session expired and could not be refreshed.' }
        };
      }
    }
    return res;
  }

  function updatePlayerDisplays() {
    const p = state.identity;
    if (!p) return;
    if (els.barDisplayName) els.barDisplayName.textContent = p.displayName || 'Learner';
    if (els.barTotalPoints) els.barTotalPoints.textContent = formatNumber(p.totalPoints || 0);
    if (els.headerPointsVal) els.headerPointsVal.textContent = formatNumber(p.totalPoints || 0) + ' pts';
    if (els.profilePlayerId) els.profilePlayerId.textContent = p.playerId || '—';
    if (els.profilePoints) els.profilePoints.textContent = formatNumber(p.totalPoints || 0);
    if (els.profileNameInput && !els.profileNameInput.matches(':focus')) {
      els.profileNameInput.value = p.displayName || '';
    }
  }

  function setActiveNavHighlight(viewName) {
    const mapped = viewName === 'post' || viewName === 'quiz' ? 'quizzes' : viewName;
    document.querySelectorAll('.subnav-tab').forEach((btn) => {
      const target = btn.getAttribute('data-nav');
      btn.classList.toggle('active', target === viewName || (viewName === 'quiz' && target === 'quizzes'));
    });
    document.querySelectorAll('.mobile-tab-btn').forEach((btn) => {
      const target = btn.getAttribute('data-nav');
      btn.classList.toggle('active', target === mapped);
    });
  }

  function syncUrlState(viewName, quizId) {
    try {
      const url = new URL(window.location.href);
      if (viewName === 'home' && !quizId) {
        url.searchParams.delete('view');
        url.searchParams.delete('quiz');
      } else {
        url.searchParams.set('view', viewName);
        if (quizId) url.searchParams.set('quiz', quizId);
        else url.searchParams.delete('quiz');
      }
      window.history.replaceState({}, '', url.pathname + url.search);
    } catch {
      // ignore history errors
    }
  }

  async function navigateTo(viewName, opts) {
    const options = opts || {};
    state.view = viewName;
    if (els.headerDrawer) {
      els.headerDrawer.classList.remove('open');
    }
    if (els.menuToggleBtn) {
      els.menuToggleBtn.setAttribute('aria-expanded', 'false');
    }

    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === 'view-' + viewName);
    });
    setActiveNavHighlight(viewName);
    syncUrlState(viewName, options.quizId || null);

    if (viewName === 'home') {
      await loadBootstrap();
    } else if (viewName === 'quizzes') {
      await loadBrowseQuizzes();
    } else if (viewName === 'post') {
      renderQuestionBuilder();
    } else if (viewName === 'quiz' && options.quizId) {
      await openPublishedQuiz(options.quizId);
    } else if (viewName === 'leaderboard') {
      await loadLeaderboard();
    } else if (viewName === 'activity') {
      await loadActivity();
    } else if (viewName === 'profile') {
      updatePlayerDisplays();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function populateCategorySelects(categories) {
    state.categories = Array.isArray(categories) ? categories : [];
    if (els.quizCategoryFilter) {
      const prev = els.quizCategoryFilter.value;
      els.quizCategoryFilter.replaceChildren(createEl('option', null, 'All Categories'));
      els.quizCategoryFilter.firstChild.value = 'All';
      for (const c of state.categories) {
        const opt = createEl('option', null, c);
        opt.value = c;
        els.quizCategoryFilter.appendChild(opt);
      }
      if (prev) els.quizCategoryFilter.value = prev;
    }
    if (els.quizCategorySelect) {
      const prev = els.quizCategorySelect.value;
      const placeholder = createEl('option', null, 'Select Category');
      placeholder.value = '';
      els.quizCategorySelect.replaceChildren(placeholder);
      for (const c of state.categories) {
        const opt = createEl('option', null, c);
        opt.value = c;
        els.quizCategorySelect.appendChild(opt);
      }
      if (prev) els.quizCategorySelect.value = prev;
    }
  }

  function buildQuizCard(q) {
    const card = createEl('article', 'quiz-card');

    const iconBox = createEl('div', 'quiz-cat-icon');
    iconBox.appendChild(createCategoryIcon(q.category));
    card.appendChild(iconBox);

    const body = createEl('div', 'quiz-card-body');
    body.appendChild(createEl('h3', 'quiz-card-title', q.title));

    const authorLine = createEl('div', 'quiz-card-author');
    authorLine.appendChild(createEl('span', null, 'by ' + (q.creatorName || 'Learner')));
    authorLine.appendChild(createEl('span', null, '·'));
    authorLine.appendChild(createEl('span', null, (q.category || 'General') + ' · ' + (q.difficulty || 'Medium')));
    body.appendChild(authorLine);

    const meta = createEl('div', 'quiz-card-meta tnum');

    const qItem = createEl('span', 'quiz-meta-item');
    qItem.appendChild(createSmallIcon('doc'));
    qItem.appendChild(createEl('span', null, q.questionCount + ' question' + (q.questionCount === 1 ? '' : 's')));
    meta.appendChild(qItem);

    const ptsItem = createEl('span', 'quiz-meta-item');
    ptsItem.appendChild(createSmallIcon('star'));
    ptsItem.appendChild(createEl('span', null, q.pointsReward + ' points'));
    meta.appendChild(ptsItem);

    const expItem = createEl('span', 'quiz-meta-item');
    expItem.appendChild(createSmallIcon('clock'));
    expItem.appendChild(createEl('span', null, formatExpiryText(q.expiresAt)));
    meta.appendChild(expItem);

    body.appendChild(meta);
    card.appendChild(body);

    const ctaWrap = createEl('div', 'quiz-card-cta');
    const prevAttempt = state.answeredQuizzes && state.answeredQuizzes[q.quizId];
    const btn = createEl(
      'button',
      'btn-answer-quiz' + (prevAttempt ? ' completed' : ''),
      prevAttempt ? ('Score: ' + prevAttempt.score + '/' + prevAttempt.totalQuestions) : 'Answer Quiz'
    );
    btn.type = 'button';
    btn.addEventListener('click', () => navigateTo('quiz', { quizId: q.quizId }));
    ctaWrap.appendChild(btn);
    card.appendChild(ctaWrap);

    return card;
  }

  function renderQuizList(container, quizzes, emptyText) {
    if (!container) return;
    if (!quizzes || quizzes.length === 0) {
      container.replaceChildren(createEl('div', 'empty-state', emptyText));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const q of quizzes) {
      frag.appendChild(buildQuizCard(q));
    }
    container.replaceChildren(frag);
  }

  async function loadBootstrap() {
    const stored = loadStoredIdentity();
    if (stored && !state.identity) {
      state.identity = stored;
    }

    const res = await apiFetch('/bootstrap');
    if (!res.ok) {
      state.lastIdentityError = (res.data && res.data.error) || 'Could not reach community database.';
      if (res.status === 401) {
        clearStoredIdentity();
      }
      showToast(state.lastIdentityError, 'error');
      return;
    }

    state.lastIdentityError = '';
    const d = res.data || {};
    if (d.categories) {
      populateCategorySelects(d.categories);
    }

    if (d.player) {
      state.identity = Object.assign({}, state.identity || {}, d.player);
      saveStoredIdentity(state.identity);
    } else {
      // Stored identity didn't match active DB (e.g. switched to fresh Turso DB) or visitor is brand new
      clearStoredIdentity();
      await ensurePlayerIdentity(true);
    }

    updatePlayerDisplays();
    state.answeredQuizzes = d.answeredQuizzes || {};
    state.latestQuizzes = d.latestQuizzes || [];

    const stats = d.stats || {};
    if (els.onlineCountText) els.onlineCountText.textContent = formatNumber(stats.onlineMembers || 1) + ' online';
    if (els.statTotalPoints) els.statTotalPoints.textContent = formatNumber(stats.totalPoints || 0);
    if (els.statActiveMembers) els.statActiveMembers.textContent = formatNumber(stats.activeMembers || 0);
    if (els.statPublishedQuizzes) els.statPublishedQuizzes.textContent = formatNumber(stats.publishedQuizzes || 0);

    renderQuizList(
      els.homeQuizzesList,
      state.latestQuizzes,
      'No quizzes published yet. Click "Post a Quiz +" above to create the first community challenge!'
    );
  }

  async function loadBrowseQuizzes() {
    const params = new URLSearchParams();
    if (state.browseFilters.q) params.set('q', state.browseFilters.q);
    if (state.browseFilters.category && state.browseFilters.category !== 'All') {
      params.set('category', state.browseFilters.category);
    }
    if (state.browseFilters.difficulty && state.browseFilters.difficulty !== 'All') {
      params.set('difficulty', state.browseFilters.difficulty);
    }
    if (state.browseFilters.sort) params.set('sort', state.browseFilters.sort);

    const res = await apiFetch('/quizzes?' + params.toString());
    if (!res.ok) {
      showToast('Failed to load quizzes list.', 'error');
      return;
    }
    if (res.data.answeredQuizzes) {
      state.answeredQuizzes = res.data.answeredQuizzes;
    }
    renderQuizList(
      els.allQuizzesList,
      res.data.quizzes || [],
      'No quizzes match your current filters. Try clearing your search or post a new quiz!'
    );
  }

  // ==================== POST A QUIZ BUILDER ====================
  function renderQuestionBuilder() {
    if (!els.questionBuilderList) return;
    const frag = document.createDocumentFragment();

    state.postForm.questions.forEach((q, qIdx) => {
      const card = createEl('div', 'q-builder-card');

      const top = createEl('div', 'q-builder-top');
      top.appendChild(createEl('span', 'q-num-badge tnum', String(qIdx + 1)));

      const promptInput = createEl('input', 'field-control');
      promptInput.type = 'text';
      promptInput.placeholder = 'Enter your question...';
      promptInput.maxLength = 240;
      promptInput.value = q.prompt;
      promptInput.setAttribute('aria-label', 'Question ' + (qIdx + 1) + ' text');
      promptInput.addEventListener('input', (e) => {
        state.postForm.questions[qIdx].prompt = e.target.value;
      });
      top.appendChild(promptInput);

      const delBtn = createEl('button', 'q-delete-btn');
      delBtn.type = 'button';
      delBtn.title = 'Remove question';
      delBtn.setAttribute('aria-label', 'Remove question ' + (qIdx + 1));
      delBtn.disabled = state.postForm.questions.length <= 1;
      delBtn.appendChild(createSmallIcon('trash'));
      delBtn.addEventListener('click', () => {
        if (state.postForm.questions.length <= 1) return;
        state.postForm.questions.splice(qIdx, 1);
        renderQuestionBuilder();
      });
      top.appendChild(delBtn);
      card.appendChild(top);

      const optLabels = ['Option A', 'Option B', 'Option C', 'Option D'];
      const optStack = createEl('div', 'q-options-stack');
      const selectEl = createEl('select', 'field-control');
      selectEl.style.width = 'auto';
      selectEl.style.minWidth = '160px';
      selectEl.setAttribute('aria-label', 'Correct answer for question ' + (qIdx + 1));

      const defaultOpt = createEl('option', null, 'Select Answer');
      defaultOpt.value = '-1';
      selectEl.appendChild(defaultOpt);

      const dotRefs = [];

      optLabels.forEach((lbl, oIdx) => {
        const row = createEl('div', 'q-option-row');
        const dotBtn = createEl('button', 'q-radio-dot' + (q.correctIndex === oIdx ? ' selected' : ''));
        dotBtn.type = 'button';
        dotBtn.setAttribute('aria-label', 'Mark ' + lbl + ' as correct answer');
        dotBtn.addEventListener('click', () => {
          state.postForm.questions[qIdx].correctIndex = oIdx;
          selectEl.value = String(oIdx);
          dotRefs.forEach((d, idx) => d.classList.toggle('selected', idx === oIdx));
        });
        dotRefs.push(dotBtn);
        row.appendChild(dotBtn);

        const optInput = createEl('input', 'field-control');
        optInput.type = 'text';
        optInput.placeholder = lbl;
        optInput.maxLength = 120;
        optInput.value = q.options[oIdx] || '';
        optInput.setAttribute('aria-label', 'Question ' + (qIdx + 1) + ' ' + lbl);
        optInput.addEventListener('input', (e) => {
          state.postForm.questions[qIdx].options[oIdx] = e.target.value;
        });
        row.appendChild(optInput);
        optStack.appendChild(row);

        const sOpt = createEl('option', null, lbl);
        sOpt.value = String(oIdx);
        selectEl.appendChild(sOpt);
      });

      selectEl.value = String(q.correctIndex >= 0 ? q.correctIndex : -1);
      selectEl.addEventListener('change', (e) => {
        const chosen = Number(e.target.value);
        state.postForm.questions[qIdx].correctIndex = chosen;
        dotRefs.forEach((d, idx) => d.classList.toggle('selected', idx === chosen));
      });

      card.appendChild(optStack);

      const footer = createEl('div', 'q-builder-footer');
      footer.appendChild(createEl('span', 'q-correct-label', 'Correct Answer:'));
      footer.appendChild(selectEl);
      card.appendChild(footer);

      frag.appendChild(card);
    });

    els.questionBuilderList.replaceChildren(frag);
  }

  function showPostError(msg) {
    if (!els.postQuizError) return;
    if (!msg) {
      els.postQuizError.classList.remove('visible');
      return;
    }
    els.postQuizErrorText.textContent = msg;
    els.postQuizError.classList.add('visible');
    try {
      els.postQuizError.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch {
      // ignore scroll error
    }
  }

  function validateAndBuildQuizPayload() {
    const title = (els.quizTitleInput.value || '').trim();
    const description = (els.quizDescInput.value || '').trim();
    const category = els.quizCategorySelect.value;
    const difficulty = state.postForm.difficulty;
    const pointsReward = Number(els.quizPointsInput.value);
    const expiryDays = Number(els.quizExpirySelect.value || 7);

    if (title.length < 4) return { error: 'Please enter a Quiz Title (at least 4 characters).' };
    if (!category) return { error: 'Please select a Category for your quiz.' };
    if (!Number.isInteger(pointsReward) || pointsReward < 5 || pointsReward > 100) {
      return { error: 'Points for this Quiz must be between 5 and 100.' };
    }

    const cleanQuestions = [];
    for (let i = 0; i < state.postForm.questions.length; i++) {
      const rawQ = state.postForm.questions[i];
      const prompt = (rawQ.prompt || '').trim();
      if (prompt.length < 3) {
        return { error: 'Question ' + (i + 1) + ' must have a question prompt.' };
      }
      // Keep non-empty options while tracking remapped correctIndex
      const filled = [];
      let mappedCorrect = -1;
      for (let o = 0; o < rawQ.options.length; o++) {
        const txt = (rawQ.options[o] || '').trim();
        if (txt) {
          if (rawQ.correctIndex === o) mappedCorrect = filled.length;
          filled.push(txt);
        }
      }
      if (filled.length < 2) {
        return { error: 'Question ' + (i + 1) + ' must have at least 2 answer options.' };
      }
      if (mappedCorrect < 0) {
        return { error: 'Please select the Correct Answer for Question ' + (i + 1) + '.' };
      }
      cleanQuestions.push({ prompt, options: filled, correctIndex: mappedCorrect });
    }

    return {
      payload: {
        title,
        description: description || 'Test your knowledge! Answer all questions correctly and earn points.',
        category,
        difficulty,
        pointsReward,
        expiryDays,
        questions: cleanQuestions
      }
    };
  }

  function openPreviewModal() {
    showPostError('');
    const validated = validateAndBuildQuizPayload();
    if (validated.error) {
      showPostError(validated.error);
      return;
    }
    const p = validated.payload;
    const frag = document.createDocumentFragment();

    const card = createEl('div', 'published-quiz-card');
    card.style.padding = '16px';

    const top = createEl('div', 'pq-top-row');
    const creator = createEl('div', 'pq-creator');
    const avatar = createEl('div', 'pq-avatar');
    avatar.appendChild(createSmallIcon('user'));
    creator.appendChild(avatar);
    const cInfo = createEl('div');
    cInfo.appendChild(createEl('div', 'pq-creator-name', (state.identity && state.identity.displayName) || 'You'));
    cInfo.appendChild(createEl('div', 'pq-created-time', 'Preview · Just now'));
    creator.appendChild(cInfo);
    top.appendChild(creator);

    const tags = createEl('div', 'pq-tags');
    tags.appendChild(createEl('span', 'tag-cat', p.category));
    tags.appendChild(createEl('span', 'tag-diff', p.difficulty));
    top.appendChild(tags);
    card.appendChild(top);

    card.appendChild(createEl('h3', 'pq-title', p.title));
    card.appendChild(createEl('p', 'pq-desc', p.description));

    const strip = createEl('div', 'pq-summary-strip tnum');
    strip.appendChild(createEl('div', 'pq-strip-cell', p.questions.length + ' Question' + (p.questions.length === 1 ? '' : 's')));
    strip.appendChild(createEl('div', 'pq-strip-cell', p.pointsReward + ' Points'));
    strip.appendChild(createEl('div', 'pq-strip-cell', 'Expires in ' + p.expiryDays + ' days'));
    card.appendChild(strip);

    p.questions.forEach((q, idx) => {
      const qHead = createEl('div', 'pq-question-head');
      qHead.appendChild(createEl('span', 'pq-progress-badge tnum', 'Question ' + (idx + 1) + ' of ' + p.questions.length));
      card.appendChild(qHead);
      card.appendChild(createEl('div', 'pq-question-prompt', q.prompt));
      const opts = createEl('div', 'pq-options-list');
      q.options.forEach((optText, oIdx) => {
        const row = createEl('div', 'pq-option-btn' + (oIdx === q.correctIndex ? ' selected' : ''));
        row.appendChild(createEl('span', 'pq-option-circle'));
        row.appendChild(createEl('span', null, optText + (oIdx === q.correctIndex ? ' (Correct Answer)' : '')));
        opts.appendChild(row);
      });
      card.appendChild(opts);
    });

    frag.appendChild(card);
    els.previewModalBody.replaceChildren(frag);
    els.previewModal.classList.add('open');
  }

  // ==================== PUBLISHED QUIZ INTERFACE ====================
  async function openPublishedQuiz(quizId) {
    if (!els.publishedQuizContainer) return;
    els.publishedQuizContainer.replaceChildren(createEl('div', 'empty-state', 'Loading quiz...'));

    await ensurePlayerIdentity();
    const res = await apiFetch('/quizzes/' + encodeURIComponent(quizId));
    if (!res.ok) {
      els.publishedQuizContainer.replaceChildren(
        createEl('div', 'empty-state', (res.data && res.data.error) || 'Quiz could not be loaded.')
      );
      return;
    }

    state.activeQuiz = res.data;
    state.activeQuestionIdx = 0;
    state.selectedAnswers = new Array((res.data.questions || []).length).fill(null);
    state.commentsExpanded = false;
    renderPublishedQuiz();
  }

  function renderPublishedQuiz() {
    const data = state.activeQuiz;
    if (!data || !data.quiz) return;
    const quiz = data.quiz;
    const questions = data.questions || [];
    const existing = data.existingSubmission;

    const card = createEl('article', 'published-quiz-card');

    // Top Creator + Category/Difficulty row
    const topRow = createEl('div', 'pq-top-row');
    const creator = createEl('div', 'pq-creator');
    const avatar = createEl('div', 'pq-avatar');
    avatar.appendChild(createSmallIcon('user'));
    creator.appendChild(avatar);

    const cText = createEl('div');
    cText.appendChild(createEl('div', 'pq-creator-name', quiz.creatorName || 'Learner'));
    cText.appendChild(createEl('div', 'pq-created-time', formatRelativeTime(quiz.createdAt)));
    creator.appendChild(cText);
    topRow.appendChild(creator);

    const tags = createEl('div', 'pq-tags');
    tags.appendChild(createEl('span', 'tag-cat', quiz.category));
    tags.appendChild(createEl('span', 'tag-diff', quiz.difficulty));
    topRow.appendChild(tags);
    card.appendChild(topRow);

    card.appendChild(createEl('h1', 'pq-title', quiz.title));
    card.appendChild(createEl('p', 'pq-desc', quiz.description));

    // Yellow Summary Strip
    const strip = createEl('div', 'pq-summary-strip tnum');
    const c1 = createEl('div', 'pq-strip-cell');
    c1.appendChild(createSmallIcon('help'));
    c1.lastChild.style.width = '18px';
    c1.lastChild.style.height = '18px';
    c1.appendChild(createEl('span', null, quiz.questionCount + ' Question' + (quiz.questionCount === 1 ? '' : 's')));
    strip.appendChild(c1);

    const c2 = createEl('div', 'pq-strip-cell');
    c2.appendChild(createSmallIcon('star'));
    c2.lastChild.style.width = '18px';
    c2.lastChild.style.height = '18px';
    c2.appendChild(createEl('span', null, quiz.pointsReward + ' Points'));
    strip.appendChild(c2);

    const c3 = createEl('div', 'pq-strip-cell');
    c3.appendChild(createSmallIcon('bars'));
    c3.lastChild.style.width = '18px';
    c3.lastChild.style.height = '18px';
    c3.appendChild(createEl('span', null, formatExpiryText(quiz.expiresAt)));
    strip.appendChild(c3);

    card.appendChild(strip);

    // Submitted Result View OR Interactive Question View
    if (existing) {
      const resBox = createEl('div', 'result-box');
      resBox.appendChild(createEl('h2', 'section-title', 'Quiz Completed'));
      resBox.lastChild.style.fontSize = '20px';

      const kpis = createEl('div', 'result-kpis tnum');
      const k1 = createEl('div', 'result-kpi');
      k1.appendChild(createEl('div', 'result-kpi-label', 'Score'));
      k1.appendChild(createEl('div', 'result-kpi-val', existing.score + ' / ' + existing.totalQuestions));
      kpis.appendChild(k1);

      const k2 = createEl('div', 'result-kpi');
      k2.appendChild(createEl('div', 'result-kpi-label', 'Points Earned'));
      k2.appendChild(createEl('div', 'result-kpi-val', '+' + existing.pointsEarned));
      kpis.appendChild(k2);

      const k3 = createEl('div', 'result-kpi');
      k3.appendChild(createEl('div', 'result-kpi-label', 'Your Total Points'));
      k3.appendChild(createEl('div', 'result-kpi-val', formatNumber((state.identity && state.identity.totalPoints) || 0)));
      kpis.appendChild(k3);
      resBox.appendChild(kpis);

      resBox.appendChild(
        createEl('p', null, 'Your score and points are saved. Each player can submit a quiz once to keep rankings fair.')
      );
      resBox.lastChild.style.fontSize = '13px';
      resBox.lastChild.style.color = 'var(--aw-muted)';

      const reviewList = createEl('div', 'review-list');
      questions.forEach((q, idx) => {
        const qr = (existing.questionResults || [])[idx] || {};
        const item = createEl('div', 'review-item ' + (qr.isCorrect ? 'correct' : 'wrong'));
        item.appendChild(createEl('span', 'review-status', qr.isCorrect ? 'Correct (+' + qr.pointsValue + ' pts)' : 'Incorrect'));
        item.appendChild(createEl('div', null, (idx + 1) + '. ' + q.prompt));
        item.lastChild.style.fontWeight = '700';
        const chosenTxt = q.options[qr.selectedIndex] !== undefined ? q.options[qr.selectedIndex] : '—';
        const correctTxt = q.options[qr.correctIndex] !== undefined ? q.options[qr.correctIndex] : '—';
        const ansLine = createEl(
          'div',
          null,
          'Your answer: ' + chosenTxt + (qr.isCorrect ? '' : ' · Correct answer: ' + correctTxt)
        );
        ansLine.style.fontSize = '13px';
        ansLine.style.color = 'var(--aw-muted)';
        ansLine.style.marginTop = '4px';
        item.appendChild(ansLine);
        reviewList.appendChild(item);
      });
      resBox.appendChild(reviewList);
      card.appendChild(resBox);
    } else if (quiz.expired) {
      card.appendChild(
        createEl('div', 'warn-callout', 'This quiz has expired and is no longer accepting submissions.')
      );
    } else if (quiz.isCreator) {
      card.appendChild(
        createEl('div', 'warn-callout', 'You created this quiz. You earn community points automatically as other learners answer your quiz!')
      );
      if (questions.length > 0) {
        const curQ = questions[state.activeQuestionIdx] || questions[0];
        const qHead = createEl('div', 'pq-question-head');
        qHead.appendChild(createEl('span', 'pq-progress-badge tnum', 'Question ' + (state.activeQuestionIdx + 1) + ' of ' + questions.length));
        qHead.appendChild(createEl('span', 'pq-point-badge tnum', curQ.pointsValue + (curQ.pointsValue === 1 ? ' point' : ' points')));
        card.appendChild(qHead);
        card.appendChild(createEl('div', 'pq-question-prompt', curQ.prompt));
        const optList = createEl('div', 'pq-options-list');
        curQ.options.forEach((optTxt) => {
          const row = createEl('div', 'pq-option-btn');
          row.appendChild(createEl('span', 'pq-option-circle'));
          row.appendChild(createEl('span', null, optTxt));
          optList.appendChild(row);
        });
        card.appendChild(optList);
      }
    } else if (questions.length > 0) {
      const idx = Math.max(0, Math.min(state.activeQuestionIdx, questions.length - 1));
      const curQ = questions[idx];

      const qHead = createEl('div', 'pq-question-head');
      qHead.appendChild(createEl('span', 'pq-progress-badge tnum', 'Question ' + (idx + 1) + ' of ' + questions.length));
      qHead.appendChild(createEl('span', 'pq-point-badge tnum', curQ.pointsValue + (curQ.pointsValue === 1 ? ' point' : ' points')));
      card.appendChild(qHead);

      if (questions.length > 1) {
        const pills = createEl('div', 'pq-step-pills tnum');
        questions.forEach((_, i) => {
          const dot = createEl(
            'button',
            'pq-step-dot' + (i === idx ? ' current' : (state.selectedAnswers[i] !== null ? ' answered' : '')),
            String(i + 1)
          );
          dot.type = 'button';
          dot.setAttribute('aria-label', 'Go to question ' + (i + 1));
          dot.addEventListener('click', () => {
            state.activeQuestionIdx = i;
            renderPublishedQuiz();
          });
          pills.appendChild(dot);
        });
        card.appendChild(pills);
      }

      card.appendChild(createEl('div', 'pq-question-prompt', curQ.prompt));

      const optList = createEl('div', 'pq-options-list');
      curQ.options.forEach((optTxt, oIdx) => {
        const isSel = state.selectedAnswers[idx] === oIdx;
        const optBtn = createEl('button', 'pq-option-btn' + (isSel ? ' selected' : ''));
        optBtn.type = 'button';
        optBtn.appendChild(createEl('span', 'pq-option-circle'));
        optBtn.appendChild(createEl('span', null, optTxt));
        optBtn.addEventListener('click', () => {
          state.selectedAnswers[idx] = oIdx;
          renderPublishedQuiz();
        });
        optList.appendChild(optBtn);
      });
      card.appendChild(optList);

      const navRow = createEl('div', 'pq-nav-actions');
      if (idx > 0) {
        const prevBtn = createEl('button', 'btn-secondary-outline', 'Previous');
        prevBtn.type = 'button';
        prevBtn.addEventListener('click', () => {
          state.activeQuestionIdx = idx - 1;
          renderPublishedQuiz();
        });
        navRow.appendChild(prevBtn);
      }

      const allAnswered = state.selectedAnswers.every((a) => a !== null);
      if (idx < questions.length - 1 && !allAnswered) {
        const nextBtn = createEl('button', 'btn-primary-full', 'Next Question');
        nextBtn.type = 'button';
        nextBtn.addEventListener('click', () => {
          if (state.selectedAnswers[idx] === null) {
            showToast('Please select an answer option first.', 'warn');
            return;
          }
          state.activeQuestionIdx = idx + 1;
          renderPublishedQuiz();
        });
        navRow.appendChild(nextBtn);
      } else {
        const submitBtn = createEl('button', 'btn-primary-full', 'Submit Answer');
        submitBtn.type = 'button';
        submitBtn.addEventListener('click', () => handleSubmitQuizAnswers(submitBtn));
        navRow.appendChild(submitBtn);
      }
      card.appendChild(navRow);
    }

    // Social Footer (Comments & Likes matching Reference Image 1)
    const footer = createEl('div', 'pq-footer-social tnum');
    const cmtBtn = createEl('button', 'social-action-btn');
    cmtBtn.type = 'button';
    cmtBtn.appendChild(createSmallIcon('comment'));
    cmtBtn.lastChild.style.width = '18px';
    cmtBtn.lastChild.style.height = '18px';
    cmtBtn.appendChild(createEl('span', null, (quiz.commentsCount || 0) + ' comment' + (quiz.commentsCount === 1 ? '' : 's')));
    cmtBtn.addEventListener('click', () => {
      state.commentsExpanded = !state.commentsExpanded;
      renderPublishedQuiz();
    });
    footer.appendChild(cmtBtn);

    const likeBtn = createEl('button', 'social-action-btn' + (quiz.likedByMe ? ' liked' : ''));
    likeBtn.type = 'button';
    likeBtn.appendChild(createSmallIcon('thumb'));
    likeBtn.lastChild.style.width = '18px';
    likeBtn.lastChild.style.height = '18px';
    likeBtn.appendChild(createEl('span', null, (quiz.likesCount || 0) + ' like' + (quiz.likesCount === 1 ? '' : 's')));
    likeBtn.addEventListener('click', () => handleToggleLike(quiz.quizId));
    footer.appendChild(likeBtn);
    card.appendChild(footer);

    if (state.commentsExpanded) {
      const drawer = createEl('div', 'comments-drawer');
      const form = createEl('form', 'comment-form');
      const cInput = createEl('input', 'field-control');
      cInput.type = 'text';
      cInput.placeholder = 'Write a comment about this quiz...';
      cInput.maxLength = 300;
      cInput.required = true;
      form.appendChild(cInput);

      const postBtn = createEl('button', 'btn-answer-quiz', 'Post');
      postBtn.type = 'submit';
      postBtn.style.width = 'auto';
      form.appendChild(postBtn);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = (cInput.value || '').trim();
        if (text.length < 2) return;
        postBtn.disabled = true;
        const r = await apiFetchAuthenticated('/quizzes/' + encodeURIComponent(quiz.quizId) + '/comments', {
          method: 'POST',
          body: { body: text }
        });
        postBtn.disabled = false;
        if (r.ok && r.data.comment) {
          data.comments = [r.data.comment].concat(data.comments || []);
          quiz.commentsCount = r.data.commentsCount;
          renderPublishedQuiz();
        } else {
          showToast((r.data && r.data.error) || 'Could not post comment.', 'error');
        }
      });
      drawer.appendChild(form);

      const comments = data.comments || [];
      if (comments.length === 0) {
        drawer.appendChild(createEl('div', 'empty-state', 'No comments yet. Share your thoughts!'));
      } else {
        for (const cm of comments) {
          const item = createEl('div', 'comment-item');
          const meta = createEl('div', 'comment-meta');
          meta.appendChild(createEl('span', 'comment-author', cm.authorName || 'Learner'));
          meta.appendChild(createEl('span', null, formatRelativeTime(cm.createdAt)));
          item.appendChild(meta);
          item.appendChild(createEl('div', null, cm.body));
          drawer.appendChild(item);
        }
      }
      card.appendChild(drawer);
    }

    els.publishedQuizContainer.replaceChildren(card);
  }

  async function handleSubmitQuizAnswers(btn) {
    const data = state.activeQuiz;
    if (!data || !data.quiz) return;
    const missingIdx = state.selectedAnswers.findIndex((a) => a === null);
    if (missingIdx !== -1) {
      state.activeQuestionIdx = missingIdx;
      renderPublishedQuiz();
      showToast('Please select an answer for Question ' + (missingIdx + 1) + ' before submitting.', 'warn');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Marking...';

    const res = await apiFetchAuthenticated('/quizzes/' + encodeURIComponent(data.quiz.quizId) + '/submit', {
      method: 'POST',
      body: { answers: state.selectedAnswers }
    });

    if (res.ok && res.data && res.data.result) {
      const result = res.data.result;
      data.existingSubmission = result;
      if (state.identity) {
        state.identity.totalPoints = result.updatedTotalPoints;
        updatePlayerDisplays();
      }
      state.answeredQuizzes[data.quiz.quizId] = {
        score: result.score,
        totalQuestions: result.totalQuestions,
        pointsEarned: result.pointsEarned
      };
      showToast('Quiz submitted! You earned +' + result.pointsEarned + ' points.', 'success');
      renderPublishedQuiz();
    } else if (res.status === 409 && res.data && res.data.result) {
      data.existingSubmission = res.data.result;
      showToast(res.data.error || 'You already submitted this quiz.', 'warn');
      renderPublishedQuiz();
    } else {
      btn.disabled = false;
      btn.textContent = 'Submit Answer';
      showToast((res.data && res.data.error) || 'Failed to submit answers.', 'error');
    }
  }

  async function handleToggleLike(quizId) {
    const res = await apiFetchAuthenticated('/quizzes/' + encodeURIComponent(quizId) + '/like', { method: 'POST', body: {} });
    if (res.ok && state.activeQuiz && state.activeQuiz.quiz) {
      state.activeQuiz.quiz.likedByMe = Boolean(res.data.liked);
      state.activeQuiz.quiz.likesCount = Number(res.data.likesCount || 0);
      renderPublishedQuiz();
    }
  }

  // ==================== LEADERBOARD & ACTIVITY ====================
  async function loadLeaderboard() {
    const res = await apiFetch('/leaderboard');
    if (!res.ok) {
      showToast('Could not load leaderboard.', 'error');
      return;
    }
    const { leaders = [], myRank, player } = res.data || {};
    if (player && state.identity) {
      state.identity.totalPoints = player.totalPoints;
      updatePlayerDisplays();
    }
    if (els.myRankText) {
      els.myRankText.textContent = myRank
        ? ('#' + myRank + ' · ' + formatNumber((player && player.totalPoints) || 0) + ' pts')
        : 'Join a quiz to get ranked!';
    }

    if (leaders.length === 0) {
      const tr = createEl('tr');
      const td = createEl('td', null, 'No ranked players yet.');
      td.colSpan = 5;
      tr.appendChild(td);
      els.leaderboardBody.replaceChildren(tr);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const row of leaders) {
      const tr = createEl('tr', row.isMe ? 'is-me' : '');
      const rankTd = createEl('td');
      rankTd.appendChild(createEl('span', 'rank-badge' + (row.rank <= 3 ? ' top' : ''), String(row.rank)));
      tr.appendChild(rankTd);

      const nameTd = createEl('td');
      const nameStrong = createEl('strong', null, row.displayName + (row.isMe ? ' (You)' : ''));
      nameTd.appendChild(nameStrong);
      tr.appendChild(nameTd);

      tr.appendChild(createEl('td', null, formatNumber(row.quizzesAnswered)));
      tr.appendChild(createEl('td', null, formatNumber(row.quizzesPublished)));
      const ptsTd = createEl('td', null, formatNumber(row.totalPoints) + ' pts');
      ptsTd.style.textAlign = 'right';
      ptsTd.style.fontWeight = '800';
      tr.appendChild(ptsTd);
      frag.appendChild(tr);
    }
    els.leaderboardBody.replaceChildren(frag);
  }

  async function loadActivity() {
    await ensurePlayerIdentity();
    const res = await apiFetch('/activity');
    if (!res.ok) {
      showToast('Could not load your activity history.', 'error');
      return;
    }
    const { player, answered = [], published = [] } = res.data || {};
    if (player && state.identity) {
      state.identity = Object.assign(state.identity, player);
      updatePlayerDisplays();
    }
    if (els.actTotalPoints) els.actTotalPoints.textContent = formatNumber((player && player.totalPoints) || 0);
    if (els.actQuizzesAnswered) els.actQuizzesAnswered.textContent = formatNumber(answered.length);
    if (els.actQuizzesPublished) els.actQuizzesPublished.textContent = formatNumber(published.length);

    if (answered.length === 0) {
      els.activityAnsweredList.replaceChildren(createEl('div', 'empty-state', 'You have not answered any quizzes yet.'));
    } else {
      const frag = createEl('div', 'quizzes-list');
      for (const a of answered) {
        const card = createEl('div', 'quiz-card');
        const iconBox = createEl('div', 'quiz-cat-icon');
        iconBox.appendChild(createCategoryIcon(a.category));
        card.appendChild(iconBox);

        const body = createEl('div', 'quiz-card-body');
        body.appendChild(createEl('div', 'quiz-card-title', a.quizTitle));
        body.appendChild(
          createEl(
            'div',
            'quiz-card-author',
            a.category + ' · ' + a.difficulty + ' · ' + formatRelativeTime(a.submittedAt)
          )
        );
        body.appendChild(
          createEl(
            'div',
            'quiz-card-meta tnum',
            'Score: ' + a.score + '/' + a.totalQuestions + ' · Earned +' + a.pointsEarned + ' pts'
          )
        );
        card.appendChild(body);

        const ctaWrap = createEl('div', 'quiz-card-cta');
        const btn = createEl('button', 'btn-answer-quiz completed', 'Review Result');
        btn.type = 'button';
        btn.addEventListener('click', () => navigateTo('quiz', { quizId: a.quizId }));
        ctaWrap.appendChild(btn);
        card.appendChild(ctaWrap);
        frag.appendChild(card);
      }
      els.activityAnsweredList.replaceChildren(frag);
    }

    renderQuizList(
      els.activityPublishedList,
      published,
      'You have not published any quizzes yet.'
    );
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-nav');
        if (target) navigateTo(target);
      });
    });

    if (els.menuToggleBtn && els.headerDrawer) {
      els.menuToggleBtn.addEventListener('click', () => {
        const open = els.headerDrawer.classList.toggle('open');
        els.menuToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }

    if (els.globalToastClose) {
      els.globalToastClose.addEventListener('click', () => showToast(''));
    }

    if (els.heroPostQuizBtn) {
      els.heroPostQuizBtn.addEventListener('click', () => navigateTo('post'));
    }
    if (els.viewAllQuizzesBtn) {
      els.viewAllQuizzesBtn.addEventListener('click', () => navigateTo('quizzes'));
    }

    // Browse filters
    let searchTimer = null;
    if (els.quizSearchInput) {
      els.quizSearchInput.addEventListener('input', (e) => {
        state.browseFilters.q = e.target.value || '';
        clearTimeout(searchTimer);
        searchTimer = setTimeout(loadBrowseQuizzes, 220);
      });
    }
    if (els.quizCategoryFilter) {
      els.quizCategoryFilter.addEventListener('change', (e) => {
        state.browseFilters.category = e.target.value || 'All';
        loadBrowseQuizzes();
      });
    }
    if (els.quizSortSelect) {
      els.quizSortSelect.addEventListener('change', (e) => {
        state.browseFilters.sort = e.target.value || 'latest';
        loadBrowseQuizzes();
      });
    }
    document.querySelectorAll('[data-filter-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.browseFilters.difficulty = btn.getAttribute('data-filter-diff') || 'All';
        document.querySelectorAll('[data-filter-diff]').forEach((b) => b.classList.toggle('active', b === btn));
        loadBrowseQuizzes();
      });
    });

    // Post Quiz difficulty & add question
    document.querySelectorAll('[data-post-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.postForm.difficulty = btn.getAttribute('data-post-diff') || 'Easy';
        document.querySelectorAll('[data-post-diff]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    if (els.addQuestionBtn) {
      els.addQuestionBtn.addEventListener('click', () => {
        if (state.postForm.questions.length >= 20) {
          showPostError('Maximum of 20 questions per quiz reached.');
          return;
        }
        state.postForm.questions.push({ prompt: '', options: ['', '', '', ''], correctIndex: -1 });
        renderQuestionBuilder();
      });
    }

    if (els.previewQuizBtn) {
      els.previewQuizBtn.addEventListener('click', openPreviewModal);
    }
    if (els.closePreviewBtn && els.previewModal) {
      els.closePreviewBtn.addEventListener('click', () => els.previewModal.classList.remove('open'));
      els.previewModal.addEventListener('click', (e) => {
        if (e.target === els.previewModal) els.previewModal.classList.remove('open');
      });
    }

    if (els.postQuizForm) {
      els.postQuizForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        showPostError('');
        const validated = validateAndBuildQuizPayload();
        if (validated.error) {
          showPostError(validated.error);
          return;
        }
        els.publishQuizBtn.disabled = true;
        els.publishQuizBtn.textContent = 'Publishing...';

        const res = await apiFetchAuthenticated('/quizzes', {
          method: 'POST',
          body: validated.payload
        });

        els.publishQuizBtn.disabled = false;
        els.publishQuizBtn.textContent = 'Publish Quiz';

        if (!res.ok || !res.data || !res.data.quiz) {
          showPostError((res.data && res.data.error) || 'Failed to publish quiz.');
          return;
        }

        // Reset builder & open published quiz immediately
        els.postQuizForm.reset();
        state.postForm.difficulty = 'Easy';
        document.querySelectorAll('[data-post-diff]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-post-diff') === 'Easy');
        });
        state.postForm.questions = [{ prompt: '', options: ['', '', '', ''], correctIndex: -1 }];
        renderQuestionBuilder();

        showToast('Quiz published successfully!', 'success');
        navigateTo('quiz', { quizId: res.data.quiz.quizId });
      });
    }

    if (els.refreshLeaderboardBtn) {
      els.refreshLeaderboardBtn.addEventListener('click', loadLeaderboard);
    }

    // Profile name save
    if (els.profileNameForm) {
      els.profileNameForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = (els.profileNameInput.value || '').trim();
        const res = await apiFetchAuthenticated('/player/profile', {
          method: 'POST',
          body: { displayName: name }
        });
        if (!res.ok || !res.data || !res.data.player) {
          showToast((res.data && res.data.error) || 'Could not update display name.', 'error');
          return;
        }
        state.identity = Object.assign(state.identity, res.data.player);
        saveStoredIdentity(state.identity);
        updatePlayerDisplays();
        showToast('Display name updated to ' + state.identity.displayName + '.', 'success');
      });
    }

    // Recovery code generation & copy
    if (els.generateRecoveryBtn) {
      els.generateRecoveryBtn.addEventListener('click', async () => {
        els.generateRecoveryBtn.disabled = true;
        const res = await apiFetchAuthenticated('/player/recovery-code', { method: 'POST', body: {} });
        els.generateRecoveryBtn.disabled = false;
        if (!res.ok || !res.data || !res.data.recoveryCode) {
          showToast((res.data && res.data.error) || 'Could not generate recovery code.', 'error');
          return;
        }
        els.recoveryCodeValue.textContent = res.data.recoveryCode;
        els.recoveryCodeContainer.style.display = 'block';
        showToast('New recovery code generated. Save it somewhere safe!', 'success');
      });
    }

    if (els.copyRecoveryBtn) {
      els.copyRecoveryBtn.addEventListener('click', async () => {
        const code = els.recoveryCodeValue.textContent || '';
        if (!code) return;
        try {
          await navigator.clipboard.writeText(code);
          showToast('Recovery code copied to clipboard.', 'success');
        } catch {
          showToast('Copy the recovery code shown above.', 'warn');
        }
      });
    }

    // Recover identity
    if (els.recoverIdentityForm) {
      els.recoverIdentityForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = (els.recoverCodeInput.value || '').trim();
        if (!code) return;
        const res = await apiFetch('/player/recover', {
          method: 'POST',
          body: { recoveryCode: code }
        });
        if (!res.ok || !res.data || !res.data.player) {
          showToast((res.data && res.data.error) || 'Recovery code not found.', 'error');
          return;
        }
        state.identity = res.data.player;
        saveStoredIdentity(state.identity);
        els.recoverCodeInput.value = '';
        updatePlayerDisplays();
        showToast('Identity restored! Welcome back, ' + state.identity.displayName + '.', 'success');
        await loadBootstrap();
      });
    }
  }

  // ==================== BOOT ====================
  async function boot() {
    populateCategorySelects(DEFAULT_CATEGORIES);
    bindEvents();
    renderQuestionBuilder();

    await loadBootstrap();

    // Respect initial URL ?view=...&quiz=...
    try {
      const params = new URLSearchParams(window.location.search);
      const view = params.get('view');
      const quizId = params.get('quiz');
      if (quizId) {
        await navigateTo('quiz', { quizId });
      } else if (view && ['home', 'quizzes', 'post', 'leaderboard', 'activity', 'profile'].includes(view)) {
        await navigateTo(view);
      }
    } catch {
      // ignore query parsing errors
    }

    // Live presence heartbeat every 60s
    setInterval(() => {
      if (document.visibilityState === 'visible' && state.identity) {
        apiFetch('/player/heartbeat', { method: 'POST', body: {} }).then((res) => {
          if (res.ok && res.data && els.onlineCountText) {
            els.onlineCountText.textContent = formatNumber(res.data.onlineMembers || 1) + ' online';
          }
        }).catch(() => {});
      }
    }, 60000);
  }

  boot();
})();
