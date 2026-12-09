#!/usr/bin/env node
/**
 * Along Meeting — Maintainer Script: Build Universal macOS whisper-cli
 * Builds a self-contained static Universal Binary (arm64 + x86_64, macOS 13.0+)
 * with embedded Metal shaders on Apple Silicon and Apple Accelerate on both slices,
 * requiring zero Homebrew dylibs at runtime.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUTPUT_BIN = path.join(REPO_ROOT, 'scripts', 'meeting', 'bin', 'whisper-cli');
const WHISPER_REPO = process.env.WHISPER_CPP_REPO || 'https://github.com/ggml-org/whisper.cpp.git';
const WHISPER_REF = process.env.WHISPER_CPP_REF || '';
const MACOS_MIN = '13.0';

if (process.platform !== 'darwin') {
  console.error('build-whisper-universal.mjs only supports macOS.');
  process.exit(1);
}

function run(label, cmd, args, opts = {}) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    throw new Error(`${label} failed (exit code ${res.status ?? 'unknown'})`);
  }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-meeting-whisper-build-'));
const srcDir = path.join(tmpDir, 'whisper.cpp');
const jobs = String(Math.max(2, os.cpus().length));

try {
  const cloneArgs = ['clone', '--depth', '1'];
  if (WHISPER_REF) cloneArgs.push('--branch', WHISPER_REF);
  cloneArgs.push(WHISPER_REPO, srcDir);
  run('Cloning whisper.cpp', 'git', cloneArgs);

  const commonFlags = [
    '-DCMAKE_BUILD_TYPE=Release',
    `-DCMAKE_OSX_DEPLOYMENT_TARGET=${MACOS_MIN}`,
    '-DBUILD_SHARED_LIBS=OFF',
    '-DWHISPER_BUILD_EXAMPLES=ON',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_SERVER=OFF',
    '-DGGML_NATIVE=OFF',
    '-DGGML_OPENMP=OFF',
    '-DGGML_ACCELERATE=ON',
    '-DGGML_BLAS=OFF',
  ];

  // 1. arm64 slice (Apple Silicon + embedded Metal GPU support)
  const buildArm64 = path.join(tmpDir, 'build-arm64');
  run(`Configuring whisper-cli (arm64, macOS ${MACOS_MIN}+, Metal embedded)`, 'cmake', [
    '-S',
    srcDir,
    '-B',
    buildArm64,
    ...commonFlags,
    '-DCMAKE_OSX_ARCHITECTURES=arm64',
    '-DGGML_METAL=ON',
    '-DGGML_METAL_EMBED_LIBRARY=ON',
  ]);
  run('Building whisper-cli (arm64)', 'cmake', [
    '--build',
    buildArm64,
    '--target',
    'whisper-cli',
    '-j',
    jobs,
  ]);

  // 2. x86_64 slice (Intel Mac, portable CPU + Accelerate)
  const buildX64 = path.join(tmpDir, 'build-x86_64');
  run(`Configuring whisper-cli (x86_64, macOS ${MACOS_MIN}+, Accelerate)`, 'cmake', [
    '-S',
    srcDir,
    '-B',
    buildX64,
    ...commonFlags,
    '-DCMAKE_OSX_ARCHITECTURES=x86_64',
    '-DGGML_METAL=OFF',
  ]);
  run('Building whisper-cli (x86_64)', 'cmake', [
    '--build',
    buildX64,
    '--target',
    'whisper-cli',
    '-j',
    jobs,
  ]);

  const arm64Bin = path.join(buildArm64, 'bin', 'whisper-cli');
  const x64Bin = path.join(buildX64, 'bin', 'whisper-cli');
  if (!fs.existsSync(arm64Bin) || !fs.existsSync(x64Bin)) {
    throw new Error(`Expected built binaries not found: ${arm64Bin}, ${x64Bin}`);
  }

  fs.mkdirSync(path.dirname(OUTPUT_BIN), { recursive: true });
  run('Creating Universal Binary (arm64 + x86_64) via lipo', 'lipo', [
    '-create',
    arm64Bin,
    x64Bin,
    '-output',
    OUTPUT_BIN,
  ]);
  fs.chmodSync(OUTPUT_BIN, 0o755);

  run('Ad-hoc signing Universal whisper-cli for Apple Silicon compatibility', 'codesign', [
    '--force',
    '--sign',
    '-',
    OUTPUT_BIN,
  ]);

  console.log(`\nUniversal whisper-cli built successfully: ${OUTPUT_BIN}`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
