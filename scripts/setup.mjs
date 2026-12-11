#!/usr/bin/env node
/**
 * Along Meeting — Cross-Platform Setup Script (macOS & Windows)
 * Default (Zero-Xcode / Zero-Homebrew / Zero-Go when prebuilt binaries & UI bundle exist):
 *   1. Uses prebuilt apps/meeting-studio/dist/index.html (or builds if missing / --rebuild-ui / --rebuild)
 *   2. Uses prebuilt Native Recorder:
 *      - macOS: scripts/meeting/bin/meeting-audio-capture (or compiles arm64+x86_64 via swiftc+lipo)
 *      - Windows: scripts/meeting/bin/meeting-audio-capture-win-x64.exe (or builds via Go)
 *   3. Optional Local Offline Whisper (unless --no-whisper):
 *      - macOS: uses bundled whisper-cli (falls back to Homebrew if missing)
 *      - Windows: auto-downloads official whisper.cpp Windows x64 zip into plugin-data/bin/
 *      - Downloads ggml-large-v3-turbo-q5_0.bin (~574 MB) cross-platform via Node fetch.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
  resolveMeetingDataDir,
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

const WHISPER_WIN_FALLBACK_URL =
  'https://github.com/ggml-org/whisper.cpp/releases/latest/download/whisper-bin-x64.zip';

function runStep(label, cmd, cmdArgs, opts = {}) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    throw new Error(`${label} failed (exit code ${res.status ?? 'unknown'})`);
  }
}

async function downloadFile(url, destPath, label) {
  console.log(`\n==> ${label}`);
  console.log(`    URL: ${url}`);
  const tmpPath = `${destPath}.downloading`;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'along-meeting-setup/1.0' },
    });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const totalBytes = Number(res.headers.get('content-length') || 0);
    let downloaded = 0;
    let lastLoggedPct = -10;
    const nodeStream = Readable.fromWeb(res.body);
    nodeStream.on('data', (chunk) => {
      downloaded += chunk.length;
      if (totalBytes > 0) {
        const pct = Math.floor((downloaded / totalBytes) * 100);
        if (pct >= lastLoggedPct + 10) {
          lastLoggedPct = pct;
          process.stdout.write(
            `\r    Downloaded ${pct}% (${(downloaded / 1024 / 1024).toFixed(1)} / ${(totalBytes / 1024 / 1024).toFixed(1)} MB)`
          );
        }
      }
    });
    await pipeline(nodeStream, fs.createWriteStream(tmpPath));
    if (totalBytes > 0) process.stdout.write('\n');
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

async function resolveLatestWindowsWhisperZipUrl() {
  try {
    const res = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest', {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'along-meeting-setup/1.0',
      },
    });
    if (res.ok) {
      const release = await res.json();
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const x64Asset =
        assets.find((a) => /^whisper-bin-x64\.zip$/i.test(a.name || '')) ||
        assets.find((a) => /whisper-.*win.*x64.*\.zip$/i.test(a.name || ''));
      if (x64Asset?.browser_download_url) {
        return x64Asset.browser_download_url;
      }
    }
  } catch {
    // fall back to static latest redirect URL
  }
  return WHISPER_WIN_FALLBACK_URL;
}

async function installWindowsWhisperCli() {
  const dataDir = resolveMeetingDataDir();
  const binDir = path.join(dataDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-meeting-whisper-win-'));
  const zipPath = path.join(tmpDir, 'whisper-bin-x64.zip');
  const extractDir = path.join(tmpDir, 'extracted');

  try {
    const zipUrl = await resolveLatestWindowsWhisperZipUrl();
    await downloadFile(zipUrl, zipPath, 'Downloading official whisper.cpp Windows x64 binaries');

    fs.mkdirSync(extractDir, { recursive: true });
    runStep('Extracting whisper.cpp Windows binaries', 'powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
    ]);

    // Locate whisper-cli.exe (and sibling DLLs) inside extracted tree and copy to plugin-data/bin
    const findWhisperDir = (dir) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        if (e.isFile() && e.name.toLowerCase() === 'whisper-cli.exe') return dir;
      }
      for (const e of entries) {
        if (e.isDirectory()) {
          const found = findWhisperDir(path.join(dir, e.name));
          if (found) return found;
        }
      }
      return null;
    };

    const sourceBinDir = findWhisperDir(extractDir);
    if (!sourceBinDir) {
      throw new Error('whisper-cli.exe was not found inside the downloaded archive.');
    }
    for (const entry of fs.readdirSync(sourceBinDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (/\.(exe|dll)$/i.test(entry.name)) {
        fs.copyFileSync(path.join(sourceBinDir, entry.name), path.join(binDir, entry.name));
      }
    }
    const installedPath = path.join(binDir, 'whisper-cli.exe');
    console.log(`whisper-cli.exe installed: ${installedPath}`);
    return installedPath;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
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

async function main() {
  // 1. UI bundle
  const uiDir = path.join(REPO_ROOT, 'apps', 'meeting-studio');
  const uiDistHtml = path.join(uiDir, 'dist', 'index.html');
  if (!rebuildUi && fs.existsSync(uiDistHtml)) {
    console.log(`\nPrebuilt UI bundle ready: ${uiDistHtml} (pass --rebuild-ui to rebuild)`);
  } else {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    runStep('Installing Along Meeting UI dependencies', npmBin, ['install', '--no-audit', '--no-fund'], {
      cwd: uiDir,
      shell: process.platform === 'win32',
    });
    runStep('Bundling single-file MCP App', npmBin, ['run', 'build'], {
      cwd: uiDir,
      shell: process.platform === 'win32',
    });
  }

  // 2. Native recorder (macOS & Windows)
  if (process.platform === 'darwin') {
    const srcPath = getNativeRecorderSourcePath('darwin');
    const binPath = getNativeRecorderPath('darwin');
    if (!rebuildNative && fs.existsSync(binPath)) {
      console.log(`Prebuilt macOS recorder ready: ${binPath} (pass --rebuild-native to recompile)`);
    } else if (fs.existsSync(srcPath)) {
      compileUniversalNativeRecorder(srcPath, binPath);
    }
  } else if (process.platform === 'win32') {
    const binPath = getNativeRecorderPath('win32');
    if (!rebuildNative && fs.existsSync(binPath)) {
      console.log(`Prebuilt Windows recorder ready: ${binPath} (pass --rebuild-native to rebuild with Go)`);
    } else {
      runStep('Building Windows Dual-Channel Audio Capture (Go)', process.execPath, [
        path.join(REPO_ROOT, 'scripts', 'build-win-recorder.mjs'),
      ]);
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
    } else if (!whisperBin && process.platform === 'win32') {
      try {
        whisperBin = await installWindowsWhisperCli();
      } catch (err) {
        console.warn(
          `Warning: could not auto-download whisper-cli.exe (${err instanceof Error ? err.message : String(err)}). You can install whisper.cpp manually and set WHISPER_CLI_PATH.`
        );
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
      await downloadFile(WHISPER_MODEL_URL, modelDest, `Downloading ${WHISPER_MODEL_FILENAME} (~574 MB)`);
    }
  }

  console.log('\nAlong Meeting setup complete!');
}

main().catch((err) => {
  console.error(`\nSetup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
