import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const iosWwwDir = path.join(rootDir, 'ios', 'OrbNote', 'www');

if (!fs.existsSync(distDir) || !fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('[sync-ios-assets] Error: dist/index.html not found. Run "npm run build" first.');
  process.exit(1);
}

fs.rmSync(iosWwwDir, { recursive: true, force: true });
fs.mkdirSync(iosWwwDir, { recursive: true });
fs.cpSync(distDir, iosWwwDir, { recursive: true, force: true });

console.log(`[sync-ios-assets] Synced offline web bundle to ${path.relative(rootDir, iosWwwDir)}`);
