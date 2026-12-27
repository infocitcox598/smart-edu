/**
 * Smart Edu — Central Hash-Based Router
 * Keeps navigation reliable offline, on static hosts, and inside iframes.
 */

export const ROUTES = [
  { id: 'dashboard', group: 'main', labelKey: 'navDashboard', icon: 'dashboard', ready: true },
  { id: 'institution', group: 'main', labelKey: 'navInstitution', icon: 'building', ready: true },
  { id: 'academic', group: 'academic', labelKey: 'navAcademic', icon: 'layers', ready: false },
  { id: 'students', group: 'academic', labelKey: 'navStudents', icon: 'users', ready: false },
  { id: 'subjects', group: 'academic', labelKey: 'navSubjects', icon: 'bookOpen', ready: false },
  { id: 'exams', group: 'academic', labelKey: 'navExams', icon: 'clipboardList', ready: false },
  { id: 'marks', group: 'academic', labelKey: 'navMarks', icon: 'edit', ready: false },
  { id: 'results', group: 'academic', labelKey: 'navResults', icon: 'award', ready: false },
  { id: 'reports', group: 'academic', labelKey: 'navReports', icon: 'barChart', ready: false },
  { id: 'documents', group: 'academic', labelKey: 'navDocuments', icon: 'fileText', ready: false },
  { id: 'backup', group: 'system', labelKey: 'navBackup', icon: 'database', ready: true },
  { id: 'settings', group: 'system', labelKey: 'navSettings', icon: 'settings', ready: true },
  { id: 'license', group: 'system', labelKey: 'navLicense', icon: 'key', ready: true },
];

const HIDDEN_ROUTES = ['merit-ranking'];
const VALID_ROUTE_IDS = new Set([...ROUTES.map((r) => r.id), ...HIDDEN_ROUTES]);

let routeChangeHandler = null;

export function getRouteFromHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  return VALID_ROUTE_IDS.has(raw) ? raw : 'dashboard';
}

export function navigate(routeId) {
  const target = VALID_ROUTE_IDS.has(routeId) ? routeId : 'dashboard';
  if (window.location.hash !== `#${target}`) {
    window.location.hash = `#${target}`;
  } else if (typeof routeChangeHandler === 'function') {
    routeChangeHandler(target);
  }
}

export function startRouter(onRouteChange) {
  routeChangeHandler = onRouteChange;
  window.addEventListener('hashchange', () => {
    onRouteChange(getRouteFromHash());
  });
  return getRouteFromHash();
}
