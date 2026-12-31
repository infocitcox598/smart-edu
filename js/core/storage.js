/**
 * Smart Edu — Local Preferences & Browser Storage Estimate
 * IMPORTANT: localStorage is used strictly for small non-sensitive UI preferences.
 * Academic and institutional records are stored exclusively in IndexedDB.
 */

const KEYS = {
  theme: 'smartedu_ui_theme',
  language: 'smartedu_ui_lang',
  dateFormat: 'smartedu_ui_date_format',
  numberFormat: 'smartedu_ui_number_format',
  instDisplay: 'smartedu_ui_inst_display',
  noMarkLabel: 'smartedu_ui_no_mark_label',
};

const DEFAULTS = {
  theme: 'light',
  language: 'en',
  dateFormat: 'DD/MM/YYYY',
  numberFormat: 'en',
  instDisplay: 'auto',
  noMarkLabel: '',
};

function readPref(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value !== null ? value : fallback;
  } catch {
    return fallback;
  }
}

function writePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors for non-essential UI prefs
  }
}

export function getPreferences() {
  const theme = readPref(KEYS.theme, DEFAULTS.theme);
  const language = readPref(KEYS.language, DEFAULTS.language);
  const dateFormat = readPref(KEYS.dateFormat, DEFAULTS.dateFormat);
  const numberFormat = readPref(KEYS.numberFormat, DEFAULTS.numberFormat);
  const instDisplay = readPref(KEYS.instDisplay, DEFAULTS.instDisplay);
  const noMarkLabel = readPref(KEYS.noMarkLabel, DEFAULTS.noMarkLabel);

  return {
    theme: theme === 'dark' ? 'dark' : 'light',
    language: language === 'bn' ? 'bn' : 'en',
    dateFormat: ['DD/MM/YYYY', 'YYYY-MM-DD', 'MMM DD, YYYY'].includes(dateFormat) ? dateFormat : DEFAULTS.dateFormat,
    numberFormat: numberFormat === 'bn' ? 'bn' : 'en',
    instDisplay: ['auto', 'bn', 'en'].includes(instDisplay) ? instDisplay : DEFAULTS.instDisplay,
    noMarkLabel: String(noMarkLabel ?? '').trim().slice(0, 24),
  };
}

/**
 * Returns the user-configured label to display when a subject mark is entered as "No" (exempt).
 */
export function getNoMarkDisplayLabel(prefs, lang = 'bn') {
  const custom = String(prefs?.noMarkLabel ?? '').trim();
  if (custom) return custom;
  return lang === 'bn' ? 'নাই' : 'N/A';
}

export function setPreference(name, value) {
  const key = KEYS[name];
  if (!key) return;
  writePref(key, String(value));
}

export function applyThemeAndLang(theme, language) {
  const safeTheme = theme === 'dark' ? 'dark' : 'light';
  const safeLang = language === 'bn' ? 'bn' : 'en';
  document.documentElement.setAttribute('data-theme', safeTheme);
  document.documentElement.classList.toggle('dark', safeTheme === 'dark');
  document.documentElement.setAttribute('lang', safeLang);

  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', safeTheme === 'dark' ? '#0E1729' : '#142B4F');
  }
}

/**
 * Estimates device storage quota and usage via the StorageManager API.
 */
export async function getStorageEstimate() {
  try {
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      const persisted = typeof navigator.storage.persisted === 'function'
        ? await navigator.storage.persisted()
        : null;
      return { supported: true, usage, quota, persisted };
    }
  } catch {
    // Fallback cleanly
  }
  return { supported: false, usage: 0, quota: 0, persisted: null };
}
