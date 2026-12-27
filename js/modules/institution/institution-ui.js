/**
 * Smart Edu — Institution Profile Step-by-Step Editor Module
 * Guides administrators through 4 clear, professional steps:
 * 1. Basic Identity  2. Contact & Leadership  3. Logo & Signature  4. Review & Save
 */

import { escapeHtml, validateAndReadImage, isSafeImageDataUrl } from '../../core/security.js';
import { t, getInstitutionDisplayName, getInstitutionTypeLabel } from '../../core/i18n.js';
import { icon, showToast, formatDate, formatNumber } from '../../core/utilities.js';
import { validateInstitutionData } from '../../core/validation.js';
import { updateInstitutionProfile } from './institution-service.js';
import { getState, setState, formatPrefs } from '../../state.js';

const STEPS = [
  { id: 1, labelKey: 'profileStep1', descKey: 'profileStep1Desc' },
  { id: 2, labelKey: 'profileStep2', descKey: 'profileStep2Desc' },
  { id: 3, labelKey: 'profileStep3', descKey: 'profileStep3Desc' },
  { id: 4, labelKey: 'profileStep4', descKey: 'profileStep4Desc' },
];

const TRACKED_FIELDS = [
  'nameBn',
  'nameEn',
  'type',
  'code',
  'eiin',
  'academicYear',
  'address',
  'mobile',
  'email',
  'principalName',
  'logoDataUrl',
  'signatureDataUrl',
];

let editState = null;

function createBaseState(institution, currentYear) {
  return {
    _id: institution?.id || '',
    _updatedAt: institution?.updatedAt || '',
    step: 1,
    nameBn: institution?.nameBn || '',
    nameEn: institution?.nameEn || '',
    type: institution?.type || 'school',
    code: institution?.code || '',
    eiin: institution?.eiin || '',
    academicYear: currentYear?.name || String(new Date().getFullYear()),
    address: institution?.address || '',
    mobile: institution?.mobile || '',
    email: institution?.email || '',
    principalName: institution?.principalName || '',
    logoDataUrl: institution?.logoDataUrl || null,
    signatureDataUrl: institution?.signatureDataUrl || null,
    errors: {},
  };
}

function hasUnsavedChanges(draft, institution, currentYear) {
  const baseline = createBaseState(institution, currentYear);
  return TRACKED_FIELDS.some((key) => (draft[key] || '') !== (baseline[key] || ''));
}

function computeCompleteness(draft) {
  const checks = [
    Boolean(draft.nameBn?.trim()),
    Boolean(draft.nameEn?.trim()),
    Boolean(draft.type),
    Boolean(draft.code?.trim()),
    Boolean(draft.eiin?.trim()),
    Boolean(draft.academicYear?.trim()),
    Boolean(draft.principalName?.trim()),
    Boolean(draft.mobile?.trim()),
    Boolean(draft.email?.trim()),
    Boolean(draft.address?.trim()),
    Boolean(isSafeImageDataUrl(draft.logoDataUrl)),
    Boolean(isSafeImageDataUrl(draft.signatureDataUrl)),
  ];
  const filled = checks.filter(Boolean).length;
  const total = checks.length;
  return { filled, total, percent: Math.round((filled / total) * 100) };
}

function validateStepFields(draft, step, lang) {
  const full = validateInstitutionData(draft, lang);
  const stepFields = {
    1: ['nameBn', 'nameEn', 'type', 'eiin'],
    2: ['principalName', 'mobile', 'email', 'address'],
    3: [],
    4: Object.keys(full.errors),
  };
  const relevant = {};
  for (const field of stepFields[step] || []) {
    if (full.errors[field]) relevant[field] = full.errors[field];
  }
  return { valid: Object.keys(relevant).length === 0, errors: relevant, allErrors: full.errors };
}

function getStepStatus(draft, stepId, lang) {
  const errKeys = Object.keys(draft.errors || {});
  const stepFieldMap = {
    1: ['nameBn', 'nameEn', 'type', 'eiin'],
    2: ['principalName', 'mobile', 'email', 'address'],
    3: [],
    4: [],
  };
  if (stepFieldMap[stepId]?.some((f) => errKeys.includes(f))) {
    return 'error';
  }
  if (stepId === 1 || stepId === 2) {
    return validateStepFields(draft, stepId, lang).valid ? 'valid' : 'idle';
  }
  if (stepId === 3) {
    return (isSafeImageDataUrl(draft.logoDataUrl) && isSafeImageDataUrl(draft.signatureDataUrl)) ? 'valid' : 'idle';
  }
  return validateInstitutionData(draft, lang).valid ? 'valid' : 'idle';
}

function renderFieldError(errors, field) {
  return errors[field] ? `<span class="form-error">${escapeHtml(errors[field])}</span>` : '';
}

function renderLetterheadPreview(draft, lang) {
  const logoSrc = isSafeImageDataUrl(draft.logoDataUrl)
    ? draft.logoDataUrl
    : './assets/icons/icon-96.png';
  const metaParts = [
    draft.address?.trim() || '',
    draft.eiin?.trim() ? `EIIN: ${draft.eiin.trim()}` : '',
    draft.code?.trim() ? `Code: ${draft.code.trim()}` : '',
    draft.mobile?.trim() || '',
  ].filter(Boolean);

  return `
    <div style="margin-top: 24px;">
      <div class="card-title" style="font-size: 0.9375rem;">${escapeHtml(t('letterheadPreviewTitle', lang))}</div>
      <p class="card-desc">${escapeHtml(t('letterheadPreviewDesc', lang))}</p>
      <div class="letterhead-preview" aria-label="${escapeHtml(t('letterheadPreviewTitle', lang))}">
        <div class="letterhead-head">
          <img class="letterhead-logo" src="${logoSrc}" alt="Institution logo preview" />
          <div class="letterhead-titles">
            <div class="letterhead-name-bn">${escapeHtml(draft.nameBn || t('fieldNameBnPlaceholder', lang))}</div>
            <div class="letterhead-name-en">${escapeHtml(draft.nameEn || t('fieldNameEnPlaceholder', lang))}</div>
            ${metaParts.length > 0 ? `<div class="letterhead-meta">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
          </div>
        </div>
        <div class="letterhead-footer">
          <div class="letterhead-sig-block">
            ${isSafeImageDataUrl(draft.signatureDataUrl)
              ? `<img class="letterhead-sig-img" src="${draft.signatureDataUrl}" alt="Principal signature preview" />`
              : `<div class="letterhead-sig-space"></div>`}
            <div class="letterhead-sig-line">${escapeHtml(draft.principalName || t('letterheadSigLabel', lang))}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderStepBody(draft, lang) {
  const e = draft.errors || {};

  if (draft.step === 1) {
    return `
      <div class="form-grid">
        <div class="form-field">
          <label class="form-label" for="inst-nameBn">${escapeHtml(t('fieldNameBn', lang))}<span class="form-required">*</span></label>
          <input id="inst-nameBn" name="nameBn" type="text" class="form-input font-bn ${e.nameBn ? 'is-invalid' : ''}" value="${escapeHtml(draft.nameBn)}" placeholder="${escapeHtml(t('fieldNameBnPlaceholder', lang))}" required />
          ${renderFieldError(e, 'nameBn')}
        </div>

        <div class="form-field">
          <label class="form-label" for="inst-nameEn">${escapeHtml(t('fieldNameEn', lang))}<span class="form-required">*</span></label>
          <input id="inst-nameEn" name="nameEn" type="text" class="form-input ${e.nameEn ? 'is-invalid' : ''}" value="${escapeHtml(draft.nameEn)}" placeholder="${escapeHtml(t('fieldNameEnPlaceholder', lang))}" required />
          ${renderFieldError(e, 'nameEn')}
        </div>

        <div class="form-field is-full">
          <span class="form-label">${escapeHtml(t('fieldType', lang))}<span class="form-required">*</span></span>
          <div class="choice-grid" role="radiogroup" aria-label="${escapeHtml(t('fieldType', lang))}">
            ${['school', 'madrasa', 'other'].map((typeId) => `
              <button type="button" class="choice-btn ${draft.type === typeId ? 'is-active' : ''}" data-profile-type="${typeId}" role="radio" aria-checked="${draft.type === typeId}">
                ${escapeHtml(getInstitutionTypeLabel(typeId, lang))}
              </button>
            `).join('')}
          </div>
          ${renderFieldError(e, 'type')}
        </div>

        <div class="form-field">
          <label class="form-label" for="inst-code">${escapeHtml(t('fieldCode', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></label>
          <input id="inst-code" name="code" type="text" class="form-input font-mono" value="${escapeHtml(draft.code)}" placeholder="${escapeHtml(t('fieldCodePlaceholder', lang))}" />
        </div>

        <div class="form-field">
          <label class="form-label" for="inst-eiin">${escapeHtml(t('fieldEiin', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></label>
          <input id="inst-eiin" name="eiin" type="text" inputmode="numeric" class="form-input font-mono ${e.eiin ? 'is-invalid' : ''}" value="${escapeHtml(draft.eiin)}" placeholder="${escapeHtml(t('fieldEiinPlaceholder', lang))}" />
          ${renderFieldError(e, 'eiin')}
        </div>

        <div class="form-field">
          <label class="form-label" for="inst-year">${escapeHtml(t('fieldAcademicYear', lang))}</label>
          <input id="inst-year" name="academicYear" type="text" class="form-input tabular-nums" value="${escapeHtml(draft.academicYear)}" placeholder="2026" />
          <span class="form-hint">${escapeHtml(t('fieldAcademicYearHint', lang))}</span>
        </div>
      </div>
    `;
  }

  if (draft.step === 2) {
    return `
      <div class="form-grid">
        <div class="form-field is-full">
          <label class="form-label" for="inst-principal">${escapeHtml(t('fieldPrincipal', lang))}<span class="form-required">*</span></label>
          <input id="inst-principal" name="principalName" type="text" class="form-input ${e.principalName ? 'is-invalid' : ''}" value="${escapeHtml(draft.principalName)}" placeholder="${escapeHtml(t('fieldPrincipalPlaceholder', lang))}" required />
          ${renderFieldError(e, 'principalName')}
        </div>

        <div class="form-field">
          <label class="form-label" for="inst-mobile">${escapeHtml(t('fieldMobile', lang))}<span class="form-required">*</span></label>
          <input id="inst-mobile" name="mobile" type="tel" class="form-input tabular-nums ${e.mobile ? 'is-invalid' : ''}" value="${escapeHtml(draft.mobile)}" placeholder="${escapeHtml(t('fieldMobilePlaceholder', lang))}" required />
          ${renderFieldError(e, 'mobile')}
        </div>

        <div class="form-field">
          <label class="form-label" for="inst-email">${escapeHtml(t('fieldEmail', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></label>
          <input id="inst-email" name="email" type="email" class="form-input ${e.email ? 'is-invalid' : ''}" value="${escapeHtml(draft.email)}" placeholder="${escapeHtml(t('fieldEmailPlaceholder', lang))}" />
          ${renderFieldError(e, 'email')}
        </div>

        <div class="form-field is-full">
          <label class="form-label" for="inst-address">${escapeHtml(t('fieldAddress', lang))}<span class="form-required">*</span></label>
          <textarea id="inst-address" name="address" class="form-textarea ${e.address ? 'is-invalid' : ''}" placeholder="${escapeHtml(t('fieldAddressPlaceholder', lang))}" required>${escapeHtml(draft.address)}</textarea>
          ${renderFieldError(e, 'address')}
        </div>
      </div>
    `;
  }

  if (draft.step === 3) {
    return `
      <div class="form-grid">
        <div class="form-field">
          <span class="form-label">${escapeHtml(t('fieldLogo', lang))}</span>
          <div class="upload-box">
            <div class="upload-preview">
              ${isSafeImageDataUrl(draft.logoDataUrl)
                ? `<img src="${draft.logoDataUrl}" alt="Logo preview" />`
                : icon('image', 'icon-lg')}
            </div>
            <div class="upload-meta">
              <div class="row-wrap">
                <label class="btn btn-outline btn-sm" for="prof-logo-input">${icon('upload', 'icon-sm')}${escapeHtml(t('upload', lang))}</label>
                ${draft.logoDataUrl ? `<button type="button" class="btn btn-ghost btn-sm text-danger" id="prof-logo-remove">${escapeHtml(t('remove', lang))}</button>` : ''}
              </div>
              <span class="upload-note">${escapeHtml(t('fieldLogoNote', lang))}</span>
              <input id="prof-logo-input" type="file" class="upload-input" accept="image/png,image/jpeg,image/webp" />
            </div>
          </div>
        </div>

        <div class="form-field">
          <span class="form-label">${escapeHtml(t('fieldSignature', lang))}</span>
          <div class="upload-box">
            <div class="upload-preview is-wide">
              ${isSafeImageDataUrl(draft.signatureDataUrl)
                ? `<img src="${draft.signatureDataUrl}" alt="Signature preview" />`
                : `<span class="text-muted" style="font-size:12px;">${escapeHtml(t('noSigUploaded', lang))}</span>`}
            </div>
            <div class="upload-meta">
              <div class="row-wrap">
                <label class="btn btn-outline btn-sm" for="prof-sig-input">${icon('upload', 'icon-sm')}${escapeHtml(t('upload', lang))}</label>
                ${draft.signatureDataUrl ? `<button type="button" class="btn btn-ghost btn-sm text-danger" id="prof-sig-remove">${escapeHtml(t('remove', lang))}</button>` : ''}
              </div>
              <span class="upload-note">${escapeHtml(t('fieldSignatureNote', lang))}</span>
              <input id="prof-sig-input" type="file" class="upload-input" accept="image/png,image/jpeg,image/webp" />
            </div>
          </div>
        </div>
      </div>

      ${renderLetterheadPreview(draft, lang)}
    `;
  }

  // Step 4: Review & Save Summary
  return `
    <div class="review-section">
      <div class="review-section-head">
        <h3 class="review-section-title">${escapeHtml(t('profileStep1', lang))}</h3>
        <button type="button" class="btn btn-ghost btn-sm" data-goto-step="1">${icon('edit', 'icon-sm')}${escapeHtml(t('edit', lang))}</button>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldNameBn', lang))}</span><span class="kv-value font-bn">${escapeHtml(draft.nameBn || '—')}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldNameEn', lang))}</span><span class="kv-value">${escapeHtml(draft.nameEn || '—')}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldType', lang))}</span><span class="kv-value">${escapeHtml(getInstitutionTypeLabel(draft.type, lang))}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldCode', lang))}</span><span class="kv-value font-mono">${escapeHtml(draft.code || '—')}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldEiin', lang))}</span><span class="kv-value font-mono">${escapeHtml(draft.eiin || '—')}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldAcademicYear', lang))}</span><span class="kv-value tabular-nums">${escapeHtml(draft.academicYear || '—')}</span></div>
      </div>
    </div>

    <div class="review-section">
      <div class="review-section-head">
        <h3 class="review-section-title">${escapeHtml(t('profileStep2', lang))}</h3>
        <button type="button" class="btn btn-ghost btn-sm" data-goto-step="2">${icon('edit', 'icon-sm')}${escapeHtml(t('edit', lang))}</button>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldPrincipal', lang))}</span><span class="kv-value">${escapeHtml(draft.principalName || '—')}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldMobile', lang))}</span><span class="kv-value tabular-nums">${escapeHtml(draft.mobile || '—')}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldEmail', lang))}</span><span class="kv-value">${escapeHtml(draft.email || '—')}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldAddress', lang))}</span><span class="kv-value">${escapeHtml(draft.address || '—')}</span></div>
      </div>
    </div>

    <div class="review-section">
      <div class="review-section-head">
        <h3 class="review-section-title">${escapeHtml(t('profileStep3', lang))}</h3>
        <button type="button" class="btn btn-ghost btn-sm" data-goto-step="3">${icon('edit', 'icon-sm')}${escapeHtml(t('edit', lang))}</button>
      </div>
      <div class="review-assets">
        <div class="review-asset-item">
          <span>${escapeHtml(t('fieldLogo', lang))}</span>
          <div class="upload-preview">
            ${isSafeImageDataUrl(draft.logoDataUrl)
              ? `<img src="${draft.logoDataUrl}" alt="Logo preview" />`
              : icon('image', 'icon-lg')}
          </div>
        </div>
        <div class="review-asset-item">
          <span>${escapeHtml(t('fieldSignature', lang))}</span>
          <div class="upload-preview is-wide">
            ${isSafeImageDataUrl(draft.signatureDataUrl)
              ? `<img src="${draft.signatureDataUrl}" alt="Signature preview" />`
              : `<span class="text-muted" style="font-size:12px;">${escapeHtml(t('noSigUploaded', lang))}</span>`}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderInstitutionModule(container) {
  const state = getState();
  const lang = state.prefs.language;
  const numFmt = state.prefs.numberFormat;
  const institution = state.institution;
  const currentYear = state.currentYear;

  if (!institution) {
    container.innerHTML = `<div class="card"><div class="empty-state"><p>${escapeHtml(t('notConfigured', lang))}</p></div></div>`;
    return;
  }

  if (!editState || editState._id !== institution.id) {
    editState = createBaseState(institution, currentYear);
  }

  const activeStepMeta = STEPS.find((s) => s.id === editState.step) || STEPS[0];
  const displayName = getInstitutionDisplayName(editState, lang, state.prefs.instDisplay);
  const altName = lang === 'bn' ? editState.nameEn : editState.nameBn;
  const isDirty = hasUnsavedChanges(editState, institution, currentYear);
  const completeness = computeCompleteness(editState);

  container.innerHTML = `
    <div class="page-header">
      <div class="page-header-text">
        <h1 class="page-title">${escapeHtml(t('profileTitle', lang))}</h1>
        <p class="page-subtitle">${escapeHtml(t('profileSubtitle', lang))}</p>
      </div>
      <div class="page-actions">
        ${isDirty ? `
          <button type="button" class="btn btn-outline btn-sm" id="prof-discard-top">
            ${escapeHtml(t('profileResetBtn', lang))}
          </button>
        ` : ''}
      </div>
    </div>

    <section class="profile-hero-card" aria-label="Institution summary and steps">
      <div class="profile-hero-top">
        <div class="profile-logo-box">
          ${isSafeImageDataUrl(editState.logoDataUrl)
            ? `<img src="${editState.logoDataUrl}" alt="${escapeHtml(displayName)}" />`
            : `<img src="./assets/icons/icon-96.png" alt="Smart Edu" />`}
        </div>
        <div class="profile-hero-info">
          <h2 class="profile-hero-name">${escapeHtml(displayName)}</h2>
          ${altName && altName !== displayName ? `<div class="profile-hero-name-alt">${escapeHtml(altName)}</div>` : ''}
          <div class="meta-line" style="margin-top: 6px;">
            <span>${escapeHtml(getInstitutionTypeLabel(editState.type, lang))}</span>
            ${editState.eiin ? `<span class="meta-sep">·</span><span class="font-mono">EIIN: ${escapeHtml(editState.eiin)}</span>` : ''}
            ${editState.code ? `<span class="meta-sep">·</span><span class="font-mono">${escapeHtml(editState.code)}</span>` : ''}
            <span class="meta-sep">·</span>
            <span>${escapeHtml(t('fieldAcademicYear', lang))}: ${escapeHtml(editState.academicYear || '—')}</span>
          </div>
          <div class="meta-line" style="margin-top: 4px;">
            <span>${escapeHtml(t('lastUpdatedLabel', lang))}: ${escapeHtml(formatDate(institution.updatedAt, { ...formatPrefs(state), includeTime: true }))}</span>
          </div>
        </div>

        <div class="profile-hero-progress">
          <div class="profile-progress-head">
            <span>${escapeHtml(t('profileCompleteness', lang))}</span>
            <strong>${escapeHtml(formatNumber(completeness.percent, numFmt))}%</strong>
          </div>
          <div class="profile-progress-track" aria-hidden="true">
            <div class="profile-progress-fill ${completeness.percent === 100 ? 'is-complete' : ''}" style="width: ${completeness.percent}%;"></div>
          </div>
          <span class="form-hint tabular-nums">
            ${escapeHtml(formatNumber(completeness.filled, numFmt))}/${escapeHtml(formatNumber(completeness.total, numFmt))} ${escapeHtml(t('profileFieldsFilled', lang))}
          </span>
        </div>
      </div>

      <nav class="profile-stepper" aria-label="Institution profile steps">
        ${STEPS.map((step) => {
          const status = getStepStatus(editState, step.id, lang);
          const isActive = editState.step === step.id;
          return `
            <button
              type="button"
              class="profile-step-btn ${isActive ? 'is-active' : ''} ${status === 'valid' ? 'is-valid' : ''} ${status === 'error' ? 'is-has-error' : ''}"
              data-goto-step="${step.id}"
              ${isActive ? 'aria-current="step"' : ''}
            >
              <span class="profile-step-badge">
                ${status === 'valid' && !isActive ? icon('check', 'icon-sm') : escapeHtml(formatNumber(step.id, numFmt))}
              </span>
              <span class="profile-step-copy">
                <span class="profile-step-index">${lang === 'bn' ? `ধাপ ${formatNumber(step.id, 'bn')}` : `Step ${step.id}`}</span>
                <span class="profile-step-label">${escapeHtml(t(step.labelKey, lang))}</span>
              </span>
            </button>
          `;
        }).join('')}
      </nav>
    </section>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(t(activeStepMeta.labelKey, lang))}</h2>
          <p class="card-desc">${escapeHtml(t(activeStepMeta.descKey, lang))}</p>
        </div>
        <div class="profile-status-line ${isDirty ? 'is-dirty' : ''}">
          ${icon(isDirty ? 'alertTriangle' : 'checkCircle', 'icon-sm')}
          <span>${escapeHtml(isDirty ? t('profileUnsaved', lang) : t('profileSavedState', lang))}</span>
        </div>
      </div>

      <form id="institution-edit-form" novalidate>
        ${renderStepBody(editState, lang)}

        <div class="form-footer">
          <button type="button" class="btn btn-outline" id="prof-prev-btn" ${editState.step === 1 ? 'disabled' : ''}>
            ${icon('arrowLeft', 'icon-sm')}
            ${escapeHtml(t('back', lang))}
          </button>

          <div class="form-footer-end">
            ${editState.step < 4 ? `
              <button type="button" class="btn btn-outline" id="prof-save-now-btn">
                ${icon('check', 'icon-sm')}
                ${escapeHtml(t('save', lang))}
              </button>
              <button type="submit" class="btn btn-primary" id="prof-next-btn">
                ${escapeHtml(t('next', lang))}
                ${icon('arrowRight', 'icon-sm')}
              </button>
            ` : `
              <button type="submit" class="btn btn-primary" id="prof-save-btn">
                ${icon('check', 'icon-sm')}
                ${escapeHtml(t('save', lang))}
              </button>
            `}
          </div>
        </div>
      </form>
    </section>
  `;

  const form = container.querySelector('#institution-edit-form');
  const syncFormFields = () => {
    if (!form) return;
    ['nameBn', 'nameEn', 'code', 'eiin', 'academicYear', 'address', 'mobile', 'email', 'principalName'].forEach((k) => {
      if (form.elements[k]) editState[k] = form.elements[k].value;
    });
  };

  const performSave = async (triggerBtn) => {
    syncFormFields();
    const check = validateInstitutionData(editState, lang);
    if (!check.valid) {
      editState.errors = check.errors;
      const errKeys = Object.keys(check.errors);
      if (errKeys.some((k) => ['nameBn', 'nameEn', 'type', 'eiin'].includes(k))) {
        editState.step = 1;
      } else if (errKeys.some((k) => ['principalName', 'mobile', 'email', 'address'].includes(k))) {
        editState.step = 2;
      }
      renderInstitutionModule(container);
      return;
    }

    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = t('saving', lang);
    }

    try {
      const result = await updateInstitutionProfile(institution.id, editState);
      const keepStep = editState.step;
      editState = { ...createBaseState(result.institution, result.currentYear), step: keepStep };
      showToast(t('profileUpdatedToast', lang), 'success');
      setState({
        institution: result.institution,
        currentYear: result.currentYear,
      });
    } catch {
      showToast(t('profileSaveError', lang), 'danger');
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = t('save', lang);
      }
    }
  };

  // Clickable step tabs & review Edit links
  container.querySelectorAll('[data-goto-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncFormFields();
      const targetStep = Number(btn.getAttribute('data-goto-step'));
      if (targetStep >= 1 && targetStep <= 4) {
        editState.step = targetStep;
        renderInstitutionModule(container);
      }
    });
  });

  // Institution Type selector (Step 1)
  container.querySelectorAll('[data-profile-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncFormFields();
      editState.type = btn.getAttribute('data-profile-type');
      renderInstitutionModule(container);
    });
  });

  // Logo upload & remove (Step 3)
  container.querySelector('#prof-logo-input')?.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    syncFormFields();
    try {
      const res = await validateAndReadImage(file, 'logo');
      editState.logoDataUrl = res.dataUrl;
      renderInstitutionModule(container);
    } catch (err) {
      showToast(err.message, 'danger');
    }
  });

  container.querySelector('#prof-logo-remove')?.addEventListener('click', () => {
    syncFormFields();
    editState.logoDataUrl = null;
    renderInstitutionModule(container);
  });

  // Signature upload & remove (Step 3)
  container.querySelector('#prof-sig-input')?.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    syncFormFields();
    try {
      const res = await validateAndReadImage(file, 'signature');
      editState.signatureDataUrl = res.dataUrl;
      renderInstitutionModule(container);
    } catch (err) {
      showToast(err.message, 'danger');
    }
  });

  container.querySelector('#prof-sig-remove')?.addEventListener('click', () => {
    syncFormFields();
    editState.signatureDataUrl = null;
    renderInstitutionModule(container);
  });

  // Back button
  container.querySelector('#prof-prev-btn')?.addEventListener('click', () => {
    syncFormFields();
    if (editState.step > 1) {
      editState.step -= 1;
      renderInstitutionModule(container);
    }
  });

  // Save directly from any step
  container.querySelector('#prof-save-now-btn')?.addEventListener('click', (ev) => {
    performSave(ev.currentTarget);
  });

  // Discard unsaved changes
  container.querySelector('#prof-discard-top')?.addEventListener('click', () => {
    const keepStep = editState.step;
    editState = { ...createBaseState(institution, currentYear), step: keepStep };
    renderInstitutionModule(container);
  });

  // Form submit: advance step (1 -> 2 -> 3 -> 4) or save on step 4
  form?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    syncFormFields();

    if (editState.step < 4) {
      const stepCheck = validateStepFields(editState, editState.step, lang);
      if (!stepCheck.valid) {
        editState.errors = { ...editState.errors, ...stepCheck.errors };
        renderInstitutionModule(container);
        return;
      }
      // Clear errors for the completed step
      const cleared = { ...editState.errors };
      if (editState.step === 1) ['nameBn', 'nameEn', 'type', 'eiin'].forEach((k) => delete cleared[k]);
      if (editState.step === 2) ['principalName', 'mobile', 'email', 'address'].forEach((k) => delete cleared[k]);
      editState.errors = cleared;
      editState.step += 1;
      renderInstitutionModule(container);
      return;
    }

    await performSave(container.querySelector('#prof-save-btn'));
  });
}
