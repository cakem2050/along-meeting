import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalMeetingServer } from '../meeting-local-server.mjs';
import { getDefaultMeetingConfig, resolveInitialProjectPath, saveMeetingConfig, loadMeetingConfig } from './meeting-config.mjs';
import { compileNativeRecorderIfNeeded } from './recorder-manager.mjs';

async function invokeLocalHandler(handler, { method = 'GET', url = '/', headers = {}, body = null } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  req.destroy = () => {};

  const chunks = [];
  let statusCode = 200;
  const responseHeaders = {};
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const res = {
    setHeader(k, v) {
      responseHeaders[k.toLowerCase()] = v;
    },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) {
        responseHeaders[k.toLowerCase()] = v;
      }
    },
    write(chunk) {
      chunks.push(Buffer.from(chunk));
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.from(chunk));
      resolveDone();
    },
  };

  const promise = handler(req, res);
  if (body !== null && body !== undefined) {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    req.emit('data', Buffer.from(raw, 'utf-8'));
  }
  req.emit('end');
  await Promise.all([promise, done]);

  const text = Buffer.concat(chunks).toString('utf-8');
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json response
  }
  return { statusCode, headers: responseHeaders, text, json };
}

test('Local HTTP server enforces X-Along-Token auth and serves MeetingService tools', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-local-srv-'));
  const dataDir = path.join(tmpDir, 'data');
  const libDir = path.join(tmpDir, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });

  const prevStandalone = process.env.ALONG_MEETING_STANDALONE;
  const prevLib = process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR;
  process.env.ALONG_MEETING_STANDALONE = '1';
  process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR = libDir;

  const instance = createLocalMeetingServer({
    pluginDataDir: dataDir,
    authToken: 'test-secret-token-123',
  });

  try {
    // Health check works without token
    const healthRes = await invokeLocalHandler(instance.requestHandler, { method: 'GET', url: '/health' });
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.json.ok, true);

    // Tool call without token is rejected with 401
    const unauthRes = await invokeLocalHandler(instance.requestHandler, {
      method: 'POST',
      url: '/api/tool/app_meeting_snapshot',
      headers: { 'Content-Type': 'application/json' },
      body: {},
    });
    assert.equal(unauthRes.statusCode, 401);

    // Tool call with valid X-Along-Token succeeds and resolves standalone default library
    const okRes = await invokeLocalHandler(instance.requestHandler, {
      method: 'POST',
      url: '/api/tool/app_meeting_snapshot',
      headers: {
        'Content-Type': 'application/json',
        'X-Along-Token': 'test-secret-token-123',
      },
      body: {},
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.json.structuredContent.projectPath, libDir);
    assert.equal(okRes.json.structuredContent.runtime.mode, 'standalone');
    assert.equal(okRes.json.structuredContent.runtime.defaultLibraryPath, libDir);
  } finally {
    await instance.close();
    if (prevStandalone === undefined) delete process.env.ALONG_MEETING_STANDALONE;
    else process.env.ALONG_MEETING_STANDALONE = prevStandalone;
    if (prevLib === undefined) delete process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR;
    else process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR = prevLib;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Standalone config defaults engine away from antigravity_native and protects Keychain-managed keys', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-cfg-standalone-'));
  const libDir = path.join(tmpDir, 'AlongMeeting');
  const prevStandalone = process.env.ALONG_MEETING_STANDALONE;
  const prevKeychain = process.env.ALONG_MEETING_KEYCHAIN_MANAGED;
  const prevLib = process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR;
  const prevGemini = process.env.GEMINI_API_KEY;

  try {
    process.env.ALONG_MEETING_STANDALONE = '1';
    process.env.ALONG_MEETING_KEYCHAIN_MANAGED = '1';
    process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR = libDir;
    delete process.env.GEMINI_API_KEY;

    const defaultsNoKey = getDefaultMeetingConfig();
    assert.equal(defaultsNoKey.defaultEngine, 'local_whisper');

    process.env.GEMINI_API_KEY = 'AIza-keychain-runtime-secret';
    const defaultsWithKey = getDefaultMeetingConfig();
    assert.equal(defaultsWithKey.defaultEngine, 'gemini_api');

    const resolvedLib = resolveInitialProjectPath(tmpDir);
    assert.equal(resolvedLib, libDir);
    assert.equal(fs.existsSync(libDir), true);

    // Attempt to save geminiApiKey while Keychain-managed should NOT write plaintext to disk
    saveMeetingConfig(tmpDir, { geminiApiKey: 'AIza-should-not-persist-to-json' });
    const persisted = loadMeetingConfig(tmpDir);
    assert.equal(persisted.geminiApiKey, '');
  } finally {
    if (prevStandalone === undefined) delete process.env.ALONG_MEETING_STANDALONE;
    else process.env.ALONG_MEETING_STANDALONE = prevStandalone;
    if (prevKeychain === undefined) delete process.env.ALONG_MEETING_KEYCHAIN_MANAGED;
    else process.env.ALONG_MEETING_KEYCHAIN_MANAGED = prevKeychain;
    if (prevLib === undefined) delete process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR;
    else process.env.ALONG_MEETING_DEFAULT_LIBRARY_DIR = prevLib;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('compileNativeRecorderIfNeeded uses bundled prebuilt binary on macOS even when Swift source is absent', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-rec-bin-'));
  const fakeBin = path.join(tmpDir, 'meeting-audio-capture');
  fs.writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const prevOverride = process.env.ALONG_MEETING_NATIVE_RECORDER_PATH;
  try {
    process.env.ALONG_MEETING_NATIVE_RECORDER_PATH = fakeBin;
    const res = compileNativeRecorderIfNeeded({ force: false, platform: 'darwin' });
    assert.equal(res.ok, true);
    assert.equal(res.cached, true);
    assert.equal(res.binaryPath, fakeBin);
  } finally {
    if (prevOverride === undefined) delete process.env.ALONG_MEETING_NATIVE_RECORDER_PATH;
    else process.env.ALONG_MEETING_NATIVE_RECORDER_PATH = prevOverride;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
