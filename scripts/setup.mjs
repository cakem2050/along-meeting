#!/usr/bin/env node
/**
 * Along Meeting — Setup Script
 * Default (Zero-Xcode / Zero-Homebrew when prebuilt binaries & UI bundle exist):
 *   1. Uses prebuilt apps/meeting-studio/dist/index.html (or builds if missing / --rebuild-ui / --rebuild)
 *   2. Uses prebuilt Universal macOS recorder scripts/meeting/bin/meeting-audio-capture
 *      (or compiles arm64 + x86_64 macOS 13.0+ Universal binary via swiftc + lipo if missing / --rebuild-native / --rebuild)
 *   3. Uses bundled whisper-cli (falls back to Homebrew only if missing) and downloads
 *      ggml-large-v3-turbo-q5_0.bin (~574 MB) unless --no-whisper is passed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  WHISPER_MODEL_FILENAME,
  WHISPER_MODEL_URL,
  detectWhisperBinary,
  detectWhisperModel,
  getDefaultModelsDir,
  getNativeRecorderPath,
  getNativeRecorderSourcePath,
} from './meeting/meeting-config.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const skipWhisper = args.has('--no-whisper');
const rebuildAll = args.has('--rebuild');
const rebuildUi = rebuildAll || args.has('--rebuild-ui');
const rebuildNative = rebuildAll || args.has('--rebuild-native');

const MACOS_DEPLOYMENT_TARGET = '13.0';
const SWIFT_FRAMEWORKS = [
  'AppKit',
  'AVFoundation',
  'ScreenCaptureKit',
  'CoreMedia',
  'CoreAudio',
  'CoreGraphics',
];

function runStep(label, cmd, cmdArgs, opts = {}) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    throw new Error(`${label} failed (exit code ${res.status ?? 'unknown'})`);
  }
}

function compileUniversalNativeRecorder(srcPath, binPath) {
  fs.mkdirSync(path.dirname(binPath), { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-meeting-build-'));
  const moduleCache = path.join(tmpDir, 'swift-module-cache');
  fs.mkdirSync(moduleCache, { recursive: true });

  const frameworkArgs = SWIFT_FRAMEWORKS.flatMap((fw) => ['-framework', fw]);
  const arm64Out = path.join(tmpDir, 'meeting-audio-capture-arm64');
  const x64Out = path.join(tmpDir, 'meeting-audio-capture-x86_64');

  try {
    runStep(
      `Compiling macOS Dual-Channel Audio Capture (arm64, macOS ${MACOS_DEPLOYMENT_TARGET}+)`,
      'swiftc',
      [
        '-O',
        '-parse-as-library',
        '-target',
        `arm64-apple-macos${MACOS_DEPLOYMENT_TARGET}`,
        '-module-cache-path',
        moduleCache,
        srcPath,
        '-o',
        arm64Out,
        ...frameworkArgs,
      ]
    );

    runStep(
      `Compiling macOS Dual-Channel Audio Capture (x86_64, macOS ${MACOS_DEPLOYMENT_TARGET}+)`,
      'swiftc',
      [
        '-O',
        '-parse-as-library',
        '-target',
        `x86_64-apple-macos${MACOS_DEPLOYMENT_TARGET}`,
        '-module-cache-path',
        moduleCache,
        srcPath,
        '-o',
        x64Out,
        ...frameworkArgs,
      ]
    );

    runStep('Creating Universal Binary (arm64 + x86_64) via lipo', 'lipo', [
      '-create',
      arm64Out,
      x64Out,
      '-output',
      binPath,
    ]);

    fs.chmodSync(binPath, 0o755);

    const codesignCheck = spawnSync('which', ['codesign'], { encoding: 'utf-8' });
    if (codesignCheck.status === 0) {
      runStep('Ad-hoc signing Universal Binary for Apple Silicon compatibility', 'codesign', [
        '--force',
        '--sign',
        '-',
        binPath,
      ]);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// 1. UI bundle
const uiDir = path.join(REPO_ROOT, 'apps', 'meeting-studio');
const uiDistHtml = path.join(uiDir, 'dist', 'index.html');
if (!rebuildUi && fs.existsSync(uiDistHtml)) {
  console.log(`\nPrebuilt UI bundle ready: ${uiDistHtml} (pass --rebuild-ui to rebuild)`);
} else {
  runStep('Installing Along Meeting UI dependencies', 'npm', ['install', '--no-audit', '--no-fund'], {
    cwd: uiDir,
  });
  runStep('Bundling single-file MCP App', 'npm', ['run', 'build'], { cwd: uiDir });
}

// 2. Native macOS recorder
if (process.platform === 'darwin') {
  const srcPath = getNativeRecorderSourcePath();
  const binPath = getNativeRecorderPath();
  if (!rebuildNative && fs.existsSync(binPath)) {
    console.log(`Prebuilt macOS recorder ready: ${binPath} (pass --rebuild-native to recompile)`);
  } else if (fs.existsSync(srcPath)) {
    compileUniversalNativeRecorder(srcPath, binPath);
  }
}

// 3. Optional Local Offline Whisper (whisper-cli + model)
if (!skipWhisper) {
  let whisperBin = detectWhisperBinary();
  if (!whisperBin && process.platform === 'darwin') {
    const brewCheck = spawnSync('which', ['brew'], { encoding: 'utf-8' });
    if (brewCheck.status === 0) {
      runStep('Installing whisper-cpp via Homebrew', 'brew', ['install', 'whisper-cpp']);
      whisperBin = detectWhisperBinary();
    } else {
      console.log('whisper-cli not found and Homebrew is not installed; skipping whisper-cli install.');
    }
  } else if (whisperBin) {
    console.log(`whisper-cli ready: ${whisperBin}`);
  }

  const existingModel = detectWhisperModel();
  if (existingModel) {
    console.log(`Whisper model ready: ${existingModel}`);
  } else {
    const modelsDir = getDefaultModelsDir();
    fs.mkdirSync(modelsDir, { recursive: true });
    const modelDest = path.join(modelsDir, WHISPER_MODEL_FILENAME);
    runStep(`Downloading ${WHISPER_MODEL_FILENAME} (~574 MB)`, 'curl', [
      '-L',
      '--fail',
      '--progress-bar',
      '-o',
      modelDest,
      WHISPER_MODEL_URL,
    ]);
  }
}

console.log('\nAlong Meeting setup complete!');
