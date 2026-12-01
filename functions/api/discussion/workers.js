import { forwardAdminRequest } from './_admin-helper.js';

export async function onRequest(context) {
  return forwardAdminRequest(context, '/internal/admin/workers');
}
