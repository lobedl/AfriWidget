(function () {
  'use strict';

  const STORAGE_KEY = 'aw_community_identity_v1';
  let identity = loadIdentity();
  let activeTab = 'active';
  let serverOffsetMs = 0;
  let cachedAuctions = [];
  let activeDetailAuctionId = '';
  let countdownTimer = null;
  let expiryRefreshPending = false;

  const els = {
    balTotal: document.getElementById('balTotal'),
    balReserved: document.getElementById('balReserved'),
    balAvailable: document.getElementById('balAvailable'),
    profileBanner: document.getElementById('profileBanner'),
    createProfileBtn: document.getElementById('createProfileBtn'),
    notifCountBadge: document.getElementById('notifCountBadge'),
    tabContent: document.getElementById('tabContent'),
    globalToast: document.getElementById('globalToast'),
    globalToastText: document.getElementById('globalToastText'),
    globalToastClose: document.getElementById('globalToastClose'),
    detailModalBackdrop: document.getElementById('detailModalBackdrop'),
    detailModalTitle: document.getElementById('detailModalTitle'),
    detailModalBody: document.getElementById('detailModalBody'),
    closeDetailModalBtn: document.getElementById('closeDetailModalBtn')
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function loadIdentity() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.playerId && parsed.playerKey ? parsed : null;
    } catch {
      return null;
    }
  }

  function saveIdentity(next) {
    identity = next;
    try {
      if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }

  function makeIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return 'bid_' + window.crypto.randomUUID().replace(/-/g, '').slice(0, 24);
    }
    return 'bid_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
  }

  function nowServer() {
    return Date.now() + serverOffsetMs;
  }

  function fmtPts(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function fmtDate(ts) {
    if (!ts) return '—';
    try {
      return new Date(Number(ts)).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) +
        ' ' + new Date(Number(ts)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '—';
    }
  }

  function fmtCountdown(targetMs) {
    const diff = Math.max(0, Math.floor((Number(targetMs) - nowServer()) / 1000));
    if (diff <= 0) return 'Ended';
    const d = Math.floor(diff / 86400);
    const h = Math.floor((diff % 86400) / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    const pad = (x) => String(x).padStart(2, '0');
    if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m`;
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  function showToast(msg, tone) {
    if (!msg) {
      els.globalToast.className = 'rw-toast';
      return;
    }
    els.globalToastText.textContent = msg;
    els.globalToast.className = 'rw-toast visible ' + (tone || '');
  }

  function updateBalanceUI(playerObj, unreadCount) {
    if (playerObj) {
      const total = Number(playerObj.totalPoints || 0);
      const reserved = Math.max(0, Number(playerObj.reservedPoints || 0));
      const avail = playerObj.availablePoints !== undefined ? Number(playerObj.availablePoints) : Math.max(0, total - reserved);
      els.balTotal.textContent = fmtPts(total);
      els.balReserved.textContent = fmtPts(reserved);
      els.balAvailable.textContent = fmtPts(avail);
      els.profileBanner.style.display = 'none';
    } else {
      els.balTotal.textContent = '0';
      els.balReserved.textContent = '0';
      els.balAvailable.textContent = '0';
      els.profileBanner.style.display = 'flex';
    }
    if (typeof unreadCount === 'number') {
      if (unreadCount > 0) {
        els.notifCountBadge.textContent = String(unreadCount);
        els.notifCountBadge.style.display = 'inline-flex';
      } else {
        els.notifCountBadge.style.display = 'none';
      }
    }
  }

  async function apiFetch(path, options = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (identity && identity.playerId && identity.playerKey) {
      headers['X-Afri-Player-Id'] = identity.playerId;
      headers['X-Afri-Player-Key'] = identity.playerKey;
    }
    if (options.idempotencyKey) {
      headers['X-Idempotency-Key'] = options.idempotencyKey;
    }
    try {
      const res = await fetch(path, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: 'no-store'
      });
      const data = await res.json().catch(() => ({}));
      if (data && typeof data.serverTime === 'number') {
        serverOffsetMs = data.serverTime - Date.now();
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: { error: (err && err.message) || 'Network error.' } };
    }
  }

  function makeStateBadge(auc) {
    if (auc.myStatus === 'winning') return el('span', 'rw-state-tag is-winning', 'Winning');
    if (auc.myStatus === 'outbid') return el('span', 'rw-state-tag is-outbid', 'Outbid');
    if (auc.myStatus === 'won') return el('span', 'rw-state-tag is-won', 'You Won');
    if (auc.status === 'paused') return el('span', 'rw-state-tag', 'Paused');
    if (auc.status === 'scheduled') return el('span', 'rw-state-tag', 'Upcoming');
    if (auc.status === 'ended') return el('span', 'rw-state-tag', 'Ended');
    if (auc.status === 'cancelled') return el('span', 'rw-state-tag', 'Cancelled');
    return el('span', 'rw-state-tag', 'Live');
  }

  function renderAuctionsGrid(list, emptyMsg) {
    els.tabContent.textContent = '';
    if (!list || list.length === 0) {
      els.tabContent.appendChild(el('div', 'rw-empty', emptyMsg));
      return;
    }
    const grid = el('div', 'rw-grid');
    list.forEach((auc) => {
      const card = el('article', 'rw-card');
      const media = el('div', 'rw-card-media');
      if (auc.imageUrl) {
        const img = document.createElement('img');
        img.src = auc.imageUrl;
        img.alt = auc.title;
        img.loading = 'lazy';
        media.appendChild(img);
      } else {
        media.appendChild(el('div', 'rw-card-placeholder', 'Gift Card'));
      }
      media.appendChild(el('span', 'rw-value-tag', auc.monetaryValue));
      media.appendChild(makeStateBadge(auc));
      card.appendChild(media);

      const body = el('div', 'rw-card-body');
      body.appendChild(el('h3', 'rw-card-title', auc.title));

      const stats = el('div', 'rw-card-stats tnum');
      const leftStat = el('div');
      leftStat.appendChild(el('div', 'rw-stat-label', auc.currentBid > 0 ? (auc.status === 'ended' ? 'Winning Bid' : 'Highest Bid') : 'Starting Bid'));
      leftStat.appendChild(el('div', 'rw-stat-val', fmtPts(auc.currentBid > 0 ? auc.currentBid : auc.startingBid) + ' pts'));
      stats.appendChild(leftStat);

      const rightStat = el('div');
      if (auc.status === 'ended') {
        rightStat.appendChild(el('div', 'rw-stat-label', 'Winner'));
        rightStat.appendChild(el('div', 'rw-stat-val', auc.currentWinnerName || 'No bids'));
      } else if (auc.status === 'scheduled') {
        rightStat.appendChild(el('div', 'rw-stat-label', 'Starts In'));
        const cd = el('div', 'rw-stat-val', fmtCountdown(auc.startsAt));
        cd.setAttribute('data-countdown-target', String(auc.startsAt));
        cd.setAttribute('data-countdown-kind', 'start');
        rightStat.appendChild(cd);
      } else {
        rightStat.appendChild(el('div', 'rw-stat-label', 'Time Left'));
        const cd = el('div', 'rw-stat-val', fmtCountdown(auc.endsAt));
        cd.setAttribute('data-countdown-target', String(auc.endsAt));
        cd.setAttribute('data-countdown-kind', 'end');
        rightStat.appendChild(cd);
      }
      stats.appendChild(rightStat);
      body.appendChild(stats);

      const meta = el('div', 'rw-card-meta tnum');
      meta.appendChild(el('span', '', `${auc.uniqueBidders || 0} bidder${auc.uniqueBidders === 1 ? '' : 's'}`));
      meta.appendChild(el('span', '', `${auc.bidCount || 0} bid${auc.bidCount === 1 ? '' : 's'}`));
      body.appendChild(meta);

      const actions = el('div', 'rw-card-actions');
      const btnLabel = auc.status === 'active' ? 'View & Bid' : 'View Details';
      const btnClass = auc.status === 'active' ? 'btn btn-yellow btn-full' : 'btn btn-outline btn-full';
      const btn = el('button', btnClass, btnLabel);
      btn.type = 'button';
      btn.addEventListener('click', () => openAuctionDetail(auc.auctionId));
      actions.appendChild(btn);
      body.appendChild(actions);

      card.appendChild(body);
      grid.appendChild(card);
    });
    els.tabContent.appendChild(grid);
  }

  async function loadCurrentTab() {
    els.tabContent.textContent = '';
    els.tabContent.appendChild(el('div', 'rw-empty', 'Loading...'));

    if (activeTab === 'active' || activeTab === 'upcoming' || activeTab === 'completed') {
      const res = await apiFetch(`/api/community/auctions?status=${encodeURIComponent(activeTab)}`);
      if (!res.ok) {
        els.tabContent.textContent = '';
        els.tabContent.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Failed to load auctions.'));
        return;
      }
      updateBalanceUI(res.data.player, res.data.unreadNotifications);
      cachedAuctions = res.data.auctions || [];
      const msgs = {
        active: 'No active gift card auctions right now. Check Upcoming or visit the Rewards Store.',
        upcoming: 'No upcoming auctions scheduled yet.',
        completed: 'No completed auctions yet.'
      };
      renderAuctionsGrid(cachedAuctions, msgs[activeTab]);
      return;
    }

    if (!identity) {
      updateBalanceUI(null, 0);
      els.tabContent.textContent = '';
      els.tabContent.appendChild(el('div', 'rw-empty', 'Create or restore your community profile above to view your personal activity.'));
      return;
    }

    if (activeTab === 'mine') {
      const res = await apiFetch('/api/community/auctions/mine');
      if (!res.ok) {
        els.tabContent.textContent = '';
        els.tabContent.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Failed to load your bids.'));
        return;
      }
      updateBalanceUI(res.data.player, res.data.unreadNotifications);
      renderMyBids(res.data);
      return;
    }

    if (activeTab === 'notifications') {
      const res = await apiFetch('/api/community/notifications');
      if (!res.ok) {
        els.tabContent.textContent = '';
        els.tabContent.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Failed to load notifications.'));
        return;
      }
      updateBalanceUI(identity, res.data.unreadCount);
      renderNotifications(res.data.notifications || []);
      return;
    }

    if (activeTab === 'history') {
      const res = await apiFetch('/api/community/rewards/transactions');
      if (!res.ok) {
        els.tabContent.textContent = '';
        els.tabContent.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Failed to load point history.'));
        return;
      }
      updateBalanceUI(res.data.balance);
      renderTransactions(res.data.transactions || [], res.data.activeReservations || []);
    }
  }

  function renderMyBids(data) {
    els.tabContent.textContent = '';
    const wins = data.wins || [];
    const bids = data.bids || [];
    const reservations = data.reservations || [];

    if (wins.length > 0) {
      els.tabContent.appendChild(el('h2', '', 'Won Auctions'));
      const winList = el('div', 'rw-list');
      winList.style.margin = '10px 0 22px';
      wins.forEach((w) => {
        const row = el('div', 'rw-row');
        const main = el('div');
        main.style.flex = '1';
        main.appendChild(el('div', 'rw-row-title', `${w.title} (${w.monetaryValue}) — Won for ${fmtPts(w.currentBid)} pts`));
        main.appendChild(el('div', 'rw-row-meta', `Ended ${fmtDate(w.settledAt || w.endsAt)}`));
        if (w.deliveryStatus === 'delivered' && w.deliveryNote) {
          main.appendChild(el('div', 'rw-delivery-box', `Delivery details: ${w.deliveryNote}`));
        } else if (w.deliveryStatus === 'delivered') {
          main.appendChild(el('div', 'rw-row-sub', 'Reward marked as delivered.'));
        } else {
          main.appendChild(el('div', 'rw-row-sub', 'Delivery pending from administrator.'));
        }
        row.appendChild(main);
        row.appendChild(el('span', w.deliveryStatus === 'delivered' ? 'rw-chip yellow' : 'rw-chip', w.deliveryStatus === 'delivered' ? 'Delivered' : 'Pending Delivery'));
        winList.appendChild(row);
      });
      els.tabContent.appendChild(winList);
    }

    if (reservations.length > 0) {
      const h = el('h2', '', 'Active Reserved Points');
      els.tabContent.appendChild(h);
      const rList = el('div', 'rw-list');
      rList.style.margin = '10px 0 22px';
      reservations.forEach((r) => {
        const row = el('div', 'rw-row');
        const main = el('div');
        main.appendChild(el('div', 'rw-row-title', r.auctionTitle));
        main.appendChild(el('div', 'rw-row-meta', `Ends ${fmtDate(r.endsAt)}`));
        row.appendChild(main);
        row.appendChild(el('span', 'rw-chip yellow tnum', `${fmtPts(r.amount)} pts held`));
        rList.appendChild(row);
      });
      els.tabContent.appendChild(rList);
    }

    els.tabContent.appendChild(el('h2', '', 'Bid History'));
    const bList = el('div', 'rw-list');
    bList.style.marginTop = '10px';
    if (bids.length === 0) {
      bList.appendChild(el('div', 'rw-empty', 'You have not placed any bids yet.'));
    } else {
      bids.forEach((b) => {
        const row = el('div', 'rw-row');
        const main = el('div');
        main.appendChild(el('div', 'rw-row-title', `${b.auctionTitle} (${b.monetaryValue}) — ${fmtPts(b.amount)} pts`));
        main.appendChild(el('div', 'rw-row-meta', fmtDate(b.createdAt)));
        row.appendChild(main);
        const right = el('div');
        right.style.display = 'flex';
        right.style.gap = '8px';
        right.style.alignItems = 'center';
        const chipCls = b.status === 'winning' || b.status === 'won' ? 'rw-chip yellow' : (b.status === 'outbid' ? 'rw-chip black' : 'rw-chip');
        right.appendChild(el('span', chipCls, b.status));
        const viewBtn = el('button', 'btn btn-outline btn-sm', 'View');
        viewBtn.type = 'button';
        viewBtn.addEventListener('click', () => openAuctionDetail(b.auctionId));
        right.appendChild(viewBtn);
        row.appendChild(right);
        bList.appendChild(row);
      });
    }
    els.tabContent.appendChild(bList);
  }

  function renderNotifications(list) {
    els.tabContent.textContent = '';
    const head = el('div');
    head.style.display = 'flex';
    head.style.justifyContent = 'space-between';
    head.style.alignItems = 'center';
    head.style.marginBottom = '12px';
    head.appendChild(el('h2', '', 'Notifications'));
    if (list.some((n) => !n.isRead)) {
      const readAllBtn = el('button', 'btn btn-outline btn-sm', 'Mark All Read');
      readAllBtn.type = 'button';
      readAllBtn.addEventListener('click', async () => {
        const res = await apiFetch('/api/community/notifications/read', { method: 'POST', body: {} });
        if (res.ok) {
          updateBalanceUI(identity, res.data.unreadCount);
          loadCurrentTab();
        }
      });
      head.appendChild(readAllBtn);
    }
    els.tabContent.appendChild(head);

    if (list.length === 0) {
      els.tabContent.appendChild(el('div', 'rw-empty', 'No notifications yet. You will be alerted here when outbid, when you win, or when rewards are delivered.'));
      return;
    }
    const wrap = el('div', 'rw-list');
    list.forEach((n) => {
      const row = el('div', 'rw-row' + (n.isRead ? '' : ' unread'));
      const main = el('div');
      main.appendChild(el('div', 'rw-row-title', n.title));
      main.appendChild(el('div', 'rw-row-sub', n.message));
      main.appendChild(el('div', 'rw-row-meta', fmtDate(n.createdAt)));
      row.appendChild(main);
      if (n.refType === 'auction' && n.refId) {
        const openBtn = el('button', 'btn btn-outline btn-sm', 'Open');
        openBtn.type = 'button';
        openBtn.addEventListener('click', () => openAuctionDetail(n.refId));
        row.appendChild(openBtn);
      }
      wrap.appendChild(row);
    });
    els.tabContent.appendChild(wrap);
  }

  function renderTransactions(txList) {
    els.tabContent.textContent = '';
    if (txList.length === 0) {
      els.tabContent.appendChild(el('div', 'rw-empty', 'No auction or store transactions recorded yet.'));
      return;
    }
    const labels = {
      bid_reserve: 'Bid Reserved',
      bid_release: 'Bid Released',
      outbid_penalty: 'Outbid Penalty (55%)',
      auction_win: 'Auction Won',
      store_redemption: 'Store Redemption'
    };
    const wrap = el('div', 'rw-list');
    txList.forEach((t) => {
      const row = el('div', 'rw-row tnum');
      const main = el('div');
      main.appendChild(el('div', 'rw-row-title', labels[t.txType] || t.txType));
      if (t.note) main.appendChild(el('div', 'rw-row-sub', t.note));
      main.appendChild(el('div', 'rw-row-meta', `${fmtDate(t.createdAt)} · Balance after: ${fmtPts(t.balanceAfter)} pts (${fmtPts(t.reservedAfter)} reserved)`));
      row.appendChild(main);
      const amtText = `${t.amount > 0 ? '+' : ''}${fmtPts(t.amount)} pts`;
      row.appendChild(el('span', t.amount > 0 ? 'rw-chip yellow' : 'rw-chip', amtText));
      wrap.appendChild(row);
    });
    els.tabContent.appendChild(wrap);
  }

  async function openAuctionDetail(auctionId) {
    activeDetailAuctionId = auctionId;
    els.detailModalTitle.textContent = 'Loading auction...';
    els.detailModalBody.textContent = '';
    els.detailModalBody.appendChild(el('div', 'rw-empty', 'Loading auction details...'));
    els.detailModalBackdrop.classList.add('open');

    const res = await apiFetch(`/api/community/auctions/${encodeURIComponent(auctionId)}`);
    if (!res.ok) {
      els.detailModalBody.textContent = '';
      els.detailModalBody.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Auction not found.'));
      return;
    }
    const auc = res.data.auction;
    const bids = res.data.bids || [];
    if (res.data.player) updateBalanceUI(res.data.player);

    els.detailModalTitle.textContent = `${auc.title} (${auc.monetaryValue})`;
    els.detailModalBody.textContent = '';

    if (auc.imageUrl) {
      const img = document.createElement('img');
      img.className = 'rw-detail-img';
      img.src = auc.imageUrl;
      img.alt = auc.title;
      els.detailModalBody.appendChild(img);
    }

    if (auc.description) {
      const p = el('p', '', auc.description);
      p.style.fontSize = '14px';
      p.style.color = '#475569';
      p.style.marginBottom = '12px';
      p.style.whiteSpace = 'pre-wrap';
      els.detailModalBody.appendChild(p);
    }

    const stats = el('div', 'rw-card-stats tnum');
    stats.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
    const cells = [
      [auc.currentBid > 0 ? 'Current Highest Bid' : 'Starting Bid', fmtPts(auc.currentBid > 0 ? auc.currentBid : auc.startingBid) + ' pts'],
      ['Next Minimum Bid', fmtPts(auc.nextMinBid) + ' pts (min +' + fmtPts(auc.minIncrement) + ')'],
      ['Status', auc.myStatus === 'winning' ? 'You are winning' : (auc.myStatus === 'outbid' ? 'You were outbid' : (auc.myStatus === 'won' ? 'You won this auction' : auc.status))],
      [auc.status === 'scheduled' ? 'Starts In' : 'Time Remaining', auc.status === 'ended' ? 'Ended' : (auc.status === 'cancelled' ? 'Cancelled' : fmtCountdown(auc.status === 'scheduled' ? auc.startsAt : auc.endsAt))]
    ];
    cells.forEach(([k, v], idx) => {
      const box = el('div');
      box.appendChild(el('div', 'rw-stat-label', k));
      const val = el('div', 'rw-stat-val', v);
      if (idx === 3 && auc.status !== 'ended' && auc.status !== 'cancelled') {
        val.setAttribute('data-countdown-target', String(auc.status === 'scheduled' ? auc.startsAt : auc.endsAt));
      }
      box.appendChild(val);
      stats.appendChild(box);
    });
    els.detailModalBody.appendChild(stats);

    if (auc.status === 'ended' && auc.myStatus === 'won') {
      const noteText = auc.deliveryStatus === 'delivered' && auc.deliveryNote
        ? `Delivered reward details: ${auc.deliveryNote}`
        : (auc.deliveryStatus === 'delivered' ? 'This reward has been marked as delivered.' : 'Reward delivery is pending from administrator.');
      els.detailModalBody.appendChild(el('div', 'rw-delivery-box', noteText));
    }

    const alertBox = el('div', 'rw-alert');
    alertBox.style.marginTop = '12px';
    els.detailModalBody.appendChild(alertBox);

    if (auc.status === 'active') {
      const form = el('form', 'rw-bid-form');
      const field = el('div', 'rw-field');
      const lbl = el('label', '', `Your Bid Amount (minimum ${fmtPts(auc.nextMinBid)} pts)`);
      lbl.setAttribute('for', 'bidAmountInput');
      field.appendChild(lbl);
      const input = document.createElement('input');
      input.id = 'bidAmountInput';
      input.type = 'number';
      input.min = String(auc.nextMinBid);
      input.step = '1';
      input.required = true;
      input.value = String(auc.nextMinBid);
      field.appendChild(input);
      form.appendChild(field);

      const bidBtn = el('button', 'btn btn-yellow', auc.myStatus === 'winning' ? 'Currently Highest' : 'Place Bid');
      bidBtn.type = 'submit';
      bidBtn.disabled = auc.myStatus === 'winning';
      form.appendChild(bidBtn);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        alertBox.className = 'rw-alert';
        if (!identity) {
          alertBox.textContent = 'Please create or restore your community profile first.';
          alertBox.className = 'rw-alert show';
          return;
        }
        const amount = Math.floor(Number(input.value));
        if (!Number.isInteger(amount) || amount < auc.nextMinBid) {
          alertBox.textContent = `Enter a whole number of at least ${fmtPts(auc.nextMinBid)} points.`;
          alertBox.className = 'rw-alert show';
          return;
        }
        bidBtn.disabled = true;
        bidBtn.textContent = 'Placing Bid...';
        try {
          const bidRes = await apiFetch(`/api/community/auctions/${encodeURIComponent(auc.auctionId)}/bid`, {
            method: 'POST',
            idempotencyKey: makeIdempotencyKey(),
            body: { amount }
          });
          if (!bidRes.ok) {
            alertBox.textContent = (bidRes.data && bidRes.data.error) || 'Failed to place bid.';
            alertBox.className = 'rw-alert show';
            bidBtn.disabled = false;
            bidBtn.textContent = 'Place Bid';
            return;
          }
          updateBalanceUI(bidRes.data.balance);
          const extNote = bidRes.data.extended ? ' Closing time was extended due to anti-sniping protection.' : '';
          showToast(`Bid of ${fmtPts(amount)} points placed successfully.${extNote}`, 'success');
          await openAuctionDetail(auc.auctionId);
          loadCurrentTab();
        } catch {
          bidBtn.disabled = false;
          bidBtn.textContent = 'Place Bid';
        }
      });
      els.detailModalBody.appendChild(form);
      const penaltyNote = el('p', 'rw-row-meta', 'Note: If another bidder outbids you later, 55% of your bid points are lost and 45% are released back.');
      penaltyNote.style.marginBottom = '10px';
      els.detailModalBody.appendChild(penaltyNote);
    }

    if (auc.antiSnipeWindowSec > 0 && auc.antiSnipeExtendSec > 0) {
      const snipeInfo = el('p', 'rw-row-meta', `Anti-sniping: Bids placed in the last ${auc.antiSnipeWindowSec}s extend closing time by ${auc.antiSnipeExtendSec}s.`);
      snipeInfo.style.marginBottom = '12px';
      els.detailModalBody.appendChild(snipeInfo);
    }

    els.detailModalBody.appendChild(el('h3', '', `Bid History (${bids.length})`));
    const hist = el('div', 'rw-history-list tnum');
    if (bids.length === 0) {
      hist.appendChild(el('div', 'rw-empty', 'No bids placed yet. Be the first to bid!'));
    } else {
      bids.forEach((b) => {
        const r = el('div', 'rw-history-row' + (b.isMine ? ' is-mine' : ''));
        const left = el('div');
        left.appendChild(el('strong', '', b.playerName + (b.isMine ? ' (You)' : '')));
        left.appendChild(el('div', 'rw-row-meta', fmtDate(b.createdAt)));
        r.appendChild(left);
        const right = el('div');
        right.style.display = 'flex';
        right.style.alignItems = 'center';
        right.style.gap = '8px';
        right.appendChild(el('strong', '', fmtPts(b.amount) + ' pts'));
        right.appendChild(el('span', b.status === 'winning' || b.status === 'won' ? 'rw-chip yellow' : 'rw-chip', b.status));
        r.appendChild(right);
        hist.appendChild(r);
      });
    }
    els.detailModalBody.appendChild(hist);
  }

  function closeDetailModal() {
    activeDetailAuctionId = '';
    els.detailModalBackdrop.classList.remove('open');
  }

  function startCountdownLoop() {
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
      let hitZero = false;
      document.querySelectorAll('[data-countdown-target]').forEach((node) => {
        const target = Number(node.getAttribute('data-countdown-target') || 0);
        if (!target) return;
        const txt = fmtCountdown(target);
        node.textContent = txt;
        if (txt === 'Ended') hitZero = true;
      });
      if (hitZero && !expiryRefreshPending) {
        expiryRefreshPending = true;
        setTimeout(() => {
          expiryRefreshPending = false;
          if (activeTab === 'active' || activeTab === 'upcoming') {
            loadCurrentTab();
          }
          if (activeDetailAuctionId) {
            openAuctionDetail(activeDetailAuctionId);
          }
        }, 1200);
      }
    }, 1000);
  }

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-tab') || 'active';
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      loadCurrentTab();
    });
  });

  if (els.createProfileBtn) {
    els.createProfileBtn.addEventListener('click', async () => {
      els.createProfileBtn.disabled = true;
      els.createProfileBtn.textContent = 'Creating...';
      const res = await apiFetch('/api/community/player/init', { method: 'POST', body: {} });
      els.createProfileBtn.disabled = false;
      els.createProfileBtn.textContent = 'Create Profile';
      if (res.ok && res.data && res.data.player) {
        saveIdentity(res.data.player);
        updateBalanceUI(res.data.player, 0);
        showToast(`Profile created: ${res.data.player.displayName}. Answer quizzes to earn points!`, 'success');
        loadCurrentTab();
      } else {
        showToast((res.data && res.data.error) || 'Could not create profile.', 'error');
      }
    });
  }

  if (els.globalToastClose) els.globalToastClose.addEventListener('click', () => showToast(''));
  if (els.closeDetailModalBtn) els.closeDetailModalBtn.addEventListener('click', closeDetailModal);
  if (els.detailModalBackdrop) {
    els.detailModalBackdrop.addEventListener('click', (e) => {
      if (e.target === els.detailModalBackdrop) closeDetailModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDetailModal();
  });

  startCountdownLoop();
  loadCurrentTab();
})();
