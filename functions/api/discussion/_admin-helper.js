import {
  buildSignedHeaders,
  extractEnvWorkerConfigs,
  getEnvValue,
  getWorker1UrlConfig,
  signedWorkerFetch
} from '../../../lib/multi-worker-shared.js';

export function isAllowedAdminOrigin(origin, request) {
  if (!origin) return false;
  try {
    const parsedOrigin = new URL(origin);
    const reqUrl = request && request.url ? new URL(request.url) : null;
    if (reqUrl && parsedOrigin.origin === reqUrl.origin) {
      return true;
    }
    const host = parsedOrigin.hostname.toLowerCase();
    return (
      host === 'afriwidget.com' ||
      host.endsWith('.afriwidget.com') ||
      host.endsWith('.pages.dev') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

export function buildAdminHeaders(request) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'X-Robots-Tag': 'noindex, nofollow',
    'Vary': 'Origin'
  };
  const origin = request && request.headers ? request.headers.get('origin') : null;
  if (origin && isAllowedAdminOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
  }
  return headers;
}

export async function forwardAdminRequest(context, targetInternalPath) {
  const { request, env } = context;
  const respHeaders = buildAdminHeaders(request);

  if (request.method === 'OPTIONS') {
    const origin = request.headers.get('origin');
    if (origin && !isAllowedAdminOrigin(origin, request)) {
      return new Response(null, { status: 403, headers: respHeaders });
    }
    return new Response(null, { status: 204, headers: respHeaders });
  }

  const origin = request.headers.get('origin');
  if (origin && !isAllowedAdminOrigin(origin, request)) {
    return new Response(
      JSON.stringify({ error: 'Origin not permitted.', code: 'ORIGIN_FORBIDDEN' }),
      { status: 403, headers: respHeaders }
    );
  }

  const hasBinding = Boolean(env && env.DISCUSSION_WORKER && typeof env.DISCUSSION_WORKER.fetch === 'function');
  const w1 = getWorker1UrlConfig(env, { allowInsecureLocalDev: false });
  const extEnvWorkers = extractEnvWorkerConfigs(env, { allowInsecureLocalDev: false }).filter((w) => w.workerNumber >= 2);
  const clusterSecret = getEnvValue(env, 'WORKER_CLUSTER_SECRET');

  if (!hasBinding && !(w1.ok && clusterSecret)) {
    return new Response(
      JSON.stringify({
        error: 'DISCUSSION_WORKER service binding is required on Cloudflare Pages to access the Worker 1 Coordinator.',
        code: 'WORKER_BINDING_MISSING'
      }),
      { status: 503, headers: respHeaders }
    );
  }

  const incomingUrl = new URL(request.url);
  const fullPathAndQuery = `${targetInternalPath}${incomingUrl.search}`;
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const bodyText = hasBody ? await request.text() : '';
  const pagesOrigin = incomingUrl.origin;

  const forwardHeaders = {
    'X-Afri-Sender': 'pages-admin',
    'X-Afri-Pages-Origin': pagesOrigin
  };
  if (w1.ok) {
    forwardHeaders['X-Afri-Worker1-Url'] = w1.httpOrigin;
  }
  if (extEnvWorkers.length > 0) {
    forwardHeaders['X-Afri-Env-Workers'] = JSON.stringify(extEnvWorkers);
  }
  if (hasBody) {
    forwardHeaders['Content-Type'] = request.headers.get('content-type') || 'application/json; charset=utf-8';
  }
  const authHeader = request.headers.get('authorization');
  if (authHeader) {
    forwardHeaders['Authorization'] = authHeader;
  }

  if (hasBinding) {
    forwardHeaders['X-Afri-Internal-Binding'] = '1';
    if (clusterSecret) {
      Object.assign(
        forwardHeaders,
        await buildSignedHeaders({
          secret: clusterSecret,
          senderId: 'pages-admin',
          method: request.method,
          pathAndQuery: fullPathAndQuery,
          bodyText
        })
      );
    }
    const workerRes = await env.DISCUSSION_WORKER.fetch(
      new Request(`https://pages-binding.afri-internal${fullPathAndQuery}`, {
        method: request.method,
        headers: forwardHeaders,
        body: hasBody ? bodyText : undefined
      })
    );
    const responseText = await workerRes.text();
    return new Response(responseText, { status: workerRes.status, headers: respHeaders });
  }

  const workerRes = await signedWorkerFetch(w1.httpOrigin, fullPathAndQuery, {
    method: request.method,
    body: hasBody ? bodyText : undefined,
    secret: clusterSecret,
    senderId: 'pages-admin',
    headers: forwardHeaders,
    timeoutMs: 8000
  });
  const responseText = await workerRes.text();
  return new Response(responseText, { status: workerRes.status, headers: respHeaders });
}
