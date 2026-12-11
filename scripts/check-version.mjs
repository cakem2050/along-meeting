#!/usr/bin/env node
/**
 * Verifies that plugin.json, root package.json, and apps/meeting-studio/package.json
 * share the exact same valid SemVer version (and optionally match a release tag).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const VERSION_FILES = [
  'plugin.json',
  'package.json',
  'apps/meeting-studio/package.json',
];

function parseArgs(argv) {
  let expectedTag = null;
  let requireDist = true;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tag' && argv[i + 1]) {
      expectedTag = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--tag=')) {
      expectedTag = arg.slice('--tag='.length);
    } else if (arg === '--no-dist-check') {
      requireDist = false;
    }
  }
  return { expectedTag, requireDist };
}

function main() {
  const { expectedTag, requireDist } = parseArgs(process.argv.slice(2));
  const versions = new Map();
  const errors = [];

  for (const relPath of VERSION_FILES) {
    const absPath = path.join(ROOT, relPath);
    if (!fs.existsSync(absPath)) {
      errors.push(`Missing manifest file: ${relPath}`);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(absPath, 'utf-8'));
    } catch (err) {
      errors.push(`Failed to parse ${relPath}: ${err.message}`);
      continue;
    }
    const ver = typeof parsed?.version === 'string' ? parsed.version.trim() : '';
    if (!SEMVER_RE.test(ver)) {
      errors.push(`Invalid SemVer "${ver}" in ${relPath}`);
      continue;
    }
    versions.set(relPath, ver);
  }

  const uniqueVersions = [...new Set(versions.values())];
  if (uniqueVersions.length > 1) {
    const detail = [...versions.entries()].map(([file, ver]) => `  - ${file}: ${ver}`).join('\n');
    errors.push(`Version mismatch across manifests:\n${detail}`);
  }

  const canonicalVersion = versions.get('plugin.json') || uniqueVersions[0];
  if (expectedTag) {
    const normalizedTag = expectedTag.replace(/^refs\/tags\//, '').replace(/^v/, '');
    if (canonicalVersion && normalizedTag !== canonicalVersion) {
      errors.push(
        `Tag "${expectedTag}" (normalized: ${normalizedTag}) does not match plugin.json version "${canonicalVersion}"`
      );
    }
  }

  if (requireDist) {
    const distPath = path.join(ROOT, 'apps', 'meeting-studio', 'dist', 'index.html');
    if (!fs.existsSync(distPath) || fs.statSync(distPath).size === 0) {
      errors.push('Missing or empty UI bundle: apps/meeting-studio/dist/index.html (run "npm run build:ui")');
    }
  }

  if (errors.length > 0) {
    console.error('Version check failed:\n' + errors.map((e) => `✗ ${e}`).join('\n'));
    process.exit(1);
  }

  console.log(`✔ All manifests aligned at v${canonicalVersion}${expectedTag ? ` (matches ${expectedTag})` : ''}`);
}

main();
