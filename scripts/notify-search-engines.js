import fs from 'fs';
import path from 'path';
import {
  INDEXNOW_LOG_FILE,
  detectIndexNowChanges,
  readIndexNowState,
  resolveIndexNowKey,
  runAutoIndexNow,
  seedIndexNowBaseline
} from '../lib/indexnow-sync.js';
import { buildKeyLocation, maskIndexNowKey, verifyKeyFileLive } from '../lib/indexnow.js';

const SITE_ORIGIN = 'https://afriwidget.com';
const FEED_URL = `${SITE_ORIGIN}/feed.xml`;
const WEBSUB_HUB = 'https://pubsubhubbub.appspot.com/';

function parseCliArgs(argv) {
  const opts = {
    dryRun: false,
    seedBaseline: false,
    force: false,
    status: false,
    indexnowOnly: false,
    verifyRemoteKey: true,
    sinceRef: '',
    explicitUrls: [],
    deletedUrls: []
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--seed-baseline') opts.seedBaseline = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--status') opts.status = true;
    else if (a === '--indexnow-only') opts.indexnowOnly = true;
    else if (a === '--no-verify') opts.verifyRemoteKey = false;
    else if (a === '--since' && argv[i + 1]) opts.sinceRef = argv[++i];
    else if (a.startsWith('--since=')) opts.sinceRef = a.slice('--since='.length);
    else if (a === '--url' && argv[i + 1]) opts.explicitUrls.push(argv[++i]);
    else if (a.startsWith('--url=')) opts.explicitUrls.push(a.slice('--url='.length));
    else if (a === '--deleted' && argv[i + 1]) opts.deletedUrls.push(argv[++i]);
    else if (a.startsWith('--deleted=')) opts.deletedUrls.push(a.slice('--deleted='.length));
  }
  return opts;
}

async function notifyWebSub() {
  try {
    const body = new URLSearchParams({
      'hub.mode': 'publish',
      'hub.url': FEED_URL
    });
    const res = await fetch(WEBSUB_HUB, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    console.log(`[WebSub] Google PubSubHubbub ping -> HTTP ${res.status} (${FEED_URL})`);
  } catch (err) {
    console.warn(`[WebSub] Notification failed: ${err.message}`);
  }
}

async function printStatus(rootDir) {
  const { key } = resolveIndexNowKey(rootDir);
  const state = readIndexNowState(rootDir);
  const diff = detectIndexNowChanges(rootDir);

  console.log('[IndexNow] Status Summary');
  console.log(`  API Key configured : ${key ? `Yes (${maskIndexNowKey(key)})` : 'No (set INDEXNOW_KEY)'}`);
  console.log(`  State file tracked : ${state.exists ? `${Object.keys(state.data.urls).length} URL(s) (updated ${state.data.updatedAt})` : 'Not seeded yet'}`);
  console.log(`  Pending changes    : ${diff.allUrls.length} total (published: ${diff.published.length}, updated: ${diff.updated.length}, deleted: ${diff.deleted.length})`);

  if (key) {
    const live = await verifyKeyFileLive({ key, keyLocation: buildKeyLocation(key, SITE_ORIGIN) });
    console.log(`  Live key file check: HTTP ${live.status} (${live.ok ? 'MATCHED' : live.error})`);
  }

  const logPath = path.join(rootDir, INDEXNOW_LOG_FILE);
  if (fs.existsSync(logPath)) {
    const recent = fs
      .readFileSync(logPath, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-5);
    console.log(`  Recent submissions : ${recent.length} entry/entries`);
    for (const line of recent) {
      try {
        const parsed = JSON.parse(line);
        console.log(`    - ${parsed.timestamp} | ok=${parsed.ok} | count=${parsed.submittedCount ?? 0} | ${parsed.reason || (parsed.batches?.[0]?.meaning || '')}`);
      } catch {
        // ignore malformed log line
      }
    }
  }
}

const rootDir = process.cwd();
const opts = parseCliArgs(process.argv.slice(2));

if (opts.seedBaseline) {
  const seeded = seedIndexNowBaseline(rootDir);
  console.log(`[IndexNow] Seeded baseline state for ${seeded.totalSeeded} indexable URL(s) at ${seeded.updatedAt}.`);
  process.exit(0);
}

if (opts.status) {
  await printStatus(rootDir);
  process.exit(0);
}

if (!opts.indexnowOnly && !opts.dryRun) {
  await notifyWebSub();
}

const report = await runAutoIndexNow({
  rootDir,
  dryRun: opts.dryRun,
  force: opts.force,
  verifyRemoteKey: opts.verifyRemoteKey,
  sinceRef: opts.sinceRef,
  explicitUrls: opts.explicitUrls,
  deletedUrls: opts.deletedUrls,
  trigger: 'cli'
});

if (report.skipped) {
  console.log(`[IndexNow] ${report.reason}`);
} else if (report.dryRun) {
  console.log('[IndexNow] Dry Run:', JSON.stringify(report, null, 2));
} else {
  if (report.keyCheck) {
    console.log(`[IndexNow] Live key verification -> HTTP ${report.keyCheck.status} (${report.keyCheck.ok ? 'verified' : report.keyCheck.error})`);
  }
  console.log(
    `[IndexNow] Submitted ${report.submittedCount} URL(s) across ${report.totalBatches} batch(es) ` +
    `(published: ${report.counts.published}, updated: ${report.counts.updated}, deleted: ${report.counts.deleted}, explicit: ${report.counts.explicit}, skipped duplicates: ${report.counts.skippedDuplicates}).`
  );
  for (const batch of report.batches) {
    console.log(`  Batch #${batch.batchIndex} (${batch.urlCount} URLs, attempts=${batch.attempts}): HTTP ${batch.status} — ${batch.meaning}${batch.body ? ` | body: ${batch.body}` : ''}`);
  }
  if (!report.ok) {
    console.error('[IndexNow] Submission completed with errors:', report.errors);
    process.exitCode = 1;
  }
}
