import { handleCommunityRequest } from '../../../lib/community-service.js';

export async function onRequest(context) {
  return handleCommunityRequest(context.request, context.env || {});
}
