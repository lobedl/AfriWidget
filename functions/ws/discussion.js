export async function onRequest(context) {
  const { request, env } = context;

  const upgrade = request.headers.get('Upgrade');
  if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
    return new Response(
      JSON.stringify({
        error: 'Expected WebSocket upgrade request on /ws/discussion.',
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

  if (!env || !env.DISCUSSION_WORKER) {
    return new Response(
      JSON.stringify({
        error: 'DISCUSSION_WORKER service binding is not configured on Cloudflare Pages.',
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
    let forwardRequest = request;
    const cfCountry = request.cf && typeof request.cf.country === 'string' ? request.cf.country.trim() : '';
    if (cfCountry && !request.headers.get('cf-ipcountry')) {
      const headers = new Headers(request.headers);
      headers.set('CF-IPCountry', cfCountry);
      forwardRequest = new Request(request, { headers });
    }
    return await env.DISCUSSION_WORKER.fetch(forwardRequest);
  } catch (err) {
    const msg = String(err && err.message ? err.message : err || '');
    const isQuota = /quota|exceeded|limit|overload|1102|429/i.test(msg);
    return new Response(
      JSON.stringify({
        error: isQuota
          ? 'Discussion service free-tier quota or rate limit reached. Please try again later.'
          : 'Discussion signaling service is temporarily unavailable.',
        code: isQuota ? 'QUOTA_EXCEEDED' : 'WORKER_UNAVAILABLE'
      }),
      {
        status: isQuota ? 429 : 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Retry-After': '60',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      }
    );
  }
}
