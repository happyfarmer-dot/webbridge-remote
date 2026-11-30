#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const protocolSrc = fs.readFileSync(path.join(rootDir, 'shared/protocol.js'), 'utf8');
const agentCoreSrc = fs.readFileSync(path.join(rootDir, 'pc-agent/agent-core.js'), 'utf8');

/**
 * Safe compactifier: removes full-line // comments, /* ... *\/ block comments
 * outside strings/templates, and trims leading/trailing line indentation.
 * Preserves all strings, template literals, and URLs (https://, wss://).
 */
function safeCompactJs(code) {
  const lines = code.split('\n');
  const out = [];
  let inBlock = false;
  let inTemplate = false;
  for (let raw of lines) {
    let line = raw;
    if (!inTemplate) {
      if (inBlock) {
        const end = line.indexOf('*/');
        if (end >= 0) {
          line = line.slice(end + 2);
          inBlock = false;
        } else {
          continue;
        }
      }
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//')) continue;
      if (trimmed.startsWith('/*')) {
        const end = trimmed.indexOf('*/', 2);
        if (end >= 0) {
          const rest = trimmed.slice(end + 2).trim();
          if (!rest) continue;
          line = rest;
        } else {
          inBlock = true;
          continue;
        }
      } else {
        line = trimmed;
      }
    }
    // Track unescaped backticks
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '\\') { i++; continue; }
      if (line[i] === '`') inTemplate = !inTemplate;
    }
    out.push(line);
  }
  return out.join('\n');
}

const combinedBundle = safeCompactJs(protocolSrc) + '\n' + safeCompactJs(agentCoreSrc);

// Syntax-validate the bundle before writing
new Function(combinedBundle);

// 1. Write dist/pc-agent-bundle.js
const distDir = path.join(rootDir, 'dist');
fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, 'pc-agent-bundle.js'), combinedBundle, 'utf8');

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

console.log(`Build OK! PC Agent bundle size: ${(combinedBundle.length / 1024).toFixed(1)} KB`);
