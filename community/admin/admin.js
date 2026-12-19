(function () {
  'use strict';

  const COMMUNITY_CATEGORIES = [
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

  let adminToken = '';
  let currentView = 'overview';
  let quizStatusFilter = 'all';
  let inspectedQuizId = '';
  let pendingConfirmAction = null;
  let lastOverview = null;
  let lastAdminStatus = null;
  let searchTimers = {};

  let genSelectedDifficulty = 'Easy';
  let generatedDraft = null;
  let generatedModelUsed = '';
  let lastPublishedQuizId = '';

  const VIEW_META = {
    overview: {
      mobileTitle: 'Community Admin',
      headingMain: 'Community ',
      headingAccent: 'Admin',
      subtitle: 'Moderate published quizzes, comments, users, and Turso database shards.'
    },
    quizzes: {
      mobileTitle: 'Quizzes',
      headingMain: 'Quizzes ',
      headingAccent: 'Moderation',
      subtitle: 'Search, inspect questions, and remove inappropriate or expired quizzes.'
    },
    generator: {
      mobileTitle: 'AI Quiz Generator',
      headingMain: 'Groq AI ',
      headingAccent: 'Quiz Generator',
      subtitle: 'Pick a category, difficulty, and question count to generate, preview, and publish quizzes automatically.'
    },
    comments: {
      mobileTitle: 'Comments',
      headingMain: 'Comments ',
      headingAccent: 'Moderation',
      subtitle: 'Review learner comments across quizzes and delete spam or abusive replies.'
    },
    players: {
      mobileTitle: 'Users & Points',
      headingMain: 'Users & ',
      headingAccent: 'Leaderboard',
      subtitle: 'Inspect registered anonymous learners, total/reserved/available points, or remove abusive accounts.'
    },
    auctions: {
      mobileTitle: 'Auctions',
      headingMain: 'Gift Card ',
      headingAccent: 'Auctions',
      subtitle: 'Create, publish, pause, close, cancel, and fulfill point-based gift card auctions.'
    },
    store: {
      mobileTitle: 'Rewards Store',
      headingMain: 'Rewards ',
      headingAccent: 'Store',
      subtitle: 'List fixed-price rewards and manage direct point redemptions and deliveries.'
    },
    shards: {
      mobileTitle: 'Turso Shards',
      headingMain: 'Turso ',
      headingAccent: 'Shards',
      subtitle: 'Monitor database cluster health and attach additional Turso accounts at runtime.'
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
    mobileClusterChip: document.getElementById('mobileClusterChip'),
    workspaceHeading: document.getElementById('workspaceHeading'),
    workspaceSubheading: document.getElementById('workspaceSubheading'),
    clusterStatusChip: document.getElementById('clusterStatusChip'),
    clusterStatusText: document.getElementById('clusterStatusText'),
    lastScanText: document.getElementById('lastScanText'),
    globalRefreshBtn: document.getElementById('globalRefreshBtn'),
    actionFeedback: document.getElementById('actionFeedback'),
    logoutBtn: document.getElementById('logoutBtn'),

    kpiQuizzes: document.getElementById('kpiQuizzes'),
    kpiQuizzesSub: document.getElementById('kpiQuizzesSub'),
    kpiPlayers: document.getElementById('kpiPlayers'),
    kpiPlayersSub: document.getElementById('kpiPlayersSub'),
    kpiComments: document.getElementById('kpiComments'),
    kpiCommentsSub: document.getElementById('kpiCommentsSub'),
    kpiShards: document.getElementById('kpiShards'),
    kpiShardsSub: document.getElementById('kpiShardsSub'),

    overviewManageShardsBtn: document.getElementById('overviewManageShardsBtn'),
    overviewAddShardBtn: document.getElementById('overviewAddShardBtn'),
    overviewShardBarLabel: document.getElementById('overviewShardBarLabel'),
    overviewShardBar: document.getElementById('overviewShardBar'),
    overviewClusterMode: document.getElementById('overviewClusterMode'),
    overviewTotalPoints: document.getElementById('overviewTotalPoints'),
    overviewAuthSource: document.getElementById('overviewAuthSource'),
    overviewRecentQuizzes: document.getElementById('overviewRecentQuizzes'),
    overviewRecentComments: document.getElementById('overviewRecentComments'),
    overviewAiQuizBtn: document.getElementById('overviewAiQuizBtn'),
    viewAllQuizzesBtn: document.getElementById('viewAllQuizzesBtn'),
    viewAllCommentsBtn: document.getElementById('viewAllCommentsBtn'),

    quizzesTotalBadge: document.getElementById('quizzesTotalBadge'),
    quizzesAiGenerateBtn: document.getElementById('quizzesAiGenerateBtn'),
    quizzesRefreshBtn: document.getElementById('quizzesRefreshBtn'),
    quizSearchInput: document.getElementById('quizSearchInput'),
    quizCategorySelect: document.getElementById('quizCategorySelect'),
    quizzesList: document.getElementById('quizzesList'),

    genGroqMissingBanner: document.getElementById('genGroqMissingBanner'),
    genStatusChip: document.getElementById('genStatusChip'),
    genQuizForm: document.getElementById('genQuizForm'),
    genCategorySelect: document.getElementById('genCategorySelect'),
    genExpirySelect: document.getElementById('genExpirySelect'),
    genQuestionCountInput: document.getElementById('genQuestionCountInput'),
    genPointsRangeText: document.getElementById('genPointsRangeText'),
    genPointsPerQuestionInput: document.getElementById('genPointsPerQuestionInput'),
    genTopicInput: document.getElementById('genTopicInput'),
    genCreatorInput: document.getElementById('genCreatorInput'),
    genSummaryCount: document.getElementById('genSummaryCount'),
    genSummaryPerQ: document.getElementById('genSummaryPerQ'),
    genSummaryTotal: document.getElementById('genSummaryTotal'),
    genGenerateBtn: document.getElementById('genGenerateBtn'),
    genErrorBanner: document.getElementById('genErrorBanner'),
    genPreviewCard: document.getElementById('genPreviewCard'),
    genPreviewModelChip: document.getElementById('genPreviewModelChip'),
    genPreviewMetaChip: document.getElementById('genPreviewMetaChip'),
    genRegenerateBtn: document.getElementById('genRegenerateBtn'),
    genPublishTopBtn: document.getElementById('genPublishTopBtn'),
    genPreviewTitleInput: document.getElementById('genPreviewTitleInput'),
    genPreviewCreatorInput: document.getElementById('genPreviewCreatorInput'),
    genPreviewDescInput: document.getElementById('genPreviewDescInput'),
    genPreviewQuestions: document.getElementById('genPreviewQuestions'),
    genPublishFeedback: document.getElementById('genPublishFeedback'),
    genFooterCategory: document.getElementById('genFooterCategory'),
    genFooterDifficulty: document.getElementById('genFooterDifficulty'),
    genFooterTotalPoints: document.getElementById('genFooterTotalPoints'),
    genDiscardBtn: document.getElementById('genDiscardBtn'),
    genPublishBottomBtn: document.getElementById('genPublishBottomBtn'),
    genPublishedSuccessCard: document.getElementById('genPublishedSuccessCard'),
    genPublishedTitle: document.getElementById('genPublishedTitle'),
    genPublishedMeta: document.getElementById('genPublishedMeta'),
    genPublishedInspectBtn: document.getElementById('genPublishedInspectBtn'),
    genPublishedViewAllBtn: document.getElementById('genPublishedViewAllBtn'),

    commentsCountBadge: document.getElementById('commentsCountBadge'),
    commentsRefreshBtn: document.getElementById('commentsRefreshBtn'),
    commentSearchInput: document.getElementById('commentSearchInput'),
    commentsList: document.getElementById('commentsList'),

    playersTotalBadge: document.getElementById('playersTotalBadge'),
    playersRefreshBtn: document.getElementById('playersRefreshBtn'),
    playerSearchInput: document.getElementById('playerSearchInput'),
    playerSortSelect: document.getElementById('playerSortSelect'),
    playersTableBody: document.getElementById('playersTableBody'),
    playersEmptyState: document.getElementById('playersEmptyState'),

    shardsCountBadge: document.getElementById('shardsCountBadge'),
    probeShardsBtn: document.getElementById('probeShardsBtn'),
    openAddShardModalBtn: document.getElementById('openAddShardModalBtn'),
    shardsGrid: document.getElementById('shardsGrid'),

    quizModalBackdrop: document.getElementById('quizModalBackdrop'),
    quizModalTitle: document.getElementById('quizModalTitle'),
    quizModalBody: document.getElementById('quizModalBody'),
    quizModalRestoreBtn: document.getElementById('quizModalRestoreBtn'),
    quizModalDeleteBtn: document.getElementById('quizModalDeleteBtn'),
    closeQuizModalBtn: document.getElementById('closeQuizModalBtn'),
    closeQuizModalFooterBtn: document.getElementById('closeQuizModalFooterBtn'),

    shardModalBackdrop: document.getElementById('shardModalBackdrop'),
    closeShardModalBtn: document.getElementById('closeShardModalBtn'),
    cancelShardModalBtn: document.getElementById('cancelShardModalBtn'),
    addShardForm: document.getElementById('addShardForm'),
    shardUrlInput: document.getElementById('shardUrlInput'),
    shardTokenInput: document.getElementById('shardTokenInput'),
    shardLabelInput: document.getElementById('shardLabelInput'),
    shardWeightInput: document.getElementById('shardWeightInput'),
    submitShardBtn: document.getElementById('submitShardBtn'),
    addShardFeedback: document.getElementById('addShardFeedback'),

    confirmModalBackdrop: document.getElementById('confirmModalBackdrop'),
    confirmModalTitle: document.getElementById('confirmModalTitle'),
    confirmModalMessage: document.getElementById('confirmModalMessage'),
    closeConfirmModalBtn: document.getElementById('closeConfirmModalBtn'),
    cancelConfirmBtn: document.getElementById('cancelConfirmBtn'),
    acceptConfirmBtn: document.getElementById('acceptConfirmBtn')
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showFeedback(target, msg, tone) {
    if (!target) return;
    if (!msg) {
      target.textContent = '';
      target.style.display = 'none';
      return;
    }
    target.className = 'feedback-banner ' + (tone || 'error');
    target.textContent = String(msg);
    target.style.display = 'block';
  }

  function clearFeedbackSoon() {
    setTimeout(() => {
      if (els.actionFeedback && els.actionFeedback.classList.contains('success')) {
        showFeedback(els.actionFeedback, '');
      }
    }, 4500);
  }

  function formatDate(ts) {
    if (!ts) return '—';
    try {
      return new Date(Number(ts)).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      }) + ' · ' + new Date(Number(ts)).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '—';
    }
  }

  function formatRelative(ts) {
    if (!ts) return 'Never';
    const diffSec = Math.max(0, Math.round((Date.now() - Number(ts)) / 1000));
    if (diffSec < 10) return 'Just now';
    if (diffSec < 60) return diffSec + 's ago';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return mins + 'm ago';
    const hrs = Math.floor(mins / 60);
    if (hrs < 48) return hrs + 'h ago';
    return Math.floor(hrs / 24) + 'd ago';
  }

  async function apiFetch(path, options = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (adminToken) {
      headers['Authorization'] = 'Bearer ' + adminToken;
    }
    try {
      const res = await fetch(path, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: 'no-store'
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && adminToken && !options.skipAuthReset) {
        handleSessionExpired();
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        data: { error: err && err.message ? err.message : 'Network error' }
      };
    }
  }

  function handleSessionExpired() {
    adminToken = '';
    showFeedback(els.loginError, 'Admin session expired or unauthorized. Please sign in again.');
    checkStatus();
  }

  function setMobileDrawerOpen(open) {
    if (!els.adminSidebar || !els.sidebarBackdrop) return;
    els.adminSidebar.classList.toggle('open', open);
    els.sidebarBackdrop.classList.toggle('open', open);
    if (els.openSidebarBtn) {
      els.openSidebarBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }

  function showAuthScreen(mode, source) {
    els.authSection.style.display = 'flex';
    els.dashboardSection.style.display = 'none';
    if (mode === 'setup') {
      els.setupCard.style.display = 'block';
      els.loginCard.style.display = 'none';
    } else {
      els.setupCard.style.display = 'none';
      els.loginCard.style.display = 'block';
      if (els.loginSourceHint) {
        if (source && source.startsWith('env:')) {
          els.loginSourceHint.textContent = 'Sign in using the admin password configured in ' + source.slice(4) + '.';
        } else {
          els.loginSourceHint.textContent = 'Sign in using your Community Admin password to moderate quizzes, comments, users, and Turso shards.';
        }
      }
    }
  }

  function switchView(view) {
    if (!VIEW_META[view]) return;
    currentView = view;
    setMobileDrawerOpen(false);
    document.querySelectorAll('.view-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === 'view-' + view);
    });
    document.querySelectorAll('[data-nav-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-nav-view') === view);
    });

    const meta = VIEW_META[view];
    if (els.mobileSectionLabel) els.mobileSectionLabel.textContent = meta.mobileTitle;
    if (els.workspaceHeading) {
      els.workspaceHeading.textContent = '';
      els.workspaceHeading.appendChild(document.createTextNode(meta.headingMain));
      const span = el('span', '', meta.headingAccent);
      els.workspaceHeading.appendChild(span);
    }
    if (els.workspaceSubheading) els.workspaceSubheading.textContent = meta.subtitle;

    refreshActiveView();
  }

  async function refreshActiveView(probeShards = false) {
    if (!adminToken) return;
    if (currentView === 'overview') {
      await loadOverview(probeShards);
    } else if (currentView === 'quizzes') {
      await loadQuizzes();
    } else if (currentView === 'generator') {
      updateGeneratorGroqStatus();
    } else if (currentView === 'comments') {
      await loadComments();
    } else if (currentView === 'players') {
      await loadPlayers();
    } else if (currentView === 'auctions') {
      await loadAdminAuctions();
    } else if (currentView === 'store') {
      await loadAdminStore();
    } else if (currentView === 'shards') {
      await loadShards(probeShards);
    }
  }

  function makeChip(label, variant) {
    const chip = el('span', 'status-chip status-' + (variant || 'neutral'));
    chip.appendChild(el('span', 'status-dot'));
    chip.appendChild(el('span', '', label));
    return chip;
  }

  function renderQuizRow(quiz, compact = false) {
    const card = el('div', 'mod-item');
    const main = el('div', 'mod-main');

    const titleRow = el('div', 'mod-title-row');
    titleRow.appendChild(el('span', 'mod-title', quiz.title));
    if (quiz.expired) {
      titleRow.appendChild(makeChip('Expired', 'degraded'));
    } else if (quiz.neverExpires) {
      titleRow.appendChild(makeChip('Active · No Expiry', 'online'));
    } else {
      titleRow.appendChild(makeChip('Active', 'online'));
    }
    titleRow.appendChild(el('span', 'status-chip status-neutral', quiz.category));
    if (!compact) {
      titleRow.appendChild(el('span', 'status-chip status-yellow', quiz.difficulty + ' · ' + quiz.pointsReward + ' pts'));
    }
    main.appendChild(titleRow);

    if (quiz.description && !compact) {
      main.appendChild(el('div', 'mod-sub', quiz.description));
    }

    const meta = el('div', 'mod-meta tnum');
    meta.appendChild(el('span', '', 'By ' + (quiz.creatorName || 'Learner')));
    meta.appendChild(el('span', '', quiz.questionCount + ' Qs'));
    meta.appendChild(el('span', '', quiz.attemptsCount + ' attempts'));
    meta.appendChild(el('span', '', quiz.commentsCount + ' comments'));
    meta.appendChild(el('span', 'mono', quiz.quizId));
    if (!compact) {
      meta.appendChild(el('span', 'mono', 'Shard: ' + quiz.hostShardId));
      meta.appendChild(el('span', '', formatRelative(quiz.createdAt)));
    }
    main.appendChild(meta);

    const actions = el('div', 'mod-actions');
    const inspectBtn = el('button', 'btn btn-outline btn-sm', 'Inspect');
    inspectBtn.type = 'button';
    inspectBtn.addEventListener('click', () => openQuizInspector(quiz.quizId));
    actions.appendChild(inspectBtn);

    if (quiz.expired) {
      const restoreBtn = el('button', 'btn btn-yellow btn-sm', 'Restore');
      restoreBtn.type = 'button';
      restoreBtn.addEventListener('click', () => restoreQuiz(quiz, restoreBtn));
      actions.appendChild(restoreBtn);
    }

    const delBtn = el('button', 'btn btn-danger-outline btn-sm', 'Delete');
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => confirmDeleteQuiz(quiz));
    actions.appendChild(delBtn);

    card.appendChild(main);
    card.appendChild(actions);
    return card;
  }

  function renderCommentRow(comment, compact = false) {
    const card = el('div', 'mod-item');
    const main = el('div', 'mod-main');

    const titleRow = el('div', 'mod-title-row');
    titleRow.appendChild(el('span', 'mod-title', comment.authorName || 'Learner'));
    titleRow.appendChild(el('span', 'status-chip status-neutral', comment.quizTitle || comment.quizId));
    titleRow.appendChild(el('span', 'mod-meta', formatRelative(comment.createdAt)));
    main.appendChild(titleRow);

    main.appendChild(el('div', 'mod-sub', comment.body));

    const meta = el('div', 'mod-meta mono');
    meta.appendChild(el('span', '', comment.commentId));
    meta.appendChild(el('span', '', 'Quiz: ' + comment.quizId));
    if (!compact && comment.hostShardId) {
      meta.appendChild(el('span', '', 'Shard: ' + comment.hostShardId));
    }
    main.appendChild(meta);

    const actions = el('div', 'mod-actions');
    if (!compact) {
      const openBtn = el('button', 'btn btn-outline btn-sm', 'View Quiz');
      openBtn.type = 'button';
      openBtn.addEventListener('click', () => openQuizInspector(comment.quizId));
      actions.appendChild(openBtn);
    }

    const delBtn = el('button', 'btn btn-danger-outline btn-sm', 'Delete');
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => confirmDeleteComment(comment));
    actions.appendChild(delBtn);

    card.appendChild(main);
    card.appendChild(actions);
    return card;
  }

  function updateClusterIndicators(clusterHealth) {
    if (!clusterHealth) return;
    const total = Number(clusterHealth.totalShards || 0);
    const healthy = Number(clusterHealth.healthyShards || 0);
    const operational = Boolean(clusterHealth.operational);

    const chipClass = 'status-chip ' + (operational ? (healthy === total ? 'status-online' : 'status-degraded') : 'status-offline');
    const statusLabel = operational
      ? (healthy === total ? 'All Shards Healthy' : 'Degraded (' + healthy + '/' + total + ')')
      : 'Cluster Offline';

    if (els.clusterStatusChip) els.clusterStatusChip.className = chipClass;
    if (els.clusterStatusText) els.clusterStatusText.textContent = statusLabel;
    if (els.mobileClusterChip) {
      els.mobileClusterChip.className = chipClass;
      const spans = els.mobileClusterChip.querySelectorAll('span');
      if (spans[1]) spans[1].textContent = operational ? 'Operational' : 'Offline';
    }
  }

  async function loadOverview(probe = false) {
    const res = await apiFetch('/api/community/admin/overview' + (probe ? '?probe=1' : ''));
    if (!res.ok) {
      showFeedback(els.actionFeedback, res.data.error || 'Failed to load overview metrics.');
      return;
    }
    lastOverview = res.data;
    const stats = res.data.stats || {};
    const cluster = res.data.cluster || {};

    els.kpiQuizzes.textContent = String(stats.totalQuizzes || 0);
    els.kpiQuizzesSub.textContent = (stats.activeQuizzes || 0) + ' active · ' + (stats.expiredQuizzes || 0) + ' expired';

    els.kpiPlayers.textContent = String(stats.totalPlayers || 0);
    els.kpiPlayersSub.textContent = (stats.onlinePlayers || 0) + ' active in last 5m';

    els.kpiComments.textContent = String(stats.totalComments || 0);
    els.kpiCommentsSub.textContent = (stats.totalAttempts || 0) + ' attempts · ' + (stats.totalLikes || 0) + ' likes';

    const totalShards = Number(cluster.totalShards || 0);
    const healthyShards = Number(cluster.healthyShards || 0);
    els.kpiShards.textContent = healthyShards + ' / ' + totalShards;
    els.kpiShardsSub.textContent = cluster.mode || 'unknown';

    const pct = totalShards > 0 ? Math.round((healthyShards / totalShards) * 100) : 0;
    els.overviewShardBarLabel.textContent = healthyShards + ' of ' + totalShards + ' healthy (' + pct + '%)';
    els.overviewShardBar.style.width = pct + '%';
    els.overviewShardBar.className = 'progress-fill' + (healthyShards === 0 ? ' offline' : (healthyShards < totalShards ? ' degraded' : ''));

    els.overviewClusterMode.textContent = cluster.mode || '—';
    els.overviewTotalPoints.textContent = String(stats.totalPointsPool || 0);
    els.overviewAuthSource.textContent = (lastAdminStatus && lastAdminStatus.authSource) || 'active';
    els.lastScanText.textContent = 'Updated ' + formatDate(res.data.scannedAt || Date.now());

    updateClusterIndicators(cluster);

    els.overviewRecentQuizzes.textContent = '';
    const recentQ = res.data.recentQuizzes || [];
    if (recentQ.length === 0) {
      els.overviewRecentQuizzes.appendChild(el('div', 'empty-state', 'No quizzes have been published yet.'));
    } else {
      recentQ.forEach((q) => els.overviewRecentQuizzes.appendChild(renderQuizRow(q, true)));
    }

    els.overviewRecentComments.textContent = '';
    const recentC = res.data.recentComments || [];
    if (recentC.length === 0) {
      els.overviewRecentComments.appendChild(el('div', 'empty-state', 'No comments found yet.'));
    } else {
      recentC.forEach((c) => els.overviewRecentComments.appendChild(renderCommentRow(c, true)));
    }
  }

  async function loadQuizzes() {
    const q = encodeURIComponent((els.quizSearchInput.value || '').trim());
    const cat = encodeURIComponent(els.quizCategorySelect.value || 'All');
    const url = `/api/community/admin/quizzes?status=${encodeURIComponent(quizStatusFilter)}&category=${cat}&q=${q}&limit=80`;
    const res = await apiFetch(url);
    if (!res.ok) {
      showFeedback(els.actionFeedback, res.data.error || 'Failed to load quizzes.');
      return;
    }
    const list = res.data.quizzes || [];
    els.quizzesTotalBadge.textContent = (res.data.totalCount || list.length) + ' total';
    els.quizzesList.textContent = '';
    if (list.length === 0) {
      els.quizzesList.appendChild(el('div', 'empty-state', 'No quizzes match the current search or filter.'));
      return;
    }
    list.forEach((quiz) => els.quizzesList.appendChild(renderQuizRow(quiz, false)));
  }

  async function loadComments() {
    const q = encodeURIComponent((els.commentSearchInput.value || '').trim());
    const res = await apiFetch(`/api/community/admin/comments?q=${q}&limit=80`);
    if (!res.ok) {
      showFeedback(els.actionFeedback, res.data.error || 'Failed to load comments.');
      return;
    }
    const list = res.data.comments || [];
    els.commentsCountBadge.textContent = list.length + ' loaded';
    els.commentsList.textContent = '';
    if (list.length === 0) {
      els.commentsList.appendChild(el('div', 'empty-state', 'No comments found.'));
      return;
    }
    list.forEach((comment) => els.commentsList.appendChild(renderCommentRow(comment, false)));
  }

  async function loadPlayers() {
    const q = encodeURIComponent((els.playerSearchInput.value || '').trim());
    const sort = encodeURIComponent(els.playerSortSelect.value || 'points');
    const res = await apiFetch(`/api/community/admin/players?q=${q}&sort=${sort}&limit=80`);
    if (!res.ok) {
      showFeedback(els.actionFeedback, res.data.error || 'Failed to load users.');
      return;
    }
    const list = res.data.players || [];
    els.playersTotalBadge.textContent = (res.data.totalCount || list.length) + ' total';
    els.playersTableBody.textContent = '';
    els.playersEmptyState.style.display = list.length === 0 ? 'block' : 'none';

    list.forEach((p) => {
      const tr = document.createElement('tr');

      const tdName = el('td');
      tdName.appendChild(el('strong', '', p.displayName || 'Learner'));
      if (p.hasRecoveryCode) {
        const badge = el('span', 'status-chip status-online', 'Recovery');
        badge.style.marginLeft = '0.4rem';
        tdName.appendChild(badge);
      }
      tr.appendChild(tdName);

      tr.appendChild(el('td', 'mono', p.playerId));
      tr.appendChild(el('td', 'num', String(p.totalPoints || 0)));
      tr.appendChild(el('td', 'num', String(p.reservedPoints || 0)));
      tr.appendChild(el('td', 'num', String(p.availablePoints !== undefined ? p.availablePoints : Math.max(0, (p.totalPoints || 0) - (p.reservedPoints || 0)))));
      tr.appendChild(el('td', 'num', `${p.quizzesAnswered || 0} (${p.correctAnswers || 0})`));
      tr.appendChild(el('td', 'num', String(p.quizzesPublished || 0)));
      tr.appendChild(el('td', 'mono', p.homeShardId || '—'));
      tr.appendChild(el('td', '', formatRelative(p.lastSeenAt)));

      const tdAct = el('td');
      const wrap = el('div', 'mod-actions');
      const resetBtn = el('button', 'btn btn-outline btn-sm', 'Reset Pts');
      resetBtn.type = 'button';
      resetBtn.disabled = (Number(p.totalPoints || 0) === 0 && Number(p.correctAnswers || 0) === 0) || Number(p.reservedPoints || 0) > 0;
      if (Number(p.reservedPoints || 0) > 0) {
        resetBtn.title = 'Cannot reset while points are reserved in active auctions.';
      }
      resetBtn.addEventListener('click', () => confirmResetPlayer(p));
      wrap.appendChild(resetBtn);

      const delBtn = el('button', 'btn btn-danger-outline btn-sm', 'Delete');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => confirmDeletePlayer(p));
      wrap.appendChild(delBtn);

      tdAct.appendChild(wrap);
      tr.appendChild(tdAct);
      els.playersTableBody.appendChild(tr);
    });
  }

  async function loadShards(probe = false) {
    const res = await apiFetch('/api/community/cluster-health?detailed=1' + (probe ? '&probe=1' : ''));
    if (!res.ok) {
      showFeedback(els.actionFeedback, res.data.error || 'Failed to inspect Turso shards.');
      return;
    }
    const cluster = res.data;
    updateClusterIndicators(cluster);
    const shards = cluster.shards || [];
    els.shardsCountBadge.textContent = shards.length + ' shard' + (shards.length === 1 ? '' : 's');
    els.shardsGrid.textContent = '';

    if (shards.length === 0) {
      els.shardsGrid.appendChild(el('div', 'empty-state', 'No database shards detected.'));
      return;
    }

    shards.forEach((s) => {
      const card = el('div', 'shard-card');
      const head = el('div', 'shard-card-head');
      const left = el('div');
      left.appendChild(el('div', 'shard-card-name', s.label || s.shardId));
      left.appendChild(el('div', 'shard-card-host mono', s.host || s.shardId));
      head.appendChild(left);

      const statusVariant = s.status === 'healthy' ? 'online' : (s.status === 'degraded' ? 'degraded' : 'offline');
      head.appendChild(makeChip(s.status || 'unknown', statusVariant));
      card.appendChild(head);

      const kv = el('div', 'shard-kv tnum');
      const pairs = [
        ['Shard ID', s.shardId],
        ['Role / Source', `${s.role} · ${s.source}`],
        ['Driver', s.driver || '—'],
        ['Latency', (s.latencyMs || 0) + ' ms'],
        ['Quizzes Hosted', String(s.quizCount || 0)],
        ['Players Hosted', String(s.playerCount || 0)],
        ['Queries / Errors', `${s.totalQueries || 0} / ${s.totalErrors || 0}`],
        ['Last Check', s.lastCheckedAt ? formatRelative(s.lastCheckedAt) : '—']
      ];
      pairs.forEach(([k, v]) => {
        const item = el('div');
        item.appendChild(el('div', 'shard-kv-label', k));
        item.appendChild(el('div', 'shard-kv-val mono', v));
        kv.appendChild(item);
      });
      card.appendChild(kv);

      if (s.lastError) {
        const errBanner = el('div', 'feedback-banner error', s.lastError);
        errBanner.style.display = 'block';
        errBanner.style.marginTop = '0';
        card.appendChild(errBanner);
      }

      const foot = el('div', 'shard-card-foot');
      foot.appendChild(el('span', 'mod-meta', 'Weight: ' + (s.weight || 100)));
      if (s.source === 'runtime') {
        const remBtn = el('button', 'btn btn-danger-outline btn-sm', 'Remove Shard');
        remBtn.type = 'button';
        remBtn.addEventListener('click', () => confirmRemoveShard(s));
        foot.appendChild(remBtn);
      } else {
        foot.appendChild(el('span', 'status-chip status-neutral', s.role === 'coordinator' ? 'Primary Coordinator' : 'Env Managed'));
      }
      card.appendChild(foot);

      els.shardsGrid.appendChild(card);
    });
  }

  async function openQuizInspector(quizId) {
    inspectedQuizId = quizId;
    els.quizModalTitle.textContent = 'Loading Quiz...';
    els.quizModalBody.textContent = '';
    els.quizModalBackdrop.classList.add('open');

    const res = await apiFetch('/api/community/admin/quizzes/' + encodeURIComponent(quizId));
    if (!res.ok) {
      els.quizModalTitle.textContent = 'Quiz Unavailable';
      els.quizModalBody.appendChild(el('div', 'empty-state', res.data.error || 'Could not load quiz details.'));
      return;
    }

    const q = res.data.quiz;
    els.quizModalTitle.textContent = q.title;
    els.quizModalBody.textContent = '';

    const summary = el('div', 'card');
    summary.appendChild(el('p', 'mod-sub', q.description || 'No description provided.'));
    const meta = el('div', 'mod-meta tnum');
    meta.appendChild(el('span', '', 'Category: ' + q.category));
    meta.appendChild(el('span', '', 'Difficulty: ' + q.difficulty));
    meta.appendChild(el('span', '', 'Reward: ' + q.pointsReward + ' pts'));
    meta.appendChild(el('span', '', 'Creator: ' + q.creatorName + ' (' + q.creatorId + ')'));
    meta.appendChild(el('span', '', 'Attempts: ' + q.attemptsCount));
    meta.appendChild(el('span', '', 'Likes: ' + q.likesCount));
    meta.appendChild(el('span', 'mono', 'Shard: ' + q.hostShardId));
    summary.appendChild(meta);
    els.quizModalBody.appendChild(summary);

    if (!res.data.shardAvailable) {
      els.quizModalBody.appendChild(el('div', 'empty-state', 'Host shard "' + q.hostShardId + '" is currently unreachable; only directory metadata is shown. You can still remove this quiz from the directory.'));
    } else {
      const qSection = el('div', 'section-stack');
      qSection.appendChild(el('h3', 'card-title', 'Questions (' + (res.data.questions || []).length + ')'));
      (res.data.questions || []).forEach((item, idx) => {
        const box = el('div', 'q-inspect-card');
        box.appendChild(el('div', 'q-inspect-prompt', `${idx + 1}. ${item.prompt} (${item.pointsValue} pts)`));
        const opts = el('div', 'q-inspect-opts');
        (item.options || []).forEach((optText, optIdx) => {
          const isCorrect = optIdx === item.correctIndex;
          opts.appendChild(el('div', 'q-inspect-opt' + (isCorrect ? ' is-correct' : ''), (isCorrect ? '✓ ' : '') + optText));
        });
        box.appendChild(opts);
        qSection.appendChild(box);
      });
      els.quizModalBody.appendChild(qSection);

      const cSection = el('div', 'section-stack');
      const comments = res.data.comments || [];
      cSection.appendChild(el('h3', 'card-title', 'Comments (' + comments.length + ')'));
      if (comments.length === 0) {
        cSection.appendChild(el('div', 'empty-state', 'No comments on this quiz.'));
      } else {
        comments.forEach((c) => {
          cSection.appendChild(renderCommentRow({ ...c, quizTitle: q.title }, true));
        });
      }
      els.quizModalBody.appendChild(cSection);
    }

    if (els.quizModalRestoreBtn) {
      if (q.expired) {
        els.quizModalRestoreBtn.style.display = 'inline-flex';
        els.quizModalRestoreBtn.disabled = false;
        els.quizModalRestoreBtn.textContent = 'Restore Quiz (No Expiry)';
        els.quizModalRestoreBtn.onclick = async () => {
          const restored = await restoreQuiz(q, els.quizModalRestoreBtn);
          if (restored) {
            closeQuizInspector();
          }
        };
      } else {
        els.quizModalRestoreBtn.style.display = 'none';
        els.quizModalRestoreBtn.onclick = null;
      }
    }
    els.quizModalDeleteBtn.onclick = () => confirmDeleteQuiz(q);
  }

  async function restoreQuiz(quiz, triggerBtn) {
    if (!quiz || !quiz.quizId) return false;
    const prevLabel = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Restoring...';
    }
    try {
      const res = await apiFetch('/api/community/admin/quizzes/' + encodeURIComponent(quiz.quizId) + '/restore', {
        method: 'POST',
        body: { expiryDays: 0 }
      });
      if (!res.ok) {
        showFeedback(els.actionFeedback, (res.data && res.data.error) || 'Could not restore quiz.', 'error');
        return false;
      }
      showFeedback(els.actionFeedback, 'Restored "' + (quiz.title || quiz.quizId) + '" with no expiry.', 'success');
      clearFeedbackSoon();
      await Promise.all([loadQuizzes(), loadOverview()]);
      return true;
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = prevLabel || 'Restore';
      }
    }
  }

  function closeQuizInspector() {
    els.quizModalBackdrop.classList.remove('open');
    inspectedQuizId = '';
  }

  function openConfirmModal(title, message, confirmLabel, onAccept) {
    els.confirmModalTitle.textContent = title;
    els.confirmModalMessage.textContent = message;
    els.acceptConfirmBtn.textContent = confirmLabel || 'Confirm';
    pendingConfirmAction = onAccept;
    els.confirmModalBackdrop.classList.add('open');
  }

  function closeConfirmModal() {
    els.confirmModalBackdrop.classList.remove('open');
    pendingConfirmAction = null;
    els.acceptConfirmBtn.disabled = false;
  }

  function confirmDeleteQuiz(quiz) {
    openConfirmModal(
      'Delete Quiz',
      `Permanently delete "${quiz.title}" (${quiz.quizId}) along with its questions, submissions, likes, and comments?`,
      'Delete Quiz',
      async () => {
        const res = await apiFetch('/api/community/admin/quizzes/' + encodeURIComponent(quiz.quizId), { method: 'DELETE' });
        if (!res.ok) {
          showFeedback(els.actionFeedback, res.data.error || 'Failed to delete quiz.');
          return;
        }
        closeQuizInspector();
        showFeedback(els.actionFeedback, `Deleted quiz "${quiz.title}".`, 'success');
        clearFeedbackSoon();
        await refreshActiveView();
      }
    );
  }

  function confirmDeleteComment(comment) {
    openConfirmModal(
      'Delete Comment',
      `Delete comment by ${comment.authorName || 'Learner'}: "${(comment.body || '').slice(0, 120)}"?`,
      'Delete Comment',
      async () => {
        const res = await apiFetch(
          '/api/community/admin/comments/' + encodeURIComponent(comment.quizId) + '/' + encodeURIComponent(comment.commentId),
          { method: 'DELETE' }
        );
        if (!res.ok) {
          showFeedback(els.actionFeedback, res.data.error || 'Failed to delete comment.');
          return;
        }
        showFeedback(els.actionFeedback, 'Comment removed.', 'success');
        clearFeedbackSoon();
        if (inspectedQuizId === comment.quizId) {
          await openQuizInspector(comment.quizId);
        }
        await refreshActiveView();
      }
    );
  }

  function confirmResetPlayer(player) {
    openConfirmModal(
      'Reset User Points',
      `Reset points and correct-answer tally for "${player.displayName}" (${player.playerId}) back to 0?`,
      'Reset Points',
      async () => {
        const res = await apiFetch('/api/community/admin/players/' + encodeURIComponent(player.playerId) + '/reset-points', {
          method: 'POST',
          body: {}
        });
        if (!res.ok) {
          showFeedback(els.actionFeedback, res.data.error || 'Failed to reset user points.');
          return;
        }
        showFeedback(els.actionFeedback, `Reset points for "${player.displayName}".`, 'success');
        clearFeedbackSoon();
        await refreshActiveView();
      }
    );
  }

  function confirmDeletePlayer(player) {
    openConfirmModal(
      'Delete User Profile',
      `Remove learner "${player.displayName}" (${player.playerId}) from the leaderboard and directory?`,
      'Delete User',
      async () => {
        const res = await apiFetch('/api/community/admin/players/' + encodeURIComponent(player.playerId), {
          method: 'DELETE'
        });
        if (!res.ok) {
          showFeedback(els.actionFeedback, res.data.error || 'Failed to delete user.');
          return;
        }
        showFeedback(els.actionFeedback, `Removed user "${player.displayName}".`, 'success');
        clearFeedbackSoon();
        await refreshActiveView();
      }
    );
  }

  function confirmRemoveShard(shard) {
    openConfirmModal(
      'Remove Runtime Turso Shard',
      `Detach "${shard.label || shard.shardId}" from active cluster routing? Quizzes already hosted on it will become inaccessible until re-attached.`,
      'Remove Shard',
      async () => {
        const res = await apiFetch('/api/community/admin/shards/' + encodeURIComponent(shard.shardId), {
          method: 'DELETE'
        });
        if (!res.ok) {
          showFeedback(els.actionFeedback, res.data.error || 'Failed to remove shard.');
          return;
        }
        showFeedback(els.actionFeedback, `Detached Turso shard "${shard.label || shard.shardId}".`, 'success');
        clearFeedbackSoon();
        await refreshActiveView(true);
      }
    );
  }

  function openShardModal() {
    showFeedback(els.addShardFeedback, '');
    els.addShardForm.reset();
    els.shardWeightInput.value = '100';
    els.shardModalBackdrop.classList.add('open');
  }

  function closeShardModal() {
    els.shardModalBackdrop.classList.remove('open');
  }

  function startDashboard() {
    els.authSection.style.display = 'none';
    els.dashboardSection.style.display = 'flex';
    updateGeneratorGroqStatus();
    switchView(currentView || 'overview');
  }

  async function checkStatus() {
    const res = await apiFetch('/api/community/admin/status', { skipAuthReset: true });
    if (!res.ok) {
      showAuthScreen('login', '');
      showFeedback(els.loginError, (res.data && res.data.error) || 'Community database cluster unavailable.');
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

  // Populate category filters & generator category selector
  COMMUNITY_CATEGORIES.forEach((cat) => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    els.quizCategorySelect.appendChild(opt);

    if (els.genCategorySelect) {
      const genOpt = document.createElement('option');
      genOpt.value = cat;
      genOpt.textContent = cat;
      els.genCategorySelect.appendChild(genOpt);
    }
  });

  // ==================== GROQ AI QUIZ GENERATOR ====================
  function getPointRange(difficulty) {
    return DIFFICULTY_POINT_RANGES[difficulty] || DIFFICULTY_POINT_RANGES.Easy;
  }

  function updateGeneratorGroqStatus() {
    if (!els.genStatusChip || !els.genGroqMissingBanner) return;
    const configured = Boolean(lastAdminStatus && lastAdminStatus.groqConfigured);
    els.genStatusChip.textContent = '';
    els.genStatusChip.className = 'status-chip ' + (configured ? 'status-online' : 'status-degraded');
    els.genStatusChip.appendChild(el('span', 'status-dot'));
    els.genStatusChip.appendChild(el('span', '', configured ? 'Groq Ready' : 'GROQ_API_KEY Missing'));

    if (!configured && lastAdminStatus) {
      showFeedback(
        els.genGroqMissingBanner,
        'Groq API key is not detected on the server. Add GROQ_API_KEY in your environment variables or Cloudflare Pages secrets to generate quizzes.',
        'warning'
      );
    } else {
      showFeedback(els.genGroqMissingBanner, '');
    }
  }

  function syncGeneratorFormSummary(resetPointsToDefault = false) {
    if (!els.genQuestionCountInput || !els.genPointsPerQuestionInput) return;
    const range = getPointRange(genSelectedDifficulty);
    els.genPointsPerQuestionInput.min = String(range.min);
    els.genPointsPerQuestionInput.max = String(range.max);
    if (els.genPointsRangeText) {
      els.genPointsRangeText.textContent = `${range.min}–${range.max}`;
    }

    let qCount = Math.floor(Number(els.genQuestionCountInput.value || 5));
    if (!Number.isFinite(qCount) || qCount < 1) qCount = 1;
    if (qCount > 20) qCount = 20;

    let ppq = resetPointsToDefault
      ? range.defaultPoints
      : Math.floor(Number(els.genPointsPerQuestionInput.value || range.defaultPoints));
    if (!Number.isFinite(ppq)) ppq = range.defaultPoints;
    if (ppq < range.min) ppq = range.min;
    if (ppq > range.max) ppq = range.max;
    if (resetPointsToDefault) {
      els.genPointsPerQuestionInput.value = String(ppq);
    }

    document.querySelectorAll('[data-gen-count]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.getAttribute('data-gen-count')) === qCount);
    });

    if (els.genSummaryCount) els.genSummaryCount.textContent = String(qCount);
    if (els.genSummaryPerQ) els.genSummaryPerQ.textContent = ppq + (ppq === 1 ? ' pt' : ' pts');
    if (els.genSummaryTotal) els.genSummaryTotal.textContent = (qCount * ppq) + ' pts';
  }

  function updateDraftTotals() {
    if (!generatedDraft) return;
    const questions = generatedDraft.questions || [];
    const totalPts = questions.reduce((sum, item) => sum + Number(item.pointsValue || 0), 0);
    generatedDraft.pointsReward = totalPts;
    generatedDraft.questionCount = questions.length;

    if (els.genPreviewMetaChip) {
      els.genPreviewMetaChip.textContent = `${questions.length} Qs · ${totalPts} pts`;
    }
    if (els.genFooterCategory) els.genFooterCategory.textContent = generatedDraft.category || '—';
    if (els.genFooterDifficulty) els.genFooterDifficulty.textContent = generatedDraft.difficulty || '—';
    if (els.genFooterTotalPoints) els.genFooterTotalPoints.textContent = totalPts + ' pts';
  }

  function renderGeneratedPreview() {
    if (!els.genPreviewCard || !els.genPreviewQuestions) return;
    if (!generatedDraft) {
      els.genPreviewCard.style.display = 'none';
      els.genPreviewQuestions.textContent = '';
      return;
    }

    els.genPreviewCard.style.display = 'block';
    if (els.genPreviewModelChip) {
      els.genPreviewModelChip.textContent = generatedModelUsed ? 'Groq · ' + generatedModelUsed : 'Generated Draft';
    }
    els.genPreviewTitleInput.value = generatedDraft.title || '';
    els.genPreviewDescInput.value = generatedDraft.description || '';
    els.genPreviewCreatorInput.value = generatedDraft.creatorName || (els.genCreatorInput.value || 'AfriWidget').trim() || 'AfriWidget';

    const range = getPointRange(generatedDraft.difficulty);
    els.genPreviewQuestions.textContent = '';

    const letters = ['A', 'B', 'C', 'D'];
    (generatedDraft.questions || []).forEach((q, qIdx) => {
      const card = el('div', 'gen-question-card');

      const top = el('div', 'gen-question-top');
      top.appendChild(el('span', 'gen-q-num', `Question ${qIdx + 1}`));

      const controls = el('div', 'gen-q-controls');
      const ptsLabel = el('label', 'field-hint', 'Points:');
      ptsLabel.style.margin = '0';
      controls.appendChild(ptsLabel);

      const ptsInput = document.createElement('input');
      ptsInput.type = 'number';
      ptsInput.className = 'gen-q-pts-input tnum';
      ptsInput.min = String(range.min);
      ptsInput.max = String(range.max);
      ptsInput.value = String(q.pointsValue || range.defaultPoints);
      ptsInput.setAttribute('aria-label', `Points for question ${qIdx + 1}`);
      ptsInput.addEventListener('change', () => {
        let val = Math.floor(Number(ptsInput.value));
        if (!Number.isFinite(val)) val = range.defaultPoints;
        if (val < range.min) val = range.min;
        if (val > range.max) val = range.max;
        ptsInput.value = String(val);
        q.pointsValue = val;
        updateDraftTotals();
      });
      controls.appendChild(ptsInput);

      const removeBtn = el('button', 'btn btn-danger-outline btn-sm', 'Remove');
      removeBtn.type = 'button';
      removeBtn.disabled = generatedDraft.questions.length <= 1;
      removeBtn.addEventListener('click', () => {
        if (generatedDraft.questions.length <= 1) return;
        generatedDraft.questions.splice(qIdx, 1);
        renderGeneratedPreview();
      });
      controls.appendChild(removeBtn);

      top.appendChild(controls);
      card.appendChild(top);

      const promptInput = document.createElement('input');
      promptInput.type = 'text';
      promptInput.className = 'gen-q-prompt-input';
      promptInput.maxLength = 240;
      promptInput.value = q.prompt || '';
      promptInput.setAttribute('aria-label', `Question ${qIdx + 1} prompt`);
      promptInput.addEventListener('input', () => {
        q.prompt = promptInput.value;
      });
      card.appendChild(promptInput);

      const optsGrid = el('div', 'gen-options-grid');
      const optionRows = [];
      (q.options || []).forEach((optText, optIdx) => {
        const row = el('div', 'gen-option-row' + (optIdx === q.correctIndex ? ' is-correct' : ''));
        optionRows.push(row);

        const pickBtn = el('button', 'gen-opt-pick', letters[optIdx] || String(optIdx + 1));
        pickBtn.type = 'button';
        pickBtn.title = 'Mark as correct answer';
        pickBtn.setAttribute('aria-label', `Mark option ${letters[optIdx] || optIdx + 1} as correct`);
        pickBtn.addEventListener('click', () => {
          q.correctIndex = optIdx;
          optionRows.forEach((r, idx) => r.classList.toggle('is-correct', idx === optIdx));
        });
        row.appendChild(pickBtn);

        const optInput = document.createElement('input');
        optInput.type = 'text';
        optInput.className = 'gen-opt-input';
        optInput.maxLength = 120;
        optInput.value = optText || '';
        optInput.setAttribute('aria-label', `Question ${qIdx + 1} option ${letters[optIdx] || optIdx + 1}`);
        optInput.addEventListener('input', () => {
          q.options[optIdx] = optInput.value;
        });
        row.appendChild(optInput);

        optsGrid.appendChild(row);
      });
      card.appendChild(optsGrid);
      els.genPreviewQuestions.appendChild(card);
    });

    updateDraftTotals();
  }

  function setGeneratorBusy(isBusy, label) {
    if (els.genGenerateBtn) {
      els.genGenerateBtn.disabled = isBusy;
      const span = els.genGenerateBtn.querySelector('span');
      if (span) span.textContent = isBusy ? (label || 'Generating with Groq...') : 'Generate Quiz with Groq';
    }
    if (els.genRegenerateBtn) {
      els.genRegenerateBtn.disabled = isBusy;
    }
  }

  function setPublishBusy(isBusy) {
    [els.genPublishTopBtn, els.genPublishBottomBtn].forEach((btn) => {
      if (!btn) return;
      btn.disabled = isBusy;
      btn.textContent = isBusy ? 'Posting Quiz...' : 'Post Quiz to Community';
    });
    if (els.genDiscardBtn) els.genDiscardBtn.disabled = isBusy;
  }

  async function runGroqQuizGeneration() {
    showFeedback(els.genErrorBanner, '');
    showFeedback(els.genPublishFeedback, '');
    if (els.genPublishedSuccessCard) els.genPublishedSuccessCard.style.display = 'none';

    const category = els.genCategorySelect.value;
    const difficulty = genSelectedDifficulty;
    const range = getPointRange(difficulty);
    let questionCount = Math.floor(Number(els.genQuestionCountInput.value || 5));
    let pointsPerQuestion = Math.floor(Number(els.genPointsPerQuestionInput.value || range.defaultPoints));
    const rawExpiryVal = els.genExpirySelect.value;
    const expiryDays = rawExpiryVal === '' ? 0 : Number(rawExpiryVal);
    const topic = String(els.genTopicInput.value || '').trim();

    if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > 20) {
      showFeedback(els.genErrorBanner, 'Number of questions must be between 1 and 20.');
      return;
    }
    if (!Number.isInteger(pointsPerQuestion) || pointsPerQuestion < range.min || pointsPerQuestion > range.max) {
      showFeedback(els.genErrorBanner, `Points per question for ${difficulty} must be between ${range.min} and ${range.max}.`);
      return;
    }

    setGeneratorBusy(true, 'Generating with Groq...');
    try {
      const res = await apiFetch('/api/community/admin/quizzes/generate', {
        method: 'POST',
        body: {
          category,
          difficulty,
          questionCount,
          pointsPerQuestion,
          expiryDays,
          topic
        }
      });

      if (!res.ok || !res.data || !res.data.draft) {
        showFeedback(els.genErrorBanner, (res.data && res.data.error) || 'Failed to generate quiz with Groq.');
        return;
      }

      generatedDraft = {
        ...res.data.draft,
        creatorName: String(els.genCreatorInput.value || 'AfriWidget').trim() || 'AfriWidget'
      };
      generatedModelUsed = res.data.modelUsed || '';
      renderGeneratedPreview();
      if (els.genPreviewCard) {
        els.genPreviewCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } finally {
      setGeneratorBusy(false);
    }
  }

  async function publishGeneratedDraft() {
    if (!generatedDraft) return;
    showFeedback(els.genPublishFeedback, '');

    const title = String(els.genPreviewTitleInput.value || '').trim();
    const description = String(els.genPreviewDescInput.value || '').trim();
    const creatorName = String(els.genPreviewCreatorInput.value || 'AfriWidget').trim() || 'AfriWidget';

    if (title.length < 4) {
      showFeedback(els.genPublishFeedback, 'Quiz title must be at least 4 characters long.');
      return;
    }

    setPublishBusy(true);
    try {
      const res = await apiFetch('/api/community/admin/quizzes', {
        method: 'POST',
        body: {
          title,
          description,
          category: generatedDraft.category,
          difficulty: generatedDraft.difficulty,
          expiryDays: els.genExpirySelect.value === '' ? (generatedDraft.expiryDays ?? 0) : Number(els.genExpirySelect.value),
          creatorName,
          questions: generatedDraft.questions
        }
      });

      if (!res.ok || !res.data || !res.data.quiz) {
        showFeedback(els.genPublishFeedback, (res.data && res.data.error) || 'Failed to publish quiz.');
        return;
      }

      const posted = res.data.quiz;
      lastPublishedQuizId = posted.quizId;
      generatedDraft = null;
      generatedModelUsed = '';
      renderGeneratedPreview();

      if (els.genPublishedSuccessCard) {
        els.genPublishedTitle.textContent = posted.title;
        els.genPublishedMeta.textContent = `${posted.category} · ${posted.difficulty} · ${posted.questionCount} questions · ${posted.pointsReward} total pts · ID: ${posted.quizId}`;
        els.genPublishedSuccessCard.style.display = 'block';
      }
      showFeedback(els.actionFeedback, `Published "${posted.title}" live to AfriWidget Community!`, 'success');
      clearFeedbackSoon();
    } finally {
      setPublishBusy(false);
    }
  }

  // Auth form handlers
  els.setupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showFeedback(els.setupError, '');
    const pwd = String(els.setupPassword.value || '');
    const confirm = String(els.setupPasswordConfirm.value || '');
    if (pwd.length < 10) {
      showFeedback(els.setupError, 'Password must be at least 10 characters.');
      return;
    }
    if (pwd !== confirm) {
      showFeedback(els.setupError, 'Passwords do not match.');
      return;
    }
    const res = await apiFetch('/api/community/admin/bootstrap', {
      method: 'POST',
      body: { password: pwd },
      skipAuthReset: true
    });
    if (!res.ok || !res.data.token) {
      showFeedback(els.setupError, (res.data && res.data.error) || 'Failed to save admin password.');
      return;
    }
    adminToken = res.data.token;
    els.setupPassword.value = '';
    els.setupPasswordConfirm.value = '';
    await checkStatus();
  });

  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showFeedback(els.loginError, '');
    const pwd = String(els.loginPassword.value || '');
    if (!pwd) {
      showFeedback(els.loginError, 'Enter your admin password.');
      return;
    }
    const res = await apiFetch('/api/community/admin/login', {
      method: 'POST',
      body: { password: pwd },
      skipAuthReset: true
    });
    if (!res.ok || !res.data.token) {
      showFeedback(els.loginError, (res.data && res.data.error) || 'Sign in failed.');
      return;
    }
    adminToken = res.data.token;
    els.loginPassword.value = '';
    startDashboard();
  });

  // Shard creation
  els.addShardForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showFeedback(els.addShardFeedback, '');
    els.submitShardBtn.disabled = true;
    els.submitShardBtn.textContent = 'Verifying & Initializing...';
    try {
      const res = await apiFetch('/api/community/admin/shards', {
        method: 'POST',
        body: {
          url: String(els.shardUrlInput.value || '').trim(),
          authToken: String(els.shardTokenInput.value || '').trim(),
          label: String(els.shardLabelInput.value || '').trim(),
          weight: Number(els.shardWeightInput.value || 100)
        }
      });
      if (!res.ok) {
        showFeedback(els.addShardFeedback, (res.data && res.data.error) || 'Failed to add Turso shard.');
        return;
      }
      closeShardModal();
      showFeedback(els.actionFeedback, 'Turso shard verified and added to cluster.', 'success');
      clearFeedbackSoon();
      await refreshActiveView(true);
    } finally {
      els.submitShardBtn.disabled = false;
      els.submitShardBtn.textContent = 'Verify & Add Shard';
    }
  });

  // Navigation & Drawer
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.getAttribute('data-nav-view')));
  });
  els.openSidebarBtn.addEventListener('click', () => setMobileDrawerOpen(true));
  els.closeSidebarBtn.addEventListener('click', () => setMobileDrawerOpen(false));
  els.sidebarBackdrop.addEventListener('click', () => setMobileDrawerOpen(false));

  if (els.overviewAiQuizBtn) els.overviewAiQuizBtn.addEventListener('click', () => switchView('generator'));
  if (els.quizzesAiGenerateBtn) els.quizzesAiGenerateBtn.addEventListener('click', () => switchView('generator'));
  els.viewAllQuizzesBtn.addEventListener('click', () => switchView('quizzes'));
  els.viewAllCommentsBtn.addEventListener('click', () => switchView('comments'));
  els.overviewManageShardsBtn.addEventListener('click', () => switchView('shards'));
  els.overviewAddShardBtn.addEventListener('click', openShardModal);

  // Generator controls
  document.querySelectorAll('[data-gen-difficulty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      genSelectedDifficulty = btn.getAttribute('data-gen-difficulty') || 'Easy';
      document.querySelectorAll('[data-gen-difficulty]').forEach((b) => b.classList.toggle('active', b === btn));
      syncGeneratorFormSummary(true);
    });
  });

  document.querySelectorAll('[data-gen-count]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cnt = btn.getAttribute('data-gen-count');
      if (cnt && els.genQuestionCountInput) {
        els.genQuestionCountInput.value = cnt;
        syncGeneratorFormSummary(false);
      }
    });
  });

  if (els.genQuestionCountInput) {
    els.genQuestionCountInput.addEventListener('input', () => syncGeneratorFormSummary(false));
  }
  if (els.genPointsPerQuestionInput) {
    els.genPointsPerQuestionInput.addEventListener('input', () => syncGeneratorFormSummary(false));
  }
  if (els.genQuizForm) {
    els.genQuizForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runGroqQuizGeneration();
    });
  }
  if (els.genRegenerateBtn) {
    els.genRegenerateBtn.addEventListener('click', runGroqQuizGeneration);
  }
  if (els.genPublishTopBtn) {
    els.genPublishTopBtn.addEventListener('click', publishGeneratedDraft);
  }
  if (els.genPublishBottomBtn) {
    els.genPublishBottomBtn.addEventListener('click', publishGeneratedDraft);
  }
  if (els.genDiscardBtn) {
    els.genDiscardBtn.addEventListener('click', () => {
      generatedDraft = null;
      generatedModelUsed = '';
      showFeedback(els.genPublishFeedback, '');
      renderGeneratedPreview();
    });
  }
  if (els.genPublishedInspectBtn) {
    els.genPublishedInspectBtn.addEventListener('click', () => {
      if (lastPublishedQuizId) openQuizInspector(lastPublishedQuizId);
    });
  }
  if (els.genPublishedViewAllBtn) {
    els.genPublishedViewAllBtn.addEventListener('click', () => switchView('quizzes'));
  }

  syncGeneratorFormSummary(true);

  // Refresh & Probe buttons
  els.globalRefreshBtn.addEventListener('click', () => refreshActiveView(currentView === 'shards'));
  els.quizzesRefreshBtn.addEventListener('click', loadQuizzes);
  els.commentsRefreshBtn.addEventListener('click', loadComments);
  els.playersRefreshBtn.addEventListener('click', loadPlayers);
  els.probeShardsBtn.addEventListener('click', () => loadShards(true));
  els.openAddShardModalBtn.addEventListener('click', openShardModal);

  // Filters
  function debounceReload(key, fn) {
    clearTimeout(searchTimers[key]);
    searchTimers[key] = setTimeout(fn, 220);
  }
  els.quizSearchInput.addEventListener('input', () => debounceReload('quiz', loadQuizzes));
  els.quizCategorySelect.addEventListener('change', loadQuizzes);
  document.querySelectorAll('[data-quiz-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      quizStatusFilter = btn.getAttribute('data-quiz-status') || 'all';
      document.querySelectorAll('[data-quiz-status]').forEach((b) => b.classList.toggle('active', b === btn));
      loadQuizzes();
    });
  });

  els.commentSearchInput.addEventListener('input', () => debounceReload('comment', loadComments));
  els.playerSearchInput.addEventListener('input', () => debounceReload('player', loadPlayers));
  els.playerSortSelect.addEventListener('change', loadPlayers);

  // Modals
  els.closeQuizModalBtn.addEventListener('click', closeQuizInspector);
  els.closeQuizModalFooterBtn.addEventListener('click', closeQuizInspector);
  els.quizModalBackdrop.addEventListener('click', (e) => {
    if (e.target === els.quizModalBackdrop) closeQuizInspector();
  });

  els.closeShardModalBtn.addEventListener('click', closeShardModal);
  els.cancelShardModalBtn.addEventListener('click', closeShardModal);
  els.shardModalBackdrop.addEventListener('click', (e) => {
    if (e.target === els.shardModalBackdrop) closeShardModal();
  });

  els.closeConfirmModalBtn.addEventListener('click', closeConfirmModal);
  els.cancelConfirmBtn.addEventListener('click', closeConfirmModal);
  els.confirmModalBackdrop.addEventListener('click', (e) => {
    if (e.target === els.confirmModalBackdrop) closeConfirmModal();
  });
  els.acceptConfirmBtn.addEventListener('click', async () => {
    if (!pendingConfirmAction) {
      closeConfirmModal();
      return;
    }
    const fn = pendingConfirmAction;
    els.acceptConfirmBtn.disabled = true;
    els.acceptConfirmBtn.textContent = 'Working...';
    try {
      await fn();
    } finally {
      closeConfirmModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeQuizInspector();
      closeShardModal();
      closeConfirmModal();
      setMobileDrawerOpen(false);
    }
  });

  // Logout
  els.logoutBtn.addEventListener('click', () => {
    adminToken = '';
    currentView = 'overview';
    generatedDraft = null;
    generatedModelUsed = '';
    lastPublishedQuizId = '';
    renderGeneratedPreview();
    if (els.genPublishedSuccessCard) els.genPublishedSuccessCard.style.display = 'none';
    setMobileDrawerOpen(false);
    showFeedback(els.actionFeedback, '');
    showFeedback(els.loginError, '');
    els.loginPassword.value = '';
    checkStatus();
  });

  // ==================== REWARDS & AUCTIONS ADMIN ====================
  let auctionFilter = 'all';
  let storeTab = 'items';
  let cachedAuctions = [];
  let cachedStoreItems = [];
  let cachedRedemptions = [];
  let editingAuctionId = '';
  let editingStoreItemId = '';
  let deliverTarget = null; // { type: 'auction'|'redemption', id, label }

  const rwEls = {
    aucKpiActive: document.getElementById('aucKpiActive'),
    aucKpiScheduled: document.getElementById('aucKpiScheduled'),
    aucKpiReserved: document.getElementById('aucKpiReserved'),
    aucKpiEnded: document.getElementById('aucKpiEnded'),
    aucKpiCancelled: document.getElementById('aucKpiCancelled'),
    aucKpiPendingDel: document.getElementById('aucKpiPendingDel'),
    auctionsCountBadge: document.getElementById('auctionsCountBadge'),
    auctionsRefreshBtn: document.getElementById('auctionsRefreshBtn'),
    openCreateAuctionBtn: document.getElementById('openCreateAuctionBtn'),
    adminAuctionsList: document.getElementById('adminAuctionsList'),

    storeKpiActive: document.getElementById('storeKpiActive'),
    storeKpiTotal: document.getElementById('storeKpiTotal'),
    storeKpiPendingDel: document.getElementById('storeKpiPendingDel'),
    storeCountBadge: document.getElementById('storeCountBadge'),
    storeRefreshBtn: document.getElementById('storeRefreshBtn'),
    openCreateStoreItemBtn: document.getElementById('openCreateStoreItemBtn'),
    adminStoreItemsList: document.getElementById('adminStoreItemsList'),
    adminStoreRedemptionsList: document.getElementById('adminStoreRedemptionsList'),

    auctionModalBackdrop: document.getElementById('auctionModalBackdrop'),
    auctionModalTitle: document.getElementById('auctionModalTitle'),
    closeAuctionModalBtn: document.getElementById('closeAuctionModalBtn'),
    cancelAuctionModalBtn: document.getElementById('cancelAuctionModalBtn'),
    auctionForm: document.getElementById('auctionForm'),
    aucTitleInput: document.getElementById('aucTitleInput'),
    aucValueInput: document.getElementById('aucValueInput'),
    aucStartingBidInput: document.getElementById('aucStartingBidInput'),
    aucMinIncInput: document.getElementById('aucMinIncInput'),
    aucStartsAtInput: document.getElementById('aucStartsAtInput'),
    aucEndsAtInput: document.getElementById('aucEndsAtInput'),
    aucSnipeWindowInput: document.getElementById('aucSnipeWindowInput'),
    aucSnipeExtendInput: document.getElementById('aucSnipeExtendInput'),
    aucImageFileInput: document.getElementById('aucImageFileInput'),
    aucImagePreview: document.getElementById('aucImagePreview'),
    aucClearImageBtn: document.getElementById('aucClearImageBtn'),
    aucImageUrlInput: document.getElementById('aucImageUrlInput'),
    aucDescInput: document.getElementById('aucDescInput'),
    auctionFormFeedback: document.getElementById('auctionFormFeedback'),
    saveAuctionDraftBtn: document.getElementById('saveAuctionDraftBtn'),
    saveAuctionPublishBtn: document.getElementById('saveAuctionPublishBtn'),

    auctionBidsModalBackdrop: document.getElementById('auctionBidsModalBackdrop'),
    auctionBidsModalTitle: document.getElementById('auctionBidsModalTitle'),
    auctionBidsModalBody: document.getElementById('auctionBidsModalBody'),
    closeAuctionBidsModalBtn: document.getElementById('closeAuctionBidsModalBtn'),
    closeAuctionBidsFooterBtn: document.getElementById('closeAuctionBidsFooterBtn'),

    storeItemModalBackdrop: document.getElementById('storeItemModalBackdrop'),
    storeItemModalTitle: document.getElementById('storeItemModalTitle'),
    closeStoreItemModalBtn: document.getElementById('closeStoreItemModalBtn'),
    cancelStoreItemModalBtn: document.getElementById('cancelStoreItemModalBtn'),
    storeItemForm: document.getElementById('storeItemForm'),
    stiTitleInput: document.getElementById('stiTitleInput'),
    stiValueInput: document.getElementById('stiValueInput'),
    stiPriceInput: document.getElementById('stiPriceInput'),
    stiStockInput: document.getElementById('stiStockInput'),
    stiStatusSelect: document.getElementById('stiStatusSelect'),
    stiImageFileInput: document.getElementById('stiImageFileInput'),
    stiImagePreview: document.getElementById('stiImagePreview'),
    stiClearImageBtn: document.getElementById('stiClearImageBtn'),
    stiImageUrlInput: document.getElementById('stiImageUrlInput'),
    stiDescInput: document.getElementById('stiDescInput'),
    storeItemFormFeedback: document.getElementById('storeItemFormFeedback'),
    saveStoreItemBtn: document.getElementById('saveStoreItemBtn'),

    deliverModalBackdrop: document.getElementById('deliverModalBackdrop'),
    deliverModalTitle: document.getElementById('deliverModalTitle'),
    deliverModalSummary: document.getElementById('deliverModalSummary'),
    deliverNoteInput: document.getElementById('deliverNoteInput'),
    deliverForm: document.getElementById('deliverForm'),
    deliverFormFeedback: document.getElementById('deliverFormFeedback'),
    closeDeliverModalBtn: document.getElementById('closeDeliverModalBtn'),
    cancelDeliverModalBtn: document.getElementById('cancelDeliverModalBtn'),
    submitDeliverBtn: document.getElementById('submitDeliverBtn')
  };

  function toDatetimeLocalValue(ts) {
    const d = ts ? new Date(Number(ts)) : new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function makeRewardThumb(url, label) {
    if (url) {
      const img = document.createElement('img');
      img.className = 'rw-thumb';
      img.src = url;
      img.alt = label || 'Gift card';
      img.loading = 'lazy';
      return img;
    }
    return el('div', 'rw-thumb-placeholder', 'Card');
  }

  function setPreviewImage(imgEl, url) {
    if (!imgEl) return;
    if (url) {
      imgEl.src = url;
      imgEl.style.display = 'block';
    } else {
      imgEl.removeAttribute('src');
      imgEl.style.display = 'none';
    }
  }

  async function handleImageUpload(fileInput, urlInput, previewImg, feedbackEl) {
    const file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (!file) return;
    showFeedback(feedbackEl, '');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      showFeedback(feedbackEl, 'Only PNG, JPEG, or WebP images are supported.');
      fileInput.value = '';
      return;
    }
    if (file.size > 512 * 1024) {
      showFeedback(feedbackEl, 'Image must be 512 KB or smaller.');
      fileInput.value = '';
      return;
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    }).catch(() => '');
    if (!dataUrl) {
      showFeedback(feedbackEl, 'Could not read the selected image.');
      return;
    }
    const res = await apiFetch('/api/community/admin/rewards/upload', {
      method: 'POST',
      body: { dataUrl }
    });
    if (!res.ok || !res.data || !res.data.imageUrl) {
      showFeedback(feedbackEl, (res.data && res.data.error) || 'Image upload failed.');
      return;
    }
    urlInput.value = res.data.imageUrl;
    setPreviewImage(previewImg, res.data.imageUrl);
    showFeedback(feedbackEl, 'Image uploaded.', 'success');
  }

  function auctionStatusChip(status) {
    const map = {
      active: { label: 'Active', variant: 'online' },
      scheduled: { label: 'Upcoming', variant: 'yellow' },
      draft: { label: 'Draft', variant: 'neutral' },
      paused: { label: 'Paused', variant: 'degraded' },
      ended: { label: 'Ended', variant: 'neutral' },
      cancelled: { label: 'Cancelled', variant: 'offline' }
    };
    const info = map[status] || { label: status, variant: 'neutral' };
    return makeChip(info.label, info.variant);
  }

  function renderRewardsSummary(summary) {
    if (!summary) return;
    const a = summary.auctions || {};
    if (rwEls.aucKpiActive) rwEls.aucKpiActive.textContent = String(a.active || 0);
    if (rwEls.aucKpiScheduled) rwEls.aucKpiScheduled.textContent = `${a.scheduled || 0} upcoming · ${a.draft || 0} drafts`;
    if (rwEls.aucKpiReserved) rwEls.aucKpiReserved.textContent = String(summary.totalReservedPoints || 0);
    if (rwEls.aucKpiEnded) rwEls.aucKpiEnded.textContent = String(a.ended || 0);
    if (rwEls.aucKpiCancelled) rwEls.aucKpiCancelled.textContent = `${a.cancelled || 0} cancelled`;
    if (rwEls.aucKpiPendingDel) rwEls.aucKpiPendingDel.textContent = String(summary.pendingAuctionDeliveries || 0);

    if (rwEls.storeKpiActive) rwEls.storeKpiActive.textContent = String(summary.storeItemsActive || 0);
    if (rwEls.storeKpiTotal) rwEls.storeKpiTotal.textContent = `${summary.storeItemsTotal || 0} total listed`;
    if (rwEls.storeKpiPendingDel) rwEls.storeKpiPendingDel.textContent = String(summary.pendingStoreDeliveries || 0);
  }

  async function loadAdminAuctions() {
    const [sumRes, listRes] = await Promise.all([
      apiFetch('/api/community/admin/rewards/summary'),
      apiFetch('/api/community/admin/auctions')
    ]);
    if (sumRes.ok) renderRewardsSummary(sumRes.data);
    if (!listRes.ok) {
      showFeedback(els.actionFeedback, (listRes.data && listRes.data.error) || 'Failed to load auctions.');
      return;
    }
    cachedAuctions = listRes.data.auctions || [];
    renderAdminAuctionsList();
  }

  function renderAdminAuctionsList() {
    const filtered = auctionFilter === 'all'
      ? cachedAuctions
      : cachedAuctions.filter((a) => a.status === auctionFilter);
    rwEls.auctionsCountBadge.textContent = `${filtered.length} shown`;
    rwEls.adminAuctionsList.textContent = '';

    if (filtered.length === 0) {
      rwEls.adminAuctionsList.appendChild(el('div', 'empty-state', 'No auctions match this filter yet.'));
      return;
    }

    filtered.forEach((auc) => {
      const card = el('div', 'mod-item');
      const inner = el('div', 'rw-row-inner');
      inner.appendChild(makeRewardThumb(auc.imageUrl, auc.title));

      const main = el('div', 'mod-main');
      const titleRow = el('div', 'mod-title-row');
      titleRow.appendChild(el('span', 'mod-title', `${auc.title} (${auc.monetaryValue})`));
      titleRow.appendChild(auctionStatusChip(auc.status));
      if (auc.status === 'ended' && auc.currentWinnerId) {
        titleRow.appendChild(makeChip(auc.deliveryStatus === 'delivered' ? 'Delivered' : 'Pending Delivery', auc.deliveryStatus === 'delivered' ? 'online' : 'yellow'));
      }
      main.appendChild(titleRow);

      if (auc.description) {
        main.appendChild(el('div', 'mod-sub', auc.description));
      }

      const meta = el('div', 'mod-meta tnum');
      meta.appendChild(el('span', '', `Start: ${auc.startingBid} pts (+${auc.minIncrement})`));
      meta.appendChild(el('span', '', auc.currentBid > 0 ? `Top Bid: ${auc.currentBid} pts (${auc.currentWinnerName || 'Winner'})` : 'No bids yet'));
      meta.appendChild(el('span', '', `${auc.uniqueBidders || 0} bidder${auc.uniqueBidders === 1 ? '' : 's'} · ${auc.bidCount || 0} bid${auc.bidCount === 1 ? '' : 's'}`));
      meta.appendChild(el('span', '', `Window: ${formatDate(auc.startsAt)} to ${formatDate(auc.endsAt)}`));
      if (auc.antiSnipeWindowSec > 0 && auc.antiSnipeExtendSec > 0) {
        meta.appendChild(el('span', '', `Anti-snipe: +${auc.antiSnipeExtendSec}s in last ${auc.antiSnipeWindowSec}s`));
      }
      meta.appendChild(el('span', 'mono', auc.auctionId));
      main.appendChild(meta);

      inner.appendChild(main);
      card.appendChild(inner);

      const actions = el('div', 'mod-actions');
      const bidsBtn = el('button', 'btn btn-outline btn-sm', 'Bids');
      bidsBtn.type = 'button';
      bidsBtn.addEventListener('click', () => openAuctionBidsModal(auc.auctionId));
      actions.appendChild(bidsBtn);

      if (!['ended', 'cancelled'].includes(auc.status)) {
        const editBtn = el('button', 'btn btn-outline btn-sm', 'Edit');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openAuctionModal(auc));
        actions.appendChild(editBtn);
      }
      if (auc.status === 'draft') {
        const pubBtn = el('button', 'btn btn-yellow btn-sm', 'Publish');
        pubBtn.type = 'button';
        pubBtn.addEventListener('click', () => runAuctionAction(auc.auctionId, 'publish'));
        actions.appendChild(pubBtn);
      }
      if (auc.status === 'active' || auc.status === 'scheduled') {
        const pauseBtn = el('button', 'btn btn-outline btn-sm', 'Pause');
        pauseBtn.type = 'button';
        pauseBtn.addEventListener('click', () => runAuctionAction(auc.auctionId, 'pause'));
        actions.appendChild(pauseBtn);
      }
      if (auc.status === 'paused') {
        const resBtn = el('button', 'btn btn-yellow btn-sm', 'Resume');
        resBtn.type = 'button';
        resBtn.addEventListener('click', () => runAuctionAction(auc.auctionId, 'resume'));
        actions.appendChild(resBtn);
      }
      if (['active', 'scheduled', 'paused'].includes(auc.status)) {
        const closeBtn = el('button', 'btn btn-navy btn-sm', 'Close Now');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', () => {
          openConfirmModal(
            'Close Auction Now',
            `Close "${auc.title}" immediately? If there is a highest bidder, their reserved points will be permanently deducted and they will be notified as the winner.`,
            'Close Auction',
            () => runAuctionAction(auc.auctionId, 'close')
          );
        });
        actions.appendChild(closeBtn);

        const cancelBtn = el('button', 'btn btn-danger-outline btn-sm', 'Cancel');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', () => {
          openConfirmModal(
            'Cancel Auction',
            `Cancel "${auc.title}"? All reserved points will be automatically released and bidders will be notified.`,
            'Cancel Auction',
            () => runAuctionAction(auc.auctionId, 'cancel')
          );
        });
        actions.appendChild(cancelBtn);
      }
      if (auc.status === 'ended' && auc.currentWinnerId) {
        const delBtn = el('button', 'btn btn-yellow btn-sm', auc.deliveryStatus === 'delivered' ? 'Update Delivery' : 'Mark Delivered');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => openDeliverModal('auction', auc.auctionId, `${auc.title} (${auc.monetaryValue}) — Winner: ${auc.currentWinnerName || auc.currentWinnerId}`, auc.deliveryNote || ''));
        actions.appendChild(delBtn);
      }

      card.appendChild(actions);
      rwEls.adminAuctionsList.appendChild(card);
    });
  }

  async function runAuctionAction(auctionId, action) {
    const res = await apiFetch(`/api/community/admin/auctions/${encodeURIComponent(auctionId)}/action`, {
      method: 'POST',
      body: { action }
    });
    if (!res.ok) {
      showFeedback(els.actionFeedback, (res.data && res.data.error) || `Failed to ${action} auction.`);
      return;
    }
    showFeedback(els.actionFeedback, `Auction updated (${action}).`, 'success');
    clearFeedbackSoon();
    await loadAdminAuctions();
  }

  function openAuctionModal(auction = null) {
    editingAuctionId = auction ? auction.auctionId : '';
    showFeedback(rwEls.auctionFormFeedback, '');
    rwEls.aucImageFileInput.value = '';
    if (auction) {
      rwEls.auctionModalTitle.textContent = 'Edit Gift Card Auction';
      rwEls.aucTitleInput.value = auction.title || '';
      rwEls.aucValueInput.value = auction.monetaryValue || '';
      rwEls.aucStartingBidInput.value = String(auction.startingBid || 50);
      rwEls.aucStartingBidInput.disabled = Number(auction.bidCount || 0) > 0;
      rwEls.aucMinIncInput.value = String(auction.minIncrement || 5);
      rwEls.aucStartsAtInput.value = toDatetimeLocalValue(auction.startsAt);
      rwEls.aucStartsAtInput.disabled = Number(auction.bidCount || 0) > 0;
      rwEls.aucEndsAtInput.value = toDatetimeLocalValue(auction.endsAt);
      rwEls.aucSnipeWindowInput.value = String(auction.antiSnipeWindowSec || 0);
      rwEls.aucSnipeExtendInput.value = String(auction.antiSnipeExtendSec || 0);
      rwEls.aucImageUrlInput.value = auction.imageUrl || '';
      setPreviewImage(rwEls.aucImagePreview, auction.imageUrl || '');
      rwEls.aucDescInput.value = auction.description || '';
      rwEls.saveAuctionDraftBtn.textContent = 'Save Changes';
      rwEls.saveAuctionPublishBtn.style.display = auction.status === 'draft' ? 'inline-flex' : 'none';
    } else {
      rwEls.auctionModalTitle.textContent = 'Create Gift Card Auction';
      const now = Date.now();
      rwEls.aucTitleInput.value = '';
      rwEls.aucValueInput.value = '';
      rwEls.aucStartingBidInput.value = '50';
      rwEls.aucStartingBidInput.disabled = false;
      rwEls.aucMinIncInput.value = '5';
      rwEls.aucStartsAtInput.value = toDatetimeLocalValue(now);
      rwEls.aucStartsAtInput.disabled = false;
      rwEls.aucEndsAtInput.value = toDatetimeLocalValue(now + 24 * 60 * 60 * 1000);
      rwEls.aucSnipeWindowInput.value = '120';
      rwEls.aucSnipeExtendInput.value = '120';
      rwEls.aucImageUrlInput.value = '';
      setPreviewImage(rwEls.aucImagePreview, '');
      rwEls.aucDescInput.value = '';
      rwEls.saveAuctionDraftBtn.textContent = 'Save Draft';
      rwEls.saveAuctionPublishBtn.style.display = 'inline-flex';
    }
    rwEls.auctionModalBackdrop.classList.add('open');
  }

  function closeAuctionModal() {
    rwEls.auctionModalBackdrop.classList.remove('open');
  }

  async function submitAuctionForm(publishNow) {
    showFeedback(rwEls.auctionFormFeedback, '');
    const startsMs = Date.parse(rwEls.aucStartsAtInput.value);
    const endsMs = Date.parse(rwEls.aucEndsAtInput.value);
    if (!Number.isFinite(startsMs) || !Number.isFinite(endsMs)) {
      showFeedback(rwEls.auctionFormFeedback, 'Please select valid start and end dates.');
      return;
    }
    const payload = {
      title: String(rwEls.aucTitleInput.value || '').trim(),
      monetaryValue: String(rwEls.aucValueInput.value || '').trim(),
      startingBid: Math.floor(Number(rwEls.aucStartingBidInput.value)),
      minIncrement: Math.floor(Number(rwEls.aucMinIncInput.value)),
      startsAt: startsMs,
      endsAt: endsMs,
      antiSnipeWindowSec: Math.floor(Number(rwEls.aucSnipeWindowInput.value || 0)),
      antiSnipeExtendSec: Math.floor(Number(rwEls.aucSnipeExtendInput.value || 0)),
      imageUrl: String(rwEls.aucImageUrlInput.value || '').trim(),
      description: String(rwEls.aucDescInput.value || '').trim(),
      publish: Boolean(publishNow)
    };

    const btn = publishNow ? rwEls.saveAuctionPublishBtn : rwEls.saveAuctionDraftBtn;
    btn.disabled = true;
    try {
      const path = editingAuctionId
        ? `/api/community/admin/auctions/${encodeURIComponent(editingAuctionId)}`
        : '/api/community/admin/auctions';
      const method = editingAuctionId ? 'PUT' : 'POST';
      const res = await apiFetch(path, { method, body: payload });
      if (!res.ok) {
        showFeedback(rwEls.auctionFormFeedback, (res.data && res.data.error) || 'Failed to save auction.');
        return;
      }
      if (editingAuctionId && publishNow) {
        await apiFetch(`/api/community/admin/auctions/${encodeURIComponent(editingAuctionId)}/action`, {
          method: 'POST',
          body: { action: 'publish' }
        });
      }
      closeAuctionModal();
      showFeedback(els.actionFeedback, publishNow ? 'Auction published.' : 'Auction saved.', 'success');
      clearFeedbackSoon();
      await loadAdminAuctions();
    } finally {
      btn.disabled = false;
    }
  }

  async function openAuctionBidsModal(auctionId) {
    rwEls.auctionBidsModalBody.textContent = '';
    rwEls.auctionBidsModalBody.appendChild(el('div', 'empty-state', 'Loading bid history...'));
    rwEls.auctionBidsModalBackdrop.classList.add('open');

    const res = await apiFetch(`/api/community/admin/auctions/${encodeURIComponent(auctionId)}/bids`);
    rwEls.auctionBidsModalBody.textContent = '';
    if (!res.ok) {
      rwEls.auctionBidsModalBody.appendChild(el('div', 'empty-state', (res.data && res.data.error) || 'Failed to load bids.'));
      return;
    }
    const auc = res.data.auction;
    const bids = res.data.bids || [];
    rwEls.auctionBidsModalTitle.textContent = `Bids: ${auc.title} (${auc.monetaryValue})`;
    if (bids.length === 0) {
      rwEls.auctionBidsModalBody.appendChild(el('div', 'empty-state', 'No bids placed on this auction yet.'));
      return;
    }
    bids.forEach((b) => {
      const row = el('div', 'rw-bid-row tnum');
      const left = el('div');
      left.appendChild(el('strong', '', `${b.playerName} `));
      left.appendChild(el('span', 'mono', `(${b.playerId})`));
      const meta = el('div', 'mod-meta', formatDate(b.createdAt));
      left.appendChild(meta);
      row.appendChild(left);

      const right = el('div', 'mod-actions');
      right.appendChild(el('strong', '', `${b.amount} pts`));
      const variant = b.status === 'winning' || b.status === 'won' ? 'online' : (b.status === 'cancelled' ? 'offline' : 'neutral');
      right.appendChild(makeChip(b.status, variant));
      row.appendChild(right);
      rwEls.auctionBidsModalBody.appendChild(row);
    });
  }

  async function loadAdminStore() {
    const [sumRes, itemsRes, redRes] = await Promise.all([
      apiFetch('/api/community/admin/rewards/summary'),
      apiFetch('/api/community/admin/store/items'),
      apiFetch('/api/community/admin/store/redemptions')
    ]);
    if (sumRes.ok) renderRewardsSummary(sumRes.data);
    if (!itemsRes.ok) {
      showFeedback(els.actionFeedback, (itemsRes.data && itemsRes.data.error) || 'Failed to load store items.');
      return;
    }
    cachedStoreItems = itemsRes.data.items || [];
    cachedRedemptions = redRes.ok ? (redRes.data.redemptions || []) : [];
    renderAdminStoreView();
  }

  function renderAdminStoreView() {
    const showingItems = storeTab === 'items';
    rwEls.adminStoreItemsList.style.display = showingItems ? 'flex' : 'none';
    rwEls.adminStoreRedemptionsList.style.display = showingItems ? 'none' : 'flex';
    rwEls.storeCountBadge.textContent = showingItems
      ? `${cachedStoreItems.length} item${cachedStoreItems.length === 1 ? '' : 's'}`
      : `${cachedRedemptions.length} redemption${cachedRedemptions.length === 1 ? '' : 's'}`;

    if (showingItems) {
      rwEls.adminStoreItemsList.textContent = '';
      if (cachedStoreItems.length === 0) {
        rwEls.adminStoreItemsList.appendChild(el('div', 'empty-state', 'No rewards added to the store yet.'));
        return;
      }
      cachedStoreItems.forEach((item) => {
        const card = el('div', 'mod-item');
        const inner = el('div', 'rw-row-inner');
        inner.appendChild(makeRewardThumb(item.imageUrl, item.title));
        const main = el('div', 'mod-main');
        const titleRow = el('div', 'mod-title-row');
        titleRow.appendChild(el('span', 'mod-title', `${item.title} (${item.monetaryValue})`));
        titleRow.appendChild(makeChip(item.status, item.status === 'active' ? 'online' : (item.status === 'paused' ? 'degraded' : 'neutral')));
        main.appendChild(titleRow);
        if (item.description) main.appendChild(el('div', 'mod-sub', item.description));
        const meta = el('div', 'mod-meta tnum');
        meta.appendChild(el('span', '', `Price: ${item.pointPrice} pts`));
        meta.appendChild(el('span', '', item.stockQuantity === null ? 'Stock: Unlimited' : `Stock: ${item.stockQuantity} left`));
        meta.appendChild(el('span', '', `${item.redeemedCount || 0} redeemed`));
        meta.appendChild(el('span', 'mono', item.itemId));
        main.appendChild(meta);
        inner.appendChild(main);
        card.appendChild(inner);

        const actions = el('div', 'mod-actions');
        const editBtn = el('button', 'btn btn-outline btn-sm', 'Edit');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openStoreItemModal(item));
        actions.appendChild(editBtn);

        const nextStatus = item.status === 'active' ? 'paused' : 'active';
        const toggleBtn = el('button', nextStatus === 'active' ? 'btn btn-yellow btn-sm' : 'btn btn-outline btn-sm', nextStatus === 'active' ? 'Activate' : 'Pause');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', async () => {
          const res = await apiFetch(`/api/community/admin/store/items/${encodeURIComponent(item.itemId)}/status`, {
            method: 'POST',
            body: { status: nextStatus }
          });
          if (!res.ok) {
            showFeedback(els.actionFeedback, (res.data && res.data.error) || 'Failed to update status.');
            return;
          }
          await loadAdminStore();
        });
        actions.appendChild(toggleBtn);
        card.appendChild(actions);
        rwEls.adminStoreItemsList.appendChild(card);
      });
    } else {
      rwEls.adminStoreRedemptionsList.textContent = '';
      if (cachedRedemptions.length === 0) {
        rwEls.adminStoreRedemptionsList.appendChild(el('div', 'empty-state', 'No store redemptions yet.'));
        return;
      }
      cachedRedemptions.forEach((r) => {
        const card = el('div', 'mod-item');
        const main = el('div', 'mod-main');
        const titleRow = el('div', 'mod-title-row');
        titleRow.appendChild(el('span', 'mod-title', `${r.itemTitle} (${r.monetaryValue})`));
        titleRow.appendChild(makeChip(r.deliveryStatus === 'delivered' ? 'Delivered' : 'Pending Delivery', r.deliveryStatus === 'delivered' ? 'online' : 'yellow'));
        main.appendChild(titleRow);
        const meta = el('div', 'mod-meta tnum');
        meta.appendChild(el('span', '', `User: ${r.playerName} (${r.playerId})`));
        meta.appendChild(el('span', '', `Paid: ${r.pointsPaid} pts`));
        meta.appendChild(el('span', '', formatDate(r.createdAt)));
        meta.appendChild(el('span', 'mono', r.redemptionId));
        main.appendChild(meta);
        card.appendChild(main);

        const actions = el('div', 'mod-actions');
        const delBtn = el('button', 'btn btn-yellow btn-sm', r.deliveryStatus === 'delivered' ? 'Update Note' : 'Mark Delivered');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => openDeliverModal('redemption', r.redemptionId, `${r.itemTitle} (${r.monetaryValue}) — User: ${r.playerName}`, r.deliveryNote || ''));
        actions.appendChild(delBtn);
        card.appendChild(actions);
        rwEls.adminStoreRedemptionsList.appendChild(card);
      });
    }
  }

  function openStoreItemModal(item = null) {
    editingStoreItemId = item ? item.itemId : '';
    showFeedback(rwEls.storeItemFormFeedback, '');
    rwEls.stiImageFileInput.value = '';
    if (item) {
      rwEls.storeItemModalTitle.textContent = 'Edit Store Reward';
      rwEls.stiTitleInput.value = item.title || '';
      rwEls.stiValueInput.value = item.monetaryValue || '';
      rwEls.stiPriceInput.value = String(item.pointPrice || 100);
      rwEls.stiStockInput.value = item.stockQuantity === null || item.stockQuantity === undefined ? '' : String(item.stockQuantity);
      rwEls.stiStatusSelect.value = item.status || 'active';
      rwEls.stiImageUrlInput.value = item.imageUrl || '';
      setPreviewImage(rwEls.stiImagePreview, item.imageUrl || '');
      rwEls.stiDescInput.value = item.description || '';
    } else {
      rwEls.storeItemModalTitle.textContent = 'Add Store Reward';
      rwEls.stiTitleInput.value = '';
      rwEls.stiValueInput.value = '';
      rwEls.stiPriceInput.value = '100';
      rwEls.stiStockInput.value = '';
      rwEls.stiStatusSelect.value = 'active';
      rwEls.stiImageUrlInput.value = '';
      setPreviewImage(rwEls.stiImagePreview, '');
      rwEls.stiDescInput.value = '';
    }
    rwEls.storeItemModalBackdrop.classList.add('open');
  }

  function closeStoreItemModal() {
    rwEls.storeItemModalBackdrop.classList.remove('open');
  }

  function openDeliverModal(type, id, summary, existingNote) {
    deliverTarget = { type, id };
    rwEls.deliverModalTitle.textContent = type === 'auction' ? 'Mark Auction Reward Delivered' : 'Mark Redemption Delivered';
    rwEls.deliverModalSummary.textContent = summary;
    rwEls.deliverNoteInput.value = existingNote || '';
    showFeedback(rwEls.deliverFormFeedback, '');
    rwEls.deliverModalBackdrop.classList.add('open');
  }

  function closeDeliverModal() {
    deliverTarget = null;
    rwEls.deliverModalBackdrop.classList.remove('open');
  }

  // Event listeners for Auctions & Store Admin
  document.querySelectorAll('[data-auc-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      auctionFilter = btn.getAttribute('data-auc-filter') || 'all';
      document.querySelectorAll('[data-auc-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderAdminAuctionsList();
    });
  });
  document.querySelectorAll('[data-store-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      storeTab = btn.getAttribute('data-store-tab') || 'items';
      document.querySelectorAll('[data-store-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      renderAdminStoreView();
    });
  });

  if (rwEls.auctionsRefreshBtn) rwEls.auctionsRefreshBtn.addEventListener('click', loadAdminAuctions);
  if (rwEls.openCreateAuctionBtn) rwEls.openCreateAuctionBtn.addEventListener('click', () => openAuctionModal(null));
  if (rwEls.closeAuctionModalBtn) rwEls.closeAuctionModalBtn.addEventListener('click', closeAuctionModal);
  if (rwEls.cancelAuctionModalBtn) rwEls.cancelAuctionModalBtn.addEventListener('click', closeAuctionModal);
  if (rwEls.auctionModalBackdrop) rwEls.auctionModalBackdrop.addEventListener('click', (e) => { if (e.target === rwEls.auctionModalBackdrop) closeAuctionModal(); });
  if (rwEls.auctionForm) rwEls.auctionForm.addEventListener('submit', (e) => { e.preventDefault(); submitAuctionForm(false); });
  if (rwEls.saveAuctionPublishBtn) rwEls.saveAuctionPublishBtn.addEventListener('click', () => submitAuctionForm(true));
  if (rwEls.aucImageFileInput) rwEls.aucImageFileInput.addEventListener('change', () => handleImageUpload(rwEls.aucImageFileInput, rwEls.aucImageUrlInput, rwEls.aucImagePreview, rwEls.auctionFormFeedback));
  if (rwEls.aucImageUrlInput) rwEls.aucImageUrlInput.addEventListener('input', () => setPreviewImage(rwEls.aucImagePreview, rwEls.aucImageUrlInput.value.trim()));
  if (rwEls.aucClearImageBtn) rwEls.aucClearImageBtn.addEventListener('click', () => { rwEls.aucImageUrlInput.value = ''; rwEls.aucImageFileInput.value = ''; setPreviewImage(rwEls.aucImagePreview, ''); });

  if (rwEls.closeAuctionBidsModalBtn) rwEls.closeAuctionBidsModalBtn.addEventListener('click', () => rwEls.auctionBidsModalBackdrop.classList.remove('open'));
  if (rwEls.closeAuctionBidsFooterBtn) rwEls.closeAuctionBidsFooterBtn.addEventListener('click', () => rwEls.auctionBidsModalBackdrop.classList.remove('open'));
  if (rwEls.auctionBidsModalBackdrop) rwEls.auctionBidsModalBackdrop.addEventListener('click', (e) => { if (e.target === rwEls.auctionBidsModalBackdrop) rwEls.auctionBidsModalBackdrop.classList.remove('open'); });

  if (rwEls.storeRefreshBtn) rwEls.storeRefreshBtn.addEventListener('click', loadAdminStore);
  if (rwEls.openCreateStoreItemBtn) rwEls.openCreateStoreItemBtn.addEventListener('click', () => openStoreItemModal(null));
  if (rwEls.closeStoreItemModalBtn) rwEls.closeStoreItemModalBtn.addEventListener('click', closeStoreItemModal);
  if (rwEls.cancelStoreItemModalBtn) rwEls.cancelStoreItemModalBtn.addEventListener('click', closeStoreItemModal);
  if (rwEls.storeItemModalBackdrop) rwEls.storeItemModalBackdrop.addEventListener('click', (e) => { if (e.target === rwEls.storeItemModalBackdrop) closeStoreItemModal(); });
  if (rwEls.stiImageFileInput) rwEls.stiImageFileInput.addEventListener('change', () => handleImageUpload(rwEls.stiImageFileInput, rwEls.stiImageUrlInput, rwEls.stiImagePreview, rwEls.storeItemFormFeedback));
  if (rwEls.stiImageUrlInput) rwEls.stiImageUrlInput.addEventListener('input', () => setPreviewImage(rwEls.stiImagePreview, rwEls.stiImageUrlInput.value.trim()));
  if (rwEls.stiClearImageBtn) rwEls.stiClearImageBtn.addEventListener('click', () => { rwEls.stiImageUrlInput.value = ''; rwEls.stiImageFileInput.value = ''; setPreviewImage(rwEls.stiImagePreview, ''); });

  if (rwEls.storeItemForm) {
    rwEls.storeItemForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showFeedback(rwEls.storeItemFormFeedback, '');
      const stockRaw = String(rwEls.stiStockInput.value || '').trim();
      const payload = {
        title: String(rwEls.stiTitleInput.value || '').trim(),
        monetaryValue: String(rwEls.stiValueInput.value || '').trim(),
        pointPrice: Math.floor(Number(rwEls.stiPriceInput.value)),
        stockQuantity: stockRaw === '' ? null : Math.floor(Number(stockRaw)),
        status: rwEls.stiStatusSelect.value || 'active',
        imageUrl: String(rwEls.stiImageUrlInput.value || '').trim(),
        description: String(rwEls.stiDescInput.value || '').trim()
      };
      rwEls.saveStoreItemBtn.disabled = true;
      try {
        const path = editingStoreItemId
          ? `/api/community/admin/store/items/${encodeURIComponent(editingStoreItemId)}`
          : '/api/community/admin/store/items';
        const method = editingStoreItemId ? 'PUT' : 'POST';
        const res = await apiFetch(path, { method, body: payload });
        if (!res.ok) {
          showFeedback(rwEls.storeItemFormFeedback, (res.data && res.data.error) || 'Failed to save reward item.');
          return;
        }
        closeStoreItemModal();
        showFeedback(els.actionFeedback, 'Store reward saved.', 'success');
        clearFeedbackSoon();
        await loadAdminStore();
      } finally {
        rwEls.saveStoreItemBtn.disabled = false;
      }
    });
  }

  if (rwEls.closeDeliverModalBtn) rwEls.closeDeliverModalBtn.addEventListener('click', closeDeliverModal);
  if (rwEls.cancelDeliverModalBtn) rwEls.cancelDeliverModalBtn.addEventListener('click', closeDeliverModal);
  if (rwEls.deliverModalBackdrop) rwEls.deliverModalBackdrop.addEventListener('click', (e) => { if (e.target === rwEls.deliverModalBackdrop) closeDeliverModal(); });
  if (rwEls.deliverForm) {
    rwEls.deliverForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!deliverTarget) return;
      showFeedback(rwEls.deliverFormFeedback, '');
      const path = deliverTarget.type === 'auction'
        ? `/api/community/admin/auctions/${encodeURIComponent(deliverTarget.id)}/deliver`
        : `/api/community/admin/store/redemptions/${encodeURIComponent(deliverTarget.id)}/deliver`;
      rwEls.submitDeliverBtn.disabled = true;
      try {
        const res = await apiFetch(path, {
          method: 'POST',
          body: { deliveryNote: String(rwEls.deliverNoteInput.value || '').trim() }
        });
        if (!res.ok) {
          showFeedback(rwEls.deliverFormFeedback, (res.data && res.data.error) || 'Failed to mark delivered.');
          return;
        }
        const targetType = deliverTarget.type;
        closeDeliverModal();
        showFeedback(els.actionFeedback, 'Marked as delivered and recipient notified.', 'success');
        clearFeedbackSoon();
        if (targetType === 'auction') await loadAdminAuctions();
        else await loadAdminStore();
      } finally {
        rwEls.submitDeliverBtn.disabled = false;
      }
    });
  }

  checkStatus();
})();
