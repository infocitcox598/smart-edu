/**
 * Smart Edu — Security & File Integrity Utilities
 * Provides safe HTML escaping, image upload validation, JSON backup checks,
 * and SHA-256 digest generation using the browser Web Crypto API.
 */

const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB
const MAX_SIGNATURE_BYTES = 512 * 1024; // 512 KB
const MAX_BACKUP_BYTES = 25 * 1024 * 1024; // 25 MB

/**
 * Escapes untrusted strings before inserting into HTML templates.
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates that a data URL is strictly an allowed raster image type.
 */
export function isSafeImageDataUrl(value) {
  if (!value || typeof value !== 'string') return false;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value.trim());
}

/**
 * Reads and verifies an uploaded image file (logo or signature).
 * Ensures MIME type, size limit, and real browser image decoding.
 */
export function validateAndReadImage(file, kind = 'logo') {
  const maxBytes = kind === 'signature' ? MAX_SIGNATURE_BYTES : MAX_LOGO_BYTES;

  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No file selected.'));
      return;
    }

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      reject(new Error('Only PNG, JPEG, or WebP images are allowed.'));
      return;
    }

    if (file.size > maxBytes) {
      const limitLabel = kind === 'signature' ? '512 KB' : '1 MB';
      reject(new Error(`Image file exceeds the ${limitLabel} size limit.`));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      if (!isSafeImageDataUrl(result)) {
        reject(new Error('Invalid image encoding detected.'));
        return;
      }

      // Decode the image to confirm it is not corrupted or disguised
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth < 16 || img.naturalHeight < 16) {
          reject(new Error('Image dimensions are too small (minimum 16x16 px).'));
          return;
        }
        resolve({
          dataUrl: result,
          width: img.naturalWidth,
          height: img.naturalHeight,
          type: file.type,
          size: file.size,
          name: file.name,
        });
      };
      img.onerror = () => reject(new Error('The selected file is not a valid readable image.'));
      img.src = result;
    };

    reader.readAsDataURL(file);
  });
}

/**
 * Validates and parses a JSON backup file before schema verification.
 */
export function validateAndReadBackupFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No backup file selected.'));
      return;
    }

    const lowerName = (file.name || '').toLowerCase();
    const validType = file.type === 'application/json' || lowerName.endsWith('.json');
    if (!validType) {
      reject(new Error('Please select a valid .json Smart Edu backup file.'));
      return;
    }

    if (file.size === 0) {
      reject(new Error('The selected backup file is empty.'));
      return;
    }

    if (file.size > MAX_BACKUP_BYTES) {
      reject(new Error('Backup file exceeds the 25 MB safety limit.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read backup file from device.'));
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new Error('Backup file structure is invalid.'));
          return;
        }
        resolve({
          parsed,
          sizeBytes: file.size,
          fileName: file.name,
        });
      } catch {
        reject(new Error('Backup file contains malformed JSON and cannot be restored.'));
      }
    };
    reader.readAsText(file, 'utf-8');
  });
}

/**
 * Computes a SHA-256 hex digest for backup integrity checking.
 * Returns null gracefully if SubtleCrypto is unavailable in insecure contexts.
 */
export async function computeSha256(text) {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const data = new TextEncoder().encode(text);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    return null;
  }
  return null;
}
