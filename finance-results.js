/**
 * AfriWidget Unified Finance & Business Results UI (finance-results.js)
 *
 * Renders the approved, single-source results layout across all
 * AfriWidget Finance and Business calculators and future tools:
 *   0. Back to Finance Tools (/finance) or Back to Business Tools (/business)
 *   1. Main Result Card (calculator badge, title, hero primary result,
 *      horizontal divider, and essential supporting key-value rows)
 *   2. What This Means (concise explanation card)
 *   3. What Next? (Share Your Result, View History, Get AI Insight)
 *   4. Keep AfriWidget Free & Independent (compact contribution card)
 *
 * Also manages 100% in-browser localStorage calculation history and the
 * View History modal so every Finance & Business calculator supports history
 * without cluttering the page DOM.
 *
 * Constraints:
 * - Vanilla HTML/CSS/JS only (Zero Tailwind, Zero Frameworks, Zero Emojis)
 * - Scoped styles (.afri-fr-*) preserving inputs, formulas, validation & SEO
 */
(function () {
  'use strict';

  var STYLES_ID = 'afriwidget-finance-results-styles';
  var HISTORY_STORAGE_KEY = 'afri_finance_history_v1';
  var MAX_HISTORY_PER_TOOL = 25;

  var ICONS = {
    back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>',
    chevron: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>',
    info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="7.5" r="1.55" fill="#FFFFFF"/><path d="M12 11.2v5.8" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round"/></svg>',
    share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="2.6" fill="#0A1128"/><circle cx="6" cy="12" r="2.6" fill="#0A1128"/><circle cx="18" cy="19" r="2.6" fill="#0A1128"/><line x1="8.3" y1="13.3" x2="15.7" y2="17.7"/><line x1="15.7" y1="6.3" x2="8.3" y2="10.7"/></svg>',
    history: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    ai: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10.5 3.5L12.3 8.2L17 10L12.3 11.8L10.5 16.5L8.7 11.8L4 10L8.7 8.2L10.5 3.5Z" fill="#FFD500" stroke="#0A1128" stroke-width="1.6" stroke-linejoin="round"/><path d="M18.2 14.2L19 16.4L21.2 17.2L19 18L18.2 20.2L17.4 18L15.2 17.2L17.4 16.4L18.2 14.2Z" fill="#FFD500" stroke="#0A1128" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    heart: '<svg width="34" height="34" viewBox="0 0 24 24" fill="#FFD500" stroke="#0A1128" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>',
    trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
    randomConnect: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
    publicRoom: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    createRoom: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
    // Clean dark supporting icons (no circle wrapper, matching Finance & Business spec)
    calendar: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><line x1="8" y1="2.5" x2="8" y2="6.5"/><line x1="16" y1="2.5" x2="16" y2="6.5"/><line x1="3.5" y1="9.5" x2="20.5" y2="9.5"/><path d="M8 13.5h2M14 13.5h2M8 17h2M14 17h2"/></svg>',
    percent: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18.5" y1="5.5" x2="5.5" y2="18.5"/><circle cx="7" cy="7" r="2.2"/><circle cx="17" cy="17" r="2.2"/></svg>',
    chart: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><rect x="3.5" y="13.5" width="4" height="6.5" rx="1"/><rect x="10" y="9.5" width="4" height="10.5" rx="1"/><rect x="16.5" y="4.5" width="4" height="15.5" rx="1"/></svg>',
    tag: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><path d="M3.5 11.2V4.8A1.3 1.3 0 0 1 4.8 3.5h6.4a1.5 1.5 0 0 1 1.06.44l7.8 7.8a1.5 1.5 0 0 1 0 2.12l-6.2 6.2a1.5 1.5 0 0 1-2.12 0l-7.8-7.8A1.5 1.5 0 0 1 3.5 11.2z"/><circle cx="8" cy="8" r="1.4" fill="#FFFFFF"/></svg>',
    wallet: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13.5" rx="2.5"/><path d="M16 12.25h5"/><circle cx="16.5" cy="12.25" r="1" fill="#0A1128"/></svg>',
    clock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><polyline points="12 7.5 12 12 15.5 14"/></svg>',
    units: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5"/><path d="M12 12v9"/><path d="M12 12L4 7.5"/></svg>',
    exchange: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 3 21 7 17 11"/><line x1="3" y1="7" x2="21" y2="7"/><polyline points="7 21 3 17 7 13"/><line x1="21" y1="17" x2="3" y2="17"/></svg>',
    shield: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7.5 3v5.5c0 4.8-3.2 8.9-7.5 10.5-4.3-1.6-7.5-5.7-7.5-10.5V6L12 3z"/></svg>',
    payMarks:
      '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 20H4.5a.6.6 0 0 1-.6-.7L6.3 4.6a.8.8 0 0 1 .8-.7h5.8c2.9 0 4.6 1.4 4.1 4-.5 3-2.6 4.5-5.6 4.5H9.1l-1 6.9a.7.7 0 0 1-.9.7z" fill="#003087"/><path d="M18.6 8.3c-.4 2.7-2.4 4.3-5.4 4.3h-2.1l-.9 5.9a.5.5 0 0 0 .5.6h2.4a.7.7 0 0 0 .7-.6l.6-4.1h1.7c2.4 0 4-1.2 4.4-3.4.3-1.4-.2-2.3-1.9-2.7z" fill="#0079C1"/></svg>' +
      '<svg width="32" height="16" viewBox="0 0 48 24" aria-hidden="true"><rect width="48" height="24" rx="4" fill="#1A1F71"/><text x="24" y="16.2" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-size="11.5" font-weight="800" font-style="italic" letter-spacing="0.4">VISA</text></svg>' +
      '<svg width="26" height="16" viewBox="0 0 36 22" aria-hidden="true"><circle cx="13" cy="11" r="8.5" fill="#EB001B"/><circle cx="23" cy="11" r="8.5" fill="#F79E1B" fill-opacity="0.9"/></svg>' +
      '<span class="afri-fr-paypal-wordmark">PayPal</span>'
  };

  function getSlugFromPath() {
    var path = window.location.pathname.replace(/^\/|\/$/g, '');
    if (!path) return '';
    return path.split('/').pop().replace(/\.html$/, '');
  }

  function injectStyles() {
    if (document.getElementById(STYLES_ID)) return;
    var style = document.createElement('style');
    style.id = STYLES_ID;
    style.textContent = `
      #results.results {
        scroll-margin-top: 5.25rem;
      }
      .afri-fr-section {
        font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        color: #0A1128;
        box-sizing: border-box;
      }
      .afri-fr-section *,
      .afri-fr-section *::before,
      .afri-fr-section *::after {
        box-sizing: border-box;
      }
      .afri-fr-back {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        font-size: 0.9375rem;
        font-weight: 600;
        color: #0A1128;
        text-decoration: none;
        padding: 0.375rem 0;
        min-height: 44px;
        margin-bottom: 0.5rem;
        transition: color 0.15s ease;
      }
      .afri-fr-back:hover {
        color: #1E293B;
        text-decoration: underline;
        text-underline-offset: 3px;
      }

      /* 1. Main Result Card */
      .afri-fr-main-card {
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 16px;
        padding: 1.375rem 1.25rem 1.25rem;
        box-shadow: 0 2px 12px rgba(15, 23, 42, 0.04);
      }
      @media (min-width: 640px) {
        .afri-fr-main-card {
          padding: 1.75rem 2rem 1.5rem;
        }
      }
      .afri-fr-hero {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        min-width: 0;
      }
      .afri-fr-badge {
        align-self: flex-start;
        display: inline-flex;
        align-items: center;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.8125rem;
        font-weight: 700;
        line-height: 1.2;
        padding: 0.375rem 1rem;
        border-radius: 9999px;
        margin-bottom: 0.9375rem;
      }
      .afri-fr-title {
        font-size: 1.1875rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0;
        letter-spacing: -0.015em;
      }
      @media (min-width: 640px) {
        .afri-fr-title {
          font-size: 1.3125rem;
        }
      }
      .afri-fr-value {
        font-size: clamp(2.35rem, 6.5vw, 3.625rem);
        font-weight: 800;
        color: #0A1128;
        line-height: 1.08;
        letter-spacing: -0.03em;
        margin: 0.45rem 0 0;
        font-variant-numeric: tabular-nums;
        max-width: 100%;
        overflow-wrap: break-word;
      }
      .afri-fr-value.is-medium {
        font-size: clamp(1.85rem, 5vw, 2.75rem);
      }
      .afri-fr-value.is-compact {
        font-size: clamp(1.5rem, 4.2vw, 2.25rem);
        line-height: 1.15;
      }
      .afri-fr-subnote {
        font-size: 0.875rem;
        color: #475569;
        line-height: 1.45;
        margin: 0.5rem auto 0;
        max-width: 30rem;
      }
      .afri-fr-divider {
        border: 0;
        border-top: 1px solid #E2E8F0;
        margin: 1.25rem 0 0.375rem;
      }
      .afri-fr-support-list {
        display: flex;
        flex-direction: column;
      }
      .afri-fr-support-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding: 0.6875rem 0;
        min-width: 0;
      }
      .afri-fr-support-row + .afri-fr-support-row {
        border-top: 1px solid #F1F5F9;
      }
      .afri-fr-support-left {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        min-width: 0;
        flex: 1;
      }
      .afri-fr-support-icon {
        width: 22px;
        height: 22px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #0A1128;
        flex-shrink: 0;
      }
      .afri-fr-support-label {
        font-size: 0.9375rem;
        font-weight: 500;
        color: #334155;
        line-height: 1.35;
        word-break: normal;
        overflow-wrap: break-word;
      }
      .afri-fr-support-val {
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        font-variant-numeric: tabular-nums;
        text-align: right;
        flex: 0 1 auto;
        min-width: 0;
        max-width: 54%;
        word-break: normal;
        overflow-wrap: break-word;
      }

      /* 2. What This Means */
      .afri-fr-means-card {
        margin-top: 1rem;
        background: #FEF9C3;
        border: 1px solid #FDE047;
        border-radius: 14px;
        padding: 1.125rem 1.25rem;
        display: flex;
        align-items: flex-start;
        gap: 0.9375rem;
      }
      @media (min-width: 640px) {
        .afri-fr-means-card {
          padding: 1.25rem 1.5rem;
        }
      }
      .afri-fr-means-icon {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        margin-top: 0.1rem;
      }
      .afri-fr-means-body {
        min-width: 0;
        flex: 1;
      }
      .afri-fr-means-title {
        font-size: 1.0625rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0 0 0.25rem;
      }
      .afri-fr-means-text {
        font-size: 0.9375rem;
        color: #1E293B;
        line-height: 1.55;
        margin: 0;
      }

      /* 3. What Next? */
      .afri-fr-next-section {
        margin-top: 1.375rem;
      }
      .afri-fr-next-head {
        display: flex;
        align-items: center;
        gap: 0.625rem;
        margin-bottom: 0.875rem;
      }
      .afri-fr-next-bar {
        width: 5px;
        height: 24px;
        border-radius: 3px;
        background: #FFD500;
        flex-shrink: 0;
      }
      .afri-fr-next-title {
        font-size: 1.3125rem;
        font-weight: 800;
        color: #0A1128;
        letter-spacing: -0.02em;
        margin: 0;
        line-height: 1.2;
      }
      .afri-fr-next-list {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .afri-fr-action-row {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.875rem;
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 14px;
        padding: 0.875rem 1.125rem;
        text-align: left;
        cursor: pointer;
        min-height: 68px;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.03);
        transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
        font-family: inherit;
      }
      .afri-fr-action-row:hover {
        border-color: #CBD5E1;
        background-color: #F8FAFC;
        box-shadow: 0 3px 10px rgba(15, 23, 42, 0.05);
      }
      .afri-fr-action-row:focus-visible {
        outline: 2px solid #0A1128;
        outline-offset: 2px;
      }
      .afri-fr-action-row:disabled {
        opacity: 0.78;
        cursor: wait;
      }
      .afri-fr-action-left {
        display: flex;
        align-items: center;
        gap: 0.9375rem;
        min-width: 0;
        flex: 1;
      }
      .afri-fr-action-icon {
        width: 44px;
        height: 44px;
        border-radius: 50%;
        background: #F1F5F9;
        color: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .afri-fr-action-icon.is-ai {
        background: #FEF9C3;
      }
      .afri-fr-action-icon.is-ai svg.spinner {
        animation: afriFrPulse 1s ease-in-out infinite;
      }
      @keyframes afriFrPulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.1); opacity: 0.65; }
      }
      .afri-fr-action-text {
        min-width: 0;
        flex: 1;
      }
      .afri-fr-action-title {
        display: block;
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
      }
      .afri-fr-action-sub {
        display: block;
        font-size: 0.875rem;
        font-weight: 400;
        color: #475569;
        line-height: 1.4;
        margin-top: 0.125rem;
      }
      .afri-fr-action-chevron {
        color: #0A1128;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .afri-fr-disc-links {
        display: grid;
        grid-template-columns: 1fr;
        gap: 0.5rem;
        margin-top: 0.75rem;
      }
      @media (min-width: 640px) {
        .afri-fr-disc-links {
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 0.625rem;
        }
      }
      .afri-fr-disc-link {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        min-height: 46px;
        padding: 0.5rem 0.75rem;
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        color: #0A1128;
        text-decoration: none;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
        transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
        min-width: 0;
      }
      .afri-fr-disc-link:hover {
        border-color: #EAB308;
        background-color: #FFFEF5;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
      }
      .afri-fr-disc-link:focus-visible {
        outline: 2px solid #0A1128;
        outline-offset: 2px;
      }
      .afri-fr-disc-left {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        min-width: 0;
      }
      .afri-fr-disc-icon {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        background: #FEF9C3;
        color: #0A1128;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .afri-fr-disc-label {
        font-size: 0.84375rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.25;
      }
      .afri-fr-disc-chevron {
        color: #64748B;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        transition: transform 0.15s ease, color 0.15s ease;
      }
      .afri-fr-disc-link:hover .afri-fr-disc-chevron {
        color: #0A1128;
        transform: translateX(2px);
      }
      .afri-fr-ai-wrap {
        width: 100%;
      }
      #results .afri-fr-ai-output.ai-output {
        display: none;
        margin-top: 0.625rem;
        background: #FFFFFF !important;
        border: 1px solid #E2E8F0 !important;
        border-radius: 12px !important;
        padding: 1rem 1.25rem !important;
        font-size: 0.9375rem !important;
        color: #1E293B !important;
        line-height: 1.65 !important;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.03);
      }
      #results .afri-fr-ai-output.ai-output.visible {
        display: block;
      }
      #results .afri-fr-ai-output.ai-output.error {
        background: #FFFBEB !important;
        border-color: #FDE047 !important;
      }
      #results .afri-fr-ai-output.ai-output p {
        margin: 0 0 0.5rem 0;
      }
      #results .afri-fr-ai-output.ai-output p:last-child {
        margin-bottom: 0;
      }

      /* 4. Keep AfriWidget Free & Independent */
      .afri-fr-donate-card {
        margin-top: 1.25rem;
        background: #FEF9C3;
        border: 1px solid #FDE047;
        border-radius: 14px;
        padding: 1.125rem 1.25rem;
        display: flex;
        flex-direction: column;
        gap: 1rem;
      }
      @media (min-width: 640px) {
        .afri-fr-donate-card {
          flex-direction: row;
          align-items: center;
          justify-content: space-between;
          padding: 1.25rem 1.5rem;
          gap: 1.25rem;
        }
      }
      .afri-fr-donate-left {
        display: flex;
        align-items: center;
        gap: 0.9375rem;
        min-width: 0;
        flex: 1;
      }
      .afri-fr-donate-heart {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .afri-fr-donate-title {
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0 0 0.2rem;
      }
      .afri-fr-donate-sub {
        font-size: 0.875rem;
        color: #334155;
        line-height: 1.45;
        margin: 0;
      }
      .afri-fr-donate-card .afri-fr-donate-form {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.45rem;
        margin: 0;
        padding: 0;
        flex-shrink: 0;
      }
      @media (min-width: 640px) {
        .afri-fr-donate-card .afri-fr-donate-form {
          align-items: center;
        }
      }
      .afri-fr-donate-card .afri-fr-donate-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.9375rem;
        font-weight: 700;
        font-family: inherit;
        border: none;
        border-radius: 9999px;
        padding: 0.625rem 1.625rem;
        height: auto;
        min-height: 44px;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.15s ease, transform 0.1s ease;
      }
      .afri-fr-donate-card .afri-fr-donate-btn:hover {
        background: #FACC15;
      }
      .afri-fr-donate-card .afri-fr-donate-btn:active {
        transform: scale(0.98);
      }
      .afri-fr-pay-marks {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        flex-wrap: wrap;
      }
      .afri-fr-paypal-wordmark {
        font-size: 0.8125rem;
        font-weight: 800;
        font-style: italic;
        color: #003087;
        letter-spacing: -0.02em;
        line-height: 1;
      }

      /* History Modal */
      .afri-fr-modal-overlay {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(10, 17, 40, 0.6);
        backdrop-filter: blur(2px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 1rem;
        font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      }
      .afri-fr-modal-overlay.is-open {
        display: flex;
      }
      .afri-fr-modal {
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 16px;
        width: 100%;
        max-width: 540px;
        max-height: 85vh;
        display: flex;
        flex-direction: column;
        box-shadow: 0 20px 50px rgba(10, 17, 40, 0.25);
        overflow: hidden;
        color: #0A1128;
      }
      .afri-fr-modal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding: 1.125rem 1.25rem;
        border-bottom: 1px solid #E2E8F0;
      }
      .afri-fr-modal-title {
        font-size: 1.125rem;
        font-weight: 800;
        margin: 0;
        color: #0A1128;
      }
      .afri-fr-modal-sub {
        font-size: 0.8125rem;
        color: #475569;
        margin: 0.15rem 0 0;
      }
      .afri-fr-modal-close {
        width: 38px;
        height: 38px;
        border-radius: 50%;
        border: 1px solid #E2E8F0;
        background: #F8FAFC;
        color: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
      }
      .afri-fr-modal-close:hover {
        background: #F1F5F9;
      }
      .afri-fr-modal-body {
        padding: 1rem 1.25rem;
        overflow-y: auto;
        flex: 1;
      }
      .afri-fr-history-empty {
        text-align: center;
        padding: 2rem 1rem;
        color: #475569;
        font-size: 0.9375rem;
      }
      .afri-fr-history-list {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .afri-fr-history-item {
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 0.875rem 1rem;
        background: #FFFFFF;
      }
      .afri-fr-history-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 0.75rem;
      }
      .afri-fr-history-val {
        font-size: 1.1875rem;
        font-weight: 800;
        color: #0A1128;
        font-variant-numeric: tabular-nums;
      }
      .afri-fr-history-label {
        font-size: 0.8125rem;
        font-weight: 600;
        color: #475569;
        margin-top: 0.125rem;
      }
      .afri-fr-history-date {
        font-size: 0.75rem;
        color: #64748B;
        white-space: nowrap;
      }
      .afri-fr-history-meta {
        display: flex;
        flex-wrap: wrap;
        gap: 0.375rem 0.875rem;
        margin-top: 0.5rem;
        padding-top: 0.5rem;
        border-top: 1px solid #F1F5F9;
        font-size: 0.8125rem;
        color: #334155;
      }
      .afri-fr-history-meta strong {
        color: #0A1128;
      }
      .afri-fr-history-del {
        border: none;
        background: transparent;
        color: #64748B;
        cursor: pointer;
        padding: 0.25rem;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
      }
      .afri-fr-history-del:hover {
        color: #DC2626;
        background: #FEF2F2;
      }
      .afri-fr-modal-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        padding: 0.875rem 1.25rem;
        border-top: 1px solid #E2E8F0;
        background: #F8FAFC;
      }
      .afri-fr-clear-btn {
        border: 1px solid #E2E8F0;
        background: #FFFFFF;
        color: #0A1128;
        font-size: 0.8125rem;
        font-weight: 700;
        padding: 0.5rem 0.875rem;
        border-radius: 8px;
        cursor: pointer;
        font-family: inherit;
      }
      .afri-fr-clear-btn.is-confirm {
        background: #DC2626;
        border-color: #B91C1C;
        color: #FFFFFF;
      }
      .afri-fr-done-btn {
        border: none;
        background: #FFD500;
        color: #0A1128;
        font-size: 0.875rem;
        font-weight: 700;
        padding: 0.55rem 1.25rem;
        border-radius: 9999px;
        cursor: pointer;
        font-family: inherit;
      }

      @media print {
        .afri-fr-next-section,
        .afri-fr-donate-card,
        .afri-fr-back {
          display: none !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function readHistoryStore() {
    try {
      var raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function writeHistoryStore(store) {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(store));
    } catch (e) {}
  }

  function recordHistoryEntry(config) {
    var slug = config.slug || getSlugFromPath() || 'finance-tool';
    var store = readHistoryStore();
    var list = Array.isArray(store[slug]) ? store[slug] : [];

    var supportingSnap = Array.isArray(config.supporting)
      ? config.supporting.map(function (item) {
          return { label: String(item.label || ''), value: String(item.value || '') };
        })
      : [];

    var sig = String(config.title || '') + '|' + String(config.primaryValue || '') + '|' + JSON.stringify(supportingSnap);
    if (list.length > 0 && list[0].sig === sig) {
      list[0].timestamp = Date.now();
      writeHistoryStore(store);
      return;
    }

    list.unshift({
      id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      sig: sig,
      badge: config.badge || 'Calculator',
      title: config.title || 'Result',
      primaryValue: String(config.primaryValue == null ? '—' : config.primaryValue),
      supporting: supportingSnap,
      timestamp: Date.now()
    });

    if (list.length > MAX_HISTORY_PER_TOOL) {
      list = list.slice(0, MAX_HISTORY_PER_TOOL);
    }
    store[slug] = list;
    writeHistoryStore(store);
  }

  function formatHistoryDate(ts) {
    try {
      return new Date(ts).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  function openHistoryModal(slug, badgeTitle) {
    injectStyles();
    var targetSlug = slug || window.__afriFinanceCurrentSlug || getSlugFromPath() || 'finance-tool';
    var titleLabel = badgeTitle || window.__afriFinanceCurrentBadge || 'Calculation History';

    var overlay = document.getElementById('afriFrHistoryModal');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'afriFrHistoryModal';
      overlay.className = 'afri-fr-modal-overlay';
      document.body.appendChild(overlay);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) overlay.classList.remove('is-open');
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && overlay.classList.contains('is-open')) {
          overlay.classList.remove('is-open');
        }
      });
    }

    var clearConfirming = false;

    function renderModalContent() {
      var store = readHistoryStore();
      var list = Array.isArray(store[targetSlug]) ? store[targetSlug] : [];
      var bodyHtml = '';

      if (list.length === 0) {
        bodyHtml = '<div class="afri-fr-history-empty">No saved calculations for this tool yet. Run a calculation and it will appear here automatically.</div>';
      } else {
        bodyHtml = '<div class="afri-fr-history-list">' + list.map(function (entry) {
          var metaHtml = (entry.supporting || []).map(function (s) {
            return '<span>' + escapeHtml(s.label) + ': <strong>' + escapeHtml(s.value) + '</strong></span>';
          }).join('');
          return (
            '<div class="afri-fr-history-item" data-entry-id="' + escapeHtml(entry.id) + '">' +
              '<div class="afri-fr-history-top">' +
                '<div>' +
                  '<div class="afri-fr-history-val">' + escapeHtml(entry.primaryValue) + '</div>' +
                  '<div class="afri-fr-history-label">' + escapeHtml(entry.title) + '</div>' +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:0.35rem;">' +
                  '<span class="afri-fr-history-date">' + escapeHtml(formatHistoryDate(entry.timestamp)) + '</span>' +
                  '<button type="button" class="afri-fr-history-del" data-del-id="' + escapeHtml(entry.id) + '" aria-label="Delete saved result">' + ICONS.trash + '</button>' +
                '</div>' +
              '</div>' +
              (metaHtml ? '<div class="afri-fr-history-meta">' + metaHtml + '</div>' : '') +
            '</div>'
          );
        }).join('') + '</div>';
      }

      overlay.innerHTML =
        '<div class="afri-fr-modal" role="dialog" aria-modal="true" aria-labelledby="afriFrHistoryTitle">' +
          '<div class="afri-fr-modal-head">' +
            '<div>' +
              '<h2 id="afriFrHistoryTitle" class="afri-fr-modal-title">Calculation History</h2>' +
              '<p class="afri-fr-modal-sub">' + escapeHtml(titleLabel) + ' — stored privately in your browser</p>' +
            '</div>' +
            '<button type="button" class="afri-fr-modal-close" id="afriFrHistoryClose" aria-label="Close history">' + ICONS.close + '</button>' +
          '</div>' +
          '<div class="afri-fr-modal-body">' + bodyHtml + '</div>' +
          '<div class="afri-fr-modal-foot">' +
            (list.length > 0
              ? '<button type="button" class="afri-fr-clear-btn' + (clearConfirming ? ' is-confirm' : '') + '" id="afriFrHistoryClear">' + (clearConfirming ? 'Click again to clear' : 'Clear History') + '</button>'
              : '<span></span>') +
            '<button type="button" class="afri-fr-done-btn" id="afriFrHistoryDone">Close</button>' +
          '</div>' +
        '</div>';

      var closeBtn = overlay.querySelector('#afriFrHistoryClose');
      var doneBtn = overlay.querySelector('#afriFrHistoryDone');
      if (closeBtn) closeBtn.addEventListener('click', function () { overlay.classList.remove('is-open'); });
      if (doneBtn) doneBtn.addEventListener('click', function () { overlay.classList.remove('is-open'); });

      overlay.querySelectorAll('[data-del-id]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-del-id');
          var s = readHistoryStore();
          s[targetSlug] = (s[targetSlug] || []).filter(function (item) { return item.id !== id; });
          writeHistoryStore(s);
          clearConfirming = false;
          renderModalContent();
        });
      });

      var clearBtn = overlay.querySelector('#afriFrHistoryClear');
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          if (!clearConfirming) {
            clearConfirming = true;
            renderModalContent();
            return;
          }
          var s = readHistoryStore();
          delete s[targetSlug];
          writeHistoryStore(s);
          clearConfirming = false;
          renderModalContent();
        });
      }
    }

    renderModalContent();
    overlay.classList.add('is-open');
  }

  window.afriOpenFinanceHistory = openHistoryModal;

  function ensureScaffold(container, opts) {
    if (!container) return null;
    injectStyles();

    var existing = container.querySelector('.afri-fr-section');
    if (existing) return existing;

    var category = (opts && opts.category) || container.getAttribute('data-category') || 'finance';
    var isBusiness = category === 'business';
    var backHref = isBusiness ? '/business' : '/finance';
    var backLabel = isBusiness ? 'Back to Business Tools' : 'Back to Finance Tools';

    container.innerHTML =
      '<div class="afri-fr-section">' +
        '<a href="' + backHref + '" class="afri-fr-back" data-fr-back>' + ICONS.back + '<span data-fr-back-label>' + backLabel + '</span></a>' +
        '<div class="afri-fr-main-card">' +
          '<div class="afri-fr-hero">' +
            '<span class="afri-fr-badge" data-fr-badge>Calculator</span>' +
            '<h2 class="afri-fr-title" data-fr-title>Your Result</h2>' +
            '<div class="afri-fr-value" data-fr-value>—</div>' +
            '<p class="afri-fr-subnote" data-fr-subnote style="display:none;"></p>' +
          '</div>' +
          '<hr class="afri-fr-divider" data-fr-divider />' +
          '<div class="afri-fr-support-list" data-fr-support></div>' +
        '</div>' +
        '<div class="afri-fr-means-card">' +
          '<div class="afri-fr-means-icon">' + ICONS.info + '</div>' +
          '<div class="afri-fr-means-body">' +
            '<h3 class="afri-fr-means-title">What This Means</h3>' +
            '<p class="afri-fr-means-text" id="interpretation" data-fr-means>—</p>' +
          '</div>' +
        '</div>' +
        '<div class="afri-fr-next-section">' +
          '<div class="afri-fr-next-head">' +
            '<span class="afri-fr-next-bar" aria-hidden="true"></span>' +
            '<h3 class="afri-fr-next-title">What Next?</h3>' +
          '</div>' +
          '<div class="afri-fr-next-list">' +
            '<button type="button" class="afri-fr-action-row" id="afriFrShareBtn">' +
              '<span class="afri-fr-action-left">' +
                '<span class="afri-fr-action-icon">' + ICONS.share + '</span>' +
                '<span class="afri-fr-action-text">' +
                  '<span class="afri-fr-action-title">Share Your Result</span>' +
                  '<span class="afri-fr-action-sub">Share this result with others.</span>' +
                '</span>' +
              '</span>' +
              '<span class="afri-fr-action-chevron">' + ICONS.chevron + '</span>' +
            '</button>' +
            '<button type="button" class="afri-fr-action-row" id="afriFrHistoryBtn">' +
              '<span class="afri-fr-action-left">' +
                '<span class="afri-fr-action-icon">' + ICONS.history + '</span>' +
                '<span class="afri-fr-action-text">' +
                  '<span class="afri-fr-action-title">View History</span>' +
                  '<span class="afri-fr-action-sub">Check your past calculations.</span>' +
                '</span>' +
              '</span>' +
              '<span class="afri-fr-action-chevron">' + ICONS.chevron + '</span>' +
            '</button>' +
            '<div class="afri-fr-ai-wrap">' +
              '<button type="button" class="afri-fr-action-row" id="aiBtn">' +
                '<span class="afri-fr-action-left">' +
                  '<span class="afri-fr-action-icon is-ai">' + ICONS.ai + '</span>' +
                  '<span class="afri-fr-action-text">' +
                    '<span class="afri-fr-action-title">Get AI Insight</span>' +
                    '<span class="afri-fr-action-sub" id="aiBtnText">Get simple insights and tips.</span>' +
                  '</span>' +
                '</span>' +
                '<span class="afri-fr-action-chevron">' + ICONS.chevron + '</span>' +
              '</button>' +
              '<div id="aiOutput" class="ai-output afri-fr-ai-output" aria-live="polite"></div>' +
            '</div>' +
          '</div>' +
          '<nav class="afri-fr-disc-links" aria-label="Community Discussions">' +
            '<a href="/discussion/random-connect/" class="afri-fr-disc-link">' +
              '<span class="afri-fr-disc-left">' +
                '<span class="afri-fr-disc-icon">' + ICONS.randomConnect + '</span>' +
                '<span class="afri-fr-disc-label">Try Random Connect</span>' +
              '</span>' +
              '<span class="afri-fr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
            '<a href="/discussion/public-room/" class="afri-fr-disc-link">' +
              '<span class="afri-fr-disc-left">' +
                '<span class="afri-fr-disc-icon">' + ICONS.publicRoom + '</span>' +
                '<span class="afri-fr-disc-label">Join Public Room</span>' +
              '</span>' +
              '<span class="afri-fr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
            '<a href="/discussion/rooms/" class="afri-fr-disc-link">' +
              '<span class="afri-fr-disc-left">' +
                '<span class="afri-fr-disc-icon">' + ICONS.createRoom + '</span>' +
                '<span class="afri-fr-disc-label">Create Room</span>' +
              '</span>' +
              '<span class="afri-fr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
          '</nav>' +
        '</div>' +
        '<section class="afri-fr-donate-card" aria-label="Support AfriWidget">' +
          '<div class="afri-fr-donate-left">' +
            '<span class="afri-fr-donate-heart">' + ICONS.heart + '</span>' +
            '<div>' +
              '<h3 class="afri-fr-donate-title">Keep AfriWidget Free &amp; Independent</h3>' +
              '<p class="afri-fr-donate-sub">Your support helps us maintain and improve our tools.</p>' +
            '</div>' +
          '</div>' +
          '<form action="https://www.paypal.com/ncp/payment/VXH3B6743NDVE" method="post" target="_blank" class="afri-paypal-form afri-fr-donate-form">' +
            '<button type="submit" class="afri-fr-donate-btn pp-VXH3B6743NDVE">Donate / Contribute</button>' +
            '<div class="afri-fr-pay-marks">' + ICONS.payMarks + '</div>' +
          '</form>' +
        '</section>' +
      '</div>';

    var shareBtn = container.querySelector('#afriFrShareBtn');
    if (shareBtn) {
      shareBtn.addEventListener('click', function () {
        if (typeof window.afriOpenShareResult === 'function') {
          window.afriOpenShareResult();
        } else if (navigator.share) {
          navigator.share({ title: document.title, url: window.location.href }).catch(function () {});
        }
      });
    }

    var historyBtn = container.querySelector('#afriFrHistoryBtn');
    if (historyBtn) {
      historyBtn.addEventListener('click', function () {
        openHistoryModal(window.__afriFinanceCurrentSlug, window.__afriFinanceCurrentBadge);
      });
    }

    return container.querySelector('.afri-fr-section');
  }

  function render(containerOrId, config) {
    var container = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : (containerOrId || document.getElementById('results'));

    if (!container || !config) return;

    var root = ensureScaffold(container, { category: config.category });
    if (!root) return;

    container.classList.add('visible');
    container.removeAttribute('hidden');
    if (container.style && container.style.display === 'none') {
      container.style.display = '';
    }

    var category = config.category || container.getAttribute('data-category') || 'finance';
    var isBusiness = category === 'business';
    var backLink = root.querySelector('[data-fr-back]');
    var backLabel = root.querySelector('[data-fr-back-label]');
    if (backLink) backLink.setAttribute('href', isBusiness ? '/business' : '/finance');
    if (backLabel) backLabel.textContent = isBusiness ? 'Back to Business Tools' : 'Back to Finance Tools';

    var badgeEl = root.querySelector('[data-fr-badge]');
    var titleEl = root.querySelector('[data-fr-title]');
    var valEl = root.querySelector('[data-fr-value]');
    var subEl = root.querySelector('[data-fr-subnote]');
    var dividerEl = root.querySelector('[data-fr-divider]');
    var supportEl = root.querySelector('[data-fr-support]');
    var meansEl = root.querySelector('[data-fr-means]');

    if (badgeEl) badgeEl.textContent = config.badge || 'Calculator';
    if (titleEl) titleEl.textContent = config.title || 'Result';

    var primaryStr = String(config.primaryValue == null ? '—' : config.primaryValue);
    if (valEl) {
      valEl.textContent = primaryStr;
      valEl.classList.remove('is-medium', 'is-compact');
      if (primaryStr.length > 16) {
        valEl.classList.add('is-compact');
      } else if (primaryStr.length > 10) {
        valEl.classList.add('is-medium');
      }
      if (config.primaryValueId) {
        valEl.id = config.primaryValueId;
      }
    }

    if (subEl) {
      subEl.textContent = config.subnote || '';
      subEl.style.display = config.subnote ? '' : 'none';
    }

    var items = Array.isArray(config.supporting) ? config.supporting.slice(0, 4) : [];
    if (dividerEl) {
      dividerEl.style.display = items.length > 0 ? '' : 'none';
    }
    if (supportEl) {
      supportEl.innerHTML = items.map(function (item) {
        var iconSvg = ICONS[item.icon] || ICONS.chart;
        var valIdAttr = item.id ? ' id="' + escapeHtml(item.id) + '"' : '';
        return (
          '<div class="afri-fr-support-row">' +
            '<div class="afri-fr-support-left">' +
              '<span class="afri-fr-support-icon">' + iconSvg + '</span>' +
              '<span class="afri-fr-support-label">' + escapeHtml(item.label || '') + '</span>' +
            '</div>' +
            '<span class="afri-fr-support-val"' + valIdAttr + '>' + escapeHtml(item.value == null ? '—' : item.value) + '</span>' +
          '</div>'
        );
      }).join('');
    }

    if (meansEl) {
      meansEl.textContent = config.whatThisMeans || '—';
    }

    var activeSlug = config.slug || getSlugFromPath();
    window.__afriFinanceCurrentSlug = activeSlug;
    window.__afriFinanceCurrentBadge = config.badge || 'Calculator';

    if (!config.skipHistory) {
      recordHistoryEntry({
        slug: activeSlug,
        badge: config.badge,
        title: config.title,
        primaryValue: primaryStr,
        supporting: items
      });
    }
  }

  function resetAi(containerOrId) {
    var container = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : (containerOrId || document.getElementById('results'));
    if (!container) return;
    var aiOut = container.querySelector('#aiOutput');
    if (aiOut) {
      aiOut.classList.remove('visible', 'error');
      aiOut.innerHTML = '';
    }
    var aiBtn = container.querySelector('#aiBtn');
    if (aiBtn) {
      aiBtn.disabled = false;
      var svg = aiBtn.querySelector('svg');
      if (svg) svg.classList.remove('spinner');
    }
    var aiBtnText = container.querySelector('#aiBtnText');
    if (aiBtnText) {
      aiBtnText.textContent = 'Get simple insights and tips.';
    }
  }

  function clear(containerOrId) {
    var container = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : (containerOrId || document.getElementById('results'));
    if (container) {
      container.classList.remove('visible');
      resetAi(container);
    }
  }

  function autoInit() {
    injectStyles();
    var res = document.getElementById('results');
    if (res && res.getAttribute('data-afri-finance-results') !== null) {
      ensureScaffold(res);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  window.AfriFinanceResults = {
    scaffold: ensureScaffold,
    render: render,
    resetAi: resetAi,
    clear: clear,
    openHistory: openHistoryModal
  };
})();
