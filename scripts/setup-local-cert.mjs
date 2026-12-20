#!/usr/bin/env node
/**
 * Creates a free local self-signed macOS Code Signing Certificate ("Along Meeting Local Dev")
 * in the user's login Keychain so rebuilding Along Meeting.app keeps a stable Designated Requirement
 * and macOS preserves Microphone & Screen Recording (TCC) permissions across rebuilds.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const CERT_NAME = process.env.ALONG_LOCAL_CERT_NAME || 'Along Meeting Local Dev';

function hasLocalCert() {
  const res = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf-8',
  });
  return res.status === 0 && String(res.stdout || '').includes(`"${CERT_NAME}"`);
}

function main() {
  if (process.platform !== 'darwin') {
    console.error('This script is for macOS only.');
    process.exit(1);
  }

  if (hasLocalCert()) {
    console.log(`[cert] Local signing certificate "${CERT_NAME}" is already installed and ready.`);
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-local-cert-'));
  const cfgPath = path.join(tmpDir, 'openssl.cnf');
  const keyPath = path.join(tmpDir, 'cert.key');
  const crtPath = path.join(tmpDir, 'cert.crt');
  const p12Path = path.join(tmpDir, 'cert.p12');
  const p12Pass = 'along-local-dev';

  const opensslCfg = [
    '[req]',
    'distinguished_name = req_dn',
    'x509_extensions = v3_codesign',
    'prompt = no',
    '',
    '[req_dn]',
    `CN = ${CERT_NAME}`,
    'O = Along Meeting Local Development',
    '',
    '[v3_codesign]',
    'basicConstraints = critical,CA:FALSE',
    'keyUsage = critical,digitalSignature',
    'extendedKeyUsage = critical,codeSigning',
    '',
  ].join('\n');

  try {
    fs.writeFileSync(cfgPath, opensslCfg, 'utf-8');

    const gen = spawnSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        crtPath,
        '-days',
        '3650',
        '-config',
        cfgPath,
      ],
      { stdio: 'inherit' }
    );
    if (gen.status !== 0) {
      throw new Error('openssl failed to generate self-signed certificate');
    }

    const p12 = spawnSync(
      'openssl',
      [
        'pkcs12',
        '-export',
        '-legacy',
        '-inkey',
        keyPath,
        '-in',
        crtPath,
        '-out',
        p12Path,
        '-passout',
        `pass:${p12Pass}`,
      ],
      { stdio: 'inherit' }
    );
    if (p12.status !== 0) {
      // Retry without -legacy for LibreSSL on macOS
      const p12Fallback = spawnSync(
        'openssl',
        [
          'pkcs12',
          '-export',
          '-inkey',
          keyPath,
          '-in',
          crtPath,
          '-out',
          p12Path,
          '-passout',
          `pass:${p12Pass}`,
        ],
        { stdio: 'inherit' }
      );
      if (p12Fallback.status !== 0) {
        throw new Error('openssl pkcs12 export failed');
      }
    }

    const loginKeychain = path.join(os.homedir(), 'Library', 'Keychains', 'login.keychain-db');
    const imp = spawnSync(
      'security',
      [
        'import',
        p12Path,
        '-k',
        loginKeychain,
        '-P',
        p12Pass,
        '-T',
        '/usr/bin/codesign',
        '-T',
        '/usr/bin/security',
      ],
      { stdio: 'inherit' }
    );
    if (imp.status !== 0) {
      throw new Error('security import into login.keychain-db failed');
    }

    console.log(`[cert] Trusting "${CERT_NAME}" for Code Signing (macOS may prompt for your login password)...`);
    spawnSync(
      'security',
      ['add-trusted-cert', '-r', 'trustRoot', '-p', 'codeSign', '-k', loginKeychain, crtPath],
      { stdio: 'inherit' }
    );

    if (hasLocalCert()) {
      console.log(`[cert] Success! "${CERT_NAME}" is ready.`);
      console.log('[cert] Future runs of "npm run build:macos" / "npm run build:macos:universal" will auto-sign with it.');
    } else {
      console.log(
        `[cert] Imported "${CERT_NAME}" into login Keychain. Open Keychain Access -> login -> Certificates -> double-click "${CERT_NAME}" -> Trust -> Code Signing = Always Trust.`
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
