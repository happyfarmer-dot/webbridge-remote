#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const protocolSrc = fs.readFileSync(path.join(rootDir, 'shared/protocol.js'), 'utf8');
const agentCoreSrc = fs.readFileSync(path.join(rootDir, 'pc-agent/agent-core.js'), 'utf8');

const distDir = path.join(rootDir, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const rawJoinedPath = path.join(distDir, '.pc-agent-raw.js');
const minOutPath = path.join(distDir, 'pc-agent-bundle.js');
fs.writeFileSync(rawJoinedPath, protocolSrc + '\n;\n' + agentCoreSrc, 'utf8');

// Minify into a single line with ZERO comments and ZERO newlines using esbuild
execFileSync('npx', [
  '--yes', 'esbuild', rawJoinedPath,
  '--minify',
  '--charset=utf8',
  '--target=es2020',
  `--outfile=${minOutPath}`
], { stdio: 'inherit' });

fs.unlinkSync(rawJoinedPath);

// Strip any trailing newline so bookmarklet has ZERO newlines
const combinedBundle = fs.readFileSync(minOutPath, 'utf8').replace(/\r?\n/g, '').trim();
fs.writeFileSync(minOutPath, combinedBundle, 'utf8');

// Syntax-validate the bundle before writing
new Function(combinedBundle);

// 2. Build web-app directory (used for Android assets & GitHub Pages / PWA)
const webOutDir = path.join(rootDir, 'dist/www');
fs.mkdirSync(webOutDir, { recursive: true });

for (const f of ['index.html', 'style.css', 'app.js']) {
  fs.copyFileSync(path.join(rootDir, 'mobile-ui', f), path.join(webOutDir, f));
}
fs.copyFileSync(path.join(rootDir, 'shared/protocol.js'), path.join(webOutDir, 'protocol.js'));

const templateJs = `window.WEBBRIDGE_PC_AGENT_BUNDLE = ${JSON.stringify(combinedBundle)};\n`;
fs.writeFileSync(path.join(webOutDir, 'pc-agent-template.js'), templateJs, 'utf8');

// 3. Mirror into Android assets
const androidAssetsDir = path.join(rootDir, 'android/app/src/main/assets/www');
fs.mkdirSync(androidAssetsDir, { recursive: true });
for (const f of fs.readdirSync(webOutDir)) {
  fs.copyFileSync(path.join(webOutDir, f), path.join(androidAssetsDir, f));
}

// 4. Also copy into docs/ for GitHub Pages deployment
const docsDir = path.join(rootDir, 'docs');
fs.mkdirSync(docsDir, { recursive: true });
for (const f of fs.readdirSync(webOutDir)) {
  fs.copyFileSync(path.join(webOutDir, f), path.join(docsDir, f));
}
fs.copyFileSync(minOutPath, path.join(docsDir, 'pc-agent-bundle.js'));

console.log(`Build OK! Single-line minified PC Agent bundle: ${combinedBundle.length} chars (${(combinedBundle.length / 1024).toFixed(1)} KB)`);
