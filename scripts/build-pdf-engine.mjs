#!/usr/bin/env node
/**
 * Build standalone prebuilt pdfmake ESM bundle for Along Meeting (Zero-Setup).
 * Outputs: scripts/meeting/vendor/pdf-engine.mjs
 *
 * Uses devDependencies installed in apps/meeting-studio/node_modules so the
 * plugin root remains 100% dependency-free (no root node_modules required).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const STUDIO_DIR = path.join(REPO_ROOT, 'apps', 'meeting-studio');
const OUT_FILE = path.join(REPO_ROOT, 'scripts', 'meeting', 'vendor', 'pdf-engine.mjs');

const studioRequire = createRequire(path.join(STUDIO_DIR, 'package.json'));
const esbuild = studioRequire('esbuild');
const pdfmakeEntry = studioRequire.resolve('pdfmake');
const unicodeTrieBrowserPath = path.join(
  STUDIO_DIR,
  'node_modules',
  'unicode-properties',
  'binaryTrie.browser.js'
);
if (!fs.existsSync(unicodeTrieBrowserPath)) {
  throw new Error(`Expected unicode-properties browser trie at: ${unicodeTrieBrowserPath}`);
}

const inlineUnicodeTriePlugin = {
  name: 'inline-unicode-trie',
  setup(build) {
    build.onResolve({ filter: /^#binary-trie$/ }, (args) => {
      if (args.importer.includes('unicode-properties')) {
        return { path: unicodeTrieBrowserPath };
      }
      return null;
    });
  },
};

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

await esbuild.build({
  stdin: {
    contents: `
      import pdfmake from ${JSON.stringify(pdfmakeEntry)};
      export default pdfmake;
      export { pdfmake };
    `,
    resolveDir: STUDIO_DIR,
    loader: 'js',
  },
  plugins: [inlineUnicodeTriePlugin],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  minify: true,
  legalComments: 'none',
  outfile: OUT_FILE,
  banner: {
    js: [
      '/* Prebuilt standalone pdfmake engine for Along Meeting (Zero-Setup). Rebuild with: npm run build:pdf */',
      'import { createRequire as __amCreateRequire } from "node:module";',
      'import { fileURLToPath as __amFileURLToPath } from "node:url";',
      'import { dirname as __amDirname } from "node:path";',
      'const require = __amCreateRequire(import.meta.url);',
      'const __filename = __amFileURLToPath(import.meta.url);',
      'const __dirname = __amDirname(__filename);',
    ].join('\n'),
  },
});

const stat = fs.statSync(OUT_FILE);
console.log(`Built ${path.relative(REPO_ROOT, OUT_FILE)} (${(stat.size / 1024).toFixed(1)} KB)`);
