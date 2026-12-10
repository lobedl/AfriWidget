import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const SITE_ORIGIN = 'https://afriwidget.com';
export const STATE_FILE = '.seo-state.json';

export const CATEGORY_DEFINITIONS = [
  {
    key: 'core',
    filename: 'sitemap-core.xml',
    label: 'Core Platform & Category Hubs',
    includeImageNamespace: true
  },
  {
    key: 'education',
    filename: 'sitemap-education.xml',
    label: 'Education & Academic Calculators',
    includeImageNamespace: false
  },
  {
    key: 'finance',
    filename: 'sitemap-finance.xml',
    label: 'Personal Finance, Loan & Tax Calculators',
    includeImageNamespace: false
  },
  {
    key: 'business',
    filename: 'sitemap-business.xml',
    label: 'Business, Freelance & Safety Tools',
    includeImageNamespace: false
  },
  {
    key: 'health',
    filename: 'sitemap-health.xml',
    label: 'Health, Fitness & Nutrition Calculators',
    includeImageNamespace: false
  },
  {
    key: 'productivity',
    filename: 'sitemap-productivity.xml',
    label: 'Productivity, Developer, SEO & AI Tools',
    includeImageNamespace: false
  },
  {
    key: 'community',
    filename: 'sitemap-community.xml',
    label: 'AfriWidget Community Quizzes & Leaderboard',
    includeImageNamespace: false
  },
  {
    key: 'discussion',
    filename: 'sitemap-discussion.xml',
    label: 'AfriWidget Live Discussion & Voice Rooms',
    includeImageNamespace: false
  },
  {
    key: 'blog',
    filename: 'sitemap-blog.xml',
    label: 'AfriWidget Educational Guides & Blog',
    includeImageNamespace: true
  }
];

const CORE_SLUGS = new Set([
  '',
  'health',
  'finance',
  'education',
  'productivity',
  'business',
  'use-cases',
  'about',
  'contact',
  'faq',
  'privacy-policy',
  'terms',
  'cookie-policy',
  'adsense-disclaimer'
]);

const BUSINESS_SLUGS = new Set([
  'profit-margin-calculator',
  'pricing-calculator',
  'startup-cost-calculator',
  'freelance-rate-calculator',
  'roi-calculator',
  'break-even-calculator',
  'hourly-to-salary',
  'invoice-receipt-generator',
  'job-application-tracker',
  'job-scam-checker',
  'online-shop-scam-checker'
]);

const MONTHS_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export function formatDisplayDate(isoDate) {
  const datePart = String(isoDate || '').slice(0, 10);
  const m = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return datePart;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  return `${day} ${MONTHS_FULL[monthIdx]} ${year}`;
}

export function normalizeDateToIsoTimestamp(value, fallbackIso) {
  if (!value) return fallbackIso;
  const trimmed = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T12:00:00Z`;
  }
  const d = new Date(`${trimmed} UTC`);
  if (!Number.isNaN(d.getTime())) {
    return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  return fallbackIso;
}

export function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#x27;/gi, "'");
}

export function computeNormalizedHtmlHash(html) {
  let stripped = String(html || '');
  // Ignore date stamps & discovery links so date sync or sitemap links don't cause hash churn loops
  stripped = stripped.replace(/Last Updated:\s*<span>[^<]*<\/span>/gi, 'Last Updated:<span></span>');
  stripped = stripped.replace(/"dateModified"\s*:\s*"[^"]*"/gi, '"dateModified":""');
  stripped = stripped.replace(/<meta[^>]+property=["'](?:article:modified_time|og:updated_time)["'][^>]*>/gi, '');
  return crypto.createHash('sha256').update(stripped, 'utf8').digest('hex').slice(0, 20);
}

function walkHtmlFiles(rootDir) {
  const results = [];
  const ignoredDirs = new Set([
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

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ignoredDirs.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        results.push(rel);
      }
    }
  }

  walk(rootDir);
  results.sort();
  return results;
}

function getExpectedUrlForFile(relPath) {
  if (relPath === 'index.html') return `${SITE_ORIGIN}/`;
  if (relPath.endsWith('/index.html')) {
    return `${SITE_ORIGIN}/${relPath.slice(0, -10)}`;
  }
  return `${SITE_ORIGIN}/${relPath.slice(0, -5)}`;
}

function parseLegacySitemapSeed(rootDir) {
  const seed = new Map();
  const existingFiles = ['sitemap.xml', ...CATEGORY_DEFINITIONS.map((c) => c.filename)];

  for (const fname of existingFiles) {
    const fpath = path.join(rootDir, fname);
    if (!fs.existsSync(fpath)) continue;
    const xml = fs.readFileSync(fpath, 'utf8');
    if (!xml.includes('<urlset')) continue;
    const urlBlocks = xml.matchAll(/<url>([\s\S]*?)<\/url>/g);
    for (const match of urlBlocks) {
      const block = match[1];
      const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim();
      if (!loc) continue;
      const lastmod = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim();
      const changefreq = block.match(/<changefreq>([^<]+)<\/changefreq>/)?.[1]?.trim();
      const priority = block.match(/<priority>([^<]+)<\/priority>/)?.[1]?.trim();
      const imageBlock = block.match(/<image:image>[\s\S]*?<\/image:image>/)?.[0] || null;
      seed.set(loc, { lastmod, changefreq, priority, imageBlock });
    }
  }
  return seed;
}

function extractPageMetadata(html) {
  const robotsMatch = html.match(/<meta[^>]+name=["']robots["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']robots["']/i);
  const robots = robotsMatch ? robotsMatch[1] : '';
  const isNoindex = /noindex/i.test(robots);

  const canonMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
    || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  const canonical = canonMatch ? canonMatch[1].trim() : null;

  const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
  const title = decodeHtmlEntities(titleMatch ? titleMatch[1].trim() : '');

  const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const description = decodeHtmlEntities(descMatch ? descMatch[1].trim() : '');

  const visibleDateMatch = html.match(/Last Updated:\s*<span>([^<]+)<\/span>/i);
  let visibleIsoDate = null;
  if (visibleDateMatch) {
    const parsed = new Date(`${visibleDateMatch[1].trim()} UTC`);
    if (!Number.isNaN(parsed.getTime())) {
      visibleIsoDate = parsed.toISOString().slice(0, 10);
    }
  }

  let jsonLdDate = null;
  const ldMatches = html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi);
  for (const ldm of ldMatches) {
    try {
      const parsed = JSON.parse(ldm[1]);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && typeof item === 'object' && item.dateModified) {
          const cand = String(item.dateModified).slice(0, 10);
          if (/^\d{4}-\d{2}-\d{2}$/.test(cand) && (!jsonLdDate || cand > jsonLdDate)) {
            jsonLdDate = cand;
          }
        }
      }
    } catch {
      // ignore invalid JSON-LD
    }
  }

  const ogModMatch = html.match(/<meta[^>]+property=["'](?:article:modified_time|og:updated_time)["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["'](?:article:modified_time|og:updated_time)["']/i);
  const ogMod = ogModMatch ? ogModMatch[1].trim() : null;

  return {
    isNoindex,
    canonical,
    title,
    description,
    visibleIsoDate,
    jsonLdDate,
    ogMod
  };
}

function extractBlogImageBlocks(html) {
  const mainMatch = html.match(/<main[\s\S]*?<\/main>/i);
  const scope = mainMatch ? mainMatch[0] : html;
  const imgTags = scope.matchAll(/<img\b([^>]+)>/gi);
  const seenSrc = new Set();
  const blocks = [];

  for (const match of imgTags) {
    const attrs = match[1];
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1]?.trim();
    if (!src || !src.startsWith('/assets/')) continue;
    if (src.includes('afriwidget-logo')) continue;
    if (seenSrc.has(src)) continue;
    seenSrc.add(src);

    const alt = decodeHtmlEntities(attrs.match(/\balt=["']([^"']*)["']/i)?.[1] || '').trim();
    const titleAttr = decodeHtmlEntities(attrs.match(/\btitle=["']([^"']*)["']/i)?.[1] || alt).trim();
    const loc = `${SITE_ORIGIN}${src}`;

    const lines = [
      '    <image:image>',
      `      <image:loc>${escapeXml(loc)}</image:loc>`
    ];
    if (titleAttr) {
      lines.push(`      <image:title>${escapeXml(titleAttr)}</image:title>`);
    }
    if (alt) {
      lines.push(`      <image:caption>${escapeXml(alt)}</image:caption>`);
    }
    lines.push('    </image:image>');
    blocks.push(lines.join('\n'));
  }

  return blocks.length ? blocks.join('\n') : null;
}

function classifyPageCategory(relPath, url, toolsIndexMap) {
  if (relPath.startsWith('blog/')) return 'blog';
  if (relPath.startsWith('community/')) return 'community';
  if (relPath.startsWith('discussion/') || relPath.startsWith('ar/discussion/')) return 'discussion';
  if (relPath.startsWith('de/')) return 'education';

  const slug = relPath === 'index.html' ? '' : relPath.replace(/\.html$/, '');
  const baseSlug = slug.replace(/^(?:de|fr|es|pt|sw|ar)\//, '');
  if (CORE_SLUGS.has(baseSlug)) return 'core';
  if (BUSINESS_SLUGS.has(baseSlug)) return 'business';

  const toolEntry = toolsIndexMap.get(url) || toolsIndexMap.get(slug) || toolsIndexMap.get(baseSlug);
  if (toolEntry) {
    const cat = String(toolEntry.category || '').toLowerCase();
    if (cat === 'education') return 'education';
    if (cat === 'finance') return 'finance';
    if (cat === 'business') return 'business';
    if (cat === 'health') return 'health';
    if (cat === 'productivity') return 'productivity';
  }

  // Fallback heuristics for newly added tool files not yet added to tools-index.json
  if (/(gpa|cgpa|grade|exam|university|admission|wassce|waec|bece|jamb|kcse|kuccps|uneb|zimsec|aps|tvet|ucas|ncea|atar|study|scholarship|icass)/i.test(slug)) {
    return 'education';
  }
  if (/(loan|mortgage|tax|paye|interest|savings|currency|debt|rent)/i.test(slug)) {
    return 'finance';
  }
  if (/(profit|pricing|startup|freelance|roi|break-even|invoice|salary|scam|job-application|paypal)/i.test(slug)) {
    return 'business';
  }
  if (/(bmi|body-fat|calorie|weight|water|hydration|ovulation|health)/i.test(slug)) {
    return 'health';
  }
  return 'productivity';
}

function defaultChangefreqAndPriority(relPath, url, category, legacyEntry) {
  if (legacyEntry?.changefreq && legacyEntry?.priority) {
    return { changefreq: legacyEntry.changefreq, priority: legacyEntry.priority };
  }
  if (url === `${SITE_ORIGIN}/`) return { changefreq: 'daily', priority: '1.0' };
  if (['education', 'finance', 'business', 'health', 'productivity'].includes(relPath.replace(/\.html$/, ''))) {
    return { changefreq: 'weekly', priority: '0.9' };
  }
  if (url === `${SITE_ORIGIN}/community/` || url === `${SITE_ORIGIN}/community/quizzes/`) {
    return { changefreq: 'daily', priority: '0.9' };
  }
  if (relPath === 'blog/index.html') {
    return { changefreq: 'weekly', priority: '0.9' };
  }
  if (category === 'blog') {
    return { changefreq: 'monthly', priority: '0.85' };
  }
  if (category === 'discussion') {
    return { changefreq: 'weekly', priority: url.endsWith('/discussion/') ? '0.9' : '0.85' };
  }
  if (['privacy-policy', 'terms', 'cookie-policy', 'adsense-disclaimer'].includes(relPath.replace(/\.html$/, ''))) {
    return { changefreq: 'yearly', priority: '0.4' };
  }
  if (['about', 'faq', 'contact'].includes(relPath.replace(/\.html$/, ''))) {
    return { changefreq: 'monthly', priority: '0.7' };
  }
  return { changefreq: 'weekly', priority: '0.9' };
}

export function syncHtmlDateLayers(filePath, targetIsoDate) {
  const isoDate = String(targetIsoDate).slice(0, 10);
  const displayDate = formatDisplayDate(isoDate);
  let html = fs.readFileSync(filePath, 'utf8');
  let changed = false;

  if (/Last Updated:\s*<span>[^<]+<\/span>/i.test(html)) {
    const updated = html.replace(
      /Last Updated:\s*<span>[^<]+<\/span>/gi,
      `Last Updated: <span>${displayDate}</span>`
    );
    if (updated !== html) {
      html = updated;
      changed = true;
    }
  }

  if (/<meta[^>]+property=["']article:modified_time["'][^>]*>/i.test(html)) {
    const updated = html.replace(
      /(<meta[^>]+(?:content=["'][^"']+["'][^>]+property=["']article:modified_time["']|property=["']article:modified_time["'][^>]+content=["'][^"']+["'])[^>]*>)/gi,
      (tag) => tag.replace(/content=["'][^"']+["']/i, `content="${isoDate}T12:00:00Z"`)
    );
    if (updated !== html) {
      html = updated;
      changed = true;
    }
  }

  if (/<meta[^>]+property=["']og:updated_time["'][^>]*>/i.test(html)) {
    const updated = html.replace(
      /(<meta[^>]+(?:content=["'][^"']+["'][^>]+property=["']og:updated_time["']|property=["']og:updated_time["'][^>]+content=["'][^"']+["'])[^>]*>)/gi,
      (tag) => tag.replace(/content=["'][^"']+["']/i, `content="${isoDate}T12:00:00Z"`)
    );
    if (updated !== html) {
      html = updated;
      changed = true;
    }
  }

  const ldUpdated = html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi, (match, jsonStr) => {
    try {
      const data = JSON.parse(jsonStr);
      let entityUpdated = false;
      const validTypes = new Set([
        'WebApplication', 'SoftwareApplication', 'WebPage', 'WebSite',
        'AboutPage', 'CollectionPage', 'FAQPage', 'Article', 'Blog',
        'BlogPosting', 'ContactPage'
      ]);

      const visit = (item) => {
        if (!item || typeof item !== 'object') return;
        const type = item['@type'];
        if (validTypes.has(type) || item.dateModified) {
          if (item.dateModified !== isoDate) {
            item.dateModified = isoDate;
            entityUpdated = true;
          }
        }
      };

      if (Array.isArray(data)) {
        data.forEach(visit);
      } else if (typeof data === 'object' && data !== null) {
        visit(data);
      }

      if (entityUpdated) {
        return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
      }
    } catch {
      // leave malformed JSON-LD untouched
    }
    return match;
  });

  if (ldUpdated !== html) {
    html = ldUpdated;
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(filePath, html, 'utf8');
  }
  return changed;
}

export function runSeoSitemapSync(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const touchSet = new Set((options.touchFiles || []).map((f) => String(f).replace(/^\/+/, '').replace(/\\/g, '/')));
  const syncModifiedDates = options.syncDates !== false;
  const nowIsoTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const todayIsoDate = nowIsoTimestamp.slice(0, 10);

  let state = { version: 1, files: {} };
  const statePath = path.join(rootDir, STATE_FILE);
  const hadExistingState = fs.existsSync(statePath);
  if (hadExistingState) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.files) {
        state = parsed;
      }
    } catch {
      state = { version: 1, files: {} };
    }
  }

  const toolsIndexMap = new Map();
  const toolsIndexPath = path.join(rootDir, 'tools-index.json');
  if (fs.existsSync(toolsIndexPath)) {
    try {
      const list = JSON.parse(fs.readFileSync(toolsIndexPath, 'utf8'));
      for (const item of list) {
        if (!item || !item.url) continue;
        const cleanUrl = `${SITE_ORIGIN}/${String(item.url).replace(/^\/+/, '')}`;
        toolsIndexMap.set(cleanUrl, item);
        toolsIndexMap.set(String(item.url).replace(/^\/+/, '').replace(/\.html$/, ''), item);
      }
    } catch {
      // ignore
    }
  }

  const legacySeed = parseLegacySitemapSeed(rootDir);
  const htmlFiles = walkHtmlFiles(rootDir);

  const categorized = new Map(CATEGORY_DEFINITIONS.map((c) => [c.key, []]));
  const allEntries = [];
  const touchedReport = [];
  const syncedOutOfSync = [];
  const nextStateFiles = {};

  for (const relPath of htmlFiles) {
    if (
      relPath === '404.html' ||
      relPath.startsWith('community/admin/') ||
      relPath.startsWith('discussion/admin/') ||
      /^google[a-z0-9]+\.html$/i.test(relPath)
    ) {
      continue;
    }

    const fullPath = path.join(rootDir, relPath);
    const html = fs.readFileSync(fullPath, 'utf8');
    const meta = extractPageMetadata(html);
    if (meta.isNoindex) continue;

    const url = meta.canonical || getExpectedUrlForFile(relPath);
    const legacy = legacySeed.get(url);
    const prevState = state.files[relPath];
    const currentHash = computeNormalizedHtmlHash(html);

    const slugNoExt = relPath.replace(/\.html$/, '');
    const isExplicitTouch =
      touchSet.has(relPath) ||
      touchSet.has(slugNoExt) ||
      touchSet.has(url) ||
      touchSet.has(`/${slugNoExt}`);

    // Pick highest valid date among HTML metadata & legacy sitemap
    const candidates = [
      meta.jsonLdDate,
      meta.visibleIsoDate,
      meta.ogMod ? String(meta.ogMod).slice(0, 10) : null,
      legacy?.lastmod ? String(legacy.lastmod).slice(0, 10) : null,
      prevState?.date ? String(prevState.date).slice(0, 10) : null
    ].filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d));

    candidates.sort();
    let bestDate = candidates.length ? candidates[candidates.length - 1] : todayIsoDate;
    let bestTimestamp = prevState?.lastmod || legacy?.lastmod || normalizeDateToIsoTimestamp(bestDate, nowIsoTimestamp);

    // Ensure bestTimestamp's date part reflects the highest known date
    if (bestTimestamp.slice(0, 10) < bestDate) {
      bestTimestamp = normalizeDateToIsoTimestamp(bestDate, nowIsoTimestamp);
    }

    // Detect genuine content change since last recorded baseline hash
    const hashChanged = Boolean(prevState && prevState.hash && prevState.hash !== currentHash);

    if (isExplicitTouch || hashChanged) {
      bestDate = todayIsoDate;
      bestTimestamp = nowIsoTimestamp;
      touchedReport.push({
        file: relPath,
        url,
        reason: isExplicitTouch ? 'explicit-touch' : 'content-hash-changed',
        lastmod: bestTimestamp
      });
    }

    if (syncModifiedDates) {
      const needsHtmlDateFix =
        (meta.visibleIsoDate && meta.visibleIsoDate !== bestDate) ||
        (meta.jsonLdDate && meta.jsonLdDate !== bestDate) ||
        (meta.ogMod && String(meta.ogMod).slice(0, 10) !== bestDate);

      if (isExplicitTouch || hashChanged || needsHtmlDateFix) {
        const updatedHtml = syncHtmlDateLayers(fullPath, bestDate);
        if (updatedHtml && !isExplicitTouch && !hashChanged) {
          syncedOutOfSync.push({ file: relPath, url, date: bestDate });
        }
      }
    }

    const updatedHtmlAfterSync = fs.readFileSync(fullPath, 'utf8');
    const finalHash = computeNormalizedHtmlHash(updatedHtmlAfterSync);

    const category = classifyPageCategory(relPath, url, toolsIndexMap);
    const { changefreq, priority } = defaultChangefreqAndPriority(relPath, url, category, legacy);

    // Keep exact date format in XML: full UTC ISO timestamp for entries tracked with time, or YYYY-MM-DDTHH:MM:SSZ
    const lastmodXml = normalizeDateToIsoTimestamp(bestTimestamp, nowIsoTimestamp);

    const computedImageBlock = category === 'blog'
      ? extractBlogImageBlocks(updatedHtmlAfterSync)
      : (legacy?.imageBlock || null);

    const entry = {
      relPath,
      url,
      category,
      lastmod: lastmodXml,
      date: lastmodXml.slice(0, 10),
      changefreq,
      priority,
      imageBlock: computedImageBlock,
      title: meta.title || url,
      description: meta.description || ''
    };

    categorized.get(category).push(entry);
    allEntries.push(entry);

    nextStateFiles[relPath] = {
      url,
      category,
      date: entry.date,
      lastmod: entry.lastmod,
      hash: finalHash
    };
  }

  // Sort entries within each category sitemap: priority desc, then lastmod desc, then url asc
  for (const [, list] of categorized.entries()) {
    list.sort((a, b) => {
      const pDiff = Number(b.priority) - Number(a.priority);
      if (Math.abs(pDiff) > 0.001) return pDiff;
      if (b.lastmod !== a.lastmod) return b.lastmod.localeCompare(a.lastmod);
      return a.url.localeCompare(b.url);
    });
  }

  // Write individual category sitemaps
  const sitemapIndexEntries = [];
  for (const catDef of CATEGORY_DEFINITIONS) {
    const entries = categorized.get(catDef.key) || [];
    if (entries.length === 0) continue;

    let maxLastmod = entries[0].lastmod;
    for (const e of entries) {
      if (e.lastmod > maxLastmod) maxLastmod = e.lastmod;
    }

    const nsAttr = catDef.includeImageNamespace
      ? 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'
      : 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

    const urlXml = entries.map((e) => {
      const lines = [
        '  <url>',
        `    <loc>${escapeXml(e.url)}</loc>`,
        `    <lastmod>${escapeXml(e.lastmod)}</lastmod>`,
        `    <changefreq>${escapeXml(e.changefreq)}</changefreq>`,
        `    <priority>${escapeXml(e.priority)}</priority>`
      ];
      if (e.imageBlock) {
        lines.push(e.imageBlock.startsWith('    <image:image>') ? e.imageBlock : `    ${e.imageBlock}`);
      }
      lines.push('  </url>');
      return lines.join('\n');
    }).join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${catDef.label} (${entries.length} URLs) -->\n<urlset ${nsAttr}>\n${urlXml}\n</urlset>\n`;
    fs.writeFileSync(path.join(rootDir, catDef.filename), xml, 'utf8');

    sitemapIndexEntries.push({
      loc: `${SITE_ORIGIN}/${catDef.filename}`,
      filename: catDef.filename,
      lastmod: maxLastmod,
      count: entries.length,
      label: catDef.label
    });
  }

  // Write master sitemap index (/sitemap.xml)
  const indexXmlEntries = sitemapIndexEntries.map((s) => (
    `  <sitemap>\n    <loc>${escapeXml(s.loc)}</loc>\n    <lastmod>${escapeXml(s.lastmod)}</lastmod>\n  </sitemap>`
  )).join('\n');
  const sitemapIndexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexXmlEntries}\n</sitemapindex>\n`;
  fs.writeFileSync(path.join(rootDir, 'sitemap.xml'), sitemapIndexXml, 'utf8');

  // Write Atom 1.0 Recent Updates Feed (/feed.xml) with Google WebSub hub link
  const recentEntries = [...allEntries]
    .sort((a, b) => {
      if (b.lastmod !== a.lastmod) return b.lastmod.localeCompare(a.lastmod);
      return Number(b.priority) - Number(a.priority);
    })
    .slice(0, 40);

  const feedUpdated = recentEntries[0]?.lastmod || nowIsoTimestamp;
  const feedItemsXml = recentEntries.map((e) => (
    `  <entry>\n` +
    `    <title>${escapeXml(e.title)}</title>\n` +
    `    <link rel="alternate" type="text/html" href="${escapeXml(e.url)}" />\n` +
    `    <id>${escapeXml(e.url)}</id>\n` +
    `    <updated>${escapeXml(e.lastmod)}</updated>\n` +
    `    <category term="${escapeXml(e.category)}" />\n` +
    `    <summary>${escapeXml(e.description || e.title)}</summary>\n` +
    `  </entry>`
  )).join('\n');

  const atomXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<feed xmlns="http://www.w3.org/2005/Atom">\n` +
    `  <title>AfriWidget – Recent Tools &amp; Platform Updates</title>\n` +
    `  <subtitle>Latest updates across AfriWidget browser calculators, community quizzes, and live discussions.</subtitle>\n` +
    `  <id>${SITE_ORIGIN}/</id>\n` +
    `  <updated>${escapeXml(feedUpdated)}</updated>\n` +
    `  <author><name>AfriWidget</name><uri>${SITE_ORIGIN}/about</uri></author>\n` +
    `  <link rel="alternate" type="text/html" href="${SITE_ORIGIN}/" />\n` +
    `  <link rel="self" type="application/atom+xml" href="${SITE_ORIGIN}/feed.xml" />\n` +
    `  <link rel="hub" href="https://pubsubhubbub.appspot.com/" />\n` +
    `${feedItemsXml}\n` +
    `</feed>\n`;
  fs.writeFileSync(path.join(rootDir, 'feed.xml'), atomXml, 'utf8');

  // Persist state file
  fs.writeFileSync(
    statePath,
    `${JSON.stringify({ version: 1, updatedAt: nowIsoTimestamp, files: nextStateFiles }, null, 2)}\n`,
    'utf8'
  );

  // Mirror SEO XML files into dist/ if dist/ exists
  const distDir = path.join(rootDir, 'dist');
  if (fs.existsSync(distDir)) {
    const mirrorFiles = ['sitemap.xml', 'feed.xml', 'robots.txt', ...sitemapIndexEntries.map((s) => s.filename)];
    for (const mf of mirrorFiles) {
      const src = path.join(rootDir, mf);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(distDir, mf));
      }
    }
  }

  return {
    totalUrls: allEntries.length,
    sitemaps: sitemapIndexEntries,
    touched: touchedReport,
    syncedOutOfSync,
    feedCount: recentEntries.length
  };
}
