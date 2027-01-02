import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

/**
 * Copies PWA static assets (manifest, service worker, offline fallback, icons,
 * images) and unbundled src/assets into dist/ so both root-relative URLs and
 * static hosting deployments (e.g. Firebase Hosting) resolve cleanly.
 */
function copySmartEduAssets() {
  return {
    name: 'copy-smart-edu-assets',
    apply: 'build' as const,
    closeBundle(error?: Error): void {
      if (error) {
        return;
      }
      const distDir = path.resolve(import.meta.dirname, 'dist');
      if (!fs.existsSync(distDir)) {
        return;
      }

      const singleFiles = ['manifest.json', 'sw.js', 'offline.html', '.nojekyll'];
      for (const file of singleFiles) {
        const srcFile = path.resolve(import.meta.dirname, file);
        const destFile = path.resolve(distDir, file);
        if (fs.existsSync(srcFile)) {
          fs.copyFileSync(srcFile, destFile);
        }
      }

      const distIndex = path.resolve(distDir, 'index.html');
      if (fs.existsSync(distIndex)) {
        const html = fs.readFileSync(distIndex, 'utf-8');
        const fixedHtml = html.replace(/href=["']\.\/assets\/manifest-[^"']+\.json["']/g, 'href="./manifest.json"');
        if (fixedHtml !== html) {
          fs.writeFileSync(distIndex, fixedHtml, 'utf-8');
        }
      }

      const dirs = ['assets/icons', 'assets/images', 'assets/fonts', 'assets/vendor', 'src/assets'];
      for (const dir of dirs) {
        const srcDir = path.resolve(import.meta.dirname, dir);
        const destDir = path.resolve(distDir, dir);
        if (fs.existsSync(srcDir)) {
          fs.cpSync(srcDir, destDir, {recursive: true, force: true});
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss(), copySmartEduAssets()],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      target: 'es2022',
      assetsInlineLimit: 4096,
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
