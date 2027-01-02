/**
 * Smart Edu — SheetJS (.xlsx / .xls / .csv) Browser I/O Adapter for Marks Entry
 * Lazily preloads SheetJS when Marks Entry opens so:
 *  - App startup stays instant (never blocks boot screen)
 *  - Clicking "Download Sample" fires Blob <a download> synchronously inside the tap gesture
 *    (critical for mobile Chrome, iOS Safari, and Android WebView!)
 */

import { aoaToCsvUtf8Bom } from './marks-excel-service.js';

let cachedXlsx = null;
let xlsxModulePromise = null;

function resolveXlsxNamespace(mod) {
  if (mod?.utils && (mod?.write || mod?.read)) return mod;
  if (mod?.default?.utils && (mod?.default?.write || mod?.default?.read)) return mod.default;
  return mod?.default || mod;
}

export function preloadXlsx() {
  if (cachedXlsx) return Promise.resolve(cachedXlsx);
  if (!xlsxModulePromise) {
    xlsxModulePromise = import('xlsx')
      .then((mod) => {
        const resolved = resolveXlsxNamespace(mod);
        if (!resolved?.utils || !resolved?.write) {
          throw new Error('SheetJS module did not expose expected utils/write exports.');
        }
        cachedXlsx = resolved;
        return resolved;
      })
      .catch((err) => {
        xlsxModulePromise = null;
        throw err;
      });
  }
  return xlsxModulePromise;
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
  if (cachedXlsx) {
    const blob = buildWorkbookBlob(cachedXlsx, sheets);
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
 * cannot load (e.g. offline before SheetJS chunk was ever loaded).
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
