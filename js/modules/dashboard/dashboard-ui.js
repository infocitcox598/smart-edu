/**
 * Smart Edu — Dynamic Executive Dashboard Module
 * All statistics, setup readiness, activities, and storage info come live from IndexedDB.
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
    case ACTIVITY_TYPES.MERIT_SETTINGS_UPDATED:
      return 'settings';
    case ACTIVITY_TYPES.ACADEMIC_UPDATED:
      return 'layers';
    case ACTIVITY_TYPES.EXAMS_UPDATED:
      return 'clipboardList';
    case ACTIVITY_TYPES.SUBJECTS_UPDATED:
      return 'bookOpen';
    case ACTIVITY_TYPES.STUDENTS_UPDATED:
      return 'users';
    case ACTIVITY_TYPES.MARKS_UPDATED:
      return 'edit';
    case ACTIVITY_TYPES.RESULTS_UPDATED:
      return 'award';
    case ACTIVITY_TYPES.REPORT_EXPORTED:
      return 'barChart';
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
  const logoSrc = isSafeImageDataUrl(inst?.logoDataUrl) ? inst.logoDataUrl : './assets/icons/icon-96.png';
  const todayLabel = formatDate(new Date().toISOString(), prefs);
  const reminder = getBackupReminderState(backupMeta.lastBackupDate);
  const pctUsed = storage.supported && storage.quota > 0
    ? Math.min(100, Math.max(storage.usage > 0 ? 1 : 0, (storage.usage / storage.quota) * 100))
    : 0;

  // Honest real setup readiness checklist
  const readinessChecks = [
    { label: t('dashCheckLogo', lang), done: isSafeImageDataUrl(inst?.logoDataUrl) },
    { label: t('dashCheckSig', lang), done: isSafeImageDataUrl(inst?.signatureDataUrl) },
    { label: t('dashCheckEiin', lang), done: Boolean(inst?.eiin?.trim()) },
    { label: t('dashCheckBackup', lang), done: Boolean(backupMeta.lastBackupDate) },
  ];
  const readinessDone = readinessChecks.filter((c) => c.done).length;
  const readinessPct = Math.round((readinessDone / readinessChecks.length) * 100);

  const kpis = [
    {
      label: t('kpiStudents', lang),
      value: formatNumber(counts.students || 0, numFmt),
      iconName: 'users',
      tone: 'kpi-tone-blue',
      note: counts.students
        ? `${formatNumber(counts.students, numFmt)} ${lang === 'bn' ? 'জন নিবন্ধিত' : 'enrolled'}`
        : (lang === 'bn' ? 'শিক্ষার্থী যোগ করুন' : 'Add students'),
      route: 'students',
    },
    {
      label: t('kpiClasses', lang),
      value: formatNumber(counts.classes || 0, numFmt),
      iconName: 'layers',
      tone: 'kpi-tone-navy',
      note: counts.classes
        ? `${formatNumber(counts.sections || 0, numFmt)} ${lang === 'bn' ? 'টি শাখা' : 'sections'}`
        : (lang === 'bn' ? 'সেটআপ শুরু করুন' : 'Start setup'),
      route: 'academic',
    },
    {
      label: t('kpiSubjects', lang),
      value: formatNumber(counts.subjects || 0, numFmt),
      iconName: 'bookOpen',
      tone: 'kpi-tone-indigo',
      note: counts.subjects
        ? `${formatNumber(counts.subjects, numFmt)} ${lang === 'bn' ? 'টি নিবন্ধিত বিষয়' : 'subjects configured'}`
        : (lang === 'bn' ? 'বিষয় যোগ করুন' : 'Add subjects'),
      route: 'subjects',
    },
    {
      label: t('kpiExams', lang),
      value: formatNumber(counts.exams || 0, numFmt),
      iconName: 'clipboardList',
      tone: 'kpi-tone-gold',
      note: counts.exams
        ? `${formatNumber(counts.examSubjects || 0, numFmt)} ${lang === 'bn' ? 'টি বিষয় ম্যাপিং' : 'subject maps'}`
        : (lang === 'bn' ? 'পরীক্ষা তৈরি করুন' : 'Create exam'),
      route: 'exams',
    },
    {
      label: t('kpiResults', lang),
      value: formatNumber(counts.results || 0, numFmt),
      iconName: 'award',
      tone: 'kpi-tone-green',
      note: counts.results
        ? `${formatNumber(counts.results, numFmt)} ${lang === 'bn' ? 'টি প্রকাশিত ফলাফল' : 'published results'}`
        : (lang === 'bn' ? 'ফলাফল তৈরি করুন' : 'Process results'),
      route: 'results',
    },
    {
      label: t('kpiYear', lang),
      value: currentYear?.name
        ? (numFmt === 'bn' ? formatNumber(currentYear.name, 'bn').replace(/,/g, '') : currentYear.name)
        : t('noDataYet', lang),
      iconName: 'calendar',
      tone: 'kpi-tone-slate',
      note: t('kpiYearNote', lang),
      isText: true,
      route: 'academic',
    },
  ];

  const upcomingModules = [];

  container.innerHTML = `
    <section class="dash-hero" aria-label="${escapeHtml(t('dashboardTitle', lang))}">
      <div class="dash-hero-main">
        <div class="dash-hero-identity">
          <div class="dash-hero-logo-wrap">
            <img src="${logoSrc}" alt="${escapeHtml(instName)}" />
          </div>
          <div class="dash-hero-text">
            <div class="dash-hero-kicker">
              <span>${escapeHtml(t('dashboardTitle', lang))}</span>
              <span aria-hidden="true">·</span>
              <span class="tabular-nums">${escapeHtml(todayLabel)}</span>
            </div>
            <h1 class="dash-hero-title">${escapeHtml(instName)}</h1>
            <div class="dash-hero-meta">
              <span>${escapeHtml(getInstitutionTypeLabel(inst?.type, lang))}</span>
              ${inst?.eiin ? `<span aria-hidden="true">·</span><span class="tabular-nums">EIIN: ${escapeHtml(inst.eiin)}</span>` : ''}
              ${currentYear?.name ? `<span aria-hidden="true">·</span><span>${escapeHtml(t('fieldAcademicYear', lang))}: ${escapeHtml(currentYear.name)}</span>` : ''}
            </div>
          </div>
        </div>

        <div class="dash-hero-actions">
          <button type="button" class="btn btn-hero-ghost" data-nav="institution">
            ${icon('building', 'icon-sm')}
            ${escapeHtml(t('navInstitution', lang))}
          </button>
          <button type="button" class="btn btn-gold" data-nav="backup">
            ${icon('download', 'icon-sm')}
            ${escapeHtml(t('qaBackup', lang))}
          </button>
        </div>
      </div>

      <div class="dash-hero-strip">
        <div class="dash-readiness-items" aria-label="${escapeHtml(t('dashSetupReadiness', lang))}">
          ${readinessChecks.map((check) => `
            <span class="dash-readiness-item ${check.done ? 'is-done' : ''}">
              ${icon(check.done ? 'checkCircle' : 'clock', 'icon-sm')}
              <span>${escapeHtml(check.label)}</span>
            </span>
          `).join('')}
        </div>
        <div class="dash-readiness-meter">
          <div class="dash-readiness-bar" aria-hidden="true">
            <div class="dash-readiness-fill" style="width: ${readinessPct}%;"></div>
          </div>
          <span class="dash-readiness-label">
            ${escapeHtml(t('dashSetupReadiness', lang))}: ${escapeHtml(formatNumber(readinessDone, numFmt))}/${escapeHtml(formatNumber(readinessChecks.length, numFmt))}
          </span>
        </div>
      </div>
    </section>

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
        <button type="button" class="kpi-card ${item.tone}" data-nav="${item.route}">
          <div class="kpi-top">
            <span class="kpi-label">${escapeHtml(item.label)}</span>
            <span class="kpi-icon">${icon(item.iconName, 'icon-sm')}</span>
          </div>
          <div class="kpi-value ${item.isText ? 'is-text' : ''}">${escapeHtml(item.value)}</div>
          <div class="kpi-bottom">
            <span class="kpi-note">${escapeHtml(item.note)}</span>
            <span class="kpi-arrow">${icon('arrowRight', 'icon-sm')}</span>
          </div>
        </button>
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
            <button type="button" class="quick-action-tile" data-nav="academic">
              <span class="quick-action-icon">${icon('layers', 'icon-sm')}</span>
              <span class="quick-action-copy">
                <div class="quick-action-title">${escapeHtml(t('navAcademic', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(lang === 'bn' ? 'শিক্ষাবর্ষ, শ্রেণি, শাখা ও বিভাগ' : 'Years, classes, sections & groups')}</div>
              </span>
              <span class="quick-action-arrow">${icon('arrowRight', 'icon-sm')}</span>
            </button>
            <button type="button" class="quick-action-tile" data-nav="institution">
              <span class="quick-action-icon">${icon('building', 'icon-sm')}</span>
              <span class="quick-action-copy">
                <div class="quick-action-title">${escapeHtml(t('qaProfile', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(t('qaProfileDesc', lang))}</div>
              </span>
              <span class="quick-action-arrow">${icon('arrowRight', 'icon-sm')}</span>
            </button>
            <button type="button" class="quick-action-tile" data-nav="backup">
              <span class="quick-action-icon">${icon('download', 'icon-sm')}</span>
              <span class="quick-action-copy">
                <div class="quick-action-title">${escapeHtml(t('qaBackup', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(t('qaBackupDesc', lang))}</div>
              </span>
              <span class="quick-action-arrow">${icon('arrowRight', 'icon-sm')}</span>
            </button>
            <button type="button" class="quick-action-tile" data-nav="settings">
              <span class="quick-action-icon">${icon('settings', 'icon-sm')}</span>
              <span class="quick-action-copy">
                <div class="quick-action-title">${escapeHtml(t('qaSettings', lang))}</div>
                <div class="quick-action-desc">${escapeHtml(t('qaSettingsDesc', lang))}</div>
              </span>
              <span class="quick-action-arrow">${icon('arrowRight', 'icon-sm')}</span>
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
            <button type="button" class="card-link-btn" data-nav="institution">
              ${escapeHtml(t('dashViewProfile', lang))}
              ${icon('arrowRight', 'icon-sm')}
            </button>
          </div>
          <div class="inst-overview-head">
            <img class="inst-overview-logo" src="${logoSrc}" alt="${escapeHtml(instName)}" />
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
            <button type="button" class="card-link-btn" data-nav="backup">
              ${escapeHtml(t('dashOpenBackup', lang))}
              ${icon('arrowRight', 'icon-sm')}
            </button>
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
            <p class="text-muted" style="font-size: 0.875rem; margin-bottom: 12px;">${escapeHtml(t('storageUnknown', lang))}</p>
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

    ${upcomingModules.length > 0 ? `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(t('dashUpcomingTitle', lang))}</h2>
          <p class="card-desc">${escapeHtml(t('dashUpcomingDesc', lang))}</p>
        </div>
        <button type="button" class="card-link-btn" data-nav="settings">
          ${escapeHtml(t('dashOpenSettings', lang))}
          ${icon('arrowRight', 'icon-sm')}
        </button>
      </div>
      <div class="roadmap-grid">
        ${upcomingModules.map((mod) => `
          <button type="button" class="roadmap-tile" data-nav="${mod.id}">
            <span class="roadmap-icon">${icon(mod.iconName, 'icon-sm')}</span>
            <span class="roadmap-label">${escapeHtml(t(mod.labelKey, lang))}</span>
          </button>
        `).join('')}
      </div>
    </section>
    ` : ''}
  `;

  container.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.getAttribute('data-nav')));
  });
}
