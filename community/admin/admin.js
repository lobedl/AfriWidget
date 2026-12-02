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

  let adminToken = '';
  let currentView = 'overview';
  let quizStatusFilter = 'all';
  let inspectedQuizId = '';
  let pendingConfirmAction = null;
  let lastOverview = null;
  let lastAdminStatus = null;
  let searchTimers = {};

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
      subtitle: 'Inspect registered anonymous learners, reset points, or remove abusive accounts.'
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
    viewAllQuizzesBtn: document.getElementById('viewAllQuizzesBtn'),
    viewAllCommentsBtn: document.getElementById('viewAllCommentsBtn'),

    quizzesTotalBadge: document.getElementById('quizzesTotalBadge'),
    quizzesRefreshBtn: document.getElementById('quizzesRefreshBtn'),
    quizSearchInput: document.getElementById('quizSearchInput'),
    quizCategorySelect: document.getElementById('quizCategorySelect'),
    quizzesList: document.getElementById('quizzesList'),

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
    } else if (currentView === 'comments') {
      await loadComments();
    } else if (currentView === 'players') {
      await loadPlayers();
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
    titleRow.appendChild(makeChip(quiz.expired ? 'Expired' : 'Active', quiz.expired ? 'degraded' : 'online'));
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
      tr.appendChild(el('td', 'num', `${p.quizzesAnswered || 0} (${p.correctAnswers || 0} ✓)`));
      tr.appendChild(el('td', 'num', String(p.quizzesPublished || 0)));
      tr.appendChild(el('td', 'mono', p.homeShardId || '—'));
      tr.appendChild(el('td', '', formatRelative(p.lastSeenAt)));

      const tdAct = el('td');
      const wrap = el('div', 'mod-actions');
      const resetBtn = el('button', 'btn btn-outline btn-sm', 'Reset Pts');
      resetBtn.type = 'button';
      resetBtn.disabled = Number(p.totalPoints || 0) === 0 && Number(p.correctAnswers || 0) === 0;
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

    els.quizModalDeleteBtn.onclick = () => confirmDeleteQuiz(q);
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

  // Populate category filter
  COMMUNITY_CATEGORIES.forEach((cat) => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    els.quizCategorySelect.appendChild(opt);
  });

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

  els.viewAllQuizzesBtn.addEventListener('click', () => switchView('quizzes'));
  els.viewAllCommentsBtn.addEventListener('click', () => switchView('comments'));
  els.overviewManageShardsBtn.addEventListener('click', () => switchView('shards'));
  els.overviewAddShardBtn.addEventListener('click', openShardModal);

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
    setMobileDrawerOpen(false);
    showFeedback(els.actionFeedback, '');
    showFeedback(els.loginError, '');
    els.loginPassword.value = '';
    checkStatus();
  });

  checkStatus();
})();
