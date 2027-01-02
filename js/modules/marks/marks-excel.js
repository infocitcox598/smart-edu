/**
 * Smart Edu — SheetJS (.xlsx / .xls / .csv) Browser I/O Adapter for Marks Entry
 * Lazily loads SheetJS only when downloading/importing Excel so app startup stays instant
 * and 100% immune to dep-hash/cache delays on mobile networks.
 */

let xlsxModulePromise = null;

async function loadXlsx() {
  if (!xlsxModulePromise) {
    xlsxModulePromise = import('xlsx').then((mod) => (mod && mod.utils ? mod : mod?.default || mod));
  }
  return xlsxModulePromise;
}

/**
 * Downloads a multi-sheet .xlsx workbook generated from pure AOA definitions.
 */
export async function downloadMarksExcelWorkbook({ filename, sheets }) {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets || []) {
    const ws = XLSX.utils.aoa_to_sheet(sheet.aoa || []);
    if (Array.isArray(sheet.cols) && sheet.cols.length > 0) {
      ws['!cols'] = sheet.cols;
    }
    XLSX.utils.book_append_sheet(wb, ws, sheet.name || 'Sheet1');
  }
  XLSX.writeFile(wb, filename || 'smart-edu-marks.xlsx');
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

  const XLSX = await loadXlsx();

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
