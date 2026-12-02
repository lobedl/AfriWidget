(function () {
  'use strict';

  var CONTAINER_ID = 'homeLatestCommunityQuizzes';
  var STYLE_ID = 'afriwidget-community-latest-styles';

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.community-latest-wrap{margin-top:2rem;padding-top:1.75rem;border-top:1px solid #E5E7EB;}',
      '.community-latest-head{display:flex;align-items:flex-end;justify-content:space-between;gap:1rem;flex-wrap:wrap;margin-bottom:1rem;}',
      '.community-latest-heading{font-size:1.125rem;font-weight:800;color:#111111;letter-spacing:-0.015em;line-height:1.25;}',
      '.community-latest-sub{font-size:0.84375rem;color:#4B5563;margin-top:0.2rem;line-height:1.45;}',
      '.community-latest-actions{display:flex;align-items:center;gap:0.875rem;flex-wrap:wrap;}',
      '.community-latest-post-btn{display:inline-flex;align-items:center;justify-content:center;gap:0.35rem;padding:0.5rem 0.9rem;border-radius:0.5rem;background:#F5B900;color:#111111;font-size:0.8125rem;font-weight:700;border:1px solid #E0A800;white-space:nowrap;transition:background 0.15s ease;}',
      '.community-latest-post-btn:hover{background:#E0A800;}',
      '.community-latest-grid{display:grid;grid-template-columns:1fr;gap:0.875rem;}',
      '@media (min-width:640px){.community-latest-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;}}',
      '@media (min-width:1024px){.community-latest-grid{grid-template-columns:repeat(3,minmax(0,1fr));}}',
      '.community-latest-card{display:flex;flex-direction:column;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:0.75rem;padding:1.125rem;min-width:0;height:100%;transition:border-color 0.18s ease,box-shadow 0.18s ease,transform 0.18s ease;}',
      '.community-latest-card:hover{border-color:#111111;box-shadow:0 4px 12px rgba(17,17,17,0.06);transform:translateY(-1px);}',
      '.community-latest-badges{display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem;}',
      '.community-latest-cat{display:inline-flex;align-items:center;padding:0.22rem 0.6rem;border-radius:0.375rem;background:#FFF7CC;border:1px solid #FDE047;color:#0B1F3A;font-size:0.6875rem;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;}',
      '.community-latest-diff{display:inline-flex;align-items:center;padding:0.22rem 0.55rem;border-radius:0.375rem;background:#F3F4F6;border:1px solid #E5E7EB;color:#374151;font-size:0.6875rem;font-weight:700;}',
      '.community-latest-title{font-size:1rem;font-weight:700;color:#111111;line-height:1.35;margin-bottom:0.3rem;overflow-wrap:break-word;}',
      '.community-latest-author{font-size:0.8125rem;color:#4B5563;margin-bottom:0.75rem;}',
      '.community-latest-meta{display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem 0.75rem;font-size:0.78125rem;font-weight:600;color:#374151;padding:0.55rem 0.7rem;background:#F7F7F5;border:1px solid #E5E7EB;border-radius:0.5rem;font-variant-numeric:tabular-nums;}',
      '.community-latest-foot{display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-top:auto;padding-top:0.875rem;}',
      '.community-latest-cta{font-size:0.8125rem;font-weight:700;color:#111111;}',
      '.community-latest-arrow{width:1.875rem;height:1.875rem;border-radius:9999px;border:1px solid #E5E7EB;background:#FFFFFF;color:#111111;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;transition:background 0.15s ease,border-color 0.15s ease;}',
      '.community-latest-card:hover .community-latest-arrow{background:#F5B900;border-color:#F5B900;}',
      '.community-latest-state{grid-column:1/-1;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:0.75rem;padding:1.25rem;display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;font-size:0.875rem;color:#4B5563;}',
      '.community-latest-state strong{color:#111111;}'
    ].join('');
    document.head.appendChild(style);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'Recently';
    var diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) {
      var m = Math.floor(diffSec / 60);
      return m + (m === 1 ? 'm ago' : 'm ago');
    }
    if (diffSec < 86400) {
      var h = Math.floor(diffSec / 3600);
      return h + 'h ago';
    }
    var d = Math.floor(diffSec / 86400);
    return d + 'd ago';
  }

  function formatExpiryShort(expiresAt) {
    if (!expiresAt) return 'Active';
    var diffMs = Number(expiresAt) - Date.now();
    if (diffMs <= 0) return 'Expired';
    var days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
    if (days <= 1) {
      var hrs = Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000)));
      return hrs < 24 ? (hrs + 'h left') : '1 day left';
    }
    return days + 'd left';
  }

  function createArrowSvg() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('viewBox', '0 0 24 24');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('d', 'M5 12h14m-6-6 6 6-6 6');
    svg.appendChild(path);
    return svg;
  }

  function buildCard(quiz) {
    var card = el('a', 'community-latest-card');
    card.href = '/community/?quiz=' + encodeURIComponent(quiz.quizId);

    var badges = el('div', 'community-latest-badges');
    badges.appendChild(el('span', 'community-latest-cat', quiz.category || 'General'));
    badges.appendChild(el('span', 'community-latest-diff', quiz.difficulty || 'Medium'));
    card.appendChild(badges);

    card.appendChild(el('h4', 'community-latest-title', quiz.title || 'Community Quiz'));

    var creatorName = quiz.creatorName || 'Learner';
    card.appendChild(
      el('p', 'community-latest-author', 'Posted by ' + creatorName + ' · ' + formatRelativeTime(quiz.createdAt))
    );

    var qCount = Number(quiz.questionCount || 0);
    var pts = Number(quiz.pointsReward || 0);
    var metaParts = [
      qCount + ' question' + (qCount === 1 ? '' : 's'),
      pts + ' pts',
      formatExpiryShort(quiz.expiresAt)
    ];
    if (Number(quiz.attemptsCount || 0) > 0) {
      metaParts.push(Number(quiz.attemptsCount) + ' solved');
    }
    card.appendChild(el('div', 'community-latest-meta', metaParts.join(' · ')));

    var foot = el('div', 'community-latest-foot');
    foot.appendChild(el('span', 'community-latest-cta', 'Answer Quiz'));
    var arrow = el('span', 'community-latest-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.appendChild(createArrowSvg());
    foot.appendChild(arrow);
    card.appendChild(foot);

    return card;
  }

  function renderEmptyState(container) {
    var box = el('div', 'community-latest-state');
    var msg = el('span');
    var strong = el('strong', null, 'No active community posts yet.');
    msg.appendChild(strong);
    msg.appendChild(document.createTextNode(' Publish the first quiz challenge and earn points as others answer.'));
    box.appendChild(msg);

    var cta = el('a', 'community-latest-post-btn', 'Post the First Quiz');
    cta.href = '/community/?view=post';
    box.appendChild(cta);

    container.replaceChildren(box);
  }

  function loadLatestQuizzes() {
    var container = document.getElementById(CONTAINER_ID);
    if (!container) return;

    injectStyles();

    fetch('/api/community/quizzes?limit=3&sort=latest', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var quizzes = data && Array.isArray(data.quizzes) ? data.quizzes : [];
        if (quizzes.length === 0) {
          renderEmptyState(container);
          return;
        }
        var frag = document.createDocumentFragment();
        quizzes.slice(0, 3).forEach(function (q) {
          frag.appendChild(buildCard(q));
        });
        container.replaceChildren(frag);
      })
      .catch(function () {
        renderEmptyState(container);
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadLatestQuizzes);
  } else {
    loadLatestQuizzes();
  }
})();
