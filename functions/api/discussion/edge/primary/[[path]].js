export async function onRequest(context) {
  const { request, env } = context;

  if (!env || !env.DISCUSSION_WORKER || typeof env.DISCUSSION_WORKER.fetch !== 'function') {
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

  const incomingUrl = new URL(request.url);
  const prefix = '/api/discussion/edge/primary';
  let forwardedPath = incomingUrl.pathname.startsWith(prefix)
    ? incomingUrl.pathname.slice(prefix.length)
    : incomingUrl.pathname;
  if (!forwardedPath.startsWith('/')) forwardedPath = `/${forwardedPath}`;

  if (!forwardedPath.startsWith('/internal/') || forwardedPath.startsWith('/internal/admin/') || forwardedPath.startsWith('/internal/coord/')) {
    return new Response(
      JSON.stringify({ error: 'Invalid primary edge endpoint.', code: 'FORBIDDEN_PATH' }),
      {
        status: 403,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      }
    );
  }

  const headers = new Headers(request.headers);
  headers.delete('x-afri-process-cap');
  headers.delete('x-afri-internal-binding');

  const targetUrl = `https://edge-proxy.afri-internal${forwardedPath}${incomingUrl.search}`;
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const body = hasBody ? await request.arrayBuffer() : undefined;

  return env.DISCUSSION_WORKER.fetch(
    new Request(targetUrl, {
      method: request.method,
      headers,
      body
    })
  );
}
