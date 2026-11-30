/**
 * AfriWidget Unified Health Results UI (health-results.js)
 *
 * Renders the approved, single-source health results layout across all
 * AfriWidget health calculators and future health tools:
 *   0. Back to Health Tools link (/health)
 *   1. Main Result Panel (calculator badge, title, primary value, status pill,
 *      concise caption, and essential supporting info)
 *   2. What This Means (concise explanation card)
 *   3. What Next? (Share Your Result, View History, Get AI Insight)
 *   4. Keep AfriWidget Free & Independent (compact contribution card)
 *
 * Constraints:
 * - Vanilla HTML/CSS/JS only (Zero Tailwind, Zero Frameworks, Zero Emojis)
 * - Scoped styles (.afri-hr-*) preserving page inputs, validation, formulas & SEO
 */
(function () {
  'use strict';

  var STYLES_ID = 'afriwidget-health-results-styles';

  var ICONS = {
    back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>',
    chevron: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>',
    info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="7.5" r="1.45" fill="#0A1128"/><path d="M12 11.2v5.8" stroke="#0A1128" stroke-width="2.6" stroke-linecap="round"/></svg>',
    share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="2.6" fill="#0A1128"/><circle cx="6" cy="12" r="2.6" fill="#0A1128"/><circle cx="18" cy="19" r="2.6" fill="#0A1128"/><line x1="8.3" y1="13.3" x2="15.7" y2="17.7"/><line x1="15.7" y1="6.3" x2="8.3" y2="10.7"/></svg>',
    history: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    ai: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10.5 3.5L12.3 8.2L17 10L12.3 11.8L10.5 16.5L8.7 11.8L4 10L8.7 8.2L10.5 3.5Z" fill="#FFD500" stroke="#0A1128" stroke-width="1.6" stroke-linejoin="round"/><path d="M18.2 14.2L19 16.4L21.2 17.2L19 18L18.2 20.2L17.4 18L15.2 17.2L17.4 16.4L18.2 14.2Z" fill="#FFD500" stroke="#0A1128" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    heart: '<svg width="34" height="34" viewBox="0 0 24 24" fill="#FFD500" stroke="#0A1128" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
    randomConnect: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
    publicRoom: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    createRoom: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
    // Supporting metric icons
    height: '<svg width="22" height="22" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><circle cx="12" cy="6.5" r="3.2"/><path d="M5.5 20.5c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6H5.5z"/></svg>',
    weight: '<svg width="22" height="22" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="4"/><rect x="8.5" y="7" width="7" height="3.8" rx="1.8" fill="#F1F5F9"/><circle cx="12" cy="8.9" r="0.9" fill="#0A1128"/></svg>',
    flame: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c1.5 3.2 5 4.8 5 9a5 5 0 1 1-10 0c0-2.1.9-3.9 2.2-5.2.3 1.4 1.3 2.2 2.3 2.2-.2-2 .1-4 .5-6z" fill="#0A1128"/></svg>',
    target: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.5" fill="#0A1128"/></svg>',
    droplet: '<svg width="22" height="22" viewBox="0 0 24 24" fill="#0A1128" aria-hidden="true"><path d="M12 2.8C12 2.8 6 10.1 6 14.5a6 6 0 0 0 12 0C18 10.1 12 2.8 12 2.8z"/></svg>',
    clock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><polyline points="12 7.5 12 12 15 14"/></svg>',
    calendar: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><line x1="8" y1="3" x2="8" y2="6.5"/><line x1="16" y1="3" x2="16" y2="6.5"/><line x1="3.5" y1="9.5" x2="20.5" y2="9.5"/></svg>',
    activity: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 20 9 4 6 12 2 12"/></svg>',
    ruler: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0A1128" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="10" rx="2"/><line x1="7.5" y1="7" x2="7.5" y2="11"/><line x1="12" y1="7" x2="12" y2="12.5"/><line x1="16.5" y1="7" x2="16.5" y2="11"/></svg>',
    payMarks:
      '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 20H4.5a.6.6 0 0 1-.6-.7L6.3 4.6a.8.8 0 0 1 .8-.7h5.8c2.9 0 4.6 1.4 4.1 4-.5 3-2.6 4.5-5.6 4.5H9.1l-1 6.9a.7.7 0 0 1-.9.7z" fill="#003087"/><path d="M18.6 8.3c-.4 2.7-2.4 4.3-5.4 4.3h-2.1l-.9 5.9a.5.5 0 0 0 .5.6h2.4a.7.7 0 0 0 .7-.6l.6-4.1h1.7c2.4 0 4-1.2 4.4-3.4.3-1.4-.2-2.3-1.9-2.7z" fill="#0079C1"/></svg>' +
      '<svg width="32" height="16" viewBox="0 0 48 24" aria-hidden="true"><rect width="48" height="24" rx="4" fill="#1A1F71"/><text x="24" y="16.2" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-size="11.5" font-weight="800" font-style="italic" letter-spacing="0.4">VISA</text></svg>' +
      '<svg width="26" height="16" viewBox="0 0 36 22" aria-hidden="true"><circle cx="13" cy="11" r="8.5" fill="#EB001B"/><circle cx="23" cy="11" r="8.5" fill="#F79E1B" fill-opacity="0.9"/></svg>' +
      '<span class="afri-hr-paypal-wordmark">PayPal</span>'
  };

  function injectStyles() {
    if (document.getElementById(STYLES_ID)) return;
    var style = document.createElement('style');
    style.id = STYLES_ID;
    style.textContent = `
      #results.results {
        scroll-margin-top: 5.25rem;
      }
      .afri-hr-section {
        font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        color: #0A1128;
        box-sizing: border-box;
      }
      .afri-hr-section *,
      .afri-hr-section *::before,
      .afri-hr-section *::after {
        box-sizing: border-box;
      }
      .afri-hr-back {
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
      .afri-hr-back:hover {
        color: #1E293B;
        text-decoration: underline;
        text-underline-offset: 3px;
      }

      /* 1. Main Result Panel */
      .afri-hr-main-card {
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 16px;
        padding: 1.375rem 1.25rem;
        box-shadow: 0 2px 12px rgba(15, 23, 42, 0.04);
      }
      @media (min-width: 640px) {
        .afri-hr-main-card {
          padding: 1.75rem 2rem;
        }
      }
      .afri-hr-main-grid {
        display: grid;
        grid-template-columns: 1fr;
        gap: 1.375rem;
      }
      @media (min-width: 680px) {
        .afri-hr-main-grid {
          grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
          gap: 0;
          align-items: center;
        }
      }
      .afri-hr-primary-col {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        min-width: 0;
      }
      @media (min-width: 680px) {
        .afri-hr-primary-col {
          padding-right: 2rem;
        }
      }
      .afri-hr-eyebrow-pill {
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
        margin-bottom: 0.875rem;
      }
      .afri-hr-title {
        font-size: 1.1875rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0;
        letter-spacing: -0.015em;
      }
      @media (min-width: 640px) {
        .afri-hr-title {
          font-size: 1.3125rem;
        }
      }
      .afri-hr-value {
        font-size: clamp(2.75rem, 8vw, 4.25rem);
        font-weight: 800;
        color: #0A1128;
        line-height: 1.05;
        letter-spacing: -0.03em;
        margin: 0.375rem 0 0.75rem;
        font-variant-numeric: tabular-nums;
        max-width: 100%;
        overflow-wrap: break-word;
      }
      .afri-hr-value.is-medium {
        font-size: clamp(2rem, 5.5vw, 3rem);
      }
      .afri-hr-value.is-compact {
        font-size: clamp(1.625rem, 4.4vw, 2.375rem);
        line-height: 1.14;
      }
      .afri-hr-status-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #FFD500;
        color: #0A1128;
        font-size: 1rem;
        font-weight: 700;
        line-height: 1.25;
        padding: 0.5625rem 1.875rem;
        border-radius: 9999px;
        min-width: min(100%, 220px);
        max-width: 100%;
        text-align: center;
      }
      .afri-hr-subnote {
        font-size: 0.9375rem;
        color: #334155;
        line-height: 1.45;
        margin: 0.875rem auto 0;
        max-width: 22rem;
      }
      .afri-hr-support-col {
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 1.25rem;
        border-top: 1px solid #E2E8F0;
        padding-top: 1.25rem;
        min-width: 0;
      }
      @media (min-width: 680px) {
        .afri-hr-support-col {
          border-top: none;
          border-left: 1px solid #E2E8F0;
          padding-top: 0.25rem;
          padding-bottom: 0.25rem;
          padding-left: 2rem;
          gap: 1.5rem;
        }
      }
      .afri-hr-support-item {
        display: flex;
        align-items: center;
        gap: 1rem;
        min-width: 0;
      }
      .afri-hr-support-icon {
        width: 48px;
        height: 48px;
        border-radius: 50%;
        background: #F1F5F9;
        color: #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .afri-hr-support-meta {
        min-width: 0;
        flex: 1;
      }
      .afri-hr-support-label {
        display: block;
        font-size: 0.9375rem;
        font-weight: 500;
        color: #475569;
        line-height: 1.3;
        margin-bottom: 0.125rem;
      }
      .afri-hr-support-val {
        display: block;
        font-size: clamp(1.125rem, 2.8vw, 1.375rem);
        font-weight: 800;
        color: #0A1128;
        line-height: 1.22;
        font-variant-numeric: tabular-nums;
        overflow-wrap: break-word;
      }

      /* 2. What This Means */
      .afri-hr-means-card {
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
        .afri-hr-means-card {
          padding: 1.25rem 1.5rem;
        }
      }
      .afri-hr-means-icon {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: #FFD500;
        border: 2px solid #0A1128;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        margin-top: 0.1rem;
      }
      .afri-hr-means-body {
        min-width: 0;
        flex: 1;
      }
      .afri-hr-means-title {
        font-size: 1.0625rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0 0 0.25rem;
      }
      .afri-hr-means-text {
        font-size: 0.9375rem;
        color: #1E293B;
        line-height: 1.55;
        margin: 0;
      }

      /* 3. What Next? */
      .afri-hr-next-section {
        margin-top: 1.375rem;
      }
      .afri-hr-next-head {
        display: flex;
        align-items: center;
        gap: 0.625rem;
        margin-bottom: 0.875rem;
      }
      .afri-hr-next-bar {
        width: 5px;
        height: 24px;
        border-radius: 3px;
        background: #FFD500;
        flex-shrink: 0;
      }
      .afri-hr-next-title {
        font-size: 1.3125rem;
        font-weight: 800;
        color: #0A1128;
        letter-spacing: -0.02em;
        margin: 0;
        line-height: 1.2;
      }
      .afri-hr-next-list {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .afri-hr-action-row {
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
      .afri-hr-action-row:hover {
        border-color: #CBD5E1;
        background-color: #F8FAFC;
        box-shadow: 0 3px 10px rgba(15, 23, 42, 0.05);
      }
      .afri-hr-action-row:focus-visible {
        outline: 2px solid #0A1128;
        outline-offset: 2px;
      }
      .afri-hr-action-row:disabled {
        opacity: 0.78;
        cursor: wait;
      }
      .afri-hr-action-left {
        display: flex;
        align-items: center;
        gap: 0.9375rem;
        min-width: 0;
        flex: 1;
      }
      .afri-hr-action-icon {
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
      .afri-hr-action-icon.is-ai {
        background: #FEF9C3;
      }
      .afri-hr-action-icon.is-ai svg.spinner {
        animation: afriHrPulse 1s ease-in-out infinite;
      }
      @keyframes afriHrPulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.1); opacity: 0.65; }
      }
      .afri-hr-action-text {
        min-width: 0;
        flex: 1;
      }
      .afri-hr-action-title {
        display: block;
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
      }
      .afri-hr-action-sub {
        display: block;
        font-size: 0.875rem;
        font-weight: 400;
        color: #475569;
        line-height: 1.4;
        margin-top: 0.125rem;
      }
      .afri-hr-action-chevron {
        color: #0A1128;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .afri-hr-disc-links {
        display: grid;
        grid-template-columns: 1fr;
        gap: 0.5rem;
        margin-top: 0.75rem;
      }
      @media (min-width: 640px) {
        .afri-hr-disc-links {
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 0.625rem;
        }
      }
      .afri-hr-disc-link {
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
      .afri-hr-disc-link:hover {
        border-color: #EAB308;
        background-color: #FFFEF5;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
      }
      .afri-hr-disc-link:focus-visible {
        outline: 2px solid #0A1128;
        outline-offset: 2px;
      }
      .afri-hr-disc-left {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        min-width: 0;
      }
      .afri-hr-disc-icon {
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
      .afri-hr-disc-label {
        font-size: 0.84375rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.25;
      }
      .afri-hr-disc-chevron {
        color: #64748B;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        transition: transform 0.15s ease, color 0.15s ease;
      }
      .afri-hr-disc-link:hover .afri-hr-disc-chevron {
        color: #0A1128;
        transform: translateX(2px);
      }
      .afri-hr-ai-wrap {
        width: 100%;
      }
      #results .afri-hr-ai-output.ai-output {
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
      #results .afri-hr-ai-output.ai-output.visible {
        display: block;
      }
      #results .afri-hr-ai-output.ai-output.error {
        background: #FFFBEB !important;
        border-color: #FDE047 !important;
      }
      #results .afri-hr-ai-output.ai-output p {
        margin: 0 0 0.5rem 0;
      }
      #results .afri-hr-ai-output.ai-output p:last-child {
        margin-bottom: 0;
      }

      /* 4. Keep AfriWidget Free & Independent */
      .afri-hr-donate-card {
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
        .afri-hr-donate-card {
          flex-direction: row;
          align-items: center;
          justify-content: space-between;
          padding: 1.25rem 1.5rem;
          gap: 1.25rem;
        }
      }
      .afri-hr-donate-left {
        display: flex;
        align-items: center;
        gap: 0.9375rem;
        min-width: 0;
        flex: 1;
      }
      .afri-hr-donate-heart {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .afri-hr-donate-title {
        font-size: 1rem;
        font-weight: 700;
        color: #0A1128;
        line-height: 1.3;
        margin: 0 0 0.2rem;
      }
      .afri-hr-donate-sub {
        font-size: 0.875rem;
        color: #334155;
        line-height: 1.45;
        margin: 0;
      }
      .afri-hr-donate-card .afri-hr-donate-form {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.45rem;
        margin: 0;
        padding: 0;
        flex-shrink: 0;
      }
      @media (min-width: 640px) {
        .afri-hr-donate-card .afri-hr-donate-form {
          align-items: center;
        }
      }
      .afri-hr-donate-card .afri-hr-donate-btn {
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
      .afri-hr-donate-card .afri-hr-donate-btn:hover {
        background: #FACC15;
      }
      .afri-hr-donate-card .afri-hr-donate-btn:active {
        transform: scale(0.98);
      }
      .afri-hr-pay-marks {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        flex-wrap: wrap;
      }
      .afri-hr-paypal-wordmark {
        font-size: 0.8125rem;
        font-weight: 800;
        font-style: italic;
        color: #003087;
        letter-spacing: -0.02em;
        line-height: 1;
      }
      @media print {
        .afri-hr-next-section,
        .afri-hr-donate-card,
        .afri-hr-back {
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

  function ensureScaffold(container) {
    if (!container) return null;
    injectStyles();

    var existing = container.querySelector('.afri-hr-section');
    if (existing) return existing;

    container.innerHTML =
      '<div class="afri-hr-section">' +
        '<a href="/health" class="afri-hr-back">' + ICONS.back + '<span>Back to Health Tools</span></a>' +
        '<div class="afri-hr-main-card">' +
          '<div class="afri-hr-main-grid">' +
            '<div class="afri-hr-primary-col">' +
              '<span class="afri-hr-eyebrow-pill" data-hr-badge>Result</span>' +
              '<h2 class="afri-hr-title" data-hr-title>Your Result</h2>' +
              '<div class="afri-hr-value" data-hr-value>—</div>' +
              '<div class="afri-hr-status-pill" data-hr-status>—</div>' +
              '<p class="afri-hr-subnote" data-hr-subnote></p>' +
            '</div>' +
            '<div class="afri-hr-support-col" data-hr-support></div>' +
          '</div>' +
        '</div>' +
        '<div class="afri-hr-means-card">' +
          '<div class="afri-hr-means-icon">' + ICONS.info + '</div>' +
          '<div class="afri-hr-means-body">' +
            '<h3 class="afri-hr-means-title">What This Means</h3>' +
            '<p class="afri-hr-means-text" id="interpretation" data-hr-means>—</p>' +
          '</div>' +
        '</div>' +
        '<div class="afri-hr-next-section">' +
          '<div class="afri-hr-next-head">' +
            '<span class="afri-hr-next-bar" aria-hidden="true"></span>' +
            '<h3 class="afri-hr-next-title">What Next?</h3>' +
          '</div>' +
          '<div class="afri-hr-next-list">' +
            '<button type="button" class="afri-hr-action-row" id="afriHrShareBtn">' +
              '<span class="afri-hr-action-left">' +
                '<span class="afri-hr-action-icon">' + ICONS.share + '</span>' +
                '<span class="afri-hr-action-text">' +
                  '<span class="afri-hr-action-title">Share Your Result</span>' +
                  '<span class="afri-hr-action-sub">Share this result with others.</span>' +
                '</span>' +
              '</span>' +
              '<span class="afri-hr-action-chevron">' + ICONS.chevron + '</span>' +
            '</button>' +
            '<button type="button" class="afri-hr-action-row" id="afriHrHistoryBtn">' +
              '<span class="afri-hr-action-left">' +
                '<span class="afri-hr-action-icon">' + ICONS.history + '</span>' +
                '<span class="afri-hr-action-text">' +
                  '<span class="afri-hr-action-title">View History</span>' +
                  '<span class="afri-hr-action-sub">Check your past results.</span>' +
                '</span>' +
              '</span>' +
              '<span class="afri-hr-action-chevron">' + ICONS.chevron + '</span>' +
            '</button>' +
            '<div class="afri-hr-ai-wrap">' +
              '<button type="button" class="afri-hr-action-row" id="aiBtn">' +
                '<span class="afri-hr-action-left">' +
                  '<span class="afri-hr-action-icon is-ai">' + ICONS.ai + '</span>' +
                  '<span class="afri-hr-action-text">' +
                    '<span class="afri-hr-action-title">Get AI Insight</span>' +
                    '<span class="afri-hr-action-sub" id="aiBtnText">Get simple insights and tips.</span>' +
                  '</span>' +
                '</span>' +
                '<span class="afri-hr-action-chevron">' + ICONS.chevron + '</span>' +
              '</button>' +
              '<div id="aiOutput" class="ai-output afri-hr-ai-output" aria-live="polite"></div>' +
            '</div>' +
          '</div>' +
          '<nav class="afri-hr-disc-links" aria-label="Community Discussions">' +
            '<a href="/discussion/random-connect/" class="afri-hr-disc-link">' +
              '<span class="afri-hr-disc-left">' +
                '<span class="afri-hr-disc-icon">' + ICONS.randomConnect + '</span>' +
                '<span class="afri-hr-disc-label">Try Random Connect</span>' +
              '</span>' +
              '<span class="afri-hr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
            '<a href="/discussion/public-room/" class="afri-hr-disc-link">' +
              '<span class="afri-hr-disc-left">' +
                '<span class="afri-hr-disc-icon">' + ICONS.publicRoom + '</span>' +
                '<span class="afri-hr-disc-label">Join Public Room</span>' +
              '</span>' +
              '<span class="afri-hr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
            '<a href="/discussion/rooms/" class="afri-hr-disc-link">' +
              '<span class="afri-hr-disc-left">' +
                '<span class="afri-hr-disc-icon">' + ICONS.createRoom + '</span>' +
                '<span class="afri-hr-disc-label">Create Room</span>' +
              '</span>' +
              '<span class="afri-hr-disc-chevron">' + ICONS.chevron + '</span>' +
            '</a>' +
          '</nav>' +
        '</div>' +
        '<section class="afri-hr-donate-card" aria-label="Support AfriWidget">' +
          '<div class="afri-hr-donate-left">' +
            '<span class="afri-hr-donate-heart">' + ICONS.heart + '</span>' +
            '<div>' +
              '<h3 class="afri-hr-donate-title">Keep AfriWidget Free &amp; Independent</h3>' +
              '<p class="afri-hr-donate-sub">Your support helps us maintain and improve our tools.</p>' +
            '</div>' +
          '</div>' +
          '<form action="https://www.paypal.com/ncp/payment/VXH3B6743NDVE" method="post" target="_blank" class="afri-paypal-form afri-hr-donate-form">' +
            '<button type="submit" class="afri-hr-donate-btn pp-VXH3B6743NDVE">Donate / Contribute</button>' +
            '<div class="afri-hr-pay-marks">' + ICONS.payMarks + '</div>' +
          '</form>' +
        '</section>' +
      '</div>';

    var shareBtn = container.querySelector('#afriHrShareBtn');
    if (shareBtn) {
      shareBtn.addEventListener('click', function () {
        if (typeof window.afriOpenShareResult === 'function') {
          window.afriOpenShareResult();
        } else if (navigator.share) {
          navigator.share({ title: document.title, url: window.location.href }).catch(function () {});
        }
      });
    }

    var historyBtn = container.querySelector('#afriHrHistoryBtn');
    if (historyBtn) {
      historyBtn.addEventListener('click', function () {
        if (typeof window.afriOpenHealthHistory === 'function') {
          window.afriOpenHealthHistory();
        }
      });
    }

    return container.querySelector('.afri-hr-section');
  }

  function render(containerOrId, config) {
    var container = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : (containerOrId || document.getElementById('results'));

    if (!container || !config) return;

    var root = ensureScaffold(container);
    if (!root) return;

    container.classList.add('visible');
    container.removeAttribute('hidden');
    if (container.style && container.style.display === 'none') {
      container.style.display = '';
    }

    var badgeEl = root.querySelector('[data-hr-badge]');
    var titleEl = root.querySelector('[data-hr-title]');
    var valEl = root.querySelector('[data-hr-value]');
    var statusEl = root.querySelector('[data-hr-status]');
    var subEl = root.querySelector('[data-hr-subnote]');
    var supportEl = root.querySelector('[data-hr-support]');
    var meansEl = root.querySelector('[data-hr-means]');

    if (badgeEl) badgeEl.textContent = config.badge || 'Result';
    if (titleEl) titleEl.textContent = config.title || 'Your Result';

    var primaryStr = String(config.primaryValue == null ? '—' : config.primaryValue);
    if (valEl) {
      valEl.textContent = primaryStr;
      valEl.classList.remove('is-medium', 'is-compact');
      if (primaryStr.length > 10) {
        valEl.classList.add('is-compact');
      } else if (primaryStr.length > 6) {
        valEl.classList.add('is-medium');
      }
      if (config.primaryValueId) {
        valEl.id = config.primaryValueId;
      }
    }

    if (statusEl) {
      statusEl.textContent = config.status || '';
      statusEl.style.display = config.status ? '' : 'none';
      if (config.statusId) {
        statusEl.id = config.statusId;
      }
    }

    if (subEl) {
      subEl.textContent = config.subnote || '';
      subEl.style.display = config.subnote ? '' : 'none';
    }

    if (supportEl) {
      var items = Array.isArray(config.supporting) ? config.supporting.slice(0, 3) : [];
      supportEl.innerHTML = items.map(function (item) {
        var iconSvg = ICONS[item.icon] || ICONS.activity;
        var valIdAttr = item.id ? ' id="' + escapeHtml(item.id) + '"' : '';
        return (
          '<div class="afri-hr-support-item">' +
            '<span class="afri-hr-support-icon">' + iconSvg + '</span>' +
            '<div class="afri-hr-support-meta">' +
              '<span class="afri-hr-support-label">' + escapeHtml(item.label || '') + '</span>' +
              '<span class="afri-hr-support-val"' + valIdAttr + '>' + escapeHtml(item.value || '—') + '</span>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    if (meansEl) {
      meansEl.textContent = config.whatThisMeans || '—';
    }

    if (config.history) {
      window.__afriHealthCurrent = {
        slug: config.slug || '',
        history: config.history
      };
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
    window.__afriHealthCurrent = null;
  }

  function autoInit() {
    injectStyles();
    var res = document.getElementById('results');
    if (res && res.getAttribute('data-afri-health-results') !== null) {
      ensureScaffold(res);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  window.AfriHealthResults = {
    scaffold: ensureScaffold,
    render: render,
    resetAi: resetAi,
    clear: clear
  };
})();
