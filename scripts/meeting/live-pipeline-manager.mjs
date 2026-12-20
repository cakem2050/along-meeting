import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LIVE_SPEED_PRESETS,
  VALID_LIVE_SPEED_PRESETS,
  detectWhisperBinary,
  detectWhisperModel,
  loadMeetingConfig,
  resolveEffectiveGeminiKey,
} from './meeting-config.mjs';
import {
  getMeeting,
  saveSummary,
  saveTranscript,
  updateMeetingMeta,
} from './meeting-store.mjs';
import {
  buildAgentLiveAudioDeltaPrompt,
  buildAgentLiveTextDeltaPrompt,
  parseWhisperJsonFile,
  runWhisperCli,
  summarizeDeltaWithGemini,
  transcribeChunkWithGemini,
} from './transcribe-manager.mjs';
import {
  DEFAULT_AGY_MAX_BATCH_BYTES,
  DEFAULT_AGY_MAX_FILES_PER_BATCH,
  packAudioBatches,
  resolveTargetAudioEntries,
} from './native-audio-planner.mjs';

const MAX_LIVE_LOGS = 80;
const MAX_CONSECUTIVE_TRANSIENT_FAILURES = 3;
const MIN_SUBSTANTIAL_DELTA_CHARS = 20;
const RATE_LIMIT_COOLDOWN_MS = 30_000;
const RATE_LIMIT_ERROR_RE = /(429|rate[\s_-]?limit|quota|resource[\s_-]?exhausted|too many requests)/i;

export function hasSubstantialDeltaText(segments = []) {
  const joined = (Array.isArray(segments) ? segments : [])
    .map((s) => String(s?.text || '').trim())
    .join('')
    .replace(/\s+/g, '');
  return joined.length >= MIN_SUBSTANTIAL_DELTA_CHARS;
}

export function resolveLiveEnginePairing({
  config,
  pluginDataDir,
  agyCliPath,
  preferredEngine,
  speedPreset,
} = {}) {
  const chosen = preferredEngine || config?.defaultEngine || 'antigravity_native';
  const rawPreset = speedPreset ?? config?.liveSpeedPreset;
  const resolvedPreset = VALID_LIVE_SPEED_PRESETS.has(rawPreset) ? rawPreset : 'custom';
  const presetSpec = LIVE_SPEED_PRESETS[resolvedPreset] || null;

  const fastSec = Math.max(
    15,
    Math.min(
      300,
      Number(presetSpec ? presetSpec.liveChunkSecondsFast : config?.liveChunkSecondsFast) || 30
    )
  );
  const nativeSec = Math.max(
    30,
    Math.min(
      600,
      Number(presetSpec ? presetSpec.liveChunkSecondsNative : config?.liveChunkSecondsNative) || 60
    )
  );
  const summaryEveryChunks = Math.max(
    1,
    Math.min(
      10,
      Number(presetSpec ? presetSpec.liveSummaryEveryChunks : config?.liveSummaryEveryChunks) || 2
    )
  );
  const geminiKey = resolveEffectiveGeminiKey(config);
  const geminiModel = config?.geminiModel || 'gemini-2.5-flash';

  if (chosen === 'local_whisper') {
    const whisperBin = detectWhisperBinary(config?.whisperBinaryPath, pluginDataDir);
    const whisperModel = detectWhisperModel(pluginDataDir, config?.whisperModelPath);
    if (!whisperBin || !whisperModel) {
      return {
        ok: false,
        preferredEngine: chosen,
        sttEngine: 'local_whisper',
        summaryEngine: null,
        liveSpeedPreset: resolvedPreset,
        liveChunkSeconds: fastSec,
        summaryEveryChunks,
        degradedReason: null,
        error:
          'ไม่พบ whisper-cli หรือไฟล์โมเดล Whisper สำหรับโหมดสรุปสด — รัน npm run setup หรือสลับ Engine ใน Settings',
      };
    }

    let summaryEngine = null;
    let degradedReason = null;
    if (agyCliPath) {
      summaryEngine = 'agy_cli';
    } else if (geminiKey) {
      summaryEngine = 'gemini_api';
    } else {
      degradedReason =
        'ไม่พบ agy CLI หรือ GEMINI_API_KEY — ระบบจะแสดงเฉพาะบทสนทนาสด (Live Transcript) ระหว่างอัด';
    }

    return {
      ok: true,
      preferredEngine: chosen,
      sttEngine: 'local_whisper',
      summaryEngine,
      whisperBin,
      whisperModel,
      geminiKey,
      geminiModel,
      agyCliPath: agyCliPath || null,
      liveSpeedPreset: resolvedPreset,
      liveChunkSeconds: fastSec,
      summaryEveryChunks,
      degradedReason,
      error: null,
    };
  }

  if (chosen === 'gemini_api') {
    if (!geminiKey) {
      return {
        ok: false,
        preferredEngine: chosen,
        sttEngine: 'gemini_api',
        summaryEngine: 'gemini_api',
        liveSpeedPreset: resolvedPreset,
        liveChunkSeconds: fastSec,
        summaryEveryChunks,
        degradedReason: null,
        error:
          'ยังไม่ได้ตั้งค่า GEMINI_API_KEY สำหรับโหมดสรุปสด — เพิ่ม Key ใน Settings หรือสลับใช้ Antigravity Native / Local Whisper',
      };
    }
    return {
      ok: true,
      preferredEngine: chosen,
      sttEngine: 'gemini_api',
      summaryEngine: 'gemini_api',
      geminiKey,
      geminiModel,
      agyCliPath: agyCliPath || null,
      liveSpeedPreset: resolvedPreset,
      liveChunkSeconds: fastSec,
      summaryEveryChunks,
      degradedReason: null,
      error: null,
    };
  }

  // Default: antigravity_native (Zero-Config via agy CLI)
  if (!agyCliPath) {
    return {
      ok: false,
      preferredEngine: 'antigravity_native',
      sttEngine: 'antigravity_native',
      summaryEngine: 'agy_cli',
      liveSpeedPreset: resolvedPreset,
      liveChunkSeconds: nativeSec,
      summaryEveryChunks: 1,
      degradedReason: null,
      error:
        'ยังไม่พบ Antigravity CLI (agy) สำหรับโหมดสรุปสดอัตโนมัติ — กดติดตั้ง & ล็อกอิน agy หรือสลับใช้ Whisper / Gemini ใน Settings',
    };
  }

  return {
    ok: true,
    preferredEngine: 'antigravity_native',
    sttEngine: 'antigravity_native',
    summaryEngine: 'agy_cli',
    agyCliPath,
    geminiKey,
    geminiModel,
    liveSpeedPreset: resolvedPreset,
    liveChunkSeconds: nativeSec,
    summaryEveryChunks: 1,
    degradedReason: null,
    error: null,
  };
}

export class LivePipelineManager {
  constructor(pluginDataDir, options = {}) {
    this.pluginDataDir = pluginDataDir;
    this.agyRunner = options.agyRunner;
    this.getAgyCliPath = options.getAgyCliPath || (() => null);
    this.fetchImpl = options.fetchImpl || fetch;
    this.runWhisperFn = options.runWhisperFn || runWhisperCli;
    this.transcribeGeminiFn = options.transcribeGeminiFn || transcribeChunkWithGemini;
    this.summarizeGeminiFn = options.summarizeGeminiFn || summarizeDeltaWithGemini;
    this.onFinalPolish = options.onFinalPolish || null;
    this.maxBatchBytes = options.maxBatchBytes ?? DEFAULT_AGY_MAX_BATCH_BYTES;
    this.maxFilesPerBatch = options.maxFilesPerBatch ?? DEFAULT_AGY_MAX_FILES_PER_BATCH;
    this.sessions = new Map();
  }

  _appendLog(session, level, message, detail = null) {
    if (!session || !message) return;
    if (!Array.isArray(session.logs)) session.logs = [];
    const cleanMsg = String(message).trim();
    if (!cleanMsg) return;
    const cleanDetail = detail ? String(detail).replace(/\s+/g, ' ').trim().slice(0, 200) : null;
    const last = session.logs[session.logs.length - 1];
    if (last && last.level === level && last.message === cleanMsg && (last.detail || null) === cleanDetail) {
      return;
    }
    session.logs.push({
      ts: new Date().toISOString(),
      level,
      message: cleanMsg,
      ...(cleanDetail ? { detail: cleanDetail } : {}),
    });
    if (session.logs.length > MAX_LIVE_LOGS) {
      session.logs.splice(0, session.logs.length - MAX_LIVE_LOGS);
    }
  }

  getStatus(meetingId) {
    if (!meetingId) return null;
    const s = this.sessions.get(meetingId);
    if (!s) return null;
    return {
      meetingId: s.meetingId,
      enabled: Boolean(s.enabled),
      paused: Boolean(s.paused),
      userPaused: Boolean(s.userPaused),
      status: s.status,
      sttEngine: s.sttEngine || null,
      summaryEngine: s.summaryEngine || null,
      liveSpeedPreset: s.liveSpeedPreset || 'fast',
      liveModel: s.agyModel || null,
      liveChunkSeconds: s.liveChunkSeconds || 60,
      summaryEveryChunks: s.summaryEveryChunks || 1,
      pendingChunkCount: s.pendingChunkIndices.length,
      processedChunks: s.processedChunks,
      skippedSilentChunks: s.skippedSilentChunks,
      currentChunkIndex: s.currentChunkIndex || null,
      progressMessage: s.progressMessage || null,
      lastTranscriptAt: s.lastTranscriptAt || null,
      lastSummaryAt: s.lastSummaryAt || null,
      cooldownUntil: s.cooldownUntil && s.cooldownUntil > Date.now() ? s.cooldownUntil : null,
      degradedReason: s.degradedReason || null,
      needsAuth: Boolean(s.needsAuth),
      lastError: s.lastError || null,
      logs: Array.isArray(s.logs) ? s.logs : [],
    };
  }

  startSession({
    projectPath,
    meetingId,
    templateId,
    language = 'th',
    engine,
    speedPreset,
  }) {
    if (!meetingId) return null;
    this.cancelSession(meetingId);

    const config = loadMeetingConfig(this.pluginDataDir);
    const agyCliPath = this.getAgyCliPath();
    const pairing = resolveLiveEnginePairing({
      config,
      pluginDataDir: this.pluginDataDir,
      agyCliPath,
      preferredEngine: engine || config.defaultEngine,
      speedPreset,
    });

    const liveAgyModel = (config.liveAgyCliModel || config.agyCliModel || '').trim();
    const session = {
      meetingId,
      projectPath,
      templateId: templateId || config.defaultTemplate || 'general_mom',
      language: language || config.defaultLanguage || 'th',
      agyModel: liveAgyModel,
      liveSpeedPreset: pairing.liveSpeedPreset || 'fast',
      liveAutoFinalPolish: config.liveAutoFinalPolish !== false,
      enabled: true,
      paused: !pairing.ok,
      userPaused: false,
      draining: false,
      running: false,
      cancelled: false,
      status: !pairing.ok
        ? 'paused_error'
        : pairing.degradedReason
          ? 'degraded_transcript_only'
          : 'listening',
      sttEngine: pairing.sttEngine,
      summaryEngine: pairing.summaryEngine,
      whisperBin: pairing.whisperBin || null,
      whisperModel: pairing.whisperModel || null,
      geminiKey: pairing.geminiKey || '',
      geminiModel: pairing.geminiModel || 'gemini-2.5-flash',
      agyCliPath: pairing.agyCliPath || null,
      liveChunkSeconds: pairing.liveChunkSeconds,
      summaryEveryChunks: pairing.summaryEveryChunks,
      pendingChunkIndices: [],
      processedChunks: 0,
      skippedSilentChunks: 0,
      chunksSinceLastSummary: 0,
      hasEverSummarized: false,
      unsummarizedSegments: [],
      consecutiveFailures: 0,
      cooldownUntil: 0,
      currentChunkIndex: null,
      progressMessage: !pairing.ok
        ? pairing.error
        : pairing.degradedReason
          ? 'กำลังรอครบช่วงเสียง (โหมดเฉพาะบทสนทนาสด)...'
          : `กำลังรอครบช่วงเสียง (${pairing.liveChunkSeconds} วิ/รอบ)...`,
      lastTranscriptAt: null,
      lastSummaryAt: null,
      degradedReason: pairing.degradedReason || null,
      needsAuth: false,
      lastError: pairing.ok ? null : pairing.error,
      activeController: null,
      activeAgyJobKey: `live:${meetingId}`,
      logs: [],
      doneWaiters: [],
    };

    if (!pairing.ok) {
      this._appendLog(session, 'error', pairing.error);
    } else if (pairing.degradedReason) {
      this._appendLog(session, 'warn', pairing.degradedReason);
    } else {
      const pairLabel =
        pairing.sttEngine === 'antigravity_native'
          ? `Antigravity Native (agy CLI ทุก ${pairing.liveChunkSeconds} วิ)`
          : `${pairing.sttEngine} (${pairing.liveChunkSeconds} วิ) + ${pairing.summaryEngine} (สรุปทุก ${pairing.summaryEveryChunks} ช่วง)`;
      this._appendLog(session, 'info', `เปิดโหมดสรุปสดระหว่างอัด: ${pairLabel}`);
    }

    this.sessions.set(meetingId, session);
    return {
      session: this.getStatus(meetingId),
      liveChunkSeconds: pairing.liveChunkSeconds,
      pairingOk: pairing.ok,
    };
  }

  pauseSession(meetingId) {
    const s = this.sessions.get(meetingId);
    if (!s) return null;
    s.paused = true;
    s.userPaused = true;
    if (!s.running) {
      s.status = 'paused';
      s.progressMessage = 'พักการสรุปสดชั่วคราว (ยังอัดเสียงลงเครื่องตามปกติ)';
    }
    this._appendLog(s, 'info', 'ผู้ใช้พักการสรุปสดชั่วคราว (เสียงยังถูกบันทึกครบทุก chunk)');
    return this.getStatus(meetingId);
  }

  resumeSession(meetingId) {
    const s = this.sessions.get(meetingId);
    if (!s) return null;

    // Re-resolve pairing in case user just installed/logged in agy or added Gemini key
    const config = loadMeetingConfig(this.pluginDataDir);
    const pairing = resolveLiveEnginePairing({
      config,
      pluginDataDir: this.pluginDataDir,
      agyCliPath: this.getAgyCliPath(),
      preferredEngine: s.sttEngine || config.defaultEngine,
    });
    if (!pairing.ok) {
      s.paused = true;
      s.status = 'paused_error';
      s.lastError = pairing.error;
      s.progressMessage = pairing.error;
      this._appendLog(s, 'error', pairing.error);
      return this.getStatus(meetingId);
    }

    s.sttEngine = pairing.sttEngine;
    s.summaryEngine = pairing.summaryEngine;
    s.whisperBin = pairing.whisperBin || null;
    s.whisperModel = pairing.whisperModel || null;
    s.geminiKey = pairing.geminiKey || '';
    s.geminiModel = pairing.geminiModel || 'gemini-2.5-flash';
    s.agyCliPath = pairing.agyCliPath || null;
    s.degradedReason = pairing.degradedReason || null;
    s.paused = false;
    s.userPaused = false;
    s.needsAuth = false;
    s.lastError = null;
    s.consecutiveFailures = 0;
    s.cooldownUntil = 0;
    if (!s.running) {
      s.status = s.degradedReason ? 'degraded_transcript_only' : 'listening';
      s.progressMessage =
        s.pendingChunkIndices.length > 0
          ? `กำลังเริ่มประมวลผล ${s.pendingChunkIndices.length} ช่วงที่ค้างอยู่...`
          : `กำลังรอครบช่วงเสียง (${s.liveChunkSeconds} วิ/รอบ)...`;
    }
    this._appendLog(s, 'info', 'เปิดการทำงานสรุปสดต่อแล้ว');
    this._pump(s);
    return this.getStatus(meetingId);
  }

  cancelSession(meetingId) {
    const s = this.sessions.get(meetingId);
    if (!s) return false;
    s.cancelled = true;
    s.paused = true;
    s.draining = false;
    if (s.activeController) {
      try {
        s.activeController.abort();
      } catch {
        // ignore
      }
      s.activeController = null;
    }
    if (this.agyRunner) {
      this.agyRunner.cancelJob(s.activeAgyJobKey);
    }
    const waiters = s.doneWaiters.splice(0);
    for (const resolve of waiters) resolve();
    this.sessions.delete(meetingId);
    return true;
  }

  _markSilentChunkDone(session, chunkIndex) {
    try {
      const m = getMeeting(session.projectPath, session.meetingId, { includeContent: false });
      if (!m) return;
      const existing = Array.isArray(m.transcribedChunkIndices) ? m.transcribedChunkIndices : [];
      if (!existing.includes(chunkIndex)) {
        const nextIndices = [...existing, chunkIndex].sort((a, b) => a - b);
        updateMeetingMeta(session.projectPath, session.meetingId, {
          transcribedChunkIndices: nextIndices,
        });
      }
    } catch {
      // ignore non-critical silence marker error
    }
  }

  enqueueChunk({ projectPath, meetingId, chunk }) {
    const s = this.sessions.get(meetingId);
    if (!s || !s.enabled || s.cancelled || !chunk) return;
    if (projectPath) s.projectPath = projectPath;

    const idx = Number(chunk.chunkIndex);
    if (!Number.isInteger(idx) || idx < 1) return;

    const isRecordedDualOrSingle = Boolean(chunk.micFile || chunk.systemFile);
    const hasSpeech =
      !isRecordedDualOrSingle || Boolean(chunk.micHasSpeech) || Boolean(chunk.systemHasSpeech);

    if (!hasSpeech) {
      s.skippedSilentChunks += 1;
      this._markSilentChunkDone(s, idx);
      this._appendLog(s, 'info', `ข้าม Chunk #${idx} (ช่วงเงียบไม่มีเสียงพูด)`);
      return;
    }

    if (!s.pendingChunkIndices.includes(idx)) {
      s.pendingChunkIndices.push(idx);
      s.pendingChunkIndices.sort((a, b) => a - b);
    }

    if (!s.paused && !s.running) {
      this._pump(s);
    } else if (s.running && !s.paused) {
      this._appendLog(
        s,
        'info',
        `เก็บ Chunk #${idx} เข้าคิวรอ (ค้าง ${s.pendingChunkIndices.length} ช่วง — จะรวบประมวลผลต่อทันที)`
      );
    }
  }

  onRecordingStopped({ projectPath, meetingId, chunks = [], aborted = false } = {}) {
    const s = this.sessions.get(meetingId);
    if (!s || !s.enabled || s.cancelled) return;
    if (projectPath) s.projectPath = projectPath;

    if (aborted) {
      this._appendLog(s, 'warn', 'การอัดเสียงหยุดผิดปกติ — หยุดคิวสรุปสด');
      this.cancelSession(meetingId);
      return;
    }

    // Enqueue any finalized trailing chunk(s) not yet transcribed
    let transcribedSet = new Set();
    try {
      const latest = getMeeting(s.projectPath, s.meetingId, { includeContent: false });
      transcribedSet = new Set(latest?.transcribedChunkIndices || []);
    } catch {
      // ignore
    }

    for (const chunk of Array.isArray(chunks) ? chunks : []) {
      const idx = Number(chunk?.chunkIndex);
      if (!Number.isInteger(idx) || idx < 1) continue;
      if (transcribedSet.has(idx) || s.pendingChunkIndices.includes(idx)) continue;

      const isRecorded = Boolean(chunk.micFile || chunk.systemFile);
      const hasSpeech = !isRecorded || Boolean(chunk.micHasSpeech) || Boolean(chunk.systemHasSpeech);
      if (!hasSpeech) {
        s.skippedSilentChunks += 1;
        this._markSilentChunkDone(s, idx);
        continue;
      }
      s.pendingChunkIndices.push(idx);
    }
    s.pendingChunkIndices.sort((a, b) => a - b);

    // If user explicitly paused live mode or it paused on an unrecovered auth/config error, don't force AI after Stop
    if (s.userPaused || s.status === 'paused_error') {
      this._appendLog(
        s,
        'info',
        'หยุดอัดเสียงแล้ว — คงสถานะโหมดสดที่พักไว้ (สามารถกดวิเคราะห์/สรุปเองได้ทันที)'
      );
      const waiters = s.doneWaiters.splice(0);
      for (const resolve of waiters) resolve();
      this.sessions.delete(meetingId);
      return;
    }

    s.draining = true;
    s.status = 'finalizing';
    s.progressMessage =
      s.pendingChunkIndices.length > 0
        ? `หยุดอัดเสียงแล้ว — กำลังเก็บตก ${s.pendingChunkIndices.length} ช่วงสุดท้าย...`
        : 'หยุดอัดเสียงแล้ว — กำลังเตรียมเรียบเรียงสรุปฉบับสมบูรณ์...';
    this._appendLog(s, 'step', s.progressMessage);

    if (!s.running) {
      this._pump(s);
    }
  }

  waitForIdle(meetingId, timeoutMs = 10_000) {
    const s = this.sessions.get(meetingId);
    if (!s || (!s.running && !s.draining)) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      s.doneWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  _runAgySingleStep(session, prompt, { progressPrefix = '' } = {}) {
    return new Promise((resolve, reject) => {
      if (session.cancelled) {
        reject(Object.assign(new Error('Live session cancelled'), { cancelled: true }));
        return;
      }
      if (!this.agyRunner || !session.agyCliPath) {
        reject(Object.assign(new Error('ไม่พบ agy CLI'), { isConfigError: true }));
        return;
      }
      try {
        this.agyRunner.startJob({
          meetingId: session.activeAgyJobKey,
          projectPath: session.projectPath,
          prompt,
          model: session.agyModel,
          binaryPath: session.agyCliPath,
          onProgress: (msg) => {
            if (this.sessions.get(session.meetingId) === session && !session.cancelled) {
              session.progressMessage = progressPrefix ? `${progressPrefix}: ${msg}` : msg;
            }
          },
          onLog: (entry) => {
            if (this.sessions.get(session.meetingId) === session && !session.cancelled) {
              this._appendLog(session, entry.level || 'info', entry.message, entry.detail || null);
            }
          },
          onExit: (res) => {
            if (res.cancelled || session.cancelled) {
              reject(Object.assign(new Error('Live step cancelled'), { cancelled: true }));
              return;
            }
            if (res.needsAuth || res.needsMcpPermission) {
              const err = new Error(
                res.needsAuth
                  ? 'Antigravity CLI (agy) ยังไม่ได้ล็อกอิน — กด "ล็อกอิน agy" แล้วกดเปิด Live ต่อได้'
                  : 'Antigravity CLI (agy) ถูกปฏิเสธสิทธิ์เรียก MCP ในโหมด headless'
              );
              err.needsAuth = Boolean(res.needsAuth);
              err.needsMcpPermission = Boolean(res.needsMcpPermission);
              err.isConfigError = true;
              reject(err);
              return;
            }
            if (res.timedOut) {
              reject(new Error('agy CLI ใช้เวลานานเกินกำหนดในรอบสรุปสด'));
              return;
            }
            if (res.exitCode !== 0 && res.error) {
              reject(new Error(res.error));
              return;
            }
            resolve(res);
          },
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  async _processWhisperChunks(session, chunkIndices) {
    const meeting = getMeeting(session.projectPath, session.meetingId, { includeContent: true });
    if (!meeting) return [];

    const chunkMap = new Map((meeting.chunks || []).map((c) => [c.chunkIndex, c]));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-live-whisper-'));
    const controller = new AbortController();
    session.activeController = controller;

    const newSegments = [];
    const processedIndices = [];

    try {
      for (const idx of chunkIndices) {
        if (session.cancelled) return [];
        const chunk = chunkMap.get(idx);
        if (!chunk) continue;

        session.currentChunkIndex = idx;
        session.status = 'transcribing';
        session.progressMessage = `กำลังถอดเสียงสด Chunk #${idx} (Whisper)...`;
        this._appendLog(session, 'step', `กำลังถอดเสียงสด Chunk #${idx} ด้วย Whisper...`);

        const offsetSec = Number(chunk.startSec) || 0;
        const sessionIndex = chunk.sessionIndex || 1;
        const tasks = [];

        if (chunk.micFile && chunk.micExists && chunk.micHasSpeech !== false) {
          tasks.push({
            wavPath: path.join(meeting.audioDir, chunk.micFile),
            speakerKey: 'Me',
          });
        }
        if (chunk.systemFile && chunk.systemExists && chunk.systemHasSpeech !== false) {
          tasks.push({
            wavPath: path.join(meeting.audioDir, chunk.systemFile),
            speakerKey: 'Participant',
          });
        }

        for (let tIdx = 0; tIdx < tasks.length; tIdx += 1) {
          if (session.cancelled) return [];
          const t = tasks[tIdx];
          const outPrefix = path.join(tmpDir, `chunk-${idx}-${tIdx}`);
          const jsonFile = await this.runWhisperFn({
            whisperBin: session.whisperBin,
            modelPath: session.whisperModel,
            wavPath: t.wavPath,
            language: session.language,
            outPrefix,
            signal: controller.signal,
          });
          if (session.cancelled) return [];
          const segs = parseWhisperJsonFile(jsonFile, {
            speakerKey: t.speakerKey,
            offsetSec,
          }).map((seg) => ({
            ...seg,
            sessionIndex,
            chunkIndex: idx,
          }));
          newSegments.push(...segs);
        }
        processedIndices.push(idx);
      }

      if (session.cancelled) return [];

      newSegments.sort((a, b) => (a.sessionIndex - b.sessionIndex) || (a.startSec - b.startSec));
      if (processedIndices.length > 0) {
        saveTranscript(session.projectPath, session.meetingId, {
          engine: 'local_whisper',
          language: session.language,
          segments: newSegments,
          append: true,
          preserveExisting: true,
          chunkIndices: processedIndices,
        });
        session.lastTranscriptAt = new Date().toISOString();
        session.processedChunks += processedIndices.length;
        if (newSegments.length > 0) {
          session.chunksSinceLastSummary += processedIndices.length;
          session.unsummarizedSegments.push(...newSegments);
          this._appendLog(
            session,
            'info',
            `ถอดเสียง Chunk #${processedIndices.join(', #')} สำเร็จ (+${newSegments.length} ช่วงคำพูด)`
          );
        } else {
          this._appendLog(
            session,
            'info',
            `ถอดเสียง Chunk #${processedIndices.join(', #')} แล้ว (ไม่พบคำพูดใหม่)`
          );
        }
      }
      return processedIndices;
    } finally {
      if (session.activeController === controller) {
        session.activeController = null;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  async _processGeminiSttChunks(session, chunkIndices) {
    const meeting = getMeeting(session.projectPath, session.meetingId, { includeContent: true });
    if (!meeting) return [];

    const chunkMap = new Map((meeting.chunks || []).map((c) => [c.chunkIndex, c]));
    const controller = new AbortController();
    session.activeController = controller;

    const newSegments = [];
    const processedIndices = [];

    try {
      for (const idx of chunkIndices) {
        if (session.cancelled) return [];
        const chunk = chunkMap.get(idx);
        if (!chunk) continue;
        const fileName = chunk.mixFile || chunk.importFile || chunk.micFile || chunk.systemFile;
        if (!fileName) continue;

        session.currentChunkIndex = idx;
        session.status = 'transcribing';
        session.progressMessage = `กำลังถอดเสียงสด Chunk #${idx} (Gemini Flash)...`;
        this._appendLog(session, 'step', `กำลังถอดเสียงสด Chunk #${idx} ผ่าน Gemini API...`);

        const segs = (
          await this.transcribeGeminiFn({
            apiKey: session.geminiKey,
            model: session.geminiModel,
            filePath: path.join(meeting.audioDir, fileName),
            language: session.language,
            offsetSec: Number(chunk.startSec) || 0,
            signal: controller.signal,
            fetchImpl: this.fetchImpl,
          })
        ).map((seg) => ({
          ...seg,
          sessionIndex: chunk.sessionIndex || 1,
          chunkIndex: idx,
        }));
        if (session.cancelled) return [];
        newSegments.push(...segs);
        processedIndices.push(idx);
      }

      if (session.cancelled) return [];

      newSegments.sort((a, b) => (a.sessionIndex - b.sessionIndex) || (a.startSec - b.startSec));
      if (processedIndices.length > 0) {
        saveTranscript(session.projectPath, session.meetingId, {
          engine: 'gemini_api',
          language: session.language,
          segments: newSegments,
          append: true,
          preserveExisting: true,
          chunkIndices: processedIndices,
        });
        session.lastTranscriptAt = new Date().toISOString();
        session.processedChunks += processedIndices.length;
        if (newSegments.length > 0) {
          session.chunksSinceLastSummary += processedIndices.length;
          session.unsummarizedSegments.push(...newSegments);
          this._appendLog(
            session,
            'info',
            `ถอดเสียง Chunk #${processedIndices.join(', #')} สำเร็จ (+${newSegments.length} ช่วงคำพูด)`
          );
        }
      }
      return processedIndices;
    } finally {
      if (session.activeController === controller) {
        session.activeController = null;
      }
    }
  }

  async _runDeltaTextSummary(session) {
    if (!session.summaryEngine || session.unsummarizedSegments.length === 0) return;
    const latestMeeting = getMeeting(session.projectPath, session.meetingId, { includeContent: true });
    if (!latestMeeting) return;

    session.status = 'summarizing';
    session.progressMessage = 'กำลังอัปเดตสรุปสด (Live Draft)...';
    this._appendLog(session, 'step', 'กำลังผสานประเด็นใหม่ลงสรุปสด (Delta Merge)...');

    const allSegs = Array.isArray(latestMeeting.transcriptSegments) ? latestMeeting.transcriptSegments : [];
    const recentCount = Math.max(0, allSegs.length - session.unsummarizedSegments.length);
    const recentContextSegments = allSegs.slice(Math.max(0, recentCount - 3), recentCount);

    if (session.summaryEngine === 'gemini_api') {
      const controller = new AbortController();
      session.activeController = controller;
      try {
        const res = await this.summarizeGeminiFn({
          apiKey: session.geminiKey,
          model: session.geminiModel,
          meeting: latestMeeting,
          templateId: session.templateId,
          deltaSegments: session.unsummarizedSegments,
          recentContextSegments,
          existingSummaryMarkdown: latestMeeting.summaryMarkdown || '',
          stage: 'live_draft',
          signal: controller.signal,
          fetchImpl: this.fetchImpl,
        });
        if (session.cancelled) return;
        saveSummary(session.projectPath, session.meetingId, {
          template: session.templateId,
          markdown: res.markdown,
          decisions: res.decisions,
          actionItems: res.actionItems,
          stage: 'live_draft',
        });
        session.lastSummaryAt = new Date().toISOString();
        session.hasEverSummarized = true;
        session.chunksSinceLastSummary = 0;
        session.unsummarizedSegments = [];
        this._appendLog(session, 'info', 'อัปเดตสรุปสด (Live Draft) สำเร็จ');
      } finally {
        if (session.activeController === controller) {
          session.activeController = null;
        }
      }
      return;
    }

    if (session.summaryEngine === 'agy_cli') {
      const beforeSummaryAt = latestMeeting.summaryUpdatedAt || null;
      const prompt = buildAgentLiveTextDeltaPrompt({
        meeting: latestMeeting,
        deltaSegments: session.unsummarizedSegments,
        recentContextSegments,
        templateId: session.templateId,
      });
      await this._runAgySingleStep(session, prompt, { progressPrefix: 'อัปเดตสรุปสด' });
      const after = getMeeting(session.projectPath, session.meetingId, { includeContent: false });
      if (after?.summaryUpdatedAt && after.summaryUpdatedAt !== beforeSummaryAt) {
        session.lastSummaryAt = after.summaryUpdatedAt;
        session.hasEverSummarized = true;
        session.chunksSinceLastSummary = 0;
        session.unsummarizedSegments = [];
        this._appendLog(session, 'info', 'อัปเดตสรุปสด (Live Draft) สำเร็จ');
      } else {
        throw new Error('agy CLI จบรอบสรุปสดโดยยังไม่ได้บันทึก summary.md');
      }
    }
  }

  async _processNativeAgyChunks(session, chunkIndices) {
    const meeting = getMeeting(session.projectPath, session.meetingId, { includeContent: true });
    if (!meeting) return [];

    const idxSet = new Set(chunkIndices);
    const targetChunks = (meeting.chunks || []).filter((c) => idxSet.has(c.chunkIndex));
    if (targetChunks.length === 0) return [];

    const entries = resolveTargetAudioEntries(meeting, targetChunks, { excludeMic: false });
    if (entries.length === 0) return [];

    // Pack into media-safe batch (<= 12 MiB, <= 8 files); if multiple batches queued, process first batch now and leave rest in queue
    const batches = packAudioBatches(entries, {
      maxBatchBytes: this.maxBatchBytes,
      maxFilesPerBatch: this.maxFilesPerBatch,
    });
    const batch = batches[0];
    if (!batch) return [];

    const batchIndices = batch.completedChunkIndices;
    session.currentChunkIndex = batchIndices[0] || null;
    session.status = 'summarizing';
    const rangeLabel =
      batchIndices.length === 1
        ? `Chunk #${batchIndices[0]}`
        : `Chunk #${batchIndices[0]}–#${batchIndices[batchIndices.length - 1]}`;
    session.progressMessage = `กำลังถอดเสียงและอัปเดตสรุปสด ${rangeLabel} (agy)...`;
    this._appendLog(session, 'step', `กำลังถอดเสียงและอัปเดตสรุปสด ${rangeLabel} ผ่าน agy CLI...`);

    const beforeTxAt = meeting.transcriptUpdatedAt || null;
    const beforeSumAt = meeting.summaryUpdatedAt || null;
    const prompt = buildAgentLiveAudioDeltaPrompt({
      meeting,
      entries: batch.entries,
      templateId: session.templateId,
      append: Boolean(meeting.hasTranscript),
      completedChunkIndices: batchIndices,
      excludeMic: false,
    });

    await this._runAgySingleStep(session, prompt, { progressPrefix: `สรุปสด ${rangeLabel}` });

    const after = getMeeting(session.projectPath, session.meetingId, { includeContent: false });
    const txAdvanced = Boolean(after?.transcriptUpdatedAt && after.transcriptUpdatedAt !== beforeTxAt);
    const sumAdvanced = Boolean(after?.summaryUpdatedAt && after.summaryUpdatedAt !== beforeSumAt);

    if (!txAdvanced && !sumAdvanced) {
      throw new Error(`agy CLI จบรอบ ${rangeLabel} โดยยังไม่ได้บันทึกบทสนทนาหรือสรุปสด`);
    }

    if (txAdvanced) session.lastTranscriptAt = after.transcriptUpdatedAt;
    if (sumAdvanced) session.lastSummaryAt = after.summaryUpdatedAt;
    session.processedChunks += batchIndices.length;
    this._appendLog(session, 'info', `อัปเดตบทสนทนาและสรุปสด ${rangeLabel} สำเร็จ`);
    return batchIndices;
  }

  async _finishStopDrain(session) {
    if (session.cancelled) return;
    const latest = getMeeting(session.projectPath, session.meetingId, { includeContent: true });

    // If auto final polish is disabled, flush any remaining unsummarized delta into draft first
    if (!session.liveAutoFinalPolish && session.unsummarizedSegments.length > 0 && session.summaryEngine) {
      try {
        await this._runDeltaTextSummary(session);
      } catch (err) {
        this._appendLog(
          session,
          'warn',
          `ไม่สามารถอัปเดตสรุปร่างช่วงสุดท้ายได้: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    const shouldPolish = Boolean(
      session.liveAutoFinalPolish &&
        latest?.hasTranscript &&
        session.summaryEngine
    );

    if (shouldPolish && typeof this.onFinalPolish === 'function') {
      session.status = 'finalizing';
      session.progressMessage = 'กำลังเรียบเรียงสรุปฉบับสมบูรณ์และสร้างรายงาน PDF...';
      this._appendLog(
        session,
        'step',
        'เก็บตกช่วงสุดท้ายครบแล้ว — กำลังรัน Final Polish จาก transcript เต็มและสร้าง report.pdf'
      );
      try {
        await this.onFinalPolish({
          projectPath: session.projectPath,
          meetingId: session.meetingId,
          templateId: session.templateId,
          summaryEngine: session.summaryEngine,
          geminiKey: session.geminiKey,
          geminiModel: session.geminiModel,
        });
      } catch (err) {
        this._appendLog(
          session,
          'error',
          `Final Polish ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    const waiters = session.doneWaiters.splice(0);
    for (const resolve of waiters) resolve();
    if (this.sessions.get(session.meetingId) === session) {
      this.sessions.delete(session.meetingId);
    }
  }

  _shouldRunDeltaTextSummary(session) {
    if (session.cancelled || !session.summaryEngine) return false;
    if (session.unsummarizedSegments.length === 0) return false;
    if (session.draining && session.liveAutoFinalPolish) return false;
    if (!hasSubstantialDeltaText(session.unsummarizedSegments)) {
      return false;
    }
    // Fast First Paint: produce the first Live Draft right after Chunk #1 has real speech
    if (!session.hasEverSummarized) return true;
    return session.chunksSinceLastSummary >= session.summaryEveryChunks;
  }

  async _pump(session) {
    if (!session || session.running || session.cancelled) return;
    if (session.paused && !session.draining) return;
    if (!session.draining && session.cooldownUntil && Date.now() < session.cooldownUntil) {
      const remainSec = Math.max(1, Math.ceil((session.cooldownUntil - Date.now()) / 1000));
      session.progressMessage = `พักหน่วงกัน Rate Limit (~${remainSec} วิ) — จะรวบส่ง ${session.pendingChunkIndices.length} ช่วงรอบถัดไป`;
      return;
    }

    session.running = true;
    try {
      while (!session.cancelled && (!session.paused || session.draining)) {
        if (session.pendingChunkIndices.length === 0) {
          if (session.draining) {
            await this._finishStopDrain(session);
          } else {
            session.currentChunkIndex = null;
            session.status = session.degradedReason ? 'degraded_transcript_only' : 'listening';
            session.progressMessage = session.degradedReason
              ? 'กำลังรอครบช่วงเสียง (โหมดเฉพาะบทสนทนาสด)...'
              : `กำลังรอครบช่วงเสียง (${session.liveChunkSeconds} วิ/รอบ)...`;
          }
          return;
        }

        // Snapshot & clear queue; any chunks that fail or weren't included in a capped batch get re-queued
        const batchToRun = session.pendingChunkIndices.splice(0);
        try {
          let processed = [];
          if (session.sttEngine === 'local_whisper') {
            processed = await this._processWhisperChunks(session, batchToRun);
            if (this._shouldRunDeltaTextSummary(session)) {
              await this._runDeltaTextSummary(session);
            }
          } else if (session.sttEngine === 'gemini_api') {
            processed = await this._processGeminiSttChunks(session, batchToRun);
            if (this._shouldRunDeltaTextSummary(session)) {
              await this._runDeltaTextSummary(session);
            }
          } else {
            processed = await this._processNativeAgyChunks(session, batchToRun);
          }

          // Re-queue any leftover indices if native batch was capped by media budget
          const processedSet = new Set(processed);
          const remaining = batchToRun.filter((idx) => !processedSet.has(idx));
          if (remaining.length > 0) {
            session.pendingChunkIndices = [...new Set([...remaining, ...session.pendingChunkIndices])].sort(
              (a, b) => a - b
            );
          }
          session.consecutiveFailures = 0;
          session.cooldownUntil = 0;
          session.lastError = null;
        } catch (err) {
          if (session.cancelled || err?.cancelled) return;

          // Re-queue failed chunks so they coalesce with the next cycle
          session.pendingChunkIndices = [...new Set([...batchToRun, ...session.pendingChunkIndices])].sort(
            (a, b) => a - b
          );

          const errMsg = err instanceof Error ? err.message : String(err);
          session.lastError = errMsg;

          if (err?.isConfigError || err?.needsAuth || err?.needsMcpPermission) {
            session.paused = true;
            session.draining = false;
            session.status = 'paused_error';
            session.needsAuth = Boolean(err?.needsAuth);
            session.progressMessage = errMsg;
            this._appendLog(session, 'error', errMsg);
            return;
          }

          if (RATE_LIMIT_ERROR_RE.test(errMsg) && !session.draining) {
            session.cooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
            this._appendLog(
              session,
              'warn',
              `ติด Rate Limit ชั่วคราว — พักหน่วง 30 วินาทีและรวบส่ง ${session.pendingChunkIndices.length} ช่วงรอบถัดไปอัตโนมัติ`,
              errMsg
            );
            session.currentChunkIndex = null;
            session.status = session.degradedReason ? 'degraded_transcript_only' : 'listening';
            session.progressMessage = `พักหน่วงกัน Rate Limit (~30 วิ) — จะรวบส่ง ${session.pendingChunkIndices.length} ช่วงอัตโนมัติ`;
            return;
          }

          session.consecutiveFailures += 1;
          this._appendLog(
            session,
            'warn',
            `รอบสรุปสดล้มเหลวชั่วคราว (ครั้งที่ ${session.consecutiveFailures}/${MAX_CONSECUTIVE_TRANSIENT_FAILURES}) — การอัดเสียงยังทำงานปกติและจะรวบลองใหม่รอบถัดไป`,
            errMsg
          );

          if (session.consecutiveFailures >= MAX_CONSECUTIVE_TRANSIENT_FAILURES || session.draining) {
            session.paused = true;
            session.draining = false;
            session.status = 'paused_error';
            session.progressMessage = `พักการสรุปสดชั่วคราวหลังล้มเหลว ${session.consecutiveFailures} ครั้ง — กดลองใหม่หรือสรุปหลังจบประชุมได้`;
            return;
          }

          // Transient failure while recording: break out of busy loop and wait for next finalized chunk to coalesce
          session.currentChunkIndex = null;
          session.status = session.degradedReason ? 'degraded_transcript_only' : 'listening';
          session.progressMessage = `รอช่วงถัดไปเพื่อรวบส่งใหม่ (${session.pendingChunkIndices.length} ช่วงในคิว)...`;
          return;
        }
      }
    } finally {
      session.running = false;
      if (session.userPaused && !session.cancelled && this.sessions.get(session.meetingId) === session) {
        session.status = 'paused';
        session.progressMessage = 'พักการสรุปสดชั่วคราว (ยังอัดเสียงลงเครื่องตามปกติ)';
      }
      if (!session.draining || session.paused || session.cancelled) {
        const waiters = session.doneWaiters.splice(0);
        for (const resolve of waiters) resolve();
      }
    }
  }
}
