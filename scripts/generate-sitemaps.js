import { runSeoSitemapSync } from '../lib/seo-sitemap.js';

const args = process.argv.slice(2);
const touchFiles = [];
let syncDates = true;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--touch' && args[i + 1]) {
    touchFiles.push(args[++i]);
  } else if (args[i] === '--no-sync-dates') {
    syncDates = false;
  }
}

const result = runSeoSitemapSync({ touchFiles, syncDates });

console.log(`Generated sitemap index (/sitemap.xml) with ${result.sitemaps.length} category sitemaps (${result.totalUrls} total URLs):`);
for (const sm of result.sitemaps) {
  console.log(`  - ${sm.filename}: ${sm.count} URLs (lastmod: ${sm.lastmod})`);
}
console.log(`Generated Atom WebSub updates feed (/feed.xml) with ${result.feedCount} latest entries.`);
if (result.touched.length > 0) {
  console.log(`Updated timestamps for ${result.touched.length} modified file(s):`);
  for (const item of result.touched) {
    console.log(`  * ${item.file} (${item.reason}) -> ${item.lastmod}`);
  }
}
if (result.syncedOutOfSync.length > 0) {
  console.log(`Synchronized ${result.syncedOutOfSync.length} previously out-of-sync page metadata file(s).`);
}
