import express from 'express';
import http from 'http';
import compression from 'compression';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { handler as groqHandler } from './netlify/functions/groq-proxy.js';
import { handler as sendEmailHandler } from './netlify/functions/send-email.js';
import { onRequestPost as aiInsightPost, onRequestOptions as aiInsightOptions } from './functions/api/ai-insight.js';
import { onRequestGet as indexNowGet, onRequestPost as indexNowPost, onRequestOptions as indexNowOptions } from './functions/api/indexnow.js';
import { attachDiscussionServer } from './lib/discussion-server.js';
import { isAllowedIceConfigOrigin } from './functions/api/discussion/ice-config.js';
import { handleCommunityRequest, settleDueLeaderboardCycle } from './lib/community-service.js';
import { getCommunityClusterManager } from './lib/turso-cluster.js';
import { settleDueAuctions } from './lib/rewards-service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load optional .env file for local development without overriding existing environment variables
try {
  const envFilePath = path.join(__dirname, '.env');
  if (fs.existsSync(envFilePath)) {
    const envRaw = fs.readFileSync(envFilePath, 'utf8');
    for (const line of envRaw.split(/\r?\n/)) {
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
  }
} catch {
  // ignore .env read errors
}

const app = express();
app.set('trust proxy', true);
const server = http.createServer(app);
const PORT = 3000;
const discussionCluster = attachDiscussionServer(server);

app.use(compression({ threshold: 512 }));
app.use('/api/community/admin/rewards/upload', express.json({ limit: '1mb' }));
app.use(express.json());

// Set X-Robots-Tag on non-indexable system directories, APIs, and private/temporary discussion sessions
app.use((req, res, next) => {
  const p = req.path;
  if (
    p.startsWith('/api/') ||
    p.startsWith('/.netlify/') ||
    p.startsWith('/ws/') ||
    p === '/_headers' ||
    p === '/_redirects' ||
    p === '/_routes.json'
  ) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  if (p.startsWith('/discussion') || p.startsWith('/ar/discussion')) {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    const hasSessionQuery = Boolean(
      req.query && (req.query.room || req.query.invite || req.query.session || req.query.code || req.query.token || req.query.mode === 'private')
    );
    if (p.startsWith('/discussion/room/') || p.startsWith('/discussion/admin') || hasSessionQuery) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    }
  }
  if (p.startsWith('/community/admin')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  }
  next();
});

function setIceConfigCorsHeaders(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Vary', 'Origin');
  const origin = req.headers.origin;
  if (origin && isAllowedIceConfigOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

app.options('/api/discussion/ice-config', (req, res) => {
  setIceConfigCorsHeaders(req, res);
  res.status(204).end();
});

// Discussion STUN-only ICE & WebSocket signaling configuration endpoint (load-balanced across registered Workers)
app.get('/api/discussion/ice-config', async (req, res) => {
  setIceConfigCorsHeaders(req, res);
  try {
    const config = await discussionCluster.dispatchIceConfigForRequest(req);
    res.json(config);
  } catch (err) {
    res.json({
      iceServers: [
        { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
      ],
      iceMode: 'stun-only',
      stunSource: 'default-google-stun',
      wsConfigured: false,
      wsDiagnostic: { status: 'server-error', message: 'Failed to inspect discussion WebSocket configuration.' },
      wsUrl: null,
      wsCandidates: []
    });
  }
});

discussionCluster.attachRoutes(app, { exposeRootHealthRoute: false });

// AfriWidget Community API routes (mirrors Cloudflare Pages /api/community/*)
app.all('/api/community/*', async (req, res) => {
  try {
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:3000';
    const host = String(Array.isArray(rawHost) ? rawHost[0] : rawHost).split(',')[0].trim() || '127.0.0.1:3000';
    const rawProto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const proto = String(Array.isArray(rawProto) ? rawProto[0] : rawProto).split(',')[0].trim() || 'http';
    const fullUrl = `${proto}://${host}${req.originalUrl || req.url}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (v !== undefined) {
        headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
      }
    }
    const clientIp = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
    if (!headers.has('x-forwarded-for')) {
      headers.set('x-forwarded-for', String(clientIp));
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    const bodyText = hasBody
      ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}))
      : undefined;
    const webReq = new Request(fullUrl, {
      method: req.method,
      headers,
      body: hasBody ? bodyText : undefined
    });
    const response = await handleCommunityRequest(webReq, process.env);
    res.status(response.status);
    response.headers.forEach((val, key) => res.setHeader(key, val));
    if (response.status === 204) {
      res.end();
      return;
    }
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/') || contentType.startsWith('application/octet-stream')) {
      const buf = Buffer.from(await response.arrayBuffer());
      res.send(buf);
      return;
    }
    const text = await response.text();
    res.send(text);
  } catch (err) {
    console.error('Error invoking community API:', err);
    res.status(500).json({ error: 'Community API error' });
  }
});

// Canonical trailing-slash normalization for /discussion/* & /community/
const discussionPageRoutes = [
  { base: '/discussion', dir: 'discussion' },
  { base: '/discussion/public-room', dir: 'discussion/public-room' },
  { base: '/discussion/random-connect', dir: 'discussion/random-connect' },
  { base: '/ar/discussion/random-connect', dir: 'ar/discussion/random-connect' },
  { base: '/discussion/rooms', dir: 'discussion/rooms' },
  { base: '/discussion/admin', dir: 'discussion/admin' },
  { base: '/community', dir: 'community' },
  { base: '/community/quizzes', dir: 'community/quizzes' },
  { base: '/community/auctions', dir: 'community/auctions' },
  { base: '/community/rewards', dir: 'community/rewards' },
  { base: '/community/admin', dir: 'community/admin' },
  { base: '/blog', dir: 'blog' },
  { base: '/blog/wassce-jamb-kcse-university-admission-guide', dir: 'blog/wassce-jamb-kcse-university-admission-guide' },
  { base: '/blog/how-to-calculate-gpa-cgpa-first-class-honours', dir: 'blog/how-to-calculate-gpa-cgpa-first-class-honours' },
  { base: '/blog/freelance-hourly-rate-payment-fees-net-income-guide', dir: 'blog/freelance-hourly-rate-payment-fees-net-income-guide' },
  { base: '/blog/bmi-bmr-tdee-body-fat-science-guide', dir: 'blog/bmi-bmr-tdee-body-fat-science-guide' }
];

app.get([
  '/de/germany-gpa-converter/',
  '/de/germany-abitur-grade-calculator/',
  '/fr/document-converter/',
  '/es/document-converter/',
  '/pt/document-converter/',
  '/sw/kcse-grade-calculator/'
], (req, res, next) => {
  if (!req.path.endsWith('/')) {
    return next();
  }
  const idx = req.originalUrl.indexOf('?');
  const qs = idx !== -1 ? req.originalUrl.slice(idx) : '';
  return res.redirect(301, `${req.path.slice(0, -1)}${qs}`);
});

for (const route of discussionPageRoutes) {
  const canonicalPath = `${route.base}/`;
  app.get([route.base, `${canonicalPath}index.html`], (req, res, next) => {
    if (req.path === canonicalPath) {
      return next();
    }
    const idx = req.originalUrl.indexOf('?');
    const qs = idx !== -1 ? req.originalUrl.slice(idx) : '';
    return res.redirect(301, `${canonicalPath}${qs}`);
  });

  app.get(canonicalPath, (req, res) => {
    if (!res.getHeader('Cache-Control')) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
    res.sendFile(path.join(__dirname, route.dir, 'index.html'));
  });
}

app.get('/discussion/room/:roomId', (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, 'discussion', 'rooms', 'index.html'));
});

// Handle Netlify function calls locally
async function handleNetlifyFunction(req, res) {
  try {
    const event = {
      httpMethod: req.method,
      body: JSON.stringify(req.body)
    };
    const response = await groqHandler(event);
    res.status(response.statusCode || 200);
    if (response.headers) {
      Object.entries(response.headers).forEach(([key, val]) => {
        res.setHeader(key, val);
      });
    }
    res.send(response.body);
  } catch (err) {
    console.error('Error invoking Netlify function:', err);
    res.status(500).json({ error: 'Internal Function Error' });
  }
}

async function handleSendEmailFunction(req, res) {
  try {
    const event = {
      httpMethod: req.method,
      body: JSON.stringify(req.body)
    };
    const response = await sendEmailHandler(event);
    res.status(response.statusCode || 200);
    if (response.headers) {
      Object.entries(response.headers).forEach(([key, val]) => {
        res.setHeader(key, val);
      });
    }
    res.send(response.body);
  } catch (err) {
    console.error('Error invoking send-email function:', err);
    res.status(500).json({ error: 'Internal Function Error' });
  }
}

app.all('/.netlify/functions/groq-proxy', handleNetlifyFunction);
app.all('/.netlify/functions/education-ai', handleNetlifyFunction);
app.all('/api/groq-proxy', handleNetlifyFunction);
app.all('/api/education-ai', handleNetlifyFunction);

app.all('/.netlify/functions/send-email', handleSendEmailFunction);
app.all('/api/send-email', handleSendEmailFunction);

// Cloudflare Pages /api/ai-insight handler for local dev server
app.options('/api/ai-insight', async (req, res) => {
  try {
    const context = {
      request: new Request('http://localhost:3000/api/ai-insight', {
        method: 'OPTIONS',
        headers: req.headers
      }),
      env: process.env
    };
    const response = await aiInsightOptions(context);
    res.status(response.status);
    response.headers.forEach((val, key) => res.setHeader(key, val));
    res.end();
  } catch (err) {
    console.error('Error in /api/ai-insight OPTIONS:', err);
    res.status(500).json({ error: 'Internal Error' });
  }
});

app.post('/api/ai-insight', async (req, res) => {
  try {
    const origin = req.headers.origin || `http://${req.headers.host || 'localhost:3000'}`;
    const clientIp = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
    const context = {
      request: new Request('http://localhost:3000/api/ai-insight', {
        method: 'POST',
        headers: {
          ...req.headers,
          'x-forwarded-for': clientIp,
          'origin': req.headers.origin || origin
        },
        body: JSON.stringify(req.body)
      }),
      env: process.env
    };
    const response = await aiInsightPost(context);
    res.status(response.status);
    response.headers.forEach((val, key) => res.setHeader(key, val));
    const text = await response.text();
    res.send(text);
  } catch (err) {
    console.error('Error invoking ai-insight:', err);
    res.status(500).json({ error: 'Internal Error' });
  }
});

// Cloudflare Pages /api/indexnow handler for local dev server
async function handleIndexNowRoute(handler, req, res) {
  try {
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:3000';
    const host = String(Array.isArray(rawHost) ? rawHost[0] : rawHost).split(',')[0].trim() || '127.0.0.1:3000';
    const rawProto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const proto = String(Array.isArray(rawProto) ? rawProto[0] : rawProto).split(',')[0].trim() || 'http';
    const fullUrl = `${proto}://${host}${req.originalUrl || req.url}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    const bodyText = hasBody ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {})) : undefined;
    const response = await handler({
      request: new Request(fullUrl, { method: req.method, headers, body: hasBody ? bodyText : undefined }),
      env: process.env
    });
    res.status(response.status);
    response.headers.forEach((val, key) => res.setHeader(key, val));
    if (response.status === 204) {
      res.end();
      return;
    }
    res.send(await response.text());
  } catch (err) {
    console.error('Error invoking /api/indexnow:', err);
    res.status(500).json({ error: 'Internal Error' });
  }
}

app.options('/api/indexnow', (req, res) => handleIndexNowRoute(indexNowOptions, req, res));
app.get('/api/indexnow', (req, res) => handleIndexNowRoute(indexNowGet, req, res));
app.post('/api/indexnow', (req, res) => handleIndexNowRoute(indexNowPost, req, res));

// Permanently removed URLs returning genuine HTTP 410 Gone
const GONE_PATHS = new Set([
  '/age-calculator',
  '/ai-email-writer',
  '/blood-donation-eligibility-calculator',
  '/calorie-deficit-planner',
  '/pediatric-dosage-calculator',
  '/random-business-name-generator',
  '/ai-bio-generator',
  '/work-experience-resume-duration-calculator',
  '/ai-resume-builder',
  '/ai-youtube-description-generator',
  '/ai-youtube-title-generator',
  '/random-email-generator',
  '/random-nickname-generator',
  '/random-date-generator',
  '/random-phone-number-generator',
  '/random-address-generator',
  '/ai-blog-title-generator',
  '/ai-hashtag-generator',
  '/random-username-generator',
  '/macro-calculator',
  '/ai-cover-letter-generator',
  '/random-team-name-generator',
  '/ai-linkedin-headline-generator',
  '/random-color-generator'
]);

const GONE_HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>410 Gone – AfriWidget</title></head><body><h1>410 Gone</h1><p>This page has been permanently removed.</p></body></html>';

app.use((req, res, next) => {
  const normalizedPath = req.path.replace(/\.html$/i, '').replace(/\/+$/, '');
  if (GONE_PATHS.has(normalizedPath)) {
    res.status(410);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (req.method === 'HEAD') {
      return res.end();
    }
    return res.send(GONE_HTML);
  }
  next();
});

// 301 Redirects from _redirects
try {
  const redirectsContent = fs.readFileSync(path.join(__dirname, '_redirects'), 'utf8');
  redirectsContent.split('\n').forEach(line => {
    line = line.trim();
    if (line && !line.startsWith('#')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 2) {
        const [from, to, code] = parts;
        const statusCode = parseInt(code, 10) || 301;
        if (statusCode === 301 || statusCode === 302) {
          app.get(from, (req, res) => res.redirect(statusCode, to));
        }
      }
    }
  });
} catch (err) {
  console.error('Error loading _redirects:', err);
}

// Serve static files with html extension fallback and cache headers
app.use(express.static(__dirname, {
  extensions: ['html'],
  setHeaders: (res, filePath) => {
    if (res.getHeader('Cache-Control')) return;
    const ext = path.extname(filePath).toLowerCase();
    const baseName = path.basename(filePath).toLowerCase();
    if (ext === '.html') {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (baseName === 'feed.xml') {
      res.setHeader('Content-Type', 'application/atom+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (ext === '.xml') {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (baseName === 'robots.txt' || baseName === 'llms.txt' || ext === '.txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (ext === '.css' || ext === '.js' || ext === '.json') {
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=604800');
    } else if (ext === '.woff2' || ext === '.woff') {
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    } else if (
      ext === '.webp' || ext === '.avif' || ext === '.png' ||
      ext === '.jpg' || ext === '.jpeg' || ext === '.svg' || ext === '.ico'
    ) {
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');
    }
  }
}));

// Clean URL routing fallback for HTML pages (e.g. /bmi-calculator -> /bmi-calculator.html)
app.use((req, res, next) => {
  if (req.method === 'GET' && !path.extname(req.path)) {
    const filePath = path.join(__dirname, req.path + '.html');
    if (fs.existsSync(filePath)) {
      if (!res.getHeader('Cache-Control')) {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      }
      return res.sendFile(filePath);
    }
  }
  next();
});

// Fallback 404
app.use((req, res) => {
  res.status(404).sendFile(path.join(__dirname, '404.html'), (err) => {
    if (err) {
      res.status(404).send('404 Not Found');
    }
  });
});

server.on('clientError', (err, socket) => {
  if (err && err.code === 'ECONNRESET') return;
  if (socket && socket.writable) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  }
});

let auctionSweepInFlight = false;
const auctionSweepTimer = setInterval(async () => {
  if (auctionSweepInFlight) return;
  auctionSweepInFlight = true;
  try {
    const cluster = getCommunityClusterManager(process.env);
    await cluster.init();
    const now = Date.now();
    await settleDueAuctions(cluster, now);
    await settleDueLeaderboardCycle(cluster, now);
  } catch {
    // ignore transient background sweep errors
  } finally {
    auctionSweepInFlight = false;
  }
}, 15000);
if (typeof auctionSweepTimer.unref === 'function') {
  auctionSweepTimer.unref();
}

function handleShutdownSignal() {
  try {
    clearInterval(auctionSweepTimer);
  } catch {
    // ignore
  }
  try {
    discussionCluster.shutdown();
  } catch {
    // ignore shutdown error
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGTERM', handleShutdownSignal);
process.on('SIGINT', handleShutdownSignal);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`AfriWidget server running on http://0.0.0.0:${PORT}`);
});
