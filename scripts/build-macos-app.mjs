#!/usr/bin/env node
/**
 * Along Meeting — Standalone macOS .app & .dmg Builder
 * Builds apps/macos-app (SwiftUI Menu Bar Shell + WKWebView) and bundles:
 *   - Embedded Node.js runtime (Contents/Resources/runtime/node)
 *   - Universal macOS helpers (meeting-audio-capture, whisper-cli)
 *   - MeetingService + built-in Thai PDF engine + IBM Plex Sans Thai fonts
 *   - Single-file React Meeting Studio UI (apps/meeting-studio/dist/index.html)
 *
 * Usage:
 *   node scripts/build-macos-app.mjs [--arch host|x64|arm64|universal] [--dmg] [--sign <identity>] [--notarize] [--dev-run] [--skip-ui]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const MACOS_PKG_DIR = path.join(REPO_ROOT, 'apps', 'macos-app');
const DIST_MACOS_DIR = path.join(REPO_ROOT, 'dist', 'macos');
const BUILD_CACHE_NODE_DIR = path.join(REPO_ROOT, '.build-cache', 'node');
const DEFAULT_NODE_VERSION = process.env.ALONG_NODE_VERSION || 'v20.19.4';
const APP_ENTITLEMENTS_PATH = path.join(MACOS_PKG_DIR, 'Resources', 'entitlements.plist');
const NODE_ENTITLEMENTS_PATH = path.join(MACOS_PKG_DIR, 'Resources', 'node-entitlements.plist');

const DEFAULT_LOCAL_CERT_NAME = process.env.ALONG_LOCAL_CERT_NAME || 'Along Meeting Local Dev';

function detectLocalSigningIdentity() {
  const res = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf-8',
  });
  if (res.status === 0 && String(res.stdout || '').includes(`"${DEFAULT_LOCAL_CERT_NAME}"`)) {
    return DEFAULT_LOCAL_CERT_NAME;
  }
  return '-';
}

function parseArgs(argv) {
  const opts = {
    arch: 'host',
    dmg: false,
    sign: '',
    notarize: false,
    keychainProfile: process.env.ALONG_NOTARY_PROFILE || '',
    devRun: false,
    skipUi: false,
    nodeBinary: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dmg') opts.dmg = true;
    else if (arg === '--notarize') opts.notarize = true;
    else if (arg === '--dev-run') opts.devRun = true;
    else if (arg === '--skip-ui') opts.skipUi = true;
    else if (arg === '--arch' && argv[i + 1]) opts.arch = argv[++i];
    else if (arg === '--sign' && argv[i + 1]) opts.sign = argv[++i];
    else if (arg === '--keychain-profile' && argv[i + 1]) opts.keychainProfile = argv[++i];
    else if (arg === '--node-binary' && argv[i + 1]) opts.nodeBinary = argv[++i];
  }
  return opts;
}

function runChecked(cmd, args, { cwd = REPO_ROOT, env = process.env, label = cmd } = {}) {
  console.log(`[build-macos] ${label}: ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status}`);
  }
}

function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf-8'));
  return String(pkg.version || '1.0.0').trim();
}

function buildSwiftEnv() {
  const scratchRoot = path.join(os.tmpdir(), 'along-meeting-swiftpm');
  const modCache = path.join(scratchRoot, 'modcache');
  const tmpDir = path.join(scratchRoot, 'tmp');
  fs.mkdirSync(modCache, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  return {
    scratchRoot,
    modCache,
    env: {
      ...process.env,
      CLANG_MODULE_CACHE_PATH: modCache,
      SWIFT_MODULECACHE_PATH: modCache,
      TMPDIR: tmpDir,
    },
  };
}

function compileSwiftExecutable(arch, config = 'release') {
  const { scratchRoot, modCache, env } = buildSwiftEnv();
  const buildSlice = (swiftArch) => {
    const scratchPath = path.join(scratchRoot, `build-${swiftArch}`);
    runChecked(
      'swift',
      [
        'build',
        '-c',
        config,
        '--package-path',
        MACOS_PKG_DIR,
        '--disable-sandbox',
        '--arch',
        swiftArch,
        '--cache-path',
        path.join(scratchRoot, 'cache'),
        '--config-path',
        path.join(scratchRoot, 'config'),
        '--security-path',
        path.join(scratchRoot, 'security'),
        '--scratch-path',
        scratchPath,
        '-Xswiftc',
        '-module-cache-path',
        '-Xswiftc',
        modCache,
      ],
      { env, label: `swift build (${swiftArch} ${config})` }
    );
    const binPath = path.join(scratchPath, `${swiftArch}-apple-macosx`, config, 'AlongMeeting');
    if (!fs.existsSync(binPath)) {
      throw new Error(`Expected Swift binary not found at ${binPath}`);
    }
    return binPath;
  };

  if (arch === 'universal') {
    const x64Bin = buildSlice('x86_64');
    const arm64Bin = buildSlice('arm64');
    const uniOut = path.join(scratchRoot, `AlongMeeting-universal-${config}`);
    runChecked('lipo', ['-create', x64Bin, arm64Bin, '-output', uniOut], {
      label: 'lipo universal Swift binary',
    });
    return uniOut;
  }

  const swiftArch = arch === 'arm64' ? 'arm64' : 'x86_64';
  return buildSlice(swiftArch);
}

async function ensureOfficialNodeBinary(nodeArch, nodeVersion = DEFAULT_NODE_VERSION) {
  const normalizedArch = nodeArch === 'arm64' ? 'arm64' : 'x64';
  const hostArch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (normalizedArch === hostArch && process.version === nodeVersion && fs.existsSync(process.execPath)) {
    return process.execPath;
  }

  fs.mkdirSync(BUILD_CACHE_NODE_DIR, { recursive: true });
  const cachedBin = path.join(BUILD_CACHE_NODE_DIR, `node-${nodeVersion}-darwin-${normalizedArch}`);
  if (fs.existsSync(cachedBin)) {
    return cachedBin;
  }

  const tarballName = `node-${nodeVersion}-darwin-${normalizedArch}.tar.gz`;
  const url = `https://nodejs.org/dist/${nodeVersion}/${tarballName}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-node-dl-'));
  const tarPath = path.join(tmpDir, tarballName);

  try {
    console.log(`[build-macos] Downloading official Node.js (${nodeVersion} darwin-${normalizedArch})...`);
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) {
      throw new Error(`Failed to download ${url} (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(tarPath, buf);

    const innerBinRel = `node-${nodeVersion}-darwin-${normalizedArch}/bin/node`;
    runChecked('tar', ['-xzf', tarPath, '-C', tmpDir, innerBinRel], {
      label: `extract node (${normalizedArch})`,
    });
    const extractedBin = path.join(tmpDir, innerBinRel);
    if (!fs.existsSync(extractedBin)) {
      throw new Error(`Extracted Node binary not found at ${extractedBin}`);
    }
    fs.copyFileSync(extractedBin, cachedBin);
    fs.chmodSync(cachedBin, 0o755);
    return cachedBin;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function resolveEmbeddedNodeBinary(targetArch, explicitPath) {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`--node-binary not found: ${resolved}`);
    }
    return resolved;
  }

  const hostArch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (targetArch === 'host' || targetArch === hostArch) {
    return process.execPath;
  }

  if (targetArch === 'universal') {
    fs.mkdirSync(BUILD_CACHE_NODE_DIR, { recursive: true });
    const uniBin = path.join(BUILD_CACHE_NODE_DIR, `node-${DEFAULT_NODE_VERSION}-darwin-universal`);
    if (fs.existsSync(uniBin)) {
      return uniBin;
    }
    const x64Bin = await ensureOfficialNodeBinary('x64', DEFAULT_NODE_VERSION);
    const arm64Bin = await ensureOfficialNodeBinary('arm64', DEFAULT_NODE_VERSION);
    runChecked('lipo', ['-create', x64Bin, arm64Bin, '-output', uniBin], {
      label: 'lipo universal Node.js binary',
    });
    fs.chmodSync(uniBin, 0o755);
    return uniBin;
  }

  return await ensureOfficialNodeBinary(targetArch, DEFAULT_NODE_VERSION);
}

function copyServerTree(srcMeetingDir, dstMeetingDir) {
  fs.mkdirSync(dstMeetingDir, { recursive: true });
  const skipEntries = new Set(['bin', 'native', 'native-win']);
  for (const entry of fs.readdirSync(srcMeetingDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || skipEntries.has(entry.name)) continue;
    if (entry.name.endsWith('.test.mjs')) continue;
    const srcPath = path.join(srcMeetingDir, entry.name);
    const dstPath = path.join(dstMeetingDir, entry.name);
    if (entry.isDirectory()) {
      copyServerTree(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function generateAppIconIfPossible(outIcnsPath) {
  const prebuiltIcns = path.join(MACOS_PKG_DIR, 'Resources', 'AppIcon.icns');
  if (fs.existsSync(prebuiltIcns)) {
    fs.copyFileSync(prebuiltIcns, outIcnsPath);
    return true;
  }
  const logoSvg = path.join(REPO_ROOT, 'assets', 'logo.svg');
  if (!fs.existsSync(logoSvg)) return false;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-icon-'));
  try {
    const pngBase = path.join(tmpDir, 'logo.svg.png');
    const ql = spawnSync('qlmanage', ['-t', '-s', '1024', '-o', tmpDir, logoSvg], {
      stdio: 'ignore',
    });
    if (ql.status !== 0 || !fs.existsSync(pngBase)) return false;

    const iconsetDir = path.join(tmpDir, 'AppIcon.iconset');
    fs.mkdirSync(iconsetDir, { recursive: true });
    const sizes = [
      [16, 'icon_16x16.png'],
      [32, 'icon_16x16@2x.png'],
      [32, 'icon_32x32.png'],
      [64, 'icon_32x32@2x.png'],
      [128, 'icon_128x128.png'],
      [256, 'icon_128x128@2x.png'],
      [256, 'icon_256x256.png'],
      [512, 'icon_256x256@2x.png'],
      [512, 'icon_512x512.png'],
      [1024, 'icon_512x512@2x.png'],
    ];
    for (const [px, name] of sizes) {
      spawnSync('sips', ['-z', String(px), String(px), pngBase, '--out', path.join(iconsetDir, name)], {
        stdio: 'ignore',
      });
    }
    const ic = spawnSync('iconutil', ['-c', 'icns', iconsetDir, '-o', outIcnsPath], {
      stdio: 'ignore',
    });
    return ic.status === 0 && fs.existsSync(outIcnsPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function hasValidSignature(binaryPath) {
  const res = spawnSync('codesign', ['--verify', '--strict', binaryPath], { stdio: 'ignore' });
  return res.status === 0;
}

function signBundle(appBundlePath, identity) {
  const effectiveIdentity = identity || detectLocalSigningIdentity();
  const isRealIdentity = Boolean(effectiveIdentity && effectiveIdentity !== '-');
  const isDeveloperId = isRealIdentity && effectiveIdentity.startsWith('Developer ID');
  if (!identity && isRealIdentity) {
    console.log(`[build-macos] Auto-detected local signing cert: "${effectiveIdentity}" (preserves macOS TCC permissions across rebuilds)`);
  } else if (!isRealIdentity) {
    console.log('[build-macos] Signing ad-hoc (-). Tip: run "npm run setup:macos:cert" once so macOS keeps Screen Recording permission across rebuilds.');
  }
  const signArgs = (target, entitlementsPath = null) => [
    '--force',
    '--sign',
    effectiveIdentity,
    ...(isDeveloperId ? ['--options', 'runtime', '--timestamp'] : []),
    ...(isDeveloperId && entitlementsPath && fs.existsSync(entitlementsPath)
      ? ['--entitlements', entitlementsPath]
      : []),
    target,
  ];

  // Clear macOS provenance / quarantine xattrs before signing
  spawnSync('xattr', ['-cr', appBundlePath], { stdio: 'ignore' });

  const helpersDir = path.join(appBundlePath, 'Contents', 'Helpers');
  if (fs.existsSync(helpersDir)) {
    for (const name of fs.readdirSync(helpersDir)) {
      const target = path.join(helpersDir, name);
      if (fs.statSync(target).isFile()) {
        if (!isRealIdentity && hasValidSignature(target)) {
          console.log(`[build-macos] keeping existing valid signature on helper ${name}`);
          continue;
        }
        runChecked('codesign', signArgs(target, APP_ENTITLEMENTS_PATH), { label: `codesign helper ${name}` });
      }
    }
  }

  const nodeBin = path.join(appBundlePath, 'Contents', 'Resources', 'runtime', 'node');
  if (fs.existsSync(nodeBin)) {
    if (!isDeveloperId && hasValidSignature(nodeBin)) {
      console.log('[build-macos] keeping official Node.js signature on embedded runtime/node');
    } else {
      spawnSync('codesign', ['--remove-signature', nodeBin], { stdio: 'ignore' });
      runChecked('codesign', signArgs(nodeBin, NODE_ENTITLEMENTS_PATH), { label: 'codesign embedded node' });
    }
  }

  runChecked('codesign', signArgs(appBundlePath, APP_ENTITLEMENTS_PATH), { label: 'codesign Along Meeting.app' });
}

function createDmg(appBundlePath, dmgPath, { includeInstallNote = true } = {}) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'along-dmg-stage-'));
  try {
    runChecked('cp', ['-R', appBundlePath, path.join(staging, 'Along Meeting.app')], {
      label: 'stage .app for DMG',
    });
    fs.symlinkSync('/Applications', path.join(staging, 'Applications'));

    if (includeInstallNote) {
      const installTxt = [
        'Along Meeting — macOS Installation Guide',
        '========================================',
        '',
        '1. Drag "Along Meeting.app" into the "Applications" folder.',
        '',
        '2. First-time launch (if macOS shows "damaged" or "unverified developer"):',
        '   Open Terminal and paste this 1-line command to clear macOS quarantine:',
        '',
        '   xattr -cr "/Applications/Along Meeting.app" && open "/Applications/Along Meeting.app"',
        '',
        '3. Click the waveform icon in the macOS Menu Bar at the top of your screen.',
        '   Grant Microphone & Screen Recording permissions when prompted.',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(staging, 'README-INSTALL.txt'), installTxt, 'utf-8');
    }

    if (fs.existsSync(dmgPath)) fs.unlinkSync(dmgPath);

    runChecked(
      'hdiutil',
      [
        'create',
        '-volname',
        'Along Meeting',
        '-srcfolder',
        staging,
        '-ov',
        '-format',
        'UDZO',
        dmgPath,
      ],
      { label: 'create DMG' }
    );
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

async function main() {
  if (process.platform !== 'darwin') {
    throw new Error('build-macos-app.mjs must be run on macOS (darwin).');
  }

  const opts = parseArgs(process.argv.slice(2));
  const version = readPackageVersion();
  const hostArch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const effectiveArch = opts.arch === 'host' ? hostArch : opts.arch;

  if (!opts.skipUi) {
    runChecked('npm', ['run', 'build:ui'], { label: 'build Meeting Studio UI' });
  }

  if (opts.devRun) {
    const devBin = compileSwiftExecutable(effectiveArch, 'debug');
    console.log(`[build-macos] Launching dev AlongMeeting (${devBin})...`);
    const child = spawn(devBin, [], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: { ...process.env, ALONG_MEETING_DEV_ROOT: REPO_ROOT },
    });
    child.on('exit', (code) => process.exit(code ?? 0));
    return;
  }

  const swiftBin = compileSwiftExecutable(effectiveArch, 'release');
  const nodeBin = await resolveEmbeddedNodeBinary(effectiveArch, opts.nodeBinary);

  const appBundlePath = path.join(DIST_MACOS_DIR, 'Along Meeting.app');
  fs.rmSync(appBundlePath, { recursive: true, force: true });

  const macosDir = path.join(appBundlePath, 'Contents', 'MacOS');
  const helpersDir = path.join(appBundlePath, 'Contents', 'Helpers');
  const resourcesDir = path.join(appBundlePath, 'Contents', 'Resources');
  const runtimeDir = path.join(resourcesDir, 'runtime');
  const serverDir = path.join(resourcesDir, 'server');
  const fontsDir = path.join(resourcesDir, 'assets', 'fonts');
  const uiDir = path.join(resourcesDir, 'ui');

  for (const dir of [macosDir, helpersDir, runtimeDir, serverDir, fontsDir, uiDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // 1. Info.plist
  const infoTemplate = fs.readFileSync(path.join(MACOS_PKG_DIR, 'Resources', 'Info.plist'), 'utf-8');
  const buildNumber = String(Math.floor(Date.now() / 1000));
  const renderedInfo = infoTemplate
    .replaceAll('__VERSION__', version)
    .replaceAll('__BUILD__', buildNumber);
  fs.writeFileSync(path.join(appBundlePath, 'Contents', 'Info.plist'), renderedInfo, 'utf-8');

  // 2. Swift App executable
  const targetAppBin = path.join(macosDir, 'AlongMeeting');
  fs.copyFileSync(swiftBin, targetAppBin);
  fs.chmodSync(targetAppBin, 0o755);

  // 3. Embedded Node.js runtime
  const targetNodeBin = path.join(runtimeDir, 'node');
  fs.copyFileSync(nodeBin, targetNodeBin);
  fs.chmodSync(targetNodeBin, 0o755);

  // 4. Native universal helpers (meeting-audio-capture + whisper-cli)
  for (const helper of ['meeting-audio-capture', 'whisper-cli']) {
    const src = path.join(REPO_ROOT, 'scripts', 'meeting', 'bin', helper);
    if (fs.existsSync(src)) {
      const dst = path.join(helpersDir, helper);
      fs.copyFileSync(src, dst);
      fs.chmodSync(dst, 0o755);
    } else {
      console.warn(`[build-macos] Warning: helper not found at ${src}`);
    }
  }

  // 5. Server scripts + plugin.json
  fs.copyFileSync(
    path.join(REPO_ROOT, 'scripts', 'meeting-local-server.mjs'),
    path.join(serverDir, 'meeting-local-server.mjs')
  );
  copyServerTree(path.join(REPO_ROOT, 'scripts', 'meeting'), path.join(serverDir, 'meeting'));
  fs.copyFileSync(path.join(REPO_ROOT, 'plugin.json'), path.join(resourcesDir, 'plugin.json'));

  // 6. Bundled Thai PDF fonts
  const srcFontsDir = path.join(REPO_ROOT, 'assets', 'fonts');
  for (const fontFile of fs.readdirSync(srcFontsDir)) {
    if (fontFile.endsWith('.ttf') || fontFile.endsWith('.otf')) {
      fs.copyFileSync(path.join(srcFontsDir, fontFile), path.join(fontsDir, fontFile));
    }
  }

  // 7. Single-file Meeting Studio UI bundle
  const uiDist = path.join(REPO_ROOT, 'apps', 'meeting-studio', 'dist', 'index.html');
  if (!fs.existsSync(uiDist)) {
    throw new Error(`UI bundle missing at ${uiDist}. Run npm run build:ui first.`);
  }
  fs.copyFileSync(uiDist, path.join(uiDir, 'index.html'));

  // 8. Optional AppIcon.icns
  const icnsOk = generateAppIconIfPossible(path.join(resourcesDir, 'AppIcon.icns'));
  console.log(`[build-macos] AppIcon.icns: ${icnsOk ? 'generated' : 'skipped (fallback system icon)'}`);

  // 9. Code signing (inside-out)
  signBundle(appBundlePath, opts.sign);

  console.log(`[build-macos] Built self-contained app bundle: ${appBundlePath}`);

  // 10. Optional DMG + Notarization
  if (opts.dmg) {
    const dmgPath = path.join(DIST_MACOS_DIR, `Along-Meeting-${version}-${effectiveArch}.dmg`);
    const isNotarized = Boolean(opts.sign && opts.sign !== '-' && opts.notarize);
    createDmg(appBundlePath, dmgPath, { includeInstallNote: !isNotarized });
    if (opts.sign && opts.sign !== '-') {
      runChecked('codesign', ['--force', '--sign', opts.sign, '--timestamp', dmgPath], {
        label: 'codesign DMG',
      });
    }
    if (opts.notarize) {
      if (!opts.keychainProfile) {
        throw new Error('--notarize requires --keychain-profile <profile> or ALONG_NOTARY_PROFILE env var.');
      }
      runChecked(
        'xcrun',
        ['notarytool', 'submit', dmgPath, '--keychain-profile', opts.keychainProfile, '--wait'],
        { label: 'notarize DMG' }
      );
      runChecked('xcrun', ['stapler', 'staple', dmgPath], { label: 'staple DMG' });
    }
    const sizeMb = (fs.statSync(dmgPath).size / (1024 * 1024)).toFixed(1);
    console.log(`[build-macos] Built DMG: ${dmgPath} (${sizeMb} MB)`);
  }
}

main().catch((err) => {
  console.error(`[build-macos] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
