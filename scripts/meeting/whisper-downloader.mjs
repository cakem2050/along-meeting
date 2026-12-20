import fs from 'node:fs';
import path from 'node:path';
import {
  WHISPER_MODEL_FILENAME,
  WHISPER_MODEL_URL,
  detectWhisperModel,
  getDefaultModelsDir,
} from './meeting-config.mjs';

const MIN_VALID_MODEL_BYTES = 10 * 1024 * 1024; // 10 MB sanity guard

export class WhisperModelDownloader {
  constructor({ pluginDataDir = null, fetchImpl = fetch, onProgress = null } = {}) {
    this.pluginDataDir = pluginDataDir;
    this.fetchImpl = fetchImpl;
    this.onProgress = onProgress;
    this._minBytes = MIN_VALID_MODEL_BYTES;
    this._abortController = null;
    this._activePromise = null;
    this._state = this._buildInitialState();
  }

  _buildInitialState() {
    const existing = detectWhisperModel(this.pluginDataDir);
    return {
      state: existing ? 'ready' : 'idle',
      modelFileName: WHISPER_MODEL_FILENAME,
      targetPath: existing || path.join(getDefaultModelsDir(this.pluginDataDir), WHISPER_MODEL_FILENAME),
      downloadedBytes: existing ? this._safeFileSize(existing) : 0,
      totalBytes: existing ? this._safeFileSize(existing) : 0,
      percent: existing ? 100 : 0,
      speedBps: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    };
  }

  _safeFileSize(filePath) {
    try {
      return fs.statSync(filePath).size;
    } catch {
      return 0;
    }
  }

  _emit(patch) {
    this._state = {
      ...this._state,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    if (typeof this.onProgress === 'function') {
      try {
        this.onProgress(this.getStatus());
      } catch {
        // Never break download stream due to listener error
      }
    }
    return this.getStatus();
  }

  getStatus() {
    if (!this._activePromise && (this._state.state === 'idle' || this._state.state === 'ready')) {
      const existing = detectWhisperModel(this.pluginDataDir);
      const targetReady =
        this._state.state === 'ready' &&
        this._state.targetPath &&
        this._safeFileSize(this._state.targetPath) >= this._minBytes;
      if (existing && this._state.state !== 'ready') {
        const size = this._safeFileSize(existing);
        this._state = {
          ...this._state,
          state: 'ready',
          targetPath: existing,
          downloadedBytes: size,
          totalBytes: size,
          percent: 100,
          speedBps: 0,
          error: null,
          updatedAt: new Date().toISOString(),
        };
      } else if (!existing && !targetReady && this._state.state === 'ready') {
        this._state = this._buildInitialState();
      }
    }
    return { ...this._state };
  }

  start({ url = WHISPER_MODEL_URL, targetDir = null, minBytes = MIN_VALID_MODEL_BYTES } = {}) {
    if (this._activePromise) {
      return this.getStatus();
    }
    this._minBytes = minBytes;

    const existing = detectWhisperModel(this.pluginDataDir);
    if (existing && !targetDir) {
      const size = this._safeFileSize(existing);
      return this._emit({
        state: 'ready',
        targetPath: existing,
        downloadedBytes: size,
        totalBytes: size,
        percent: 100,
        speedBps: 0,
        error: null,
      });
    }

    const modelsDir = targetDir ? path.resolve(targetDir) : getDefaultModelsDir(this.pluginDataDir);
    const finalPath = path.join(modelsDir, WHISPER_MODEL_FILENAME);
    const partPath = `${finalPath}.part`;

    fs.mkdirSync(modelsDir, { recursive: true });

    const controller = new AbortController();
    this._abortController = controller;

    this._emit({
      state: 'downloading',
      targetPath: finalPath,
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      speedBps: 0,
      error: null,
    });

    this._activePromise = this._runDownload({
      url,
      finalPath,
      partPath,
      minBytes,
      signal: controller.signal,
    }).finally(() => {
      this._activePromise = null;
      this._abortController = null;
    });

    return this.getStatus();
  }

  cancel() {
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
    if (this._state.state === 'downloading' || this._state.state === 'verifying') {
      const partPath = `${this._state.targetPath}.part`;
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore cleanup error
      }
      return this._emit({
        state: 'cancelled',
        speedBps: 0,
        error: null,
      });
    }
    return this.getStatus();
  }

  async waitForCompletion() {
    if (this._activePromise) {
      await this._activePromise;
    }
    return this.getStatus();
  }

  async _runDownload({ url, finalPath, partPath, minBytes, signal }) {
    let writeStream = null;
    try {
      const res = await this.fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal,
      });

      if (!res || !res.ok || !res.body) {
        const status = res?.status || 'network_error';
        throw new Error(`Failed to download Whisper model (HTTP ${status}).`);
      }

      const contentLengthHeader = res.headers?.get?.('content-length');
      const totalBytes = Number(contentLengthHeader) > 0 ? Number(contentLengthHeader) : 0;

      writeStream = fs.createWriteStream(partPath);
      const reader = res.body.getReader();

      let downloadedBytes = 0;
      const startedAt = Date.now();
      let lastEmitAt = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal.aborted) {
          throw Object.assign(new Error('Download cancelled'), { name: 'AbortError' });
        }
        const chunk = Buffer.from(value);
        downloadedBytes += chunk.length;
        if (!writeStream.write(chunk)) {
          await new Promise((resolve, reject) => {
            writeStream.once('drain', resolve);
            writeStream.once('error', reject);
          });
        }

        const now = Date.now();
        if (now - lastEmitAt >= 200) {
          lastEmitAt = now;
          const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
          const speedBps = Math.round(downloadedBytes / elapsedSec);
          const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
          this._emit({
            state: 'downloading',
            downloadedBytes,
            totalBytes,
            percent,
            speedBps,
          });
        }
      }

      await new Promise((resolve, reject) => {
        writeStream.end((err) => (err ? reject(err) : resolve()));
      });
      writeStream = null;

      if (signal.aborted) {
        throw Object.assign(new Error('Download cancelled'), { name: 'AbortError' });
      }

      this._emit({
        state: 'verifying',
        downloadedBytes,
        totalBytes: totalBytes || downloadedBytes,
        percent: 99,
        speedBps: 0,
      });

      const finalSize = this._safeFileSize(partPath);
      if (finalSize < minBytes) {
        throw new Error(
          `Downloaded Whisper model file is incomplete (${finalSize} bytes < ${minBytes} bytes minimum).`
        );
      }

      fs.renameSync(partPath, finalPath);
      this._emit({
        state: 'ready',
        targetPath: finalPath,
        downloadedBytes: finalSize,
        totalBytes: finalSize,
        percent: 100,
        speedBps: 0,
        error: null,
      });
    } catch (err) {
      if (writeStream) {
        try {
          writeStream.destroy();
        } catch {
          // ignore
        }
      }
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore
      }

      if (signal.aborted || err?.name === 'AbortError') {
        this._emit({
          state: 'cancelled',
          speedBps: 0,
          error: null,
        });
        return;
      }

      this._emit({
        state: 'error',
        speedBps: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
