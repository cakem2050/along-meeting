#!/usr/bin/env node
/**
 * Build the Pure Go Windows Dual-Channel Audio Recorder (WASAPI Loopback + Mic + MF AAC + Win32 Tray)
 * Produces a single static PE32+ GUI executable with zero external runtime dependencies.
 *
 * Usage:
 *   node scripts/build-win-recorder.mjs [--arch=amd64|arm64]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const archArg = process.argv.find((a) => a.startsWith('--arch='));
const targetArch = archArg ? archArg.split('=')[1].trim() : 'amd64';
if (targetArch !== 'amd64' && targetArch !== 'arm64') {
  console.error(`Unsupported --arch=${targetArch}. Expected amd64 or arm64.`);
  process.exit(1);
}

const srcDir = path.join(REPO_ROOT, 'scripts', 'meeting', 'native-win');
const outFile =
  targetArch === 'amd64'
    ? path.join(REPO_ROOT, 'scripts', 'meeting', 'bin', 'meeting-audio-capture-win-x64.exe')
    : path.join(REPO_ROOT, 'scripts', 'meeting', 'bin', 'meeting-audio-capture-win-arm64.exe');

fs.mkdirSync(path.dirname(outFile), { recursive: true });

console.log(`\n==> Running Go vet (windows/${targetArch}) in ${srcDir}`);
const vetRes = spawnSync('go', ['vet', './...'], {
  cwd: srcDir,
  stdio: 'inherit',
  windowsHide: true,
  env: {
    ...process.env,
    CGO_ENABLED: '0',
    GOOS: 'windows',
    GOARCH: targetArch,
  },
});
if (vetRes.status !== 0) {
  process.exit(vetRes.status ?? 1);
}

console.log(`\n==> Building Windows Dual-Channel Audio Capture (${targetArch}) -> ${outFile}`);
const buildRes = spawnSync(
  'go',
  ['build', '-trimpath', '-ldflags=-s -w -H=windowsgui', '-o', outFile, '.'],
  {
    cwd: srcDir,
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      CGO_ENABLED: '0',
      GOOS: 'windows',
      GOARCH: targetArch,
    },
  }
);
if (buildRes.status !== 0 || !fs.existsSync(outFile)) {
  process.exit(buildRes.status ?? 1);
}

const stat = fs.statSync(outFile);
console.log(`\nBuilt ${outFile} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
