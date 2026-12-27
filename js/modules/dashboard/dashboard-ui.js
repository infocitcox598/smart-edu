/**
 * Smart Edu — Dynamic Dashboard Module
 * All counts, activities, and storage indicators are fetched directly from IndexedDB.
 */

import { db } from '../../core/database.js';
import { getRecentActivities, ACTIVITY_TYPES } from '../../core/activity.js';
import { getBackupMetadata, getBackupReminderState } from '../../core/backup.js';
import { getStorageEstimate } from '../../core/storage.js';
import { APP_VERSION, DB_NAME, DB_VERSION, APP_BUILD_PHASE } from '../../core/db-schema.js';
import { escapeHtml, isSafeImageDataUrl } from '../../core/security.js';
import { t, getInstitutionDisplayName, getInstitutionTypeLabel } from '../../core/i18n.js';
import { icon, formatNumber, formatDate, formatBytes } from '../../core/utilities.js';
import { navigate } from '../../router.js';
import { getState, formatPrefs } from '../../state.js';

function getActivityIcon(type) {
  switch (type) {
    case ACTIVITY_TYPES.INSTITUTION_CREATED:
    case ACTIVITY_TYPES.INSTITUTION_UPDATED:
      return 'building';
    case ACTIVITY_TYPES.BACKUP_EXPORTED:
      return 'download';
    case ACTIVITY_TYPES.BACKUP_RESTORED:
      return 'upload';
    case ACTIVITY_TYPES.SETTINGS_CHANGED:
      return 'settings';
    case ACTIVITY_TYPES.DATABASE_MIGRATION:
      return 'database';
    default:
      return 'clock';
  }
}

export async function renderDashboardModule(container) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);

  const [counts, activities, backupMeta, storage] = await Promise.all([
    db.getStoreCounts(),
    getRecentActivities(6),
    getBackupMetadata(),
    getStorageEstimate(),
  ]);

  const totalRecords = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
  const inst = state.institution;
  const currentYear = state.currentYear;
  const instName = getInstitutionDisplayName(inst, lang, state.prefs.instDisplay);
  const reminder = getBackupReminderState(backupMeta.lastBackupDate);
  const pctUsed = storage.supported && storage.quota > 0
    ? Math.min(100, Math.max(storage.usage > 0 ? 1 : 0, (storage.usage / storage.quota) * 100))
    : 0;

  const kpis = [
    { label: t('kpiStudents', lang), value: formatNumber(counts.students || 0, numFmt), iconName: 'users', note: counts.students ? '' : t('kpiEmptyNote', lang) },
    { label: t('kpiClasses', lang), value: formatNumber(counts.classes || 0, numFmt), iconName: 'layers', note: counts.classes ? '' : t('kpiEmptyNote', lang) },
    { label: t('kpiSubjects', lang), value: formatNumber(counts.subjects || 0, numFmt), iconName: 'bookOpen', note: counts.subjects ? '' : t('kpiEmptyNote', lang) },
    { label: t('kpiExams', lang), value: formatNumber(counts.exams || 0, numFmt), iconName: 'clipboardList', note: counts.exams ? '' : t('kpiEmptyNote', lang) },
    { label: t('kpiResults', lang), value: formatNumber(counts.results || 0, numFmt), iconName: 'award', note: counts.results ? '' : t('kpiEmptyNote', lang) },
    { label: t('kpiYear', lang), value: currentYear?.name ? (numFmt === 'bn' ? formatNumber(currentYear.name, 'bn').replace(/,/g, '') : currentYear.name) : t('noDataYet', lang), iconName: 'calendar', note: t('kpiYearNote', lang), isText: true },
  ];

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(t('dashboardTitle', lang))}</h1>
        <p class="page-subtitle">${escapeHtml(t('dashboardSubtitle', lang))}</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-outline" data-nav="institution">
          ${icon('building', 'icon-sm')}
          ${escapeHtml(t('navInstitution', lang))}
        </button>
        <button type="button" class="btn btn-primary" data-nav="backup">
          ${icon('download', 'icon-sm')}
          ${escapeHtml(t('qaBackup', lang))}
        </button>
      </div>
    </div>

    ${reminder !== 'ok' ? `
      <div class="alert alert-warning" style="margin-bottom: 20px;" role="status">
        <span class="alert-icon">${icon('alertTriangle', 'icon-sm')}</span>
        <div class="alert-body">
          <div class="alert-title">${escapeHtml(t('backupReminderTitle', lang))}</div>
          <div>${escapeHtml(reminder === 'never' ? t('backupReminderNever', lang) : t('backupReminderOld', lang))}</div>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-nav="backup">${escapeHtml(t('navBackup', lang))}</button>
      </div>
    ` : ''}

    <section class="kpi-grid" aria-label="Institution statistics">
      ${kpis.map((item) => `
        <article class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">${escapeHtml(item.label)}</span>
            <span class="kpi-icon">${icon(item.iconName, 'icon-sm')}</span>
          </div>
          <div class="kpi-value ${item.isText ? 'is-text' : ''}">${escapeHtml(item.value)}</div>
          <div class="kpi-note">${escapeHtml(item.note)}</div>
        </article>
      `).join('')}
    </section>

    <div class="dashboard-grid">
      <div class="stack-md">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${escapeHtml(t('quickActionsTitle', lang))}</h2>
              <p class="card-desc">${escapeHtml(t('quickActionsDesc', lang))}</p>
            </div>
          </div>
          <div class="quick-actions-grid">
            <button type="button" class="quick-action-tile" data-nav="institution">
              <span class="quick-action-icon">${icon('building', 'icon-sm')}</span>
              <span>
                <div class="quick-action-title">${escapeHtml(t('qaProfile', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(t('qaProfileDesc', lang))}</div>
              </span>
            </button>
            <button type="button" class="quick-action-tile" data-nav="backup">
              <span class="quick-action-icon">${icon('download', 'icon-sm')}</span>
              <span>
                <div class="quick-action-title">${escapeHtml(t('qaBackup', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(t('qaBackupDesc', lang))}</div>
              </span>
            </button>
            <button type="button" class="quick-action-tile" data-nav="backup">
              <span class="quick-action-icon">${icon('upload', 'icon-sm')}</span>
              <span>
                <div class="quick-action-title">${escapeHtml(t('qaRestore', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(t('qaRestoreDesc', lang))}</div>
              </span>
            </button>
            <button type="button" class="quick-action-tile" data-nav="settings">
              <span class="quick-action-icon">${icon('settings', 'icon-sm')}</span>
              <span>
                <div class="quick-action-title">${escapeHtml(t('qaSettings', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(t('qaSettingsDesc', lang))}</div>
              </span>
            </button>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${escapeHtml(t('recentActivitiesTitle', lang))}</h2>
              <p class="card-desc">${escapeHtml(t('recentActivitiesDesc', lang))}</p>
            </div>
          </div>
          ${activities.length === 0 ? `
            <div class="empty-state">
              <div class="empty-state-icon">${icon('clock')}</div>
              <div class="empty-state-title">${escapeHtml(t('noActivitiesTitle', lang))}</div>
              <div class="empty-state-desc">${escapeHtml(t('noActivitiesDesc', lang))}</div>
            </div>
          ` : `
            <div class="activity-list">
              ${activities.map((entry) => `
                <div class="activity-item">
                  <span class="activity-icon">${icon(getActivityIcon(entry.actionType), 'icon-sm')}</span>
                  <div class="activity-content">
                    <div class="activity-desc">${escapeHtml(entry.description)}</div>
                    <div class="activity-meta">${escapeHtml(formatDate(entry.timestamp, { ...prefs, includeTime: true }))}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </section>
      </div>

      <div class="stack-md">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${escapeHtml(t('overviewTitle', lang))}</h2>
              <p class="card-desc">${escapeHtml(t('overviewDesc', lang))}</p>
            </div>
          </div>
          <div class="inst-overview-head">
            <img class="inst-overview-logo" src="${isSafeImageDataUrl(inst?.logoDataUrl) ? inst.logoDataUrl : './assets/icons/icon-96.png'}" alt="${escapeHtml(instName)}" />
            <div style="min-width: 0;">
              <div class="inst-overview-name truncate">${escapeHtml(instName)}</div>
              <div class="inst-overview-sub">
                ${escapeHtml(getInstitutionTypeLabel(inst?.type, lang))}${inst?.eiin ? ` · EIIN ${escapeHtml(inst.eiin)}` : ''}
              </div>
            </div>
          </div>
          <div class="kv-list">
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('fieldPrincipal', lang))}</span>
              <span class="kv-value">${escapeHtml(inst?.principalName || '—')}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('fieldMobile', lang))}</span>
              <span class="kv-value tabular-nums">${escapeHtml(inst?.mobile || '—')}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('totalDbRecords', lang))}</span>
              <span class="kv-value tabular-nums">${escapeHtml(formatNumber(totalRecords, numFmt))}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('dbStoresLabel', lang))}</span>
              <span class="kv-value tabular-nums">${escapeHtml(formatNumber(Object.keys(counts).length, numFmt))}</span>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${escapeHtml(t('storageTitle', lang))}</h2>
              <p class="card-desc">${escapeHtml(t('storageDesc', lang))}</p>
            </div>
          </div>

          ${storage.supported ? `
            <div class="storage-stats">
              <span>${escapeHtml(t('storageUsed', lang))}: <strong class="tabular-nums">${escapeHtml(formatBytes(storage.usage, numFmt))}</strong></span>
              <span>${escapeHtml(t('storageQuota', lang))}: <strong class="tabular-nums">${escapeHtml(formatBytes(storage.quota, numFmt))}</strong></span>
            </div>
            <div class="progress-track" aria-hidden="true">
              <div class="progress-fill ${pctUsed > 80 ? 'is-warning' : ''}" style="width: ${pctUsed.toFixed(1)}%;"></div>
            </div>
          ` : `
            <p class="text-muted" style="font-size: 0.8125rem; margin-bottom: 12px;">${escapeHtml(t('storageUnknown', lang))}</p>
          `}

          <div class="kv-list" style="margin-top: 14px;">
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('lastBackupLabel', lang))}</span>
              <span class="kv-value">${backupMeta.lastBackupDate ? escapeHtml(formatDate(backupMeta.lastBackupDate, { ...prefs, includeTime: true })) : escapeHtml(t('neverBackedUp', lang))}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('pwaStatusLabel', lang))}</span>
              <span class="kv-value">${escapeHtml(state.swCached ? t('pwaCached', lang) : t('pwaPending', lang))}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('softwareVersionLabel', lang))}</span>
              <span class="kv-value font-mono">v${escapeHtml(APP_VERSION)} · ${escapeHtml(APP_BUILD_PHASE)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('dbVersionLabel', lang))}</span>
              <span class="kv-value font-mono">${escapeHtml(DB_NAME)} v${escapeHtml(String(DB_VERSION))}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.getAttribute('data-nav')));
  });
}
