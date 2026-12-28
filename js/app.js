/**
 * Smart Edu — Main Application Entry Point
 * Phase 01: Foundation, PWA, IndexedDB & Bilingual SaaS Shell
 */

import { db } from './core/database.js';
import { APP_VERSION, DB_NAME, DB_VERSION } from './core/db-schema.js';
import { applyThemeAndLang } from './core/storage.js';
import { escapeHtml, isSafeImageDataUrl } from './core/security.js';
import { t, getInstitutionDisplayName } from './core/i18n.js';
import { icon, showToast, openModal, confirmDialog } from './core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from './core/activity.js';
import { getState, setState, subscribe, updatePreference } from './state.js';
import { ROUTES, startRouter, navigate, getRouteFromHash } from './router.js';
import { getPrimaryInstitution, getCurrentAcademicYear } from './modules/institution/institution-service.js';
import { renderWelcomeScreen, renderSetupWizard } from './modules/institution/welcome-ui.js';
import { renderInstitutionModule } from './modules/institution/institution-ui.js';
import { renderDashboardModule } from './modules/dashboard/dashboard-ui.js';
import { renderBackupModule } from './modules/backup/backup-ui.js';
import { renderSettingsModule } from './modules/settings/settings-ui.js';
import { renderMeritRankSettingsModule } from './modules/settings/merit-rank-ui.js';
import { renderLicenseModule } from './license/license-ui.js';
import { renderAcademicModule } from './modules/academic/index.js';
import { renderStudentsModule } from './modules/students/index.js';
import { renderSubjectsModule } from './modules/subjects/index.js';
import { renderExamsModule } from './modules/exams/index.js';
import { renderMarksModule } from './modules/marks/index.js';
import { renderResultsModule } from './modules/results/index.js';
import { renderReportsModule } from './modules/reports/index.js';
import { renderDocumentsModule } from './modules/documents/index.js';

const appRoot = document.getElementById('app');
let settingsMenuOpen = false;
let lastRenderedShellKey = '';
let exitModalOpen = false;
let returningToHome = false;
let backGuardBound = false;
let historyStep = 0;

const ROUTE_RENDERERS = {
  dashboard: renderDashboardModule,
  institution: renderInstitutionModule,
  academic: renderAcademicModule,
  students: renderStudentsModule,
  subjects: renderSubjectsModule,
  exams: renderExamsModule,
  marks: renderMarksModule,
  results: renderResultsModule,
  reports: renderReportsModule,
  documents: renderDocumentsModule,
  backup: renderBackupModule,
  settings: renderSettingsModule,
  'merit-ranking': renderMeritRankSettingsModule,
  license: renderLicenseModule,
};

function renderSidebarNav(routeId, lang) {
  const groups = [
    { id: 'main', label: t('navGroupMain', lang) },
    { id: 'academic', label: t('navGroupAcademic', lang) },
    { id: 'system', label: t('navGroupSystem', lang) },
  ];

  return groups.map((group) => {
    const items = ROUTES.filter((r) => r.group === group.id);
    return `
      <div>
        <div class="sidebar-group-label">${escapeHtml(group.label)}</div>
        <div class="sidebar-group-items">
          ${items.map((item) => `
            <a
              href="#${item.id}"
              class="nav-item ${routeId === item.id ? 'is-active' : ''}"
              data-route="${item.id}"
              ${routeId === item.id ? 'aria-current="page"' : ''}
            >
              <span class="nav-icon">${icon(item.icon, 'icon-svg')}</span>
              <span class="nav-label">${escapeHtml(t(item.labelKey, lang))}</span>
              ${!item.ready ? `<span class="nav-soon">${escapeHtml(t('soonShort', lang))}</span>` : ''}
            </a>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function renderMobileBottomNav(routeId, lang) {
  const primaryTabs = [
    { id: 'dashboard', label: t('navDashboard', lang), iconName: 'dashboard' },
    { id: 'institution', label: t('navInstitution', lang), iconName: 'building' },
    { id: 'backup', label: t('navBackup', lang), iconName: 'database' },
    { id: 'settings', label: t('navSettings', lang), iconName: 'settings' },
  ];

  return `
    <nav class="mobile-bottom-nav no-print" aria-label="Primary mobile navigation">
      ${primaryTabs.map((tab) => `
        <a href="#${tab.id}" class="bottom-nav-btn ${routeId === tab.id ? 'is-active' : ''}" data-route="${tab.id}">
          ${icon(tab.iconName, 'icon-svg')}
          <span>${escapeHtml(tab.label)}</span>
        </a>
      `).join('')}
      <button type="button" class="bottom-nav-btn" id="bottom-more-btn">
        ${icon('menu', 'icon-svg')}
        <span>${escapeHtml(t('more', lang))}</span>
      </button>
    </nav>
  `;
}

function renderAppShell(state) {
  const { prefs, institution, currentYear, route, sidebarOpen, isOnline, swUpdateReady, swCached, isInstalled, isIOS, pwaDeferredPrompt } = state;
  const lang = prefs.language;
  const instName = getInstitutionDisplayName(institution, lang, prefs.instDisplay);
  const logoSrc = isSafeImageDataUrl(institution?.logoDataUrl)
    ? institution.logoDataUrl
    : './assets/icons/icon-96.png';

  const shellKey = [
    Boolean(institution),
    prefs.language,
    prefs.theme,
    prefs.dateFormat,
    prefs.numberFormat,
    prefs.instDisplay,
    institution?.updatedAt || '',
    currentYear?.name || '',
    route,
    isOnline,
    swUpdateReady,
    swCached,
    isInstalled,
    Boolean(pwaDeferredPrompt),
  ].join('|');

  if (shellKey !== lastRenderedShellKey) {
    lastRenderedShellKey = shellKey;
    appRoot.innerHTML = `
      <div class="app-shell">
        <div class="sidebar-backdrop ${sidebarOpen ? 'is-open' : ''}" id="sidebar-backdrop"></div>

        <aside class="sidebar ${sidebarOpen ? 'is-open' : ''}" id="app-sidebar" aria-label="Main sidebar navigation">
          <div class="sidebar-brand">
            <div class="sidebar-brand-mark">
              <img src="./assets/icons/icon-96.png" alt="Smart Edu" width="34" height="34" />
            </div>
            <div class="sidebar-brand-text">
              <div class="sidebar-brand-name">${escapeHtml(t('appName', lang))}</div>
              <div class="sidebar-brand-tag">${escapeHtml(t('tagline', lang))}</div>
            </div>
            <button type="button" class="sidebar-close-btn" id="sidebar-close-btn" aria-label="${escapeHtml(t('close', lang))}">
              ${icon('x', 'icon-svg')}
            </button>
          </div>

          <nav class="sidebar-nav">
            ${renderSidebarNav(route === 'merit-ranking' ? 'settings' : route, lang)}
          </nav>

          <div class="sidebar-footer">
            <div class="sidebar-footer-row">
              <span>${escapeHtml(DB_NAME)} v${DB_VERSION}</span>
              <span class="font-mono">v${escapeHtml(APP_VERSION)}</span>
            </div>
            <div>${escapeHtml(swCached ? t('offlineReady', lang) : t('phaseLabel', lang))}</div>
          </div>
        </aside>

        <div class="main-area">
          ${!isOnline ? `
            <div class="system-banner is-offline no-print" role="status">
              <span class="system-banner-text">${icon('wifiOff', 'icon-sm')}${escapeHtml(t('offlineMode', lang))}</span>
            </div>
          ` : ''}

          ${swUpdateReady ? `
            <div class="system-banner is-update no-print" role="status">
              <span class="system-banner-text">${icon('refresh', 'icon-sm')}${escapeHtml(t('updateAvailable', lang))}</span>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-apply-update">${escapeHtml(t('reloadUpdate', lang))}</button>
            </div>
          ` : ''}

          <header class="topbar no-print">
            <div class="topbar-left">
              <button type="button" class="menu-toggle-btn" id="menu-toggle-btn" aria-label="Open navigation menu" aria-expanded="${sidebarOpen}">
                ${icon('menu', 'icon-svg')}
              </button>

              <div class="topbar-institution">
                <img src="${logoSrc}" alt="${escapeHtml(instName)}" class="topbar-inst-logo" width="34" height="34" />
                <div class="topbar-inst-meta">
                  <div class="topbar-inst-name">${escapeHtml(instName)}</div>
                  <div class="topbar-inst-sub">
                    ${currentYear?.name ? `${escapeHtml(t('fieldAcademicYear', lang))}: ${escapeHtml(currentYear.name)}` : escapeHtml(t('tagline', lang))}
                  </div>
                </div>
              </div>
            </div>

            <div class="topbar-right">
              <span class="topbar-status-text">${escapeHtml(isOnline ? (swCached ? t('offlineReady', lang) : 'Local Storage') : 'Offline')}</span>

              ${!isInstalled && pwaDeferredPrompt ? `
                <button type="button" class="btn btn-secondary btn-sm btn-hide-mobile" id="topbar-install-btn">
                  ${icon('download', 'icon-sm')}
                  ${escapeHtml(t('installApp', lang))}
                </button>
              ` : ''}

              ${!isInstalled && !pwaDeferredPrompt && isIOS ? `
                <button type="button" class="btn btn-outline btn-sm btn-hide-mobile" id="topbar-ios-btn">
                  ${icon('smartphone', 'icon-sm')}
                  ${escapeHtml(t('installIOS', lang))}
                </button>
              ` : ''}

              <button type="button" class="btn btn-ghost btn-icon" id="topbar-theme-btn" aria-label="Toggle color theme" title="${escapeHtml(prefs.theme === 'dark' ? t('lightMode', lang) : t('darkMode', lang))}">
                ${icon(prefs.theme === 'dark' ? 'sun' : 'moon', 'icon-sm')}
              </button>

              <div class="menu-wrap">
                <button type="button" class="btn btn-outline btn-icon" id="topbar-settings-btn" aria-haspopup="menu" aria-expanded="${settingsMenuOpen}" aria-label="${escapeHtml(t('navSettings', lang))}">
                  ${icon('settings', 'icon-sm')}
                </button>
                <div class="dropdown-menu" id="topbar-dropdown" ${settingsMenuOpen ? '' : 'hidden'} role="menu">
                  <button type="button" class="dropdown-item" data-menu-nav="institution" role="menuitem">
                    ${icon('building', 'icon-sm')} ${escapeHtml(t('navInstitution', lang))}
                  </button>
                  <button type="button" class="dropdown-item" data-menu-nav="backup" role="menuitem">
                    ${icon('database', 'icon-sm')} ${escapeHtml(t('navBackup', lang))}
                  </button>
                  <button type="button" class="dropdown-item" data-menu-nav="settings" role="menuitem">
                    ${icon('settings', 'icon-sm')} ${escapeHtml(t('navSettings', lang))}
                  </button>
                  <button type="button" class="dropdown-item" data-go-home role="menuitem">
                    ${icon('arrowLeft', 'icon-sm')} ${escapeHtml(lang === 'bn' ? 'হোম পেইজ' : 'Home Page')}
                  </button>
                  <div class="dropdown-sep"></div>
                  <button type="button" class="dropdown-item" data-toggle-lang role="menuitem">
                    ${icon('globe', 'icon-sm')} ${escapeHtml(lang === 'en' ? 'বাংলায় দেখুন' : 'Switch to English')}
                  </button>
                </div>
              </div>
            </div>
          </header>

          <main class="page-content" id="page-content" tabindex="-1"></main>
        </div>

        ${renderMobileBottomNav(route === 'merit-ranking' ? 'settings' : route, lang)}
      </div>
    `;

    bindShellEvents();
    const contentEl = document.getElementById('page-content');
    const renderer = ROUTE_RENDERERS[route] || renderDashboardModule;
    if (contentEl) {
      Promise.resolve(renderer(contentEl)).catch((err) => {
        console.error('Smart Edu module render error:', err);
        contentEl.innerHTML = `
          <div class="alert alert-danger" role="alert">
            <span class="alert-icon">${icon('xCircle', 'icon-sm')}</span>
            <div class="alert-body">Could not load this view. Please refresh the page.</div>
          </div>
        `;
      });
    }
  } else {
    // Lightweight toggle for mobile sidebar drawer without rebuilding page content
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('menu-toggle-btn');
    if (sidebar) sidebar.classList.toggle('is-open', sidebarOpen);
    if (backdrop) backdrop.classList.toggle('is-open', sidebarOpen);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(sidebarOpen));
  }
}

function bindShellEvents() {
  const closeDrawer = () => setState({ sidebarOpen: false });

  document.getElementById('menu-toggle-btn')?.addEventListener('click', () => {
    setState({ sidebarOpen: !getState().sidebarOpen });
  });
  document.getElementById('bottom-more-btn')?.addEventListener('click', () => {
    setState({ sidebarOpen: true });
  });
  document.getElementById('sidebar-close-btn')?.addEventListener('click', closeDrawer);
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeDrawer);

  document.querySelectorAll('[data-route]').forEach((link) => {
    link.addEventListener('click', () => {
      if (getState().sidebarOpen) setState({ sidebarOpen: false });
    });
  });

  document.getElementById('topbar-theme-btn')?.addEventListener('click', () => {
    const next = getState().prefs.theme === 'dark' ? 'light' : 'dark';
    updatePreference('theme', next);
  });

  const dropdown = document.getElementById('topbar-dropdown');
  const settingsBtn = document.getElementById('topbar-settings-btn');
  settingsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    settingsMenuOpen = !settingsMenuOpen;
    if (dropdown) dropdown.hidden = !settingsMenuOpen;
    settingsBtn.setAttribute('aria-expanded', String(settingsMenuOpen));
  });

  document.querySelectorAll('[data-menu-nav]').forEach((item) => {
    item.addEventListener('click', () => {
      settingsMenuOpen = false;
      if (dropdown) dropdown.hidden = true;
      navigate(item.getAttribute('data-menu-nav'));
    });
  });

  document.querySelector('[data-go-home]')?.addEventListener('click', () => {
    settingsMenuOpen = false;
    if (dropdown) dropdown.hidden = true;
    exitToHome(historyStep);
  });

  document.querySelector('[data-toggle-lang]')?.addEventListener('click', () => {
    settingsMenuOpen = false;
    if (dropdown) dropdown.hidden = true;
    const next = getState().prefs.language === 'en' ? 'bn' : 'en';
    updatePreference('language', next);
  });

  document.getElementById('topbar-install-btn')?.addEventListener('click', async () => {
    const promptEvent = getState().pwaDeferredPrompt;
    if (!promptEvent) return;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      setState({ isInstalled: true, pwaDeferredPrompt: null });
    }
  });

  document.getElementById('topbar-ios-btn')?.addEventListener('click', () => {
    const lang = getState().prefs.language;
    openModal({
      title: t('iosInstallTitle', lang),
      bodyHtml: `<p>${escapeHtml(t('iosInstallBody', lang))}</p>`,
      actionsHtml: `<button type="button" class="btn btn-primary" data-modal-close>${escapeHtml(t('close', lang))}</button>`,
    });
  });

  document.getElementById('btn-apply-update')?.addEventListener('click', () => {
    const reg = getState().swRegistration;
    if (reg?.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  });
}

// Close settings dropdown on outside click
document.addEventListener('click', () => {
  if (settingsMenuOpen) {
    settingsMenuOpen = false;
    const dropdown = document.getElementById('topbar-dropdown');
    const settingsBtn = document.getElementById('topbar-settings-btn');
    if (dropdown) dropdown.hidden = true;
    if (settingsBtn) settingsBtn.setAttribute('aria-expanded', 'false');
  }
});

function render(state) {
  if (!state.ready) return;

  if (!state.institution) {
    lastRenderedShellKey = '';
    if (state.onboardingMode === 'wizard') {
      renderSetupWizard(appRoot);
    } else {
      renderWelcomeScreen(appRoot, { onEnterManagement: enterManagementApp });
    }
    return;
  }

  if (state.showHome) {
    lastRenderedShellKey = '';
    renderWelcomeScreen(appRoot, { onEnterManagement: enterManagementApp });
    return;
  }

  setupDashboardBackExitGuard(state.route);
  renderAppShell(state);
}

/**
 * Registers the PWA Service Worker with safe update notification
 * and accurate offline cache readiness tracking.
 */
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    setState({ swRegistration: registration });

    if (registration.active && navigator.serviceWorker.controller) {
      setState({ swCached: true });
    }

    if (registration.waiting) {
      setState({ swUpdateReady: true });
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed') {
          if (navigator.serviceWorker.controller) {
            setState({ swUpdateReady: true });
          } else {
            setState({ swCached: true });
          }
        }
      });
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      setState({ swCached: true });
      if (getState().swUpdateReady) {
        window.location.reload();
      }
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'SMARTEDU_CACHE_READY') {
        setState({ swCached: true });
      }
    });
  } catch (err) {
    console.warn('Smart Edu: Service worker registration skipped or failed:', err);
  }
}

function setupEnvironmentListeners() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');

  setState({ isInstalled: isStandalone, isIOS });

  window.addEventListener('online', () => {
    setState({ isOnline: true });
  });
  window.addEventListener('offline', () => {
    setState({ isOnline: false });
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    setState({ pwaDeferredPrompt: e });
  });

  window.addEventListener('appinstalled', () => {
    setState({ isInstalled: true, pwaDeferredPrompt: null });
    showToast('Smart Edu installed successfully.', 'success');
  });

  window.addEventListener('smartedu:installed', () => {
    setState({ isInstalled: true, pwaDeferredPrompt: null });
  });
}

function stampHomeEntry() {
  try {
    if (!window.history?.replaceState) return;
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState({ smartEduHome: true, smartEduStep: 0 }, '', cleanUrl);
    historyStep = 0;
  } catch {
    // Ignore history API restrictions in sandboxed environments
  }
}

function enterManagementApp() {
  try {
    if (window.history?.pushState) {
      const st = window.history.state;
      if (!st?.smartEduHome) {
        stampHomeEntry();
      }
      window.history.pushState({ smartEduExitBase: true, route: 'dashboard', smartEduStep: 1 }, '', '#dashboard');
      window.history.pushState({ smartEduExitGuard: true, route: 'dashboard', smartEduStep: 2 }, '', '#dashboard');
      historyStep = 2;
    }
  } catch {
    // Ignore history API restrictions in sandboxed environments
  }
  setState({ showHome: false, onboardingMode: 'welcome', route: 'dashboard', sidebarOpen: false });
}

function exitToHome(currentBaseStep) {
  const steps = Math.max(0, Number(currentBaseStep) || 0);
  if (steps <= 0) {
    stampHomeEntry();
    setState({ showHome: true, sidebarOpen: false, route: 'dashboard' });
    return;
  }

  returningToHome = true;
  let settled = false;
  const finishHome = () => {
    if (settled) return;
    settled = true;
    returningToHome = false;
    historyStep = 0;
    try {
      if (!window.history.state?.smartEduHome) {
        stampHomeEntry();
      }
    } catch { /* ignore */ }
    setState({ showHome: true, sidebarOpen: false, route: 'dashboard' });
  };

  const onHomePop = (e) => {
    if (e.state?.smartEduHome || !returningToHome) {
      window.removeEventListener('popstate', onHomePop);
      finishHome();
    }
  };
  window.addEventListener('popstate', onHomePop);

  try {
    window.history.go(-steps);
  } catch {
    window.removeEventListener('popstate', onHomePop);
    finishHome();
    return;
  }

  setTimeout(() => {
    window.removeEventListener('popstate', onHomePop);
    finishHome();
  }, 180);
}

function syncRouteHistoryGuard(route) {
  try {
    if (!window.history?.replaceState || !window.history?.pushState) return;
    const st = window.history.state;

    if (route === 'dashboard') {
      // Already sitting on the guard sentinel or base exit entry
      if (st?.smartEduExitGuard || st?.smartEduExitBase) {
        if (Number.isFinite(Number(st?.smartEduStep))) {
          historyStep = Number(st.smartEduStep);
        }
        return;
      }
      // Never overwrite the Home root entry (e.g. immediately after completing setup wizard)
      if (st?.smartEduHome) {
        window.history.pushState({ smartEduExitBase: true, route: 'dashboard', smartEduStep: 1 }, '', '#dashboard');
        historyStep = 2;
        window.history.pushState({ smartEduExitGuard: true, route: 'dashboard', smartEduStep: historyStep }, '', '#dashboard');
        return;
      }
      // Arrived/returned to Dashboard via sidebar, bottom nav, or link:
      // Replace this entry with a fresh exit base and push the guard sentinel on top
      // so pressing Back ALWAYS opens the exit confirmation modal instead of going to previous screens.
      const baseStep = Math.max(1, historyStep + 1);
      window.history.replaceState({ smartEduExitBase: true, route: 'dashboard', smartEduStep: baseStep }, '', '#dashboard');
      historyStep = baseStep + 1;
      window.history.pushState({ smartEduExitGuard: true, route: 'dashboard', smartEduStep: historyStep }, '', '#dashboard');
      return;
    }

    // Track step index on non-dashboard entries so exiting from any return-to-dashboard
    // jumps cleanly straight back to Home(step=0).
    if (Number.isFinite(Number(st?.smartEduStep))) {
      historyStep = Number(st.smartEduStep);
    } else {
      historyStep = Math.max(1, historyStep + 1);
      window.history.replaceState({ ...(st || {}), route, smartEduStep: historyStep }, '', `#${route}`);
    }
  } catch {
    // Ignore history API restrictions in sandboxed environments
  }
}

function setupDashboardBackExitGuard(initialRoute) {
  ensurePopstateListener();
  syncRouteHistoryGuard(initialRoute);
}

function ensurePopstateListener() {
  if (backGuardBound) return;
  backGuardBound = true;

  window.addEventListener('popstate', async (event) => {
    if (returningToHome) return;
    const state = getState();
    if (!state.institution) return;

    // Landed back on Home root entry: render Home Page without trapping Back button
    if (event.state?.smartEduHome) {
      historyStep = 0;
      if (!state.showHome) {
        setState({ showHome: true, sidebarOpen: false, route: 'dashboard' });
      }
      return;
    }

    // On Home Page already: never trap the Back button
    if (state.showHome) return;

    const currentRoute = getRouteFromHash();
    const isBaseReached = Boolean(event.state?.smartEduExitBase);
    if (currentRoute !== 'dashboard' || !isBaseReached) return;

    // Close open mobile drawer before asking to exit
    if (state.sidebarOpen) {
      setState({ sidebarOpen: false });
      try {
        const guardStep = Number(event.state?.smartEduStep || 1) + 1;
        window.history.pushState({ smartEduExitGuard: true, route: 'dashboard', smartEduStep: guardStep }, '', '#dashboard');
      } catch { /* ignore */ }
      return;
    }

    if (exitModalOpen) return;

    const baseStep = Math.max(1, Number(event.state?.smartEduStep || 1));
    const lang = state.prefs.language;
    exitModalOpen = true;
    const confirmed = await confirmDialog({
      title: lang === 'bn' ? 'অ্যাপ থেকে বের হবেন?' : 'Exit Management?',
      message: lang === 'bn'
        ? 'ম্যানেজমেন্ট থেকে বের হয়ে হোম পেইজে ফিরে যেতে চান? এরপর ব্যাক বাটন চাপলে অ্যাপ থেকে বের হয়ে যাবে।'
        : 'Return to the Home Page? Pressing Back again on the Home Page will exit the app.',
      confirmLabel: lang === 'bn' ? 'হোম পেইজে যান' : 'Go to Home',
      cancelLabel: lang === 'bn' ? 'থাকুন' : 'Stay',
      danger: true,
    });
    exitModalOpen = false;

    if (confirmed) {
      exitToHome(baseStep);
    } else {
      try {
        window.history.pushState({ smartEduExitGuard: true, route: 'dashboard', smartEduStep: baseStep + 1 }, '', '#dashboard');
      } catch { /* ignore */ }
    }
  });
}

async function bootstrap() {
  const initialState = getState();
  applyThemeAndLang(initialState.prefs.theme, initialState.prefs.language);

  subscribe(render);
  setupEnvironmentListeners();

  try {
    await db.init();
    const migration = db.consumeLastMigrationInfo();
    if (migration) {
      await logActivity(
        ACTIVITY_TYPES.DATABASE_MIGRATION,
        `Database schema migrated from v${migration.from} to v${migration.to}.`,
        migration,
      );
    }

    const [institution, currentYear] = await Promise.all([
      getPrimaryInstitution(),
      getCurrentAcademicYear(),
    ]);

    // Always open on the Home Page root entry first
    stampHomeEntry();
    ensurePopstateListener();

    startRouter((nextRoute) => {
      if (getState().showHome) return;
      setState({ route: nextRoute, sidebarOpen: false });
    });

    setState({
      ready: true,
      institution,
      currentYear,
      route: 'dashboard',
      showHome: true,
    });

    registerServiceWorker();
  } catch (err) {
    console.error('Smart Edu bootstrap failed:', err);
    appRoot.innerHTML = `
      <main class="boot-screen">
        <div class="alert alert-danger" style="max-width: 460px; text-align: left;" role="alert">
          <span class="alert-icon">${icon('xCircle', 'icon-sm')}</span>
          <div class="alert-body">
            <div class="alert-title">Could not open local database</div>
            <div>${escapeHtml(err?.message || 'Please ensure IndexedDB is enabled in your browser and reload.')}</div>
          </div>
        </div>
        <button type="button" class="btn btn-primary" onclick="window.location.reload()">Reload Application</button>
      </main>
    `;
  }
}

bootstrap();
