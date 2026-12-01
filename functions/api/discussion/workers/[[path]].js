import { forwardAdminRequest } from '../_admin-helper.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const suffix = url.pathname.startsWith('/api/discussion/workers')
    ? url.pathname.slice('/api/discussion/workers'.length)
    : '';
  const cleanSuffix = suffix === '/' ? '' : suffix;
  return forwardAdminRequest(context, `/internal/admin/workers${cleanSuffix}`);
}
