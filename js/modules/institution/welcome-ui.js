/**
 * Smart Edu — Welcome Screen & 3-Step Institution Setup Wizard
 */

import { escapeHtml, validateAndReadImage, isSafeImageDataUrl } from '../../core/security.js';
import { t, getInstitutionTypeLabel } from '../../core/i18n.js';
import { icon, showToast } from '../../core/utilities.js';
import { validateInstitutionData } from '../../core/validation.js';
import { createInitialInstitution } from './institution-service.js';
import { getState, setState, updatePreference } from '../../state.js';
import { APP_VERSION } from '../../core/db-schema.js';

let draft = {
  step: 1,
  nameBn: '',
  nameEn: '',
  type: 'school',
  code: '',
  eiin: '',
  academicYear: String(new Date().getFullYear()),
  address: '',
  mobile: '',
  email: '',
  principalName: '',
  logoDataUrl: null,
  signatureDataUrl: null,
  errors: {},
};

function renderControls(lang, theme) {
  return `
    <div class="welcome-controls">
      <div class="segmented" role="group" aria-label="${escapeHtml(t('settingLanguage', lang))}">
        <button type="button" class="segmented-btn ${lang === 'en' ? 'is-active' : ''}" data-set-lang="en">EN</button>
        <button type="button" class="segmented-btn ${lang === 'bn' ? 'is-active' : ''}" data-set-lang="bn">বাংলা</button>
      </div>
      <div class="segmented" role="group" aria-label="${escapeHtml(t('settingTheme', lang))}">
        <button type="button" class="segmented-btn ${theme === 'light' ? 'is-active' : ''}" data-set-theme="light" aria-label="${escapeHtml(t('lightMode', lang))}">
          ${icon('sun', 'icon-sm')}
        </button>
        <button type="button" class="segmented-btn ${theme === 'dark' ? 'is-active' : ''}" data-set-theme="dark" aria-label="${escapeHtml(t('darkMode', lang))}">
          ${icon('moon', 'icon-sm')}
        </button>
      </div>
    </div>
  `;
}

function bindTopControls(root) {
  root.querySelectorAll('[data-set-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updatePreference('language', btn.getAttribute('data-set-lang'));
    });
  });
  root.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updatePreference('theme', btn.getAttribute('data-set-theme'));
    });
  });
}

export function renderWelcomeScreen(container) {
  const state = getState();
  const lang = state.prefs.language;
  const theme = state.prefs.theme;

  container.innerHTML = `
    <div class="welcome-page">
      <header class="welcome-topbar">
        <div class="welcome-brand">
          <img src="./assets/icons/icon-96.png" alt="Smart Edu" width="38" height="38" class="welcome-brand-logo" />
          <span class="welcome-brand-name">${escapeHtml(t('appName', lang))}</span>
        </div>
        ${renderControls(lang, theme)}
      </header>

      <main class="welcome-main">
        <section class="welcome-copy">
          <div class="welcome-kicker">${escapeHtml(t('phaseLabel', lang))}</div>
          <h1 class="welcome-title">${escapeHtml(t('welcomeTitle', lang))}</h1>
          <p class="welcome-subtitle">${escapeHtml(t('welcomeSubtitle', lang))}</p>
          <p class="welcome-desc">${escapeHtml(t('welcomeDesc', lang))}</p>

          <div class="welcome-cta-row">
            <button type="button" class="btn btn-primary btn-lg" id="btn-start-setup">
              ${escapeHtml(t('startSetup', lang))}
              ${icon('arrowRight', 'icon-sm')}
            </button>
          </div>

          <div class="welcome-points">
            <div>
              <div class="welcome-point-title">${escapeHtml(t('welcomeFeature1Title', lang))}</div>
              <div class="welcome-point-desc">${escapeHtml(t('welcomeFeature1Desc', lang))}</div>
            </div>
            <div>
              <div class="welcome-point-title">${escapeHtml(t('welcomeFeature2Title', lang))}</div>
              <div class="welcome-point-desc">${escapeHtml(t('welcomeFeature2Desc', lang))}</div>
            </div>
            <div>
              <div class="welcome-point-title">${escapeHtml(t('welcomeFeature3Title', lang))}</div>
              <div class="welcome-point-desc">${escapeHtml(t('welcomeFeature3Desc', lang))}</div>
            </div>
          </div>
        </section>

        <aside class="welcome-media" aria-label="${escapeHtml(t('welcomeMediaTitle', lang))}">
          <img src="./assets/images/welcome-campus.jpg" alt="Educational institution campus courtyard" loading="eager" />
          <div class="welcome-media-scrim">
            <div class="welcome-media-title">${escapeHtml(t('welcomeMediaTitle', lang))}</div>
            <div class="welcome-media-desc">${escapeHtml(t('welcomeMediaDesc', lang))}</div>
          </div>
        </aside>
      </main>

      <footer class="welcome-footer">
        <span>${escapeHtml(t('welcomeFooterNote', lang))}</span>
        <span class="font-mono">v${escapeHtml(APP_VERSION)}</span>
      </footer>
    </div>
  `;

  bindTopControls(container);
  container.querySelector('#btn-start-setup')?.addEventListener('click', () => {
    draft.step = 1;
    setState({ onboardingMode: 'wizard' });
  });
}

function readStepFields(form) {
  const fields = ['nameBn', 'nameEn', 'code', 'eiin', 'academicYear', 'address', 'mobile', 'email', 'principalName'];
  for (const name of fields) {
    const input = form.elements[name];
    if (input) draft[name] = input.value;
  }
}

function validateCurrentStep(step, lang) {
  const required = t('valRequired', lang);
  const errors = {};

  if (step === 1) {
    if (!draft.nameBn.trim()) errors.nameBn = required;
    if (!draft.nameEn.trim()) errors.nameEn = required;
    if (!['school', 'madrasa', 'other'].includes(draft.type)) errors.type = required;
    const eiinClean = draft.eiin.trim();
    if (eiinClean && !/^\d{4,10}$/.test(eiinClean)) errors.eiin = t('valInvalidEiin', lang);
  } else if (step === 2) {
    if (!draft.address.trim()) errors.address = required;
    if (!draft.principalName.trim()) errors.principalName = required;
    const mobileClean = draft.mobile.trim();
    if (!mobileClean) {
      errors.mobile = required;
    } else if (!/^\d{7,15}$/.test(mobileClean.replace(/[\s\-+()]/g, ''))) {
      errors.mobile = t('valInvalidMobile', lang);
    }
    const emailClean = draft.email.trim();
    if (emailClean && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailClean)) {
      errors.email = t('valInvalidEmail', lang);
    }
  }

  draft.errors = errors;
  return Object.keys(errors).length === 0;
}

function renderFieldError(errors, name) {
  return errors[name] ? `<span class="form-error">${escapeHtml(errors[name])}</span>` : '';
}

function renderWizardStepContent(lang) {
  const e = draft.errors;
  if (draft.step === 1) {
    return `
      <div class="form-grid">
        <div class="form-field is-full">
          <label class="form-label" for="wiz-nameBn">${escapeHtml(t('fieldNameBn', lang))}<span class="form-required">*</span></label>
          <input id="wiz-nameBn" name="nameBn" type="text" class="form-input font-bn ${e.nameBn ? 'is-invalid' : ''}" value="${escapeHtml(draft.nameBn)}" placeholder="${escapeHtml(t('fieldNameBnPlaceholder', lang))}" required />
          ${renderFieldError(e, 'nameBn')}
        </div>

        <div class="form-field is-full">
          <label class="form-label" for="wiz-nameEn">${escapeHtml(t('fieldNameEn', lang))}<span class="form-required">*</span></label>
          <input id="wiz-nameEn" name="nameEn" type="text" class="form-input ${e.nameEn ? 'is-invalid' : ''}" value="${escapeHtml(draft.nameEn)}" placeholder="${escapeHtml(t('fieldNameEnPlaceholder', lang))}" required />
          ${renderFieldError(e, 'nameEn')}
        </div>

        <div class="form-field is-full">
          <span class="form-label">${escapeHtml(t('fieldType', lang))}<span class="form-required">*</span></span>
          <div class="choice-grid" role="radiogroup" aria-label="${escapeHtml(t('fieldType', lang))}">
            ${['school', 'madrasa', 'other'].map((typeId) => `
              <button type="button" class="choice-btn ${draft.type === typeId ? 'is-active' : ''}" data-inst-type="${typeId}" role="radio" aria-checked="${draft.type === typeId}">
                ${escapeHtml(getInstitutionTypeLabel(typeId, lang))}
              </button>
            `).join('')}
          </div>
          ${renderFieldError(e, 'type')}
        </div>

        <div class="form-field">
          <label class="form-label" for="wiz-code">${escapeHtml(t('fieldCode', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></label>
          <input id="wiz-code" name="code" type="text" class="form-input font-mono" value="${escapeHtml(draft.code)}" placeholder="${escapeHtml(t('fieldCodePlaceholder', lang))}" />
        </div>

        <div class="form-field">
          <label class="form-label" for="wiz-eiin">${escapeHtml(t('fieldEiin', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></label>
          <input id="wiz-eiin" name="eiin" type="text" inputmode="numeric" class="form-input font-mono ${e.eiin ? 'is-invalid' : ''}" value="${escapeHtml(draft.eiin)}" placeholder="${escapeHtml(t('fieldEiinPlaceholder', lang))}" />
          ${renderFieldError(e, 'eiin')}
        </div>

        <div class="form-field">
          <label class="form-label" for="wiz-year">${escapeHtml(t('fieldAcademicYear', lang))}</label>
          <input id="wiz-year" name="academicYear" type="text" class="form-input tabular-nums" value="${escapeHtml(draft.academicYear)}" placeholder="2026" />
          <span class="form-hint">${escapeHtml(t('fieldAcademicYearHint', lang))}</span>
        </div>
      </div>
    `;
  }

  if (draft.step === 2) {
    return `
      <div class="form-grid">
        <div class="form-field is-full">
          <label class="form-label" for="wiz-principal">${escapeHtml(t('fieldPrincipal', lang))}<span class="form-required">*</span></label>
          <input id="wiz-principal" name="principalName" type="text" class="form-input ${e.principalName ? 'is-invalid' : ''}" value="${escapeHtml(draft.principalName)}" placeholder="${escapeHtml(t('fieldPrincipalPlaceholder', lang))}" required />
          ${renderFieldError(e, 'principalName')}
        </div>

        <div class="form-field is-full">
          <label class="form-label" for="wiz-address">${escapeHtml(t('fieldAddress', lang))}<span class="form-required">*</span></label>
          <textarea id="wiz-address" name="address" class="form-textarea ${e.address ? 'is-invalid' : ''}" placeholder="${escapeHtml(t('fieldAddressPlaceholder', lang))}" required>${escapeHtml(draft.address)}</textarea>
          ${renderFieldError(e, 'address')}
        </div>

        <div class="form-field">
          <label class="form-label" for="wiz-mobile">${escapeHtml(t('fieldMobile', lang))}<span class="form-required">*</span></label>
          <input id="wiz-mobile" name="mobile" type="tel" class="form-input tabular-nums ${e.mobile ? 'is-invalid' : ''}" value="${escapeHtml(draft.mobile)}" placeholder="${escapeHtml(t('fieldMobilePlaceholder', lang))}" required />
          ${renderFieldError(e, 'mobile')}
        </div>

        <div class="form-field">
          <label class="form-label" for="wiz-email">${escapeHtml(t('fieldEmail', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></label>
          <input id="wiz-email" name="email" type="email" class="form-input ${e.email ? 'is-invalid' : ''}" value="${escapeHtml(draft.email)}" placeholder="${escapeHtml(t('fieldEmailPlaceholder', lang))}" />
          ${renderFieldError(e, 'email')}
        </div>
      </div>
    `;
  }

  return `
    <div class="stack-lg">
      <div class="form-grid">
        <div class="form-field">
          <span class="form-label">${escapeHtml(t('fieldLogo', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></span>
          <div class="upload-box">
            <div class="upload-preview">
              ${isSafeImageDataUrl(draft.logoDataUrl)
                ? `<img src="${draft.logoDataUrl}" alt="Institution logo preview" />`
                : icon('image', 'icon-lg')}
            </div>
            <div class="upload-meta">
              <div class="row-wrap">
                <label class="btn btn-outline btn-sm" for="wiz-logo-input">
                  ${icon('upload', 'icon-sm')}
                  ${escapeHtml(t('upload', lang))}
                </label>
                ${draft.logoDataUrl ? `<button type="button" class="btn btn-ghost btn-sm text-danger" id="wiz-logo-remove">${escapeHtml(t('remove', lang))}</button>` : ''}
              </div>
              <span class="upload-note">${escapeHtml(t('fieldLogoNote', lang))}</span>
              <input id="wiz-logo-input" type="file" class="upload-input" accept="image/png,image/jpeg,image/webp" />
            </div>
          </div>
        </div>

        <div class="form-field">
          <span class="form-label">${escapeHtml(t('fieldSignature', lang))}<span class="form-optional">(${escapeHtml(t('optional', lang))})</span></span>
          <div class="upload-box">
            <div class="upload-preview is-wide">
              ${isSafeImageDataUrl(draft.signatureDataUrl)
                ? `<img src="${draft.signatureDataUrl}" alt="Principal signature preview" />`
                : `<span class="text-muted" style="font-size:12px;">${escapeHtml(t('noSigUploaded', lang))}</span>`}
            </div>
            <div class="upload-meta">
              <div class="row-wrap">
                <label class="btn btn-outline btn-sm" for="wiz-sig-input">
                  ${icon('upload', 'icon-sm')}
                  ${escapeHtml(t('upload', lang))}
                </label>
                ${draft.signatureDataUrl ? `<button type="button" class="btn btn-ghost btn-sm text-danger" id="wiz-sig-remove">${escapeHtml(t('remove', lang))}</button>` : ''}
              </div>
              <span class="upload-note">${escapeHtml(t('fieldSignatureNote', lang))}</span>
              <input id="wiz-sig-input" type="file" class="upload-input" accept="image/png,image/jpeg,image/webp" />
            </div>
          </div>
        </div>
      </div>

      <hr class="divider" />

      <div class="kv-list">
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldNameBn', lang))}</span><span class="kv-value font-bn">${escapeHtml(draft.nameBn)}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldNameEn', lang))}</span><span class="kv-value">${escapeHtml(draft.nameEn)}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldType', lang))}</span><span class="kv-value">${escapeHtml(getInstitutionTypeLabel(draft.type, lang))}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldAcademicYear', lang))}</span><span class="kv-value tabular-nums">${escapeHtml(draft.academicYear)}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldPrincipal', lang))}</span><span class="kv-value">${escapeHtml(draft.principalName)}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldMobile', lang))}</span><span class="kv-value tabular-nums">${escapeHtml(draft.mobile)}</span></div>
        <div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldAddress', lang))}</span><span class="kv-value">${escapeHtml(draft.address)}</span></div>
        ${draft.eiin ? `<div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldEiin', lang))}</span><span class="kv-value font-mono">${escapeHtml(draft.eiin)}</span></div>` : ''}
        ${draft.code ? `<div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldCode', lang))}</span><span class="kv-value font-mono">${escapeHtml(draft.code)}</span></div>` : ''}
        ${draft.email ? `<div class="kv-row"><span class="kv-key">${escapeHtml(t('fieldEmail', lang))}</span><span class="kv-value">${escapeHtml(draft.email)}</span></div>` : ''}
      </div>
    </div>
  `;
}

export function renderSetupWizard(container) {
  const state = getState();
  const lang = state.prefs.language;
  const theme = state.prefs.theme;

  container.innerHTML = `
    <div class="wizard-page">
      <header class="welcome-topbar">
        <div class="welcome-brand">
          <img src="./assets/icons/icon-96.png" alt="Smart Edu" width="38" height="38" class="welcome-brand-logo" />
          <span class="welcome-brand-name">${escapeHtml(t('appName', lang))}</span>
        </div>
        ${renderControls(lang, theme)}
      </header>

      <main class="wizard-main">
        <div class="wizard-card">
          <div class="wizard-header">
            <h1 class="wizard-title">${escapeHtml(t('wizardTitle', lang))}</h1>
            <p class="wizard-subtitle">${escapeHtml(t('wizardSubtitle', lang))}</p>
          </div>

          <div class="wizard-steps" aria-label="Setup steps">
            ${[1, 2, 3].map((num) => `
              <div class="wizard-step ${draft.step === num ? 'is-active' : draft.step > num ? 'is-done' : ''}">
                <span class="wizard-step-num">${draft.step > num ? icon('check', 'icon-sm') : num}</span>
                <span>${escapeHtml(t(`step${num}Title`, lang))}</span>
              </div>
            `).join('')}
          </div>

          <form id="setup-wizard-form" novalidate>
            ${renderWizardStepContent(lang)}

            <div class="form-footer">
              <button type="button" class="btn btn-outline" id="wiz-back-btn">
                ${icon('arrowLeft', 'icon-sm')}
                ${escapeHtml(t('back', lang))}
              </button>
              <div class="form-footer-end">
                ${draft.step < 3
                  ? `<button type="submit" class="btn btn-primary" id="wiz-next-btn">${escapeHtml(t('next', lang))}${icon('arrowRight', 'icon-sm')}</button>`
                  : `<button type="submit" class="btn btn-primary" id="wiz-submit-btn">${icon('check', 'icon-sm')}${escapeHtml(t('completeSetup', lang))}</button>`
                }
              </div>
            </div>
          </form>
        </div>
      </main>
    </div>
  `;

  bindTopControls(container);
  const form = container.querySelector('#setup-wizard-form');

  container.querySelectorAll('[data-inst-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      readStepFields(form);
      draft.type = btn.getAttribute('data-inst-type');
      renderSetupWizard(container);
    });
  });

  container.querySelector('#wiz-back-btn')?.addEventListener('click', () => {
    readStepFields(form);
    if (draft.step === 1) {
      setState({ onboardingMode: 'welcome' });
    } else {
      draft.step -= 1;
      draft.errors = {};
      renderSetupWizard(container);
    }
  });

  container.querySelector('#wiz-logo-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const result = await validateAndReadImage(file, 'logo');
      draft.logoDataUrl = result.dataUrl;
      renderSetupWizard(container);
    } catch (err) {
      showToast(err.message, 'danger');
    }
  });

  container.querySelector('#wiz-logo-remove')?.addEventListener('click', () => {
    draft.logoDataUrl = null;
    renderSetupWizard(container);
  });

  container.querySelector('#wiz-sig-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const result = await validateAndReadImage(file, 'signature');
      draft.signatureDataUrl = result.dataUrl;
      renderSetupWizard(container);
    } catch (err) {
      showToast(err.message, 'danger');
    }
  });

  container.querySelector('#wiz-sig-remove')?.addEventListener('click', () => {
    draft.signatureDataUrl = null;
    renderSetupWizard(container);
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    readStepFields(form);

    if (draft.step < 3) {
      if (!validateCurrentStep(draft.step, lang)) {
        renderSetupWizard(container);
        return;
      }
      draft.step += 1;
      renderSetupWizard(container);
      return;
    }

    const fullCheck = validateInstitutionData(draft, lang);
    if (!fullCheck.valid) {
      draft.errors = fullCheck.errors;
      draft.step = (fullCheck.errors.nameBn || fullCheck.errors.nameEn || fullCheck.errors.type || fullCheck.errors.eiin) ? 1 : 2;
      renderSetupWizard(container);
      return;
    }

    const submitBtn = container.querySelector('#wiz-submit-btn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = t('saving', lang);
    }

    try {
      const { institution, currentYear } = await createInitialInstitution(draft);
      showToast(t('setupSuccessToast', lang), 'success');
      setState({
        institution,
        currentYear,
        route: 'dashboard',
      });
    } catch (err) {
      if (err.code === 'DUPLICATE_SETUP') {
        showToast(t('valDuplicateSetup', lang), 'warning');
      } else {
        showToast(t('profileSaveError', lang), 'danger');
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = t('completeSetup', lang);
      }
    }
  });
}
