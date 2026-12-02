const obsidian = require('obsidian');

function currentLocale() {
  try {
    if (typeof obsidian.getLanguage === 'function') return obsidian.getLanguage() || 'en';
  } catch { /* Ignore missing getLanguage in non-Obsidian runtimes. */ }
  if (typeof window !== 'undefined' && typeof window.moment?.locale === 'function') {
    return window.moment.locale() || 'en';
  }
  if (typeof document !== 'undefined') return document.documentElement?.lang || 'en';
  return 'en';
}

function isZh() {
  return /^zh/i.test(String(currentLocale() || 'en'));
}

/** Return localized string based on Obsidian language setting (English fallback). */
function t(zh, en) {
  return isZh() ? zh : en;
}

module.exports = { currentLocale, isZh, t };
