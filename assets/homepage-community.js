(function () {
  'use strict';

  var IDENTITY_KEY = 'aw_community_identity_v1';
  var DAILY_STATE_KEY = 'aw_calc_daily_state_v1';
  var CHANNEL_NAME = 'aw_community_points';

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function safeJson(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function getStoredIdentity() {
    try {
      var parsed = safeJson(localStorage.getItem(IDENTITY_KEY));
      if (parsed && parsed.playerId && parsed.playerKey) return parsed;
    } catch {
      // Storage may be unavailable.
    }
    return null;
  }

  function authHeaders() {
    var id = getStoredIdentity();
    if (!id) return { Accept: 'application/json' };
    return {
      Accept: 'application/json',
      'X-Afri-Player-Id': id.playerId,
      'X-Afri-Player-Key': id.playerKey
    };
  }

  function formatNumber(n) {
    try {
      return Number(n || 0).toLocaleString();
    } catch {
      return String(Math.round(Number(n || 0)));
    }
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'Recently';
    var diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) {
      var m = Math.floor(diffSec / 60);
      return m + 'm ago';
    }
    if (diffSec < 86400) {
      var h = Math.floor(diffSec / 3600);
      return h + 'h ago';
    }
    var d = Math.floor(diffSec / 86400);
    return d + 'd ago';
  }

  function formatRemainingShort(targetMs, refNowMs) {
    var diff = Number(targetMs || 0) - Number(refNowMs || Date.now());
    if (diff <= 0) return 'Ended';
    var mins = Math.floor(diff / 60000);
    if (mins < 60) return Math.max(1, mins) + 'm left';
    var hrs = Math.floor(mins / 60);
    if (hrs < 48) return hrs + 'h left';
    return Math.ceil(hrs / 24) + 'd left';
  }

  function renderArrowIcon() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M5 12h14m-6-6 6 6-6 6');
    svg.appendChild(path);
    return svg;
  }

  function updateCommunityStats(bootstrap) {
    var strip = document.getElementById('homeCommunityStats');
    if (!strip || !bootstrap || !bootstrap.stats) return;

    var stats = bootstrap.stats;
    var parts = [];
    if (Number(stats.publishedQuizzes || 0) > 0) {
      var qCount = Number(stats.publishedQuizzes);
      parts.push(formatNumber(qCount) + ' active ' + (qCount === 1 ? 'quiz' : 'quizzes'));
    }
    if (Number(stats.activeMembers || 0) > 0) {
      var mCount = Number(stats.activeMembers);
      parts.push(formatNumber(mCount) + ' ' + (mCount === 1 ? 'member' : 'members'));
    }
    if (Number(stats.onlineMembers || 0) > 0) {
      parts.push(formatNumber(Number(stats.onlineMembers)) + ' online now');
    }
    if (Number(stats.totalPoints || 0) > 0) {
      parts.push(formatNumber(Number(stats.totalPoints)) + ' pts earned');
    }

    if (parts.length === 0) {
      strip.textContent = 'Earn +2 pts per quiz question added and up to 20 pts daily on calculators.';
    } else {
      strip.textContent = parts.join(' \u00B7 ');
    }
  }

  function updateDailyRewardsUI(data) {
    var progressEl = document.getElementById('homeDailyProgressValue');
    var barFill = document.getElementById('homeDailyProgressFill');
    var balanceNote = document.getElementById('homeDailyBalanceNote');
    if (!data) return;

    var dailyPoints = Math.max(0, Number(data.dailyPoints || 0));
    var dailyMax = Math.max(1, Number(data.dailyMax || 20));
    var pct = Math.min(100, Math.max(0, (dailyPoints / dailyMax) * 100));

    if (progressEl) {
      progressEl.textContent = dailyPoints + ' / ' + dailyMax + ' today';
    }
    if (barFill) {
      barFill.style.width = pct.toFixed(1) + '%';
    }
    if (balanceNote) {
      if (data.authenticated && data.player && typeof data.player.totalPoints === 'number') {
        balanceNote.textContent =
          'Your balance: ' + formatNumber(data.player.totalPoints) + ' pts \u00B7 +' +
          (data.rewardPerCalculator || 2) + ' pts per calculator once a day \u00B7 Resets 00:00 GMT.';
      } else {
        balanceNote.textContent =
          '+' + (data.rewardPerCalculator || 2) + ' pts per calculator once a day \u00B7 Up to ' +
          dailyMax + ' pts daily \u00B7 Resets at midnight Africa/Accra (GMT).';
      }
    }
  }

  function hydrateCachedDaily() {
    var id = getStoredIdentity();
    var cached = null;
    try {
      cached = safeJson(localStorage.getItem(DAILY_STATE_KEY));
    } catch {
      cached = null;
    }
    if (cached && cached.resetAt && Date.now() < Number(cached.resetAt) && (!cached.playerId || !id || cached.playerId === id.playerId)) {
      updateDailyRewardsUI({
        authenticated: Boolean(id),
        dailyPoints: cached.dailyPoints || 0,
        dailyMax: cached.dailyMax || 20,
        rewardPerCalculator: 2,
        player: id ? { totalPoints: cached.totalPoints ?? id.totalPoints ?? 0 } : null
      });
    } else if (id && typeof id.totalPoints === 'number') {
      updateDailyRewardsUI({
        authenticated: true,
        dailyPoints: 0,
        dailyMax: 20,
        rewardPerCalculator: 2,
        player: { totalPoints: id.totalPoints }
      });
    }
  }

  function loadQuizzes() {
    var container = document.getElementById('homeLatestCommunityQuizzes');
    if (!container) return;

    fetch('/api/community/quizzes?limit=4&sort=latest', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var quizzes = data && Array.isArray(data.quizzes) ? data.quizzes : [];
        if (quizzes.length === 0) {
          var empty = el('div', 'home-empty-row');
          var copy = el('div', 'home-empty-copy');
          copy.appendChild(el('strong', 'home-empty-title', 'No quizzes published yet'));
          copy.appendChild(el('p', 'home-empty-text', 'Be the first to share a quiz challenge. Earn +2 Community Points for every question you add.'));
          empty.appendChild(copy);
          var cta = el('a', 'btn-aw-yellow btn-aw-sm', 'Post a Quiz');
          cta.href = '/community/?view=post';
          cta.appendChild(renderArrowIcon());
          empty.appendChild(cta);
          container.replaceChildren(empty);
          return;
        }

        var frag = document.createDocumentFragment();
        quizzes.slice(0, 4).forEach(function (quiz) {
          var row = el('a', 'home-feed-row');
          row.href = '/community/?quiz=' + encodeURIComponent(quiz.quizId);

          var main = el('div', 'home-feed-main');
          main.appendChild(el('span', 'home-feed-title', quiz.title || 'Community Quiz'));
          var qCount = Number(quiz.questionCount || 0);
          var pts = Number(quiz.pointsReward || 0);
          var meta = [
            quiz.category || 'General',
            qCount + ' ' + (qCount === 1 ? 'question' : 'questions'),
            pts + ' pts'
          ];
          if (quiz.creatorName) meta.push('by ' + quiz.creatorName);
          main.appendChild(el('span', 'home-feed-meta', meta.join(' \u00B7 ')));
          row.appendChild(main);

          var right = el('span', 'home-feed-right', formatRelativeTime(quiz.createdAt));
          row.appendChild(right);
          frag.appendChild(row);
        });
        container.replaceChildren(frag);
      })
      .catch(function () {
        var err = el('div', 'home-empty-row');
        var copy = el('div', 'home-empty-copy');
        copy.appendChild(el('strong', 'home-empty-title', 'Quizzes are ready in Community'));
        copy.appendChild(el('p', 'home-empty-text', 'Open AfriWidget Community to take challenges or publish your own quiz.'));
        err.appendChild(copy);
        var cta = el('a', 'btn-aw-outline btn-aw-sm', 'Open Community');
        cta.href = '/community/quizzes/';
        err.appendChild(cta);
        container.replaceChildren(err);
      });
  }

  function loadFeaturedRewards() {
    var container = document.getElementById('homeFeaturedRewardsGrid');
    if (!container) return;

    Promise.allSettled([
      fetch('/api/community/auctions', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : { auctions: [] }; }),
      fetch('/api/community/store/items', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : { items: [] }; })
    ]).then(function (results) {
      var auctionsData = results[0].status === 'fulfilled' && results[0].value ? results[0].value : {};
      var storeData = results[1].status === 'fulfilled' && results[1].value ? results[1].value : {};
      var serverTime = Number(auctionsData.serverTime || Date.now());
      var auctions = Array.isArray(auctionsData.auctions)
        ? auctionsData.auctions.filter(function (a) { return a.status === 'active' || a.status === 'upcoming'; })
        : [];
      var items = Array.isArray(storeData.items)
        ? storeData.items.filter(function (it) { return it.isActive !== false && Number(it.quantityAvailable ?? it.stock ?? 1) !== 0; })
        : [];

      var cards = [];

      auctions.slice(0, 2).forEach(function (auc) {
        var card = el('a', 'home-activity-card');
        card.href = '/community/auctions/';
        card.appendChild(el('span', 'home-activity-kicker', auc.status === 'upcoming' ? 'Upcoming Auction' : 'Gift Card Auction'));
        card.appendChild(el('h3', 'home-activity-title', auc.title || auc.name || 'Gift Card Auction'));
        var bidVal = Number(auc.currentBid || auc.highestBid || auc.startingBid || 0);
        var parts = [];
        if (bidVal > 0) parts.push('Bid: ' + formatNumber(bidVal) + ' pts');
        if (auc.endsAt) parts.push(formatRemainingShort(auc.endsAt, serverTime));
        card.appendChild(el('p', 'home-activity-meta', parts.join(' \u00B7 ') || 'View auction details'));
        cards.push(card);
      });

      items.slice(0, Math.max(0, 2 - cards.length)).forEach(function (item) {
        var card = el('a', 'home-activity-card');
        card.href = '/community/rewards/';
        card.appendChild(el('span', 'home-activity-kicker', 'Rewards Store'));
        card.appendChild(el('h3', 'home-activity-title', item.title || item.name || 'Reward Item'));
        var price = Number(item.pointPrice || item.pricePoints || item.pointsCost || 0);
        card.appendChild(el('p', 'home-activity-meta', price > 0 ? (formatNumber(price) + ' pts to redeem') : 'Fixed-point redemption'));
        cards.push(card);
      });

      if (cards.length > 0) {
        // Ensure we keep the real live slot visible and clearly styled.
        var section = document.getElementById('homeLiveRewardsRow');
        if (section) section.hidden = false;
        var frag = document.createDocumentFragment();
        cards.forEach(function (c) { frag.appendChild(c); });
        container.replaceChildren(frag);
      }
    }).catch(function () {
      // Leave optional live rewards strip hidden if API is unreachable.
    });
  }

  function loadDailyStatus() {
    fetch('/api/community/calculators/daily-status?slug=bmi-calculator', {
      cache: 'no-store',
      headers: authHeaders()
    })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data) updateDailyRewardsUI(data);
      })
      .catch(function () {
        // Keep cached/default display.
      });
  }

  function loadBootstrap() {
    fetch('/api/community/bootstrap', { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data) updateCommunityStats(data);
      })
      .catch(function () {
        // Non-fatal.
      });
  }

  function bindCrossTabUpdates() {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        var ch = new BroadcastChannel(CHANNEL_NAME);
        ch.addEventListener('message', function (ev) {
          if (ev && ev.data && typeof ev.data.dailyPoints === 'number') {
            updateDailyRewardsUI({
              authenticated: true,
              dailyPoints: ev.data.dailyPoints,
              dailyMax: ev.data.dailyMax || 20,
              rewardPerCalculator: 2,
              player: { totalPoints: ev.data.totalPoints }
            });
          }
        });
      } catch {
        // Ignore.
      }
    }
    window.addEventListener('storage', function (ev) {
      if (ev.key === DAILY_STATE_KEY || ev.key === IDENTITY_KEY) {
        hydrateCachedDaily();
        loadDailyStatus();
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        loadDailyStatus();
        loadBootstrap();
      }
    });
  }

  function init() {
    hydrateCachedDaily();
    bindCrossTabUpdates();
    loadBootstrap();
    loadDailyStatus();
    loadQuizzes();
    loadFeaturedRewards();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
