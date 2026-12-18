if (typeof globalThis.process === 'undefined') {
  globalThis.process = { env: {} };
} else if (!globalThis.process.env) {
  globalThis.process.env = {};
}

import { onRequest as groqProxyHandler, onRequestOptions as groqOptionsHandler } from './api/groq-proxy.js';
import { onRequest as sendEmailHandler, onRequestOptions as sendEmailOptionsHandler } from './api/send-email.js';

/**
 * Cloudflare Pages Middleware
 * Handles legacy Netlify function paths (/.netlify/functions/*) with direct in-memory execution,
 * providing zero-overhead backward compatibility across all client scripts.
 */
export async function onRequestOptions(context) {
  const url = new URL(context.request.url);
  if (url.pathname === '/.netlify/functions/groq-proxy' || url.pathname === '/.netlify/functions/education-ai') {
    return groqOptionsHandler(context);
  }
  if (url.pathname === '/.netlify/functions/send-email') {
    return sendEmailOptionsHandler(context);
  }
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    }
  });
}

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

export async function onRequest(context) {
  if (context.request.method === 'OPTIONS') {
    return onRequestOptions(context);
  }

  const url = new URL(context.request.url);
  const normalizedPath = url.pathname.replace(/\.html$/i, '').replace(/\/+$/, '');

  if (GONE_PATHS.has(normalizedPath)) {
    return new Response(context.request.method === 'HEAD' ? null : GONE_HTML, {
      status: 410,
      statusText: 'Gone',
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'public, max-age=3600'
      }
    });
  }

  // Direct dispatch for legacy Netlify function paths
  if (url.pathname === '/.netlify/functions/groq-proxy' || url.pathname === '/.netlify/functions/education-ai') {
    return groqProxyHandler(context);
  }
  if (url.pathname === '/.netlify/functions/send-email') {
    return sendEmailHandler(context);
  }

  return context.next();
}

