import {
  constantTimeEqualStrings,
  getEnvValue,
  hashPasswordPbkdf2,
  mintAdminToken,
  randomHex,
  sha256Hex,
  stripControlChars,
  verifyAdminToken,
  verifyPasswordPbkdf2
} from './multi-worker-shared.js';
import {
  generateOpaqueId,
  getCommunityClusterManager
} from './turso-cluster.js';
import {
  getUnreadNotificationCount,
  handleRewardsRoute,
  settleDueAuctions
} from './rewards-service.js';

export const COMMUNITY_CATEGORIES = [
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

export const COMMUNITY_DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
export const DIFFICULTY_POINT_RANGES = {
  Easy: { min: 1, max: 3, defaultPoints: 2 },
  Medium: { min: 3, max: 6, defaultPoints: 4 },
  Hard: { min: 6, max: 10, defaultPoints: 8 }
};
export const WRONG_ANSWER_PENALTY = 1;
export const POINTS_PER_QUESTION_ADDED = 2;
export const LEADERBOARD_CYCLE_MS = 4 * 24 * 60 * 60 * 1000;
export const LEADERBOARD_PRIZES = {
  first: 200,
  second: 100,
  third: 50,
  top15: 5
};

export function getLeaderboardPrizeForRank(rank) {
  const r = Number(rank);
  if (!Number.isInteger(r) || r < 1 || r > 15) return 0;
  if (r === 1) return LEADERBOARD_PRIZES.first;
  if (r === 2) return LEADERBOARD_PRIZES.second;
  if (r === 3) return LEADERBOARD_PRIZES.third;
  return LEADERBOARD_PRIZES.top15;
}

export const CALCULATOR_DAILY_TIMEZONE = 'Africa/Accra';
export const CALCULATOR_DAILY_REWARD_POINTS = 2;
export const CALCULATOR_DAILY_MAX_POINTS = 20;

export const VALID_CALCULATOR_SLUGS = new Set([
  'acsee-points-calculator','ai-business-name-generator','ai-gig-description-generator',
  'ai-paraphrasing-tool','ai-product-description-generator','ai-text-summarizer',
  'atar-calculator','australia-scholarship-finder','base64-encoder-decoder',
  'bece-aggregate-calculator','bece-cssps-placement-estimator','bmi-calculator',
  'body-fat-calculator','break-even-calculator','calorie-burn-calculator',
  'canada-gpa-calculator','canada-student-loan-repayment-calculator','canada-study-planner',
  'canada-university-admission-chance-calculator','compound-interest','currency-converter',
  'daily-calorie-needs-calculator','data-file-unit-converter','debt-payoff-calculator',
  'document-converter','exif-remover','form-four-gpa-calculator','freelance-rate-calculator',
  'germany-abitur-grade-calculator','germany-gpa-converter','ghana-nursing-training-admission-calculator',
  'ghana-university-gpa-calculator','gpa-calculator','healthy-weight-range-calculator',
  'hecs-help-repayment-calculator','hourly-to-salary','html-minifier','hydration-reminder-calculator',
  'icass-calculator','ideal-weight-calculator','igcse-alevel-gpa-converter','image-resizer-webp-converter',
  'invoice-receipt-generator','jamb-admission-chance-checker','jamb-score-calculator',
  'jamb-utme-aggregate-calculator','job-application-tracker','job-scam-checker','json-formatter-validator',
  'kcpe-performance-calculator','kcse-eligibility-tier-checker','kcse-grade-calculator',
  'kcse-kuccps-cluster-calculator','kenya-university-gpa-calculator','keyword-density-checker',
  'kuccps-cluster-points-calculator','loan-calculator','markdown-to-html-converter',
  'matric-sba-exam-calculator','meta-pixel-checker','mortgage-calculator','new-zealand-ncea-credits-calculator',
  'new-zealand-study-planner','nigerian-university-cgpa-calculator','norway-gpa-calculator',
  'nsfas-eligibility-checker','nsfas-tvet-allowance-calculator','olevel-subject-combination-checker',
  'online-shop-scam-checker','ovulation-cycle-calculator','password-generator','paye-calculator',
  'paypal-fee-calculator','percentage-calculator','ple-aggregate-calculator','post-utme-aggregate-calculator',
  'pricing-calculator','profit-margin-calculator','qr-code-generator','reading-time-speech-estimator',
  'rent-affordability','robots-txt-generator','roi-calculator','savings-calculator','seo-meta-generator',
  'south-africa-study-planner','south-african-aps-calculator','south-african-tvet-nated-calculator',
  'south-african-university-admission-calculator','startup-cost-calculator','student-loan-repayment-calculator',
  'switzerland-grade-calculator','switzerland-university-cost-calculator','tanzania-heslb-loan-calculator',
  'tanzania-university-admission-calculator','tanzania-university-gpa-calculator','tertiary-gpa-cgpa-calculator',
  'text-case-converter-cleanup','tvet-exam-target-mark-calculator','tvet-ncv-pass-calculator',
  'uace-points-calculator','ucas-points-calculator','uce-grade-calculator',
  'uganda-university-admission-calculator','uganda-university-cgpa-calculator','uk-a-level-grade-calculator',
  'uk-degree-classification-calculator','uk-gcse-grade-calculator','uk-student-loan-finance-calculator',
  'uneb-results-estimator','unit-converter','university-course-finder',
  'university-cutoff-eligibility-checker','waec-grade-calculator','wassce-aggregate-calculator',
  'water-intake-calculator','whatsapp-direct-link-qr-generator','xml-sitemap-builder',
  'zambia-grade-12-points-calculator','zambia-university-admission-calculator','zambia-university-gpa-calculator',
  'zimbabwe-study-timetable-generator','zimbabwe-university-entry-points-calculator',
  'zimbabwe-university-gpa-calculator','zimsec-alevel-points-calculator','zimsec-olevel-points-calculator'
]);

export function normalizeCalculatorSlug(rawSlug) {
  let clean = String(rawSlug || '').trim().toLowerCase();
  clean = clean.replace(/^https?:\/\/[^/]+/, '');
  clean = clean.split('?')[0].split('#')[0];
  clean = clean.replace(/^\/+|\/+$/g, '').replace(/\.html$/i, '');
  // Collapse localized prefixes (de/, fr/, es/, pt/, sw/) to canonical base calculator slug
  const parts = clean.split('/');
  if (parts.length === 2 && ['de', 'fr', 'es', 'pt', 'sw'].includes(parts[0])) {
    clean = parts[1];
  }
  return VALID_CALCULATOR_SLUGS.has(clean) ? clean : '';
}

export function getAccraDayKey(nowMs = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CALCULATOR_DAILY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(nowMs));
}

export function getNextAccraMidnightMs(nowMs = Date.now()) {
  const dayKey = getAccraDayKey(nowMs);
  const [y, m, d] = dayKey.split('-').map(Number);
  // Africa/Accra is permanently UTC+0 (GMT) with no DST transitions.
  return Date.UTC(y, m - 1, d + 1, 0, 0, 0, 0);
}

export async function getDailyCalculatorRewardStatus(cluster, player, rawSlug = '', now = Date.now()) {
  const dayKey = getAccraDayKey(now);
  const resetAt = getNextAccraMidnightMs(now);
  const calculatorSlug = rawSlug ? normalizeCalculatorSlug(rawSlug) : '';

  if (!player) {
    return {
      authenticated: false,
      timezone: CALCULATOR_DAILY_TIMEZONE,
      dayKey,
      resetAt,
      serverNow: now,
      rewardPerCalculator: CALCULATOR_DAILY_REWARD_POINTS,
      dailyMax: CALCULATOR_DAILY_MAX_POINTS,
      dailyPoints: 0,
      calculatorsClaimedCount: 0,
      remainingDailyPoints: CALCULATOR_DAILY_MAX_POINTS,
      calculatorSlug: calculatorSlug || null,
      claimedThisCalculator: false,
      claimedSlugs: [],
      player: null
    };
  }

  const coord = cluster.getCoordinator();
  const [totalRes, claimedRes] = await Promise.all([
    coord.query(
      'SELECT points_earned, calculators_count FROM calculator_daily_totals WHERE player_id = ? AND day_key = ?',
      [player.playerId, dayKey]
    ),
    coord.query(
      'SELECT calculator_slug FROM calculator_daily_rewards WHERE player_id = ? AND day_key = ? ORDER BY created_at DESC',
      [player.playerId, dayKey]
    )
  ]);

  const totalRow = totalRes.rows && totalRes.rows[0];
  const dailyPoints = Math.min(CALCULATOR_DAILY_MAX_POINTS, Math.max(0, Number(totalRow ? totalRow.points_earned : 0)));
  const claimedSlugs = (claimedRes.rows || []).map((r) => String(r.calculator_slug || ''));
  const claimedThisCalculator = Boolean(calculatorSlug && claimedSlugs.includes(calculatorSlug));

  return {
    authenticated: true,
    timezone: CALCULATOR_DAILY_TIMEZONE,
    dayKey,
    resetAt,
    serverNow: now,
    rewardPerCalculator: CALCULATOR_DAILY_REWARD_POINTS,
    dailyMax: CALCULATOR_DAILY_MAX_POINTS,
    dailyPoints,
    calculatorsClaimedCount: claimedSlugs.length,
    remainingDailyPoints: Math.max(0, CALCULATOR_DAILY_MAX_POINTS - dailyPoints),
    calculatorSlug: calculatorSlug || null,
    claimedThisCalculator,
    claimedSlugs,
    player
  };
}

export async function claimDailyCalculatorReward(cluster, player, rawSlug, now = Date.now()) {
  const calculatorSlug = normalizeCalculatorSlug(rawSlug);
  if (!calculatorSlug) {
    return { ok: false, status: 400, error: 'Unsupported or invalid calculator identifier.' };
  }

  await settleDueLeaderboardCycle(cluster, now);
  const coord = cluster.getCoordinator();
  const dayKey = getAccraDayKey(now);
  const resetAt = getNextAccraMidnightMs(now);

  const txResult = await coord.withTransaction(async (tx) => {
    await tx.query(
      `INSERT OR IGNORE INTO calculator_daily_totals (player_id, day_key, points_earned, calculators_count, updated_at)
       VALUES (?, ?, 0, 0, ?)`,
      [player.playerId, dayKey, now]
    );

    const existingClaimRes = await tx.query(
      'SELECT points_awarded FROM calculator_daily_rewards WHERE player_id = ? AND day_key = ? AND calculator_slug = ?',
      [player.playerId, dayKey, calculatorSlug]
    );
    const totalRes = await tx.query(
      'SELECT points_earned, calculators_count FROM calculator_daily_totals WHERE player_id = ? AND day_key = ?',
      [player.playerId, dayKey]
    );
    const currentDailyPoints = Math.min(
      CALCULATOR_DAILY_MAX_POINTS,
      Math.max(0, Number((totalRes.rows && totalRes.rows[0] && totalRes.rows[0].points_earned) || 0))
    );
    const currentCount = Math.max(0, Number((totalRes.rows && totalRes.rows[0] && totalRes.rows[0].calculators_count) || 0));

    if (existingClaimRes.rows && existingClaimRes.rows.length > 0) {
      return {
        rewarded: false,
        reason: 'already_claimed_today',
        pointsAwarded: 0,
        dailyPoints: currentDailyPoints,
        calculatorsClaimedCount: currentCount,
        claimedThisCalculator: true
      };
    }

    const remainingBefore = Math.max(0, CALCULATOR_DAILY_MAX_POINTS - currentDailyPoints);
    if (remainingBefore <= 0) {
      return {
        rewarded: false,
        reason: 'daily_cap_reached',
        pointsAwarded: 0,
        dailyPoints: currentDailyPoints,
        calculatorsClaimedCount: currentCount,
        claimedThisCalculator: false
      };
    }

    const awardPoints = Math.min(CALCULATOR_DAILY_REWARD_POINTS, remainingBefore);

    const insertClaimRes = await tx.query(
      `INSERT OR IGNORE INTO calculator_daily_rewards (player_id, day_key, calculator_slug, points_awarded, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [player.playerId, dayKey, calculatorSlug, awardPoints, now]
    );
    if (!insertClaimRes.rowsAffected) {
      return {
        rewarded: false,
        reason: 'already_claimed_today',
        pointsAwarded: 0,
        dailyPoints: currentDailyPoints,
        calculatorsClaimedCount: currentCount,
        claimedThisCalculator: true
      };
    }

    const updateTotalRes = await tx.query(
      `UPDATE calculator_daily_totals
       SET points_earned = points_earned + ?,
           calculators_count = calculators_count + 1,
           updated_at = ?
       WHERE player_id = ? AND day_key = ? AND points_earned + ? <= ?`,
      [awardPoints, now, player.playerId, dayKey, awardPoints, CALCULATOR_DAILY_MAX_POINTS]
    );
    if (!updateTotalRes.rowsAffected) {
      // Throw inside transaction so the inserted claim row rolls back atomically.
      const capErr = new Error('Daily calculator reward cap exceeded');
      capErr.code = 'DAILY_CAP_RACE';
      throw capErr;
    }

    await tx.query(
      `UPDATE player_directory
       SET total_points = total_points + ?,
           cycle_points = cycle_points + ?,
           updated_at = ?,
           last_seen_at = ?
       WHERE player_id = ?`,
      [awardPoints, awardPoints, now, now, player.playerId]
    );

    const freshRes = await tx.query(
      'SELECT total_points, cycle_points, reserved_points FROM player_directory WHERE player_id = ?',
      [player.playerId]
    );
    const fresh = (freshRes.rows && freshRes.rows[0]) || {};
    const totalAfter = Math.max(0, Number(fresh.total_points ?? (Number(player.totalPoints || 0) + awardPoints)));
    const cycleAfter = Math.max(0, Number(fresh.cycle_points ?? (Number(player.cyclePoints || 0) + awardPoints)));
    const reservedAfter = Math.max(0, Number(fresh.reserved_points ?? Number(player.reservedPoints || 0)));

    await tx.query(
      `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
       VALUES (?, ?, 'calculator_daily_reward', ?, ?, ?, 'calculator', ?, ?, ?)`,
      [
        generateOpaqueId('tx', 10),
        player.playerId,
        awardPoints,
        totalAfter,
        reservedAfter,
        `${dayKey}:${calculatorSlug}`,
        `Daily calculator reward: ${calculatorSlug} (${currentDailyPoints + awardPoints}/${CALCULATOR_DAILY_MAX_POINTS})`,
        now
      ]
    );

    return {
      rewarded: true,
      reason: 'awarded',
      pointsAwarded: awardPoints,
      dailyPoints: currentDailyPoints + awardPoints,
      calculatorsClaimedCount: currentCount + 1,
      claimedThisCalculator: true,
      totalAfter,
      cycleAfter,
      reservedAfter
    };
  }).catch((err) => {
    if (err && err.code === 'DAILY_CAP_RACE') {
      return {
        rewarded: false,
        reason: 'daily_cap_reached',
        pointsAwarded: 0,
        dailyPoints: CALCULATOR_DAILY_MAX_POINTS,
        calculatorsClaimedCount: Math.ceil(CALCULATOR_DAILY_MAX_POINTS / CALCULATOR_DAILY_REWARD_POINTS),
        claimedThisCalculator: false
      };
    }
    throw err;
  });

  if (txResult.rewarded) {
    const homeShard = cluster.getShard(player.homeShardId);
    if (homeShard) {
      const syncPromise = homeShard.query(
        'UPDATE players SET total_points = ?, cycle_points = ?, reserved_points = ?, updated_at = ?, last_seen_at = ? WHERE player_id = ?',
        [txResult.totalAfter, txResult.cycleAfter, txResult.reservedAfter, now, now, player.playerId]
      );
      if (homeShard.shardId !== coord.shardId) {
        await Promise.allSettled([syncPromise]);
      } else {
        await syncPromise;
      }
    }
  }

  const totalPoints = txResult.rewarded ? txResult.totalAfter : Math.max(0, Number(player.totalPoints || 0));
  const cyclePoints = txResult.rewarded ? txResult.cycleAfter : Math.max(0, Number(player.cyclePoints || 0));
  const reservedPoints = txResult.rewarded ? txResult.reservedAfter : Math.max(0, Number(player.reservedPoints || 0));

  return {
    ok: true,
    status: txResult.rewarded ? 201 : 200,
    data: {
      rewarded: txResult.rewarded,
      reason: txResult.reason,
      pointsAwarded: txResult.pointsAwarded,
      calculatorSlug,
      timezone: CALCULATOR_DAILY_TIMEZONE,
      dayKey,
      resetAt,
      serverNow: now,
      rewardPerCalculator: CALCULATOR_DAILY_REWARD_POINTS,
      dailyMax: CALCULATOR_DAILY_MAX_POINTS,
      dailyPoints: txResult.dailyPoints,
      calculatorsClaimedCount: txResult.calculatorsClaimedCount,
      remainingDailyPoints: Math.max(0, CALCULATOR_DAILY_MAX_POINTS - txResult.dailyPoints),
      claimedThisCalculator: txResult.claimedThisCalculator,
      player: {
        ...player,
        totalPoints,
        cyclePoints,
        reservedPoints,
        availablePoints: Math.max(0, totalPoints - reservedPoints)
      }
    }
  };
}

export const ALLOWED_EXPIRY_DAYS = [1, 3, 7, 14, 30];
export const NEVER_EXPIRES_AT = 4102444800000; // 2100-01-01T00:00:00.000Z
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const CREATOR_BONUS_PER_SOLVER = 2;
const CREATOR_BONUS_CAP_PER_QUIZ = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ADMIN_SETTING_PASSWORD_HASH = 'admin_password_hash';
const ADMIN_SETTING_SESSION_SECRET = 'admin_session_secret';
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';
const GROQ_PREFERRED_MODELS = [
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
  'groq/compound-mini'
];
const GROQ_MODEL_CACHE = new Map();
const GROQ_MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

function sanitizeText(raw, maxLen = 200) {
  return stripControlChars(raw).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeDisplayName(raw) {
  const cleaned = sanitizeText(raw, 24);
  if (cleaned.length < 2 || cleaned.length > 24) return null;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]*$/.test(cleaned)) return null;
  const lower = cleaned.toLowerCase();
  if (lower === 'admin' || lower === 'system' || lower === 'moderator' || lower === 'afriwidget') {
    return null;
  }
  return cleaned;
}

function defaultDisplayName() {
  const suffix = randomHex(2).toUpperCase();
  return `Learner_${suffix}`;
}

function generateRecoveryCodeString() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `AFRI-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function normalizeRecoveryCodeInput(raw) {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 16 && clean.startsWith('AFRI')) {
    return clean;
  }
  if (clean.length === 12) {
    return `AFRI${clean}`;
  }
  return '';
}

async function hashRecoveryCode(normalizedCode) {
  return sha256Hex(`afriwidget-community-recovery-v1:${normalizedCode}`);
}

function getDifficultyPointRange(difficulty) {
  return DIFFICULTY_POINT_RANGES[difficulty] || DIFFICULTY_POINT_RANGES.Easy;
}

function sanitizeAdminCreatorName(raw) {
  const cleaned = sanitizeText(raw, 24);
  if (cleaned.length < 2 || cleaned.length > 24) return 'AfriWidget';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]*$/.test(cleaned)) return 'AfriWidget';
  return cleaned;
}

function configuredGroqKeys(env = {}) {
  const candidates = [];
  const explicitNames = [
    'GROQ_API_KEY',
    'GROQ_KEY',
    'GROQ_API_TOKEN',
    'GROQ_TOKEN',
    'GROQ_SECRET',
    ...Array.from({ length: 10 }, (_, i) => `GROQ_API_KEY_${i + 1}`),
    ...Array.from({ length: 10 }, (_, i) => `GROQ_KEY_${i + 1}`)
  ];

  for (const name of explicitNames) {
    const val = getEnvValue(env, name);
    if (val) candidates.push(val);
  }

  const scanSource = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (/groq/i.test(k) && typeof v === 'string') {
        candidates.push(v);
      }
    }
  };
  scanSource(env);
  if (typeof globalThis.process !== 'undefined' && globalThis.process && globalThis.process.env) {
    scanSource(globalThis.process.env);
  }

  const cleaned = candidates
    .map((val) => String(val).replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
  return [...new Set(cleaned)];
}

async function getGroqModelsForKey(apiKey) {
  const cached = GROQ_MODEL_CACHE.get(apiKey);
  if (cached && Date.now() - cached.timestamp < GROQ_MODEL_CACHE_TTL_MS) {
    return cached.models;
  }

  const ignored = [/whisper/i, /guard/i, /embed/i, /orpheus/i, /safeguard/i, /tts/i, /playai/i];
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, 6000) : null;
  try {
    const res = await fetch(GROQ_MODELS_URL, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller ? controller.signal : undefined
    });
    if (res.ok) {
      const data = await res.json();
      const rawIds = Array.isArray(data && data.data) ? data.data.map((m) => m && m.id) : [];
      const chatModels = rawIds.filter((id) => typeof id === 'string' && !ignored.some((rx) => rx.test(id)));
      chatModels.sort((a, b) => {
        const idxA = GROQ_PREFERRED_MODELS.indexOf(a);
        const idxB = GROQ_PREFERRED_MODELS.indexOf(b);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return a.localeCompare(b);
      });
      if (chatModels.length > 0) {
        GROQ_MODEL_CACHE.set(apiKey, { models: chatModels, timestamp: Date.now() });
        return chatModels;
      }
    }
  } catch {
    // fallback to preferred list
  } finally {
    if (timer) clearTimeout(timer);
  }

  GROQ_MODEL_CACHE.set(apiKey, { models: [...GROQ_PREFERRED_MODELS], timestamp: Date.now() });
  return [...GROQ_PREFERRED_MODELS];
}

function cleanGroqJsonPayload(rawText) {
  let text = String(rawText || '').trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  text = text.replace(/<think>[\s\S]*$/gi, '');
  text = text.replace(/<\/think>/gi, '');
  text = text.trim();

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(text);
}

function normalizeGeneratedQuiz(parsed, opts) {
  const { category, difficulty, questionCount, pointsPerQuestion, expiryDays, topic } = opts;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('AI response did not return a JSON object.');
  }

  const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
  const cleanQuestions = [];

  for (let i = 0; i < rawQuestions.length && cleanQuestions.length < questionCount; i++) {
    const item = rawQuestions[i];
    if (!item || typeof item !== 'object') continue;

    const prompt = sanitizeText(item.prompt || item.question || '', 240);
    if (prompt.length < 6) continue;

    const rawOptions = Array.isArray(item.options) ? item.options : [];
    const seen = new Set();
    const dedupedOptions = [];
    let mappedCorrectIndex = -1;
    const rawCorrectIdx = Number(item.correctIndex);

    for (let j = 0; j < rawOptions.length && dedupedOptions.length < 4; j++) {
      const optText = sanitizeText(rawOptions[j], 120);
      if (!optText) continue;
      const lower = optText.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      if (j === rawCorrectIdx) {
        mappedCorrectIndex = dedupedOptions.length;
      }
      dedupedOptions.push(optText);
    }

    if (dedupedOptions.length < 2) continue;
    if (mappedCorrectIndex < 0 || mappedCorrectIndex >= dedupedOptions.length) {
      continue;
    }

    cleanQuestions.push({
      prompt,
      options: dedupedOptions,
      correctIndex: mappedCorrectIndex,
      pointsValue: pointsPerQuestion
    });
  }

  if (cleanQuestions.length < questionCount) {
    throw new Error(`AI generated ${cleanQuestions.length} valid questions out of ${questionCount} requested.`);
  }

  const fallbackTitle = topic ? `${topic} (${category})` : `${category} ${difficulty} Quiz`;
  const title = sanitizeText(parsed.title || fallbackTitle, 90);
  const finalTitle = title.length >= 4 ? title : sanitizeText(fallbackTitle, 90);
  const description = sanitizeText(
    parsed.description || `Test your ${category.toLowerCase()} skills with ${cleanQuestions.length} ${difficulty.toLowerCase()} questions.`,
    220
  );
  const pointsReward = cleanQuestions.reduce((sum, q) => sum + q.pointsValue, 0);

  return {
    title: finalTitle,
    description,
    category,
    difficulty,
    expiryDays,
    pointsPerQuestion,
    pointsReward,
    questionCount: cleanQuestions.length,
    questions: cleanQuestions
  };
}

async function generateQuizWithGroq(env, opts) {
  const keys = configuredGroqKeys(env);
  if (keys.length === 0) {
    const err = new Error('Groq API key is not configured on the server. Add GROQ_API_KEY in your environment variables to generate quizzes.');
    err.status = 503;
    err.code = 'GROQ_NOT_CONFIGURED';
    throw err;
  }

  const { category, difficulty, questionCount, pointsPerQuestion, expiryDays, topic } = opts;
  const difficultyGuide = difficulty === 'Easy'
    ? 'foundational, clear, and accessible questions suited for learners building core confidence'
    : difficulty === 'Hard'
      ? 'challenging, analytical, and advanced questions requiring deeper subject mastery'
      : 'moderately challenging questions balancing conceptual understanding and practical application';

  const topicInstruction = topic
    ? `Specific focus topic inside ${category}: "${topic}". Keep all questions tightly aligned with this topic.`
    : `Cover interesting, well-balanced concepts across ${category}.`;

  const systemPrompt = [
    'You are AfriWidget\'s senior educational quiz author.',
    'Return ONLY a valid JSON object matching the exact schema requested, with no markdown code fences, no <think> tags, and no extra commentary.',
    'Do NOT use LaTeX delimiters (such as $, $$, \\frac, \\text). Write clear plain text using standard Unicode math/science symbols (+, -, ×, ÷, =, ², √, π, °).',
    'Every question must be factually accurate, unambiguous, have 4 distinct plausible options, and exactly 1 indisputable correct option.'
  ].join(' ');

  const userPrompt = [
    `Generate a ${difficulty} difficulty multiple-choice quiz for the category "${category}".`,
    topicInstruction,
    `Difficulty target: ${difficultyGuide}.`,
    `Exact number of questions required: ${questionCount}.`,
    'Output JSON schema:',
    '{',
    '  "title": "Concise engaging quiz title (5 to 75 characters)",',
    '  "description": "One clear sentence summarizing what learners will test (under 180 characters)",',
    '  "questions": [',
    '    {',
    '      "prompt": "Clear question text (10 to 210 characters)",',
    '      "options": ["Option A", "Option B", "Option C", "Option D"],',
    '      "correctIndex": 0',
    '    }',
    '  ]',
    '}',
    `Rules: Generate EXACTLY ${questionCount} objects in "questions". Each question must have 4 distinct non-empty strings in "options" (under 100 chars each) and an integer "correctIndex" (0, 1, 2, or 3). Vary correctIndex naturally across 0, 1, 2, and 3.`
  ].join('\n');

  let lastErrorMsg = 'Failed to generate quiz with Groq.';

  for (const key of keys) {
    const modelsToTry = (await getGroqModelsForKey(key)).slice(0, 5);
    for (const model of modelsToTry) {
      for (const useJsonMode of [true, false]) {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, 28000) : null;
        try {
          const payload = {
            model,
            temperature: 0.4,
            max_tokens: Math.min(4096, Math.max(900, questionCount * 220 + 350)),
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ]
          };
          if (useJsonMode) {
            payload.response_format = { type: 'json_object' };
          }

          const response = await fetch(GROQ_CHAT_URL, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${key}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload),
            signal: controller ? controller.signal : undefined
          });

          if (!response.ok) {
            const errText = await response.text().catch(() => '');
            if (response.status === 401) {
              lastErrorMsg = 'Configured Groq API key was rejected (401).';
              break;
            }
            if (useJsonMode && response.status === 400 && /response_format|json_object/i.test(errText)) {
              continue;
            }
            lastErrorMsg = `Groq model ${model} returned status ${response.status}.`;
            break;
          }

          const data = await response.json();
          const rawContent = data && data.choices && data.choices[0] && data.choices[0].message
            ? data.choices[0].message.content
            : '';
          const parsed = cleanGroqJsonPayload(rawContent);
          const draft = normalizeGeneratedQuiz(parsed, {
            category,
            difficulty,
            questionCount,
            pointsPerQuestion,
            expiryDays,
            topic
          });
          return { draft, modelUsed: model };
        } catch (err) {
          lastErrorMsg = err && err.message ? String(err.message) : lastErrorMsg;
          if (!useJsonMode) break;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    }
  }

  const err = new Error(lastErrorMsg);
  err.status = 502;
  err.code = 'GROQ_GENERATION_FAILED';
  throw err;
}

function validateStructuredQuizInput(body, options = {}) {
  if (!body || typeof body !== 'object') {
    return { error: 'Invalid JSON payload.' };
  }
  const { allowNoExpiry = false, defaultExpiryDays = 7 } = options;
  const title = sanitizeText(body.title, 90);
  if (title.length < 4) {
    return { error: 'Quiz title must be at least 4 characters long.' };
  }
  const description = sanitizeText(
    body.description || 'Test your knowledge! Answer all questions correctly and earn points.',
    220
  );
  const category = COMMUNITY_CATEGORIES.includes(body.category) ? body.category : '';
  if (!category) {
    return { error: 'Please select a valid quiz category.' };
  }
  const difficulty = COMMUNITY_DIFFICULTIES.includes(body.difficulty) ? body.difficulty : '';
  if (!difficulty) {
    return { error: 'Difficulty must be Easy, Medium, or Hard.' };
  }
  const pointRange = getDifficultyPointRange(difficulty);
  const hasExpiryInput = body.expiryDays !== undefined && body.expiryDays !== null && body.expiryDays !== '';
  const rawExpiry = hasExpiryInput ? Number(body.expiryDays) : defaultExpiryDays;
  const expiryDays = allowNoExpiry && rawExpiry === 0
    ? 0
    : (ALLOWED_EXPIRY_DAYS.includes(rawExpiry) ? rawExpiry : defaultExpiryDays);

  const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
  if (rawQuestions.length < 1 || rawQuestions.length > 20) {
    return { error: 'A quiz must contain between 1 and 20 structured questions.' };
  }

  const cleanQuestions = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];
    if (!q || typeof q !== 'object') {
      return { error: `Question ${i + 1} is malformed.` };
    }
    const prompt = sanitizeText(q.prompt, 240);
    if (prompt.length < 3) {
      return { error: `Question ${i + 1} prompt must be at least 3 characters.` };
    }
    const rawOptions = Array.isArray(q.options) ? q.options : [];
    const options = rawOptions.map((o) => sanitizeText(o, 120)).filter(Boolean);
    if (options.length < 2 || options.length > 4) {
      return { error: `Question ${i + 1} must have 2 to 4 non-empty answer options.` };
    }
    const correctIndex = Number(q.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return { error: `Question ${i + 1} must specify a valid correct answer option.` };
    }
    const rawPoints = q.pointsValue !== undefined && q.pointsValue !== null && q.pointsValue !== ''
      ? Number(q.pointsValue)
      : NaN;
    if (!Number.isInteger(rawPoints) || rawPoints < pointRange.min || rawPoints > pointRange.max) {
      return {
        error: `Question ${i + 1} points for ${difficulty} quizzes must be an integer between ${pointRange.min} and ${pointRange.max}.`
      };
    }
    cleanQuestions.push({ prompt, options, correctIndex, pointsValue: rawPoints });
  }

  const pointsReward = cleanQuestions.reduce((sum, item) => sum + item.pointsValue, 0);
  return {
    title,
    description,
    category,
    difficulty,
    expiryDays,
    cleanQuestions,
    pointsReward
  };
}

async function persistQuizToCluster(cluster, coord, input) {
  const {
    title,
    description,
    category,
    difficulty,
    expiryDays,
    cleanQuestions,
    pointsReward,
    creatorId,
    creatorName
  } = input;

  const quizId = generateOpaqueId('qz', 10);
  const now = Date.now();
  const expiresAt = Number(expiryDays) === 0
    ? NEVER_EXPIRES_AT
    : now + expiryDays * 24 * 60 * 60 * 1000;

  const shardStatements = [
    {
      sql: `INSERT INTO quizzes (quiz_id, title, description, category, difficulty, question_count, points_reward, expiry_days, expires_at, creator_id, creator_name, attempts_count, likes_count, comments_count, creator_bonus_awarded, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?)`,
      args: [
        quizId,
        title,
        description,
        category,
        difficulty,
        cleanQuestions.length,
        pointsReward,
        expiryDays,
        expiresAt,
        creatorId,
        creatorName,
        now
      ]
    }
  ];

  for (let i = 0; i < cleanQuestions.length; i++) {
    const cq = cleanQuestions[i];
    shardStatements.push({
      sql: `INSERT INTO quiz_questions (question_id, quiz_id, sort_order, prompt, options_json, correct_index, points_value)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        generateOpaqueId('qq', 8),
        quizId,
        i,
        cq.prompt,
        JSON.stringify(cq.options),
        cq.correctIndex,
        cq.pointsValue
      ]
    });
  }

  let hostShard = await cluster.selectWritableShard(true);
  try {
    await hostShard.batch(shardStatements);
  } catch (shardErr) {
    if (hostShard.shardId === coord.shardId) {
      throw shardErr;
    }
    hostShard = coord;
    await hostShard.batch(shardStatements);
  }

  await coord.query(
    `INSERT INTO quiz_directory (quiz_id, host_shard_id, title, description, category, difficulty, question_count, points_reward, expiry_days, expires_at, creator_id, creator_name, attempts_count, likes_count, comments_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)`,
    [
      quizId,
      hostShard.shardId,
      title,
      description,
      category,
      difficulty,
      cleanQuestions.length,
      pointsReward,
      expiryDays,
      expiresAt,
      creatorId,
      creatorName,
      now
    ]
  );

  return {
    quizId,
    hostShardId: hostShard.shardId,
    title,
    description,
    category,
    difficulty,
    questionCount: cleanQuestions.length,
    pointsReward,
    expiryDays,
    expiresAt,
    creatorId,
    creatorName,
    createdAt: now
  };
}

function isAllowedOrigin(origin, request) {
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    const originHost = parsedOrigin.hostname.toLowerCase();
    const reqUrl = request && request.url ? new URL(request.url) : null;
    if (reqUrl) {
      if (parsedOrigin.origin === reqUrl.origin) return true;
      if (originHost === reqUrl.hostname.toLowerCase()) return true;
    }
    const xfHostRaw = request && request.headers ? request.headers.get('x-forwarded-host') : '';
    if (xfHostRaw) {
      const xfHostname = String(xfHostRaw).split(',')[0].trim().split(':')[0].toLowerCase();
      if (xfHostname && originHost === xfHostname) return true;
    }
    return (
      originHost === 'afriwidget.com' ||
      originHost.endsWith('.afriwidget.com') ||
      originHost.endsWith('.pages.dev') ||
      originHost.endsWith('.run.app') ||
      originHost === 'localhost' ||
      originHost === '127.0.0.1' ||
      originHost === '[::1]'
    );
  } catch {
    return false;
  }
}

function buildJsonResponse(body, status = 200, request = null) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Robots-Tag': 'noindex, nofollow',
    'Vary': 'Origin'
  };
  const origin = request && request.headers ? request.headers.get('origin') : null;
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Afri-Player-Id, X-Afri-Player-Key, X-Idempotency-Key';
  }
  if (status === 204 || status === 304) {
    return new Response(null, { status, headers });
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function readJsonBody(request, maxBytes = 100000) {
  try {
    const text = await request.text();
    if (!text) return {};
    if (text.length > maxBytes) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function getClientIp(request) {
  if (!request || !request.headers) return 'unknown';
  const cf = request.headers.get('cf-connecting-ip');
  if (cf && cf.trim()) return cf.trim();
  const xff = request.headers.get('x-forwarded-for');
  if (xff && xff.trim()) return xff.split(',')[0].trim();
  return 'unknown';
}

async function checkRateLimit(shard, eventKey, maxEvents, windowMs) {
  const now = Date.now();
  const cutoff = now - windowMs;
  try {
    await shard.query('DELETE FROM rate_events WHERE event_key = ? AND created_at < ?', [eventKey, cutoff]);
    const res = await shard.query(
      'SELECT COUNT(*) AS cnt FROM rate_events WHERE event_key = ? AND created_at >= ?',
      [eventKey, cutoff]
    );
    const cnt = Number(res.rows && res.rows[0] ? res.rows[0].cnt : 0);
    if (cnt >= maxEvents) {
      return false;
    }
    await shard.query('INSERT INTO rate_events (event_key, created_at) VALUES (?, ?)', [eventKey, now]);
    return true;
  } catch {
    return true;
  }
}

async function authenticatePlayer(cluster, request) {
  const playerId = String(request.headers.get('x-afri-player-id') || '').trim();
  const playerKey = String(request.headers.get('x-afri-player-key') || '').trim();
  if (!/^ply_[0-9a-f]{16,48}$/i.test(playerId) || !/^[0-9a-f]{32,96}$/i.test(playerKey)) {
    return null;
  }
  const coord = cluster.getCoordinator();
  const res = await coord.query(
    `SELECT player_id, home_shard_id, display_name, browser_token_hash, recovery_hash,
            total_points, cycle_points, reserved_points, quizzes_answered, quizzes_published, correct_answers, created_at, last_seen_at
     FROM player_directory WHERE player_id = ?`,
    [playerId]
  );
  const row = res.rows && res.rows[0];
  if (!row) return null;
  const presentedHash = await sha256Hex(playerKey);
  if (!constantTimeEqualStrings(presentedHash, row.browser_token_hash)) {
    return null;
  }
  const totalPoints = Number(row.total_points || 0);
  const cyclePoints = Math.max(0, Number(row.cycle_points || 0));
  const reservedPoints = Math.max(0, Number(row.reserved_points || 0));
  return {
    playerId: row.player_id,
    homeShardId: row.home_shard_id,
    displayName: row.display_name,
    hasRecoveryCode: Boolean(row.recovery_hash),
    totalPoints,
    cyclePoints,
    reservedPoints,
    availablePoints: Math.max(0, totalPoints - reservedPoints),
    quizzesAnswered: Number(row.quizzes_answered || 0),
    quizzesPublished: Number(row.quizzes_published || 0),
    correctAnswers: Number(row.correct_answers || 0),
    createdAt: Number(row.created_at || 0),
    lastSeenAt: Number(row.last_seen_at || 0)
  };
}

function ordinalRank(rank) {
  const n = Number(rank);
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

export async function settleDueLeaderboardCycle(cluster, now = Date.now()) {
  const coord = cluster.getCoordinator();
  const txResult = await coord.withTransaction(async (tx) => {
    const latestRes = await tx.query(
      'SELECT * FROM leaderboard_cycles ORDER BY cycle_number DESC LIMIT 1',
      []
    );
    const latest = latestRes.rows && latestRes.rows[0];

    if (!latest) {
      // Seed Cycle 1 from existing player scores so current standings carry into the first 4-day season.
      await tx.query(
        'UPDATE player_directory SET cycle_points = total_points WHERE cycle_points = 0 AND total_points > 0',
        []
      );
      const endsAt = now + LEADERBOARD_CYCLE_MS;
      await tx.query(
        `INSERT OR IGNORE INTO leaderboard_cycles (cycle_number, started_at, ends_at, settled_at, status, winners_count, total_prize_points)
         VALUES (1, ?, ?, NULL, 'active', 0, 0)`,
        [now, endsAt]
      );
      return { initialized: true, settled: false, cycleNumber: 1, endsAt, winners: [] };
    }

    if (latest.status !== 'active' || Number(latest.ends_at) > now) {
      return {
        initialized: false,
        settled: false,
        cycleNumber: Number(latest.cycle_number),
        endsAt: Number(latest.ends_at),
        winners: []
      };
    }

    const cycleNumber = Number(latest.cycle_number);
    const claimRes = await tx.query(
      `UPDATE leaderboard_cycles SET status = 'settling' WHERE cycle_number = ? AND status = 'active'`,
      [cycleNumber]
    );
    if (!claimRes.rowsAffected) {
      return { initialized: false, settled: false, cycleNumber, endsAt: Number(latest.ends_at), winners: [] };
    }

    const topRes = await tx.query(
      `SELECT player_id, home_shard_id, display_name, cycle_points, total_points, reserved_points
       FROM player_directory
       WHERE cycle_points > 0
       ORDER BY cycle_points DESC, quizzes_answered DESC, created_at ASC, player_id ASC
       LIMIT 15`,
      []
    );

    const winners = [];
    let totalPrizePoints = 0;
    for (let i = 0; i < (topRes.rows || []).length; i++) {
      const row = topRes.rows[i];
      const rank = i + 1;
      const prize = getLeaderboardPrizeForRank(rank);
      if (prize <= 0) continue;

      const updatedTotal = Number(row.total_points || 0) + prize;
      const reservedAfter = Math.max(0, Number(row.reserved_points || 0));
      const playerCyclePts = Math.max(0, Number(row.cycle_points || 0));

      await tx.query(
        'UPDATE player_directory SET total_points = ?, updated_at = ? WHERE player_id = ?',
        [updatedTotal, now, row.player_id]
      );
      await tx.query(
        `INSERT INTO leaderboard_cycle_winners (cycle_number, rank, player_id, player_name, cycle_points, prize_points, awarded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [cycleNumber, rank, row.player_id, row.display_name, playerCyclePts, prize, now]
      );
      await tx.query(
        `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
         VALUES (?, ?, 'leaderboard_prize', ?, ?, ?, 'leaderboard_cycle', ?, ?, ?)`,
        [
          generateOpaqueId('tx', 10),
          row.player_id,
          prize,
          updatedTotal,
          reservedAfter,
          String(cycleNumber),
          `Season ${cycleNumber} leaderboard prize (${ordinalRank(rank)} place)`,
          now
        ]
      );
      await tx.query(
        `INSERT INTO user_notifications (notification_id, player_id, kind, title, message, ref_type, ref_id, is_read, created_at)
         VALUES (?, ?, 'leaderboard_prize', ?, ?, 'leaderboard_cycle', ?, 0, ?)`,
        [
          generateOpaqueId('ntf', 10),
          row.player_id,
          `Season ${cycleNumber} Winner: ${ordinalRank(rank)} Place`,
          `Congratulations! You finished ${ordinalRank(rank)} in Season ${cycleNumber} with ${playerCyclePts} season points and won +${prize} points.`,
          String(cycleNumber),
          now
        ]
      );

      totalPrizePoints += prize;
      winners.push({
        rank,
        playerId: row.player_id,
        homeShardId: row.home_shard_id,
        playerName: row.display_name,
        cyclePoints: playerCyclePts,
        prizePoints: prize,
        updatedTotalPoints: updatedTotal,
        reservedPoints: reservedAfter
      });
    }

    await tx.query(
      `UPDATE leaderboard_cycles
       SET status = 'settled', settled_at = ?, winners_count = ?, total_prize_points = ?
       WHERE cycle_number = ?`,
      [now, winners.length, totalPrizePoints, cycleNumber]
    );

    // Reset only the 4-day leaderboard score; keep wallet total_points & reserved_points intact.
    await tx.query('UPDATE player_directory SET cycle_points = 0', []);

    const nextCycleNumber = cycleNumber + 1;
    const rawNextEnds = Number(latest.ends_at) + LEADERBOARD_CYCLE_MS;
    const nextEndsAt = rawNextEnds > now ? rawNextEnds : now + LEADERBOARD_CYCLE_MS;
    await tx.query(
      `INSERT INTO leaderboard_cycles (cycle_number, started_at, ends_at, settled_at, status, winners_count, total_prize_points)
       VALUES (?, ?, ?, NULL, 'active', 0, 0)`,
      [nextCycleNumber, now, nextEndsAt]
    );

    return {
      initialized: false,
      settled: true,
      settledCycleNumber: cycleNumber,
      cycleNumber: nextCycleNumber,
      endsAt: nextEndsAt,
      winners
    };
  });

  if (txResult.settled) {
    const syncTasks = [];
    if (typeof cluster.getAllShards === 'function') {
      for (const shard of cluster.getAllShards()) {
        if (shard && shard.enabled !== false) {
          syncTasks.push(shard.query('UPDATE players SET cycle_points = 0', []));
        }
      }
    }
    for (const w of txResult.winners) {
      const shard = w.homeShardId ? cluster.getShard(w.homeShardId) : null;
      if (shard) {
        syncTasks.push(
          shard.query(
            'UPDATE players SET total_points = ?, reserved_points = ?, cycle_points = 0, updated_at = ? WHERE player_id = ?',
            [w.updatedTotalPoints, w.reservedPoints, now, w.playerId]
          )
        );
      }
    }
    if (syncTasks.length > 0) {
      await Promise.allSettled(syncTasks);
    }
  } else if (txResult.initialized) {
    const syncTasks = [];
    if (typeof cluster.getAllShards === 'function') {
      for (const shard of cluster.getAllShards()) {
        if (shard && shard.enabled !== false) {
          syncTasks.push(
            shard.query(
              'UPDATE players SET cycle_points = total_points WHERE cycle_points = 0 AND total_points > 0',
              []
            )
          );
        }
      }
    }
    if (syncTasks.length > 0) {
      await Promise.allSettled(syncTasks);
    }
  }

  return txResult;
}

async function getLeaderboardCycleInfo(coord, now = Date.now()) {
  const [activeRes, lastRes] = await Promise.all([
    coord.query(
      "SELECT * FROM leaderboard_cycles WHERE status = 'active' ORDER BY cycle_number DESC LIMIT 1",
      []
    ),
    coord.query(
      "SELECT * FROM leaderboard_cycles WHERE status = 'settled' ORDER BY cycle_number DESC LIMIT 1",
      []
    )
  ]);

  const activeRow = activeRes.rows && activeRes.rows[0];
  const cycle = activeRow
    ? {
        cycleNumber: Number(activeRow.cycle_number),
        startedAt: Number(activeRow.started_at),
        endsAt: Number(activeRow.ends_at),
        serverNow: now,
        durationMs: LEADERBOARD_CYCLE_MS,
        prizes: LEADERBOARD_PRIZES
      }
    : {
        cycleNumber: 1,
        startedAt: now,
        endsAt: now + LEADERBOARD_CYCLE_MS,
        serverNow: now,
        durationMs: LEADERBOARD_CYCLE_MS,
        prizes: LEADERBOARD_PRIZES
      };

  let lastCycle = null;
  const lastRow = lastRes.rows && lastRes.rows[0];
  if (lastRow) {
    const winnersRes = await coord.query(
      `SELECT rank, player_id, player_name, cycle_points, prize_points, awarded_at
       FROM leaderboard_cycle_winners
       WHERE cycle_number = ?
       ORDER BY rank ASC`,
      [Number(lastRow.cycle_number)]
    );
    lastCycle = {
      cycleNumber: Number(lastRow.cycle_number),
      startedAt: Number(lastRow.started_at),
      endsAt: Number(lastRow.ends_at),
      settledAt: Number(lastRow.settled_at || 0),
      winnersCount: Number(lastRow.winners_count || 0),
      totalPrizePoints: Number(lastRow.total_prize_points || 0),
      winners: (winnersRes.rows || []).map((w) => ({
        rank: Number(w.rank),
        playerId: w.player_id,
        playerName: w.player_name,
        cyclePoints: Number(w.cycle_points || 0),
        prizePoints: Number(w.prize_points || 0),
        awardedAt: Number(w.awarded_at || 0)
      }))
    };
  }

  return { cycle, lastCycle };
}

function getEnvAdminPasswordConfig(env) {
  const communityPass = getEnvValue(env, 'COMMUNITY_ADMIN_PASSWORD');
  if (communityPass) {
    return { password: communityPass, source: 'env:COMMUNITY_ADMIN_PASSWORD' };
  }
  const discussionPass = getEnvValue(env, 'DISCUSSION_ADMIN_PASSWORD');
  if (discussionPass) {
    return { password: discussionPass, source: 'env:DISCUSSION_ADMIN_PASSWORD' };
  }
  return { password: '', source: '' };
}

async function getCoordinatorSessionSecret(cluster, env) {
  const clusterSecret = getEnvValue(env, 'WORKER_CLUSTER_SECRET');
  if (clusterSecret) {
    return sha256Hex(`${clusterSecret}:afriwidget-admin-session-v1`);
  }
  if (!cluster) return '';
  try {
    const coord = cluster.getCoordinator();
    const existing = await coord.query(
      'SELECT setting_value FROM community_settings WHERE setting_key = ?',
      [ADMIN_SETTING_SESSION_SECRET]
    );
    const val = existing.rows && existing.rows[0] ? String(existing.rows[0].setting_value || '') : '';
    if (val.length >= 32) {
      return val;
    }
    const generated = randomHex(32);
    await coord.query(
      `INSERT OR IGNORE INTO community_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)`,
      [ADMIN_SETTING_SESSION_SECRET, generated, Date.now()]
    );
    const reloaded = await coord.query(
      'SELECT setting_value FROM community_settings WHERE setting_key = ?',
      [ADMIN_SETTING_SESSION_SECRET]
    );
    return reloaded.rows && reloaded.rows[0] ? String(reloaded.rows[0].setting_value || '') : generated;
  } catch {
    return '';
  }
}

async function getAdminConfigStatus(cluster, env) {
  const envPassCfg = getEnvAdminPasswordConfig(env);
  if (envPassCfg.password) {
    return {
      adminConfigured: true,
      authSource: envPassCfg.source,
      storedHash: '',
      envPassword: envPassCfg.password
    };
  }
  try {
    const coord = cluster.getCoordinator();
    const res = await coord.query(
      'SELECT setting_value FROM community_settings WHERE setting_key = ?',
      [ADMIN_SETTING_PASSWORD_HASH]
    );
    const storedHash = res.rows && res.rows[0] ? String(res.rows[0].setting_value || '') : '';
    if (storedHash.startsWith('pbkdf2_sha256$')) {
      return {
        adminConfigured: true,
        authSource: 'setup',
        storedHash,
        envPassword: ''
      };
    }
  } catch {
    // ignore missing settings row
  }
  return {
    adminConfigured: false,
    authSource: 'none',
    storedHash: '',
    envPassword: ''
  };
}

async function isAuthorizedAdmin(request, env, cluster = null) {
  const auth = String(request.headers.get('authorization') || '');
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice(7).trim();
  if (!token) return false;

  const envPassCfg = getEnvAdminPasswordConfig(env);
  if (envPassCfg.password && constantTimeEqualStrings(token, envPassCfg.password)) {
    return true;
  }

  const sessionSecret = await getCoordinatorSessionSecret(cluster, env);
  if (sessionSecret) {
    const verified = await verifyAdminToken(token, sessionSecret);
    if (verified) return true;
  }
  return false;
}

function formatQuizSummaryRow(row) {
  const now = Date.now();
  const expiresAt = Number(row.expires_at || 0);
  const rawExpiryDays = row.expiry_days === undefined || row.expiry_days === null ? 7 : Number(row.expiry_days);
  const neverExpires = rawExpiryDays === 0 || expiresAt >= NEVER_EXPIRES_AT;
  return {
    quizId: row.quiz_id,
    hostShardId: row.host_shard_id,
    title: row.title,
    description: row.description || '',
    category: row.category,
    difficulty: row.difficulty,
    questionCount: Number(row.question_count || 0),
    pointsReward: Number(row.points_reward || 0),
    expiryDays: neverExpires ? 0 : rawExpiryDays,
    expiresAt,
    neverExpires,
    expired: !neverExpires && expiresAt > 0 && expiresAt < now,
    creatorId: row.creator_id,
    creatorName: row.creator_name,
    attemptsCount: Number(row.attempts_count || 0),
    likesCount: Number(row.likes_count || 0),
    commentsCount: Number(row.comments_count || 0),
    createdAt: Number(row.created_at || 0)
  };
}

async function getCommunityStats(cluster, now = Date.now()) {
  const coord = cluster.getCoordinator();
  const onlineSince = now - ONLINE_WINDOW_MS;
  const [aggRes, onlineRes, quizRes] = await coord.batch([
    {
      sql: 'SELECT COALESCE(SUM(total_points), 0) AS total_points, COUNT(*) AS active_members FROM player_directory',
      args: []
    },
    {
      sql: 'SELECT COUNT(*) AS online_count FROM player_directory WHERE last_seen_at >= ?',
      args: [onlineSince]
    },
    {
      sql: 'SELECT COUNT(*) AS quiz_count FROM quiz_directory',
      args: []
    }
  ]);

  return {
    totalPoints: Number(aggRes.rows && aggRes.rows[0] ? aggRes.rows[0].total_points : 0),
    activeMembers: Number(aggRes.rows && aggRes.rows[0] ? aggRes.rows[0].active_members : 0),
    onlineMembers: Math.max(1, Number(onlineRes.rows && onlineRes.rows[0] ? onlineRes.rows[0].online_count : 0)),
    publishedQuizzes: Number(quizRes.rows && quizRes.rows[0] ? quizRes.rows[0].quiz_count : 0)
  };
}

async function fetchAnsweredQuizIds(cluster, player) {
  if (!player) return {};
  const homeShard = cluster.getShard(player.homeShardId);
  if (!homeShard) return {};
  try {
    const res = await homeShard.query(
      'SELECT quiz_id, score, total_questions, points_earned FROM player_activity WHERE player_id = ?',
      [player.playerId]
    );
    const map = {};
    for (const r of res.rows || []) {
      map[r.quiz_id] = {
        score: Number(r.score || 0),
        totalQuestions: Number(r.total_questions || 0),
        pointsEarned: Number(r.points_earned || 0)
      };
    }
    return map;
  } catch {
    return {};
  }
}

export async function handleCommunityRequest(request, env = {}, options = {}) {
  const origin = request && request.headers ? request.headers.get('origin') : null;
  if (request.method === 'OPTIONS') {
    if (origin && !isAllowedOrigin(origin, request)) {
      return new Response(null, { status: 403 });
    }
    return buildJsonResponse({}, 204, request);
  }
  if (origin && !isAllowedOrigin(origin, request)) {
    return buildJsonResponse({ error: 'Origin not permitted.', code: 'ORIGIN_FORBIDDEN' }, 403, request);
  }

  const cluster = options.cluster || getCommunityClusterManager(env);
  try {
    await cluster.init();
  } catch (err) {
    return buildJsonResponse(
      {
        error: err && err.message ? err.message : 'Community database cluster unavailable.',
        code: (err && err.code) || 'CLUSTER_UNAVAILABLE'
      },
      (err && err.status) || 503,
      request
    );
  }

  try {
    const url = new URL(request.url);
    const fullPath = url.pathname;
    const subPath = fullPath.startsWith('/api/community')
      ? fullPath.slice('/api/community'.length) || '/'
      : fullPath;

    const coord = cluster.getCoordinator();
    const method = request.method.toUpperCase();

  const rewardsResponse = await handleRewardsRoute({
    subPath,
    method,
    request,
    url,
    env,
    cluster,
    coord,
    helpers: {
      buildJsonResponse,
      readJsonBody,
      authenticatePlayer,
      isAuthorizedAdmin,
      checkRateLimit,
      sha256Hex,
      getClientIp
    }
  });
  if (rewardsResponse) {
    return rewardsResponse;
  }

  // --------------------------------------------------------------------------
  // 1. BOOTSTRAP & HEARTBEAT
  // --------------------------------------------------------------------------
  if (subPath === '/bootstrap' && method === 'GET') {
    const now = Date.now();
    await Promise.all([
      settleDueAuctions(cluster, now),
      settleDueLeaderboardCycle(cluster, now).catch(() => null)
    ]);
    const player = await authenticatePlayer(cluster, request);
    if (player) {
      player.lastSeenAt = now;
      await Promise.allSettled([
        coord.query('UPDATE player_directory SET last_seen_at = ? WHERE player_id = ?', [now, player.playerId]),
        cluster.getShard(player.homeShardId)?.query(
          'UPDATE players SET last_seen_at = ? WHERE player_id = ?',
          [now, player.playerId]
        )
      ]);
    }

    const [stats, latestRes, answeredMap, clusterHealth, unreadNotifications, cycleInfo] = await Promise.all([
      getCommunityStats(cluster, now),
      coord.query(
        'SELECT * FROM quiz_directory ORDER BY created_at DESC LIMIT 12',
        []
      ),
      fetchAnsweredQuizIds(cluster, player),
      cluster.getHealthSummary(false, false),
      player ? getUnreadNotificationCount(coord, player.playerId) : Promise.resolve(0),
      getLeaderboardCycleInfo(coord, now)
    ]);

    return buildJsonResponse({
      stats,
      categories: COMMUNITY_CATEGORIES,
      difficulties: COMMUNITY_DIFFICULTIES,
      difficultyPointRanges: DIFFICULTY_POINT_RANGES,
      wrongAnswerPenalty: WRONG_ANSWER_PENALTY,
      pointsPerQuestionAdded: POINTS_PER_QUESTION_ADDED,
      leaderboardCycle: cycleInfo.cycle,
      player,
      unreadNotifications,
      answeredQuizzes: answeredMap,
      latestQuizzes: (latestRes.rows || []).map(formatQuizSummaryRow),
      cluster: {
        mode: clusterHealth.mode,
        totalShards: clusterHealth.totalShards,
        healthyShards: clusterHealth.healthyShards
      }
    }, 200, request);
  }

  if (subPath === '/player/heartbeat' && method === 'POST') {
    const player = await authenticatePlayer(cluster, request);
    const now = Date.now();
    if (player) {
      await Promise.allSettled([
        coord.query('UPDATE player_directory SET last_seen_at = ? WHERE player_id = ?', [now, player.playerId]),
        cluster.getShard(player.homeShardId)?.query(
          'UPDATE players SET last_seen_at = ? WHERE player_id = ?',
          [now, player.playerId]
        )
      ]);
    }
    const stats = await getCommunityStats(cluster, now);
    return buildJsonResponse({ ok: true, onlineMembers: stats.onlineMembers }, 200, request);
  }

  // --------------------------------------------------------------------------
  // 2. ANONYMOUS PLAYER IDENTITY, PROFILE & RECOVERY
  // --------------------------------------------------------------------------
  if (subPath === '/player/init' && method === 'POST') {
    const body = await readJsonBody(request);
    if (body === null) {
      return buildJsonResponse({ error: 'Invalid JSON request.' }, 400, request);
    }
    const ipHash = await sha256Hex(getClientIp(request));
    const allowed = await checkRateLimit(coord, `init:${ipHash}`, 20, 60 * 60 * 1000);
    if (!allowed) {
      return buildJsonResponse({ error: 'Too many new profiles created from this network. Please wait before trying again.' }, 429, request);
    }

    const chosenName = body.displayName ? sanitizeDisplayName(body.displayName) : null;
    const displayName = chosenName || defaultDisplayName();
    const playerId = generateOpaqueId('ply', 12);
    const playerKey = randomHex(24);
    const browserTokenHash = await sha256Hex(playerKey);
    const now = Date.now();

    let homeShard = await cluster.selectWritableShard(true);
    try {
      await homeShard.query(
        `INSERT INTO players (player_id, display_name, recovery_hash, browser_token_hash, total_points, quizzes_answered, quizzes_published, correct_answers, created_at, updated_at, last_seen_at)
         VALUES (?, ?, NULL, ?, 0, 0, 0, 0, ?, ?, ?)`,
        [playerId, displayName, browserTokenHash, now, now, now]
      );
    } catch {
      // Fail over cleanly to Coordinator if secondary shard failed mid-write
      homeShard = coord;
      await homeShard.query(
        `INSERT INTO players (player_id, display_name, recovery_hash, browser_token_hash, total_points, quizzes_answered, quizzes_published, correct_answers, created_at, updated_at, last_seen_at)
         VALUES (?, ?, NULL, ?, 0, 0, 0, 0, ?, ?, ?)`,
        [playerId, displayName, browserTokenHash, now, now, now]
      );
    }

    await coord.query(
      `INSERT INTO player_directory (player_id, home_shard_id, display_name, recovery_hash, browser_token_hash, total_points, quizzes_answered, quizzes_published, correct_answers, created_at, updated_at, last_seen_at)
       VALUES (?, ?, ?, NULL, ?, 0, 0, 0, 0, ?, ?, ?)`,
      [playerId, homeShard.shardId, displayName, browserTokenHash, now, now, now]
    );

    return buildJsonResponse({
      player: {
        playerId,
        playerKey,
        homeShardId: homeShard.shardId,
        displayName,
        hasRecoveryCode: false,
        totalPoints: 0,
        quizzesAnswered: 0,
        quizzesPublished: 0,
        correctAnswers: 0,
        createdAt: now
      }
    }, 201, request);
  }

  if (subPath === '/player/profile' && method === 'POST') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Valid anonymous player credentials are required.', code: 'PLAYER_UNAUTHORIZED' }, 401, request);
    }
    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const displayName = sanitizeDisplayName(body.displayName);
    if (!displayName) {
      return buildJsonResponse({
        error: 'Display name must be 2–24 characters (letters, numbers, spaces, dots, hyphens, or underscores) and cannot use reserved words.'
      }, 400, request);
    }
    const now = Date.now();
    const homeShard = cluster.getShard(player.homeShardId) || coord;
    await Promise.all([
      homeShard.query(
        'UPDATE players SET display_name = ?, updated_at = ?, last_seen_at = ? WHERE player_id = ?',
        [displayName, now, now, player.playerId]
      ),
      coord.query(
        'UPDATE player_directory SET display_name = ?, updated_at = ?, last_seen_at = ? WHERE player_id = ?',
        [displayName, now, now, player.playerId]
      )
    ]);

    return buildJsonResponse({
      player: { ...player, displayName }
    }, 200, request);
  }

  if (subPath === '/player/recovery-code' && method === 'POST') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Valid anonymous player credentials are required.' }, 401, request);
    }
    const recoveryCode = generateRecoveryCodeString();
    const normalized = normalizeRecoveryCodeInput(recoveryCode);
    const recoveryHash = await hashRecoveryCode(normalized);
    const now = Date.now();

    const homeShard = cluster.getShard(player.homeShardId) || coord;
    await Promise.all([
      homeShard.query(
        'UPDATE players SET recovery_hash = ?, updated_at = ? WHERE player_id = ?',
        [recoveryHash, now, player.playerId]
      ),
      coord.query(
        'UPDATE player_directory SET recovery_hash = ?, updated_at = ? WHERE player_id = ?',
        [recoveryHash, now, player.playerId]
      )
    ]);

    return buildJsonResponse({
      recoveryCode,
      generatedAt: now,
      message: 'Store this recovery code safely. You can use it to restore your identity and points on another browser or device.'
    }, 200, request);
  }

  if (subPath === '/player/recover' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const ipHash = await sha256Hex(getClientIp(request));
    const allowed = await checkRateLimit(coord, `recover:${ipHash}`, 10, 15 * 60 * 1000);
    if (!allowed) {
      return buildJsonResponse({ error: 'Too many recovery attempts. Please wait a few minutes before retrying.' }, 429, request);
    }

    const normalized = normalizeRecoveryCodeInput(body.recoveryCode);
    if (!normalized) {
      return buildJsonResponse({ error: 'Enter a valid recovery code (e.g. AFRI-XXXX-XXXX-XXXX).' }, 400, request);
    }

    const recoveryHash = await hashRecoveryCode(normalized);
    const res = await coord.query(
      `SELECT player_id, home_shard_id, display_name, total_points, quizzes_answered, quizzes_published, correct_answers, created_at
       FROM player_directory WHERE recovery_hash = ?`,
      [recoveryHash]
    );
    const row = res.rows && res.rows[0];
    if (!row) {
      return buildJsonResponse({ error: 'No player identity matches that recovery code.' }, 404, request);
    }

    const newPlayerKey = randomHex(24);
    const newTokenHash = await sha256Hex(newPlayerKey);
    const now = Date.now();
    const homeShard = cluster.getShard(row.home_shard_id) || coord;

    await Promise.all([
      homeShard.query(
        'UPDATE players SET browser_token_hash = ?, updated_at = ?, last_seen_at = ? WHERE player_id = ?',
        [newTokenHash, now, now, row.player_id]
      ),
      coord.query(
        'UPDATE player_directory SET browser_token_hash = ?, updated_at = ?, last_seen_at = ? WHERE player_id = ?',
        [newTokenHash, now, now, row.player_id]
      )
    ]);

    return buildJsonResponse({
      player: {
        playerId: row.player_id,
        playerKey: newPlayerKey,
        homeShardId: row.home_shard_id,
        displayName: row.display_name,
        hasRecoveryCode: true,
        totalPoints: Number(row.total_points || 0),
        quizzesAnswered: Number(row.quizzes_answered || 0),
        quizzesPublished: Number(row.quizzes_published || 0),
        correctAnswers: Number(row.correct_answers || 0),
        createdAt: Number(row.created_at || 0)
      }
    }, 200, request);
  }

  // --------------------------------------------------------------------------
  // 3. QUIZZES LIST & PUBLISH
  // --------------------------------------------------------------------------
  if (subPath === '/quizzes' && method === 'GET') {
    const category = String(url.searchParams.get('category') || '').trim();
    const difficulty = String(url.searchParams.get('difficulty') || '').trim();
    const search = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const includeExpired = url.searchParams.get('status') === 'all';
    const sort = String(url.searchParams.get('sort') || 'latest');
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 30)));

    const where = [];
    const args = [];
    const now = Date.now();
    if (!includeExpired) {
      where.push('expires_at >= ?');
      args.push(now);
    }
    if (category && category !== 'All') {
      where.push('category = ?');
      args.push(category);
    }
    if (difficulty && difficulty !== 'All') {
      where.push('difficulty = ?');
      args.push(difficulty);
    }
    if (search) {
      where.push('(LOWER(title) LIKE ? OR LOWER(creator_name) LIKE ? OR LOWER(category) LIKE ?)');
      const pat = `%${search}%`;
      args.push(pat, pat, pat);
    }

    const orderBy = sort === 'points'
      ? 'points_reward DESC, created_at DESC'
      : (sort === 'popular' ? 'attempts_count DESC, likes_count DESC, created_at DESC' : 'created_at DESC');

    const sql = `SELECT * FROM quiz_directory ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderBy} LIMIT ?`;
    args.push(limit);

    const player = await authenticatePlayer(cluster, request);
    const [listRes, answeredMap] = await Promise.all([
      coord.query(sql, args),
      fetchAnsweredQuizIds(cluster, player)
    ]);

    return buildJsonResponse({
      quizzes: (listRes.rows || []).map(formatQuizSummaryRow),
      answeredQuizzes: answeredMap
    }, 200, request);
  }

  if (subPath === '/quizzes' && method === 'POST') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Player identity required before publishing a quiz.', code: 'PLAYER_UNAUTHORIZED' }, 401, request);
    }
    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }

    const homeShard = cluster.getShard(player.homeShardId) || coord;
    const allowed = await checkRateLimit(homeShard, `publish:${player.playerId}`, 10, 60 * 60 * 1000);
    if (!allowed) {
      return buildJsonResponse({ error: 'Quiz publishing rate limit reached. Please wait a little before posting another quiz.' }, 429, request);
    }

    const validated = validateStructuredQuizInput(body);
    if (validated.error) {
      return buildJsonResponse({ error: validated.error }, 400, request);
    }

    const createdQuiz = await persistQuizToCluster(cluster, coord, {
      ...validated,
      creatorId: player.playerId,
      creatorName: player.displayName
    });
    const now = createdQuiz.createdAt;
    await settleDueLeaderboardCycle(cluster, now);

    const questionCountAdded = validated.cleanQuestions.length;
    const creationPointsAwarded = questionCountAdded * POINTS_PER_QUESTION_ADDED;
    const updatedBalances = await coord.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE player_directory
         SET quizzes_published = quizzes_published + 1,
             total_points = total_points + ?,
             cycle_points = cycle_points + ?,
             updated_at = ?,
             last_seen_at = ?
         WHERE player_id = ?`,
        [creationPointsAwarded, creationPointsAwarded, now, now, player.playerId]
      );
      const freshRes = await tx.query(
        'SELECT total_points, cycle_points, reserved_points, quizzes_published FROM player_directory WHERE player_id = ?',
        [player.playerId]
      );
      const fresh = (freshRes.rows && freshRes.rows[0]) || {};
      const totalAfter = Number(fresh.total_points || player.totalPoints + creationPointsAwarded);
      const cycleAfter = Math.max(0, Number(fresh.cycle_points || player.cyclePoints + creationPointsAwarded));
      const reservedAfter = Math.max(0, Number(fresh.reserved_points || player.reservedPoints));
      const publishedAfter = Number(fresh.quizzes_published || player.quizzesPublished + 1);
      await tx.query(
        `INSERT INTO point_transactions (tx_id, player_id, tx_type, amount, balance_after, reserved_after, ref_type, ref_id, note, created_at)
         VALUES (?, ?, 'quiz_created', ?, ?, ?, 'quiz', ?, ?, ?)`,
        [
          generateOpaqueId('tx', 10),
          player.playerId,
          creationPointsAwarded,
          totalAfter,
          reservedAfter,
          createdQuiz.quizId,
          `Published quiz with ${questionCountAdded} question${questionCountAdded === 1 ? '' : 's'} (+${POINTS_PER_QUESTION_ADDED} pts each)`,
          now
        ]
      );
      return { totalAfter, cycleAfter, reservedAfter, publishedAfter };
    });

    const syncSql = `UPDATE players
                     SET quizzes_published = ?,
                         total_points = ?,
                         cycle_points = ?,
                         reserved_points = ?,
                         updated_at = ?,
                         last_seen_at = ?
                     WHERE player_id = ?`;
    const syncArgs = [
      updatedBalances.publishedAfter,
      updatedBalances.totalAfter,
      updatedBalances.cycleAfter,
      updatedBalances.reservedAfter,
      now,
      now,
      player.playerId
    ];
    if (homeShard && homeShard.shardId !== coord.shardId) {
      await Promise.allSettled([homeShard.query(syncSql, syncArgs)]);
    } else if (homeShard) {
      await homeShard.query(syncSql, syncArgs);
    }

    return buildJsonResponse({
      quiz: createdQuiz,
      creationPointsAwarded,
      player: {
        ...player,
        totalPoints: updatedBalances.totalAfter,
        cyclePoints: updatedBalances.cycleAfter,
        reservedPoints: updatedBalances.reservedAfter,
        availablePoints: Math.max(0, updatedBalances.totalAfter - updatedBalances.reservedAfter),
        quizzesPublished: updatedBalances.publishedAfter
      }
    }, 201, request);
  }

  // --------------------------------------------------------------------------
  // 4. SINGLE QUIZ DETAIL, SUBMIT, LIKE, COMMENT
  // --------------------------------------------------------------------------
  const quizMatch = subPath.match(/^\/quizzes\/(qz_[a-zA-Z0-9_-]+)(\/submit|\/like|\/comments)?$/);
  if (quizMatch) {
    const quizId = quizMatch[1];
    const action = quizMatch[2] || '';

    const dirRes = await coord.query('SELECT * FROM quiz_directory WHERE quiz_id = ?', [quizId]);
    const dirRow = dirRes.rows && dirRes.rows[0];
    if (!dirRow) {
      return buildJsonResponse({ error: 'Quiz not found.' }, 404, request);
    }

    const hostShard = cluster.getShard(dirRow.host_shard_id);
    if (!hostShard) {
      return buildJsonResponse({ error: 'Quiz host database shard is unavailable.' }, 503, request);
    }

    // GET /quizzes/:quizId
    if (!action && method === 'GET') {
      const player = await authenticatePlayer(cluster, request);
      const [quizRes, qRes, commentsRes] = await hostShard.batch([
        { sql: 'SELECT * FROM quizzes WHERE quiz_id = ?', args: [quizId] },
        { sql: 'SELECT question_id, sort_order, prompt, options_json, correct_index, points_value FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC', args: [quizId] },
        { sql: 'SELECT comment_id, player_id, author_name, body, created_at FROM quiz_comments WHERE quiz_id = ? ORDER BY created_at DESC LIMIT 40', args: [quizId] }
      ]);

      const quizRow = quizRes.rows && quizRes.rows[0];
      if (!quizRow) {
        return buildJsonResponse({ error: 'Quiz details unavailable.' }, 404, request);
      }

      let existingSubmission = null;
      let likedByMe = false;
      if (player) {
        const [subRes, likeRes] = await hostShard.batch([
          { sql: 'SELECT * FROM quiz_submissions WHERE quiz_id = ? AND player_id = ?', args: [quizId, player.playerId] },
          { sql: 'SELECT 1 AS liked FROM quiz_likes WHERE quiz_id = ? AND player_id = ?', args: [quizId, player.playerId] }
        ]);
        likedByMe = Boolean(likeRes.rows && likeRes.rows.length > 0);
        if (subRes.rows && subRes.rows[0]) {
          const sr = subRes.rows[0];
          let chosenAnswers = [];
          try { chosenAnswers = JSON.parse(sr.answers_json || '[]'); } catch { chosenAnswers = []; }
          existingSubmission = {
            submissionId: sr.submission_id,
            score: Number(sr.correct_count || 0),
            totalQuestions: Number(sr.total_questions || 0),
            pointsEarned: Number(sr.points_awarded || 0),
            submittedAt: Number(sr.submitted_at || 0),
            questionResults: (qRes.rows || []).map((q, idx) => {
              const isCorrect = Number(chosenAnswers[idx]) === Number(q.correct_index);
              const pVal = Number(q.points_value || 0);
              return {
                questionId: q.question_id,
                selectedIndex: Number(chosenAnswers[idx]),
                correctIndex: Number(q.correct_index),
                isCorrect,
                pointsValue: pVal,
                pointsDelta: isCorrect ? pVal : -WRONG_ANSWER_PENALTY
              };
            })
          };
        }
      }

      const isCreator = Boolean(player && player.playerId === quizRow.creator_id);
      const questions = (qRes.rows || []).map((q) => {
        let options = [];
        try { options = JSON.parse(q.options_json || '[]'); } catch { options = []; }
        return {
          questionId: q.question_id,
          sortOrder: Number(q.sort_order),
          prompt: q.prompt,
          options,
          pointsValue: Number(q.points_value || 1)
          // Never expose correctIndex unless already submitted
        };
      });

      const now = Date.now();
      return buildJsonResponse({
        quiz: {
          quizId: quizRow.quiz_id,
          hostShardId: dirRow.host_shard_id,
          title: quizRow.title,
          description: quizRow.description,
          category: quizRow.category,
          difficulty: quizRow.difficulty,
          questionCount: Number(quizRow.question_count),
          pointsReward: Number(quizRow.points_reward),
          expiryDays: Number(quizRow.expiry_days) === 0 || Number(quizRow.expires_at) >= NEVER_EXPIRES_AT ? 0 : Number(quizRow.expiry_days),
          expiresAt: Number(quizRow.expires_at),
          neverExpires: Number(quizRow.expiry_days) === 0 || Number(quizRow.expires_at) >= NEVER_EXPIRES_AT,
          expired: !(Number(quizRow.expiry_days) === 0 || Number(quizRow.expires_at) >= NEVER_EXPIRES_AT) && Number(quizRow.expires_at) < now,
          creatorId: quizRow.creator_id,
          creatorName: quizRow.creator_name,
          attemptsCount: Number(quizRow.attempts_count || 0),
          likesCount: Number(quizRow.likes_count || 0),
          commentsCount: Number(quizRow.comments_count || 0),
          createdAt: Number(quizRow.created_at),
          isCreator,
          likedByMe
        },
        questions,
        existingSubmission,
        comments: (commentsRes.rows || []).map((c) => ({
          commentId: c.comment_id,
          playerId: c.player_id,
          authorName: c.author_name,
          body: c.body,
          createdAt: Number(c.created_at)
        }))
      }, 200, request);
    }

    // POST /quizzes/:quizId/submit
    if (action === '/submit' && method === 'POST') {
      const player = await authenticatePlayer(cluster, request);
      if (!player) {
        return buildJsonResponse({ error: 'Anonymous player identity is required to submit answers.', code: 'PLAYER_UNAUTHORIZED' }, 401, request);
      }
      const body = await readJsonBody(request);
      if (!body) {
        return buildJsonResponse({ error: 'Invalid JSON submission.' }, 400, request);
      }

      const [quizRes, qRes, existingRes] = await hostShard.batch([
        { sql: 'SELECT * FROM quizzes WHERE quiz_id = ?', args: [quizId] },
        { sql: 'SELECT question_id, sort_order, options_json, correct_index, points_value FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC', args: [quizId] },
        { sql: 'SELECT * FROM quiz_submissions WHERE quiz_id = ? AND player_id = ?', args: [quizId, player.playerId] }
      ]);

      const quizRow = quizRes.rows && quizRes.rows[0];
      const questions = qRes.rows || [];
      if (!quizRow || questions.length === 0) {
        return buildJsonResponse({ error: 'Quiz not found on host database.' }, 404, request);
      }

      if (existingRes.rows && existingRes.rows[0]) {
        const sr = existingRes.rows[0];
        let prevAns = [];
        try { prevAns = JSON.parse(sr.answers_json || '[]'); } catch { prevAns = []; }
        return buildJsonResponse({
          error: 'You have already submitted this quiz. Duplicate rewards are disabled.',
          code: 'ALREADY_SUBMITTED',
          alreadySubmitted: true,
          result: {
            submissionId: sr.submission_id,
            quizId,
            score: Number(sr.correct_count || 0),
            totalQuestions: Number(sr.total_questions || questions.length),
            pointsEarned: Number(sr.points_awarded || 0),
            updatedTotalPoints: player.totalPoints,
            submittedAt: Number(sr.submitted_at),
            questionResults: questions.map((q, idx) => {
              const isCorrect = Number(prevAns[idx]) === Number(q.correct_index);
              const pVal = Number(q.points_value || 0);
              return {
                questionId: q.question_id,
                selectedIndex: Number(prevAns[idx]),
                correctIndex: Number(q.correct_index),
                isCorrect,
                pointsValue: pVal,
                pointsDelta: isCorrect ? pVal : -WRONG_ANSWER_PENALTY
              };
            })
          }
        }, 409, request);
      }

      if (quizRow.creator_id === player.playerId) {
        return buildJsonResponse({
          error: 'Quiz creators cannot submit their own quiz for points. Share it so other players can earn points!',
          code: 'SELF_QUIZ_SUBMISSION'
        }, 403, request);
      }

      const now = Date.now();
      const quizNeverExpires = Number(quizRow.expiry_days) === 0 || Number(quizRow.expires_at) >= NEVER_EXPIRES_AT;
      if (!quizNeverExpires && Number(quizRow.expires_at) < now) {
        return buildJsonResponse({ error: 'This quiz has expired and is no longer accepting submissions.', code: 'QUIZ_EXPIRED' }, 410, request);
      }

      const rawAnswers = Array.isArray(body.answers) ? body.answers : [];
      if (rawAnswers.length !== questions.length) {
        return buildJsonResponse({
          error: `Please answer all ${questions.length} question${questions.length === 1 ? '' : 's'} before submitting.`
        }, 400, request);
      }

      const cleanAnswers = [];
      let correctCount = 0;
      let pointsEarned = 0;
      const questionResults = [];

      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        let opts = [];
        try { opts = JSON.parse(q.options_json || '[]'); } catch { opts = []; }
        const chosen = Number(rawAnswers[i]);
        if (!Number.isInteger(chosen) || chosen < 0 || chosen >= opts.length) {
          return buildJsonResponse({ error: `Invalid answer selection for question ${i + 1}.` }, 400, request);
        }
        cleanAnswers.push(chosen);
        const correctIdx = Number(q.correct_index);
        const isCorrect = chosen === correctIdx;
        const pVal = Number(q.points_value || 0);
        const pointsDelta = isCorrect ? pVal : -WRONG_ANSWER_PENALTY;
        if (isCorrect) {
          correctCount += 1;
        }
        pointsEarned += pointsDelta;
        questionResults.push({
          questionId: q.question_id,
          selectedIndex: chosen,
          correctIndex: correctIdx,
          isCorrect,
          pointsValue: pVal,
          pointsDelta
        });
      }

      const maxQuizPoints = Number(quizRow.points_reward || 0);
      const minQuizPoints = -(questions.length * WRONG_ANSWER_PENALTY);
      pointsEarned = Math.max(minQuizPoints, Math.min(maxQuizPoints, pointsEarned));

      const submissionId = generateOpaqueId('sub', 12);
      try {
        await hostShard.batch([
          {
            sql: `INSERT INTO quiz_submissions (submission_id, quiz_id, player_id, player_shard_id, player_name, answers_json, correct_count, total_questions, points_awarded, submitted_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              submissionId,
              quizId,
              player.playerId,
              player.homeShardId,
              player.displayName,
              JSON.stringify(cleanAnswers),
              correctCount,
              questions.length,
              pointsEarned,
              now
            ]
          },
          {
            sql: 'UPDATE quizzes SET attempts_count = attempts_count + 1 WHERE quiz_id = ?',
            args: [quizId]
          }
        ]);
      } catch (err) {
        if (err && err.isConstraint) {
          return buildJsonResponse({
            error: 'Duplicate quiz submission blocked. You have already earned points for this quiz.',
            code: 'ALREADY_SUBMITTED',
            alreadySubmitted: true
          }, 409, request);
        }
        throw err;
      }

      await coord.query(
        'UPDATE quiz_directory SET attempts_count = attempts_count + 1 WHERE quiz_id = ?',
        [quizId]
      );

      // Idempotent player reward & activity recording on player's Home Shard
      const homeShard = cluster.getShard(player.homeShardId) || coord;
      const activityId = generateOpaqueId('act', 12);
      const actInsert = await homeShard.query(
        `INSERT OR IGNORE INTO player_activity (activity_id, player_id, quiz_id, quiz_title, quiz_shard_id, category, difficulty, score, total_questions, points_earned, answers_json, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          activityId,
          player.playerId,
          quizId,
          quizRow.title,
          dirRow.host_shard_id,
          quizRow.category,
          quizRow.difficulty,
          correctCount,
          questions.length,
          pointsEarned,
          JSON.stringify(cleanAnswers),
          now
        ]
      );

      let updatedTotalPoints = player.totalPoints;
      let updatedCyclePoints = player.cyclePoints;
      if (actInsert.rowsAffected > 0) {
        await settleDueLeaderboardCycle(cluster, now);
        const balanceExpr = pointsEarned < 0
          ? 'MAX(reserved_points, total_points + ?)'
          : 'total_points + ?';
        const cycleExpr = pointsEarned < 0
          ? 'MAX(0, cycle_points + ?)'
          : 'cycle_points + ?';
        await coord.query(
          `UPDATE player_directory SET total_points = ${balanceExpr}, cycle_points = ${cycleExpr}, quizzes_answered = quizzes_answered + 1, correct_answers = correct_answers + ?, updated_at = ?, last_seen_at = ?
           WHERE player_id = ?`,
          [pointsEarned, pointsEarned, correctCount, now, now, player.playerId]
        );
        const freshRes = await coord.query(
          'SELECT total_points, cycle_points, reserved_points FROM player_directory WHERE player_id = ?',
          [player.playerId]
        );
        const freshRow = freshRes.rows && freshRes.rows[0];
        if (freshRow) {
          updatedTotalPoints = Number(freshRow.total_points || 0);
          updatedCyclePoints = Math.max(0, Number(freshRow.cycle_points || 0));
          await homeShard.query(
            `UPDATE players SET total_points = ?, cycle_points = ?, reserved_points = ?, quizzes_answered = quizzes_answered + 1, correct_answers = correct_answers + ?, updated_at = ?, last_seen_at = ?
             WHERE player_id = ?`,
            [updatedTotalPoints, updatedCyclePoints, Math.max(0, Number(freshRow.reserved_points || 0)), correctCount, now, now, player.playerId]
          );
        } else {
          updatedTotalPoints = Math.max(0, player.totalPoints + pointsEarned);
          updatedCyclePoints = Math.max(0, player.cyclePoints + pointsEarned);
          await homeShard.query(
            `UPDATE players SET total_points = ${balanceExpr}, cycle_points = ${cycleExpr}, quizzes_answered = quizzes_answered + 1, correct_answers = correct_answers + ?, updated_at = ?, last_seen_at = ?
             WHERE player_id = ?`,
            [pointsEarned, pointsEarned, correctCount, now, now, player.playerId]
          );
        }
      }

      // Capped creator engagement bonus when another user completes their quiz
      let creatorBonusGiven = 0;
      if (correctCount > 0 && quizRow.creator_id && quizRow.creator_id !== 'admin_afriwidget') {
        const bonusRes = await hostShard.query(
          `UPDATE quizzes SET creator_bonus_awarded = creator_bonus_awarded + ?
           WHERE quiz_id = ? AND creator_bonus_awarded <= ?`,
          [CREATOR_BONUS_PER_SOLVER, quizId, CREATOR_BONUS_CAP_PER_QUIZ - CREATOR_BONUS_PER_SOLVER]
        );
        if (bonusRes.rowsAffected > 0) {
          creatorBonusGiven = CREATOR_BONUS_PER_SOLVER;
          const creatorDir = await coord.query('SELECT home_shard_id FROM player_directory WHERE player_id = ?', [quizRow.creator_id]);
          const cShardId = creatorDir.rows && creatorDir.rows[0] ? creatorDir.rows[0].home_shard_id : null;
          const cShard = cShardId ? cluster.getShard(cShardId) : null;
          await Promise.allSettled([
            cShard?.query('UPDATE players SET total_points = total_points + ?, cycle_points = cycle_points + ?, updated_at = ? WHERE player_id = ?', [creatorBonusGiven, creatorBonusGiven, now, quizRow.creator_id]),
            coord.query('UPDATE player_directory SET total_points = total_points + ?, cycle_points = cycle_points + ?, updated_at = ? WHERE player_id = ?', [creatorBonusGiven, creatorBonusGiven, now, quizRow.creator_id])
          ]);
        }
      }

      return buildJsonResponse({
        alreadySubmitted: false,
        result: {
          submissionId,
          quizId,
          score: correctCount,
          totalQuestions: questions.length,
          pointsEarned,
          updatedTotalPoints,
          updatedCyclePoints,
          creatorBonusGiven,
          submittedAt: now,
          questionResults
        }
      }, 200, request);
    }

    // POST /quizzes/:quizId/like
    if (action === '/like' && method === 'POST') {
      const player = await authenticatePlayer(cluster, request);
      if (!player) {
        return buildJsonResponse({ error: 'Player identity required to like a quiz.' }, 401, request);
      }
      const now = Date.now();
      const checkRes = await hostShard.query(
        'SELECT 1 AS liked FROM quiz_likes WHERE quiz_id = ? AND player_id = ?',
        [quizId, player.playerId]
      );
      let liked = false;
      if (checkRes.rows && checkRes.rows.length > 0) {
        await hostShard.batch([
          { sql: 'DELETE FROM quiz_likes WHERE quiz_id = ? AND player_id = ?', args: [quizId, player.playerId] },
          { sql: 'UPDATE quizzes SET likes_count = MAX(0, likes_count - 1) WHERE quiz_id = ?', args: [quizId] }
        ]);
        liked = false;
      } else {
        await hostShard.batch([
          { sql: 'INSERT OR IGNORE INTO quiz_likes (quiz_id, player_id, created_at) VALUES (?, ?, ?)', args: [quizId, player.playerId, now] },
          { sql: 'UPDATE quizzes SET likes_count = likes_count + 1 WHERE quiz_id = ?', args: [quizId] }
        ]);
        liked = true;
      }
      const cntRes = await hostShard.query('SELECT likes_count FROM quizzes WHERE quiz_id = ?', [quizId]);
      const likesCount = Number(cntRes.rows && cntRes.rows[0] ? cntRes.rows[0].likes_count : 0);
      await coord.query('UPDATE quiz_directory SET likes_count = ? WHERE quiz_id = ?', [likesCount, quizId]);

      return buildJsonResponse({ liked, likesCount }, 200, request);
    }

    // POST /quizzes/:quizId/comments
    if (action === '/comments' && method === 'POST') {
      const player = await authenticatePlayer(cluster, request);
      if (!player) {
        return buildJsonResponse({ error: 'Player identity required to post a comment.' }, 401, request);
      }
      const homeShard = cluster.getShard(player.homeShardId) || coord;
      const allowed = await checkRateLimit(homeShard, `comment:${player.playerId}`, 15, 10 * 60 * 1000);
      if (!allowed) {
        return buildJsonResponse({ error: 'You are commenting too quickly. Please wait a moment.' }, 429, request);
      }

      const body = await readJsonBody(request);
      if (!body) {
        return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
      }
      const text = sanitizeText(body.body, 300);
      if (text.length < 2) {
        return buildJsonResponse({ error: 'Comment must be at least 2 characters.' }, 400, request);
      }
      const commentId = generateOpaqueId('cmt', 8);
      const now = Date.now();
      await hostShard.batch([
        {
          sql: 'INSERT INTO quiz_comments (comment_id, quiz_id, player_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          args: [commentId, quizId, player.playerId, player.displayName, text, now]
        },
        {
          sql: 'UPDATE quizzes SET comments_count = comments_count + 1 WHERE quiz_id = ?',
          args: [quizId]
        }
      ]);
      const cntRes = await hostShard.query('SELECT comments_count FROM quizzes WHERE quiz_id = ?', [quizId]);
      const commentsCount = Number(cntRes.rows && cntRes.rows[0] ? cntRes.rows[0].comments_count : 0);
      await coord.query('UPDATE quiz_directory SET comments_count = ? WHERE quiz_id = ?', [commentsCount, quizId]);

      return buildJsonResponse({
        comment: {
          commentId,
          playerId: player.playerId,
          authorName: player.displayName,
          body: text,
          createdAt: now
        },
        commentsCount
      }, 201, request);
    }
  }

  // --------------------------------------------------------------------------
  // 5. LEADERBOARD & MY ACTIVITY
  // --------------------------------------------------------------------------
  if (subPath === '/leaderboard' && method === 'GET') {
    const now = Date.now();
    await settleDueLeaderboardCycle(cluster, now);
    const player = await authenticatePlayer(cluster, request);
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 50;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [topRes, countRes, cycleInfo] = await Promise.all([
      coord.query(
        `SELECT player_id, display_name, total_points, cycle_points, quizzes_answered, quizzes_published, correct_answers, last_seen_at
         FROM player_directory
         ORDER BY cycle_points DESC, quizzes_answered DESC, created_at ASC, player_id ASC
         LIMIT ? OFFSET ?`,
        [limit, offset]
      ),
      coord.query('SELECT COUNT(*) AS total_players FROM player_directory', []),
      getLeaderboardCycleInfo(coord, now)
    ]);

    const totalPlayers = Number(countRes.rows && countRes.rows[0] ? countRes.rows[0].total_players : 0);
    const leaders = (topRes.rows || []).map((r, i) => {
      const rank = offset + i + 1;
      const cyclePoints = Math.max(0, Number(r.cycle_points || 0));
      return {
        rank,
        playerId: r.player_id,
        displayName: r.display_name,
        cyclePoints,
        totalPoints: Number(r.total_points || 0),
        prizePreview: cyclePoints > 0 ? getLeaderboardPrizeForRank(rank) : 0,
        quizzesAnswered: Number(r.quizzes_answered || 0),
        quizzesPublished: Number(r.quizzes_published || 0),
        correctAnswers: Number(r.correct_answers || 0),
        isMe: Boolean(player && player.playerId === r.player_id)
      };
    });
    const hasMore = offset + leaders.length < totalPlayers;

    let myRank = null;
    if (player) {
      const rankRes = await coord.query(
        `SELECT COUNT(*) + 1 AS rk FROM player_directory
         WHERE cycle_points > ? OR (cycle_points = ? AND quizzes_answered > ?)
         OR (cycle_points = ? AND quizzes_answered = ? AND created_at < ?)
         OR (cycle_points = ? AND quizzes_answered = ? AND created_at = ? AND player_id < ?)`,
        [
          player.cyclePoints,
          player.cyclePoints,
          player.quizzesAnswered,
          player.cyclePoints,
          player.quizzesAnswered,
          player.createdAt,
          player.cyclePoints,
          player.quizzesAnswered,
          player.createdAt,
          player.playerId
        ]
      );
      myRank = Number(rankRes.rows && rankRes.rows[0] ? rankRes.rows[0].rk : 1);
    }

    return buildJsonResponse({
      leaders,
      myRank,
      totalPlayers,
      limit,
      offset,
      hasMore,
      player,
      cycle: cycleInfo.cycle,
      lastCycle: cycleInfo.lastCycle
    }, 200, request);
  }

  if (subPath === '/activity' && method === 'GET') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Player identity required to view activity.' }, 401, request);
    }
    const homeShard = cluster.getShard(player.homeShardId) || coord;
    const hasStanding =
      Number(player.cyclePoints || 0) > 0 ||
      Number(player.quizzesAnswered || 0) > 0 ||
      Number(player.quizzesPublished || 0) > 0;

    const [actRes, createdRes, txRes, rankRes] = await Promise.all([
      homeShard.query(
        `SELECT activity_id, quiz_id, quiz_title, category, difficulty, score, total_questions, points_earned, submitted_at
         FROM player_activity WHERE player_id = ? ORDER BY submitted_at DESC LIMIT 60`,
        [player.playerId]
      ),
      coord.query(
        'SELECT * FROM quiz_directory WHERE creator_id = ? ORDER BY created_at DESC LIMIT 40',
        [player.playerId]
      ),
      coord.query(
        `SELECT tx_id, tx_type, amount, note, ref_type, ref_id, created_at
         FROM point_transactions WHERE player_id = ? ORDER BY created_at DESC LIMIT 20`,
        [player.playerId]
      ).catch(() => ({ rows: [] })),
      hasStanding
        ? coord.query(
            `SELECT COUNT(*) + 1 AS rk FROM player_directory
             WHERE cycle_points > ? OR (cycle_points = ? AND quizzes_answered > ?)
             OR (cycle_points = ? AND quizzes_answered = ? AND created_at < ?)
             OR (cycle_points = ? AND quizzes_answered = ? AND created_at = ? AND player_id < ?)`,
            [
              player.cyclePoints,
              player.cyclePoints,
              player.quizzesAnswered,
              player.cyclePoints,
              player.quizzesAnswered,
              player.createdAt,
              player.cyclePoints,
              player.quizzesAnswered,
              player.createdAt,
              player.playerId
            ]
          )
        : Promise.resolve({ rows: [] })
    ]);

    const myRank = hasStanding && rankRes.rows && rankRes.rows[0]
      ? Number(rankRes.rows[0].rk || 1)
      : null;

    return buildJsonResponse({
      player,
      myRank,
      answered: (actRes.rows || []).map((a) => ({
        activityId: a.activity_id,
        quizId: a.quiz_id,
        quizTitle: a.quiz_title,
        category: a.category,
        difficulty: a.difficulty,
        score: Number(a.score || 0),
        totalQuestions: Number(a.total_questions || 0),
        pointsEarned: Number(a.points_earned || 0),
        submittedAt: Number(a.submitted_at || 0)
      })),
      published: (createdRes.rows || []).map(formatQuizSummaryRow),
      transactions: (txRes.rows || []).map((t) => ({
        txId: t.tx_id,
        txType: t.tx_type,
        amount: Number(t.amount || 0),
        note: t.note || '',
        refType: t.ref_type || '',
        refId: t.ref_id || '',
        createdAt: Number(t.created_at || 0)
      }))
    }, 200, request);
  }

  // --------------------------------------------------------------------------
  // 5B. DAILY CALCULATOR REWARDS (Africa/Accra midnight reset, 20 pts/day max)
  // --------------------------------------------------------------------------
  if (subPath === '/calculators/daily-status' && method === 'GET') {
    const now = Date.now();
    const rawSlug = url.searchParams.get('slug') || '';
    const player = await authenticatePlayer(cluster, request);
    const status = await getDailyCalculatorRewardStatus(cluster, player, rawSlug, now);
    return buildJsonResponse(status, 200, request);
  }

  if (subPath === '/calculators/claim' && method === 'POST') {
    const player = await authenticatePlayer(cluster, request);
    if (!player) {
      return buildJsonResponse({ error: 'Valid Community player identity required to claim daily rewards.', code: 'PLAYER_UNAUTHORIZED' }, 401, request);
    }
    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }

    const rawSlug = body.calculatorSlug || body.slug || '';
    const proof = typeof body.resultSignature === 'string' ? body.resultSignature.trim() : '';
    if (proof.length < 4 || proof.length > 200) {
      return buildJsonResponse({ error: 'A valid completed calculation is required before claiming rewards.' }, 400, request);
    }

    const homeShard = cluster.getShard(player.homeShardId) || coord;
    const allowed = await checkRateLimit(homeShard, `calc_reward:${player.playerId}`, 40, 60 * 1000);
    if (!allowed) {
      return buildJsonResponse({ error: 'Too many reward requests. Please wait a moment and try again.' }, 429, request);
    }

    const result = await claimDailyCalculatorReward(cluster, player, rawSlug, Date.now());
    if (!result.ok) {
      return buildJsonResponse({ error: result.error }, result.status || 400, request);
    }
    return buildJsonResponse(result.data, result.status, request);
  }

  // --------------------------------------------------------------------------
  // 6. TURSO CLUSTER HEALTH & COMMUNITY ADMIN CONTROL PLANE
  // --------------------------------------------------------------------------
  if (subPath === '/cluster-health' && method === 'GET') {
    const detailedRequested = url.searchParams.get('detailed') === '1';
    const isAdmin = detailedRequested ? await isAuthorizedAdmin(request, env, cluster) : false;
    if (detailedRequested && !isAdmin) {
      return buildJsonResponse({ error: 'Admin authentication required for detailed shard diagnostics.' }, 401, request);
    }
    const probe = isAdmin && url.searchParams.get('probe') === '1';
    const summary = await cluster.getHealthSummary(isAdmin, probe);
    return buildJsonResponse(summary, 200, request);
  }

  if (subPath === '/admin/status' && method === 'GET') {
    const cfg = await getAdminConfigStatus(cluster, env);
    const hasClusterSecret = Boolean(getEnvValue(env, 'WORKER_CLUSTER_SECRET'));
    const groqConfigured = configuredGroqKeys(env).length > 0;
    return buildJsonResponse({
      adminConfigured: cfg.adminConfigured,
      authSource: cfg.authSource,
      clusterMode: cluster.mode,
      hasEnvPassword: Boolean(cfg.envPassword),
      hasClusterSecret,
      groqConfigured
    }, 200, request);
  }

  if (subPath === '/admin/bootstrap' && method === 'POST') {
    const ipHash = await sha256Hex(getClientIp(request));
    const allowed = await checkRateLimit(coord, `admin_auth:${ipHash}`, 20, 15 * 60 * 1000);
    if (!allowed) {
      return buildJsonResponse({ error: 'Too many authentication attempts. Please wait a few minutes.' }, 429, request);
    }

    const cfg = await getAdminConfigStatus(cluster, env);
    if (cfg.adminConfigured) {
      return buildJsonResponse({ error: 'Community admin password is already configured.' }, 403, request);
    }

    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 10 || password.length > 128) {
      return buildJsonResponse({ error: 'Admin password must be between 10 and 128 characters.' }, 400, request);
    }

    const passwordHash = await hashPasswordPbkdf2(password);
    const now = Date.now();
    const insertRes = await coord.query(
      'INSERT OR IGNORE INTO community_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)',
      [ADMIN_SETTING_PASSWORD_HASH, passwordHash, now]
    );
    if (!insertRes || Number(insertRes.rowsAffected || 0) === 0) {
      return buildJsonResponse({ error: 'Community admin password has already been claimed.' }, 409, request);
    }

    const sessionSecret = await getCoordinatorSessionSecret(cluster, env);
    const token = await mintAdminToken(sessionSecret, ADMIN_SESSION_TTL_MS);
    return buildJsonResponse({
      ok: true,
      token,
      expiresInMs: ADMIN_SESSION_TTL_MS,
      authSource: 'setup'
    }, 201, request);
  }

  if (subPath === '/admin/login' && method === 'POST') {
    const ipHash = await sha256Hex(getClientIp(request));
    const allowed = await checkRateLimit(coord, `admin_auth:${ipHash}`, 15, 15 * 60 * 1000);
    if (!allowed) {
      return buildJsonResponse({ error: 'Too many sign-in attempts. Please wait a few minutes before retrying.' }, 429, request);
    }

    const cfg = await getAdminConfigStatus(cluster, env);
    if (!cfg.adminConfigured) {
      return buildJsonResponse({ error: 'Admin password is not configured yet. Complete first-run setup first.' }, 409, request);
    }

    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password) {
      return buildJsonResponse({ error: 'Enter your admin password.' }, 400, request);
    }

    let valid = false;
    if (cfg.envPassword) {
      valid = constantTimeEqualStrings(password, cfg.envPassword);
    } else if (cfg.storedHash) {
      valid = await verifyPasswordPbkdf2(password, cfg.storedHash);
    }

    if (!valid) {
      return buildJsonResponse({ error: 'Incorrect admin password.' }, 401, request);
    }

    const sessionSecret = await getCoordinatorSessionSecret(cluster, env);
    const token = await mintAdminToken(sessionSecret, ADMIN_SESSION_TTL_MS);
    return buildJsonResponse({
      ok: true,
      token,
      expiresInMs: ADMIN_SESSION_TTL_MS,
      authSource: cfg.authSource
    }, 200, request);
  }

  if (subPath === '/admin/overview' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }

    const now = Date.now();
    const onlineSince = now - ONLINE_WINDOW_MS;
    const probe = url.searchParams.get('probe') === '1';

    const [dirCountsRes, playerCountsRes, onlineRes, recentQuizRes, clusterHealth] = await Promise.all([
      coord.query(
        `SELECT
           COUNT(*) AS total_quizzes,
           COALESCE(SUM(CASE WHEN expires_at >= ? THEN 1 ELSE 0 END), 0) AS active_quizzes,
           COALESCE(SUM(CASE WHEN expires_at < ? THEN 1 ELSE 0 END), 0) AS expired_quizzes,
           COALESCE(SUM(attempts_count), 0) AS total_attempts,
           COALESCE(SUM(likes_count), 0) AS total_likes,
           COALESCE(SUM(comments_count), 0) AS total_comments
         FROM quiz_directory`,
        [now, now]
      ),
      coord.query(
        `SELECT COUNT(*) AS total_players, COALESCE(SUM(total_points), 0) AS total_points
         FROM player_directory`,
        []
      ),
      coord.query(
        'SELECT COUNT(*) AS online_players FROM player_directory WHERE last_seen_at >= ?',
        [onlineSince]
      ),
      coord.query(
        'SELECT * FROM quiz_directory ORDER BY created_at DESC LIMIT 8',
        []
      ),
      cluster.getHealthSummary(true, probe)
    ]);

    const recentQuizzes = (recentQuizRes.rows || []).map(formatQuizSummaryRow);
    const recentComments = [];
    const shards = cluster.listShards().filter((s) => s.enabled !== false && s.status !== 'offline');
    await Promise.allSettled(
      shards.map(async (shard) => {
        try {
          const res = await shard.query(
            `SELECT c.comment_id, c.quiz_id, c.player_id, c.author_name, c.body, c.created_at, q.title AS quiz_title
             FROM quiz_comments c
             LEFT JOIN quizzes q ON q.quiz_id = c.quiz_id
             ORDER BY c.created_at DESC LIMIT 10`,
            []
          );
          for (const row of res.rows || []) {
            recentComments.push({
              commentId: row.comment_id,
              quizId: row.quiz_id,
              hostShardId: shard.shardId,
              quizTitle: row.quiz_title || 'Quiz',
              playerId: row.player_id,
              authorName: row.author_name,
              body: row.body,
              createdAt: Number(row.created_at || 0)
            });
          }
        } catch {
          // ignore unreachable shard comment poll
        }
      })
    );
    recentComments.sort((a, b) => b.createdAt - a.createdAt);

    const dq = (dirCountsRes.rows && dirCountsRes.rows[0]) || {};
    const pq = (playerCountsRes.rows && playerCountsRes.rows[0]) || {};
    const oq = (onlineRes.rows && onlineRes.rows[0]) || {};

    return buildJsonResponse({
      stats: {
        totalQuizzes: Number(dq.total_quizzes || 0),
        activeQuizzes: Number(dq.active_quizzes || 0),
        expiredQuizzes: Number(dq.expired_quizzes || 0),
        totalAttempts: Number(dq.total_attempts || 0),
        totalLikes: Number(dq.total_likes || 0),
        totalComments: Number(dq.total_comments || 0),
        totalPlayers: Number(pq.total_players || 0),
        totalPointsPool: Number(pq.total_points || 0),
        onlinePlayers: Number(oq.online_players || 0)
      },
      cluster: clusterHealth,
      recentQuizzes,
      recentComments: recentComments.slice(0, 12),
      scannedAt: now
    }, 200, request);
  }

  if (subPath === '/admin/quizzes' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }

    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const status = String(url.searchParams.get('status') || 'all').toLowerCase();
    const category = String(url.searchParams.get('category') || '').trim();
    const limit = Math.max(1, Math.min(100, Math.floor(Number(url.searchParams.get('limit') || 60))));
    const now = Date.now();

    const where = [];
    const args = [];
    if (status === 'active') {
      where.push('expires_at >= ?');
      args.push(now);
    } else if (status === 'expired') {
      where.push('expires_at < ?');
      args.push(now);
    }
    if (category && category !== 'All') {
      where.push('category = ?');
      args.push(category);
    }
    if (q) {
      where.push('(LOWER(title) LIKE ? OR LOWER(creator_name) LIKE ? OR LOWER(quiz_id) LIKE ? OR LOWER(category) LIKE ?)');
      const pat = `%${q}%`;
      args.push(pat, pat, pat, pat);
    }

    const sql = `SELECT * FROM quiz_directory ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`;
    args.push(limit);

    const [listRes, countRes] = await Promise.all([
      coord.query(sql, args),
      coord.query('SELECT COUNT(*) AS total FROM quiz_directory', [])
    ]);

    return buildJsonResponse({
      quizzes: (listRes.rows || []).map(formatQuizSummaryRow),
      totalCount: Number(countRes.rows && countRes.rows[0] ? countRes.rows[0].total : 0)
    }, 200, request);
  }

  if (subPath === '/admin/quizzes/generate' && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }

    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }

    const category = COMMUNITY_CATEGORIES.includes(body.category) ? body.category : '';
    if (!category) {
      return buildJsonResponse({ error: 'Please select a valid question category.' }, 400, request);
    }

    const difficulty = COMMUNITY_DIFFICULTIES.includes(body.difficulty) ? body.difficulty : '';
    if (!difficulty) {
      return buildJsonResponse({ error: 'Difficulty must be Easy, Medium, or Hard.' }, 400, request);
    }

    const rawCount = Number(body.questionCount);
    if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 20) {
      return buildJsonResponse({ error: 'Number of questions must be an integer between 1 and 20.' }, 400, request);
    }

    const pointRange = getDifficultyPointRange(difficulty);
    const rawPpq = body.pointsPerQuestion !== undefined && body.pointsPerQuestion !== null && body.pointsPerQuestion !== ''
      ? Number(body.pointsPerQuestion)
      : pointRange.defaultPoints;
    if (!Number.isInteger(rawPpq) || rawPpq < pointRange.min || rawPpq > pointRange.max) {
      return buildJsonResponse({
        error: `Points per question for ${difficulty} quizzes must be an integer between ${pointRange.min} and ${pointRange.max}.`
      }, 400, request);
    }

    const hasExpiry = body.expiryDays !== undefined && body.expiryDays !== null && body.expiryDays !== '';
    const rawExpiry = hasExpiry ? Number(body.expiryDays) : 0;
    const expiryDays = rawExpiry === 0 ? 0 : (ALLOWED_EXPIRY_DAYS.includes(rawExpiry) ? rawExpiry : 0);
    const topic = sanitizeText(body.topic || '', 120);

    const generated = await generateQuizWithGroq(env, {
      category,
      difficulty,
      questionCount: rawCount,
      pointsPerQuestion: rawPpq,
      expiryDays,
      topic
    });

    return buildJsonResponse(generated, 200, request);
  }

  if (subPath === '/admin/quizzes' && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }

    const body = await readJsonBody(request);
    const validated = validateStructuredQuizInput(body, { allowNoExpiry: true, defaultExpiryDays: 0 });
    if (validated.error) {
      return buildJsonResponse({ error: validated.error }, 400, request);
    }

    const creatorName = sanitizeAdminCreatorName(body.creatorName || 'AfriWidget');
    const createdQuiz = await persistQuizToCluster(cluster, coord, {
      ...validated,
      creatorId: 'admin_afriwidget',
      creatorName
    });

    return buildJsonResponse({ quiz: { ...createdQuiz, neverExpires: createdQuiz.expiryDays === 0, expired: false } }, 201, request);
  }

  const adminQuizRestoreMatch = subPath.match(/^\/admin\/quizzes\/(qz_[a-zA-Z0-9_-]+)\/restore$/);
  if (adminQuizRestoreMatch && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const quizId = adminQuizRestoreMatch[1];
    const dirRes = await coord.query('SELECT * FROM quiz_directory WHERE quiz_id = ?', [quizId]);
    const dirRow = dirRes.rows && dirRes.rows[0];
    if (!dirRow) {
      return buildJsonResponse({ error: 'Quiz not found.' }, 404, request);
    }
    const body = (await readJsonBody(request)) || {};
    const hasExpiry = body.expiryDays !== undefined && body.expiryDays !== null && body.expiryDays !== '';
    const rawExpiry = hasExpiry ? Number(body.expiryDays) : 0;
    const expiryDays = rawExpiry === 0 ? 0 : (ALLOWED_EXPIRY_DAYS.includes(rawExpiry) ? rawExpiry : 0);
    const now = Date.now();
    const expiresAt = expiryDays === 0
      ? NEVER_EXPIRES_AT
      : now + expiryDays * 24 * 60 * 60 * 1000;

    await coord.query(
      'UPDATE quiz_directory SET expiry_days = ?, expires_at = ? WHERE quiz_id = ?',
      [expiryDays, expiresAt, quizId]
    );

    let shardSynced = false;
    const hostShard = cluster.getShard(dirRow.host_shard_id);
    if (hostShard) {
      try {
        await hostShard.query(
          'UPDATE quizzes SET expiry_days = ?, expires_at = ? WHERE quiz_id = ?',
          [expiryDays, expiresAt, quizId]
        );
        shardSynced = true;
      } catch {
        shardSynced = false;
      }
    }

    const updatedRes = await coord.query('SELECT * FROM quiz_directory WHERE quiz_id = ?', [quizId]);
    const updatedRow = updatedRes.rows && updatedRes.rows[0] ? updatedRes.rows[0] : { ...dirRow, expiry_days: expiryDays, expires_at: expiresAt };
    return buildJsonResponse({ quiz: formatQuizSummaryRow(updatedRow), shardSynced }, 200, request);
  }

  const adminQuizMatch = subPath.match(/^\/admin\/quizzes\/(qz_[a-zA-Z0-9_-]+)$/);
  if (adminQuizMatch) {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const quizId = adminQuizMatch[1];
    const dirRes = await coord.query('SELECT * FROM quiz_directory WHERE quiz_id = ?', [quizId]);
    const dirRow = dirRes.rows && dirRes.rows[0];
    if (!dirRow) {
      return buildJsonResponse({ error: 'Quiz not found.' }, 404, request);
    }
    const hostShard = cluster.getShard(dirRow.host_shard_id);

    if (method === 'GET') {
      if (!hostShard) {
        return buildJsonResponse({
          quiz: formatQuizSummaryRow(dirRow),
          questions: [],
          comments: [],
          submissions: [],
          shardAvailable: false
        }, 200, request);
      }

      try {
        const [qRes, commentsRes, subRes] = await hostShard.batch([
          {
            sql: 'SELECT question_id, sort_order, prompt, options_json, correct_index, points_value FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC',
            args: [quizId]
          },
          {
            sql: 'SELECT comment_id, player_id, author_name, body, created_at FROM quiz_comments WHERE quiz_id = ? ORDER BY created_at DESC LIMIT 100',
            args: [quizId]
          },
          {
            sql: 'SELECT submission_id, player_id, player_name, correct_count, total_questions, points_awarded, submitted_at FROM quiz_submissions WHERE quiz_id = ? ORDER BY submitted_at DESC LIMIT 30',
            args: [quizId]
          }
        ]);

        const questions = (qRes.rows || []).map((qItem) => {
          let options = [];
          try { options = JSON.parse(qItem.options_json || '[]'); } catch { options = []; }
          return {
            questionId: qItem.question_id,
            sortOrder: Number(qItem.sort_order),
            prompt: qItem.prompt,
            options,
            correctIndex: Number(qItem.correct_index),
            pointsValue: Number(qItem.points_value || 0)
          };
        });

        return buildJsonResponse({
          quiz: formatQuizSummaryRow(dirRow),
          questions,
          comments: (commentsRes.rows || []).map((c) => ({
            commentId: c.comment_id,
            quizId,
            playerId: c.player_id,
            authorName: c.author_name,
            body: c.body,
            createdAt: Number(c.created_at || 0)
          })),
          submissions: (subRes.rows || []).map((s) => ({
            submissionId: s.submission_id,
            playerId: s.player_id,
            playerName: s.player_name,
            correctCount: Number(s.correct_count || 0),
            totalQuestions: Number(s.total_questions || 0),
            pointsAwarded: Number(s.points_awarded || 0),
            submittedAt: Number(s.submitted_at || 0)
          })),
          shardAvailable: true
        }, 200, request);
      } catch {
        return buildJsonResponse({
          quiz: formatQuizSummaryRow(dirRow),
          questions: [],
          comments: [],
          submissions: [],
          shardAvailable: false
        }, 200, request);
      }
    }

    if (method === 'DELETE') {
      let shardCleaned = false;
      if (hostShard) {
        try {
          await hostShard.batch([
            { sql: 'DELETE FROM quiz_questions WHERE quiz_id = ?', args: [quizId] },
            { sql: 'DELETE FROM quiz_submissions WHERE quiz_id = ?', args: [quizId] },
            { sql: 'DELETE FROM quiz_likes WHERE quiz_id = ?', args: [quizId] },
            { sql: 'DELETE FROM quiz_comments WHERE quiz_id = ?', args: [quizId] },
            { sql: 'DELETE FROM quizzes WHERE quiz_id = ?', args: [quizId] }
          ]);
          shardCleaned = true;
        } catch {
          shardCleaned = false;
        }
      }

      const now = Date.now();
      await coord.query('DELETE FROM quiz_directory WHERE quiz_id = ?', [quizId]);
      if (dirRow.creator_id) {
        await coord.query(
          'UPDATE player_directory SET quizzes_published = MAX(0, quizzes_published - 1), updated_at = ? WHERE player_id = ?',
          [now, dirRow.creator_id]
        );
        const creatorDir = await coord.query('SELECT home_shard_id FROM player_directory WHERE player_id = ?', [dirRow.creator_id]);
        const cShardId = creatorDir.rows && creatorDir.rows[0] ? creatorDir.rows[0].home_shard_id : null;
        const cShard = cShardId ? cluster.getShard(cShardId) : null;
        if (cShard) {
          await Promise.allSettled([
            cShard.query(
              'UPDATE players SET quizzes_published = MAX(0, quizzes_published - 1), updated_at = ? WHERE player_id = ?',
              [now, dirRow.creator_id]
            )
          ]);
        }
      }

      return buildJsonResponse({
        ok: true,
        quizId,
        shardCleaned
      }, 200, request);
    }
  }

  if (subPath === '/admin/comments' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }

    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(100, Math.floor(Number(url.searchParams.get('limit') || 60))));
    const shards = cluster.listShards().filter((s) => s.enabled !== false && s.status !== 'offline');
    const items = [];

    await Promise.allSettled(
      shards.map(async (shard) => {
        try {
          const whereSql = q
            ? 'WHERE (LOWER(c.body) LIKE ? OR LOWER(c.author_name) LIKE ? OR LOWER(c.quiz_id) LIKE ? OR LOWER(COALESCE(q.title, \'\')) LIKE ?)'
            : '';
          const args = q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, limit] : [limit];
          const res = await shard.query(
            `SELECT c.comment_id, c.quiz_id, c.player_id, c.author_name, c.body, c.created_at, q.title AS quiz_title
             FROM quiz_comments c
             LEFT JOIN quizzes q ON q.quiz_id = c.quiz_id
             ${whereSql}
             ORDER BY c.created_at DESC
             LIMIT ?`,
            args
          );
          for (const row of res.rows || []) {
            items.push({
              commentId: row.comment_id,
              quizId: row.quiz_id,
              hostShardId: shard.shardId,
              quizTitle: row.quiz_title || 'Quiz',
              playerId: row.player_id,
              authorName: row.author_name,
              body: row.body,
              createdAt: Number(row.created_at || 0)
            });
          }
        } catch {
          // skip offline shard
        }
      })
    );

    items.sort((a, b) => b.createdAt - a.createdAt);
    return buildJsonResponse({
      comments: items.slice(0, limit)
    }, 200, request);
  }

  const adminCommentDeleteMatch = subPath.match(/^\/admin\/comments\/(qz_[a-zA-Z0-9_-]+)\/(cmt_[a-zA-Z0-9_-]+)$/);
  if (adminCommentDeleteMatch && method === 'DELETE') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const quizId = adminCommentDeleteMatch[1];
    const commentId = adminCommentDeleteMatch[2];

    const dirRes = await coord.query('SELECT host_shard_id FROM quiz_directory WHERE quiz_id = ?', [quizId]);
    const dirRow = dirRes.rows && dirRes.rows[0];
    let targetShard = dirRow ? cluster.getShard(dirRow.host_shard_id) : null;

    if (!targetShard) {
      for (const s of cluster.listShards()) {
        try {
          const chk = await s.query('SELECT 1 AS ok FROM quiz_comments WHERE comment_id = ? AND quiz_id = ?', [commentId, quizId]);
          if (chk.rows && chk.rows.length > 0) {
            targetShard = s;
            break;
          }
        } catch {
          // continue checking
        }
      }
    }

    if (!targetShard) {
      return buildJsonResponse({ error: 'Comment or host shard not found.' }, 404, request);
    }

    const delRes = await targetShard.query(
      'DELETE FROM quiz_comments WHERE comment_id = ? AND quiz_id = ?',
      [commentId, quizId]
    );
    if (!delRes || Number(delRes.rowsAffected || 0) === 0) {
      return buildJsonResponse({ error: 'Comment not found.' }, 404, request);
    }

    await targetShard.query(
      'UPDATE quizzes SET comments_count = MAX(0, comments_count - 1) WHERE quiz_id = ?',
      [quizId]
    );
    const cntRes = await targetShard.query('SELECT comments_count FROM quizzes WHERE quiz_id = ?', [quizId]);
    const commentsCount = Number(cntRes.rows && cntRes.rows[0] ? cntRes.rows[0].comments_count : 0);

    if (dirRow) {
      await coord.query('UPDATE quiz_directory SET comments_count = ? WHERE quiz_id = ?', [commentsCount, quizId]);
    }

    return buildJsonResponse({
      ok: true,
      quizId,
      commentId,
      commentsCount
    }, 200, request);
  }

  if (subPath === '/admin/players' && method === 'GET') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }

    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const sort = String(url.searchParams.get('sort') || 'points').toLowerCase();
    const limit = Math.max(1, Math.min(100, Math.floor(Number(url.searchParams.get('limit') || 60))));

    const where = [];
    const args = [];
    if (q) {
      where.push('(LOWER(display_name) LIKE ? OR LOWER(player_id) LIKE ?)');
      const pat = `%${q}%`;
      args.push(pat, pat);
    }

    const orderBy = sort === 'recent'
      ? 'last_seen_at DESC, created_at DESC'
      : (sort === 'published' ? 'quizzes_published DESC, total_points DESC' : 'total_points DESC, quizzes_answered DESC, created_at ASC');

    const sql = `SELECT player_id, home_shard_id, display_name, recovery_hash, total_points, reserved_points, quizzes_answered, quizzes_published, correct_answers, created_at, last_seen_at
                 FROM player_directory ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY ${orderBy} LIMIT ?`;
    args.push(limit);

    const [listRes, countRes] = await Promise.all([
      coord.query(sql, args),
      coord.query('SELECT COUNT(*) AS total FROM player_directory', [])
    ]);

    return buildJsonResponse({
      players: (listRes.rows || []).map((r) => {
        const totalPoints = Number(r.total_points || 0);
        const reservedPoints = Math.max(0, Number(r.reserved_points || 0));
        return {
          playerId: r.player_id,
          homeShardId: r.home_shard_id,
          displayName: r.display_name,
          hasRecoveryCode: Boolean(r.recovery_hash),
          totalPoints,
          reservedPoints,
          availablePoints: Math.max(0, totalPoints - reservedPoints),
          quizzesAnswered: Number(r.quizzes_answered || 0),
          quizzesPublished: Number(r.quizzes_published || 0),
          correctAnswers: Number(r.correct_answers || 0),
          createdAt: Number(r.created_at || 0),
          lastSeenAt: Number(r.last_seen_at || 0)
        };
      }),
      totalCount: Number(countRes.rows && countRes.rows[0] ? countRes.rows[0].total : 0)
    }, 200, request);
  }

  const adminPlayerActionMatch = subPath.match(/^\/admin\/players\/(ply_[a-zA-Z0-9_-]+)(\/reset-points)?$/);
  if (adminPlayerActionMatch) {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const playerId = adminPlayerActionMatch[1];
    const action = adminPlayerActionMatch[2] || '';

    const dirRes = await coord.query('SELECT player_id, home_shard_id, reserved_points FROM player_directory WHERE player_id = ?', [playerId]);
    const dirRow = dirRes.rows && dirRes.rows[0];
    if (!dirRow) {
      return buildJsonResponse({ error: 'Player not found.' }, 404, request);
    }
    const homeShard = cluster.getShard(dirRow.home_shard_id);

    if (action === '/reset-points' && method === 'POST') {
      const reservedPts = Math.max(0, Number(dirRow.reserved_points || 0));
      if (reservedPts > 0) {
        return buildJsonResponse({
          error: `Cannot reset points while this user has ${reservedPts} points reserved in active auctions. Close or cancel those auctions first.`
        }, 409, request);
      }
      const now = Date.now();
      await coord.query(
        'UPDATE player_directory SET total_points = 0, cycle_points = 0, correct_answers = 0, updated_at = ? WHERE player_id = ? AND reserved_points = 0',
        [now, playerId]
      );
      if (homeShard) {
        await Promise.allSettled([
          homeShard.query(
            'UPDATE players SET total_points = 0, cycle_points = 0, correct_answers = 0, updated_at = ? WHERE player_id = ?',
            [now, playerId]
          )
        ]);
      }
      return buildJsonResponse({ ok: true, playerId, totalPoints: 0, cyclePoints: 0 }, 200, request);
    }

    if (!action && method === 'DELETE') {
      if (homeShard) {
        await Promise.allSettled([
          homeShard.batch([
            { sql: 'DELETE FROM player_activity WHERE player_id = ?', args: [playerId] },
            { sql: 'DELETE FROM players WHERE player_id = ?', args: [playerId] }
          ])
        ]);
      }
      await coord.query('DELETE FROM player_directory WHERE player_id = ?', [playerId]);
      return buildJsonResponse({ ok: true, playerId }, 200, request);
    }
  }

  if (subPath === '/admin/shards' && method === 'POST') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const body = await readJsonBody(request);
    if (!body) {
      return buildJsonResponse({ error: 'Invalid JSON payload.' }, 400, request);
    }
    const result = await cluster.registerShard({
      url: body.url,
      authToken: body.authToken,
      label: body.label,
      weight: body.weight
    });
    if (!result.ok) {
      return buildJsonResponse({ error: result.error }, result.status || 400, request);
    }
    return buildJsonResponse({ ok: true, shard: result.shard }, 201, request);
  }

  const shardDeleteMatch = subPath.match(/^\/admin\/shards\/([a-zA-Z0-9_-]+)$/);
  if (shardDeleteMatch && method === 'DELETE') {
    if (!(await isAuthorizedAdmin(request, env, cluster))) {
      return buildJsonResponse({ error: 'Admin authentication required.' }, 401, request);
    }
    const result = await cluster.removeRuntimeShard(shardDeleteMatch[1]);
    if (!result.ok) {
      return buildJsonResponse({ error: result.error }, result.status || 400, request);
    }
    return buildJsonResponse({ ok: true, removedShardId: result.shardId }, 200, request);
  }

    return buildJsonResponse({ error: 'Community API endpoint not found.' }, 404, request);
  } catch (err) {
    const rawMsg = err && err.message ? String(err.message) : 'Community database request failed.';
    const safeMsg = rawMsg.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]').slice(0, 240);
    const status = err && Number.isInteger(err.status) && err.status >= 400 && err.status < 600
      ? err.status
      : 502;
    return buildJsonResponse(
      {
        error: safeMsg,
        code: (err && err.code) || 'COMMUNITY_DB_ERROR'
      },
      status,
      request
    );
  }
}
