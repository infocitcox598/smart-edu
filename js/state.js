/**
 * Smart Edu — Centralized Application State
 */

import { getPreferences, setPreference, applyThemeAndLang } from './core/storage.js';

const listeners = new Set();

const state = {
  ready: false,
  prefs: getPreferences(),
  institution: null,
  currentYear: null,
  route: 'dashboard',
  showHome: true,
  onboardingMode: 'welcome', // 'welcome' | 'wizard'
  sidebarOpen: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  pwaDeferredPrompt: null,
  isInstalled: false,
  isIOS: false,
  swRegistration: null,
  swUpdateReady: false,
  swCached: false,
};

export function getState() {
  return state;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setState(patch) {
  Object.assign(state, patch);
  for (const listener of listeners) {
    listener(state);
  }
}

export function updatePreference(key, value) {
  setPreference(key, value);
  const nextPrefs = { ...state.prefs, [key]: value };
  applyThemeAndLang(nextPrefs.theme, nextPrefs.language);
  setState({ prefs: nextPrefs });
}

export function formatPrefs(currentState = state) {
  return {
    dateFormat: currentState.prefs.dateFormat,
    numberFormat: currentState.prefs.numberFormat,
  };
}
