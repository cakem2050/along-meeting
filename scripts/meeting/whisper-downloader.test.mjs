import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WhisperModelDownloader } from './whisper-downloader.mjs';

test('WhisperModelDownloader streams chunks, verifies size, and atomically renames .part file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-whisper-dl-'));
  const modelsDir = path.join(tmpDir, 'models');
  const events = [];

  const mockFetch = async () => {
    const chunkA = Buffer.alloc(64, 0x41);
    const chunkB = Buffer.alloc(64, 0x42);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(chunkA);
        controller.enqueue(chunkB);
        controller.close();
      },
    });
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '128' }),
      body: stream,
    };
  };

  try {
    const downloader = new WhisperModelDownloader({
      pluginDataDir: tmpDir,
      fetchImpl: mockFetch,
      onProgress: (ev) => events.push(ev.state),
    });

    downloader.start({
      url: 'https://example.invalid/model.bin',
      targetDir: modelsDir,
      minBytes: 100,
    });
    const finalStatus = await downloader.waitForCompletion();

    assert.equal(finalStatus.state, 'ready');
    assert.equal(finalStatus.percent, 100);
    assert.equal(finalStatus.downloadedBytes, 128);
    assert.equal(fs.existsSync(finalStatus.targetPath), true);
    assert.equal(fs.existsSync(`${finalStatus.targetPath}.part`), false);
    assert.ok(events.includes('downloading'));
    assert.ok(events.includes('ready'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WhisperModelDownloader cancellation cleans up .part file cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-whisper-cancel-'));
  const modelsDir = path.join(tmpDir, 'models');

  const mockFetch = async (_url, { signal }) => {
    const stream = new ReadableStream({
      pull(controller) {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            controller.enqueue(Buffer.alloc(32, 0x33));
            resolve();
          }, 50);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            },
            { once: true }
          );
        });
      },
    });
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '10000' }),
      body: stream,
    };
  };

  try {
    const downloader = new WhisperModelDownloader({
      pluginDataDir: tmpDir,
      fetchImpl: mockFetch,
    });

    downloader.start({
      url: 'https://example.invalid/model.bin',
      targetDir: modelsDir,
      minBytes: 100,
    });
    await new Promise((r) => setTimeout(r, 80));
    const cancelled = downloader.cancel();
    await downloader.waitForCompletion();

    assert.equal(cancelled.state, 'cancelled');
    assert.equal(fs.existsSync(`${cancelled.targetPath}.part`), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
