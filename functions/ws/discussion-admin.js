import {
  extractEnvWorkerConfigs,
  getWorker1UrlConfig
} from '../../lib/multi-worker-shared.js';
import { isAllowedAdminOrigin } from '../api/discussion/_admin-helper.js';

export async function onRequest(context) {
  const { request, env } = context;

  const upgrade = request.headers.get('Upgrade');
  if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
    return new Response(
      JSON.stringify({
        error: 'Expected WebSocket upgrade request on /ws/discussion-admin.',
        code: 'UPGRADE_REQUIRED'
      }),
      {
        status: 426,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Upgrade': 'websocket',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      }
    );
  }

  const origin = request.headers.get('origin');
  if (origin && !isAllowedAdminOrigin(origin, request)) {
    return new Response(
      JSON.stringify({
        error: 'Origin not permitted.',
        code: 'ORIGIN_FORBIDDEN'
      }),
      {
        status: 403,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      }
    );
  }

  if (!env || !env.DISCUSSION_WORKER || typeof env.DISCUSSION_WORKER.fetch !== 'function') {
    return new Response(
      JSON.stringify({
        error: 'DISCUSSION_WORKER service binding is required on Cloudflare Pages for admin live telemetry.',
        code: 'WORKER_BINDING_MISSING'
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      }
    );
  }

  try {
    const incomingUrl = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.set('X-Afri-Internal-Binding', '1');
    headers.set('X-Afri-Sender', 'pages-admin-ws');
    headers.set('X-Afri-Pages-Origin', incomingUrl.origin);

    const w1 = getWorker1UrlConfig(env, { allowInsecureLocalDev: false });
    if (w1.ok) {
      headers.set('X-Afri-Worker1-Url', w1.httpOrigin);
    }
    const extEnvWorkers = extractEnvWorkerConfigs(env, { allowInsecureLocalDev: false }).filter(
      (w) => w.workerNumber >= 2
    );
    if (extEnvWorkers.length > 0) {
      headers.set('X-Afri-Env-Workers', JSON.stringify(extEnvWorkers));
    }

    return await env.DISCUSSION_WORKER.fetch(
      new Request('https://pages-binding.afri-internal/ws/discussion-admin', {
        method: 'GET',
        headers
      })
    );
  } catch (err) {
    const msg = String(err && err.message ? err.message : err || '');
    const isQuota = /quota|exceeded|limit|overload|1102|429/i.test(msg);
    return new Response(
      JSON.stringify({
        error: isQuota
          ? 'Discussion service free-tier quota or rate limit reached. Please try again later.'
          : 'Admin telemetry stream is temporarily unavailable.',
        code: isQuota ? 'QUOTA_EXCEEDED' : 'WORKER_UNAVAILABLE'
      }),
      {
        status: isQuota ? 429 : 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Retry-After': '30',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      }
    );
  }
}
