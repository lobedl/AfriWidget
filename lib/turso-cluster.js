import {
  getEnvValue,
  isPrivateOrBlockedHostname,
  randomHex,
  sanitizeWorkerLabel,
  sha256Hex
} from './multi-worker-shared.js';

const DEFAULT_SHARD_TIMEOUT_MS = 8000;
const SHARD_COOLDOWN_MS = 30000;
const HEALTH_CACHE_TTL_MS = 15000;

const COORDINATOR_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS cluster_shards (
    shard_id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    url TEXT NOT NULL,
    auth_token TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'data',
    weight INTEGER NOT NULL DEFAULT 100,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS player_directory (
    player_id TEXT PRIMARY KEY,
    home_shard_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    recovery_hash TEXT,
    browser_token_hash TEXT NOT NULL,
    total_points INTEGER NOT NULL DEFAULT 0,
    cycle_points INTEGER NOT NULL DEFAULT 0,
    reserved_points INTEGER NOT NULL DEFAULT 0,
    quizzes_answered INTEGER NOT NULL DEFAULT 0,
    quizzes_published INTEGER NOT NULL DEFAULT 0,
    correct_answers INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_player_dir_points ON player_directory(total_points DESC, quizzes_answered DESC, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_player_dir_seen ON player_directory(last_seen_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_player_dir_recovery ON player_directory(recovery_hash)`,
  `CREATE TABLE IF NOT EXISTS quiz_directory (
    quiz_id TEXT PRIMARY KEY,
    host_shard_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    question_count INTEGER NOT NULL,
    points_reward INTEGER NOT NULL,
    expiry_days INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    creator_id TEXT NOT NULL,
    creator_name TEXT NOT NULL,
    attempts_count INTEGER NOT NULL DEFAULT 0,
    likes_count INTEGER NOT NULL DEFAULT 0,
    comments_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_quiz_dir_created ON quiz_directory(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_quiz_dir_cat ON quiz_directory(category, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_quiz_dir_expires ON quiz_directory(expires_at)`,
  `CREATE TABLE IF NOT EXISTS community_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS reward_assets (
    asset_id TEXT PRIMARY KEY,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auctions (
    auction_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    asset_id TEXT,
    monetary_value TEXT NOT NULL,
    starting_bid INTEGER NOT NULL,
    min_increment INTEGER NOT NULL DEFAULT 1,
    current_bid INTEGER NOT NULL DEFAULT 0,
    current_winner_id TEXT,
    current_winner_name TEXT,
    bid_count INTEGER NOT NULL DEFAULT 0,
    unique_bidders INTEGER NOT NULL DEFAULT 0,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    original_ends_at INTEGER NOT NULL,
    anti_snipe_window_sec INTEGER NOT NULL DEFAULT 120,
    anti_snipe_extend_sec INTEGER NOT NULL DEFAULT 120,
    status TEXT NOT NULL DEFAULT 'draft',
    delivery_status TEXT NOT NULL DEFAULT 'pending',
    delivered_at INTEGER,
    delivery_note TEXT NOT NULL DEFAULT '',
    settled_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_auctions_status_ends ON auctions(status, ends_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_auctions_starts ON auctions(starts_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_auctions_winner ON auctions(current_winner_id)`,
  `CREATE TABLE IF NOT EXISTS auction_bids (
    bid_id TEXT PRIMARY KEY,
    auction_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'winning',
    idempotency_key TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_auction_bids_auction ON auction_bids(auction_id, amount DESC, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_auction_bids_player ON auction_bids(player_id, created_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_auction_bids_idem ON auction_bids(auction_id, player_id, idempotency_key) WHERE idempotency_key IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS point_reservations (
    reservation_id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    auction_id TEXT NOT NULL,
    bid_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_point_res_player_status ON point_reservations(player_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_point_res_auction_status ON point_reservations(auction_id, status)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_point_res_one_active ON point_reservations(auction_id) WHERE status = 'active'`,
  `CREATE TABLE IF NOT EXISTS point_transactions (
    tx_id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    tx_type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    reserved_after INTEGER NOT NULL,
    ref_type TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_point_tx_player_time ON point_transactions(player_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_point_tx_ref ON point_transactions(ref_type, ref_id)`,
  `CREATE TABLE IF NOT EXISTS user_notifications (
    notification_id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    ref_type TEXT,
    ref_id TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_notif_player_read ON user_notifications(player_id, is_read, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS store_items (
    item_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    asset_id TEXT,
    monetary_value TEXT NOT NULL,
    point_price INTEGER NOT NULL,
    stock_quantity INTEGER,
    redeemed_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_store_items_status ON store_items(status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS store_redemptions (
    redemption_id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    item_title TEXT NOT NULL,
    monetary_value TEXT NOT NULL,
    player_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    points_paid INTEGER NOT NULL,
    delivery_status TEXT NOT NULL DEFAULT 'pending',
    delivery_note TEXT NOT NULL DEFAULT '',
    delivered_at INTEGER,
    idempotency_key TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_store_redemptions_player ON store_redemptions(player_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_store_redemptions_item ON store_redemptions(item_id, created_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_store_redemptions_idem ON store_redemptions(item_id, player_id, idempotency_key) WHERE idempotency_key IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS leaderboard_cycles (
    cycle_number INTEGER PRIMARY KEY,
    started_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    settled_at INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    winners_count INTEGER NOT NULL DEFAULT 0,
    total_prize_points INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lb_cycles_status_ends ON leaderboard_cycles(status, ends_at ASC)`,
  `CREATE TABLE IF NOT EXISTS leaderboard_cycle_winners (
    cycle_number INTEGER NOT NULL,
    rank INTEGER NOT NULL,
    player_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    cycle_points INTEGER NOT NULL,
    prize_points INTEGER NOT NULL,
    awarded_at INTEGER NOT NULL,
    PRIMARY KEY (cycle_number, rank)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lb_cycle_winners_player ON leaderboard_cycle_winners(player_id, awarded_at DESC)`,
  `CREATE TABLE IF NOT EXISTS calculator_daily_rewards (
    player_id TEXT NOT NULL,
    day_key TEXT NOT NULL,
    calculator_slug TEXT NOT NULL,
    points_awarded INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, day_key, calculator_slug)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_calc_daily_rewards_player_day ON calculator_daily_rewards(player_id, day_key, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS calculator_daily_totals (
    player_id TEXT NOT NULL,
    day_key TEXT NOT NULL,
    points_earned INTEGER NOT NULL DEFAULT 0,
    calculators_count INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, day_key)
  )`
];

const DATA_SHARD_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS players (
    player_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    recovery_hash TEXT,
    browser_token_hash TEXT NOT NULL,
    total_points INTEGER NOT NULL DEFAULT 0,
    cycle_points INTEGER NOT NULL DEFAULT 0,
    reserved_points INTEGER NOT NULL DEFAULT 0,
    quizzes_answered INTEGER NOT NULL DEFAULT 0,
    quizzes_published INTEGER NOT NULL DEFAULT 0,
    correct_answers INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS player_activity (
    activity_id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    quiz_id TEXT NOT NULL,
    quiz_title TEXT NOT NULL,
    quiz_shard_id TEXT NOT NULL,
    category TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    score INTEGER NOT NULL,
    total_questions INTEGER NOT NULL,
    points_earned INTEGER NOT NULL,
    answers_json TEXT NOT NULL,
    submitted_at INTEGER NOT NULL,
    UNIQUE(player_id, quiz_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_activity_player ON player_activity(player_id, submitted_at DESC)`,
  `CREATE TABLE IF NOT EXISTS quizzes (
    quiz_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    question_count INTEGER NOT NULL,
    points_reward INTEGER NOT NULL,
    expiry_days INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    creator_id TEXT NOT NULL,
    creator_name TEXT NOT NULL,
    attempts_count INTEGER NOT NULL DEFAULT 0,
    likes_count INTEGER NOT NULL DEFAULT 0,
    comments_count INTEGER NOT NULL DEFAULT 0,
    creator_bonus_awarded INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS quiz_questions (
    question_id TEXT PRIMARY KEY,
    quiz_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_index INTEGER NOT NULL,
    points_value INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz ON quiz_questions(quiz_id, sort_order ASC)`,
  `CREATE TABLE IF NOT EXISTS quiz_submissions (
    submission_id TEXT PRIMARY KEY,
    quiz_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    player_shard_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    answers_json TEXT NOT NULL,
    correct_count INTEGER NOT NULL,
    total_questions INTEGER NOT NULL,
    points_awarded INTEGER NOT NULL,
    submitted_at INTEGER NOT NULL,
    UNIQUE(quiz_id, player_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_quiz_sub_quiz ON quiz_submissions(quiz_id, submitted_at DESC)`,
  `CREATE TABLE IF NOT EXISTS quiz_likes (
    quiz_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (quiz_id, player_id)
  )`,
  `CREATE TABLE IF NOT EXISTS quiz_comments (
    comment_id TEXT PRIMARY KEY,
    quiz_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_quiz_comments_quiz ON quiz_comments(quiz_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS rate_events (
    event_key TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rate_events_key_time ON rate_events(event_key, created_at)`
];

function stripOuterQuotes(raw) {
  let s = String(raw ?? '').trim();
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function cleanTursoToken(raw) {
  let t = stripOuterQuotes(raw);
  if (/^bearer\s+/i.test(t)) {
    t = t.replace(/^bearer\s+/i, '').trim();
  }
  return t;
}

function quickFingerprint(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export function normalizeTursoUrl(rawInput, options = {}) {
  const allowInsecureLocalDev = Boolean(options && options.allowInsecureLocalDev);
  const raw = stripOuterQuotes(rawInput);
  if (!raw || raw.length > 512) {
    return { ok: false, error: 'Turso database URL must be a non-empty HTTPS or libsql:// URL.' };
  }

  let candidate = raw;
  if (/^libsql:\/\//i.test(candidate)) {
    candidate = 'https://' + candidate.slice('libsql://'.length);
  } else if (/^wss:\/\//i.test(candidate)) {
    candidate = 'https://' + candidate.slice('wss://'.length);
  } else if (!/^https?:\/\//i.test(candidate) && /^[a-z0-9.-]+(?::\d+)?(\/.*)?$/i.test(candidate)) {
    candidate = 'https://' + candidate;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Turso database URL is not a valid URL.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Turso database URL must not embed credentials.' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'Turso database URL must not include query strings or hash fragments.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (parsed.protocol !== 'https:') {
    if (!(allowInsecureLocalDev && parsed.protocol === 'http:' && isLoopback)) {
      return { ok: false, error: 'Turso database URL must use HTTPS or libsql://.' };
    }
  }

  if (isPrivateOrBlockedHostname(host, allowInsecureLocalDev)) {
    return { ok: false, error: 'Turso database URL points to a blocked internal network address.' };
  }

  let cleanPath = (parsed.pathname || '').replace(/\/+$/, '');
  if (cleanPath.endsWith('/v2/pipeline')) {
    cleanPath = cleanPath.slice(0, -'/v2/pipeline'.length);
  } else if (cleanPath.endsWith('/v2')) {
    cleanPath = cleanPath.slice(0, -'/v2'.length);
  }
  const httpOrigin = `${parsed.protocol}//${parsed.host}${cleanPath}`;
  return {
    ok: true,
    httpOrigin,
    host: parsed.host.toLowerCase(),
    hostname: host
  };
}

export async function deriveShardIdFromUrl(httpOrigin, preferredNumber = null) {
  const hex = await sha256Hex(httpOrigin);
  if (preferredNumber && Number.isInteger(preferredNumber)) {
    return `turso_${preferredNumber}_${hex.slice(0, 6)}`;
  }
  let hostPart = 'turso';
  try {
    hostPart = new URL(httpOrigin).hostname.split('.')[0].replace(/[^a-z0-9]/gi, '').slice(0, 12).toLowerCase() || 'turso';
  } catch {
    hostPart = 'turso';
  }
  return `turso_${hostPart}_${hex.slice(0, 8)}`;
}

function encodeTursoArg(val) {
  if (val === null || val === undefined) {
    return { type: 'null' };
  }
  if (typeof val === 'boolean') {
    return { type: 'integer', value: val ? '1' : '0' };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { type: 'null' };
    if (Number.isInteger(val)) {
      return { type: 'integer', value: String(val) };
    }
    return { type: 'float', value: val };
  }
  return { type: 'text', value: String(val) };
}

function decodeTursoCell(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') {
    const num = Number(cell.value);
    return Number.isSafeInteger(num) ? num : String(cell.value);
  }
  if (cell.type === 'float') {
    return Number(cell.value);
  }
  if (cell.type === 'blob') {
    return cell.base64 ?? null;
  }
  return cell.value !== undefined ? String(cell.value) : null;
}

function parseTursoResult(resultObj) {
  const cols = Array.isArray(resultObj && resultObj.cols) ? resultObj.cols : [];
  const rawRows = Array.isArray(resultObj && resultObj.rows) ? resultObj.rows : [];
  const rows = rawRows.map((rowArr) => {
    const obj = {};
    for (let i = 0; i < cols.length; i++) {
      const colName = cols[i] && cols[i].name ? cols[i].name : `col_${i}`;
      obj[colName] = decodeTursoCell(rowArr[i]);
    }
    return obj;
  });
  return {
    rows,
    rowsAffected: Number(resultObj && resultObj.affected_row_count ? resultObj.affected_row_count : 0),
    lastInsertRowid: resultObj && resultObj.last_insert_rowid !== undefined ? resultObj.last_insert_rowid : null
  };
}

export class TursoHttpShardClient {
  constructor(config) {
    this.shardId = config.shardId;
    this.label = config.label || config.shardId;
    this.url = config.url;
    this.authToken = config.authToken || '';
    this.role = config.role || 'data';
    this.source = config.source || 'env';
    this.weight = Number(config.weight || 100);
    this.enabled = config.enabled !== false;
    this.driver = 'turso-http';

    this.status = 'unknown';
    this.latencyMs = 0;
    this.consecutiveErrors = 0;
    this.totalQueries = 0;
    this.totalErrors = 0;
    this.lastError = '';
    this.lastCheckedAt = 0;
    this.cooldownUntil = 0;
    this.schemaReady = false;
    this.schemaPromise = null;
  }

  async executePipeline(statements, options = {}) {
    const { timeoutMs = DEFAULT_SHARD_TIMEOUT_MS, retries = 2 } = options;
    const list = Array.isArray(statements) ? statements : [statements];
    const payload = {
      requests: [
        ...list.map((stmt) => ({
          type: 'execute',
          stmt: {
            sql: stmt.sql,
            args: Array.isArray(stmt.args) ? stmt.args.map(encodeTursoArg) : []
          }
        })),
        { type: 'close' }
      ]
    };

    const endpoint = `${this.url.replace(/\/+$/, '')}/v2/pipeline`;
    let attempt = 0;
    let lastErr = null;

    while (attempt <= retries) {
      const start = Date.now();
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller && timeoutMs > 0
        ? setTimeout(() => {
            try { controller.abort(); } catch { /* ignore */ }
          }, timeoutMs)
        : null;

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (this.authToken) {
          headers['Authorization'] = `Bearer ${this.authToken}`;
        }
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined
        });

        this.latencyMs = Math.max(1, Date.now() - start);
        this.totalQueries += 1;

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const retryable = res.status === 429 || res.status >= 500;
          const err = new Error(`Turso HTTP ${res.status}: ${text.slice(0, 180) || res.statusText}`);
          err.status = res.status;
          err.retryable = retryable;
          throw err;
        }

        const data = await res.json();
        const results = Array.isArray(data && data.results) ? data.results : [];
        const parsedResults = [];

        for (let i = 0; i < list.length; i++) {
          const item = results[i];
          if (!item || item.type === 'error') {
            const msg = item && item.error && item.error.message ? item.error.message : 'Turso SQL execution failed';
            const err = new Error(msg);
            err.code = item && item.error && item.error.code ? item.error.code : 'SQL_ERROR';
            err.isConstraint = /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
            err.retryable = false;
            throw err;
          }
          parsedResults.push(parseTursoResult(item.response && item.response.result));
        }

        this.status = 'healthy';
        this.consecutiveErrors = 0;
        this.lastError = '';
        this.lastCheckedAt = Date.now();
        this.cooldownUntil = 0;
        return parsedResults;
      } catch (err) {
        lastErr = err;
        if (err && err.isConstraint) {
          throw err;
        }
        const shouldRetry = attempt < retries && (err.retryable !== false);
        if (!shouldRetry) {
          this.totalErrors += 1;
          this.consecutiveErrors += 1;
          this.lastError = String(err && err.message ? err.message : 'Turso connection failed');
          this.lastCheckedAt = Date.now();
          if (this.consecutiveErrors >= 2) {
            this.status = 'offline';
            this.cooldownUntil = Date.now() + SHARD_COOLDOWN_MS;
          } else {
            this.status = 'degraded';
          }
          throw err;
        }
        attempt += 1;
        await new Promise((r) => setTimeout(r, 120 * Math.pow(2, attempt - 1)));
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    throw lastErr || new Error('Turso pipeline failed');
  }

  async query(sql, args = []) {
    const [res] = await this.executePipeline([{ sql, args }]);
    return res;
  }

  async batch(statements) {
    return this.executePipeline(statements, { retries: 1, timeoutMs: 10000 });
  }

  async _tursoRawPipeline(requests, baton = null, timeoutMs = 10000) {
    const endpoint = `${this.url.replace(/\/+$/, '')}/v2/pipeline`;
    const body = baton ? { baton, requests } : { requests };
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller && timeoutMs > 0
      ? setTimeout(() => {
          try { controller.abort(); } catch { /* ignore */ }
        }, timeoutMs)
      : null;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (this.authToken) {
        headers['Authorization'] = `Bearer ${this.authToken}`;
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`Turso HTTP ${res.status}: ${text.slice(0, 180) || res.statusText}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async withTransaction(fn) {
    let baton = null;
    const beginData = await this._tursoRawPipeline([
      { type: 'execute', stmt: { sql: 'BEGIN IMMEDIATE', args: [] } }
    ]);
    const beginItem = beginData && Array.isArray(beginData.results) ? beginData.results[0] : null;
    if (!beginItem || beginItem.type === 'error') {
      const msg = (beginItem && beginItem.error && beginItem.error.message) || 'Failed to begin Turso transaction';
      throw new Error(msg);
    }
    baton = beginData.baton || null;

    const tx = {
      query: async (sql, args = []) => {
        const data = await this._tursoRawPipeline(
          [
            {
              type: 'execute',
              stmt: {
                sql,
                args: Array.isArray(args) ? args.map(encodeTursoArg) : []
              }
            }
          ],
          baton
        );
        if (data && data.baton) baton = data.baton;
        const item = data && Array.isArray(data.results) ? data.results[0] : null;
        if (!item || item.type === 'error') {
          const msg = (item && item.error && item.error.message) || 'Turso SQL execution failed';
          const err = new Error(msg);
          err.code = (item && item.error && item.error.code) || 'SQL_ERROR';
          err.isConstraint = /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
          throw err;
        }
        this.totalQueries += 1;
        return parseTursoResult(item.response && item.response.result);
      }
    };

    try {
      const result = await fn(tx);
      await this._tursoRawPipeline(
        [
          { type: 'execute', stmt: { sql: 'COMMIT', args: [] } },
          { type: 'close' }
        ],
        baton
      );
      this.status = 'healthy';
      this.consecutiveErrors = 0;
      this.lastError = '';
      this.lastCheckedAt = Date.now();
      return result;
    } catch (err) {
      if (baton) {
        try {
          await this._tursoRawPipeline(
            [
              { type: 'execute', stmt: { sql: 'ROLLBACK', args: [] } },
              { type: 'close' }
            ],
            baton
          );
        } catch {
          // ignore rollback errors
        }
      }
      throw err;
    }
  }

  async _ensureColumnExists(tableName, colName, alterSql) {
    try {
      const info = await this.query(`PRAGMA table_info(${tableName})`, []);
      const hasCol = (info.rows || []).some((r) => String(r.name || '') === colName);
      if (!hasCol) {
        await this.query(alterSql, []);
      }
    } catch {
      // ignore if column already exists or table unavailable
    }
  }

  async ensureSchema(isCoordinator = false) {
    if (this.schemaReady) return;
    if (this.schemaPromise) return this.schemaPromise;

    this.schemaPromise = (async () => {
      const statements = [
        ...(isCoordinator ? COORDINATOR_SCHEMA_STATEMENTS : []),
        ...DATA_SHARD_SCHEMA_STATEMENTS
      ].map((sql) => ({ sql, args: [] }));
      await this.executePipeline(statements, { retries: 2, timeoutMs: 12000 });
      if (isCoordinator) {
        await this._ensureColumnExists(
          'player_directory',
          'reserved_points',
          'ALTER TABLE player_directory ADD COLUMN reserved_points INTEGER NOT NULL DEFAULT 0'
        );
        await this._ensureColumnExists(
          'player_directory',
          'cycle_points',
          'ALTER TABLE player_directory ADD COLUMN cycle_points INTEGER NOT NULL DEFAULT 0'
        );
        await this.query(
          'CREATE INDEX IF NOT EXISTS idx_player_dir_cycle_points ON player_directory(cycle_points DESC, quizzes_answered DESC, created_at ASC)',
          []
        );
        await this._ensureColumnExists(
          'store_redemptions',
          'updated_at',
          'ALTER TABLE store_redemptions ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0'
        );
      }
      await this._ensureColumnExists(
        'players',
        'reserved_points',
        'ALTER TABLE players ADD COLUMN reserved_points INTEGER NOT NULL DEFAULT 0'
      );
      await this._ensureColumnExists(
        'players',
        'cycle_points',
        'ALTER TABLE players ADD COLUMN cycle_points INTEGER NOT NULL DEFAULT 0'
      );
      this.schemaReady = true;
    })().catch((err) => {
      this.schemaPromise = null;
      throw err;
    });

    return this.schemaPromise;
  }

  async ping() {
    try {
      await this.query('SELECT 1 AS ok', []);
      return { ok: true, shardId: this.shardId, status: this.status, latencyMs: this.latencyMs };
    } catch (err) {
      return {
        ok: false,
        shardId: this.shardId,
        status: this.status,
        latencyMs: this.latencyMs,
        error: String(err && err.message ? err.message : 'Ping failed')
      };
    }
  }
}

export class LocalSqliteShardClient {
  constructor(config) {
    this.shardId = config.shardId;
    this.label = config.label || config.shardId;
    this.url = config.url || `local://${config.shardId}`;
    this.role = config.role || 'data';
    this.source = config.source || 'local-dev';
    this.weight = Number(config.weight || 100);
    this.enabled = config.enabled !== false;
    this.driver = 'local-sqlite';
    this.dbPath = config.dbPath || ':memory:';
    this.db = null;
    this.simulatedOffline = false;

    this.status = 'healthy';
    this.latencyMs = 1;
    this.consecutiveErrors = 0;
    this.totalQueries = 0;
    this.totalErrors = 0;
    this.lastError = '';
    this.lastCheckedAt = Date.now();
    this.cooldownUntil = 0;
    this.schemaReady = false;
  }

  async _open() {
    if (this.simulatedOffline) {
      this.totalErrors += 1;
      this.consecutiveErrors += 1;
      this.status = 'offline';
      this.lastError = 'Simulated local shard offline';
      this.lastCheckedAt = Date.now();
      this.cooldownUntil = Date.now() + SHARD_COOLDOWN_MS;
      throw new Error(this.lastError);
    }
    if (this.db) return this.db;
    const modName = 'node:sqlite';
    const fsModName = 'node:fs';
    const pathModName = 'node:path';
    const [{ DatabaseSync }, fs, path] = await Promise.all([
      import(modName),
      import(fsModName),
      import(pathModName)
    ]);
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    return this.db;
  }

  async query(sql, args = []) {
    const [res] = await this.executePipeline([{ sql, args }]);
    return res;
  }

  async batch(statements) {
    return this.executePipeline(statements);
  }

  async executePipeline(statements) {
    const start = Date.now();
    const db = await this._open();
    const list = Array.isArray(statements) ? statements : [statements];
    const out = [];
    const useTx = list.length > 1 && !list.some((s) => /^\s*(CREATE|PRAGMA)/i.test(s.sql));

    try {
      if (useTx) db.exec('BEGIN IMMEDIATE');
      for (const item of list) {
        this.totalQueries += 1;
        const stmt = db.prepare(item.sql);
        const params = (item.args || []).map((v) => {
          if (v === undefined) return null;
          if (typeof v === 'boolean') return v ? 1 : 0;
          return v;
        });
        if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(item.sql)) {
          const rows = stmt.all(...params).map((r) => ({ ...r }));
          out.push({ rows, rowsAffected: 0, lastInsertRowid: null });
        } else {
          const info = stmt.run(...params);
          out.push({
            rows: [],
            rowsAffected: Number(info && info.changes ? info.changes : 0),
            lastInsertRowid: info && info.lastInsertRowid !== undefined ? Number(info.lastInsertRowid) : null
          });
        }
      }
      if (useTx) db.exec('COMMIT');
      this.status = 'healthy';
      this.consecutiveErrors = 0;
      this.lastError = '';
      this.latencyMs = Math.max(1, Date.now() - start);
      this.lastCheckedAt = Date.now();
      this.cooldownUntil = 0;
      return out;
    } catch (err) {
      if (useTx) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      }
      const msg = String(err && err.message ? err.message : 'SQLite error');
      const wrapped = new Error(msg);
      wrapped.isConstraint = /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
      if (!wrapped.isConstraint) {
        this.totalErrors += 1;
        this.consecutiveErrors += 1;
        this.lastError = msg;
        this.status = 'degraded';
      }
      throw wrapped;
    }
  }

  _acquireMutex() {
    if (!this._txQueue) this._txQueue = Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const prev = this._txQueue;
    this._txQueue = prev.then(() => next, () => next);
    return prev.then(() => release);
  }

  async withTransaction(fn) {
    const release = await this._acquireMutex();
    const db = await this._open();
    try {
      db.exec('BEGIN IMMEDIATE');
      const tx = {
        query: async (sql, args = []) => {
          this.totalQueries += 1;
          const stmt = db.prepare(sql);
          const params = (args || []).map((v) => {
            if (v === undefined) return null;
            if (typeof v === 'boolean') return v ? 1 : 0;
            return v;
          });
          if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(sql)) {
            const rows = stmt.all(...params).map((r) => ({ ...r }));
            return { rows, rowsAffected: 0, lastInsertRowid: null };
          }
          const info = stmt.run(...params);
          return {
            rows: [],
            rowsAffected: Number(info && info.changes ? info.changes : 0),
            lastInsertRowid: info && info.lastInsertRowid !== undefined ? Number(info.lastInsertRowid) : null
          };
        }
      };
      let result;
      try {
        result = await fn(tx);
        db.exec('COMMIT');
        this.status = 'healthy';
        this.consecutiveErrors = 0;
        this.lastError = '';
        this.lastCheckedAt = Date.now();
        return result;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        const msg = String(err && err.message ? err.message : 'SQLite error');
        const wrapped = err instanceof Error ? err : new Error(msg);
        wrapped.isConstraint = /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
        throw wrapped;
      }
    } finally {
      release();
    }
  }

  _ensureColumnExists(db, tableName, colName, alterSql) {
    try {
      const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
      const hasCol = cols.some((c) => String(c.name || '') === colName);
      if (!hasCol) {
        db.exec(alterSql);
      }
    } catch {
      // ignore if already present
    }
  }

  async ensureSchema(isCoordinator = false) {
    if (this.schemaReady) return;
    const db = await this._open();
    const stmts = [
      ...(isCoordinator ? COORDINATOR_SCHEMA_STATEMENTS : []),
      ...DATA_SHARD_SCHEMA_STATEMENTS
    ];
    for (const sql of stmts) {
      db.exec(sql);
    }
    if (isCoordinator) {
      this._ensureColumnExists(
        db,
        'player_directory',
        'reserved_points',
        'ALTER TABLE player_directory ADD COLUMN reserved_points INTEGER NOT NULL DEFAULT 0'
      );
      this._ensureColumnExists(
        db,
        'player_directory',
        'cycle_points',
        'ALTER TABLE player_directory ADD COLUMN cycle_points INTEGER NOT NULL DEFAULT 0'
      );
      db.exec('CREATE INDEX IF NOT EXISTS idx_player_dir_cycle_points ON player_directory(cycle_points DESC, quizzes_answered DESC, created_at ASC)');
      this._ensureColumnExists(
        db,
        'store_redemptions',
        'updated_at',
        'ALTER TABLE store_redemptions ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0'
      );
    }
    this._ensureColumnExists(
      db,
      'players',
      'reserved_points',
      'ALTER TABLE players ADD COLUMN reserved_points INTEGER NOT NULL DEFAULT 0'
    );
    this._ensureColumnExists(
      db,
      'players',
      'cycle_points',
      'ALTER TABLE players ADD COLUMN cycle_points INTEGER NOT NULL DEFAULT 0'
    );
    this.schemaReady = true;
  }

  async ping() {
    try {
      await this.query('SELECT 1 AS ok', []);
      return { ok: true, shardId: this.shardId, status: this.status, latencyMs: this.latencyMs };
    } catch (err) {
      return {
        ok: false,
        shardId: this.shardId,
        status: this.status,
        latencyMs: this.latencyMs,
        error: String(err && err.message ? err.message : 'Ping failed')
      };
    }
  }

  close() {
    if (this.db) {
      try { this.db.close(); } catch { /* ignore */ }
      this.db = null;
    }
  }
}

export function extractTursoEnvConfigs(rawEnv = {}) {
  const env = rawEnv || {};
  const configs = [];
  const seenUrls = new Set();

  const allKeys = new Set([
    ...Object.keys(env || {}),
    ...(typeof globalThis.process !== 'undefined' && globalThis.process && globalThis.process.env
      ? Object.keys(globalThis.process.env)
      : [])
  ]);

  const sortedUrlKeys = Array.from(allKeys)
    .filter((k) => /^TURSO_DB_([1-9]\d*)_URL$/.test(k))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

  const allowInsecureLocalDev = getEnvValue(env, 'TURSO_ALLOW_INSECURE_LOCAL') === '1';

  for (const urlKey of sortedUrlKeys) {
    const num = Number(urlKey.match(/^TURSO_DB_([1-9]\d*)_URL$/)[1]);
    const rawUrl = getEnvValue(env, urlKey);
    const rawToken = cleanTursoToken(
      getEnvValue(env, `TURSO_DB_${num}_TOKEN`) ||
      getEnvValue(env, `TURSO_DB_${num}_AUTH_TOKEN`) ||
      (num === 1 ? (getEnvValue(env, 'TURSO_AUTH_TOKEN') || getEnvValue(env, 'TURSO_TOKEN')) : '')
    );
    if (!rawUrl || !rawToken) continue;

    const norm = normalizeTursoUrl(rawUrl, { allowInsecureLocalDev });
    if (!norm.ok || seenUrls.has(norm.httpOrigin)) continue;
    seenUrls.add(norm.httpOrigin);

    const label = sanitizeWorkerLabel(
      getEnvValue(env, `TURSO_DB_${num}_LABEL`),
      num === 1 ? 'Turso Account 1 (Coordinator & Data)' : `Turso Account ${num}`
    );
    const role = getEnvValue(env, `TURSO_DB_${num}_ROLE`) || (num === 1 ? 'coordinator' : 'data');

    configs.push({
      accountNumber: num,
      url: norm.httpOrigin,
      authToken: rawToken,
      label,
      role: role === 'coordinator' ? 'coordinator' : 'data',
      source: 'env',
      envKey: urlKey
    });
  }

  // Fallback aliases for standard single-DB Turso env vars
  if (configs.length === 0) {
    const stdUrl =
      getEnvValue(env, 'TURSO_DATABASE_URL') ||
      getEnvValue(env, 'TURSO_DB_URL') ||
      getEnvValue(env, 'TURSO_URL');
    const stdToken = cleanTursoToken(
      getEnvValue(env, 'TURSO_AUTH_TOKEN') ||
      getEnvValue(env, 'TURSO_TOKEN') ||
      getEnvValue(env, 'TURSO_DATABASE_TOKEN') ||
      getEnvValue(env, 'TURSO_DB_TOKEN') ||
      getEnvValue(env, 'TURSO_DB_AUTH_TOKEN') ||
      getEnvValue(env, 'TURSO_DB_1_TOKEN') ||
      getEnvValue(env, 'TURSO_DB_1_AUTH_TOKEN')
    );
    if (stdUrl && stdToken) {
      const norm = normalizeTursoUrl(stdUrl, { allowInsecureLocalDev });
      if (norm.ok) {
        configs.push({
          accountNumber: 1,
          url: norm.httpOrigin,
          authToken: stdToken,
          label: 'Turso Primary (Coordinator & Data)',
          role: 'coordinator',
          source: 'env',
          envKey: 'TURSO_DATABASE_URL'
        });
      }
    }
  }

  // Optional JSON list for bulk multi-account config
  const rawJson = getEnvValue(env, 'TURSO_SHARDS_JSON');
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        for (let i = 0; i < parsed.length; i++) {
          const item = parsed[i];
          if (!item || typeof item !== 'object') continue;
          const norm = normalizeTursoUrl(item.url, { allowInsecureLocalDev });
          const token = cleanTursoToken(item.authToken || item.token || '');
          if (!norm.ok || !token || seenUrls.has(norm.httpOrigin)) continue;
          seenUrls.add(norm.httpOrigin);
          configs.push({
            accountNumber: configs.length + 1,
            url: norm.httpOrigin,
            authToken: token,
            label: sanitizeWorkerLabel(item.label, `Turso Account ${configs.length + 1}`),
            role: configs.length === 0 ? 'coordinator' : 'data',
            source: 'env-json',
            envKey: 'TURSO_SHARDS_JSON'
          });
        }
      }
    } catch {
      // ignore malformed TURSO_SHARDS_JSON
    }
  }

  return configs;
}

export class TursoClusterManager {
  constructor(options = {}) {
    this.env = options.env || {};
    this.localDataDir = options.localDataDir || '';
    this.localShardCount = Number(options.localShardCount || 2);
    this.shards = new Map();
    this.coordinatorId = '';
    this.mode = 'uninitialized';
    this.initPromise = null;
    this.lastHealthScanAt = 0;
  }

  async init() {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._initializeCluster().catch((err) => {
      this.initPromise = null;
      throw err;
    });
    return this.initPromise;
  }

  async _initializeCluster() {
    const envConfigs = extractTursoEnvConfigs(this.env);

    if (envConfigs.length > 0) {
      this.mode = 'turso-cloud';
      for (let i = 0; i < envConfigs.length; i++) {
        const cfg = envConfigs[i];
        const shardId = await deriveShardIdFromUrl(cfg.url, cfg.accountNumber);
        const client = new TursoHttpShardClient({
          shardId,
          label: cfg.label,
          url: cfg.url,
          authToken: cfg.authToken,
          role: i === 0 ? 'coordinator' : 'data',
          source: cfg.source
        });
        this.shards.set(shardId, client);
        if (i === 0) this.coordinatorId = shardId;
      }

      const coord = this.getCoordinator();
      await coord.ensureSchema(true);
      await this._loadRuntimeShardsFromCoordinator(coord);

      await Promise.allSettled(
        Array.from(this.shards.values()).map((shard) =>
          shard.ensureSchema(shard.shardId === this.coordinatorId)
        )
      );
      return;
    }

    // Check if running in Node.js (local preview or automated test suite)
    const isNode =
      typeof globalThis.process !== 'undefined' &&
      Boolean(globalThis.process && globalThis.process.versions && globalThis.process.versions.node);

    if (!isNode) {
      this.mode = 'unconfigured';
      throw Object.assign(
        new Error('Turso database credentials are not configured. Set TURSO_DB_1_URL and TURSO_DB_1_TOKEN in Cloudflare Pages.'),
        { code: 'TURSO_NOT_CONFIGURED', status: 503 }
      );
    }

    // Node.js local persistent multi-shard SQLite engine (identical schema & cross-shard routing)
    this.mode = 'local-sqlite-cluster';
    const pathMod = await import('node:path');
    const baseDir = this.localDataDir || pathMod.join(globalThis.process.cwd(), '.data', 'community-shards');
    const shardCount = Math.max(1, Math.min(8, this.localShardCount));

    for (let i = 1; i <= shardCount; i++) {
      const shardId = `local_shard_${i}`;
      const dbPath = baseDir === ':memory:' ? ':memory:' : pathMod.join(baseDir, `${shardId}.sqlite`);
      const client = new LocalSqliteShardClient({
        shardId,
        label: i === 1 ? 'Local Shard 1 (Coordinator & Data)' : `Local Shard ${i} (Data Partition)`,
        url: `local://${shardId}`,
        dbPath,
        role: i === 1 ? 'coordinator' : 'data',
        source: 'local-preview'
      });
      this.shards.set(shardId, client);
      if (i === 1) this.coordinatorId = shardId;
    }

    const coord = this.getCoordinator();
    await coord.ensureSchema(true);
    await this._loadRuntimeShardsFromCoordinator(coord);
    await Promise.all(
      Array.from(this.shards.values()).map((s) => s.ensureSchema(s.shardId === this.coordinatorId))
    );
  }

  async _loadRuntimeShardsFromCoordinator(coord) {
    try {
      const res = await coord.query(
        'SELECT shard_id, label, url, auth_token, role, weight, enabled FROM cluster_shards WHERE enabled = 1 ORDER BY created_at ASC',
        []
      );
      const allowInsecureLocalDev = getEnvValue(this.env, 'TURSO_ALLOW_INSECURE_LOCAL') === '1';
      for (const row of res.rows || []) {
        if (!row.shard_id || this.shards.has(row.shard_id)) continue;
        const norm = normalizeTursoUrl(row.url, { allowInsecureLocalDev });
        if (!norm.ok || !row.auth_token) continue;
        const client = new TursoHttpShardClient({
          shardId: row.shard_id,
          label: row.label || row.shard_id,
          url: norm.httpOrigin,
          authToken: row.auth_token,
          role: 'data',
          weight: Number(row.weight || 100),
          source: 'runtime'
        });
        this.shards.set(row.shard_id, client);
      }
    } catch {
      // Safe fallback if cluster_shards table is empty or unreachable
    }
  }

  getCoordinator() {
    const coord = this.shards.get(this.coordinatorId);
    if (!coord) {
      throw Object.assign(new Error('Primary coordinator database is unavailable.'), {
        code: 'COORDINATOR_UNAVAILABLE',
        status: 503
      });
    }
    return coord;
  }

  getShard(shardId) {
    return this.shards.get(shardId) || null;
  }

  listShards() {
    return Array.from(this.shards.values());
  }

  async selectWritableShard(preferNonCoordinator = true) {
    await this.init();
    const now = Date.now();
    const all = this.listShards().filter((s) => s.enabled !== false);
    const nonCoord = all.filter((s) => s.shardId !== this.coordinatorId);
    const pool = preferNonCoordinator && nonCoord.length > 0 ? nonCoord : all;

    const healthy = pool.filter((s) => s.status !== 'offline' && (!s.cooldownUntil || s.cooldownUntil <= now));
    const candidates = healthy.length > 0
      ? healthy
      : all.filter((s) => s.status !== 'offline' && (!s.cooldownUntil || s.cooldownUntil <= now));

    if (candidates.length === 0) {
      return this.getCoordinator();
    }

    // Deliberate capacity + latency + load balancing across shards
    const scored = [];
    for (const s of candidates) {
      let localQuizCount = 0;
      let localPlayerCount = 0;
      try {
        const res = await s.query(
          'SELECT (SELECT COUNT(*) FROM quizzes) AS q_cnt, (SELECT COUNT(*) FROM players) AS p_cnt',
          []
        );
        if (res.rows && res.rows[0]) {
          localQuizCount = Number(res.rows[0].q_cnt || 0);
          localPlayerCount = Number(res.rows[0].p_cnt || 0);
        }
      } catch {
        // Penalize unreachable shard and skip if possible
        scored.push({ shard: s, score: 100000 + Math.random() });
        continue;
      }

      const loadWeight = Math.max(10, Number(s.weight || 100));
      const loadScore = ((localQuizCount * 3 + localPlayerCount) * 100) / loadWeight;
      const healthPenalty = s.status === 'degraded' ? 250 : 0;
      const latencyPenalty = Math.min(Number(s.latencyMs || 10) / 20, 50);
      const jitter = Math.random() * 0.5;
      scored.push({ shard: s, score: loadScore + healthPenalty + latencyPenalty + jitter });
    }

    scored.sort((a, b) => a.score - b.score);
    return scored[0].shard;
  }

  async registerShard({ url, authToken, label = '', weight = 100 }) {
    await this.init();
    const allowInsecureLocalDev = getEnvValue(this.env, 'TURSO_ALLOW_INSECURE_LOCAL') === '1';
    const norm = normalizeTursoUrl(url, { allowInsecureLocalDev });
    if (!norm.ok) {
      return { ok: false, status: 400, error: norm.error };
    }
    const cleanToken = String(authToken || '').trim();
    if (!cleanToken || cleanToken.length < 8) {
      return { ok: false, status: 400, error: 'A valid Turso auth token is required.' };
    }

    for (const existing of this.listShards()) {
      if (existing.url === norm.httpOrigin) {
        return { ok: false, status: 409, error: 'This Turso database URL is already registered in the cluster.' };
      }
    }

    const shardId = await deriveShardIdFromUrl(norm.httpOrigin);
    const cleanLabel = sanitizeWorkerLabel(label, `Turso Account ${this.shards.size + 1}`);
    const cleanWeight = Math.max(10, Math.min(1000, Math.floor(Number(weight || 100))));

    const candidate = new TursoHttpShardClient({
      shardId,
      label: cleanLabel,
      url: norm.httpOrigin,
      authToken: cleanToken,
      role: 'data',
      weight: cleanWeight,
      source: 'runtime'
    });

    // Verify connectivity and initialize schema BEFORE adding to routing pool
    try {
      await candidate.ensureSchema(false);
      const ping = await candidate.ping();
      if (!ping.ok) {
        return { ok: false, status: 502, error: ping.error || 'Failed to connect to the new Turso database.' };
      }
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: `Could not verify Turso database connection: ${err && err.message ? err.message : 'Unknown error'}`
      };
    }

    const now = Date.now();
    const coord = this.getCoordinator();
    await coord.query(
      `INSERT OR REPLACE INTO cluster_shards (shard_id, label, url, auth_token, role, weight, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'data', ?, 1, ?, ?)`,
      [shardId, cleanLabel, norm.httpOrigin, cleanToken, cleanWeight, now, now]
    );

    this.shards.set(shardId, candidate);
    return {
      ok: true,
      shard: {
        shardId,
        label: cleanLabel,
        urlHost: norm.host,
        role: 'data',
        source: 'runtime',
        status: candidate.status,
        latencyMs: candidate.latencyMs,
        weight: cleanWeight
      }
    };
  }

  async removeRuntimeShard(shardId) {
    await this.init();
    const shard = this.shards.get(shardId);
    if (!shard) {
      return { ok: false, status: 404, error: 'Database shard not found.' };
    }
    if (shard.source !== 'runtime') {
      return { ok: false, status: 400, error: 'Environment-configured or primary shards cannot be removed via runtime API.' };
    }
    const coord = this.getCoordinator();
    await coord.query('DELETE FROM cluster_shards WHERE shard_id = ?', [shardId]);
    this.shards.delete(shardId);
    return { ok: true, shardId };
  }

  async getHealthSummary(detailed = false, forceProbe = false) {
    await this.init();
    const now = Date.now();
    const shards = this.listShards();

    if (forceProbe || now - this.lastHealthScanAt > HEALTH_CACHE_TTL_MS) {
      await Promise.allSettled(shards.map((s) => s.ping()));
      this.lastHealthScanAt = Date.now();
    }

    let healthyCount = 0;
    let degradedCount = 0;
    let offlineCount = 0;
    const shardDetails = [];

    for (const s of shards) {
      if (s.status === 'healthy') healthyCount += 1;
      else if (s.status === 'degraded') degradedCount += 1;
      else offlineCount += 1;

      if (detailed) {
        let hostLabel = 'local-sqlite';
        try {
          if (s.url.startsWith('http')) {
            hostLabel = new URL(s.url).host;
          }
        } catch {
          hostLabel = s.shardId;
        }
        let quizCount = 0;
        let playerCount = 0;
        if (s.status !== 'offline') {
          try {
            const cntRes = await s.query(
              'SELECT (SELECT COUNT(*) FROM quizzes) AS q_cnt, (SELECT COUNT(*) FROM players) AS p_cnt',
              []
            );
            if (cntRes.rows && cntRes.rows[0]) {
              quizCount = Number(cntRes.rows[0].q_cnt || 0);
              playerCount = Number(cntRes.rows[0].p_cnt || 0);
            }
          } catch {
            // ignore count probe failure
          }
        }
        shardDetails.push({
          shardId: s.shardId,
          label: s.label,
          host: hostLabel,
          role: s.role,
          source: s.source,
          driver: s.driver,
          status: s.status,
          latencyMs: s.latencyMs,
          weight: s.weight,
          quizCount,
          playerCount,
          totalQueries: s.totalQueries,
          totalErrors: s.totalErrors,
          lastError: s.lastError || null,
          lastCheckedAt: s.lastCheckedAt || null
        });
      }
    }

    return {
      mode: this.mode,
      totalShards: shards.length,
      healthyShards: healthyCount,
      degradedShards: degradedCount,
      offlineShards: offlineCount,
      operational: healthyCount > 0,
      ...(detailed ? { shards: shardDetails } : {})
    };
  }

  close() {
    for (const s of this.shards.values()) {
      if (typeof s.close === 'function') {
        s.close();
      }
    }
  }
}

const cachedManagers = new Map();

export function getCommunityClusterManager(env = {}, options = {}) {
  if (options.fresh) {
    return new TursoClusterManager({ env, ...options });
  }
  const envConfigs = extractTursoEnvConfigs(env);
  const sig = envConfigs.map((c) => `${c.accountNumber}:${c.url}:${quickFingerprint(c.authToken)}`).join('|') || 'local-default';
  if (!cachedManagers.has(sig)) {
    cachedManagers.set(sig, new TursoClusterManager({ env, ...options }));
  }
  return cachedManagers.get(sig);
}

export function generateOpaqueId(prefix = 'id', bytes = 12) {
  return `${prefix}_${randomHex(bytes)}`;
}
