import fs from 'fs';
import path from 'path';

const SITE_ORIGIN = 'https://afriwidget.com';
const FEED_URL = `${SITE_ORIGIN}/feed.xml`;
const WEBSUB_HUB = 'https://pubsubhubbub.appspot.com/';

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

async function notifyIndexNow() {
  const key = (process.env.INDEXNOW_KEY || '').trim();
  if (!key) {
    console.log('[IndexNow] Skipped (set INDEXNOW_KEY env var and matching /<key>.txt file to enable Bing/Yandex push).');
    return;
  }

  const feedPath = path.join(process.cwd(), 'feed.xml');
  if (!fs.existsSync(feedPath)) {
    console.warn('[IndexNow] feed.xml not found; run npm run sync-sitemaps first.');
    return;
  }

  const xml = fs.readFileSync(feedPath, 'utf8');
  const urlList = [...xml.matchAll(/<link[^>]+rel="alternate"[^>]+href="([^"]+)"/g)]
    .map((m) => m[1])
    .slice(0, 40);

  if (urlList.length === 0) return;

  try {
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: 'afriwidget.com',
        key,
        keyLocation: `${SITE_ORIGIN}/${key}.txt`,
        urlList
      })
    });
    console.log(`[IndexNow] Submitted ${urlList.length} URL(s) -> HTTP ${res.status}`);
  } catch (err) {
    console.warn(`[IndexNow] Notification failed: ${err.message}`);
  }
}

await notifyWebSub();
await notifyIndexNow();
