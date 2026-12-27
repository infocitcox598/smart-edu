# Smart Edu — Smart Result Management System (Phase 01)

Smart Edu is an offline-first, modular Progressive Web Application (PWA) built as the foundation for a commercial educational result management product serving schools, madrasas, and general educational institutions.

All institutional and academic data belongs exclusively to the institution and remains stored locally inside the user's device via **IndexedDB (`SmartEduDB`)**.

---

## Key Features Implemented in Phase 01

- **Welcome Screen & Institution Setup Wizard**: Bilingual onboarding, light/dark theme toggle, 3-step setup wizard with validation, Logo & Principal Signature upload validation and preview, duplicate setup prevention, and IndexedDB persistence.
- **Dynamic Dashboard**: Real-time counts queried directly from `SmartEduDB`, current academic year, quick actions, recent activity feed, institution overview, browser storage quota meter, backup reminder banner, software version, and database schema info.
- **Institution Profile Editor**: Full edit view for Bengali/English names, institution type (`School` / `Madrasa` / `Other`), institution code, EIIN, address, mobile, email, principal name, logo, and signature.
- **IndexedDB Engine (`SmartEduDB`, v1)**: Promise-based modular engine implementing all 18 required object stores with indexes, cursor pagination (ready for 5,000+ students), atomic transactions, and schema migration support.
- **Backup & Restore**: Full JSON export across all 18 stores with SHA-256 checksum, schema compatibility verification, live preview before restore, confirmation dialog, automatic in-device safety snapshot before replacement, backup history, and future encryption header reservation.
- **Settings**: Persistent Language (`English` / `বাংলা`), Theme (`Light` / `Dark`), Date Format, Number Format (`0-9` / `০-৯`), Institution Display Preference, PWA Install/Update status, live 18-store record counts, and About section.
- **Activity Logging**: Non-sensitive audit log stored in `activityLogs` recording institution setup/updates, backups, restores, setting changes, and database migrations.
- **PWA Foundation**: Valid `manifest.json`, versioned Service Worker (`sw.js`), self-contained bilingual `offline.html` fallback, properly sized PNG icons (including padded maskable icon and iOS `apple-touch-icon.png`), in-app install prompt, and update banner.
- **Future Module Placeholders**: Honest "Coming in Next Update" screens for Academic Setup, Students, Subjects, Examination, Marks Entry, Results, Reports, and Documents, plus a modular License Management placeholder with zero fake verification.

---

## Project Structure

```
/
├── index.html
├── manifest.json
├── sw.js
├── offline.html
├── README.md
├── vite.config.ts
├── assets/
│   ├── icons/          # icon.svg, favicon-32.png, icon-96.png, icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
│   ├── images/         # welcome-campus.jpg, smart-edu-logo.jpg
│   └── fonts/
├── css/
│   ├── main.css
│   ├── themes.css
│   ├── layout.css
│   ├── components.css
│   ├── dashboard.css
│   ├── forms.css
│   ├── tables.css
│   ├── responsive.css
│   └── print.css
└── js/
    ├── app.js
    ├── router.js
    ├── state.js
    ├── core/
    │   ├── database.js
    │   ├── db-schema.js
    │   ├── storage.js
    │   ├── backup.js
    │   ├── validation.js
    │   ├── utilities.js
    │   ├── security.js
    │   ├── i18n.js
    │   └── activity.js
    ├── modules/
    │   ├── coming-soon.js
    │   ├── dashboard/dashboard-ui.js
    │   ├── institution/institution-service.js
    │   ├── institution/welcome-ui.js
    │   ├── institution/institution-ui.js
    │   ├── academic/index.js
    │   ├── students/index.js
    │   ├── subjects/index.js
    │   ├── exams/index.js
    │   ├── marks/index.js
    │   ├── grading/index.js
    │   ├── results/index.js
    │   ├── reports/index.js
    │   ├── documents/index.js
    │   ├── backup/backup-ui.js
    │   └── settings/settings-ui.js
    └── license/
        ├── activation.js
        └── license-ui.js
```

---

## IndexedDB Stores (`SmartEduDB`, v1)

1. `institutions`
2. `academicYears`
3. `classes`
4. `sections`
5. `groups`
6. `subjects`
7. `students`
8. `exams`
9. `examSubjects`
10. `marks`
11. `gradingSystems`
12. `results`
13. `meritLists`
14. `reportTemplates`
15. `documents`
16. `settings`
17. `activityLogs`
18. `licenses`

> `localStorage` is used strictly for small non-sensitive UI preferences (theme, language, date format, number format, display preference). Academic and institution records live exclusively in IndexedDB.

---

## Local Development & Build

```bash
npm install
npm run dev      # Starts Vite dev server on port 3000
npm run build    # Produces production bundle + PWA files in dist/
npm run preview  # Previews production dist/ build locally
```

Because `js/` uses standard ES modules and `css/` uses standard `@import` rules, the app can also be served directly with any static HTTPS server without a build step (ensure all files are reachable at root).

---

## Firebase Hosting Deployment Instructions

Smart Edu does **not** use Firebase Firestore or any cloud database for student/academic records. You can use **Firebase Hosting** solely to serve the static PWA files over HTTPS:

1. **Install Firebase CLI** (once):
   ```bash
   npm install -g firebase-tools
   ```
2. **Build the production bundle**:
   ```bash
   npm run build
   ```
3. **Sign in and initialize Hosting**:
   ```bash
   firebase login
   firebase init hosting
   ```
   - Select your Firebase project (or create a new hosting-only project).
   - Set **public directory** to `dist`.
   - Configure as a **single-page app** (`Yes` — rewrite all URLs to `/index.html`).
   - Do **not** overwrite `dist/index.html` when prompted.
4. **Configure Cache Headers** in `firebase.json` (recommended so `sw.js` always checks for updates):
   ```json
   {
     "hosting": {
       "public": "dist",
       "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
       "headers": [
         {
           "source": "/sw.js",
           "headers": [{ "key": "Cache-Control", "value": "no-cache, no-store, must-revalidate" }]
         },
         {
           "source": "/manifest.json",
           "headers": [{ "key": "Cache-Control", "value": "no-cache" }]
         }
       ],
       "rewrites": [{ "source": "**", "destination": "/index.html" }]
     }
   }
   ```
5. **Deploy**:
   ```bash
   firebase deploy --only hosting
   ```

---

## Installing & Testing the PWA on Android

1. Open the deployed **HTTPS** URL in **Google Chrome** on an Android phone.
2. Wait 2–3 seconds on first load so the Service Worker (`sw.js`) caches the application shell.
3. Tap **Install App** inside Smart Edu (Header or Settings) — or tap Chrome's menu (`⋮`) → **Install app** / **Add to Home screen**.
4. Confirm installation. Smart Edu will appear on the home screen with its Navy & Gold emblem and launch in standalone full-screen mode.
5. **Test offline access**:
   - Complete the Institution Setup Wizard while online.
   - Enable **Airplane Mode** (or turn off Wi-Fi and Mobile Data).
   - Close Smart Edu completely and reopen it from the Android home screen icon.
   - Verify the dashboard, saved institution name/logo, language toggle, theme toggle, and backup export all continue working with no internet connection.
   - Re-enable internet and reload to confirm updates apply cleanly without deleting any IndexedDB records.

---

## Security & Data Integrity Notes

- **No Cloud Academic Sync**: Student and examination data never leave the user's device.
- **No Fake Licensing**: The License module is an honest architectural placeholder; real offline cryptographic key verification will be implemented in a future Licensing phase.
- **Backup Integrity**: Every exported backup includes a SHA-256 digest computed via the Web Crypto API. Restoring always validates schema compatibility, previews record counts, creates an automatic safety snapshot, and requests explicit user confirmation.
- **Safe Rendering**: All user-entered values are escaped before DOM insertion.
- **Upload Validation**: Logo (max 1 MB) and Signature (max 512 KB) files are validated by MIME type, size limit, and real browser image decoding.

---

## Planned Future Phases

- Academic Management (Years, Classes, Sections, Groups)
- Student Management (5,000+ indexed records, pagination, promotion)
- Subject Management & Distribution
- Examination Setup & Combined Rules
- Marks Entry Grid
- GPA, Grading & Merit Position Engine
- Marksheet, Tabulation Sheet, Admit Card & Certificate PDF/Print Engine
- Encrypted Backup Archives (AES-GCM password protection)
- Signed Manual License Key Verification & Separate Super Admin Panel
