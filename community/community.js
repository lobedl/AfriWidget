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
    postDiffPointsHint: document.getElementById('postDiffPointsHint'),
    questionBuilderList: document.getElementById('questionBuilderList'),
    addQuestionBtn: document.getElementById('addQuestionBtn'),
    quizTotalPointsDisplay: document.getElementById('quizTotalPointsDisplay'),
    quizCreatorBonusBadge: document.getElementById('quizCreatorBonusBadge'),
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
    myRankPoints: document.getElementById('myRankPoints'),
    myRankQuizzes: document.getElementById('myRankQuizzes'),
    lbCycleLabel: document.getElementById('lbCycleLabel'),
    lbCountdownValue: document.getElementById('lbCountdownValue'),
    lbLastWinnersCard: document.getElementById('lbLastWinnersCard'),
    lbLastWinnersTitle: document.getElementById('lbLastWinnersTitle'),
    lbLastWinnersSub: document.getElementById('lbLastWinnersSub'),
    lbLastWinnersList: document.getElementById('lbLastWinnersList'),
    leaderboardBody: document.getElementById('leaderboardBody'),
    leaderboardPagination: document.getElementById('leaderboardPagination'),
    leaderboardCountText: document.getElementById('leaderboardCountText'),
    loadMoreLeaderboardBtn: document.getElementById('loadMoreLeaderboardBtn'),

    // Activity
    actTotalPoints: document.getElementById('actTotalPoints'),
    actQuizzesAnswered: document.getElementById('actQuizzesAnswered'),
    actQuizzesPublished: document.getElementById('actQuizzesPublished'),
    actTabAnswered: document.getElementById('actTabAnswered'),
    actTabPublished: document.getElementById('actTabPublished'),
    actAnsweredTabCount: document.getElementById('actAnsweredTabCount'),
    actPublishedTabCount: document.getElementById('actPublishedTabCount'),
    actPanelAnswered: document.getElementById('actPanelAnswered'),
    actPanelPublished: document.getElementById('actPanelPublished'),
    activityAnsweredList: document.getElementById('activityAnsweredList'),
    activityPublishedList: document.getElementById('activityPublishedList'),

    // Profile
    profileHeroHeading: document.getElementById('profileHeroHeading'),
    profileMemberLabel: document.getElementById('profileMemberLabel'),
    profilePointsReservedNote: document.getElementById('profilePointsReservedNote'),
    profStatCompleted: document.getElementById('profStatCompleted'),
    profStatCorrect: document.getElementById('profStatCorrect'),
    profStatContributions: document.getElementById('profStatContributions'),
    profStatRank: document.getElementById('profStatRank'),
    profilePlayerId: document.getElementById('profilePlayerId'),
    profilePoints: document.getElementById('profilePoints'),
    copyPlayerIdBtn: document.getElementById('copyPlayerIdBtn'),
    copyPlayerIdBtnText: document.getElementById('copyPlayerIdBtnText'),
    toggleEditProfileBtn: document.getElementById('toggleEditProfileBtn'),
    avatarEditProfileBtn: document.getElementById('avatarEditProfileBtn'),
    cancelEditProfileBtn: document.getElementById('cancelEditProfileBtn'),
    profileEditDrawer: document.getElementById('profileEditDrawer'),
    profAnonNotice: document.getElementById('profAnonNotice'),
    dismissProfNoticeBtn: document.getElementById('dismissProfNoticeBtn'),
    toggleSecurityBtn: document.getElementById('toggleSecurityBtn'),
    profSecurityBody: document.getElementById('profSecurityBody'),
    profileRecentActivityList: document.getElementById('profileRecentActivityList'),
    communityBreadcrumbList: document.getElementById('communityBreadcrumbList'),
    breadcrumbCommunityCrumb: document.getElementById('breadcrumbCommunityCrumb'),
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

  const DIFFICULTY_POINT_RANGES = {
    Easy: { min: 1, max: 3, defaultPoints: 2 },
    Medium: { min: 3, max: 6, defaultPoints: 4 },
    Hard: { min: 6, max: 10, defaultPoints: 8 }
  };
  const WRONG_ANSWER_PENALTY = 1;
  const POINTS_PER_QUESTION_ADDED = 2;

  function getDifficultyPointRange(difficulty) {
    return DIFFICULTY_POINT_RANGES[difficulty] || DIFFICULTY_POINT_RANGES.Easy;
  }

  let state = {
    view: 'home',
    identity: null, // { playerId, playerKey, displayName, totalPoints, ... }
    myRank: null,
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
        { prompt: '', options: ['', '', '', ''], correctIndex: -1, pointsValue: DIFFICULTY_POINT_RANGES.Easy.defaultPoints }
      ]
    },
    activeQuiz: null, // { quiz, questions, existingSubmission, comments }
    activeQuestionIdx: 0,
    selectedAnswers: [],
    commentsExpanded: false,
    leaderboard: {
      rows: [],
      limit: 25,
      totalPlayers: 0,
      hasMore: false,
      loading: false,
      reqSeq: 0,
      cycle: null,
      clockOffsetMs: 0,
      timerId: null,
      autoRefreshTriggeredForCycle: null
    }
  };

  let activeNavSeq = 0;
  let browseReqSeq = 0;

  function preserveScrollPosition(fn) {
    const prevX = window.scrollX || window.pageXOffset || 0;
    const prevY = window.scrollY || window.pageYOffset || 0;
    const result = fn();
    const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const targetY = Math.min(prevY, maxY);
    if (Math.abs((window.scrollY || window.pageYOffset || 0) - targetY) > 1) {
      window.scrollTo({ left: prevX, top: targetY, behavior: 'auto' });
    }
    return result;
  }

  function safeReplaceChildren(container, nodes) {
    if (!container) return;
    const active = document.activeElement;
    if (active && active !== document.body && container.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    const viewSec = container.closest('.view-section');
    const isVisible = !viewSec || viewSec.classList.contains('active');
    const apply = () => {
      if (Array.isArray(nodes)) {
        container.replaceChildren(...nodes);
      } else {
        container.replaceChildren(nodes);
      }
    };
    if (isVisible) {
      preserveScrollPosition(apply);
    } else {
      apply();
    }
  }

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
      if (!els.globalToast.classList.contains('visible')) return;
      preserveScrollPosition(() => {
        els.globalToast.className = 'toast-banner';
      });
      return;
    }
    preserveScrollPosition(() => {
      els.globalToastText.textContent = msg;
      els.globalToast.className = 'toast-banner visible ' + type;
    });
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function formatSignedPoints(n) {
    const num = Number(n || 0);
    if (num > 0) return '+' + formatNumber(num);
    if (num < 0) return formatNumber(num);
    return '0';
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
    if (Number(expiresAt) >= 4102444800000) return 'No expiry';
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
    const totalPts = Number(p.totalPoints || 0);
    const reservedPts = Math.max(0, Number(p.reservedPoints || 0));
    const availPts = p.availablePoints !== undefined ? Number(p.availablePoints) : Math.max(0, totalPts - reservedPts);
    if (els.barDisplayName) els.barDisplayName.textContent = p.displayName || 'Learner';
    if (els.barTotalPoints) els.barTotalPoints.textContent = formatNumber(totalPts);
    if (els.headerPointsVal) {
      els.headerPointsVal.textContent = reservedPts > 0
        ? `${formatNumber(availPts)} avail · ${formatNumber(reservedPts)} held`
        : `${formatNumber(totalPts)} pts`;
    }
    if (els.profilePlayerId) els.profilePlayerId.textContent = p.playerId || '—';
    if (els.profilePoints) {
      els.profilePoints.textContent = formatNumber(totalPts);
    }
    if (els.profilePointsReservedNote) {
      if (reservedPts > 0) {
        els.profilePointsReservedNote.textContent =
          formatNumber(availPts) + ' available · ' + formatNumber(reservedPts) + ' held in auctions';
        els.profilePointsReservedNote.hidden = false;
      } else {
        els.profilePointsReservedNote.textContent = '';
        els.profilePointsReservedNote.hidden = true;
      }
    }
    if (els.profileMemberLabel) {
      const dName = String(p.displayName || '').trim();
      const hasCustomName = dName && !/^Learner_/i.test(dName);
      els.profileMemberLabel.textContent = hasCustomName ? (dName + ' · Anonymous Member') : 'Anonymous Member';
    }
    if (els.profStatCompleted) {
      els.profStatCompleted.textContent = formatNumber(p.quizzesAnswered || 0);
    }
    if (els.profStatCorrect) {
      els.profStatCorrect.textContent = formatNumber(p.correctAnswers || 0);
    }
    if (els.profStatContributions) {
      els.profStatContributions.textContent = formatNumber(p.quizzesPublished || 0);
    }
    if (els.profStatRank) {
      els.profStatRank.textContent = state.myRank ? ('#' + formatNumber(state.myRank)) : '#-';
    }
    if (els.profileNameInput && !els.profileNameInput.matches(':focus')) {
      els.profileNameInput.value = p.displayName || '';
    }
  }

  function updateCommunityBreadcrumb(viewName) {
    const list = els.communityBreadcrumbList;
    const communityCrumb = els.breadcrumbCommunityCrumb;
    if (!list || !communityCrumb) return;

    const existingSep = list.querySelector('[data-dynamic-crumb="sep"]');
    const existingLeaf = list.querySelector('[data-dynamic-crumb="leaf"]');
    if (existingSep) existingSep.remove();
    if (existingLeaf) existingLeaf.remove();

    const subLabelMap = {
      profile: 'Profile',
      leaderboard: 'Leaderboard',
      activity: 'My Activity',
      post: 'Post a Quiz'
    };
    const subLabel = subLabelMap[viewName] || '';

    if (subLabel) {
      communityCrumb.className = '';
      const link = createEl('a', 'breadcrumb-link', 'Community');
      link.href = '/community/';
      link.addEventListener('click', (e) => {
        e.preventDefault();
        navigateTo('home');
      });
      communityCrumb.replaceChildren(link);

      const sep = createEl('li', 'breadcrumb-sep');
      sep.setAttribute('aria-hidden', 'true');
      sep.setAttribute('data-dynamic-crumb', 'sep');
      const chev = svgEl('svg', { width: '12', height: '12', fill: 'none', stroke: 'currentColor', viewBox: '0 0 24 24' });
      chev.appendChild(svgEl('path', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-width': '2', d: 'M9 5l7 7-7 7' }));
      sep.appendChild(chev);

      const leaf = createEl('li', 'breadcrumb-current', subLabel);
      leaf.setAttribute('data-dynamic-crumb', 'leaf');
      list.appendChild(sep);
      list.appendChild(leaf);
    } else {
      communityCrumb.className = 'breadcrumb-current';
      communityCrumb.textContent = 'Community';
    }
  }

  function setEditProfileDrawerOpen(open) {
    if (!els.profileEditDrawer) return;
    els.profileEditDrawer.hidden = !open;
    if (els.toggleEditProfileBtn) {
      els.toggleEditProfileBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (open && els.profileNameInput) {
      setTimeout(() => {
        els.profileNameInput.focus();
        els.profileNameInput.select();
      }, 30);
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
      const pageType = document.body ? document.body.getAttribute('data-community-page') : '';
      if (pageType === 'quizzes' && viewName === 'quizzes' && !quizId) {
        if (window.location.search) {
          window.history.replaceState({}, '', window.location.pathname);
        }
        return;
      }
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
    const targetSection = document.getElementById('view-' + viewName);
    if (!targetSection) {
      const dest = new URL('/community/', window.location.origin);
      if (options.quizId) {
        dest.searchParams.set('quiz', options.quizId);
      } else if (viewName && viewName !== 'home') {
        dest.searchParams.set('view', viewName);
      }
      window.location.href = dest.pathname + dest.search;
      return;
    }

    const navSeq = ++activeNavSeq;
    state.view = viewName;
    if (els.headerDrawer) {
      els.headerDrawer.classList.remove('open');
    }
    if (els.menuToggleBtn) {
      els.menuToggleBtn.setAttribute('aria-expanded', 'false');
    }

    const active = document.activeElement;
    if (active && active !== document.body && typeof active.blur === 'function') {
      if (active.closest('.view-section')) {
        active.blur();
      }
    }

    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === 'view-' + viewName);
    });
    setActiveNavHighlight(viewName);
    updateCommunityBreadcrumb(viewName);
    syncUrlState(viewName, options.quizId || null);

    if (!options.preserveScroll) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }

    if (viewName === 'home') {
      await loadBootstrap();
    } else if (viewName === 'quizzes') {
      await loadBrowseQuizzes();
    } else if (viewName === 'post') {
      renderQuestionBuilder();
    } else if (viewName === 'quiz' && options.quizId) {
      await openPublishedQuiz(options.quizId, navSeq);
    } else if (viewName === 'leaderboard') {
      await loadLeaderboard();
    } else if (viewName === 'activity') {
      await loadActivity();
    } else if (viewName === 'profile') {
      await loadProfileDetails();
    }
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

    const ptsNum = Number(q.pointsReward || 0);
    const ptsItem = createEl('span', 'quiz-meta-item');
    ptsItem.appendChild(createSmallIcon('star'));
    ptsItem.appendChild(createEl('span', null, ptsNum + ' ' + (ptsNum === 1 ? 'point' : 'points')));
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

  function buildHomeQuizCard(q) {
    const card = createEl('article', 'quiz-card');

    const iconBox = createEl('div', 'quiz-cat-icon');
    iconBox.appendChild(createCategoryIcon(q.category));
    card.appendChild(iconBox);

    const body = createEl('div', 'quiz-card-body');
    body.appendChild(createEl('h3', 'quiz-card-title', q.title));

    const meta = createEl('div', 'quiz-card-meta tnum');
    
    const catDiff = createEl('span', null, (q.category || 'Science') + ' • ' + (q.difficulty || 'Medium'));
    meta.appendChild(catDiff);

    meta.appendChild(createEl('span', null, '|'));

    const homePts = Number(q.pointsReward || 0);
    const ptsItem = createEl('span', 'quiz-meta-item');
    ptsItem.appendChild(createSmallIcon('star'));
    ptsItem.appendChild(createEl('span', null, homePts + ' ' + (homePts === 1 ? 'pt' : 'pts')));
    meta.appendChild(ptsItem);

    meta.appendChild(createEl('span', null, '|'));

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

  function buildBrowseQuizCard(q) {
    const card = createEl('article', 'quiz-card');

    const iconBox = createEl('div', 'quiz-cat-icon');
    iconBox.appendChild(createCategoryIcon(q.category));
    card.appendChild(iconBox);

    const body = createEl('div', 'quiz-card-body');
    body.appendChild(createEl('h3', 'quiz-card-title', q.title));

    const authorLine = createEl('div', 'quiz-card-author');
    authorLine.appendChild(createEl('span', null, 'by ' + (q.creatorName || 'Learner')));
    authorLine.appendChild(createEl('span', null, '•'));
    authorLine.appendChild(createEl('span', null, q.category || 'General'));
    body.appendChild(authorLine);

    const meta = createEl('div', 'quiz-card-meta tnum');

    const qItem = createEl('span', 'quiz-meta-item');
    qItem.appendChild(createSmallIcon('doc'));
    qItem.appendChild(createEl('span', null, q.questionCount + ' question' + (q.questionCount === 1 ? '' : 's')));
    meta.appendChild(qItem);

    const sep1 = createEl('span', 'quiz-meta-sep', '|');
    sep1.setAttribute('aria-hidden', 'true');
    meta.appendChild(sep1);

    const ptsNum = Number(q.pointsReward || 0);
    const ptsItem = createEl('span', 'quiz-meta-item');
    ptsItem.appendChild(createSmallIcon('star'));
    ptsItem.appendChild(createEl('span', null, ptsNum + ' ' + (ptsNum === 1 ? 'pt' : 'pts')));
    meta.appendChild(ptsItem);

    const sep2 = createEl('span', 'quiz-meta-sep', '|');
    sep2.setAttribute('aria-hidden', 'true');
    meta.appendChild(sep2);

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

  function renderQuizList(container, quizzes, emptyText, mode = false) {
    if (!container) return;
    if (!quizzes || quizzes.length === 0) {
      safeReplaceChildren(container, createEl('div', 'empty-state', emptyText));
      return;
    }
    const isHome = mode === true || mode === 'home';
    const isBrowse = mode === 'browse';
    const frag = document.createDocumentFragment();
    const listToRender = isHome ? quizzes.slice(0, 3) : quizzes;
    for (const q of listToRender) {
      if (isHome) frag.appendChild(buildHomeQuizCard(q));
      else if (isBrowse) frag.appendChild(buildBrowseQuizCard(q));
      else frag.appendChild(buildQuizCard(q));
    }
    safeReplaceChildren(container, frag);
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
    } else if (stored) {
      // Stored identity didn't match active DB (e.g. switched to fresh DB); clear stale local credentials without creating a bot/guest row on read-only page load
      clearStoredIdentity();
    }

    updatePlayerDisplays();
    state.answeredQuizzes = d.answeredQuizzes || {};
    state.latestQuizzes = d.latestQuizzes || [];

    const stats = d.stats || {};
    if (els.onlineCountText) els.onlineCountText.textContent = formatNumber(stats.onlineMembers || 1) + ' online';
    if (els.statTotalPoints) els.statTotalPoints.textContent = formatNumber(stats.totalPoints || 0);
    if (els.statActiveMembers) els.statActiveMembers.textContent = formatNumber(stats.activeMembers || 0);
    if (els.statPublishedQuizzes) els.statPublishedQuizzes.textContent = formatNumber(stats.publishedQuizzes || 0);

    if (d.leaderboardCycle) {
      startLeaderboardCountdown(d.leaderboardCycle);
    }

    renderQuizList(
      els.homeQuizzesList,
      state.latestQuizzes,
      'No quizzes published yet. Click "Post a Quiz +" above to create the first community challenge!',
      'home'
    );
  }

  async function loadBrowseQuizzes() {
    const reqSeq = ++browseReqSeq;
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
    if (reqSeq !== browseReqSeq) return;
    if (!res.ok) {
      const errMsg = (res.data && res.data.error) || 'Failed to load quizzes from the database. Please refresh and try again.';
      safeReplaceChildren(els.allQuizzesList, createEl('div', 'empty-state', errMsg));
      showToast('Failed to load quizzes list.', 'error');
      return;
    }
    if (res.data.answeredQuizzes) {
      state.answeredQuizzes = res.data.answeredQuizzes;
    }
    renderQuizList(
      els.allQuizzesList,
      res.data.quizzes || [],
      'No quizzes match your current filters. Try clearing your search or post a new quiz!',
      'browse'
    );
  }

  // ==================== POST A QUIZ BUILDER ====================
  function computeDraftTotalPoints() {
    const range = getDifficultyPointRange(state.postForm.difficulty);
    let total = 0;
    for (const q of state.postForm.questions) {
      const val = Number(q && q.pointsValue);
      if (Number.isInteger(val) && val >= range.min && val <= range.max) {
        total += val;
      }
    }
    return total;
  }

  function updateTotalQuizPointsDisplay() {
    const total = computeDraftTotalPoints();
    if (els.quizTotalPointsDisplay) {
      els.quizTotalPointsDisplay.textContent = formatNumber(total) + (total === 1 ? ' point' : ' points');
    }
    if (els.quizCreatorBonusBadge) {
      const qCount = state.postForm.questions.length;
      const earnPts = qCount * POINTS_PER_QUESTION_ADDED;
      els.quizCreatorBonusBadge.textContent = 'You earn +' + formatNumber(earnPts) + ' pts';
    }
  }

  function syncQuestionPointRangesForDifficulty(difficulty) {
    const range = getDifficultyPointRange(difficulty);
    if (els.postDiffPointsHint) {
      els.postDiffPointsHint.textContent =
        difficulty + ': ' + range.min + '–' + range.max + ' pts per question · Wrong answers deduct ' + WRONG_ANSWER_PENALTY + ' pt per question.';
    }
    state.postForm.questions.forEach((q) => {
      const raw = Number(q.pointsValue);
      q.pointsValue = Number.isFinite(raw)
        ? Math.max(range.min, Math.min(range.max, Math.round(raw)))
        : range.defaultPoints;
    });
    if (els.questionBuilderList) {
      const inputs = els.questionBuilderList.querySelectorAll('.q-points-input');
      const hints = els.questionBuilderList.querySelectorAll('.q-points-range-hint');
      inputs.forEach((input, idx) => {
        input.min = String(range.min);
        input.max = String(range.max);
        if (state.postForm.questions[idx]) {
          input.value = String(state.postForm.questions[idx].pointsValue);
          input.setAttribute(
            'aria-label',
            'Points for Question ' + (idx + 1) + ' (' + range.min + ' to ' + range.max + ')'
          );
        }
        input.classList.remove('is-invalid');
      });
      hints.forEach((hint) => {
        hint.textContent = '(' + range.min + '–' + range.max + ')';
      });
    }
    updateTotalQuizPointsDisplay();
  }

  function buildQuestionCard(q, qIdx) {
    const range = getDifficultyPointRange(state.postForm.difficulty);
    if (q.pointsValue === undefined || q.pointsValue === null) {
      q.pointsValue = range.defaultPoints;
    }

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
    delBtn.addEventListener('click', (e) => {
      e.preventDefault();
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
    selectEl.style.minWidth = '150px';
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
      dotBtn.addEventListener('click', (e) => {
        e.preventDefault();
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
    const ansField = createEl('div', 'q-footer-field');
    ansField.appendChild(createEl('span', 'q-correct-label', 'Correct Answer:'));
    ansField.appendChild(selectEl);
    footer.appendChild(ansField);

    const ptsField = createEl('div', 'q-footer-field');
    const ptsLabel = createEl('label', 'q-correct-label', 'Points:');
    ptsLabel.setAttribute('for', 'qPoints_' + qIdx);
    ptsField.appendChild(ptsLabel);

    const ptsInput = createEl('input', 'q-points-input tnum');
    ptsInput.type = 'number';
    ptsInput.id = 'qPoints_' + qIdx;
    ptsInput.min = String(range.min);
    ptsInput.max = String(range.max);
    ptsInput.step = '1';
    ptsInput.inputMode = 'numeric';
    ptsInput.required = true;
    ptsInput.value = Number.isFinite(Number(q.pointsValue)) ? String(q.pointsValue) : String(range.defaultPoints);
    ptsInput.setAttribute('aria-label', 'Points for Question ' + (qIdx + 1) + ' (' + range.min + ' to ' + range.max + ')');

    ptsInput.addEventListener('input', (e) => {
      const activeRange = getDifficultyPointRange(state.postForm.difficulty);
      const rawStr = String(e.target.value || '').trim();
      if (!rawStr) {
        state.postForm.questions[qIdx].pointsValue = NaN;
        ptsInput.classList.add('is-invalid');
        updateTotalQuizPointsDisplay();
        return;
      }
      const parsed = Number(rawStr);
      state.postForm.questions[qIdx].pointsValue = parsed;
      const valid = Number.isInteger(parsed) && parsed >= activeRange.min && parsed <= activeRange.max;
      ptsInput.classList.toggle('is-invalid', !valid);
      updateTotalQuizPointsDisplay();
    });

    ptsInput.addEventListener('change', (e) => {
      const activeRange = getDifficultyPointRange(state.postForm.difficulty);
      const rawStr = String(e.target.value || '').trim();
      const raw = Number(rawStr);
      let clamped;
      if (!rawStr || !Number.isFinite(raw)) {
        clamped = activeRange.defaultPoints;
      } else {
        clamped = Math.max(activeRange.min, Math.min(activeRange.max, Math.round(raw)));
      }
      if (rawStr && raw !== clamped) {
        showToast(
          state.postForm.difficulty + ' question points must be between ' + activeRange.min + ' and ' + activeRange.max + '.',
          'warn'
        );
      }
      state.postForm.questions[qIdx].pointsValue = clamped;
      ptsInput.value = String(clamped);
      ptsInput.classList.remove('is-invalid');
      updateTotalQuizPointsDisplay();
    });

    ptsField.appendChild(ptsInput);
    ptsField.appendChild(createEl('span', 'q-points-range-hint tnum', '(' + range.min + '–' + range.max + ')'));
    footer.appendChild(ptsField);
    card.appendChild(footer);

    return card;
  }

  function renderQuestionBuilder() {
    if (!els.questionBuilderList) return;
    const frag = document.createDocumentFragment();
    state.postForm.questions.forEach((q, qIdx) => {
      frag.appendChild(buildQuestionCard(q, qIdx));
    });
    safeReplaceChildren(els.questionBuilderList, frag);
    updateTotalQuizPointsDisplay();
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
    const pointRange = getDifficultyPointRange(difficulty);
    const expiryDays = Number(els.quizExpirySelect.value || 7);

    if (title.length < 4) return { error: 'Please enter a Quiz Title (at least 4 characters).' };
    if (!category) return { error: 'Please select a Category for your quiz.' };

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
      const qPoints = Number(rawQ.pointsValue);
      if (!Number.isInteger(qPoints) || qPoints < pointRange.min || qPoints > pointRange.max) {
        return {
          error:
            'Question ' + (i + 1) + ' points for ' + difficulty + ' difficulty must be between ' +
            pointRange.min + ' and ' + pointRange.max + '.'
        };
      }
      cleanQuestions.push({ prompt, options: filled, correctIndex: mappedCorrect, pointsValue: qPoints });
    }

    const totalPoints = cleanQuestions.reduce((sum, item) => sum + item.pointsValue, 0);

    return {
      payload: {
        title,
        description: description || 'Test your knowledge! Answer all questions correctly and earn points.',
        category,
        difficulty,
        pointsReward: totalPoints,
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
    strip.appendChild(createEl('div', 'pq-strip-cell', p.pointsReward + ' Total ' + (p.pointsReward === 1 ? 'Point' : 'Points')));
    strip.appendChild(createEl('div', 'pq-strip-cell', 'Expires in ' + p.expiryDays + ' days'));
    card.appendChild(strip);

    p.questions.forEach((q, idx) => {
      const qHead = createEl('div', 'pq-question-head');
      qHead.appendChild(createEl('span', 'pq-progress-badge tnum', 'Question ' + (idx + 1) + ' of ' + p.questions.length));
      qHead.appendChild(createEl('span', 'pq-point-badge tnum', q.pointsValue + (q.pointsValue === 1 ? ' point' : ' points')));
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
    els.previewModal.scrollTop = 0;
  }

  // ==================== PUBLISHED QUIZ INTERFACE ====================
  async function openPublishedQuiz(quizId, navSeq) {
    if (!els.publishedQuizContainer) return;
    safeReplaceChildren(els.publishedQuizContainer, createEl('div', 'empty-state', 'Loading quiz...'));

    if (navSeq !== undefined && navSeq !== activeNavSeq) return;
    const res = await apiFetch('/quizzes/' + encodeURIComponent(quizId));
    if (navSeq !== undefined && navSeq !== activeNavSeq) return;
    if (!res.ok) {
      safeReplaceChildren(
        els.publishedQuizContainer,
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

    const hasPageH1 = Boolean(document.querySelector('main h1'));
    card.appendChild(createEl(hasPageH1 ? 'h2' : 'h1', 'pq-title', quiz.title));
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
    const quizTotalPts = Number(quiz.pointsReward || 0);
    c2.appendChild(createEl('span', null, quizTotalPts + ' ' + (quizTotalPts === 1 ? 'Point' : 'Points')));
    strip.appendChild(c2);

    const c3 = createEl('div', 'pq-strip-cell');
    c3.appendChild(createSmallIcon('bars'));
    c3.lastChild.style.width = '18px';
    c3.lastChild.style.height = '18px';
    c3.appendChild(createEl('span', null, formatExpiryText(quiz.expiresAt)));
    strip.appendChild(c3);

    card.appendChild(strip);

    if (!existing && !quiz.expired) {
      card.appendChild(
        createEl(
          'div',
          'pq-scoring-note tnum',
          'Correct answers earn each question’s points · Wrong answers deduct ' + WRONG_ANSWER_PENALTY + ' pt per question.'
        )
      );
    }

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

      const earnedPts = Number(existing.pointsEarned || 0);
      const k2 = createEl('div', 'result-kpi');
      k2.appendChild(createEl('div', 'result-kpi-label', 'Points Earned'));
      k2.appendChild(createEl('div', 'result-kpi-val' + (earnedPts < 0 ? ' negative' : ''), formatSignedPoints(earnedPts)));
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
        const qVal = Number(qr.pointsValue !== undefined ? qr.pointsValue : (q.pointsValue || 0));
        const delta = typeof qr.pointsDelta === 'number'
          ? qr.pointsDelta
          : (qr.isCorrect ? qVal : -WRONG_ANSWER_PENALTY);
        const statusText = qr.isCorrect
          ? ('Correct (+' + qVal + (qVal === 1 ? ' pt)' : ' pts)'))
          : ('Incorrect (' + formatSignedPoints(delta) + (Math.abs(delta) === 1 ? ' pt)' : ' pts)'));
        item.appendChild(createEl('span', 'review-status tnum', statusText));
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

      let stepDotRefs = [];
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
          dot.addEventListener('click', (e) => {
            e.preventDefault();
            if (state.activeQuestionIdx === i) return;
            state.activeQuestionIdx = i;
            renderPublishedQuiz();
          });
          stepDotRefs.push(dot);
          pills.appendChild(dot);
        });
        card.appendChild(pills);
      }

      card.appendChild(createEl('div', 'pq-question-prompt', curQ.prompt));

      const optList = createEl('div', 'pq-options-list');
      const optBtnRefs = [];
      let primaryActionBtn = null;

      function syncPrimaryActionButton() {
        if (!primaryActionBtn) return;
        const allAnsweredNow = state.selectedAnswers.every((a) => a !== null);
        const showSubmit = !(idx < questions.length - 1 && !allAnsweredNow);
        primaryActionBtn.textContent = showSubmit ? 'Submit Answer' : 'Next Question';
        primaryActionBtn.setAttribute('data-action-mode', showSubmit ? 'submit' : 'next');
      }

      curQ.options.forEach((optTxt, oIdx) => {
        const isSel = state.selectedAnswers[idx] === oIdx;
        const optBtn = createEl('button', 'pq-option-btn' + (isSel ? ' selected' : ''));
        optBtn.type = 'button';
        optBtn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
        optBtn.appendChild(createEl('span', 'pq-option-circle'));
        optBtn.appendChild(createEl('span', null, optTxt));
        optBtn.addEventListener('click', (e) => {
          e.preventDefault();
          state.selectedAnswers[idx] = oIdx;
          optBtnRefs.forEach((btnEl, btnIdx) => {
            const activeOpt = btnIdx === oIdx;
            btnEl.classList.toggle('selected', activeOpt);
            btnEl.setAttribute('aria-pressed', activeOpt ? 'true' : 'false');
          });
          if (stepDotRefs[idx]) {
            stepDotRefs[idx].classList.add('answered');
          }
          syncPrimaryActionButton();
        });
        optBtnRefs.push(optBtn);
        optList.appendChild(optBtn);
      });
      card.appendChild(optList);

      const navRow = createEl('div', 'pq-nav-actions');
      if (idx > 0) {
        const prevBtn = createEl('button', 'btn-secondary-outline', 'Previous');
        prevBtn.type = 'button';
        prevBtn.addEventListener('click', (e) => {
          e.preventDefault();
          state.activeQuestionIdx = idx - 1;
          renderPublishedQuiz();
        });
        navRow.appendChild(prevBtn);
      }

      primaryActionBtn = createEl('button', 'btn-primary-full', 'Next Question');
      primaryActionBtn.type = 'button';
      syncPrimaryActionButton();
      primaryActionBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (primaryActionBtn.getAttribute('data-action-mode') === 'submit') {
          handleSubmitQuizAnswers(primaryActionBtn);
          return;
        }
        if (state.selectedAnswers[idx] === null) {
          showToast('Please select an answer option first.', 'warn');
          return;
        }
        state.activeQuestionIdx = idx + 1;
        renderPublishedQuiz();
      });
      navRow.appendChild(primaryActionBtn);
      card.appendChild(navRow);
    }

    // Social Footer (Comments & Likes matching Reference Image 1)
    const footer = createEl('div', 'pq-footer-social tnum');
    const cmtBtn = createEl('button', 'social-action-btn');
    cmtBtn.type = 'button';
    cmtBtn.setAttribute('aria-expanded', state.commentsExpanded ? 'true' : 'false');
    cmtBtn.appendChild(createSmallIcon('comment'));
    cmtBtn.lastChild.style.width = '18px';
    cmtBtn.lastChild.style.height = '18px';
    const cmtCountSpan = createEl('span', null, (quiz.commentsCount || 0) + ' comment' + (quiz.commentsCount === 1 ? '' : 's'));
    cmtBtn.appendChild(cmtCountSpan);
    footer.appendChild(cmtBtn);

    const likeBtn = createEl('button', 'social-action-btn' + (quiz.likedByMe ? ' liked' : ''));
    likeBtn.type = 'button';
    likeBtn.setAttribute('aria-pressed', quiz.likedByMe ? 'true' : 'false');
    likeBtn.appendChild(createSmallIcon('thumb'));
    likeBtn.lastChild.style.width = '18px';
    likeBtn.lastChild.style.height = '18px';
    const likeCountSpan = createEl('span', null, (quiz.likesCount || 0) + ' like' + (quiz.likesCount === 1 ? '' : 's'));
    likeBtn.appendChild(likeCountSpan);
    likeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      handleToggleLike(quiz.quizId, likeBtn, likeCountSpan);
    });
    footer.appendChild(likeBtn);
    card.appendChild(footer);

    const commentsHost = createEl('div', 'comments-drawer-host');
    card.appendChild(commentsHost);

    function renderCommentsSection() {
      cmtCountSpan.textContent = (quiz.commentsCount || 0) + ' comment' + (quiz.commentsCount === 1 ? '' : 's');
      cmtBtn.setAttribute('aria-expanded', state.commentsExpanded ? 'true' : 'false');
      if (!state.commentsExpanded) {
        safeReplaceChildren(commentsHost, []);
        return;
      }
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
          renderCommentsSection();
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
      safeReplaceChildren(commentsHost, drawer);
    }

    cmtBtn.addEventListener('click', (e) => {
      e.preventDefault();
      state.commentsExpanded = !state.commentsExpanded;
      renderCommentsSection();
    });

    if (state.commentsExpanded) {
      renderCommentsSection();
    }

    safeReplaceChildren(els.publishedQuizContainer, card);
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
      const earned = Number(result.pointsEarned || 0);
      const toastMsg = earned > 0
        ? ('Quiz submitted! You earned ' + formatSignedPoints(earned) + (earned === 1 ? ' point.' : ' points.'))
        : (earned < 0
          ? ('Quiz submitted. Score change: ' + formatSignedPoints(earned) + (Math.abs(earned) === 1 ? ' point' : ' points') + ' (-1 pt per wrong answer).')
          : 'Quiz submitted! Net points: 0.');
      showToast(toastMsg, earned >= 0 ? 'success' : 'warn');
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

  async function handleToggleLike(quizId, likeBtn, likeCountSpan) {
    const res = await apiFetchAuthenticated('/quizzes/' + encodeURIComponent(quizId) + '/like', { method: 'POST', body: {} });
    if (res.ok && state.activeQuiz && state.activeQuiz.quiz) {
      const liked = Boolean(res.data.liked);
      const likesCount = Number(res.data.likesCount || 0);
      state.activeQuiz.quiz.likedByMe = liked;
      state.activeQuiz.quiz.likesCount = likesCount;
      if (likeBtn && likeBtn.isConnected) {
        likeBtn.classList.toggle('liked', liked);
        likeBtn.setAttribute('aria-pressed', liked ? 'true' : 'false');
        if (likeCountSpan) {
          likeCountSpan.textContent = likesCount + ' like' + (likesCount === 1 ? '' : 's');
        }
      } else {
        renderPublishedQuiz();
      }
    }
  }

  // ==================== LEADERBOARD & ACTIVITY ====================
  function formatCountdownParts(msRemaining) {
    const safe = Math.max(0, Math.floor(msRemaining / 1000));
    const days = Math.floor(safe / 86400);
    const hours = Math.floor((safe % 86400) / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    const pad = (n) => (n < 10 ? '0' + n : String(n));
    return pad(days) + 'd ' + pad(hours) + 'h ' + pad(mins) + 'm ' + pad(secs) + 's';
  }

  function tickLeaderboardCountdown() {
    const lb = state.leaderboard;
    if (!lb.cycle || !els.lbCountdownValue) return;
    const serverNowEstimate = Date.now() + lb.clockOffsetMs;
    const remaining = Number(lb.cycle.endsAt || 0) - serverNowEstimate;
    els.lbCountdownValue.textContent = formatCountdownParts(remaining);
    if (remaining <= 0 && lb.autoRefreshTriggeredForCycle !== lb.cycle.cycleNumber && !lb.loading) {
      lb.autoRefreshTriggeredForCycle = lb.cycle.cycleNumber;
      loadLeaderboard(false);
    }
  }

  function startLeaderboardCountdown(cycle) {
    const lb = state.leaderboard;
    if (cycle && Number.isFinite(Number(cycle.endsAt))) {
      lb.cycle = cycle;
      if (Number.isFinite(Number(cycle.serverNow))) {
        lb.clockOffsetMs = Number(cycle.serverNow) - Date.now();
      }
      if (els.lbCycleLabel) {
        els.lbCycleLabel.textContent = 'Season ' + formatNumber(cycle.cycleNumber || 1) + ' · Resets Every 4 Days';
      }
    }
    tickLeaderboardCountdown();
    if (!lb.timerId) {
      lb.timerId = setInterval(tickLeaderboardCountdown, 1000);
    }
  }

  function renderLastCycleWinners(lastCycle) {
    if (!els.lbLastWinnersCard || !els.lbLastWinnersList) return;
    if (!lastCycle || !Array.isArray(lastCycle.winners) || lastCycle.winners.length === 0) {
      els.lbLastWinnersCard.hidden = true;
      return;
    }
    els.lbLastWinnersCard.hidden = false;
    if (els.lbLastWinnersTitle) {
      els.lbLastWinnersTitle.textContent = 'Season ' + formatNumber(lastCycle.cycleNumber) + ' Winners';
    }
    if (els.lbLastWinnersSub) {
      els.lbLastWinnersSub.textContent = formatNumber(lastCycle.totalPrizePoints || 0) + ' pts awarded';
    }
    const frag = document.createDocumentFragment();
    for (const w of lastCycle.winners) {
      const chip = createEl('div', 'lb-winner-chip');
      const left = createEl('div', 'lb-winner-left');
      const rClass = w.rank >= 1 && w.rank <= 3 ? ' rank-' + w.rank : '';
      left.appendChild(createEl('span', 'lb-rank-badge' + rClass, formatNumber(w.rank)));
      const nm = createEl('span', 'lb-winner-name', w.playerName);
      nm.title = w.playerName;
      left.appendChild(nm);
      chip.appendChild(left);
      chip.appendChild(createEl('span', 'lb-winner-prize', '+' + formatNumber(w.prizePoints) + ' pts'));
      frag.appendChild(chip);
    }
    safeReplaceChildren(els.lbLastWinnersList, frag);
  }

  function buildLeaderboardRow(row) {
    const tr = createEl('tr', row.isMe ? 'is-me' : '');

    const rankTd = createEl('td', 'lb-col-rank');
    const rankClass = row.rank >= 1 && row.rank <= 3 ? ' rank-' + row.rank : '';
    rankTd.appendChild(createEl('span', 'lb-rank-badge' + rankClass, formatNumber(row.rank)));
    tr.appendChild(rankTd);

    const nameTd = createEl('td', 'lb-col-player');
    const playerWrap = createEl('div', 'lb-player-cell');
    const nameEl = createEl('span', 'lb-player-name', row.displayName);
    nameEl.title = row.displayName;
    playerWrap.appendChild(nameEl);
    if (row.isMe) {
      playerWrap.appendChild(createEl('span', 'lb-you-tag', '(You)'));
    }
    if (row.prizePreview && row.prizePreview > 0) {
      const prizeBadge = createEl('span', 'lb-row-prize tnum', '+' + formatNumber(row.prizePreview));
      prizeBadge.title = 'Projected prize at season reset: +' + formatNumber(row.prizePreview) + ' pts';
      playerWrap.appendChild(prizeBadge);
    }
    nameTd.appendChild(playerWrap);
    tr.appendChild(nameTd);

    const scoreVal = typeof row.cyclePoints === 'number' ? row.cyclePoints : row.totalPoints;
    tr.appendChild(createEl('td', 'lb-col-points', formatNumber(scoreVal)));
    tr.appendChild(createEl('td', 'lb-col-quizzes', formatNumber(row.quizzesAnswered)));
    return tr;
  }

  function updateLeaderboardPaginationUI() {
    const lb = state.leaderboard;
    if (!els.leaderboardPagination) return;
    if (lb.totalPlayers <= 0 && lb.rows.length === 0) {
      els.leaderboardPagination.hidden = true;
      if (els.loadMoreLeaderboardBtn) els.loadMoreLeaderboardBtn.hidden = true;
      return;
    }
    const total = Math.max(lb.totalPlayers, lb.rows.length);
    els.leaderboardPagination.hidden = false;
    if (els.leaderboardCountText) {
      els.leaderboardCountText.textContent =
        'Showing ' + formatNumber(lb.rows.length) + ' of ' + formatNumber(total) + (total === 1 ? ' player' : ' players');
    }
    if (els.loadMoreLeaderboardBtn) {
      els.loadMoreLeaderboardBtn.hidden = !lb.hasMore;
      els.loadMoreLeaderboardBtn.disabled = lb.loading;
      els.loadMoreLeaderboardBtn.textContent = lb.loading ? 'Loading...' : 'Load More';
    }
  }

  async function loadLeaderboard(append) {
    const isAppend = Boolean(append);
    const lb = state.leaderboard;
    if (isAppend && (lb.loading || !lb.hasMore)) return;

    const reqSeq = ++lb.reqSeq;
    lb.loading = true;
    if (els.refreshLeaderboardBtn && !isAppend) {
      els.refreshLeaderboardBtn.disabled = true;
    }
    if (els.loadMoreLeaderboardBtn && isAppend) {
      els.loadMoreLeaderboardBtn.disabled = true;
      els.loadMoreLeaderboardBtn.textContent = 'Loading...';
    }

    const offset = isAppend ? lb.rows.length : 0;
    const res = await apiFetch('/leaderboard?limit=' + lb.limit + '&offset=' + offset);

    if (reqSeq !== lb.reqSeq) return;
    lb.loading = false;
    if (els.refreshLeaderboardBtn) {
      els.refreshLeaderboardBtn.disabled = false;
    }

    if (!res.ok) {
      updateLeaderboardPaginationUI();
      showToast('Could not load leaderboard.', 'error');
      return;
    }

    const { leaders = [], myRank, totalPlayers, hasMore, player, cycle, lastCycle } = res.data || {};
    if (cycle) {
      startLeaderboardCountdown(cycle);
    }
    if (!isAppend) {
      renderLastCycleWinners(lastCycle || null);
    }
    if (player && state.identity) {
      state.identity.totalPoints = player.totalPoints;
      if (typeof player.cyclePoints === 'number') {
        state.identity.cyclePoints = player.cyclePoints;
      }
      if (typeof player.quizzesAnswered === 'number') {
        state.identity.quizzesAnswered = player.quizzesAnswered;
      }
      updatePlayerDisplays();
    }

    if (els.myRankText) {
      els.myRankText.textContent = myRank ? '#' + formatNumber(myRank) : '—';
    }
    if (els.myRankPoints) {
      const seasonPts = player
        ? (typeof player.cyclePoints === 'number' ? player.cyclePoints : (player.totalPoints || 0))
        : 0;
      els.myRankPoints.textContent = formatNumber(seasonPts) + ' season pts';
    }
    if (els.myRankQuizzes) {
      const answeredCount = Number((player && player.quizzesAnswered) || 0);
      els.myRankQuizzes.textContent = formatNumber(answeredCount) + (answeredCount === 1 ? ' quiz' : ' quizzes');
    }

    if (isAppend) {
      const seen = new Set(lb.rows.map((r) => r.playerId));
      const nextRows = [];
      for (const row of leaders) {
        if (!seen.has(row.playerId)) {
          seen.add(row.playerId);
          lb.rows.push(row);
          nextRows.push(row);
        }
      }
      lb.totalPlayers = typeof totalPlayers === 'number' ? totalPlayers : Math.max(lb.totalPlayers, lb.rows.length);
      lb.hasMore = Boolean(hasMore) && nextRows.length > 0;

      if (nextRows.length > 0 && els.leaderboardBody) {
        const frag = document.createDocumentFragment();
        for (const row of nextRows) {
          frag.appendChild(buildLeaderboardRow(row));
        }
        preserveScrollPosition(() => {
          els.leaderboardBody.appendChild(frag);
        });
      }
      updateLeaderboardPaginationUI();
      return;
    }

    lb.rows = Array.isArray(leaders) ? leaders.slice() : [];
    lb.totalPlayers = typeof totalPlayers === 'number' ? totalPlayers : lb.rows.length;
    lb.hasMore = Boolean(hasMore);

    if (lb.rows.length === 0) {
      const tr = createEl('tr');
      const td = createEl('td', 'lb-empty-cell', 'No ranked players yet.');
      td.colSpan = 4;
      tr.appendChild(td);
      safeReplaceChildren(els.leaderboardBody, tr);
      updateLeaderboardPaginationUI();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const row of lb.rows) {
      frag.appendChild(buildLeaderboardRow(row));
    }
    safeReplaceChildren(els.leaderboardBody, frag);
    updateLeaderboardPaginationUI();
  }

  function switchActivityTab(tabName) {
    const isPublished = tabName === 'published';
    if (els.actTabAnswered) {
      els.actTabAnswered.classList.toggle('active', !isPublished);
      els.actTabAnswered.setAttribute('aria-selected', isPublished ? 'false' : 'true');
    }
    if (els.actTabPublished) {
      els.actTabPublished.classList.toggle('active', isPublished);
      els.actTabPublished.setAttribute('aria-selected', isPublished ? 'true' : 'false');
    }
    if (els.actPanelAnswered) els.actPanelAnswered.hidden = isPublished;
    if (els.actPanelPublished) els.actPanelPublished.hidden = !isPublished;
  }

  function createActivityEmptyState(message, btnLabel, targetView) {
    const wrap = createEl('div', 'act-empty');
    wrap.appendChild(createEl('p', '', message));
    const btn = createEl('button', 'act-empty-btn', btnLabel);
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo(targetView);
    });
    wrap.appendChild(btn);
    return wrap;
  }

  function buildActivityAnsweredRow(a) {
    const row = createEl('div', 'act-row');

    const main = createEl('div', 'act-row-main');
    main.appendChild(createEl('div', 'act-row-title', a.quizTitle));
    main.appendChild(
      createEl(
        'div',
        'act-row-meta',
        a.category + ' · ' + a.difficulty + ' · ' + formatRelativeTime(a.submittedAt)
      )
    );
    row.appendChild(main);

    const side = createEl('div', 'act-row-side');
    const scoreGroup = createEl('div', 'act-score-group tnum');
    scoreGroup.appendChild(createEl('span', 'act-score-ratio', a.score + '/' + a.totalQuestions));

    const actPts = Number(a.pointsEarned || 0);
    const ptsClass = actPts > 0 ? 'is-positive' : actPts < 0 ? 'is-negative' : 'is-neutral';
    scoreGroup.appendChild(
      createEl(
        'span',
        'act-pts-badge ' + ptsClass,
        formatSignedPoints(actPts) + (Math.abs(actPts) === 1 ? ' pt' : ' pts')
      )
    );
    side.appendChild(scoreGroup);

    const btn = createEl('button', 'act-action-btn', 'Review');
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo('quiz', { quizId: a.quizId });
    });
    side.appendChild(btn);

    row.appendChild(side);
    return row;
  }

  function buildActivityPublishedRow(q) {
    const row = createEl('div', 'act-row');

    const main = createEl('div', 'act-row-main');
    main.appendChild(createEl('div', 'act-row-title', q.title));
    const qCount = Number(q.questionCount || 0);
    const ptsReward = Number(q.pointsReward || 0);
    const expiryText = q.isExpired ? 'Expired' : formatExpiryText(q.expiresAt);
    main.appendChild(
      createEl(
        'div',
        'act-row-meta',
        q.category +
          ' · ' +
          q.difficulty +
          ' · ' +
          qCount +
          (qCount === 1 ? ' Q' : ' Qs') +
          ' · ' +
          formatNumber(ptsReward) +
          (ptsReward === 1 ? ' pt' : ' pts') +
          ' · ' +
          expiryText
      )
    );
    row.appendChild(main);

    const side = createEl('div', 'act-row-side');
    const attempts = Number(q.attemptCount || 0);
    side.appendChild(
      createEl(
        'span',
        'act-score-group act-attempts-text tnum',
        formatNumber(attempts) + (attempts === 1 ? ' attempt' : ' attempts')
      )
    );

    const btn = createEl('button', 'act-action-btn', 'Open');
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo('quiz', { quizId: q.quizId });
    });
    side.appendChild(btn);

    row.appendChild(side);
    return row;
  }

  function createProfileActivityIcon(kind) {
    const svg = svgEl('svg', { width: '18', height: '18', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    if (kind === 'published') {
      svg.appendChild(svgEl('line', { x1: '12', y1: '5', x2: '12', y2: '19' }));
      svg.appendChild(svgEl('line', { x1: '5', y1: '12', x2: '19', y2: '12' }));
    } else if (kind === 'reward') {
      svg.appendChild(svgEl('polygon', { points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2', fill: 'currentColor', stroke: 'none' }));
    } else {
      svg.appendChild(svgEl('circle', { cx: '12', cy: '12', r: '9', fill: 'currentColor', stroke: 'none' }));
      svg.appendChild(svgEl('polyline', { points: '9 12 11 14 15 10', stroke: '#FFD500', 'stroke-width': '2.4' }));
    }
    return svg;
  }

  function renderProfileRecentActivity(data) {
    const container = els.profileRecentActivityList;
    if (!container) return;

    const answered = Array.isArray(data && data.answered) ? data.answered : [];
    const published = Array.isArray(data && data.published) ? data.published : [];
    const transactions = Array.isArray(data && data.transactions) ? data.transactions : [];

    const items = [];
    for (const a of answered) {
      const pts = Number(a.pointsEarned || 0);
      items.push({
        kind: 'answered',
        quizId: a.quizId,
        title: 'Quiz Completed',
        meta: [
          formatRelativeTime(a.submittedAt),
          (pts > 0 ? '+' : '') + formatNumber(pts) + (Math.abs(pts) === 1 ? ' point' : ' points'),
          a.quizTitle
        ].filter(Boolean).join(' · '),
        timestamp: Number(a.submittedAt || 0)
      });
    }

    for (const q of published) {
      const qCount = Number(q.questionCount || 0);
      const pts = qCount * POINTS_PER_QUESTION_ADDED;
      items.push({
        kind: 'published',
        quizId: q.quizId,
        title: 'Published Quiz',
        meta: [
          formatRelativeTime(q.createdAt),
          '+' + formatNumber(pts) + ' points',
          q.title
        ].filter(Boolean).join(' · '),
        timestamp: Number(q.createdAt || 0)
      });
    }

    for (const tx of transactions) {
      const type = String(tx.txType || '');
      if (type === 'quiz_answer' || type === 'quiz_publish') continue;
      const amt = Number(tx.amount || 0);
      let label = 'Points Activity';
      if (type === 'daily_calculator_reward') label = 'Daily Calculator Reward';
      else if (type === 'leaderboard_prize') label = 'Season Prize';
      else if (type === 'outbid_penalty') label = 'Outbid Penalty (55%)';
      else if (type.includes('auction')) label = 'Auction Activity';
      else if (type.includes('store') || type.includes('redeem')) label = 'Reward Redeemed';
      else if (tx.note) label = tx.note;
      items.push({
        kind: 'reward',
        href: (type.includes('auction') || type === 'outbid_penalty' || type.includes('bid_')) ? '/community/auctions/' : (type.includes('store') || type.includes('redeem') ? '/community/rewards/' : null),
        title: label,
        meta: [
          formatRelativeTime(tx.createdAt),
          (amt > 0 ? '+' : '') + formatNumber(amt) + (Math.abs(amt) === 1 ? ' point' : ' points')
        ].join(' · '),
        timestamp: Number(tx.createdAt || 0)
      });
    }

    items.sort((a, b) => b.timestamp - a.timestamp);
    const recent = items.slice(0, 5);

    if (recent.length === 0) {
      const empty = createEl('div', 'prof-recent-empty');
      empty.appendChild(createEl('p', null, 'No recent quiz or points activity yet. Complete a quiz to earn points!'));
      const cta = createEl('button', 'act-empty-btn', 'Browse Quizzes');
      cta.type = 'button';
      cta.addEventListener('click', () => navigateTo('quizzes'));
      empty.appendChild(cta);
      safeReplaceChildren(container, empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of recent) {
      const row = item.href ? createEl('a', 'prof-recent-item') : createEl('button', 'prof-recent-item');
      if (item.href) {
        row.href = item.href;
      } else {
        row.type = 'button';
        row.addEventListener('click', () => {
          if (item.quizId) navigateTo('quiz', { quizId: item.quizId });
          else navigateTo('activity');
        });
      }

      const badge = createEl('span', 'prof-recent-badge');
      badge.appendChild(createProfileActivityIcon(item.kind));
      row.appendChild(badge);

      const copy = createEl('div', 'prof-recent-copy');
      copy.appendChild(createEl('div', 'prof-recent-item-title', item.title));
      copy.appendChild(createEl('div', 'prof-recent-item-meta tnum', item.meta));
      row.appendChild(copy);

      frag.appendChild(row);
    }
    safeReplaceChildren(container, frag);
  }

  async function loadProfileDetails() {
    updatePlayerDisplays();
    await ensurePlayerIdentity();
    updatePlayerDisplays();
    const res = await apiFetch('/activity');
    if (!res.ok) {
      if (els.profileRecentActivityList) {
        const empty = createEl('div', 'prof-recent-empty');
        empty.appendChild(createEl('p', null, 'Could not load recent activity right now.'));
        safeReplaceChildren(els.profileRecentActivityList, empty);
      }
      return;
    }
    const data = res.data || {};
    if (data.player && state.identity) {
      state.identity = Object.assign(state.identity, data.player);
    }
    if (data.myRank !== undefined) {
      state.myRank = data.myRank ? Number(data.myRank) : null;
    }
    updatePlayerDisplays();
    renderProfileRecentActivity(data);
  }

  async function loadActivity() {
    await ensurePlayerIdentity();
    const res = await apiFetch('/activity');
    if (!res.ok) {
      showToast('Could not load your activity history.', 'error');
      return;
    }
    const { player, myRank, answered = [], published = [] } = res.data || {};
    if (player && state.identity) {
      state.identity = Object.assign(state.identity, player);
    }
    if (myRank !== undefined) {
      state.myRank = myRank ? Number(myRank) : null;
    }
    updatePlayerDisplays();
    renderProfileRecentActivity(res.data || {});

    const totalPoints = Number((player && player.totalPoints) || 0);
    if (els.actTotalPoints) {
      els.actTotalPoints.textContent = formatNumber(totalPoints);
      els.actTotalPoints.classList.toggle('is-negative', totalPoints < 0);
    }
    if (els.actQuizzesAnswered) els.actQuizzesAnswered.textContent = formatNumber(answered.length);
    if (els.actQuizzesPublished) els.actQuizzesPublished.textContent = formatNumber(published.length);
    if (els.actAnsweredTabCount) els.actAnsweredTabCount.textContent = formatNumber(answered.length);
    if (els.actPublishedTabCount) els.actPublishedTabCount.textContent = formatNumber(published.length);

    if (answered.length === 0) {
      safeReplaceChildren(
        els.activityAnsweredList,
        createActivityEmptyState('You have not answered any quizzes yet.', 'Browse Quizzes', 'quizzes')
      );
    } else {
      const list = createEl('div', 'act-list');
      for (const a of answered) {
        list.appendChild(buildActivityAnsweredRow(a));
      }
      safeReplaceChildren(els.activityAnsweredList, list);
    }

    if (published.length === 0) {
      safeReplaceChildren(
        els.activityPublishedList,
        createActivityEmptyState('You have not published any quizzes yet.', 'Post a Quiz', 'post')
      );
    } else {
      const list = createEl('div', 'act-list');
      for (const q of published) {
        list.appendChild(buildActivityPublishedRow(q));
      }
      safeReplaceChildren(els.activityPublishedList, list);
    }
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (btn.tagName === 'A') e.preventDefault();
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
      els.globalToastClose.addEventListener('click', (e) => {
        e.preventDefault();
        showToast('');
      });
    }

    if (els.heroPostQuizBtn) {
      els.heroPostQuizBtn.addEventListener('click', (e) => {
        e.preventDefault();
        navigateTo('post');
      });
    }

    document.querySelectorAll('[data-act-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const tabName = btn.getAttribute('data-act-tab') || 'answered';
        switchActivityTab(tabName);
      });
    });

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
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        state.browseFilters.difficulty = btn.getAttribute('data-filter-diff') || 'All';
        document.querySelectorAll('[data-filter-diff]').forEach((b) => b.classList.toggle('active', b === btn));
        loadBrowseQuizzes();
      });
    });
    document.querySelectorAll('[data-quick-cat]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const cat = btn.getAttribute('data-quick-cat') || 'All';
        state.browseFilters.category = cat;
        if (els.quizCategoryFilter) {
          els.quizCategoryFilter.value = cat;
        }
        loadBrowseQuizzes();
        const targetEl = document.getElementById('view-quizzes');
        if (targetEl) {
          window.scrollTo({ top: Math.max(0, targetEl.offsetTop - 16), behavior: 'smooth' });
        }
      });
    });

    // Post Quiz difficulty & add question
    document.querySelectorAll('[data-post-diff]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const nextDiff = btn.getAttribute('data-post-diff') || 'Easy';
        state.postForm.difficulty = nextDiff;
        document.querySelectorAll('[data-post-diff]').forEach((b) => b.classList.toggle('active', b === btn));
        syncQuestionPointRangesForDifficulty(nextDiff);
      });
    });

    if (els.addQuestionBtn) {
      els.addQuestionBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (state.postForm.questions.length >= 20) {
          showPostError('Maximum of 20 questions per quiz reached.');
          return;
        }
        const range = getDifficultyPointRange(state.postForm.difficulty);
        const newQ = { prompt: '', options: ['', '', '', ''], correctIndex: -1, pointsValue: range.defaultPoints };
        state.postForm.questions.push(newQ);
        if (els.questionBuilderList) {
          preserveScrollPosition(() => {
            els.questionBuilderList.querySelectorAll('.q-delete-btn').forEach((dBtn) => {
              dBtn.disabled = false;
            });
            els.questionBuilderList.appendChild(buildQuestionCard(newQ, state.postForm.questions.length - 1));
          });
          updateTotalQuizPointsDisplay();
        } else {
          renderQuestionBuilder();
        }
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
        state.postForm.questions = [
          { prompt: '', options: ['', '', '', ''], correctIndex: -1, pointsValue: getDifficultyPointRange('Easy').defaultPoints }
        ];
        syncQuestionPointRangesForDifficulty('Easy');
        renderQuestionBuilder();

        const earnedPts = Number(res.data.creationPointsAwarded || 0);
        if (state.identity && res.data.player) {
          state.identity.totalPoints = Number(res.data.player.totalPoints || state.identity.totalPoints || 0);
          state.identity.cyclePoints = Number(res.data.player.cyclePoints || state.identity.cyclePoints || 0);
          state.identity.quizzesPublished = Number(res.data.player.quizzesPublished || state.identity.quizzesPublished || 0);
          saveStoredIdentity(state.identity);
          updatePlayerDisplays();
        }
        showToast(
          earnedPts > 0
            ? 'Quiz published! You earned +' + formatNumber(earnedPts) + ' points (+2 per question).'
            : 'Quiz published successfully!',
          'success'
        );
        navigateTo('quiz', { quizId: res.data.quiz.quizId });
      });
    }

    if (els.refreshLeaderboardBtn) {
      els.refreshLeaderboardBtn.addEventListener('click', (e) => {
        e.preventDefault();
        loadLeaderboard(false);
      });
    }

    if (els.loadMoreLeaderboardBtn) {
      els.loadMoreLeaderboardBtn.addEventListener('click', (e) => {
        e.preventDefault();
        loadLeaderboard(true);
      });
    }

    // Profile Edit Drawer toggle & cancel
    if (els.toggleEditProfileBtn) {
      els.toggleEditProfileBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const isOpen = els.profileEditDrawer ? !els.profileEditDrawer.hidden : false;
        setEditProfileDrawerOpen(!isOpen);
      });
    }
    if (els.avatarEditProfileBtn) {
      els.avatarEditProfileBtn.addEventListener('click', (e) => {
        e.preventDefault();
        setEditProfileDrawerOpen(true);
      });
    }
    if (els.cancelEditProfileBtn) {
      els.cancelEditProfileBtn.addEventListener('click', (e) => {
        e.preventDefault();
        setEditProfileDrawerOpen(false);
      });
    }

    // Copy Player ID button
    if (els.copyPlayerIdBtn) {
      els.copyPlayerIdBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        const pid = (state.identity && state.identity.playerId) || (els.profilePlayerId && els.profilePlayerId.textContent) || '';
        if (!pid || pid === '—') return;
        try {
          await navigator.clipboard.writeText(pid);
          if (els.copyPlayerIdBtnText) {
            els.copyPlayerIdBtnText.textContent = 'Copied';
            setTimeout(() => {
              if (els.copyPlayerIdBtnText) els.copyPlayerIdBtnText.textContent = 'Copy';
            }, 1800);
          }
          showToast('Player ID copied to clipboard.', 'success');
        } catch {
          showToast('Could not access clipboard. Select and copy your Player ID manually.', 'warn');
        }
      });
    }

    // Dismiss Anonymous Player Notice
    if (els.profAnonNotice) {
      try {
        if (localStorage.getItem('aw_prof_notice_dismissed_v1') === '1') {
          els.profAnonNotice.hidden = true;
        }
      } catch {}
    }
    if (els.dismissProfNoticeBtn && els.profAnonNotice) {
      els.dismissProfNoticeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        els.profAnonNotice.hidden = true;
        try {
          localStorage.setItem('aw_prof_notice_dismissed_v1', '1');
        } catch {}
      });
    }

    // Account Security Accordion toggle
    if (els.toggleSecurityBtn && els.profSecurityBody) {
      els.toggleSecurityBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const currentlyHidden = els.profSecurityBody.hidden;
        els.profSecurityBody.hidden = !currentlyHidden;
        els.toggleSecurityBtn.setAttribute('aria-expanded', currentlyHidden ? 'true' : 'false');
      });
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
        setEditProfileDrawerOpen(false);
        showToast('Display name updated to ' + state.identity.displayName + '.', 'success');
      });
    }

    // Recovery code generation & copy
    if (els.generateRecoveryBtn) {
      els.generateRecoveryBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        els.generateRecoveryBtn.disabled = true;
        const res = await apiFetchAuthenticated('/player/recovery-code', { method: 'POST', body: {} });
        els.generateRecoveryBtn.disabled = false;
        if (!res.ok || !res.data || !res.data.recoveryCode) {
          showToast((res.data && res.data.error) || 'Could not generate recovery code.', 'error');
          return;
        }
        preserveScrollPosition(() => {
          els.recoveryCodeValue.textContent = res.data.recoveryCode;
          els.recoveryCodeContainer.style.display = 'block';
        });
        showToast('New recovery code generated. Save it somewhere safe!', 'success');
      });
    }

    if (els.copyRecoveryBtn) {
      els.copyRecoveryBtn.addEventListener('click', async (e) => {
        e.preventDefault();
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
        if (state.view === 'profile') {
          await loadProfileDetails();
        }
      });
    }
  }

  // ==================== BOOT ====================
  async function boot() {
    populateCategorySelects(DEFAULT_CATEGORIES);
    bindEvents();
    renderQuestionBuilder();

    // Respect initial URL ?view=...&quiz=... or dedicated subpage
    try {
      const pageType = document.body ? document.body.getAttribute('data-community-page') : '';
      const params = new URLSearchParams(window.location.search);
      const view = params.get('view');
      const quizId = params.get('quiz');
      if (quizId) {
        await Promise.all([loadBootstrap(), navigateTo('quiz', { quizId })]);
      } else if (view && ['home', 'quizzes', 'post', 'leaderboard', 'activity', 'profile'].includes(view)) {
        await loadBootstrap();
        await navigateTo(view);
      } else if (pageType === 'quizzes') {
        await Promise.all([loadBootstrap(), navigateTo('quizzes', { preserveScroll: true })]);
      } else {
        await loadBootstrap();
      }
    } catch {
      await loadBootstrap();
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
