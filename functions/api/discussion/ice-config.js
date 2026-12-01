import {
  buildSignedHeaders,
  extractEnvWorkerConfigs,
  getEnvValue,
  getWorker1UrlConfig,
  selectWorkerCandidates,
  signedWorkerFetch
} from '../../../lib/multi-worker-shared.js';

if (typeof globalThis.process === 'undefined') {
  globalThis.process = { env: {} };
} else if (!globalThis.process.env) {
  globalThis.process.env = {};
}

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302'
];

export function isAllowedIceConfigOrigin(origin) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();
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

export async function buildIceConfig(rawEnv, request = null) {
  const env = rawEnv || process.env || {};
  const iceServers = [{ urls: DEFAULT_STUN_URLS }];

  let pagesOrigin = '';
  if (request && request.url) {
    try {
      pagesOrigin = new URL(request.url).origin;
    } catch {
      pagesOrigin = '';
    }
  }

  const hasServiceBinding = Boolean(env && env.DISCUSSION_WORKER && typeof env.DISCUSSION_WORKER.fetch === 'function');
  const w1 = getWorker1UrlConfig(env, { allowInsecureLocalDev: false });
  const envWorkers = extractEnvWorkerConfigs(env, { allowInsecureLocalDev: false });
  const extEnvWorkers = envWorkers.filter((w) => w.workerNumber >= 2);
  const clusterSecret = getEnvValue(env, 'WORKER_CLUSTER_SECRET');

  // Query Worker 1 Coordinator registry (via Service Binding or optional signed WORKER_1_URL)
  if (hasServiceBinding || (w1.ok && clusterSecret)) {
    try {
      const dispatchPath = '/internal/coord/dispatch';
      const headers = {
        'X-Afri-Sender': 'pages-ice-config',
        'X-Afri-Pages-Origin': pagesOrigin
      };
      if (w1.ok) {
        headers['X-Afri-Worker1-Url'] = w1.httpOrigin;
      }
      if (extEnvWorkers.length > 0) {
        headers['X-Afri-Env-Workers'] = JSON.stringify(extEnvWorkers);
      }
      if (clusterSecret) {
        Object.assign(
          headers,
          await buildSignedHeaders({
            secret: clusterSecret,
            senderId: 'pages-ice-config',
            method: 'GET',
            pathAndQuery: dispatchPath,
            bodyText: ''
          })
        );
      }

      let dispatchRes;
      if (hasServiceBinding) {
        headers['X-Afri-Internal-Binding'] = '1';
        dispatchRes = await env.DISCUSSION_WORKER.fetch(
          new Request(`https://pages-binding.afri-internal${dispatchPath}`, {
            method: 'GET',
            headers
          })
        );
      } else {
        dispatchRes = await signedWorkerFetch(w1.httpOrigin, dispatchPath, {
          method: 'GET',
          secret: clusterSecret,
          senderId: 'pages-ice-config',
          headers,
          timeoutMs: 5000
        });
      }

      if (dispatchRes && dispatchRes.ok) {
        const dispatch = await dispatchRes.json().catch(() => null);
        if (dispatch && (dispatch.multiWorker || dispatch.wsUrl)) {
          const candidates = Array.isArray(dispatch.wsCandidates) ? dispatch.wsCandidates : [];
          return {
            iceServers,
            iceMode: 'stun-only',
            stunSource: 'default-google-stun',
            wsConfigured: true,
            wsMode: dispatch.multiWorker ? 'multi-worker' : (dispatch.wsUrl ? 'worker' : 'service-binding'),
            wsDiagnostic: {
              status: 'ok',
              message: dispatch.multiWorker
                ? `Load-balanced across AfriWidget multi-Worker network (${candidates.length} active route${candidates.length === 1 ? '' : 's'}).`
                : 'Connected to AfriWidget Worker 1 signaling endpoint.'
            },
            wsUrl: dispatch.wsUrl || null,
            wsCandidates: candidates
          };
        }
      }
    } catch {
      // Fall through cleanly to WORKER_N_URL / service-binding defaults
    }
  }

  // Direct numbered env worker fallback (WORKER_1_URL, WORKER_2_URL, ...)
  if (envWorkers.length > 0) {
    const selected = selectWorkerCandidates(
      envWorkers.map((w) => ({
        id: w.workerNumber === 1 ? 'local-primary' : `env_${w.workerNumber}`,
        wsUrl: w.wsUrl,
        enabled: true,
        status: 'online',
        activeConnections: 0,
        maxConnections: w.maxConnections
      }))
    );
    if (selected.length > 0) {
      return {
        iceServers,
        iceMode: 'stun-only',
        stunSource: 'default-google-stun',
        wsConfigured: true,
        wsMode: selected.length > 1 ? 'multi-worker' : 'worker',
        wsDiagnostic: {
          status: 'ok',
          message: selected.length > 1
            ? `Configured across ${selected.length} numbered Worker endpoints.`
            : 'Connected to Worker 1 signaling endpoint.'
        },
        wsUrl: selected[0].wsUrl,
        wsCandidates: selected.map((w) => ({ workerId: w.id, wsUrl: w.wsUrl, mode: 'external' }))
      };
    }
  }

  return {
    iceServers,
    iceMode: 'stun-only',
    stunSource: 'default-google-stun',
    wsConfigured: true,
    wsMode: hasServiceBinding ? 'service-binding' : 'same-origin',
    wsDiagnostic: {
      status: 'ok',
      message: hasServiceBinding
        ? 'Connected via Cloudflare Pages DISCUSSION_WORKER service binding (/ws/discussion).'
        : 'Using same-origin /ws/discussion.'
    },
    wsUrl: null,
    wsCandidates: []
  };
}

function buildIceConfigHeaders(request) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Robots-Tag': 'noindex, nofollow',
    'Vary': 'Origin'
  };
  const origin = request && request.headers ? request.headers.get('origin') : null;
  if (origin && isAllowedIceConfigOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return headers;
}

export async function onRequestOptions(context) {
  const request = context && context.request;
  const headers = buildIceConfigHeaders(request);
  return new Response(null, { status: 204, headers });
}

export async function onRequestGet(context) {
  const env = (context && context.env) || process.env || {};
  const request = context && context.request;
  const config = await buildIceConfig(env, request);

  return new Response(JSON.stringify(config), {
    status: 200,
    headers: buildIceConfigHeaders(request)
  });
}
