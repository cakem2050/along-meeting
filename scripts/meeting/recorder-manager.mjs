import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import {
  detectAudioConverter,
  detectFfprobe,
  detectWhisperBinary,
  detectWhisperModel,
  getNativeRecorderPath,
  getNativeRecorderSourcePath,
  isLiveRecordingSupportedPlatform,
  loadMeetingConfig,
} from './meeting-config.mjs';
import {
  ALLOWED_AUDIO_EXTS,
  createMeetingSession,
  getMeeting,
  getNextChunkAndSessionInfo,
  updateMeetingMeta,
} from './meeting-store.mjs';

export function compileNativeRecorderIfNeeded({ force = false, platform = process.platform } = {}) {
  if (!isLiveRecordingSupportedPlatform(platform)) {
    return {
      ok: false,
      skipped: true,
      reason: 'Native live recorder is supported on macOS and Windows; other platforms support audio file import.',
    };
  }

  const binPath = getNativeRecorderPath(platform);
  const srcPath = getNativeRecorderSourcePath(platform);

  if (platform === 'win32') {
    if (!force && fs.existsSync(binPath)) {
      return { ok: true, cached: true, binaryPath: binPath };
    }
    if (!fs.existsSync(srcPath)) {
      return { ok: false, reason: `Windows recorder source not found: ${srcPath}` };
    }
    fs.mkdirSync(path.dirname(binPath), { recursive: true });
    const res = spawnSync(
      'go',
      ['build', '-trimpath', '-ldflags=-s -w -H=windowsgui', '-o', binPath, '.'],
      {
        cwd: srcPath,
        encoding: 'utf-8',
        timeout: 120000,
        windowsHide: true,
        env: { ...process.env, CGO_ENABLED: '0', GOOS: 'windows', GOARCH: 'amd64' },
      }
    );
    if (res.status !== 0 || !fs.existsSync(binPath)) {
      return {
        ok: false,
        reason: (res.stderr || res.stdout || 'Windows recorder binary missing and Go compiler not available').trim(),
      };
    }
    return { ok: true, cached: false, binaryPath: binPath };
  }

  if (!force && fs.existsSync(binPath)) {
    return { ok: true, cached: true, binaryPath: binPath };
  }

  if (!fs.existsSync(srcPath)) {
    return { ok: false, reason: `Swift source not found: ${srcPath}` };
  }

  fs.mkdirSync(path.dirname(binPath), { recursive: true });
  const moduleCache = path.join(os.tmpdir(), 'along-meeting-swift-module-cache');
  fs.mkdirSync(moduleCache, { recursive: true });

  const targetArch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const res = spawnSync(
    'swiftc',
    [
      '-O',
      '-parse-as-library',
      '-target',
      `${targetArch}-apple-macos13.0`,
      '-module-cache-path',
      moduleCache,
      '-framework',
      'AppKit',
      '-framework',
      'AVFoundation',
      '-framework',
      'ScreenCaptureKit',
      '-framework',
      'CoreMedia',
      '-framework',
      'CoreAudio',
      '-framework',
      'CoreGraphics',
      srcPath,
      '-o',
      binPath,
    ],
    { encoding: 'utf-8', timeout: 120000 }
  );

  if (res.status !== 0) {
    return {
      ok: false,
      reason: (res.stderr || res.stdout || 'swiftc compilation failed').trim(),
    };
  }
  return { ok: true, cached: false, binaryPath: binPath };
}

export function probeAudioDurationSec(filePath, { pluginDataDir, platform = process.platform, ffprobePath, spawnSyncFn = spawnSync } = {}) {
  if (platform === 'darwin' && fs.existsSync('/usr/bin/afinfo')) {
    const res = spawnSyncFn('/usr/bin/afinfo', [filePath], { encoding: 'utf-8', timeout: 5000 });
    if (res && res.status === 0 && res.stdout) {
      const m = res.stdout.match(/estimated duration:\s*([0-9.]+)\s*sec/i);
      if (m) return Math.round(Number(m[1]) * 10) / 10;
    }
  }
  const probeBin = ffprobePath !== undefined ? ffprobePath : detectFfprobe(pluginDataDir, platform);
  if (probeBin) {
    const res = spawnSyncFn(
      probeBin,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
      { encoding: 'utf-8', timeout: 5000, windowsHide: true }
    );
    if (res && res.status === 0 && res.stdout) {
      const secs = Number(String(res.stdout).trim());
      if (Number.isFinite(secs) && secs > 0) {
        return Math.round(secs * 10) / 10;
      }
    }
  }
  // WAV header fallback
  try {
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(44);
    fs.readSync(fd, hdr, 0, 44, 0);
    fs.closeSync(fd);
    if (hdr.toString('ascii', 0, 4) === 'RIFF' && hdr.toString('ascii', 8, 12) === 'WAVE') {
      const byteRate = hdr.readUInt32LE(28);
      const dataSize = hdr.readUInt32LE(40);
      if (byteRate > 0) return Math.round((dataSize / byteRate) * 10) / 10;
    }
  } catch {
    // ignore
  }
  return 0;
}

export function convertToWhisperWav(inputPath, outputWavPath, { pluginDataDir } = {}) {
  const conv = detectAudioConverter(pluginDataDir);
  if (!conv) {
    return { ok: false, reason: 'No audio converter (afconvert / ffmpeg) found on this machine.' };
  }
  if (conv.kind === 'afconvert') {
    const res = spawnSync(
      conv.path,
      ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', inputPath, outputWavPath],
      { encoding: 'utf-8', timeout: 120000 }
    );
    if (res.status !== 0 || !fs.existsSync(outputWavPath)) {
      return { ok: false, reason: (res.stderr || res.stdout || 'afconvert failed').trim() };
    }
    return { ok: true, converter: 'afconvert', outputPath: outputWavPath };
  }
  const res = spawnSync(
    conv.path,
    ['-y', '-i', inputPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', outputWavPath],
    { encoding: 'utf-8', timeout: 120000, windowsHide: true }
  );
  if (res.status !== 0 || !fs.existsSync(outputWavPath)) {
    return { ok: false, reason: (res.stderr || res.stdout || 'ffmpeg failed').trim() };
  }
  return { ok: true, converter: 'ffmpeg', outputPath: outputWavPath };
}

const ENV_CACHE_TTL_MS = 60_000;
const PENDING_CONTROL_TTL_MS = 2_000;

export function formatNativeRecorderError(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';

  // Summarize macOS ObjC/Swift NSException crash dumps instead of saving full hex stack traces
  const nsExcMatch = text.match(
    /Terminating app due to uncaught exception\s+'([^']+)'(?:,\s*reason:\s*'([\s\S]*?)')?(?:\s*\*\*\*|\s*$)/i
  );
  if (nsExcMatch) {
    const excName = nsExcMatch[1].trim();
    const rawReason = (nsExcMatch[2] || '').replace(/\s+/g, ' ').trim();
    const cleanReason = rawReason.replace(/\s*<AVAudioFormat\s+0x[0-9a-f]+:\s*([^>]+)>/gi, ' ($1)');
    return cleanReason ? `${excName}: ${cleanReason}` : excName;
  }

  // Strip raw call stack block if present on other native crashes
  const beforeStack = text.split(/\*\*\*\s*First throw call stack:/i)[0].trim();
  const compact = beforeStack
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' — ');
  return compact.length > 320 ? `${compact.slice(0, 317)}...` : compact;
}

export class RecorderManager {
  constructor(pluginDataDir, options = {}) {
    this.pluginDataDir = pluginDataDir;
    this.onChunkFinalized = typeof options.onChunkFinalized === 'function' ? options.onChunkFinalized : null;
    this.onRecordingStopped = typeof options.onRecordingStopped === 'function' ? options.onRecordingStopped : null;
    this.active = null;
    this._envCache = null;
    this._envCacheAt = 0;
    this._bindCleanup();
  }

  invalidateEnvironmentCache() {
    this._envCache = null;
    this._envCacheAt = 0;
  }

  _bindCleanup() {
    const cleanup = () => {
      if (this.active?.proc && !this.active.proc.killed) {
        try {
          this.active.proc.stdin?.write('stop\n');
          this.active.proc.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    };
    process.once('exit', cleanup);
  }

  checkEnvironment({ force = false } = {}) {
    if (!force && this._envCache && Date.now() - this._envCacheAt < ENV_CACHE_TTL_MS) {
      return this._envCache;
    }
    const config = loadMeetingConfig(this.pluginDataDir);
    const supported = isLiveRecordingSupportedPlatform(process.platform);
    const binPath = getNativeRecorderPath(process.platform);
    const binaryExists = fs.existsSync(binPath);
    const whisperBin = detectWhisperBinary(config.whisperBinaryPath, this.pluginDataDir);
    const whisperModel = detectWhisperModel(this.pluginDataDir, config.whisperModelPath);
    const converter = detectAudioConverter(this.pluginDataDir);

    let permissions = {
      platform: process.platform,
      arch: process.arch,
      micPermission: supported ? 'unknown' : 'unsupported',
      screenPermission: process.platform === 'win32',
      devices: [],
    };

    if (supported && binaryExists) {
      const res = spawnSync(binPath, ['--check-permissions'], {
        encoding: 'utf-8',
        timeout: 5000,
        windowsHide: true,
      });
      if (res.status === 0 && res.stdout) {
        try {
          permissions = JSON.parse(res.stdout.trim().split(/\r?\n/).pop() || '{}');
        } catch {
          // keep default
        }
      }
    }

    const result = {
      platform: process.platform,
      arch: process.arch,
      liveRecordingSupported: supported,
      nativeRecorderReady: supported && binaryExists,
      nativeRecorderPath: binPath,
      permissions,
      whisperReady: Boolean(whisperBin && whisperModel),
      whisperBinaryPath: whisperBin,
      whisperModelPath: whisperModel,
      audioConverter: converter,
    };
    this._envCache = result;
    this._envCacheAt = Date.now();
    return result;
  }

  requestPermissions() {
    if (!isLiveRecordingSupportedPlatform(process.platform)) {
      return this.checkEnvironment({ force: true });
    }
    const compiled = compileNativeRecorderIfNeeded();
    if (!compiled.ok) {
      throw new Error(`Could not prepare native recorder: ${compiled.reason}`);
    }
    spawnSync(getNativeRecorderPath(process.platform), ['--request-permissions'], {
      encoding: 'utf-8',
      timeout: 15000,
      windowsHide: true,
    });
    return this.checkEnvironment({ force: true });
  }

  resetPermissions(bundleId = 'com.along.meeting') {
    if (process.platform === 'darwin') {
      spawnSync('/usr/bin/tccutil', ['reset', 'ScreenCapture', bundleId], {
        encoding: 'utf-8',
        timeout: 5000,
      });
      spawnSync('/usr/bin/tccutil', ['reset', 'Microphone', bundleId], {
        encoding: 'utf-8',
        timeout: 5000,
      });
      this.invalidateEnvironmentCache();
      this.requestPermissions();
      this.openSystemSettings('screen');
    }
    return this.checkEnvironment({ force: true });
  }

  openSystemSettings(pane = 'screen') {
    if (process.platform === 'darwin') {
      const url =
        pane === 'mic'
          ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
          : 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
      const res = spawnSync('/usr/bin/open', [url], { encoding: 'utf-8', timeout: 5000 });
      return { opened: res.status === 0, url };
    }
    if (process.platform === 'win32') {
      const url = pane === 'mic' ? 'ms-settings:privacy-microphone' : 'ms-settings:sound';
      const res = spawnSync('cmd.exe', ['/c', 'start', '', url], {
        encoding: 'utf-8',
        timeout: 5000,
        windowsHide: true,
      });
      return { opened: res.status === 0, url };
    }
    return { opened: false, reason: 'Only supported on macOS and Windows.' };
  }

  getRecordingStatus() {
    if (!this.active) {
      return {
        isRecording: false,
        state: 'idle',
        meetingId: null,
        projectPath: null,
        source: null,
        sessionIndex: null,
        micMuted: false,
        liveMode: false,
        elapsedSec: 0,
        micLevel: 0,
        micDb: -90,
        systemLevel: 0,
        systemDb: -90,
        chunkIndex: 0,
        chunksRecorded: 0,
        lastError: null,
      };
    }
    const a = this.active;
    return {
      isRecording: a.state === 'recording' || a.state === 'paused' || a.state === 'starting',
      state: a.state,
      meetingId: a.meetingId,
      projectPath: a.projectPath,
      title: a.title,
      source: a.source,
      sessionIndex: a.sessionIndex,
      micMuted: Boolean(a.micMuted),
      liveMode: Boolean(a.liveMode),
      elapsedSec: a.elapsedSec,
      micLevel: a.micLevel,
      micDb: a.micDb,
      systemLevel: a.systemLevel,
      systemDb: a.systemDb,
      chunkIndex: a.chunkIndex,
      chunksRecorded: a.chunks.length,
      lastError: a.lastError,
    };
  }

  async startRecording({
    projectPath,
    meetingId,
    title = 'Untitled Meeting',
    template = 'general_mom',
    source = 'both',
    language = 'th',
    chunkSeconds = 300,
    startMicMuted = false,
    liveMode = false,
    groupId = null,
  }) {
    if (this.active && (this.active.state === 'recording' || this.active.state === 'paused')) {
      throw new Error(`Already recording meeting "${this.active.title}" (${this.active.meetingId}). Stop it first.`);
    }
    if (!isLiveRecordingSupportedPlatform(process.platform)) {
      throw new Error(
        'Live recording is supported on macOS and Windows. On Linux, please use "Import Audio File" to transcribe and summarize recordings.'
      );
    }

    const compiled = compileNativeRecorderIfNeeded();
    if (!compiled.ok) {
      throw new Error(`Failed to prepare native audio recorder: ${compiled.reason}`);
    }

    const nowIso = new Date().toISOString();
    let isAppend = false;
    let session;
    let sessionIndex = 1;
    let startChunkIndex = 1;
    let baseChunks = [];
    let baseSessions = [];
    let prevStatus = 'idle';

    if (typeof meetingId === 'string' && meetingId.trim()) {
      const info = getNextChunkAndSessionInfo(projectPath, meetingId.trim());
      isAppend = true;
      session = info.meeting;
      sessionIndex = info.nextSessionIndex;
      startChunkIndex = info.nextChunkIndex;
      baseChunks = info.existingChunks.map((c) => {
        const clean = { ...c };
        delete clean.micExists;
        delete clean.systemExists;
        delete clean.mixExists;
        delete clean.importExists;
        return clean;
      });
      baseSessions = info.existingSessions;
      prevStatus = session.status || 'recorded';
      fs.mkdirSync(session.audioDir, { recursive: true });
    } else {
      session = createMeetingSession({
        projectPath,
        title,
        template,
        source,
        language,
        groupId,
      });
    }

    const baseDurationSec = baseSessions.reduce((acc, s) => acc + (Number(s.durationSec) || 0), 0);
    const activeSessionRecord = {
      sessionIndex,
      source,
      recordedAt: nowIso,
      durationSec: 0,
    };

    const buildMergedPatch = (sessionChunks, sessionElapsedSec, extra = {}) => {
      const tagged = sessionChunks.map((c) => ({
        ...c,
        sessionIndex,
        recordedAt: c.recordedAt || nowIso,
      }));
      const sessionDur = Math.round(Math.max(0, Number(sessionElapsedSec) || 0) * 10) / 10;
      const mergedChunks = [...baseChunks, ...tagged];
      const mergedSessions = [
        ...baseSessions,
        { ...activeSessionRecord, durationSec: sessionDur },
      ];
      return {
        chunks: mergedChunks,
        sessions: mergedSessions,
        durationSec: Math.round((baseDurationSec + sessionDur) * 10) / 10,
        ...extra,
      };
    };

    updateMeetingMeta(projectPath, session.id, {
      status: 'recording',
      sessions: [...baseSessions, activeSessionRecord],
      lastError: null,
    });

    const canMuteMic = source === 'both' || source === 'mic';
    const initialMicMuted = Boolean(startMicMuted && canMuteMic);

    const binPath = getNativeRecorderPath(process.platform);
    const spawnArgs = [
      '--record',
      '--output-dir',
      session.audioDir,
      '--source',
      source,
      '--chunk-seconds',
      String(Math.max(15, Number(chunkSeconds) || 300)),
      '--start-chunk-index',
      String(startChunkIndex),
      '--title',
      session.title,
    ];
    if (initialMicMuted) {
      spawnArgs.push('--start-mic-muted');
    }
    if (process.platform === 'darwin' && process.env.ALONG_MEETING_DISABLE_HELPER_MENUBAR === '1') {
      spawnArgs.push('--no-menubar');
    }
    const proc = spawn(binPath, spawnArgs, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

    const state = {
      proc,
      projectPath,
      meetingId: session.id,
      title: session.title,
      source,
      sessionIndex,
      micMuted: initialMicMuted,
      liveMode: Boolean(liveMode),
      isAppend,
      prevStatus,
      stopNotified: false,
      state: 'starting',
      elapsedSec: 0,
      micLevel: 0,
      micDb: -90,
      systemLevel: 0,
      systemDb: -90,
      chunkIndex: startChunkIndex,
      chunks: [],
      lastError: null,
      stopWaiters: [],
    };
    this.active = state;

    let readyResolve;
    let readyReject;
    const readyPromise = new Promise((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    let settled = false;

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        return;
      }

      if (ev.type === 'ready') {
        state.state = 'recording';
        if (typeof ev.micMuted === 'boolean') state.micMuted = ev.micMuted;
        if (!settled) {
          settled = true;
          readyResolve(ev);
        }
      } else if (ev.type === 'level') {
        const now = Date.now();
        if (typeof ev.micMuted === 'boolean') {
          if (state.pendingMicMuted !== null && state.pendingMicMuted !== undefined && now < (state.pendingMicMutedUntil || 0)) {
            if (ev.micMuted === state.pendingMicMuted) {
              state.pendingMicMuted = null;
              state.pendingMicMutedUntil = 0;
              state.micMuted = ev.micMuted;
            }
          } else {
            state.pendingMicMuted = null;
            state.pendingMicMutedUntil = 0;
            state.micMuted = ev.micMuted;
          }
        }
        state.micLevel = state.micMuted ? 0 : Number(ev.micLevel) || 0;
        state.micDb = state.micMuted ? -90 : Number(ev.micDb) || -90;
        state.systemLevel = Number(ev.systemLevel) || 0;
        state.systemDb = Number(ev.systemDb) || -90;
        state.elapsedSec = Number(ev.elapsedSec) || state.elapsedSec;
        state.chunkIndex = Number(ev.chunkIndex) || state.chunkIndex;
        const reportedState = ev.paused ? 'paused' : 'recording';
        if (state.pendingState && now < (state.pendingStateUntil || 0)) {
          if (reportedState === state.pendingState) {
            state.pendingState = null;
            state.pendingStateUntil = 0;
            state.state = reportedState;
          }
        } else {
          state.pendingState = null;
          state.pendingStateUntil = 0;
          state.state = reportedState;
        }
      } else if (ev.type === 'mic_muted') {
        state.pendingMicMuted = null;
        state.pendingMicMutedUntil = 0;
        state.micMuted = Boolean(ev.micMuted);
        if (state.micMuted) {
          state.micLevel = 0;
          state.micDb = -90;
        }
      } else if (ev.type === 'paused') {
        state.pendingState = null;
        state.pendingStateUntil = 0;
        state.state = 'paused';
        state.elapsedSec = Number(ev.elapsedSec) || state.elapsedSec;
        try {
          updateMeetingMeta(
            projectPath,
            session.id,
            buildMergedPatch(state.chunks, state.elapsedSec, { status: 'paused' })
          );
        } catch {
          // ignore
        }
      } else if (ev.type === 'resumed') {
        state.pendingState = null;
        state.pendingStateUntil = 0;
        state.state = 'recording';
        try {
          updateMeetingMeta(projectPath, session.id, { status: 'recording' });
        } catch {
          // ignore
        }
      } else if (ev.type === 'chunk_finalized') {
        const chunkEntry = {
          chunkIndex: ev.chunkIndex,
          sessionIndex,
          recordedAt: nowIso,
          startSec: ev.startSec,
          endSec: ev.endSec,
          durationSec: ev.durationSec,
          micFile: ev.micFile || null,
          systemFile: ev.systemFile || null,
          mixFile: ev.mixFile || null,
          micHasSpeech: Boolean(ev.micHasSpeech),
          systemHasSpeech: Boolean(ev.systemHasSpeech),
        };
        const existsIdx = state.chunks.findIndex((c) => c.chunkIndex === chunkEntry.chunkIndex);
        if (existsIdx >= 0) state.chunks[existsIdx] = chunkEntry;
        else state.chunks.push(chunkEntry);

        try {
          updateMeetingMeta(
            projectPath,
            session.id,
            buildMergedPatch(
              state.chunks,
              Math.max(state.elapsedSec, Number(ev.endSec) || 0),
              { audioUpdatedAt: new Date().toISOString() }
            )
          );
        } catch {
          // ignore
        }
        if (this.onChunkFinalized) {
          try {
            this.onChunkFinalized({
              projectPath,
              meetingId: session.id,
              chunk: chunkEntry,
              liveMode: state.liveMode,
            });
          } catch {
            // Live pipeline hook must never disrupt recording
          }
        }
      } else if (ev.type === 'stopped') {
        const finalChunks = Array.isArray(ev.chunks) && ev.chunks.length > 0 ? ev.chunks : state.chunks;
        state.chunks = finalChunks;
        state.elapsedSec = Number(ev.totalSec) || state.elapsedSec;
        state.state = 'stopped';
        try {
          if (isAppend && finalChunks.length === 0) {
            updateMeetingMeta(projectPath, session.id, {
              status: prevStatus,
              sessions: baseSessions,
              chunks: baseChunks,
              durationSec: Math.round(baseDurationSec * 10) / 10,
              lastError: null,
            });
          } else {
            const diskSnapshot = getMeeting(projectPath, session.id, { includeContent: false });
            const nextStatus = diskSnapshot?.hasSummary
              ? 'summarized'
              : diskSnapshot?.hasTranscript
                ? 'transcribed'
                : isAppend && (prevStatus === 'summarized' || prevStatus === 'transcribed')
                  ? prevStatus
                  : 'recorded';
            updateMeetingMeta(
              projectPath,
              session.id,
              buildMergedPatch(finalChunks, state.elapsedSec, {
                status: nextStatus,
                audioUpdatedAt: new Date().toISOString(),
                lastError: null,
              })
            );
          }
        } catch {
          // ignore
        }
        if (!state.stopNotified && this.onRecordingStopped) {
          state.stopNotified = true;
          try {
            this.onRecordingStopped({
              projectPath,
              meetingId: session.id,
              chunks: finalChunks,
              liveMode: state.liveMode,
              aborted: false,
            });
          } catch {
            // Live pipeline hook must never disrupt recording cleanup
          }
        }
      } else if (ev.type === 'error') {
        state.lastError = ev.message || ev.code || 'Recording error';
        if (!settled) {
          settled = true;
          readyReject(new Error(state.lastError));
        }
      }
    });

    let stderrText = '';
    proc.stderr.on('data', (d) => {
      stderrText += d.toString('utf-8');
    });

    proc.on('close', (code) => {
      const formattedStderr = formatNativeRecorderError(stderrText);
      const exitError = state.lastError || (code !== 0 ? formattedStderr : null);
      if (!settled) {
        settled = true;
        readyReject(
          new Error(state.lastError || formattedStderr || `Audio recorder exited prematurely (code ${code})`)
        );
      }
      if (state.state !== 'stopped') {
        try {
          if (isAppend && state.chunks.length === 0) {
            updateMeetingMeta(projectPath, session.id, {
              status: prevStatus,
              sessions: baseSessions,
              chunks: baseChunks,
              durationSec: Math.round(baseDurationSec * 10) / 10,
              lastError: exitError,
            });
          } else {
            const diskSnapshot = getMeeting(projectPath, session.id, { includeContent: false });
            const nextStatus = diskSnapshot?.hasSummary
              ? 'summarized'
              : diskSnapshot?.hasTranscript
                ? 'transcribed'
                : isAppend && (prevStatus === 'summarized' || prevStatus === 'transcribed')
                  ? prevStatus
                  : state.chunks.length > 0
                    ? 'recorded'
                    : 'error';
            updateMeetingMeta(
              projectPath,
              session.id,
              buildMergedPatch(state.chunks, state.elapsedSec, {
                status: nextStatus,
                audioUpdatedAt: state.chunks.length > 0 ? new Date().toISOString() : undefined,
                lastError: exitError,
              })
            );
          }
        } catch {
          // ignore
        }
        if (!state.stopNotified && this.onRecordingStopped) {
          state.stopNotified = true;
          try {
            this.onRecordingStopped({
              projectPath,
              meetingId: session.id,
              chunks: state.chunks,
              liveMode: state.liveMode,
              aborted: Boolean(exitError),
            });
          } catch {
            // ignore
          }
        }
      }
      const waiters = state.stopWaiters.splice(0);
      if (this.active === state) {
        this.active = null;
      }
      for (const resolve of waiters) resolve();
    });

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        readyReject(
          new Error(
            process.platform === 'win32'
              ? 'Timed out waiting for Windows audio recorder to start (check Microphone privacy settings and active audio devices).'
              : 'Timed out waiting for macOS audio recorder to start (check Microphone/Screen permissions).'
          )
        );
      }
    }, 10000);

    try {
      await readyPromise;
      clearTimeout(timeout);
      return {
        meeting: getMeeting(projectPath, session.id, { includeContent: true }),
        recording: this.getRecordingStatus(),
      };
    } catch (err) {
      clearTimeout(timeout);
      try {
        if (isAppend) {
          updateMeetingMeta(projectPath, session.id, {
            status: prevStatus,
            sessions: baseSessions,
            chunks: baseChunks,
            durationSec: Math.round(baseDurationSec * 10) / 10,
            lastError: err.message,
          });
        } else {
          updateMeetingMeta(projectPath, session.id, { status: 'error', lastError: err.message });
        }
      } catch {
        // ignore
      }
      if (this.active === state) this.active = null;
      throw err;
    }
  }

  updateActiveTitle(meetingId, title) {
    if (
      this.active &&
      this.active.meetingId === meetingId &&
      typeof title === 'string' &&
      title.trim()
    ) {
      this.active.title = title.trim();
    }
  }

  setMicMuted(muted) {
    if (!this.active || (this.active.state !== 'recording' && this.active.state !== 'paused')) {
      throw new Error('No active recording to change microphone mute state.');
    }
    if (this.active.source !== 'both' && this.active.source !== 'mic') {
      throw new Error('Active recording does not capture microphone audio.');
    }
    const nextMuted = Boolean(muted);
    this.active.pendingMicMuted = nextMuted;
    this.active.pendingMicMutedUntil = Date.now() + PENDING_CONTROL_TTL_MS;
    this.active.proc?.stdin?.write(`${nextMuted ? 'mute_mic' : 'unmute_mic'}\n`);
    this.active.micMuted = nextMuted;
    if (nextMuted) {
      this.active.micLevel = 0;
      this.active.micDb = -90;
    }
    return this.getRecordingStatus();
  }

  pauseRecording() {
    if (!this.active || this.active.state !== 'recording') {
      throw new Error('No active recording to pause.');
    }
    this.active.pendingState = 'paused';
    this.active.pendingStateUntil = Date.now() + PENDING_CONTROL_TTL_MS;
    this.active.proc.stdin.write('pause\n');
    this.active.state = 'paused';
    return this.getRecordingStatus();
  }

  resumeRecording() {
    if (!this.active || this.active.state !== 'paused') {
      throw new Error('No paused recording to resume.');
    }
    this.active.pendingState = 'recording';
    this.active.pendingStateUntil = Date.now() + PENDING_CONTROL_TTL_MS;
    this.active.proc.stdin.write('resume\n');
    this.active.state = 'recording';
    return this.getRecordingStatus();
  }

  async stopRecording() {
    if (!this.active) {
      throw new Error('No active recording to stop.');
    }
    const state = this.active;
    const { projectPath, meetingId } = state;

    const waitClose = new Promise((resolve) => {
      state.stopWaiters.push(resolve);
      setTimeout(resolve, 15000);
    });

    try {
      state.proc.stdin.write('stop\n');
      state.proc.stdin.end();
    } catch {
      try {
        state.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }

    await waitClose;
    return {
      meeting: getMeeting(projectPath, meetingId, { includeContent: true }),
      recording: this.getRecordingStatus(),
    };
  }

  importAudioFile({
    projectPath,
    meetingId,
    sourceFilePath,
    base64Data,
    fileName,
    title,
    template = 'general_mom',
    language = 'th',
    groupId = null,
  }) {
    let origName = '';
    let buf = null;

    if (typeof sourceFilePath === 'string' && sourceFilePath.trim()) {
      const resolved = path.resolve(sourceFilePath.trim());
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        throw new Error(`Audio file not found: ${resolved}`);
      }
      origName = path.basename(resolved);
      buf = fs.readFileSync(resolved);
    } else if (typeof base64Data === 'string' && base64Data.trim()) {
      origName = path.basename(String(fileName || 'imported-audio.m4a'));
      const cleanB64 = base64Data.includes(',') ? base64Data.split(',').pop() : base64Data;
      buf = Buffer.from(cleanB64, 'base64');
    } else {
      throw new Error('Provide either sourceFilePath or base64Data to import audio.');
    }

    const ext = path.extname(origName).toLowerCase() || '.m4a';
    if (!ALLOWED_AUDIO_EXTS.has(ext)) {
      throw new Error(`Unsupported audio extension "${ext}". Allowed: ${[...ALLOWED_AUDIO_EXTS].join(', ')}`);
    }

    const nowIso = new Date().toISOString();
    let isAppend = false;
    let session;
    let sessionIndex = 1;
    let chunkIndex = 1;
    let baseChunks = [];
    let baseSessions = [];
    let prevStatus = 'idle';

    if (typeof meetingId === 'string' && meetingId.trim()) {
      const info = getNextChunkAndSessionInfo(projectPath, meetingId.trim());
      isAppend = true;
      session = info.meeting;
      sessionIndex = info.nextSessionIndex;
      chunkIndex = info.nextChunkIndex;
      baseChunks = info.existingChunks.map((c) => {
        const clean = { ...c };
        delete clean.micExists;
        delete clean.systemExists;
        delete clean.mixExists;
        delete clean.importExists;
        return clean;
      });
      baseSessions = info.existingSessions;
      prevStatus = session.status || 'recorded';
      fs.mkdirSync(session.audioDir, { recursive: true });
    } else {
      const inferredTitle =
        String(title || '').trim() ||
        path.basename(origName, ext).replace(/[-_]+/g, ' ').trim() ||
        'Imported Meeting';

      session = createMeetingSession({
        projectPath,
        title: inferredTitle,
        template,
        source: 'import',
        language,
        groupId,
      });
    }

    const prefix = `chunk-${String(chunkIndex).padStart(3, '0')}`;
    const savedImportName = `${prefix}-import${ext}`;
    const savedImportPath = path.join(session.audioDir, savedImportName);
    fs.writeFileSync(savedImportPath, buf);

    const wavName = `${prefix}-whisper.wav`;
    const wavPath = path.join(session.audioDir, wavName);
    let whisperWavFile = null;
    if (ext === '.wav') {
      const conv = convertToWhisperWav(savedImportPath, wavPath, { pluginDataDir: this.pluginDataDir });
      whisperWavFile = conv.ok ? wavName : savedImportName;
    } else {
      const conv = convertToWhisperWav(savedImportPath, wavPath, { pluginDataDir: this.pluginDataDir });
      if (conv.ok) whisperWavFile = wavName;
    }

    const durationSec = probeAudioDurationSec(
      whisperWavFile ? path.join(session.audioDir, whisperWavFile) : savedImportPath,
      { pluginDataDir: this.pluginDataDir }
    );

    const chunk = {
      chunkIndex,
      sessionIndex,
      recordedAt: nowIso,
      startSec: 0,
      endSec: durationSec,
      durationSec,
      micFile: null,
      systemFile: null,
      mixFile: savedImportName,
      importFile: savedImportName,
      whisperWavFile,
      micHasSpeech: true,
      systemHasSpeech: false,
    };

    const newSessionRecord = {
      sessionIndex,
      source: 'import',
      recordedAt: nowIso,
      durationSec,
    };
    const mergedSessions = [...baseSessions, newSessionRecord];
    const totalDuration = Math.round(
      mergedSessions.reduce((acc, s) => acc + (Number(s.durationSec) || 0), 0) * 10
    ) / 10;

    const nextStatus =
      isAppend && (prevStatus === 'summarized' || prevStatus === 'transcribed')
        ? prevStatus
        : 'recorded';

    const updated = updateMeetingMeta(projectPath, session.id, {
      status: nextStatus,
      ...(isAppend ? {} : { source: 'import' }),
      durationSec: totalDuration,
      sessions: mergedSessions,
      chunks: [...baseChunks, chunk],
      audioUpdatedAt: nowIso,
      lastError: null,
    });

    return updated;
  }
}
