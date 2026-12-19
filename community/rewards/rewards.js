(function () {
  'use strict';

  const STORAGE_KEY = 'aw_community_identity_v1';
  let identity = loadIdentity();
  let activeTab = 'items';
  let selectedItem = null;
  let currentBalance = { totalPoints: 0, reservedPoints: 0, availablePoints: 0 };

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
    redeemModalBackdrop: document.getElementById('redeemModalBackdrop'),
    redeemModalTitle: document.getElementById('redeemModalTitle'),
    redeemModalSummary: document.getElementById('redeemModalSummary'),
    redeemModalAlert: document.getElementById('redeemModalAlert'),
    closeRedeemModalBtn: document.getElementById('closeRedeemModalBtn'),
    cancelRedeemBtn: document.getElementById('cancelRedeemBtn'),
    confirmRedeemBtn: document.getElementById('confirmRedeemBtn')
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
      return 'rdm_' + window.crypto.randomUUID().replace(/-/g, '').slice(0, 24);
    }
    return 'rdm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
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
      currentBalance = { totalPoints: total, reservedPoints: reserved, availablePoints: avail };
      els.balTotal.textContent = fmtPts(total);
      els.balReserved.textContent = fmtPts(reserved);
      els.balAvailable.textContent = fmtPts(avail);
      els.profileBanner.style.display = 'none';
    } else {
      currentBalance = { totalPoints: 0, reservedPoints: 0, availablePoints: 0 };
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
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: { error: (err && err.message) || 'Network error.' } };
    }
  }

  function renderItems(items) {
    els.tabContent.textContent = '';
    if (!items || items.length === 0) {
      els.tabContent.appendChild(el('div', 'rw-empty', 'No fixed-price rewards are listed right now. Check back soon or explore active auctions.'));
      return;
    }
    const grid = el('div', 'rw-grid');
    items.forEach((item) => {
      const card = el('article', 'rw-card');
      const media = el('div', 'rw-card-media');
      if (item.imageUrl) {
        const img = document.createElement('img');
        img.src = item.imageUrl;
        img.alt = item.title;
        img.loading = 'lazy';
        media.appendChild(img);
      } else {
        media.appendChild(el('div', 'rw-card-placeholder', 'Reward'));
      }
      media.appendChild(el('span', 'rw-value-tag', item.monetaryValue));
      if (!item.inStock) {
        media.appendChild(el('span', 'rw-state-tag', 'Out of stock'));
      } else if (item.stockQuantity !== null) {
        media.appendChild(el('span', 'rw-state-tag', `${item.stockQuantity} left`));
      }
      card.appendChild(media);

      const body = el('div', 'rw-card-body');
      body.appendChild(el('h3', 'rw-card-title', item.title));
      if (item.description) {
        body.appendChild(el('p', 'rw-card-desc', item.description));
      }
      const priceBar = el('div', 'rw-price-bar tnum');
      priceBar.appendChild(el('span', 'rw-price-val', `${fmtPts(item.pointPrice)} pts`));
      priceBar.appendChild(el('span', 'rw-price-sub', item.stockQuantity === null ? 'Unlimited' : `${item.redeemedCount || 0} redeemed`));
      body.appendChild(priceBar);

      const btn = el('button', item.inStock ? 'btn btn-yellow btn-full' : 'btn btn-outline btn-full', item.inStock ? 'Redeem Reward' : 'Out of Stock');
      btn.type = 'button';
      btn.disabled = !item.inStock;
      btn.addEventListener('click', () => openRedeemModal(item));
      body.appendChild(btn);

      card.appendChild(body);
      grid.appendChild(card);
    });
    els.tabContent.appendChild(grid);
  }

  function renderRedemptions(list) {
    els.tabContent.textContent = '';
    if (!list || list.length === 0) {
      els.tabContent.appendChild(el('div', 'rw-empty', 'You have not redeemed any store rewards yet.'));
      return;
    }
    const wrap = el('div', 'rw-list');
    list.forEach((r) => {
      const row = el('div', 'rw-row');
      const main = el('div');
      main.style.flex = '1';
      main.appendChild(el('div', 'rw-row-title', `${r.itemTitle} (${r.monetaryValue}) — ${fmtPts(r.pointsPaid)} pts`));
      main.appendChild(el('div', 'rw-row-meta', `Redeemed ${fmtDate(r.createdAt)}`));
      if (r.deliveryStatus === 'delivered' && r.deliveryNote) {
        main.appendChild(el('div', 'rw-delivery-box', `Delivery details: ${r.deliveryNote}`));
      } else if (r.deliveryStatus === 'delivered') {
        main.appendChild(el('div', 'rw-row-sub', 'Reward marked as delivered.'));
      } else {
        main.appendChild(el('div', 'rw-row-sub', 'Pending delivery from administrator.'));
      }
      row.appendChild(main);
      row.appendChild(el('span', r.deliveryStatus === 'delivered' ? 'rw-chip yellow' : 'rw-chip', r.deliveryStatus === 'delivered' ? 'Delivered' : 'Pending'));
      wrap.appendChild(row);
    });
    els.tabContent.appendChild(wrap);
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
      const readBtn = el('button', 'btn btn-outline btn-sm', 'Mark All Read');
      readBtn.type = 'button';
      readBtn.addEventListener('click', async () => {
        const res = await apiFetch('/api/community/notifications/read', { method: 'POST', body: {} });
        if (res.ok) {
          updateBalanceUI(identity, res.data.unreadCount);
          loadCurrentTab();
        }
      });
      head.appendChild(readBtn);
    }
    els.tabContent.appendChild(head);

    if (list.length === 0) {
      els.tabContent.appendChild(el('div', 'rw-empty', 'No notifications yet.'));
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
      wrap.appendChild(row);
    });
    els.tabContent.appendChild(wrap);
  }

  function renderTransactions(txList) {
    els.tabContent.textContent = '';
    if (txList.length === 0) {
      els.tabContent.appendChild(el('div', 'rw-empty', 'No reward or auction transactions yet.'));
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
      main.appendChild(el('div', 'rw-row-meta', `${fmtDate(t.createdAt)} · Balance after: ${fmtPts(t.balanceAfter)} pts`));
      row.appendChild(main);
      row.appendChild(el('span', t.amount > 0 ? 'rw-chip yellow' : 'rw-chip', `${t.amount > 0 ? '+' : ''}${fmtPts(t.amount)} pts`));
      wrap.appendChild(row);
    });
    els.tabContent.appendChild(wrap);
  }

  async function loadCurrentTab() {
    els.tabContent.textContent = '';
    els.tabContent.appendChild(el('div', 'rw-empty', 'Loading...'));

    if (activeTab === 'items') {
      const res = await apiFetch('/api/community/store/items');
      if (!res.ok) {
        els.tabContent.textContent = '';
        els.tabContent.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Failed to load store rewards.'));
        return;
      }
      updateBalanceUI(res.data.player, res.data.unreadNotifications);
      renderItems(res.data.items || []);
      return;
    }

    if (!identity) {
      updateBalanceUI(null, 0);
      els.tabContent.textContent = '';
      els.tabContent.appendChild(el('div', 'rw-empty', 'Create or restore your community profile above to view your personal activity.'));
      return;
    }

    if (activeTab === 'mine') {
      const res = await apiFetch('/api/community/store/redemptions/mine');
      if (!res.ok) {
        els.tabContent.textContent = '';
        els.tabContent.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Failed to load redemptions.'));
        return;
      }
      updateBalanceUI(res.data.player, res.data.unreadNotifications);
      renderRedemptions(res.data.redemptions || []);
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
        els.tabContent.appendChild(el('div', 'rw-empty', (res.data && res.data.error) || 'Failed to load transaction history.'));
        return;
      }
      updateBalanceUI(res.data.balance);
      renderTransactions(res.data.transactions || []);
    }
  }

  function openRedeemModal(item) {
    selectedItem = item;
    els.redeemModalTitle.textContent = `Redeem ${item.title}`;
    els.redeemModalSummary.textContent = `Spend ${fmtPts(item.pointPrice)} available points to redeem "${item.title}" (${item.monetaryValue}). Your current available balance is ${fmtPts(currentBalance.availablePoints)} points.`;
    els.redeemModalAlert.className = 'rw-alert';
    els.confirmRedeemBtn.disabled = false;
    els.confirmRedeemBtn.textContent = 'Redeem Now';
    els.redeemModalBackdrop.classList.add('open');
  }

  function closeRedeemModal() {
    selectedItem = null;
    els.redeemModalBackdrop.classList.remove('open');
  }

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-tab') || 'items';
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      loadCurrentTab();
    });
  });

  if (els.confirmRedeemBtn) {
    els.confirmRedeemBtn.addEventListener('click', async () => {
      if (!selectedItem) return;
      els.redeemModalAlert.className = 'rw-alert';
      if (!identity) {
        els.redeemModalAlert.textContent = 'Please create or restore your community profile first.';
        els.redeemModalAlert.className = 'rw-alert show';
        return;
      }
      els.confirmRedeemBtn.disabled = true;
      els.confirmRedeemBtn.textContent = 'Redeeming...';
      const res = await apiFetch(`/api/community/store/items/${encodeURIComponent(selectedItem.itemId)}/redeem`, {
        method: 'POST',
        idempotencyKey: makeIdempotencyKey(),
        body: {}
      });
      if (!res.ok) {
        els.redeemModalAlert.textContent = (res.data && res.data.error) || 'Redemption failed.';
        els.redeemModalAlert.className = 'rw-alert show';
        els.confirmRedeemBtn.disabled = false;
        els.confirmRedeemBtn.textContent = 'Redeem Now';
        return;
      }
      updateBalanceUI(res.data.balance);
      const redeemedTitle = selectedItem.title;
      closeRedeemModal();
      showToast(`Redeemed "${redeemedTitle}". View fulfillment status under My Redemptions.`, 'success');
      activeTab = 'mine';
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === 'mine'));
      loadCurrentTab();
    });
  }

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
        showToast(`Profile created: ${res.data.player.displayName}.`, 'success');
        loadCurrentTab();
      } else {
        showToast((res.data && res.data.error) || 'Could not create profile.');
      }
    });
  }

  if (els.globalToastClose) els.globalToastClose.addEventListener('click', () => showToast(''));
  if (els.closeRedeemModalBtn) els.closeRedeemModalBtn.addEventListener('click', closeRedeemModal);
  if (els.cancelRedeemBtn) els.cancelRedeemBtn.addEventListener('click', closeRedeemModal);
  if (els.redeemModalBackdrop) {
    els.redeemModalBackdrop.addEventListener('click', (e) => {
      if (e.target === els.redeemModalBackdrop) closeRedeemModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeRedeemModal();
  });

  loadCurrentTab();
})();
