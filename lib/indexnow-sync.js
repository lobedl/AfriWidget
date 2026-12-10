import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { computeNormalizedHtmlHash, SITE_ORIGIN } from './seo-sitemap.js';
import {
  INDEXNOW_ENDPOINT,
  SITE_HOST,
  buildKeyLocation,
  deduplicateUrls,
  isValidIndexNowKey,
  maskIndexNowKey,
  normalizeAfriWidgetUrl,
  submitIndexNowBatch,
  verifyKeyFileLive
} from './indexnow.js';

export const INDEXNOW_STATE_FILE = '.indexnow-state.json';
export const INDEXNOW_LOG_FILE = '.indexnow-logs.jsonl';
const MAX_LOG_LINES = 500;
const DUPLICATE_COOLDOWN_MS = 10 * 60 * 1000;

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.wrangler',
  '.aistudio',
  '.agents',
  'workers',
  'functions',
  'netlify',
  'scripts',
  'lib',
  'tests',
  'attached_assets',
  'src',
  'public',
  'content',
  'app'
]);

export function loadEnvIfPresent(rootDir = process.cwd()) {
  try {
    const envPath = path.join(rootDir, '.env');
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore optional .env read errors
  }
}

export function resolveIndexNowKey(rootDir = process.cwd()) {
  loadEnvIfPresent(rootDir);
  const envKey = String(process.env.INDEXNOW_KEY || '').trim();
  if (isValidIndexNowKey(envKey)) {
    return { key: envKey, source: 'env' };
  }
  return { key: '', source: 'missing' };
}

function walkIndexableHtml(rootDir) {
  const results = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        if (
          rel === '404.html' ||
          rel.startsWith('community/admin/') ||
          rel.startsWith('discussion/admin/') ||
          /^google[a-z0-9]+\.html$/i.test(rel)
        ) {
          continue;
        }
        results.push(rel);
      }
    }
  }
  walk(rootDir);
  results.sort();
  return results;
}

function getCanonicalOrExpectedUrl(relPath, html) {
  const robotsMatch =
    html.match(/<meta[^>]+name=["']robots["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']robots["']/i);
  if (robotsMatch && /noindex/i.test(robotsMatch[1])) {
    return { url: null, isNoindex: true };
  }

  const canonMatch =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  if (canonMatch && canonMatch[1]) {
    const normalized = normalizeAfriWidgetUrl(canonMatch[1].trim(), SITE_ORIGIN);
    if (normalized) return { url: normalized, isNoindex: false };
  }

  if (relPath === 'index.html') return { url: `${SITE_ORIGIN}/`, isNoindex: false };
  if (relPath.endsWith('/index.html')) {
    return { url: `${SITE_ORIGIN}/${relPath.slice(0, -10)}`, isNoindex: false };
  }
  return { url: `${SITE_ORIGIN}/${relPath.slice(0, -5)}`, isNoindex: false };
}

export function scanCurrentSitePages(rootDir = process.cwd()) {
  const relFiles = walkIndexableHtml(rootDir);
  const pages = new Map();

  for (const relPath of relFiles) {
    const fullPath = path.join(rootDir, relPath);
    const html = fs.readFileSync(fullPath, 'utf8');
    const { url, isNoindex } = getCanonicalOrExpectedUrl(relPath, html);
    if (isNoindex || !url) continue;
    const hash = computeNormalizedHtmlHash(html);
    pages.set(url, { url, relPath, hash });
  }

  return pages;
}

export function readIndexNowState(rootDir = process.cwd()) {
  const statePath = path.join(rootDir, INDEXNOW_STATE_FILE);
  if (!fs.existsSync(statePath)) {
    return { exists: false, data: { version: 1, endpoint: INDEXNOW_ENDPOINT, updatedAt: null, urls: {}, deleted: {} } };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return {
      exists: true,
      data: {
        version: 1,
        endpoint: INDEXNOW_ENDPOINT,
        updatedAt: parsed.updatedAt || null,
        urls: parsed.urls && typeof parsed.urls === 'object' ? parsed.urls : {},
        deleted: parsed.deleted && typeof parsed.deleted === 'object' ? parsed.deleted : {}
      }
    };
  } catch {
    return { exists: false, data: { version: 1, endpoint: INDEXNOW_ENDPOINT, updatedAt: null, urls: {}, deleted: {} } };
  }
}

export function writeIndexNowState(stateData, rootDir = process.cwd()) {
  const statePath = path.join(rootDir, INDEXNOW_STATE_FILE);
  fs.writeFileSync(statePath, `${JSON.stringify(stateData, null, 2)}\n`, 'utf8');
}

export function appendIndexNowLog(entry, rootDir = process.cwd()) {
  const logPath = path.join(rootDir, INDEXNOW_LOG_FILE);
  let lines = [];
  if (fs.existsSync(logPath)) {
    lines = fs
      .readFileSync(logPath, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean);
  }
  lines.push(JSON.stringify(entry));
  if (lines.length > MAX_LOG_LINES) {
    lines = lines.slice(lines.length - MAX_LOG_LINES);
  }
  fs.writeFileSync(logPath, `${lines.join('\n')}\n`, 'utf8');
}

export function seedIndexNowBaseline(rootDir = process.cwd()) {
  const currentPages = scanCurrentSitePages(rootDir);
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const urls = {};
  for (const [url, info] of currentPages.entries()) {
    urls[url] = {
      relPath: info.relPath,
      hash: info.hash,
      seededAt: nowIso
    };
  }
  const state = {
    version: 1,
    endpoint: INDEXNOW_ENDPOINT,
    updatedAt: nowIso,
    urls,
    deleted: {}
  };
  writeIndexNowState(state, rootDir);
  return { totalSeeded: currentPages.size, updatedAt: nowIso };
}

function detectGitDiffUrls(rootDir, sinceRef) {
  const added = [];
  const updated = [];
  const deleted = [];
  if (!sinceRef) return { added, updated, deleted };
  try {
    const out = execSync(`git diff --name-status ${sinceRef} HEAD`, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    for (const line of out.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split(/\t+/);
      const status = parts[0] || '';
      const filePath = (parts[parts.length - 1] || '').replace(/\\/g, '/');
      if (!filePath.endsWith('.html')) continue;
      if (filePath === '404.html' || filePath.startsWith('community/admin/') || filePath.startsWith('discussion/admin/')) {
        continue;
      }
      const expected =
        filePath === 'index.html'
          ? `${SITE_ORIGIN}/`
          : filePath.endsWith('/index.html')
            ? `${SITE_ORIGIN}/${filePath.slice(0, -10)}`
            : `${SITE_ORIGIN}/${filePath.slice(0, -5)}`;
      if (status.startsWith('A')) added.push(expected);
      else if (status.startsWith('M') || status.startsWith('R')) updated.push(expected);
      else if (status.startsWith('D')) deleted.push(expected);
    }
  } catch {
    // ignore if not a git repo or ref invalid
  }
  return { added, updated, deleted };
}

export function detectIndexNowChanges(rootDir = process.cwd(), options = {}) {
  const {
    explicitUrls = [],
    deletedUrls = [],
    sinceRef = '',
    force = false,
    cooldownMs = DUPLICATE_COOLDOWN_MS
  } = options;

  const currentPages = scanCurrentSitePages(rootDir);
  const { exists: hasState, data: prevState } = readIndexNowState(rootDir);
  const nowMs = Date.now();

  const published = [];
  const updated = [];
  const deleted = [];
  const skippedDuplicates = [];
  const explicit = [];

  if (hasState) {
    // Check published and meaningfully updated URLs
    for (const [url, info] of currentPages.entries()) {
      const prev = prevState.urls[url];
      if (!prev) {
        published.push(url);
        continue;
      }
      if (prev.hash !== info.hash) {
        const lastTs = prev.lastSubmittedAt ? Date.parse(prev.lastSubmittedAt) : 0;
        if (!force && lastTs && nowMs - lastTs < cooldownMs && prev.lastSubmittedHash === info.hash) {
          skippedDuplicates.push({ url, reason: 'cooldown' });
        } else {
          updated.push(url);
        }
      }
    }

    // Check deleted (or newly noindexed) URLs
    for (const url of Object.keys(prevState.urls)) {
      if (!currentPages.has(url)) {
        const alreadyDeleted = prevState.deleted[url];
        if (!alreadyDeleted || force) {
          deleted.push(url);
        } else {
          skippedDuplicates.push({ url, reason: 'already-notified-deleted' });
        }
      }
    }
  } else if (sinceRef) {
    const gitChanges = detectGitDiffUrls(rootDir, sinceRef);
    published.push(...gitChanges.added);
    updated.push(...gitChanges.updated);
    deleted.push(...gitChanges.deleted);
  }

  for (const raw of explicitUrls) {
    const norm = normalizeAfriWidgetUrl(raw, SITE_ORIGIN);
    if (!norm) continue;
    const prev = prevState.urls[norm];
    const curr = currentPages.get(norm);
    const lastTs = prev?.lastSubmittedAt ? Date.parse(prev.lastSubmittedAt) : 0;
    if (!force && prev && curr && prev.hash === curr.hash && lastTs && nowMs - lastTs < cooldownMs) {
      skippedDuplicates.push({ url: norm, reason: 'unchanged-recent-submission' });
    } else {
      explicit.push(norm);
    }
  }

  for (const raw of deletedUrls) {
    const norm = normalizeAfriWidgetUrl(raw, SITE_ORIGIN);
    if (!norm) continue;
    if (!force && prevState.deleted[norm]) {
      skippedDuplicates.push({ url: norm, reason: 'already-notified-deleted' });
    } else {
      deleted.push(norm);
    }
  }

  const allUrls = deduplicateUrls([...published, ...updated, ...deleted, ...explicit], SITE_ORIGIN);

  return {
    hasState,
    currentPages,
    prevState,
    published: deduplicateUrls(published, SITE_ORIGIN),
    updated: deduplicateUrls(updated, SITE_ORIGIN),
    deleted: deduplicateUrls(deleted, SITE_ORIGIN),
    explicit: deduplicateUrls(explicit, SITE_ORIGIN),
    skippedDuplicates,
    allUrls
  };
}

export async function runAutoIndexNow(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const verifyRemoteKey = options.verifyRemoteKey !== false;
  const trigger = options.trigger || 'cli';

  const { key } = resolveIndexNowKey(rootDir);
  if (!key) {
    const msg = 'INDEXNOW_KEY environment variable is not configured.';
    appendIndexNowLog(
      {
        timestamp: new Date().toISOString(),
        trigger,
        ok: false,
        skipped: true,
        reason: msg
      },
      rootDir
    );
    return { ok: false, skipped: true, reason: msg };
  }

  const plan = detectIndexNowChanges(rootDir, {
    explicitUrls: options.explicitUrls || [],
    deletedUrls: options.deletedUrls || [],
    sinceRef: options.sinceRef || '',
    force,
    cooldownMs: options.cooldownMs
  });

  if (!plan.hasState && plan.allUrls.length === 0) {
    seedIndexNowBaseline(rootDir);
  }

  if (plan.allUrls.length === 0) {
    const summary = {
      ok: true,
      skipped: true,
      reason: 'No newly published, meaningfully updated, or deleted URLs detected.',
      skippedDuplicates: plan.skippedDuplicates.length,
      keyPreview: maskIndexNowKey(key)
    };
    appendIndexNowLog(
      {
        timestamp: new Date().toISOString(),
        trigger,
        ok: true,
        submittedCount: 0,
        skippedDuplicates: plan.skippedDuplicates.length,
        reason: summary.reason
      },
      rootDir
    );
    return summary;
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      endpoint: INDEXNOW_ENDPOINT,
      keyPreview: maskIndexNowKey(key),
      counts: {
        published: plan.published.length,
        updated: plan.updated.length,
        deleted: plan.deleted.length,
        explicit: plan.explicit.length,
        skippedDuplicates: plan.skippedDuplicates.length,
        totalToSubmit: plan.allUrls.length
      },
      urls: plan.allUrls
    };
  }

  let keyCheck = null;
  if (verifyRemoteKey) {
    keyCheck = await verifyKeyFileLive({
      key,
      keyLocation: buildKeyLocation(key, SITE_ORIGIN),
      fetchImpl: options.fetchImpl || globalThis.fetch
    });
  }

  const result = await submitIndexNowBatch({
    urls: plan.allUrls,
    key,
    host: SITE_HOST,
    keyLocation: buildKeyLocation(key, SITE_ORIGIN),
    endpoint: INDEXNOW_ENDPOINT,
    fetchImpl: options.fetchImpl || globalThis.fetch
  });

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (result.ok) {
    const nextUrls = { ...plan.prevState.urls };
    const nextDeleted = { ...plan.prevState.deleted };

    for (const [url, info] of plan.currentPages.entries()) {
      const wasSubmitted = plan.allUrls.includes(url);
      const prevEntry = nextUrls[url] || {};
      nextUrls[url] = {
        relPath: info.relPath,
        hash: info.hash,
        lastSubmittedAt: wasSubmitted ? nowIso : prevEntry.lastSubmittedAt || null,
        lastSubmittedHash: wasSubmitted ? info.hash : prevEntry.lastSubmittedHash || info.hash,
        lastStatus: wasSubmitted ? result.batches[0]?.status || 200 : prevEntry.lastStatus || null
      };
      if (nextDeleted[url]) {
        delete nextDeleted[url];
      }
    }

    for (const delUrl of plan.deleted) {
      delete nextUrls[delUrl];
      nextDeleted[delUrl] = {
        deletedAt: nowIso,
        lastStatus: result.batches[0]?.status || 200
      };
    }

    writeIndexNowState(
      {
        version: 1,
        endpoint: INDEXNOW_ENDPOINT,
        updatedAt: nowIso,
        urls: nextUrls,
        deleted: nextDeleted
      },
      rootDir
    );
  }

  const logEntry = {
    timestamp: nowIso,
    trigger,
    ok: result.ok,
    endpoint: INDEXNOW_ENDPOINT,
    keyPreview: maskIndexNowKey(key),
    keyCheck: keyCheck ? { ok: keyCheck.ok, status: keyCheck.status } : null,
    counts: {
      published: plan.published.length,
      updated: plan.updated.length,
      deleted: plan.deleted.length,
      explicit: plan.explicit.length,
      skippedDuplicates: plan.skippedDuplicates.length
    },
    submittedCount: result.submittedCount,
    batches: result.batches,
    errors: result.errors
  };
  appendIndexNowLog(logEntry, rootDir);

  return {
    ...result,
    keyCheck,
    counts: logEntry.counts
  };
}
