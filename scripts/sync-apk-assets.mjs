import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const androidAssetsWwwDir = path.join(
  rootDir,
  'android',
  'app',
  'src',
  'main',
  'assets',
  'www',
);

if (!fs.existsSync(distDir) || !fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('[sync-apk-assets] Error: dist/index.html not found. Run "npm run build" first.');
  process.exit(1);
}

fs.rmSync(androidAssetsWwwDir, { recursive: true, force: true });
fs.mkdirSync(androidAssetsWwwDir, { recursive: true });
fs.cpSync(distDir, androidAssetsWwwDir, { recursive: true, force: true });

console.log(`[sync-apk-assets] Synced offline web bundle to ${path.relative(rootDir, androidAssetsWwwDir)}`);
