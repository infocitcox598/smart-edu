/**
 * Smart Edu — Reusable "Coming in Next Update" Module Screen
 */

import { escapeHtml } from '../core/security.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/utilities.js';
import { navigate } from '../router.js';
import { getState } from '../state.js';

export function renderComingSoonModule(container, { titleKey, iconName, summaryEn, summaryBn, plannedItemsEn, plannedItemsBn }) {
  const lang = getState().prefs.language;
  const title = t(titleKey, lang);
  const summary = lang === 'bn' ? summaryBn : summaryEn;
  const planned = lang === 'bn' ? plannedItemsBn : plannedItemsEn;

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(title)}</h1>
        <p class="page-subtitle">${escapeHtml(t('comingSoonTag', lang))}</p>
      </div>
    </div>

    <section class="coming-soon-panel">
      <div class="coming-soon-icon">${icon(iconName, 'icon-lg')}</div>
      <div class="coming-soon-kicker">${escapeHtml(t('comingSoonTag', lang))}</div>
      <h2 class="coming-soon-title">${escapeHtml(title)}</h2>
      <p class="coming-soon-desc">${escapeHtml(summary)}</p>

      ${Array.isArray(planned) && planned.length > 0 ? `
        <ul class="coming-soon-list">
          ${planned.map((item) => `
            <li>
              <span class="text-royal">${icon('check', 'icon-sm')}</span>
              <span>${escapeHtml(item)}</span>
            </li>
          `).join('')}
        </ul>
      ` : ''}

      <div style="margin-top: 12px;">
        <button type="button" class="btn btn-outline" id="btn-back-dashboard">
          ${icon('arrowLeft', 'icon-sm')}
          ${escapeHtml(t('navDashboard', lang))}
        </button>
      </div>
    </section>
  `;

  container.querySelector('#btn-back-dashboard')?.addEventListener('click', () => navigate('dashboard'));
}
