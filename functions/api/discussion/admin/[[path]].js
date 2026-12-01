import { forwardAdminRequest } from '../_admin-helper.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const suffix = url.pathname.startsWith('/api/discussion/admin')
    ? url.pathname.slice('/api/discussion/admin'.length)
    : '';
  const normalized = suffix.startsWith('/') ? suffix : `/${suffix}`;
  return forwardAdminRequest(context, `/internal/admin${normalized}`);
}
