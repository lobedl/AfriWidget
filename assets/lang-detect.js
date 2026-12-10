/**
 * AfriWidget Client-Side Automatic Language Detection & Preference Engine
 *
 * - Detects preferred language strictly from navigator.languages / navigator.language (never IP/geolocation).
 * - Preserves manual dropdown selection in localStorage ('afriwidget_lang') with priority over browser settings.
 * - Routes unprefixed default pages to the matching localized equivalent when supported, defaulting to English.
 * - Never auto-redirects Googlebot or other search engine crawlers; keeps all language-prefixed URLs accessible.
 * - Prevents redirect loops and unnecessary reloads on active-language clicks.
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var STORAGE_KEY = 'afriwidget_lang';
  var SESSION_GUARD_KEY = 'afriwidget_lang_redirect_guard';
  var SUPPORTED_LANGS = ['en', 'de', 'fr', 'es', 'pt', 'sw', 'ar'];

  var MULTILINGUAL_GROUPS = [
    {
      id: 'document-converter',
      variants: {
        en: '/document-converter',
        fr: '/fr/document-converter',
        es: '/es/document-converter',
        pt: '/pt/document-converter'
      }
    },
    {
      id: 'germany-gpa-converter',
      variants: {
        en: '/germany-gpa-converter',
        de: '/de/germany-gpa-converter'
      }
    },
    {
      id: 'germany-abitur-grade-calculator',
      variants: {
        en: '/germany-abitur-grade-calculator',
        de: '/de/germany-abitur-grade-calculator'
      }
    },
    {
      id: 'kcse-grade-calculator',
      variants: {
        en: '/kcse-grade-calculator',
        sw: '/sw/kcse-grade-calculator'
      }
    },
    {
      id: 'discussion-random-connect',
      variants: {
        en: '/discussion/random-connect/',
        ar: '/ar/discussion/random-connect/'
      }
    }
  ];

  var CRAWLER_RE = /(googlebot|adsbot-google|mediapartners-google|apis-google|feedfetcher-google|google-inspectiontool|storebot-google|googleother|bingbot|bingpreview|msnbot|slurp|duckduckbot|baiduspider|yandexbot|yandeximages|sogou|exabot|applebot|facebookexternalhit|facebot|twitterbot|linkedinbot|pinterestbot|whatsapp|telegrambot|slackbot|discordbot|semrushbot|ahrefsbot|mj12bot|dotbot|petalbot|bytespider|gptbot|oai-searchbot|chatgpt-user|claudebot|anthropic-ai|perplexitybot|ccbot|screaming\s?frog|sitebulb|seobility|lighthouse|chrome-lighthouse|pagespeed|gtmetrix|ia_archiver|archive\.org_bot|(?:^|[\s\/\-_])(?:crawler|spider)(?:$|[\s\/\-_;)]))/i;

  function isCrawler(ua) {
    var agent = typeof ua === 'string' ? ua : ((typeof navigator !== 'undefined' && navigator.userAgent) || '');
    return CRAWLER_RE.test(agent);
  }

  function normalizeLangCode(raw) {
    if (!raw || typeof raw !== 'string') return '';
    var cleaned = raw.trim().toLowerCase().replace(/_/g, '-');
    if (!cleaned || cleaned === 'x-default') return '';
    var primary = cleaned.split('-')[0];
    return /^[a-z]{2,3}$/.test(primary) ? primary : '';
  }

  function isSupportedLang(code) {
    return SUPPORTED_LANGS.indexOf(code) !== -1;
  }

  function extractCanonicalPath(input) {
    if (!input) return '/';
    var path = String(input);
    try {
      if (/^https?:\/\//i.test(path)) {
        path = new URL(path).pathname;
      } else {
        path = path.split('?')[0].split('#')[0];
      }
    } catch (e) {
      path = path.split('?')[0].split('#')[0];
    }
    if (/\/index\.html$/i.test(path)) {
      path = path.slice(0, -10) || '/';
    } else if (/\.html$/i.test(path)) {
      path = path.slice(0, -5);
    }
    return path || '/';
  }

  function normalizePath(input) {
    var path = extractCanonicalPath(input);
    if (path.length > 1 && path.charAt(path.length - 1) === '/') {
      path = path.slice(0, -1);
    }
    if (path === '/index') return '/';
    return path || '/';
  }

  function getSavedLang() {
    try {
      var val = window.localStorage.getItem(STORAGE_KEY);
      var norm = normalizeLangCode(val);
      return isSupportedLang(norm) ? norm : null;
    } catch (e) {
      return null;
    }
  }

  function setSavedLang(code) {
    var norm = normalizeLangCode(code);
    if (!isSupportedLang(norm)) return false;
    try {
      window.localStorage.setItem(STORAGE_KEY, norm);
      return true;
    } catch (e) {
      return false;
    }
  }

  function getBrowserPreferredLangs() {
    var raw = [];
    try {
      if (typeof navigator !== 'undefined') {
        if (navigator.languages && typeof navigator.languages.length === 'number') {
          for (var i = 0; i < navigator.languages.length; i++) {
            raw.push(navigator.languages[i]);
          }
        }
        if (navigator.language) {
          raw.push(navigator.language);
        }
        if (navigator.userLanguage) {
          raw.push(navigator.userLanguage);
        }
      }
    } catch (e) {}

    var seen = {};
    var normalized = [];
    for (var j = 0; j < raw.length; j++) {
      var code = normalizeLangCode(raw[j]);
      if (code && !seen[code]) {
        seen[code] = true;
        normalized.push(code);
      }
    }
    return normalized;
  }

  function resolvePreferredSiteLang() {
    var saved = getSavedLang();
    if (saved) {
      return { lang: saved, source: 'storage' };
    }
    var browserLangs = getBrowserPreferredLangs();
    for (var i = 0; i < browserLangs.length; i++) {
      if (isSupportedLang(browserLangs[i])) {
        return { lang: browserLangs[i], source: 'navigator' };
      }
    }
    return { lang: 'en', source: 'default' };
  }

  function getHeadAlternates() {
    var alts = {};
    try {
      var links = document.querySelectorAll('head link[rel="alternate"][hreflang][href]');
      for (var i = 0; i < links.length; i++) {
        var code = normalizeLangCode(links[i].getAttribute('hreflang'));
        var href = links[i].getAttribute('href');
        if (code && isSupportedLang(code) && href) {
          alts[code] = extractCanonicalPath(href);
        }
      }
    } catch (e) {}
    return alts;
  }

  function findPageContext(pathname) {
    var currentPath = normalizePath(pathname || window.location.pathname);
    var docLang = normalizeLangCode(document.documentElement && document.documentElement.getAttribute('lang'));

    for (var i = 0; i < MULTILINGUAL_GROUPS.length; i++) {
      var group = MULTILINGUAL_GROUPS[i];
      var merged = {};
      var key;
      for (key in group.variants) {
        if (Object.prototype.hasOwnProperty.call(group.variants, key)) {
          merged[key] = extractCanonicalPath(group.variants[key]);
        }
      }
      var headAlts = getHeadAlternates();
      for (key in headAlts) {
        if (Object.prototype.hasOwnProperty.call(headAlts, key) && !merged[key]) {
          merged[key] = headAlts[key];
        }
      }
      for (key in merged) {
        if (Object.prototype.hasOwnProperty.call(merged, key) && normalizePath(merged[key]) === currentPath) {
          return {
            id: group.id,
            currentPath: currentPath,
            currentLang: key,
            variants: merged
          };
        }
      }
    }

    var dynamicAlts = getHeadAlternates();
    if (Object.keys(dynamicAlts).length > 1) {
      var detectedLang = docLang;
      for (var lang in dynamicAlts) {
        if (Object.prototype.hasOwnProperty.call(dynamicAlts, lang) && normalizePath(dynamicAlts[lang]) === currentPath) {
          detectedLang = lang;
          break;
        }
      }
      if (detectedLang && dynamicAlts[detectedLang]) {
        return {
          id: 'dynamic',
          currentPath: currentPath,
          currentLang: detectedLang,
          variants: dynamicAlts
        };
      }
    }

    return null;
  }

  function resolveEquivalentTarget(variants, preferredLang) {
    if (preferredLang && variants[preferredLang]) {
      return { lang: preferredLang, url: variants[preferredLang] };
    }
    return { lang: 'en', url: variants.en || '/' };
  }

  function shouldBlockLoop(fromPath, toPath) {
    try {
      var raw = window.sessionStorage.getItem(SESSION_GUARD_KEY);
      if (!raw) return false;
      var data = JSON.parse(raw);
      if (!data || !data.ts) return false;
      if (Date.now() - data.ts < 2500 && normalizePath(data.from) === normalizePath(fromPath) && normalizePath(data.to) === normalizePath(toPath)) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function markRedirectGuard(fromPath, toPath) {
    try {
      window.sessionStorage.setItem(
        SESSION_GUARD_KEY,
        JSON.stringify({ from: fromPath, to: toPath, ts: Date.now() })
      );
    } catch (e) {}
  }

  function maybeAutoRedirect() {
    if (isCrawler()) return null;

    var ctx = findPageContext(window.location.pathname);
    if (!ctx) return null;

    // Keep every language-prefixed URL directly and independently accessible
    if (ctx.currentLang !== 'en') return null;

    var preferred = resolvePreferredSiteLang();
    var target = resolveEquivalentTarget(ctx.variants, preferred.lang);

    if (target.lang === ctx.currentLang) return null;
    if (!target.url || normalizePath(target.url) === ctx.currentPath) return null;
    if (shouldBlockLoop(ctx.currentPath, target.url)) return null;

    markRedirectGuard(ctx.currentPath, target.url);
    var suffix = (window.location.search || '') + (window.location.hash || '');
    window.location.replace(target.url + suffix);
    return target.url + suffix;
  }

  function switchToLanguage(langCode) {
    var norm = normalizeLangCode(langCode);
    if (!isSupportedLang(norm)) norm = 'en';
    setSavedLang(norm);

    var ctx = findPageContext(window.location.pathname);
    if (!ctx) return false;

    var target = resolveEquivalentTarget(ctx.variants, norm);
    if (normalizePath(target.url) === ctx.currentPath) {
      return false;
    }
    var suffix = (window.location.search || '') + (window.location.hash || '');
    window.location.assign(target.url + suffix);
    return true;
  }

  function bindSwitcherPreferences() {
    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      var item = target.closest('.lang-switch .lang-dropdown-item');
      if (!item) return;

      var langAttr = item.getAttribute('hreflang') || item.getAttribute('lang');
      var chosen = normalizeLangCode(langAttr);
      var href = item.getAttribute('href') || '';
      var targetPath = normalizePath(href);
      var currentPath = normalizePath(window.location.pathname);

      if (!chosen && href) {
        var ctx = findPageContext(currentPath);
        if (ctx) {
          for (var k in ctx.variants) {
            if (Object.prototype.hasOwnProperty.call(ctx.variants, k) && normalizePath(ctx.variants[k]) === targetPath) {
              chosen = k;
              break;
            }
          }
        }
      }

      if (chosen) {
        setSavedLang(chosen);
      }

      if (targetPath && targetPath === currentPath) {
        e.preventDefault();
        var langNav = item.closest('.lang-switch');
        if (langNav) {
          langNav.classList.remove('open');
          var trigger = langNav.querySelector('.lang-switch-trigger');
          if (trigger) trigger.setAttribute('aria-expanded', 'false');
        }
      }
    });
  }

  maybeAutoRedirect();
  bindSwitcherPreferences();

  window.AfriWidgetLang = {
    STORAGE_KEY: STORAGE_KEY,
    SUPPORTED_LANGS: SUPPORTED_LANGS.slice(),
    MULTILINGUAL_GROUPS: MULTILINGUAL_GROUPS,
    isCrawler: isCrawler,
    normalizeLangCode: normalizeLangCode,
    getBrowserPreferredLangs: getBrowserPreferredLangs,
    getSavedLang: getSavedLang,
    setSavedLang: setSavedLang,
    resolvePreferredSiteLang: resolvePreferredSiteLang,
    findPageContext: findPageContext,
    resolveEquivalentTarget: resolveEquivalentTarget,
    switchToLanguage: switchToLanguage
  };
})();
