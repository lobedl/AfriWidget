import { stripControlChars } from './multi-worker-shared.js';
import { generateOpaqueId } from './turso-cluster.js';

const MAX_ASSET_BYTES = 512 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const SAFE_ASSET_PATH_RX = /^\/api\/community\/rewards\/assets\/(ast_[0-9a-f]{12,48})$/i;
const IDEMPOTENCY_KEY_RX = /^[a-zA-Z0-9_-]{8,80}$/;

function sanitizeClean(raw, maxLen = 200) {
  return stripControlChars(raw).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeMultiline(raw, maxLen = 1200) {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen);
}

function sanitizeIdempotencyKey(request, body) {
  const headerVal = request && request.headers ? String(request.headers.get('x-idempotency-key') || '').trim() : '';
  const bodyVal = body && typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  const candidate = headerVal || bodyVal;
  if (!candidate) return null;
  if (!IDEMPOTENCY_KEY_RX.test(candidate)) return null;
  return candidate;
}

function sanitizeImageUrl(raw) {
  const val = String(raw ?? '').trim();
  if (!val) return { ok: true, imageUrl: '', assetId: null };
  const localMatch = val.match(SAFE_ASSET_PATH_RX);
  if (localMatch) {
    return { ok: true, imageUrl: `/api/community/rewards/assets/${localMatch[1]}`, assetId: localMatch[1] };
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Image URL must use HTTPS or an uploaded AfriWidget gift card image.' };
    }
    const clean = parsed.toString();
    if (clean.length > 500) {
      return { ok: false, error: 'Image URL is too long (maximum 500 characters).' };
    }
    return { ok: true, imageUrl: clean, assetId: null };
  } catch {
    return { ok: false, error: 'Image URL is invalid.' };
  }
}

function detectImageMagicMime(bytes) {
  if (!bytes || bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47 &&
    bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    return 'image/jpeg';
  }
  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function decodeBase64ToBytes(base64) {
  const cleaned = String(base64 || '').replace(/\s+/g, '');
  if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new Error('Invalid base64 image data.');
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(cleaned, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function encodeBytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function parseTimestamp(raw) {
  if (raw === undefined || raw === null || raw === '') return NaN;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.floor(raw);
  }
  const str = String(raw).trim();
  if (/^\d{10,15}$/.test(str)) {
    const num = Number(str);
    return str.length <= 10 ? num * 1000 : num;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function httpError(message, status = 400, code = 'BAD_REQUEST', extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.extra = extra;
  return err;
}

function formatBalanceSummary(row) {
  const totalPoints = Number(row && row.total_points !== undefined ? row.total_points : (row && row.totalPoints) || 0);
  const reservedPoints = Math.max(0, Number(row && row.reserved_points !== undefined ? row.reserved_points : (row && row.reservedPoints) || 0));
  return {
    totalPoints,
    reservedPoints,
    availablePoints: Math.max(0, totalPoints - reservedPoints)
  };
}

function computeNextMinBid(auctionRow) {
  const currentBid = Number(auctionRow.current_bid || 0);
  const startingBid = Number(auctionRow.starting_bid || 0);
  const minIncrement = Math.max(1, Number(auctionRow.min_increment || 1));
  return currentBid > 0 ? currentBid + minIncrement : startingBid;
}

function formatAuctionRow(row, options = {}) {
  const { viewerPlayerId = null, isAdmin = false, playerMaxBid = 0, now = Date.now() } = options;
  const status = String(row.status || 'draft');
  const startsAt = Number(row.starts_at || 0);
  const endsAt = Number(row.ends_at || 0);
  const winnerId = row.current_winner_id || null;
  const isWinner = Boolean(viewerPlayerId && winnerId && viewerPlayerId === winnerId);

  let myStatus = 'none';
  if (viewerPlayerId) {
    if (status === 'ended') {
      if (isWinner) myStatus = 'won';
      else if (playerMaxBid > 0) myStatus = 'lost';
    } else if (status === 'cancelled') {
      if (playerMaxBid > 0) myStatus = 'cancelled';
    } else {
      if (isWinner) myStatus = 'winning';
      else if (playerMaxBid > 0) myStatus = 'outbid';
    }
  }

  const out = {
    auctionId: row.auction_id,
    title: row.title,
    description: row.description || '',
    imageUrl: row.image_url || '',
    assetId: row.asset_id || null,
    monetaryValue: row.monetary_value,
    startingBid: Number(row.starting_bid || 0),
    minIncrement: Math.max(1, Number(row.min_increment || 1)),
    currentBid: Number(row.current_bid || 0),
    nextMinBid: computeNextMinBid(row),
    currentWinnerId: isAdmin || status === 'ended' || isWinner ? winnerId : null,
    currentWinnerName: row.current_winner_name || null,
    bidCount: Number(row.bid_count || 0),
    uniqueBidders: Number(row.unique_bidders || 0),
    startsAt,
    endsAt,
    originalEndsAt: Number(row.original_ends_at || endsAt),
    remainingMs: Math.max(0, endsAt - now),
    antiSnipeWindowSec: Number(row.anti_snipe_window_sec || 0),
    antiSnipeExtendSec: Number(row.anti_snipe_extend_sec || 0),
    status,
    deliveryStatus: row.delivery_status || 'pending',
    deliveredAt: row.delivered_at ? Number(row.delivered_at) : null,
    settledAt: row.settled_at ? Number(row.settled_at) : null,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    myStatus,
    myHighestBid: Number(playerMaxBid || 0)
  };

  if (isAdmin || (isWinner && status === 'ended')) {
    out.deliveryNote = row.delivery_note || '';
  }

  return out;
}

function formatStoreItemRow(row) {
  const stockRaw = row.stock_quantity;
  const stockQuantity = stockRaw === null || stockRaw === undefined ? null : Number(stockRaw);
  return {
    itemId: row.item_id,
    title: row.title,
    description: row.description || '',
    imageUrl: row.image_url || '',
    assetId: row.asset_id || null,
    monetaryValue: row.monetary_value,
    pointPrice: Number(row.point_price || 0),
    stockQuantity,
    inStock: stockQuantity === null ? true : stockQuantity > 0,
    redeemedCount: Number(row.redeemed_count || 0),
    status: row.status || 'draft',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0)
  };
}

function formatRedemptionRow(row, includeNote = false) {
  const out = {
    redemptionId: row.redemption_id,
    itemId: row.item_id,
    itemTitle: row.item_title,
    monetaryValue: row.monetary_value,
    playerId: row.player_id,
    playerName: row.player_name,
    pointsPaid: Number(row.points_paid || 0),
    deliveryStatus: row.delivery_status || 'pending',
    deliveredAt: row.delivered_at ? Number(row.delivered_at) : null,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0)
  };
  if (includeNote) {
    out.deliveryNote = row.delivery_note || '';
  }
  return out;
}

export async function getUnreadNotificationCount(coord, playerId) {
  if (!playerId) return 0;
  try {
    const res = await coord.query(
      'SELECT COUNT(*) AS cnt FROM user_notifications WHERE player_id = ? AND is_read = 0',
      [playerId]
    );
    return Number(res.rows && res.rows[0] ? res.rows[0].cnt : 0);
  } catch {
    return 0;
  }
}

export async function syncPlayerBalanceToShard(cluster, playerId) {
  if (!cluster || !playerId) return;
  try {
    const coord = cluster.getCoordinator();
    const res = await coord.query(
      'SELECT home_shard_id, total_points, reserved_points, updated_at FROM player_directory WHERE player_id = ?',
      [playerId]
    );
    const row = res.rows && res.rows[0];
    if (!row) return;
    const shard = cluster.getShard(row.home_shard_id);
    if (!shard || shard.shardId === coord.shardId) return;
    await shard.query(
      'UPDATE players SET total_points = ?, reserved_points = ?, updated_at = ? WHERE player_id = ?',
      [Number(row.total_points || 0), Math.max(0, Number(row.reserved_points || 0)), Number(row.updated_at || Date.now()), playerId]
    );
  } catch {
    // Coordinator remains the authoritative balance source; best-effort mirror only
  }
}

async function settleAuctionInsideTx(tx, auctionId, now, allowAdminClose = false) {
  const auctionRes = await tx.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
  const auction = auctionRes.rows && auctionRes.rows[0];
  if (!auction) return { settled: false, reason: 'not_found', affectedPlayers: [] };

  const status = String(auction.status || '');
  if (status === 'ended' || status === 'cancelled') {
    return { settled: false, reason: 'already_closed', auction, affectedPlayers: [] };
  }
  if (!allowAdminClose) {
    if (!['active', 'scheduled'].includes(status)) {
      return { settled: false, reason: 'not_active', auction, affectedPlayers: [] };
    }
    if (Number(auction.ends_at || 0) > now) {
      return { settled: false, reason: 'not_due', auction, affectedPlayers: [] };
    }
  } else if (!['active', 'scheduled', 'paused'].includes(status)) {
    return { settled: false, reason: 'invalid_status', auction, affectedPlayers: [] };
  }

  const affectedPlayers = new Set();
  const activeResQuery = await tx.query(
    `SELECT * FROM point_reservations WHERE auction_id = ? AND status = 'active' ORDER BY created_at DESC`,
    [auctionId]
  );
  const activeReservations = activeResQuery.rows || [];

  let winnerId = auction.current_winner_id || null;
  let winnerBid = Number(auction.current_bid || 0);
  let capturedRes = null;

  if (activeReservations.length > 0) {
    capturedRes = activeReservations[0];
    winnerId = capturedRes.player_id;
    winnerBid = Number(capturedRes.amount || 0);
  }

  if (capturedRes && winnerId && winnerBid > 0) {
    affectedPlayers.add(winnerId);
    await tx.query(
      `UPDATE point_reservations SET status = 'captured', updated_at = ? WHERE reservation_id = ? AND status = 'active'`,
      [now, capturedRes.reservation_id]
    );
    await tx.query(
      `UPDATE player_directory
       SET total_points = MAX(0, total_points - ?),
           reserved_points = MAX(0, reserved_points - ?),
           updated_at = ?
       WHERE player_id = ?`,
      [winnerBid, winnerBid, now, winnerId]
    );
    const balRes = await tx.query(
      'SELECT total_points, reserved_points FROM player_directory WHERE player_id = ?',
      [winnerId]
    );
    const balRow = (balRes.rows && balRes.rows[0]) || { total_points: 0, reserved_points: 0 };

    await tx.query(
      `UPDATE auction_bids SET status = 'won' WHERE bid_id = ?`,
      [capturedRes.bid_id]
    );
    await tx.query(
      `UPDATE auction_bids SET status = 'lost' WHERE auction_id = ? AND bid_id != ? AND status = 'winning'`,
      [auctionId, capturedRes.bid_id]
    );

    await tx.query(
      `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
       VALUES (?, ?, 'auction_win', ?, ?, ?, 'auction', ?, ?, ?)`,
      [
        generateOpaqueId('ptx', 10),
        winnerId,
        -winnerBid,
        Number(balRow.total_points || 0),
        Math.max(0, Number(balRow.reserved_points || 0)),
        auctionId,
        `Won auction: ${auction.title}`,
        now
      ]
    );

    await tx.query(
      `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
       VALUES (?, ?, 'auction_won', ?, ?, 'auction', ?, 0, ?)`,
      [
        generateOpaqueId('ntf', 10),
        winnerId,
        'You won an auction',
        `Congratulations! You won "${auction.title}" (${auction.monetary_value}) for ${winnerBid} points.`,
        auctionId,
        now
      ]
    );

    // Defensive cleanup of any stray active reservations for this auction
    for (let i = 1; i < activeReservations.length; i++) {
      const stray = activeReservations[i];
      const strayAmt = Number(stray.amount || 0);
      affectedPlayers.add(stray.player_id);
      await tx.query(
        `UPDATE point_reservations SET status = 'released', updated_at = ? WHERE reservation_id = ? AND status = 'active'`,
        [now, stray.reservation_id]
      );
      await tx.query(
        `UPDATE player_directory SET reserved_points = MAX(0, reserved_points - ?), updated_at = ? WHERE player_id = ?`,
        [strayAmt, now, stray.player_id]
      );
      const sBal = await tx.query(
        'SELECT total_points, reserved_points FROM player_directory WHERE player_id = ?',
        [stray.player_id]
      );
      const sRow = (sBal.rows && sBal.rows[0]) || { total_points: 0, reserved_points: 0 };
      await tx.query(
        `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
         VALUES (?, ?, 'bid_release', ?, ?, ?, 'auction', ?, ?, ?)`,
        [
          generateOpaqueId('ptx', 10),
          stray.player_id,
          strayAmt,
          Number(sRow.total_points || 0),
          Math.max(0, Number(sRow.reserved_points || 0)),
          auctionId,
          `Released reservation on auction close: ${auction.title}`,
          now
        ]
      );
    }
  } else {
    winnerId = null;
    winnerBid = 0;
  }

  await tx.query(
    `UPDATE auctions
     SET status = 'ended',
         current_winner_id = ?,
         current_bid = ?,
         settled_at = ?,
         updated_at = ?
     WHERE auction_id = ?`,
    [winnerId, winnerBid, now, now, auctionId]
  );

  // Notify non-winning bidders that the auction ended
  const loserRes = await tx.query(
    `SELECT DISTINCT player_id FROM auction_bids WHERE auction_id = ? AND (? IS NULL OR player_id != ?)`,
    [auctionId, winnerId, winnerId]
  );
  for (const lRow of loserRes.rows || []) {
    await tx.query(
      `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
       VALUES (?, ?, 'auction_ended', ?, ?, 'auction', ?, 0, ?)`,
      [
        generateOpaqueId('ntf', 10),
        lRow.player_id,
        'Auction ended',
        winnerId
          ? `The auction for "${auction.title}" has ended with a winning bid of ${winnerBid} points.`
          : `The auction for "${auction.title}" has ended with no winning bid.`,
        auctionId,
        now
      ]
    );
  }

  const updatedRes = await tx.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
  return {
    settled: true,
    auction: (updatedRes.rows && updatedRes.rows[0]) || auction,
    affectedPlayers: [...affectedPlayers]
  };
}

export async function settleDueAuctions(cluster, now = Date.now()) {
  if (!cluster) return { activatedCount: 0, settledCount: 0 };
  const coord = cluster.getCoordinator();
  let activatedCount = 0;
  let settledCount = 0;

  try {
    const activateRes = await coord.query(
      `UPDATE auctions
       SET status = 'active', updated_at = ?
       WHERE status = 'scheduled' AND starts_at <= ? AND ends_at > ?`,
      [now, now, now]
    );
    activatedCount = Number(activateRes.rowsAffected || 0);
  } catch {
    // ignore transient error
  }

  try {
    const dueRes = await coord.query(
      `SELECT auction_id FROM auctions
       WHERE status IN ('active', 'scheduled') AND ends_at <= ?
       ORDER BY ends_at ASC
       LIMIT 50`,
      [now]
    );
    const dueIds = (dueRes.rows || []).map((r) => r.auction_id);
    const allAffected = new Set();

    for (const auctionId of dueIds) {
      try {
        const result = await coord.withTransaction((tx) => settleAuctionInsideTx(tx, auctionId, now, false));
        if (result && result.settled) {
          settledCount += 1;
          for (const pid of result.affectedPlayers || []) {
            allAffected.add(pid);
          }
        }
      } catch {
        // continue settling other due auctions
      }
    }

    if (allAffected.size > 0) {
      await Promise.allSettled([...allAffected].map((pid) => syncPlayerBalanceToShard(cluster, pid)));
    }
  } catch {
    // ignore transient error
  }

  return { activatedCount, settledCount };
}

async function cancelAuctionInsideTx(tx, auctionId, now, reasonText) {
  const auctionRes = await tx.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
  const auction = auctionRes.rows && auctionRes.rows[0];
  if (!auction) throw httpError('Auction not found.', 404, 'NOT_FOUND');

  if (auction.status === 'ended' || auction.status === 'cancelled') {
    throw httpError(`Cannot cancel an auction that is already ${auction.status}.`, 409, 'INVALID_STATUS');
  }

  const affectedPlayers = new Set();
  const activeResQuery = await tx.query(
    `SELECT * FROM point_reservations WHERE auction_id = ? AND status = 'active'`,
    [auctionId]
  );

  for (const resRow of activeResQuery.rows || []) {
    const amt = Number(resRow.amount || 0);
    affectedPlayers.add(resRow.player_id);
    await tx.query(
      `UPDATE point_reservations SET status = 'released', updated_at = ? WHERE reservation_id = ?`,
      [now, resRow.reservation_id]
    );
    await tx.query(
      `UPDATE player_directory SET reserved_points = MAX(0, reserved_points - ?), updated_at = ? WHERE player_id = ?`,
      [amt, now, resRow.player_id]
    );
    const balRes = await tx.query(
      'SELECT total_points, reserved_points FROM player_directory WHERE player_id = ?',
      [resRow.player_id]
    );
    const balRow = (balRes.rows && balRes.rows[0]) || { total_points: 0, reserved_points: 0 };

    await tx.query(
      `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
       VALUES (?, ?, 'bid_release', ?, ?, ?, 'auction', ?, ?, ?)`,
      [
        generateOpaqueId('ptx', 10),
        resRow.player_id,
        amt,
        Number(balRow.total_points || 0),
        Math.max(0, Number(balRow.reserved_points || 0)),
        auctionId,
        `Auction cancelled: ${auction.title}`,
        now
      ]
    );
  }

  await tx.query(
    `UPDATE auction_bids SET status = 'cancelled' WHERE auction_id = ? AND status IN ('winning', 'outbid')`,
    [auctionId]
  );

  const biddersRes = await tx.query(
    'SELECT DISTINCT player_id FROM auction_bids WHERE auction_id = ?',
    [auctionId]
  );
  const noteSuffix = reasonText ? ` Reason: ${reasonText}` : '';
  for (const bRow of biddersRes.rows || []) {
    await tx.query(
      `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
       VALUES (?, ?, 'auction_cancelled', ?, ?, 'auction', ?, 0, ?)`,
      [
        generateOpaqueId('ntf', 10),
        bRow.player_id,
        'Auction cancelled',
        `The auction for "${auction.title}" was cancelled. Any reserved points have been released.${noteSuffix}`,
        auctionId,
        now
      ]
    );
  }

  await tx.query(
    `UPDATE auctions SET status = 'cancelled', current_winner_id = NULL, current_winner_name = NULL, updated_at = ? WHERE auction_id = ?`,
    [now, auctionId]
  );

  const updatedRes = await tx.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
  return {
    auction: (updatedRes.rows && updatedRes.rows[0]) || auction,
    affectedPlayers: [...affectedPlayers]
  };
}

function validateAuctionInput(body, existing = null) {
  const title = sanitizeClean(body.title !== undefined ? body.title : (existing && existing.title), 100);
  if (title.length < 3) {
    return { error: 'Gift card / auction name must be at least 3 characters long.' };
  }
  const description = sanitizeMultiline(
    body.description !== undefined ? body.description : (existing ? existing.description : ''),
    1200
  );
  const monetaryValue = sanitizeClean(
    body.monetaryValue !== undefined ? body.monetaryValue : (existing && existing.monetary_value),
    40
  );
  if (!monetaryValue) {
    return { error: 'Monetary value is required (for example: "$25" or "₦20,000").' };
  }

  const imageResult = sanitizeImageUrl(
    body.imageUrl !== undefined ? body.imageUrl : (existing ? existing.image_url : '')
  );
  if (!imageResult.ok) {
    return { error: imageResult.error };
  }

  const startingBid = Number(body.startingBid !== undefined ? body.startingBid : (existing && existing.starting_bid));
  if (!Number.isInteger(startingBid) || startingBid < 1 || startingBid > 10000000) {
    return { error: 'Starting bid must be a positive whole number of points.' };
  }

  const minIncrement = Number(body.minIncrement !== undefined ? body.minIncrement : (existing ? existing.min_increment : 1));
  if (!Number.isInteger(minIncrement) || minIncrement < 1 || minIncrement > 1000000) {
    return { error: 'Minimum bid increment must be at least 1 point.' };
  }

  const startsAt = parseTimestamp(body.startsAt !== undefined ? body.startsAt : (existing && existing.starts_at));
  const endsAt = parseTimestamp(body.endsAt !== undefined ? body.endsAt : (existing && existing.ends_at));
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) {
    return { error: 'Valid auction start and end times are required.' };
  }
  if (endsAt <= startsAt) {
    return { error: 'Auction end time must be after the start time.' };
  }
  if (endsAt - startsAt < 60 * 1000) {
    return { error: 'Auction duration must be at least 1 minute.' };
  }

  const antiSnipeWindowSec = body.antiSnipeWindowSec !== undefined
    ? Math.floor(Number(body.antiSnipeWindowSec))
    : (existing ? Number(existing.anti_snipe_window_sec || 0) : 120);
  const antiSnipeExtendSec = body.antiSnipeExtendSec !== undefined
    ? Math.floor(Number(body.antiSnipeExtendSec))
    : (existing ? Number(existing.anti_snipe_extend_sec || 0) : 120);

  if (!Number.isInteger(antiSnipeWindowSec) || antiSnipeWindowSec < 0 || antiSnipeWindowSec > 3600) {
    return { error: 'Anti-snipe trigger window must be between 0 and 3600 seconds.' };
  }
  if (!Number.isInteger(antiSnipeExtendSec) || antiSnipeExtendSec < 0 || antiSnipeExtendSec > 3600) {
    return { error: 'Anti-snipe extension duration must be between 0 and 3600 seconds.' };
  }

  return {
    title,
    description,
    monetaryValue,
    imageUrl: imageResult.imageUrl,
    assetId: imageResult.assetId,
    startingBid,
    minIncrement,
    startsAt,
    endsAt,
    antiSnipeWindowSec,
    antiSnipeExtendSec
  };
}

function validateStoreItemInput(body, existing = null) {
  const title = sanitizeClean(body.title !== undefined ? body.title : (existing && existing.title), 100);
  if (title.length < 3) {
    return { error: 'Reward title must be at least 3 characters long.' };
  }
  const description = sanitizeMultiline(
    body.description !== undefined ? body.description : (existing ? existing.description : ''),
    1200
  );
  const monetaryValue = sanitizeClean(
    body.monetaryValue !== undefined ? body.monetaryValue : (existing && existing.monetary_value),
    40
  );
  if (!monetaryValue) {
    return { error: 'Monetary value is required (for example: "$10" or "₦5,000").' };
  }
  const imageResult = sanitizeImageUrl(
    body.imageUrl !== undefined ? body.imageUrl : (existing ? existing.image_url : '')
  );
  if (!imageResult.ok) {
    return { error: imageResult.error };
  }

  const pointPrice = Number(body.pointPrice !== undefined ? body.pointPrice : (existing && existing.point_price));
  if (!Number.isInteger(pointPrice) || pointPrice < 1 || pointPrice > 10000000) {
    return { error: 'Point price must be a positive whole number.' };
  }

  let stockQuantity = null;
  const rawStock = body.stockQuantity !== undefined ? body.stockQuantity : (existing ? existing.stock_quantity : null);
  if (rawStock !== null && rawStock !== undefined && String(rawStock).trim() !== '') {
    const parsedStock = Number(rawStock);
    if (!Number.isInteger(parsedStock) || parsedStock < 0 || parsedStock > 1000000) {
      return { error: 'Stock quantity must be a whole number of 0 or greater (or leave blank for unlimited).' };
    }
    stockQuantity = parsedStock;
  }

  const allowedStatuses = ['draft', 'active', 'paused', 'archived'];
  const requestedStatus = body.status ? String(body.status).toLowerCase() : (existing ? existing.status : 'active');
  const status = allowedStatuses.includes(requestedStatus) ? requestedStatus : 'draft';

  return {
    title,
    description,
    monetaryValue,
    imageUrl: imageResult.imageUrl,
    assetId: imageResult.assetId,
    pointPrice,
    stockQuantity,
    status
  };
}

async function fetchPlayerMaxBids(coord, playerId, auctionIds) {
  const map = new Map();
  if (!playerId || !auctionIds || auctionIds.length === 0) return map;
  const placeholders = auctionIds.map(() => '?').join(',');
  const res = await coord.query(
    `SELECT auction_id, MAX(amount) AS max_bid
     FROM auction_bids
     WHERE player_id = ? AND auction_id IN (${placeholders})
     GROUP BY auction_id`,
    [playerId, ...auctionIds]
  );
  for (const row of res.rows || []) {
    map.set(row.auction_id, Number(row.max_bid || 0));
  }
  return map;
}

export async function handleRewardsRoute({ subPath, method, request, url, env, cluster, coord, helpers }) {
  const { buildJsonResponse, readJsonBody, authenticatePlayer, isAuthorizedAdmin, checkRateLimit, sha256Hex, getClientIp } = helpers;

  const isRewardsRoute =
    subPath === '/auctions' ||
    subPath.startsWith('/auctions/') ||
    subPath === '/store' ||
    subPath.startsWith('/store/') ||
    subPath === '/notifications' ||
    subPath.startsWith('/notifications/') ||
    subPath.startsWith('/rewards/') ||
    subPath === '/admin/auctions' ||
    subPath.startsWith('/admin/auctions/') ||
    subPath === '/admin/store' ||
    subPath.startsWith('/admin/store/') ||
    subPath === '/admin/rewards' ||
    subPath.startsWith('/admin/rewards/');

  if (!isRewardsRoute) return null;

  // --------------------------------------------------------------------------
  // 1. IMAGE ASSET STREAMING & ADMIN UPLOAD
  // --------------------------------------------------------------------------
  const assetMatch = subPath.match(/^\/rewards\/assets\/(ast_[0-9a-f]{12,48})$/i);
  if (assetMatch && method === 'GET') {
    const assetId = assetMatch[1];
    const res = await coord.query(
      'SELECT mime_type, data_base64 FROM reward_assets WHERE asset_id = ?',
      [assetId]
    );
    const row = res.rows && res.rows[0];
    if (!row || !ALLOWED_IMAGE_TYPES.has(row.mime_type)) {
      return buildJsonResponse({ error: 'Image asset not found.' }, 404, request);
    }
    const bytes = decodeBase64ToBytes(row.data_base64);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': row.mime_type,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }

  if (subPath === '/admin/rewards/upload' && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const body = await readJsonBody(request, 900000);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid upload payload or image exceeds size limit.' }, 400, request);
    }

    let rawBase64 = '';
    let declaredMime = '';
    if (typeof body.dataUrl === 'string' && body.dataUrl.trim()) {
      const m = body.dataUrl.trim().match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
      if (!m) {
        return buildJsonResponse({ error: 'Only PNG, JPEG, or WebP gift card images are allowed.' }, 400, request);
      }
      declaredMime = m[1].toLowerCase();
      rawBase64 = m[2];
    } else if (typeof body.base64 === 'string' && typeof body.contentType === 'string') {
      declaredMime = body.contentType.trim().toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.has(declaredMime)) {
        return buildJsonResponse({ error: 'Only PNG, JPEG, or WebP gift card images are allowed.' }, 400, request);
      }
      rawBase64 = body.base64;
    } else {
      return buildJsonResponse({ error: 'Please select a PNG, JPEG, or WebP image file to upload.' }, 400, request);
    }

    let bytes;
    try {
      bytes = decodeBase64ToBytes(rawBase64);
    } catch {
      return buildJsonResponse({ error: 'Uploaded image could not be decoded.' }, 400, request);
    }
    if (bytes.byteLength < 12) {
      return buildJsonResponse({ error: 'Uploaded image file is empty or corrupted.' }, 400, request);
    }
    if (bytes.byteLength > MAX_ASSET_BYTES) {
      return buildJsonResponse({ error: 'Gift card image must be 512 KB or smaller.' }, 413, request);
    }

    const detectedMime = detectImageMagicMime(bytes);
    if (!detectedMime || !ALLOWED_IMAGE_TYPES.has(detectedMime)) {
      return buildJsonResponse({ error: 'File content is not a valid PNG, JPEG, or WebP image.' }, 400, request);
    }
    if (declaredMime && detectedMime !== declaredMime) {
      return buildJsonResponse({ error: 'Image content does not match the declared file type.' }, 400, request);
    }

    const assetId = generateOpaqueId('ast', 10);
    const now = Date.now();
    await coord.query(
      `INSERT INTO reward_assets (asset_id, mime_type, data_base64, size_bytes, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [assetId, detectedMime, encodeBytesToBase64(bytes), bytes.byteLength, now]
    );

    return buildJsonResponse({
      ok: true,
      assetId,
      mimeType: detectedMime,
      sizeBytes: bytes.byteLength,
      imageUrl: `/api/community/rewards/assets/${assetId}`
    }, 201, request);
  }

  // --------------------------------------------------------------------------
  // 2. PUBLIC AUCTIONS
  // --------------------------------------------------------------------------
  if (subPath === '/auctions' && method === 'GET') {
    const now = Date.now();
    await settleDueAuctions(cluster, now);
    const player = await authenticatePlayer(cluster, request);
    const filter = String(url.searchParams.get('status') || 'all').toLowerCase();

    let whereSql = `status IN ('active', 'scheduled', 'ended', 'paused')`;
    let orderSql = `CASE status WHEN 'active' THEN 1 WHEN 'paused' THEN 2 WHEN 'scheduled' THEN 3 ELSE 4 END, ends_at ASC`;

    if (filter === 'active') {
      whereSql = `status IN ('active', 'paused')`;
      orderSql = `ends_at ASC`;
    } else if (filter === 'upcoming') {
      whereSql = `status = 'scheduled'`;
      orderSql = `starts_at ASC`;
    } else if (filter === 'completed') {
      whereSql = `status = 'ended'`;
      orderSql = `settled_at DESC, ends_at DESC`;
    }

    const res = await coord.query(
      `SELECT * FROM auctions WHERE ${whereSql} ORDER BY ${orderSql} LIMIT 100`,
      []
    );
    const rows = res.rows || [];
    const maxBids = player
      ? await fetchPlayerMaxBids(coord, player.playerId, rows.map((r) => r.auction_id))
      : new Map();
    const unreadNotifications = player ? await getUnreadNotificationCount(coord, player.playerId) : 0;

    return buildJsonResponse({
      serverTime: now,
      auctions: rows.map((r) => formatAuctionRow(r, {
        viewerPlayerId: player ? player.playerId : null,
        playerMaxBid: maxBids.get(r.auction_id) || 0,
        now
      })),
      player: player ? {
        playerId: player.playerId,
        displayName: player.displayName,
        ...formatBalanceSummary(player)
      } : null,
      unreadNotifications
    }, 200, request);
  }

  if (subPath === '/auctions/mine' && method === 'GET') {
    const now = Date.now();
    await settleDueAuctions(cluster, now);
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Player identity required to view your bids and wins.' }, 401, request);
    }

    const [bidsRes, wonRes, resvRes, unreadNotifications] = await Promise.all([
      coord.query(
        `SELECT b.*, a.title AS auction_title, a.monetary_value, a.status AS auction_status,
                a.current_bid, a.current_winner_id, a.ends_at, a.image_url
         FROM auction_bids b
         JOIN auctions a ON a.auction_id = b.auction_id
         WHERE b.player_id = ?
         ORDER BY b.created_at DESC
         LIMIT 100`,
        [player.playerId]
      ),
      coord.query(
        `SELECT * FROM auctions
         WHERE current_winner_id = ? AND status = 'ended'
         ORDER BY settled_at DESC, ends_at DESC
         LIMIT 50`,
        [player.playerId]
      ),
      coord.query(
        `SELECT r.*, a.title AS auction_title, a.ends_at
         FROM point_reservations r
         JOIN auctions a ON a.auction_id = r.auction_id
         WHERE r.player_id = ? AND r.status = 'active'
         ORDER BY r.created_at DESC`,
        [player.playerId]
      ),
      getUnreadNotificationCount(coord, player.playerId)
    ]);

    return buildJsonResponse({
      serverTime: now,
      player: {
        playerId: player.playerId,
        displayName: player.displayName,
        ...formatBalanceSummary(player)
      },
      unreadNotifications,
      bids: (bidsRes.rows || []).map((b) => ({
        bidId: b.bid_id,
        auctionId: b.auction_id,
        auctionTitle: b.auction_title,
        monetaryValue: b.monetary_value,
        imageUrl: b.image_url || '',
        auctionStatus: b.auction_status,
        currentBid: Number(b.current_bid || 0),
        isWinning: b.current_winner_id === player.playerId && b.auction_status !== 'ended' && b.auction_status !== 'cancelled',
        amount: Number(b.amount || 0),
        status: b.status,
        endsAt: Number(b.ends_at || 0),
        createdAt: Number(b.created_at || 0)
      })),
      wins: (wonRes.rows || []).map((a) => formatAuctionRow(a, {
        viewerPlayerId: player.playerId,
        playerMaxBid: Number(a.current_bid || 0),
        now
      })),
      reservations: (resvRes.rows || []).map((r) => ({
        reservationId: r.reservation_id,
        auctionId: r.auction_id,
        auctionTitle: r.auction_title,
        amount: Number(r.amount || 0),
        endsAt: Number(r.ends_at || 0),
        createdAt: Number(r.created_at || 0)
      }))
    }, 200, request);
  }

  const auctionDetailMatch = subPath.match(/^\/auctions\/(auc_[a-zA-Z0-9_-]+)$/);
  if (auctionDetailMatch && method === 'GET') {
    const auctionId = auctionDetailMatch[1];
    const now = Date.now();
    await settleDueAuctions(cluster, now);
    const player = await authenticatePlayer(cluster, request);

    const aRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
    const auction = aRes.rows && aRes.rows[0];
    if (!auction || auction.status === 'draft') {
      return buildJsonResponse({ error: 'Auction not found.' }, 404, request);
    }

    const bidsRes = await coord.query(
      `SELECT bid_id, auction_id, player_id, player_name, amount, status, created_at
       FROM auction_bids
       WHERE auction_id = ?
       ORDER BY amount DESC, created_at DESC
       LIMIT 60`,
      [auctionId]
    );
    const bids = bidsRes.rows || [];
    const maxBids = player ? await fetchPlayerMaxBids(coord, player.playerId, [auctionId]) : new Map();

    return buildJsonResponse({
      serverTime: now,
      auction: formatAuctionRow(auction, {
        viewerPlayerId: player ? player.playerId : null,
        playerMaxBid: maxBids.get(auctionId) || 0,
        now
      }),
      bids: bids.map((b) => ({
        bidId: b.bid_id,
        playerName: b.player_name,
        amount: Number(b.amount || 0),
        status: b.status,
        isMine: Boolean(player && b.player_id === player.playerId),
        createdAt: Number(b.created_at || 0)
      })),
      player: player ? {
        playerId: player.playerId,
        displayName: player.displayName,
        ...formatBalanceSummary(player)
      } : null
    }, 200, request);
  }

  const auctionBidMatch = subPath.match(/^\/auctions\/(auc_[a-zA-Z0-9_-]+)\/bid$/);
  if (auctionBidMatch && method === 'POST') {
    const auctionId = auctionBidMatch[1];
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Please create or load your community profile before placing a bid.', code: 'PLAYER_UNAUTHORIZED' }, 401, request);
    }

    const ipHash = await sha256Hex(getClientIp(request));
    const allowedIp = await checkRateLimit(coord, `bid:${player.playerId}:${ipHash}`, 30, 60 * 1000);
    if (!allowedIp) {
      return buildJsonResponse({ error: 'Too many bid attempts. Please wait a moment and try again.' }, 429, request);
    }

    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }

    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000000) {
      return buildJsonResponse({ error: 'Bid amount must be a positive whole number of points.' }, 400, request);
    }
    const idempotencyKey = sanitizeIdempotencyKey(request, body);
    const now = Date.now();

    // Ensure any expired auctions are settled first
    await settleDueAuctions(cluster, now);

    let txResult;
    try {
      txResult = await coord.withTransaction(async (tx) => {
        if (idempotencyKey) {
          const dupRes = await tx.query(
            `SELECT * FROM auction_bids WHERE auction_id = ? AND player_id = ? AND idempotency_key = ?`,
            [auctionId, player.playerId, idempotencyKey]
          );
          if (dupRes.rows && dupRes.rows[0]) {
            const dupBid = dupRes.rows[0];
            const aucRes = await tx.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
            const pRes = await tx.query('SELECT total_points, reserved_points FROM player_directory WHERE player_id = ?', [player.playerId]);
            return {
              replayed: true,
              bid: dupBid,
              auction: aucRes.rows && aucRes.rows[0],
              balance: formatBalanceSummary(pRes.rows && pRes.rows[0]),
              extended: false,
              affectedPlayers: []
            };
          }
        }

        const aucRes = await tx.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
        const auction = aucRes.rows && aucRes.rows[0];
        if (!auction || auction.status === 'draft') {
          throw httpError('Auction not found.', 404, 'NOT_FOUND');
        }

        let status = String(auction.status || '');
        const startsAt = Number(auction.starts_at || 0);
        const endsAt = Number(auction.ends_at || 0);

        if (status === 'scheduled' && startsAt <= now && endsAt > now) {
          await tx.query(
            `UPDATE auctions SET status = 'active', updated_at = ? WHERE auction_id = ?`,
            [now, auctionId]
          );
          status = 'active';
        }
        if (status === 'paused') {
          throw httpError('This auction is currently paused by an administrator.', 409, 'AUCTION_PAUSED');
        }
        if (status === 'cancelled') {
          throw httpError('This auction has been cancelled.', 409, 'AUCTION_CANCELLED');
        }
        if (status === 'ended' || endsAt <= now) {
          throw httpError('This auction has already ended.', 409, 'AUCTION_ENDED');
        }
        if (status !== 'active' || startsAt > now) {
          throw httpError('This auction has not started yet.', 409, 'AUCTION_NOT_STARTED');
        }

        if (auction.current_winner_id && auction.current_winner_id === player.playerId) {
          throw httpError('You already hold the highest bid on this auction.', 409, 'SELF_OUTBID');
        }

        const minBid = computeNextMinBid(auction);
        if (amount < minBid) {
          throw httpError(
            `Your bid must be at least ${minBid} points.`,
            409,
            'BID_TOO_LOW',
            { nextMinBid: minBid }
          );
        }

        const pRes = await tx.query(
          'SELECT player_id, display_name, total_points, reserved_points FROM player_directory WHERE player_id = ?',
          [player.playerId]
        );
        const bidderRow = pRes.rows && pRes.rows[0];
        if (!bidderRow) {
          throw httpError('Player account not found.', 404, 'PLAYER_NOT_FOUND');
        }
        const availBefore = Number(bidderRow.total_points || 0) - Math.max(0, Number(bidderRow.reserved_points || 0));
        if (availBefore < amount) {
          throw httpError(
            `Insufficient available points. You have ${Math.max(0, availBefore)} available points.`,
            409,
            'INSUFFICIENT_POINTS',
            { availablePoints: Math.max(0, availBefore) }
          );
        }

        const affectedPlayers = new Set([player.playerId]);

        // Outbid previous highest bidder: 55% of bid points permanently forfeited, 45% released back to available balance
        const prevResQuery = await tx.query(
          `SELECT * FROM point_reservations WHERE auction_id = ? AND status = 'active'`,
          [auctionId]
        );
        for (const prevRes of prevResQuery.rows || []) {
          const prevAmt = Number(prevRes.amount || 0);
          const prevPlayerId = prevRes.player_id;
          const forfeitAmt = Math.min(prevAmt, Math.max(0, Math.round(prevAmt * 0.55)));
          const releasedAmt = Math.max(0, prevAmt - forfeitAmt);
          affectedPlayers.add(prevPlayerId);

          await tx.query(
            `UPDATE point_reservations SET status = 'released', updated_at = ? WHERE reservation_id = ? AND status = 'active'`,
            [now, prevRes.reservation_id]
          );
          await tx.query(
            `UPDATE player_directory
             SET total_points = MAX(0, total_points - ?),
                 reserved_points = MAX(0, reserved_points - ?),
                 updated_at = ?
             WHERE player_id = ?`,
            [forfeitAmt, prevAmt, now, prevPlayerId]
          );
          await tx.query(
            `UPDATE auction_bids SET status = 'outbid' WHERE bid_id = ?`,
            [prevRes.bid_id]
          );
          const prevBalRes = await tx.query(
            'SELECT total_points, reserved_points FROM player_directory WHERE player_id = ?',
            [prevPlayerId]
          );
          const prevBal = (prevBalRes.rows && prevBalRes.rows[0]) || { total_points: 0, reserved_points: 0 };

          await tx.query(
            `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
             VALUES (?, ?, 'outbid_penalty', ?, ?, ?, 'auction', ?, ?, ?)`,
            [
              generateOpaqueId('ptx', 10),
              prevPlayerId,
              -forfeitAmt,
              Number(prevBal.total_points || 0),
              Math.max(0, Number(prevBal.reserved_points || 0)),
              auctionId,
              `Outbid on ${auction.title}: ${forfeitAmt} pts lost (55%), ${releasedAmt} pts released (45%)`,
              now
            ]
          );
          await tx.query(
            `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
             VALUES (?, ?, 'outbid', ?, ?, 'auction', ?, 0, ?)`,
            [
              generateOpaqueId('ntf', 10),
              prevPlayerId,
              'You have been outbid',
              `Someone bid ${amount} points on "${auction.title}". ${forfeitAmt} points (55%) were forfeited as the outbid penalty and ${releasedAmt} points (45%) were released back to your available balance.`,
              auctionId,
              now
            ]
          );
        }

        // Atomic conditional reserve for new highest bidder
        const reserveUpdate = await tx.query(
          `UPDATE player_directory
           SET reserved_points = reserved_points + ?, updated_at = ?
           WHERE player_id = ? AND (total_points - reserved_points) >= ?`,
          [amount, now, player.playerId, amount]
        );
        if (!reserveUpdate || Number(reserveUpdate.rowsAffected || 0) !== 1) {
          throw httpError('Insufficient available points to place this bid.', 409, 'INSUFFICIENT_POINTS');
        }

        const bidId = generateOpaqueId('bid', 10);
        await tx.query(
          `INSERT INTO auction_bids (bid_id, auction_id, player_id, player_name, amount, status, idempotency_key, created_at)
           VALUES (?, ?, ?, ?, ?, 'winning', ?, ?)`,
          [bidId, auctionId, player.playerId, bidderRow.display_name, amount, idempotencyKey, now]
        );

        await tx.query(
          `INSERT INTO point_reservations (reservation_id, player_id, auction_id, bid_id, amount, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
          [generateOpaqueId('rsv', 10), player.playerId, auctionId, bidId, amount, now, now]
        );

        const newBalRes = await tx.query(
          'SELECT total_points, reserved_points FROM player_directory WHERE player_id = ?',
          [player.playerId]
        );
        const newBalRow = (newBalRes.rows && newBalRes.rows[0]) || { total_points: 0, reserved_points: 0 };

        await tx.query(
          `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
           VALUES (?, ?, 'bid_reserve', ?, ?, ?, 'auction', ?, ?, ?)`,
          [
            generateOpaqueId('ptx', 10),
            player.playerId,
            -amount,
            Number(newBalRow.total_points || 0),
            Math.max(0, Number(newBalRow.reserved_points || 0)),
            auctionId,
            `Bid reserved on ${auction.title}`,
            now
          ]
        );

        // Anti-sniping extension
        const windowSec = Math.max(0, Number(auction.anti_snipe_window_sec || 0));
        const extendSec = Math.max(0, Number(auction.anti_snipe_extend_sec || 0));
        let newEndsAt = endsAt;
        let extended = false;
        if (windowSec > 0 && extendSec > 0 && (endsAt - now) <= windowSec * 1000) {
          const candidateEnd = now + extendSec * 1000;
          if (candidateEnd > endsAt) {
            newEndsAt = candidateEnd;
            extended = true;
          }
        }

        const uniqRes = await tx.query(
          'SELECT COUNT(DISTINCT player_id) AS cnt FROM auction_bids WHERE auction_id = ?',
          [auctionId]
        );
        const uniqueBidders = Number(uniqRes.rows && uniqRes.rows[0] ? uniqRes.rows[0].cnt : 1);

        await tx.query(
          `UPDATE auctions
           SET current_bid = ?,
               current_winner_id = ?,
               current_winner_name = ?,
               bid_count = bid_count + 1,
               unique_bidders = ?,
               ends_at = ?,
               status = 'active',
               updated_at = ?
           WHERE auction_id = ?`,
          [amount, player.playerId, bidderRow.display_name, uniqueBidders, newEndsAt, now, auctionId]
        );

        const updatedAucRes = await tx.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
        return {
          replayed: false,
          bid: {
            bid_id: bidId,
            auction_id: auctionId,
            player_id: player.playerId,
            player_name: bidderRow.display_name,
            amount,
            status: 'winning',
            created_at: now
          },
          auction: updatedAucRes.rows && updatedAucRes.rows[0],
          balance: formatBalanceSummary(newBalRow),
          extended,
          affectedPlayers: [...affectedPlayers]
        };
      });
    } catch (err) {
      if (err && err.status) {
        return buildJsonResponse({ error: err.message, code: err.code, ...(err.extra || {}) }, err.status, request);
      }
      if (err && err.isConstraint) {
        return buildJsonResponse({ error: 'Conflicting bid received. Please refresh and try again.', code: 'BID_CONFLICT' }, 409, request);
      }
      throw err;
    }

    if (txResult.affectedPlayers && txResult.affectedPlayers.length > 0) {
      await Promise.allSettled(txResult.affectedPlayers.map((pid) => syncPlayerBalanceToShard(cluster, pid)));
    }

    return buildJsonResponse({
      ok: true,
      replayed: Boolean(txResult.replayed),
      extended: Boolean(txResult.extended),
      serverTime: now,
      bid: {
        bidId: txResult.bid.bid_id,
        auctionId,
        amount: Number(txResult.bid.amount || 0),
        status: txResult.bid.status,
        createdAt: Number(txResult.bid.created_at || now)
      },
      auction: formatAuctionRow(txResult.auction, {
        viewerPlayerId: player.playerId,
        playerMaxBid: Number(txResult.bid.amount || 0),
        now
      }),
      balance: txResult.balance
    }, txResult.replayed ? 200 : 201, request);
  }

  // --------------------------------------------------------------------------
  // 3. PUBLIC REWARDS STORE
  // --------------------------------------------------------------------------
  if (subPath === '/store/items' && method === 'GET') {
    const player = await authenticatePlayer(cluster, request);
    const res = await coord.query(
      `SELECT * FROM store_items WHERE status = 'active' ORDER BY created_at DESC LIMIT 100`,
      []
    );
    const unreadNotifications = player ? await getUnreadNotificationCount(coord, player.playerId) : 0;

    return buildJsonResponse({
      items: (res.rows || []).map(formatStoreItemRow),
      player: player ? {
        playerId: player.playerId,
        displayName: player.displayName,
        ...formatBalanceSummary(player)
      } : null,
      unreadNotifications
    }, 200, request);
  }

  if (subPath === '/store/redemptions/mine' && method === 'GET') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Player identity required to view your redemptions.' }, 401, request);
    }
    const [redRes, unreadNotifications] = await Promise.all([
      coord.query(
        `SELECT * FROM store_redemptions WHERE player_id = ? ORDER BY created_at DESC LIMIT 100`,
        [player.playerId]
      ),
      getUnreadNotificationCount(coord, player.playerId)
    ]);
    return buildJsonResponse({
      redemptions: (redRes.rows || []).map((r) => formatRedemptionRow(r, true)),
      player: {
        playerId: player.playerId,
        displayName: player.displayName,
        ...formatBalanceSummary(player)
      },
      unreadNotifications
    }, 200, request);
  }

  const redeemMatch = subPath.match(/^\/store\/items\/(sti_[a-zA-Z0-9_-]+)\/redeem$/);
  if (redeemMatch && method === 'POST') {
    const itemId = redeemMatch[1];
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Please create or load your community profile before redeeming rewards.', code: 'PLAYER_UNAUTHORIZED' }, 401, request);
    }

    const ipHash = await sha256Hex(getClientIp(request));
    const allowedIp = await checkRateLimit(coord, `redeem:${player.playerId}:${ipHash}`, 20, 60 * 1000);
    if (!allowedIp) {
      return buildJsonResponse({ error: 'Too many redemption attempts. Please wait a moment.' }, 429, request);
    }

    const body = await readJsonBody(request);
    if (body === null) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const idempotencyKey = sanitizeIdempotencyKey(request, body);
    const now = Date.now();

    let txResult;
    try {
      txResult = await coord.withTransaction(async (tx) => {
        if (idempotencyKey) {
          const dupRes = await tx.query(
            `SELECT * FROM store_redemptions WHERE item_id = ? AND player_id = ? AND idempotency_key = ?`,
            [itemId, player.playerId, idempotencyKey]
          );
          if (dupRes.rows && dupRes.rows[0]) {
            const pRes = await tx.query('SELECT total_points, reserved_points FROM player_directory WHERE player_id = ?', [player.playerId]);
            return {
              replayed: true,
              redemption: dupRes.rows[0],
              balance: formatBalanceSummary(pRes.rows && pRes.rows[0])
            };
          }
        }

        const itemRes = await tx.query('SELECT * FROM store_items WHERE item_id = ?', [itemId]);
        const item = itemRes.rows && itemRes.rows[0];
        if (!item || item.status !== 'active') {
          throw httpError('This reward is currently unavailable.', 404, 'ITEM_UNAVAILABLE');
        }

        const pointPrice = Number(item.point_price || 0);
        if (pointPrice < 1) {
          throw httpError('Invalid reward pricing.', 409, 'INVALID_PRICE');
        }

        if (item.stock_quantity !== null && item.stock_quantity !== undefined) {
          const stockUpdate = await tx.query(
            `UPDATE store_items
             SET stock_quantity = stock_quantity - 1, redeemed_count = redeemed_count + 1, updated_at = ?
             WHERE item_id = ? AND status = 'active' AND stock_quantity > 0`,
            [now, itemId]
          );
          if (!stockUpdate || Number(stockUpdate.rowsAffected || 0) !== 1) {
            throw httpError('This reward is currently out of stock.', 409, 'OUT_OF_STOCK');
          }
        } else {
          await tx.query(
            `UPDATE store_items SET redeemed_count = redeemed_count + 1, updated_at = ? WHERE item_id = ? AND status = 'active'`,
            [now, itemId]
          );
        }

        const debitUpdate = await tx.query(
          `UPDATE player_directory
           SET total_points = total_points - ?, updated_at = ?
           WHERE player_id = ? AND (total_points - reserved_points) >= ?`,
          [pointPrice, now, player.playerId, pointPrice]
        );
        if (!debitUpdate || Number(debitUpdate.rowsAffected || 0) !== 1) {
          throw httpError(
            `Insufficient available points. This reward costs ${pointPrice} points.`,
            409,
            'INSUFFICIENT_POINTS'
          );
        }

        const balRes = await tx.query(
          'SELECT display_name, total_points, reserved_points FROM player_directory WHERE player_id = ?',
          [player.playerId]
        );
        const balRow = (balRes.rows && balRes.rows[0]) || { display_name: player.displayName, total_points: 0, reserved_points: 0 };

        const redemptionId = generateOpaqueId('rdm', 10);
        await tx.query(
          `INSERT INTO store_redemptions (redemption_id, item_id, item_title, monetary_value, player_id, player_name, points_paid, delivery_status, delivered_at, delivery_note, idempotency_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, '', ?, ?, ?)`,
          [redemptionId, itemId, item.title, item.monetary_value, player.playerId, balRow.display_name, pointPrice, idempotencyKey, now, now]
        );

        await tx.query(
          `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
           VALUES (?, ?, 'store_redemption', ?, ?, ?, 'store', ?, ?, ?)`,
          [
            generateOpaqueId('ptx', 10),
            player.playerId,
            -pointPrice,
            Number(balRow.total_points || 0),
            Math.max(0, Number(balRow.reserved_points || 0)),
            redemptionId,
            `Redeemed reward: ${item.title}`,
            now
          ]
        );

        await tx.query(
          `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
           VALUES (?, ?, 'store_redeemed', ?, ?, 'store', ?, 0, ?)`,
          [
            generateOpaqueId('ntf', 10),
            player.playerId,
            'Reward redeemed',
            `You redeemed "${item.title}" (${item.monetary_value}) for ${pointPrice} points. Delivery is pending.`,
            redemptionId,
            now
          ]
        );

        const rdmRes = await tx.query('SELECT * FROM store_redemptions WHERE redemption_id = ?', [redemptionId]);
        return {
          replayed: false,
          redemption: rdmRes.rows && rdmRes.rows[0],
          balance: formatBalanceSummary(balRow)
        };
      });
    } catch (err) {
      if (err && err.status) {
        return buildJsonResponse({ error: err.message, code: err.code }, err.status, request);
      }
      if (err && err.isConstraint) {
        return buildJsonResponse({ error: 'Duplicate redemption blocked.', code: 'REDEMPTION_CONFLICT' }, 409, request);
      }
      throw err;
    }

    await syncPlayerBalanceToShard(cluster, player.playerId);

    return buildJsonResponse({
      ok: true,
      replayed: Boolean(txResult.replayed),
      redemption: formatRedemptionRow(txResult.redemption, true),
      balance: txResult.balance
    }, txResult.replayed ? 200 : 201, request);
  }

  // --------------------------------------------------------------------------
  // 4. NOTIFICATIONS & POINT TRANSACTION LEDGER
  // --------------------------------------------------------------------------
  if (subPath === '/rewards/transactions' && method === 'GET') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Player identity required to view transaction history.' }, 401, request);
    }
    const [txRes, resvRes] = await Promise.all([
      coord.query(
        `SELECT * FROM point_transactions WHERE player_id = ? ORDER BY created_at DESC LIMIT 100`,
        [player.playerId]
      ),
      coord.query(
        `SELECT r.*, a.title AS auction_title, a.ends_at
         FROM point_reservations r
         JOIN auctions a ON a.auction_id = r.auction_id
         WHERE r.player_id = ? AND r.status = 'active'
         ORDER BY r.created_at DESC`,
        [player.playerId]
      )
    ]);

    return buildJsonResponse({
      balance: formatBalanceSummary(player),
      transactions: (txRes.rows || []).map((t) => ({
        txId: t.tx_id,
        txType: t.tx_type,
        amount: Number(t.amount || 0),
        balanceAfter: Number(t.balance_after || 0),
        reservedAfter: Number(t.reserved_after || 0),
        refType: t.ref_type,
        refId: t.ref_id,
        note: t.note || '',
        createdAt: Number(t.created_at || 0)
      })),
      activeReservations: (resvRes.rows || []).map((r) => ({
        reservationId: r.reservation_id,
        auctionId: r.auction_id,
        auctionTitle: r.auction_title,
        amount: Number(r.amount || 0),
        endsAt: Number(r.ends_at || 0),
        createdAt: Number(r.created_at || 0)
      }))
    }, 200, request);
  }

  if (subPath === '/notifications' && method === 'GET') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Player identity required.' }, 401, request);
    }
    const [listRes, unreadCount] = await Promise.all([
      coord.query(
        `SELECT * FROM user_notifications WHERE player_id = ? ORDER BY created_at DESC LIMIT 60`,
        [player.playerId]
      ),
      getUnreadNotificationCount(coord, player.playerId)
    ]);
    return buildJsonResponse({
      unreadCount,
      notifications: (listRes.rows || []).map((n) => ({
        notificationId: n.notification_id,
        kind: n.kind,
        title: n.title,
        message: n.message,
        refType: n.ref_type || null,
        refId: n.ref_id || null,
        isRead: Boolean(n.is_read),
        createdAt: Number(n.created_at || 0)
      }))
    }, 200, request);
  }

  if (subPath === '/notifications/read' && method === 'POST') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Player identity required.' }, 401, request);
    }
    const body = await readJsonBody(request);
    const ids = body && Array.isArray(body.notificationIds)
      ? body.notificationIds.map((x) => String(x || '').trim()).filter((x) => /^ntf_[0-9a-f]+$/i.test(x)).slice(0, 100)
      : [];
    if (ids.length > 0) {
      const ph = ids.map(() => '?').join(',');
      await coord.query(
        `UPDATE user_notifications SET is_read = 1 WHERE player_id = ? AND notification_id IN (${ph})`,
        [player.playerId, ...ids]
      );
    } else {
      await coord.query(
        `UPDATE user_notifications SET is_read = 1 WHERE player_id = ? AND is_read = 0`,
        [player.playerId]
      );
    }
    const unreadCount = await getUnreadNotificationCount(coord, player.playerId);
    return buildJsonResponse({ ok: true, unreadCount }, 200, request);
  }

  // --------------------------------------------------------------------------
  // 5. ADMIN AUCTION & REWARDS MANAGEMENT
  // --------------------------------------------------------------------------
  if (subPath === '/admin/rewards/summary' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    await settleDueAuctions(cluster, Date.now());
    const [aucRes, storeRes, pendingAucDel, pendingStoreDel, rsvRes] = await Promise.all([
      coord.query(
        `SELECT status, COUNT(*) AS cnt FROM auctions GROUP BY status`,
        []
      ),
      coord.query(
        `SELECT COUNT(*) AS total_items, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_items FROM store_items`,
        []
      ),
      coord.query(
        `SELECT COUNT(*) AS cnt FROM auctions WHERE status = 'ended' AND current_winner_id IS NOT NULL AND delivery_status != 'delivered'`,
        []
      ),
      coord.query(
        `SELECT COUNT(*) AS cnt FROM store_redemptions WHERE delivery_status != 'delivered'`,
        []
      ),
      coord.query(
        `SELECT COALESCE(SUM(amount), 0) AS total_reserved FROM point_reservations WHERE status = 'active'`,
        []
      )
    ]);

    const statusCounts = { draft: 0, scheduled: 0, active: 0, paused: 0, ended: 0, cancelled: 0 };
    for (const r of aucRes.rows || []) {
      if (r.status in statusCounts) statusCounts[r.status] = Number(r.cnt || 0);
    }
    const storeRow = (storeRes.rows && storeRes.rows[0]) || {};
    return buildJsonResponse({
      auctions: statusCounts,
      pendingAuctionDeliveries: Number(pendingAucDel.rows && pendingAucDel.rows[0] ? pendingAucDel.rows[0].cnt : 0),
      storeItemsTotal: Number(storeRow.total_items || 0),
      storeItemsActive: Number(storeRow.active_items || 0),
      pendingStoreDeliveries: Number(pendingStoreDel.rows && pendingStoreDel.rows[0] ? pendingStoreDel.rows[0].cnt : 0),
      totalReservedPoints: Number(rsvRes.rows && rsvRes.rows[0] ? rsvRes.rows[0].total_reserved : 0)
    }, 200, request);
  }

  if (subPath === '/admin/auctions' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const now = Date.now();
    await settleDueAuctions(cluster, now);
    const res = await coord.query('SELECT * FROM auctions ORDER BY created_at DESC LIMIT 200', []);
    return buildJsonResponse({
      serverTime: now,
      auctions: (res.rows || []).map((r) => formatAuctionRow(r, { isAdmin: true, now }))
    }, 200, request);
  }

  if (subPath === '/admin/auctions' && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const validated = validateAuctionInput(body);
    if (validated.error) {
      return buildJsonResponse({ error: validated.error }, 400, request);
    }

    const now = Date.now();
    const shouldPublish = Boolean(body.publish);
    let status = 'draft';
    if (shouldPublish) {
      if (validated.endsAt <= now) {
        return buildJsonResponse({ error: 'Cannot publish an auction whose end time is already in the past.' }, 400, request);
      }
      status = validated.startsAt <= now ? 'active' : 'scheduled';
    }

    const auctionId = generateOpaqueId('auc', 10);
    await coord.query(
      `INSERT INTO auctions (
        auction_id, title, description, image_url, asset_id, monetary_value,
        starting_bid, min_increment, current_bid, current_winner_id, current_winner_name,
        bid_count, unique_bidders, starts_at, ends_at, original_ends_at,
        anti_snipe_window_sec, anti_snipe_extend_sec, status, delivery_status,
        delivered_at, delivery_note, settled_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, 0, 0, ?, ?, ?, ?, ?, ?, 'pending', NULL, '', NULL, ?, ?)`,
      [
        auctionId,
        validated.title,
        validated.description,
        validated.imageUrl,
        validated.assetId,
        validated.monetaryValue,
        validated.startingBid,
        validated.minIncrement,
        validated.startsAt,
        validated.endsAt,
        validated.endsAt,
        validated.antiSnipeWindowSec,
        validated.antiSnipeExtendSec,
        status,
        now,
        now
      ]
    );

    const createdRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
    return buildJsonResponse({
      ok: true,
      auction: formatAuctionRow(createdRes.rows[0], { isAdmin: true, now })
    }, 201, request);
  }

  const adminAuctionMatch = subPath.match(/^\/admin\/auctions\/(auc_[a-zA-Z0-9_-]+)(\/(?:action|deliver|bids))?$/);
  if (adminAuctionMatch) {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const auctionId = adminAuctionMatch[1];
    const subAction = adminAuctionMatch[2] || '';
    const now = Date.now();

    if (!subAction && method === 'PUT') {
      const body = await readJsonBody(request);
      if (!body) {
        return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
      }
      const existingRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
      const existing = existingRes.rows && existingRes.rows[0];
      if (!existing) {
        return buildJsonResponse({ error: 'Auction not found.' }, 404, request);
      }
      if (existing.status === 'ended' || existing.status === 'cancelled') {
        return buildJsonResponse({ error: `Cannot edit an auction that is already ${existing.status}.` }, 409, request);
      }

      const validated = validateAuctionInput(body, existing);
      if (validated.error) {
        return buildJsonResponse({ error: validated.error }, 400, request);
      }
      const hasBids = Number(existing.bid_count || 0) > 0;
      const finalStartingBid = hasBids ? Number(existing.starting_bid) : validated.startingBid;
      const finalStartsAt = hasBids ? Number(existing.starts_at) : validated.startsAt;
      if (hasBids && validated.endsAt <= now) {
        return buildJsonResponse({ error: 'Updated end time must be in the future.' }, 400, request);
      }

      await coord.query(
        `UPDATE auctions
         SET title = ?, description = ?, image_url = ?, asset_id = ?, monetary_value = ?,
             starting_bid = ?, min_increment = ?, starts_at = ?, ends_at = ?,
             anti_snipe_window_sec = ?, anti_snipe_extend_sec = ?, updated_at = ?
         WHERE auction_id = ?`,
        [
          validated.title,
          validated.description,
          validated.imageUrl,
          validated.assetId,
          validated.monetaryValue,
          finalStartingBid,
          validated.minIncrement,
          finalStartsAt,
          validated.endsAt,
          validated.antiSnipeWindowSec,
          validated.antiSnipeExtendSec,
          now,
          auctionId
        ]
      );

      const updatedRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
      return buildJsonResponse({
        ok: true,
        auction: formatAuctionRow(updatedRes.rows[0], { isAdmin: true, now })
      }, 200, request);
    }

    if (subAction === '/bids' && method === 'GET') {
      const aRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
      const auction = aRes.rows && aRes.rows[0];
      if (!auction) {
        return buildJsonResponse({ error: 'Auction not found.' }, 404, request);
      }
      const [bidsRes, resvRes] = await Promise.all([
        coord.query(
          `SELECT * FROM auction_bids WHERE auction_id = ? ORDER BY amount DESC, created_at DESC LIMIT 200`,
          [auctionId]
        ),
        coord.query(
          `SELECT * FROM point_reservations WHERE auction_id = ? ORDER BY created_at DESC LIMIT 100`,
          [auctionId]
        )
      ]);
      return buildJsonResponse({
        auction: formatAuctionRow(auction, { isAdmin: true, now }),
        bids: (bidsRes.rows || []).map((b) => ({
          bidId: b.bid_id,
          playerId: b.player_id,
          playerName: b.player_name,
          amount: Number(b.amount || 0),
          status: b.status,
          createdAt: Number(b.created_at || 0)
        })),
        reservations: (resvRes.rows || []).map((r) => ({
          reservationId: r.reservation_id,
          playerId: r.player_id,
          bidId: r.bid_id,
          amount: Number(r.amount || 0),
          status: r.status,
          updatedAt: Number(r.updated_at || 0)
        }))
      }, 200, request);
    }

    if (subAction === '/action' && method === 'POST') {
      const body = await readJsonBody(request);
      if (!body) {
        return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
      }
      const action = String(body.action || '').toLowerCase();

      if (action === 'publish') {
        const aRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
        const auction = aRes.rows && aRes.rows[0];
        if (!auction) return buildJsonResponse({ error: 'Auction not found.' }, 404, request);
        if (!['draft', 'paused'].includes(auction.status)) {
          return buildJsonResponse({ error: `Cannot publish an auction with status "${auction.status}".` }, 409, request);
        }
        if (Number(auction.ends_at) <= now) {
          return buildJsonResponse({ error: 'Auction end time has passed. Edit the end time before publishing.' }, 400, request);
        }
        const nextStatus = Number(auction.starts_at) <= now ? 'active' : 'scheduled';
        await coord.query('UPDATE auctions SET status = ?, updated_at = ? WHERE auction_id = ?', [nextStatus, now, auctionId]);
        const updatedRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
        return buildJsonResponse({ ok: true, auction: formatAuctionRow(updatedRes.rows[0], { isAdmin: true, now }) }, 200, request);
      }

      if (action === 'pause') {
        const res = await coord.query(
          `UPDATE auctions SET status = 'paused', updated_at = ? WHERE auction_id = ? AND status IN ('active', 'scheduled')`,
          [now, auctionId]
        );
        if (!res || Number(res.rowsAffected || 0) === 0) {
          return buildJsonResponse({ error: 'Only active or scheduled auctions can be paused.' }, 409, request);
        }
        const updatedRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
        return buildJsonResponse({ ok: true, auction: formatAuctionRow(updatedRes.rows[0], { isAdmin: true, now }) }, 200, request);
      }

      if (action === 'resume') {
        const aRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
        const auction = aRes.rows && aRes.rows[0];
        if (!auction || auction.status !== 'paused') {
          return buildJsonResponse({ error: 'Only paused auctions can be resumed.' }, 409, request);
        }
        if (Number(auction.ends_at) <= now) {
          return buildJsonResponse({ error: 'Auction end time has passed. Close it or extend the end time first.' }, 400, request);
        }
        const nextStatus = Number(auction.starts_at) <= now ? 'active' : 'scheduled';
        await coord.query('UPDATE auctions SET status = ?, updated_at = ? WHERE auction_id = ?', [nextStatus, now, auctionId]);
        const updatedRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
        return buildJsonResponse({ ok: true, auction: formatAuctionRow(updatedRes.rows[0], { isAdmin: true, now }) }, 200, request);
      }

      if (action === 'close') {
        const closeRes = await coord.withTransaction((tx) => settleAuctionInsideTx(tx, auctionId, now, true));
        if (!closeRes.settled) {
          return buildJsonResponse({ error: 'Auction cannot be closed right now or is already closed.' }, 409, request);
        }
        await Promise.allSettled((closeRes.affectedPlayers || []).map((pid) => syncPlayerBalanceToShard(cluster, pid)));
        return buildJsonResponse({ ok: true, auction: formatAuctionRow(closeRes.auction, { isAdmin: true, now }) }, 200, request);
      }

      if (action === 'cancel') {
        const reason = sanitizeClean(body.reason || '', 240);
        try {
          const cancelRes = await coord.withTransaction((tx) => cancelAuctionInsideTx(tx, auctionId, now, reason));
          await Promise.allSettled((cancelRes.affectedPlayers || []).map((pid) => syncPlayerBalanceToShard(cluster, pid)));
          return buildJsonResponse({ ok: true, auction: formatAuctionRow(cancelRes.auction, { isAdmin: true, now }) }, 200, request);
        } catch (err) {
          if (err && err.status) {
            return buildJsonResponse({ error: err.message, code: err.code }, err.status, request);
          }
          throw err;
        }
      }

      return buildJsonResponse({ error: 'Unknown auction action.' }, 400, request);
    }

    if (subAction === '/deliver' && method === 'POST') {
      const body = await readJsonBody(request);
      if (body === null) {
        return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
      }
      const deliveryNote = sanitizeMultiline(body.deliveryNote || '', 1000);
      const aRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
      const auction = aRes.rows && aRes.rows[0];
      if (!auction) return buildJsonResponse({ error: 'Auction not found.' }, 404, request);
      if (auction.status !== 'ended' || !auction.current_winner_id) {
        return buildJsonResponse({ error: 'Only completed auctions with a winner can be marked as delivered.' }, 409, request);
      }

      await coord.query(
        `UPDATE auctions
         SET delivery_status = 'delivered', delivered_at = ?, delivery_note = ?, updated_at = ?
         WHERE auction_id = ?`,
        [now, deliveryNote, now, auctionId]
      );
      if (auction.delivery_status !== 'delivered') {
        await coord.query(
          `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
           VALUES (?, ?, 'reward_delivered', ?, ?, 'auction', ?, 0, ?)`,
          [
            generateOpaqueId('ntf', 10),
            auction.current_winner_id,
            'Your auction reward was delivered',
            `Your "${auction.title}" (${auction.monetary_value}) reward has been marked as delivered. Open My Bids & Wins to view details.`,
            auctionId,
            now
          ]
        );
      }

      const updatedRes = await coord.query('SELECT * FROM auctions WHERE auction_id = ?', [auctionId]);
      return buildJsonResponse({
        ok: true,
        auction: formatAuctionRow(updatedRes.rows[0], { isAdmin: true, now })
      }, 200, request);
    }
  }

  // --------------------------------------------------------------------------
  // 6. ADMIN REWARDS STORE MANAGEMENT
  // --------------------------------------------------------------------------
  if (subPath === '/admin/store/items' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const res = await coord.query('SELECT * FROM store_items ORDER BY created_at DESC LIMIT 200', []);
    return buildJsonResponse({
      items: (res.rows || []).map(formatStoreItemRow)
    }, 200, request);
  }

  if (subPath === '/admin/store/items' && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const validated = validateStoreItemInput(body);
    if (validated.error) {
      return buildJsonResponse({ error: validated.error }, 400, request);
    }
    const itemId = generateOpaqueId('sti', 10);
    const now = Date.now();
    await coord.query(
      `INSERT INTO store_items (item_id, title, description, image_url, asset_id, monetary_value, point_price, stock_quantity, redeemed_count, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      [
        itemId,
        validated.title,
        validated.description,
        validated.imageUrl,
        validated.assetId,
        validated.monetaryValue,
        validated.pointPrice,
        validated.stockQuantity,
        validated.status,
        now,
        now
      ]
    );
    const createdRes = await coord.query('SELECT * FROM store_items WHERE item_id = ?', [itemId]);
    return buildJsonResponse({ ok: true, item: formatStoreItemRow(createdRes.rows[0]) }, 201, request);
  }

  const adminStoreItemMatch = subPath.match(/^\/admin\/store\/items\/(sti_[a-zA-Z0-9_-]+)(\/status)?$/);
  if (adminStoreItemMatch) {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const itemId = adminStoreItemMatch[1];
    const subAction = adminStoreItemMatch[2] || '';
    const now = Date.now();

    const existingRes = await coord.query('SELECT * FROM store_items WHERE item_id = ?', [itemId]);
    const existing = existingRes.rows && existingRes.rows[0];
    if (!existing) {
      return buildJsonResponse({ error: 'Store item not found.' }, 404, request);
    }

    if (!subAction && method === 'PUT') {
      const body = await readJsonBody(request);
      if (!body) return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
      const validated = validateStoreItemInput(body, existing);
      if (validated.error) return buildJsonResponse({ error: validated.error }, 400, request);

      await coord.query(
        `UPDATE store_items
         SET title = ?, description = ?, image_url = ?, asset_id = ?, monetary_value = ?,
             point_price = ?, stock_quantity = ?, status = ?, updated_at = ?
         WHERE item_id = ?`,
        [
          validated.title,
          validated.description,
          validated.imageUrl,
          validated.assetId,
          validated.monetaryValue,
          validated.pointPrice,
          validated.stockQuantity,
          validated.status,
          now,
          itemId
        ]
      );
      const updatedRes = await coord.query('SELECT * FROM store_items WHERE item_id = ?', [itemId]);
      return buildJsonResponse({ ok: true, item: formatStoreItemRow(updatedRes.rows[0]) }, 200, request);
    }

    if (subAction === '/status' && method === 'POST') {
      const body = await readJsonBody(request);
      const nextStatus = body ? String(body.status || '').toLowerCase() : '';
      if (!['draft', 'active', 'paused', 'archived'].includes(nextStatus)) {
        return buildJsonResponse({ error: 'Status must be draft, active, paused, or archived.' }, 400, request);
      }
      await coord.query('UPDATE store_items SET status = ?, updated_at = ? WHERE item_id = ?', [nextStatus, now, itemId]);
      const updatedRes = await coord.query('SELECT * FROM store_items WHERE item_id = ?', [itemId]);
      return buildJsonResponse({ ok: true, item: formatStoreItemRow(updatedRes.rows[0]) }, 200, request);
    }
  }

  if (subPath === '/admin/store/redemptions' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const res = await coord.query(
      'SELECT * FROM store_redemptions ORDER BY created_at DESC LIMIT 200',
      []
    );
    return buildJsonResponse({
      redemptions: (res.rows || []).map((r) => formatRedemptionRow(r, true))
    }, 200, request);
  }

  const adminRedeemDeliverMatch = subPath.match(/^\/admin\/store\/redemptions\/(rdm_[a-zA-Z0-9_-]+)\/deliver$/);
  if (adminRedeemDeliverMatch && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const redemptionId = adminRedeemDeliverMatch[1];
    const body = await readJsonBody(request);
    if (body === null) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const deliveryNote = sanitizeMultiline(body.deliveryNote || '', 1000);
    const now = Date.now();

    const rRes = await coord.query('SELECT * FROM store_redemptions WHERE redemption_id = ?', [redemptionId]);
    const rdm = rRes.rows && rRes.rows[0];
    if (!rdm) return buildJsonResponse({ error: 'Redemption not found.' }, 404, request);

    await coord.query(
      `UPDATE store_redemptions
       SET delivery_status = 'delivered', delivered_at = ?, delivery_note = ?, updated_at = ?
       WHERE redemption_id = ?`,
      [now, deliveryNote, now, redemptionId]
    );
    if (rdm.delivery_status !== 'delivered') {
      await coord.query(
        `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
         VALUES (?, ?, 'store_delivered', ?, ?, 'store', ?, 0, ?)`,
        [
          generateOpaqueId('ntf', 10),
          rdm.player_id,
          'Your reward was delivered',
          `Your redeemed "${rdm.item_title}" (${rdm.monetary_value}) has been marked as delivered. Open My Redemptions to view details.`,
          redemptionId,
          now
        ]
      );
    }

    const updatedRes = await coord.query('SELECT * FROM store_redemptions WHERE redemption_id = ?', [redemptionId]);
    return buildJsonResponse({
      ok: true,
      redemption: formatRedemptionRow(updatedRes.rows[0], true)
    }, 200, request);
  }

  return buildJsonResponse({ error: 'Rewards API endpoint not found.' }, 404, request);
}
