/**
 * Smart Edu — License Module UI (Placeholder)
 */

import { escapeHtml } from '../core/security.js';
import { t } from '../core/i18n.js';
import { icon, showToast } from '../core/utilities.js';
import { verifyAndActivateKey } from './activation.js';
import { getState } from '../state.js';

export function renderLicenseModule(container) {
  const state = getState();
  const lang = state.prefs.language;
  const inst = state.institution;

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(t('licenseTitle', lang))}</h1>
        <p class="page-subtitle">${escapeHtml(t('licenseSubtitle', lang))}</p>
      </div>
    </div>

    <div class="alert alert-info" style="margin-bottom: 20px;">
      <span class="alert-icon">${icon('shield', 'icon-sm')}</span>
      <div class="alert-body">
        <div class="alert-title">${escapeHtml(t('licenseNoticeTitle', lang))}</div>
        <div>${escapeHtml(t('licenseNoticeDesc', lang))}</div>
      </div>
    </div>

    <div class="grid-2">
      <section class="card stack-md">
        <h2 class="card-title">${escapeHtml(t('licenseStatusLabel', lang))}</h2>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">${escapeHtml(t('licenseStatusLabel', lang))}</span>
            <span class="kv-value">${escapeHtml(t('licenseStatusValue', lang))}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">${escapeHtml(t('licenseModelLabel', lang))}</span>
            <span class="kv-value">${escapeHtml(t('licenseModelValue', lang))}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">${escapeHtml(t('licenseInstId', lang))}</span>
            <span class="kv-value font-mono" style="font-size: 0.78rem;">${escapeHtml(inst?.id || '—')}</span>
          </div>
        </div>
      </section>

      <section class="card stack-md">
        <h2 class="card-title">${escapeHtml(t('licenseKeyLabel', lang))}</h2>
        <form id="license-preview-form" class="stack-md">
          <div class="form-field">
            <label class="form-label" for="license-key-input">${escapeHtml(t('licenseKeyLabel', lang))}</label>
            <input
              id="license-key-input"
              type="text"
              class="form-input license-key-input"
              placeholder="${escapeHtml(t('licenseKeyPlaceholder', lang))}"
              autocomplete="off"
              spellcheck="false"
            />
          </div>
          <div>
            <button type="submit" class="btn btn-outline">
              ${icon('key', 'icon-sm')}
              ${escapeHtml(t('licenseActivateBtn', lang))}
            </button>
          </div>
        </form>
      </section>
    </div>
  `;

  container.querySelector('#license-preview-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const keyVal = container.querySelector('#license-key-input')?.value || '';
    const res = await verifyAndActivateKey(keyVal, inst?.id);
    if (!res.implemented) {
      showToast(t('licenseNotReadyToast', lang), 'info', 4200);
    }
  });
}
