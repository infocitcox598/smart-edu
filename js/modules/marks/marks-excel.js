/**
 * Smart Edu — SheetJS (.xlsx / .xls / .csv) Browser I/O Adapter for Marks Entry
 * Loads the self-hosted classic script ./assets/vendor/xlsx.core.min.js on demand
 * so there are ZERO bare module specifiers ("xlsx") — works identically in Vite dev,
 * production builds, GitHub Pages, Android WebView, and 100% offline PWA mode.
 */

import { aoaToCsvUtf8Bom } from './marks-excel-service.js';

const XLSX_SCRIPT_URL = './assets/vendor/xlsx.core.min.js';
let cachedXlsx = null;
let xlsxLoadPromise = null;

function getGlobalXlsx() {
  if (typeof window !== 'undefined' && window.XLSX?.utils && window.XLSX?.write) {
    return window.XLSX;
  }
  if (typeof globalThis !== 'undefined' && globalThis.XLSX?.utils && globalThis.XLSX?.write) {
    return globalThis.XLSX;
  }
  return null;
}

export function preloadXlsx() {
  const existing = getGlobalXlsx();
  if (existing) {
    cachedXlsx = existing;
    return Promise.resolve(existing);
  }
  if (cachedXlsx) return Promise.resolve(cachedXlsx);

  if (!xlsxLoadPromise) {
    xlsxLoadPromise = new Promise((resolve, reject) => {
      if (typeof document === 'undefined') {
        reject(new Error('Document is not available to load Excel engine.'));
        return;
      }

      const existingScript = document.querySelector('script[data-smartedu-xlsx]');
      if (existingScript) {
        existingScript.addEventListener('load', () => {
          const lib = getGlobalXlsx();
          if (lib) {
            cachedXlsx = lib;
            resolve(lib);
          } else {
            xlsxLoadPromise = null;
            reject(new Error('Excel engine loaded without window.XLSX.'));
          }
        }, { once: true });
        existingScript.addEventListener('error', () => {
          xlsxLoadPromise = null;
          reject(new Error('Failed to load Excel engine script.'));
        }, { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = XLSX_SCRIPT_URL;
      script.async = true;
      script.setAttribute('data-smartedu-xlsx', '1');
      script.onload = () => {
        const lib = getGlobalXlsx();
        if (lib) {
          cachedXlsx = lib;
          resolve(lib);
        } else {
          xlsxLoadPromise = null;
          reject(new Error('Excel engine loaded without window.XLSX.'));
        }
      };
      script.onerror = () => {
        xlsxLoadPromise = null;
        script.remove();
        reject(new Error('Failed to load local Excel library.'));
      };
      document.head.appendChild(script);
    });
  }
  return xlsxLoadPromise;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    try {
      document.body.removeChild(anchor);
    } catch { /* ignore */ }
    URL.revokeObjectURL(url);
  }, 1500);
}

function buildWorkbookBlob(XLSX, sheets) {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets || []) {
    const ws = XLSX.utils.aoa_to_sheet(sheet.aoa || []);
    if (Array.isArray(sheet.cols) && sheet.cols.length > 0) {
      ws['!cols'] = sheet.cols;
    }
    XLSX.utils.book_append_sheet(wb, ws, sheet.name || 'Sheet1');
  }
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/**
 * Downloads a multi-sheet .xlsx workbook using a reliable Blob <a download> trigger.
 * Fires synchronously when SheetJS is already preloaded (preserves mobile user gesture).
 */
export function downloadMarksExcelWorkbook({ filename, sheets }) {
  const safeName = filename || 'smart-edu-marks.xlsx';
  const ready = cachedXlsx || getGlobalXlsx();
  if (ready) {
    cachedXlsx = ready;
    const blob = buildWorkbookBlob(ready, sheets);
    triggerBlobDownload(blob, safeName);
    return Promise.resolve({ format: 'xlsx', filename: safeName });
  }
  return preloadXlsx().then((XLSX) => {
    const blob = buildWorkbookBlob(XLSX, sheets);
    triggerBlobDownload(blob, safeName);
    return { format: 'xlsx', filename: safeName };
  });
}

/**
 * Emergency fallback: downloads an Excel-compatible UTF-8 BOM CSV file if .xlsx
 * cannot load (e.g. offline before first asset load).
 */
export function downloadMarksCsvFallback({ filename, aoa }) {
  const csvName = String(filename || 'smart-edu-marks.csv').replace(/\.xlsx?$/i, '') + '.csv';
  const csvContent = aoaToCsvUtf8Bom(aoa || []);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, csvName);
  return { format: 'csv', filename: csvName };
}

/**
 * Reads the first non-empty worksheet of an uploaded .xlsx, .xls, or .csv File
 * into a 2D array (AOA) preserving Bengali UTF-8 text and numeric/string cell values.
 */
export async function readExcelFileToAoa(file) {
  if (!file) {
    throw new Error('No file selected.');
  }
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  if (!['xlsx', 'xls', 'csv', 'ods'].includes(ext)) {
    const err = new Error('Unsupported file type.');
    err.messageBn = 'অনুগ্রহ করে একটি .xlsx, .xls অথবা .csv ফাইল নির্বাচন করুন।';
    err.messageEn = 'Please select a valid .xlsx, .xls, or .csv file.';
    throw err;
  }

  const XLSX = await preloadXlsx();

  let workbook;
  if (ext === 'csv') {
    const text = await file.text();
    workbook = XLSX.read(text, { type: 'string', raw: true });
  } else {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(buffer, { type: 'array', raw: true });
  }

  const firstSheetName = workbook.SheetNames?.[0];
  if (!firstSheetName) {
    const err = new Error('Empty workbook.');
    err.messageBn = 'Excel ফাইলটি খালি। কোনো শিট পাওয়া যায়নি।';
    err.messageEn = 'The Excel file is empty (no sheets found).';
    throw err;
  }

  const sheet = workbook.Sheets[firstSheetName];
  const aoa = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
    raw: false,
  });

  return {
    sheetName: firstSheetName,
    sheetNames: workbook.SheetNames,
    aoa,
  };
}
