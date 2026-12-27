/**
 * Smart Edu — License Activation Module (Placeholder Architecture)
 * IMPORTANT: No fake license verification or hardcoded signing secrets exist here.
 * Real cryptographic offline verification (e.g., Ed25519 signed keys issued per
 * institution ID) will be plugged into this contract in a dedicated future phase.
 */

export const LICENSE_STATUS = {
  UNCONFIGURED: 'unconfigured_phase_01',
};

export async function getLicenseStatus(institutionId = null) {
  return {
    active: false,
    status: LICENSE_STATUS.UNCONFIGURED,
    institutionId,
    plan: null,
    expiresAt: null,
    message: 'License verification is scheduled for a future phase.',
  };
}

/**
 * Contract placeholder for future manual offline license key activation.
 */
export async function verifyAndActivateKey(_licenseKey, _institutionId) {
  return {
    ok: false,
    implemented: false,
    reason: 'NOT_IMPLEMENTED',
  };
}
