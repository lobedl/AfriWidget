import { runSeoSitemapSync } from './lib/seo-sitemap.js';

/**
 * AfriWidget Smart Date & Sitemap Synchronization Engine
 * Only updates visible dates, JSON-LD dateModified, and XML <lastmod> for genuinely
 * modified pages (detected via content hashes or explicit --touch <file> arguments).
 * Never runs blanket overwrites across unmodified pages.
 */
const args = process.argv.slice(2);
const touchFiles = [];

for (let i = 0; i < args.length; i++) {
  if ((args[i] === '--touch' || args[i] === '--file') && args[i + 1]) {
    touchFiles.push(args[++i]);
  } else if (!args[i].startsWith('-')) {
    touchFiles.push(args[i]);
  }
}

const result = runSeoSitemapSync({ touchFiles, syncDates: true });

console.log(`Smart SEO synchronization complete:`);
console.log(`- Total indexed URLs: ${result.totalUrls} across ${result.sitemaps.length} category sitemaps`);
console.log(`- Modified pages updated to current timestamp: ${result.touched.length}`);
console.log(`- Out-of-sync pages aligned across HTML + JSON-LD + XML: ${result.syncedOutOfSync.length}`);
for (const sm of result.sitemaps) {
  console.log(`  * ${sm.filename} (${sm.count} URLs, lastmod ${sm.lastmod})`);
}
