/**
 * Smart Edu — Backup & Restore Module UI
 */

import {
  exportBackup,
  inspectBackupPayload,
  restoreFromInspectedBackup,
  getBackupMetadata,
  getBackupReminderState,
  downloadSafetySnapshot,
} from '../../core/backup.js';
import { validateAndReadBackupFile, escapeHtml } from '../../core/security.js';
import { t } from '../../core/i18n.js';
import { icon, formatNumber, formatDate, formatBytes, showToast, confirmDialog } from '../../core/utilities.js';
import { getPrimaryInstitution, getCurrentAcademicYear } from '../institution/institution-service.js';
import { getState, setState, formatPrefs } from '../../state.js';

let pendingPreview = null;
let previewErrors = [];

export async function renderBackupModule(container) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const prefs = formatPrefs(state);
  const meta = await getBackupMetadata();
  const reminder = getBackupReminderState(meta.lastBackupDate);

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(t('backupTitle', lang))}</h1>
        <p class="page-subtitle">${escapeHtml(t('backupSubtitle', lang))}</p>
      </div>
    </div>

    ${reminder !== 'ok' ? `
      <div class="alert alert-warning" style="margin-bottom: 20px;">
        <span class="alert-icon">${icon('alertTriangle', 'icon-sm')}</span>
        <div class="alert-body">
          <div class="alert-title">${escapeHtml(t('backupReminderTitle', lang))}</div>
          <div>${escapeHtml(reminder === 'never' ? t('backupReminderNever', lang) : t('backupReminderOld', lang))}</div>
        </div>
      </div>
    ` : ''}

    <div class="grid-2" style="margin-bottom: 20px;">
      <section class="card stack-md">
        <div>
          <h2 class="card-title">${escapeHtml(t('exportCardTitle', lang))}</h2>
          <p class="card-desc">${escapeHtml(t('exportCardDesc', lang))}</p>
        </div>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">${escapeHtml(t('lastBackupLabel', lang))}</span>
            <span class="kv-value">${meta.lastBackupDate ? escapeHtml(formatDate(meta.lastBackupDate, { ...prefs, includeTime: true })) : escapeHtml(t('neverBackedUp', lang))}</span>
          </div>
          ${meta.safetySnapshot ? `
            <div class="kv-row">
              <span class="kv-key">${escapeHtml(t('restoreSafetyNote', lang))}</span>
              <button type="button" class="btn btn-outline btn-sm" id="btn-download-safety">
                ${icon('download', 'icon-sm')}
                ${escapeHtml(t('downloadSafetyBtn', lang))}
              </button>
            </div>
          ` : ''}
        </div>
        <div class="row-wrap" style="margin-top: auto;">
          <button type="button" class="btn btn-primary" id="btn-export-backup">
            ${icon('download', 'icon-sm')}
            ${escapeHtml(t('exportBtn', lang))}
          </button>
        </div>
      </section>

      <section class="card stack-md">
        <div>
          <h2 class="card-title">${escapeHtml(t('restoreCardTitle', lang))}</h2>
          <p class="card-desc">${escapeHtml(t('restoreCardDesc', lang))}</p>
        </div>

        <div class="file-select-zone" id="backup-dropzone">
          ${icon('upload', 'icon-lg')}
          <label class="btn btn-outline" for="backup-file-input">
            ${escapeHtml(t('selectBackupBtn', lang))}
          </label>
          <span class="form-hint">${escapeHtml(t('dropBackupHint', lang))}</span>
          <input id="backup-file-input" type="file" accept=".json,application/json" class="upload-input" />
        </div>

        ${previewErrors.length > 0 ? `
          <div class="alert alert-danger" role="alert">
            <span class="alert-icon">${icon('xCircle', 'icon-sm')}</span>
            <div class="alert-body">
              ${previewErrors.map((msg) => `<div>${escapeHtml(msg)}</div>`).join('')}
            </div>
          </div>
        ` : ''}
      </section>
    </div>

    ${pendingPreview ? renderPreviewCard(pendingPreview, lang, numFmt, prefs) : ''}

    <section class="card" style="margin-bottom: 20px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(t('historyTitle', lang))}</h2>
          <p class="card-desc">${escapeHtml(t('historyDesc', lang))}</p>
        </div>
      </div>

      ${meta.history.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-icon">${icon('database')}</div>
          <div class="empty-state-title">${escapeHtml(t('historyEmptyTitle', lang))}</div>
          <div class="empty-state-desc">${escapeHtml(t('historyEmptyDesc', lang))}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${escapeHtml(t('colType', lang))}</th>
                <th>${escapeHtml(t('colDate', lang))}</th>
                <th>${escapeHtml(t('colFile', lang))}</th>
                <th class="col-num">${escapeHtml(t('colRecords', lang))}</th>
                <th class="col-num">${escapeHtml(t('colSize', lang))}</th>
              </tr>
            </thead>
            <tbody>
              ${meta.history.map((item) => `
                <tr>
                  <td class="col-nowrap">${escapeHtml(item.type === 'restore' ? 'Restore' : 'Export')}</td>
                  <td class="col-nowrap tabular-nums">${escapeHtml(formatDate(item.timestamp, { ...prefs, includeTime: true }))}</td>
                  <td class="col-mono">${escapeHtml(item.fileName || '—')}</td>
                  <td class="col-num">${escapeHtml(formatNumber(item.totalRecords || 0, numFmt))}</td>
                  <td class="col-num">${escapeHtml(formatBytes(item.sizeBytes || 0, numFmt))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>

    <div class="grid-2">
      <section class="card stack-sm">
        <h2 class="card-title">${escapeHtml(t('instructionsTitle', lang))}</h2>
        <ul style="margin: 6px 0 0; padding-left: 18px; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.7;">
          <li>${escapeHtml(t('instruction1', lang))}</li>
          <li>${escapeHtml(t('instruction2', lang))}</li>
          <li>${escapeHtml(t('instruction3', lang))}</li>
          <li>${escapeHtml(t('instruction4', lang))}</li>
        </ul>
      </section>

      <section class="card stack-sm">
        <div style="display:flex; align-items:center; gap:8px; color: var(--text-primary);">
          ${icon('lock', 'icon-sm')}
          <h2 class="card-title">${escapeHtml(t('encryptionTitle', lang))}</h2>
        </div>
        <p style="font-size: 0.875rem; color: var(--text-muted); line-height: 1.65;">
          ${escapeHtml(t('encryptionDesc', lang))}
        </p>
      </section>
    </div>
  `;

  container.querySelector('#btn-export-backup')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await exportBackup();
      showToast(t('exportSuccess', lang), 'success');
      await renderBackupModule(container);
    } catch (err) {
      showToast(err.message || 'Backup export failed.', 'danger');
      btn.disabled = false;
    }
  });

  container.querySelector('#btn-download-safety')?.addEventListener('click', () => {
    if (downloadSafetySnapshot(meta.safetySnapshot)) {
      showToast(t('exportSuccess', lang), 'info');
    }
  });

  const handleFile = async (file) => {
    previewErrors = [];
    pendingPreview = null;
    try {
      const read = await validateAndReadBackupFile(file);
      const inspected = await inspectBackupPayload(read.parsed, {
        sizeBytes: read.sizeBytes,
        fileName: read.fileName,
      });
      if (!inspected.valid) {
        previewErrors = inspected.errors;
      } else {
        pendingPreview = inspected;
      }
    } catch (err) {
      previewErrors = [err.message || 'Invalid backup file.'];
    }
    await renderBackupModule(container);
  };

  container.querySelector('#backup-file-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  });

  const dropzone = container.querySelector('#backup-dropzone');
  if (dropzone) {
    ['dragenter', 'dragover'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.add('is-drag');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-drag');
      });
    });
    dropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFile(file);
    });
  }

  container.querySelector('#btn-clear-preview')?.addEventListener('click', async () => {
    pendingPreview = null;
    previewErrors = [];
    await renderBackupModule(container);
  });

  container.querySelector('#btn-confirm-restore')?.addEventListener('click', async () => {
    if (!pendingPreview) return;
    const confirmed = await confirmDialog({
      title: t('restoreConfirmTitle', lang),
      message: t('restoreConfirmMsg', lang),
      confirmLabel: t('confirmRestoreBtn', lang),
      cancelLabel: t('cancel', lang),
      danger: true,
    });
    if (!confirmed) return;

    try {
      await restoreFromInspectedBackup(pendingPreview);
      pendingPreview = null;
      previewErrors = [];
      const [institution, currentYear] = await Promise.all([
        getPrimaryInstitution(),
        getCurrentAcademicYear(),
      ]);
      showToast(t('restoreSuccess', lang), 'success');
      setState({ institution, currentYear });
      await renderBackupModule(container);
    } catch (err) {
      showToast(err.message || 'Restore failed. Your original data was preserved.', 'danger');
    }
  });
}

function renderPreviewCard(preview, lang, numFmt, prefs) {
  const checksumAlertClass = preview.checksumStatus === 'valid'
    ? 'alert-success'
    : preview.checksumStatus === 'mismatch'
      ? 'alert-danger'
      : 'alert-warning';
  const checksumLabel = preview.checksumStatus === 'valid'
    ? t('checksumValid', lang)
    : preview.checksumStatus === 'mismatch'
      ? t('checksumMismatch', lang)
      : t('checksumMissing', lang);
  const checksumIcon = preview.checksumStatus === 'valid'
    ? 'checkCircle'
    : preview.checksumStatus === 'mismatch'
      ? 'xCircle'
      : 'alertTriangle';

  const nonZeroStores = Object.entries(preview.recordCounts || {}).filter(([, count]) => count > 0);

  return `
    <section class="card stack-md" style="margin-bottom: 20px;">
      <div class="card-header" style="margin-bottom: 0;">
        <div>
          <h2 class="card-title">${escapeHtml(t('previewTitle', lang))}</h2>
          <p class="card-desc font-mono">${escapeHtml(preview.fileName)}</p>
        </div>
      </div>

      <div class="alert ${checksumAlertClass}">
        <span class="alert-icon">${icon(checksumIcon, 'icon-sm')}</span>
        <div class="alert-body">${escapeHtml(checksumLabel)}</div>
      </div>

      <div class="kv-list">
        <div class="kv-row">
          <span class="kv-key">${escapeHtml(t('fieldNameEn', lang))}</span>
          <span class="kv-value">${escapeHtml(preview.institutionNameEn || '—')}</span>
        </div>
        <div class="kv-row">
          <span class="kv-key">${escapeHtml(t('fieldNameBn', lang))}</span>
          <span class="kv-value font-bn">${escapeHtml(preview.institutionNameBn || '—')}</span>
        </div>
        <div class="kv-row">
          <span class="kv-key">${escapeHtml(t('colDate', lang))}</span>
          <span class="kv-value tabular-nums">${escapeHtml(formatDate(preview.exportedAt, { ...prefs, includeTime: true }))}</span>
        </div>
        <div class="kv-row">
          <span class="kv-key">${escapeHtml(t('softwareVersionLabel', lang))}</span>
          <span class="kv-value font-mono">v${escapeHtml(preview.appVersion)} · Schema v${escapeHtml(String(preview.schemaVersion))}</span>
        </div>
        <div class="kv-row">
          <span class="kv-key">${escapeHtml(t('totalDbRecords', lang))}</span>
          <span class="kv-value tabular-nums">${escapeHtml(formatNumber(preview.totalRecords, numFmt))}</span>
        </div>
      </div>

      ${nonZeroStores.length > 0 ? `
        <div class="store-grid">
          ${nonZeroStores.map(([store, count]) => `
            <div class="store-item">
              <span class="store-name">${escapeHtml(store)}</span>
              <span class="store-count">${escapeHtml(formatNumber(count, numFmt))}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}

      <div class="row-wrap" style="justify-content: flex-end;">
        <button type="button" class="btn btn-outline" id="btn-clear-preview">${escapeHtml(t('clearPreviewBtn', lang))}</button>
        <button type="button" class="btn btn-danger" id="btn-confirm-restore">
          ${icon('upload', 'icon-sm')}
          ${escapeHtml(t('confirmRestoreBtn', lang))}
        </button>
      </div>
    </section>
  `;
}
