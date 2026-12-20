import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  loadMeetingConfig,
  saveMeetingConfig,
} from './meeting-config.mjs';
import {
  createMeetingSession,
  getMeeting,
  saveSummary,
  saveTranscript,
  updateMeetingMeta,
} from './meeting-store.mjs';
import {
  LivePipelineManager,
  hasSubstantialDeltaText,
  resolveLiveEnginePairing,
} from './live-pipeline-manager.mjs';
import {
  buildAgentLiveAudioDeltaPrompt,
  buildAgentLiveTextDeltaPrompt,
} from './transcribe-manager.mjs';
import { MeetingService } from './meeting-service.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTinyWavBuffer(durationMs = 200, sampleRate = 16000) {
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

test('live config persistence, recording status preservation on live_draft, and PDF skip on live_draft', async () => {
  const projectDir = makeTempDir('live-store-proj-');
  const dataDir = makeTempDir('live-store-data-');
  try {
    const savedCfg = saveMeetingConfig(dataDir, {
      liveModeEnabled: true,
      liveChunkSecondsFast: 45,
      liveChunkSecondsNative: 150,
      liveSummaryEveryChunks: 3,
      liveAutoFinalPolish: false,
    });
    const loadedCfg = loadMeetingConfig(dataDir);
    assert.equal(savedCfg.liveModeEnabled, true);
    assert.equal(loadedCfg.liveChunkSecondsFast, 45);
    assert.equal(loadedCfg.liveChunkSecondsNative, 150);
    assert.equal(loadedCfg.liveSummaryEveryChunks, 3);
    assert.equal(loadedCfg.liveAutoFinalPolish, false);

    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Live Recording Status Guard',
      template: 'general_mom',
    });
    updateMeetingMeta(projectDir, session.id, { status: 'recording' });

    // saveTranscript & saveSummary(live_draft) during active recording must preserve status === 'recording'
    const afterTx = saveTranscript(projectDir, session.id, {
      engine: 'local_whisper',
      append: true,
      preserveExisting: true,
      chunkIndices: [1],
      segments: [{ startSec: 1, endSec: 5, speakerKey: 'Me', text: 'เริ่มประชุมแล้ว' }],
    });
    assert.equal(afterTx.status, 'recording');

    const svc = new MeetingService(dataDir);
    const draftRes = await svc.handleToolCall('meeting_save_summary', {
      projectPath: projectDir,
      meetingId: session.id,
      template: 'general_mom',
      markdown: '# สรุปการประชุม: Live Draft\n\n- ประเด็นแรก',
      stage: 'live_draft',
    });
    assert.equal(draftRes.structuredContent.status, 'recording');
    assert.equal(draftRes.structuredContent.summaryStage, 'live_draft');
    assert.equal(draftRes.structuredContent.hasPdfReport, false);

    // Final stage generates PDF report and updates summaryStage to 'final'
    updateMeetingMeta(projectDir, session.id, { status: 'recorded' });
    const finalRes = await svc.handleToolCall('meeting_save_summary', {
      projectPath: projectDir,
      meetingId: session.id,
      template: 'general_mom',
      markdown: '# สรุปการประชุม: Final MOM\n\n- สรุปครบถ้วน',
      stage: 'final',
    });
    assert.equal(finalRes.structuredContent.status, 'summarized');
    assert.equal(finalRes.structuredContent.summaryStage, 'final');
    assert.equal(finalRes.structuredContent.hasPdfReport, true);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('resolveLiveEnginePairing handles smart pairing, adaptive chunk seconds, and Whisper graceful degrade', () => {
  const dataDir = makeTempDir('live-pairing-');
  const fakeWhisper = path.join(dataDir, 'whisper-cli');
  const fakeModel = path.join(dataDir, 'ggml-model.bin');
  fs.writeFileSync(fakeWhisper, '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(fakeModel, '');
  fs.truncateSync(fakeModel, 11 * 1024 * 1024);

  try {
    const baseCfg = {
      defaultEngine: 'local_whisper',
      whisperBinaryPath: fakeWhisper,
      whisperModelPath: fakeModel,
      liveChunkSecondsFast: 60,
      liveChunkSecondsNative: 180,
      liveSummaryEveryChunks: 2,
      geminiApiKey: '',
      geminiModel: 'gemini-2.5-flash',
    };

    // 1. Whisper + agy CLI
    const p1 = resolveLiveEnginePairing({
      config: baseCfg,
      pluginDataDir: dataDir,
      agyCliPath: '/usr/local/bin/agy',
      preferredEngine: 'local_whisper',
    });
    assert.equal(p1.ok, true);
    assert.equal(p1.sttEngine, 'local_whisper');
    assert.equal(p1.summaryEngine, 'agy_cli');
    assert.equal(p1.liveChunkSeconds, 60);
    assert.equal(p1.degradedReason, null);

    // 2. Whisper + Gemini fallback when agy missing
    const p2 = resolveLiveEnginePairing({
      config: { ...baseCfg, geminiApiKey: 'test-key' },
      pluginDataDir: dataDir,
      agyCliPath: null,
      preferredEngine: 'local_whisper',
    });
    assert.equal(p2.ok, true);
    assert.equal(p2.summaryEngine, 'gemini_api');
    assert.equal(p2.degradedReason, null);

    // 3. Whisper Graceful Degrade (neither agy nor Gemini key)
    const prevEnvKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const p3 = resolveLiveEnginePairing({
        config: baseCfg,
        pluginDataDir: dataDir,
        agyCliPath: null,
        preferredEngine: 'local_whisper',
      });
      assert.equal(p3.ok, true);
      assert.equal(p3.sttEngine, 'local_whisper');
      assert.equal(p3.summaryEngine, null);
      assert.ok(p3.degradedReason && p3.degradedReason.includes('Live Transcript'));
    } finally {
      if (prevEnvKey !== undefined) process.env.GEMINI_API_KEY = prevEnvKey;
    }

    // 4. Antigravity Native uses 180s adaptive chunk
    const p4 = resolveLiveEnginePairing({
      config: baseCfg,
      pluginDataDir: dataDir,
      agyCliPath: '/usr/local/bin/agy',
      preferredEngine: 'antigravity_native',
    });
    assert.equal(p4.ok, true);
    assert.equal(p4.sttEngine, 'antigravity_native');
    assert.equal(p4.summaryEngine, 'agy_cli');
    assert.equal(p4.liveChunkSeconds, 180);

    // 5. Antigravity Native without agy returns ok: false with clear error
    const p5 = resolveLiveEnginePairing({
      config: baseCfg,
      pluginDataDir: dataDir,
      agyCliPath: null,
      preferredEngine: 'antigravity_native',
    });
    assert.equal(p5.ok, false);
    assert.match(p5.error, /agy/i);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('LivePipelineManager runs silence skip, Whisper+Gemini delta summary, stop drain, and auto Final Polish with PDF', async () => {
  const projectDir = makeTempDir('live-whisper-proj-');
  const dataDir = makeTempDir('live-whisper-data-');
  const fakeWhisper = path.join(dataDir, 'whisper-cli');
  const fakeModel = path.join(dataDir, 'ggml-model.bin');
  fs.writeFileSync(fakeWhisper, '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(fakeModel, '');
  fs.truncateSync(fakeModel, 11 * 1024 * 1024);

  try {
    saveMeetingConfig(dataDir, {
      defaultEngine: 'local_whisper',
      whisperBinaryPath: fakeWhisper,
      whisperModelPath: fakeModel,
      geminiApiKey: 'fake-gemini-key',
      liveChunkSecondsFast: 60,
      liveSummaryEveryChunks: 2,
      liveAutoFinalPolish: true,
    });

    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Live Whisper + Gemini Sync',
      template: 'general_mom',
    });
    const wavBuf = makeTinyWavBuffer(200);
    for (let i = 1; i <= 4; i += 1) {
      fs.writeFileSync(path.join(session.audioDir, `chunk-00${i}-mic.wav`), wavBuf);
    }
    const chunks = [
      { chunkIndex: 1, sessionIndex: 1, startSec: 0, endSec: 60, durationSec: 60, micFile: 'chunk-001-mic.wav', micHasSpeech: true, systemHasSpeech: false },
      { chunkIndex: 2, sessionIndex: 1, startSec: 60, endSec: 120, durationSec: 60, micFile: 'chunk-002-mic.wav', micHasSpeech: false, systemHasSpeech: false },
      { chunkIndex: 3, sessionIndex: 1, startSec: 120, endSec: 180, durationSec: 60, micFile: 'chunk-003-mic.wav', micHasSpeech: true, systemHasSpeech: false },
      { chunkIndex: 4, sessionIndex: 1, startSec: 180, endSec: 210, durationSec: 30, micFile: 'chunk-004-mic.wav', micHasSpeech: true, systemHasSpeech: false },
    ];
    updateMeetingMeta(projectDir, session.id, { status: 'recording', chunks });

    const summaryStagesCalled = [];
    const svc = new MeetingService(dataDir, {
      agyDetectFn: () => null,
      liveRunWhisperFn: async ({ wavPath, outPrefix }) => {
        const idxMatch = path.basename(wavPath).match(/chunk-(\d+)/);
        const idx = idxMatch ? Number(idxMatch[1]) : 1;
        const jsonFile = `${outPrefix}.json`;
        fs.writeFileSync(
          jsonFile,
          JSON.stringify({
            transcription: [
              { offsets: { from: 1000, to: 5000 }, text: `คำพูดช่วงที่ ${idx}` },
            ],
          })
        );
        return jsonFile;
      },
      liveSummarizeGeminiFn: async ({ stage, deltaSegments, fullTranscriptMarkdown }) => {
        summaryStagesCalled.push({ stage, deltaCount: deltaSegments?.length || 0, hasFullTx: Boolean(fullTranscriptMarkdown) });
        return {
          markdown:
            stage === 'final'
              ? '# สรุปการประชุม: Final MOM\n\n- สรุปครบทุกช่วงแล้ว'
              : '# สรุปการประชุม: Live Draft\n\n- อัปเดตสดระหว่างอัด',
          decisions: [stage === 'final' ? 'มติสุดท้ายยืนยันแล้ว' : 'มติชั่วคราว'],
          actionItems: [{ title: 'ติดตามผล', owner: 'Me', priority: 'P1' }],
        };
      },
    });

    svc.livePipeline.startSession({
      projectPath: projectDir,
      meetingId: session.id,
      templateId: 'general_mom',
      language: 'th',
      engine: 'local_whisper',
    });

    // Enqueue chunk 1 (speech), chunk 2 (silence -> skipped!), chunk 3 (speech -> hits liveSummaryEveryChunks=2 -> live_draft!)
    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: session.id, chunk: chunks[0] });
    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: session.id, chunk: chunks[1] });
    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: session.id, chunk: chunks[2] });
    await svc.livePipeline.waitForIdle(session.id, 5000);

    const midStatus = svc.livePipeline.getStatus(session.id);
    assert.equal(midStatus.skippedSilentChunks, 1);
    assert.equal(midStatus.processedChunks, 2);
    const midMeeting = getMeeting(projectDir, session.id, { includeContent: true });
    assert.equal(midMeeting.status, 'recording');
    assert.equal(midMeeting.summaryStage, 'live_draft');
    assert.equal(midMeeting.hasPdfReport, false);
    assert.deepEqual(midMeeting.transcribedChunkIndices, [1, 2, 3]);
    assert.equal(midMeeting.transcriptSegments.length, 2);

    // Stop recording with trailing chunk 4 -> drains chunk 4 + runs Final Polish -> summaryStage='final' + report.pdf
    updateMeetingMeta(projectDir, session.id, { status: 'recorded' });
    svc.livePipeline.onRecordingStopped({
      projectPath: projectDir,
      meetingId: session.id,
      chunks,
      aborted: false,
    });
    await svc.livePipeline.waitForIdle(session.id, 5000);

    assert.equal(svc.livePipeline.getStatus(session.id), null);
    assert.equal(summaryStagesCalled.some((s) => s.stage === 'live_draft'), true);
    assert.equal(summaryStagesCalled.some((s) => s.stage === 'final' && s.hasFullTx), true);

    const finalMeeting = getMeeting(projectDir, session.id, { includeContent: true });
    assert.deepEqual(finalMeeting.transcribedChunkIndices, [1, 2, 3, 4]);
    assert.equal(finalMeeting.transcriptSegments.length, 3);
    assert.equal(finalMeeting.summaryStage, 'final');
    assert.equal(finalMeeting.hasPdfReport, true);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('LivePipelineManager supports Antigravity Native (agy CLI) delta updates, pause/resume, transient coalesce, and auth error recovery', async () => {
  const projectDir = makeTempDir('live-native-proj-');
  const dataDir = makeTempDir('live-native-data-');
  const binDir = makeTempDir('live-native-bin-');
  const storeModuleUrl = new URL('./meeting-store.mjs', import.meta.url).href;
  const callLog = path.join(dataDir, 'calls.jsonl');

  try {
    saveMeetingConfig(dataDir, {
      defaultEngine: 'antigravity_native',
      liveChunkSecondsNative: 180,
      liveAutoFinalPolish: false,
    });

    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Native Live Sync',
      template: 'standup_sprint',
    });
    for (let i = 1; i <= 3; i += 1) {
      fs.writeFileSync(path.join(session.audioDir, `chunk-00${i}-mix.m4a`), Buffer.alloc(4096, i));
    }
    const chunks = [
      { chunkIndex: 1, sessionIndex: 1, startSec: 0, endSec: 180, durationSec: 180, mixFile: 'chunk-001-mix.m4a', micHasSpeech: true },
      { chunkIndex: 2, sessionIndex: 1, startSec: 180, endSec: 360, durationSec: 180, mixFile: 'chunk-002-mix.m4a', micHasSpeech: true },
      { chunkIndex: 3, sessionIndex: 2, startSec: 0, endSec: 180, durationSec: 180, mixFile: 'chunk-003-mix.m4a', micHasSpeech: true },
    ];
    updateMeetingMeta(projectDir, session.id, { status: 'recording', chunks });

    // Fake agy CLI: first call simulates transient network error; subsequent calls succeed and save transcript + live_draft summary
    const failOnceFlag = path.join(dataDir, 'failed-once.flag');
    const fakeAgy = path.join(binDir, 'agy-live.mjs');
    fs.writeFileSync(
      fakeAgy,
      [
        `#!${process.execPath}`,
        `import fs from 'node:fs';`,
        `import { saveSummary, saveTranscript } from ${JSON.stringify(storeModuleUrl)};`,
        `const args = process.argv.slice(2);`,
        `const pIdx = args.indexOf('-p');`,
        `const prompt = pIdx >= 0 ? args[pIdx + 1] : '';`,
        `fs.appendFileSync(${JSON.stringify(callLog)}, JSON.stringify({ prompt }) + '\\n');`,
        `console.log(JSON.stringify({ type: 'init' }));`,
        `if (!fs.existsSync(${JSON.stringify(failOnceFlag)})) {`,
        `  fs.writeFileSync(${JSON.stringify(failOnceFlag)}, '1');`,
        `  console.error('temporary network 503');`,
        `  process.exit(1);`,
        `}`,
        `const m = prompt.match(/chunkIndices:\\s*\`(\\[[^\\]]*\\])\`/);`,
        `const chunkIndices = m ? JSON.parse(m[1]) : [1];`,
        `const append = /append:\\s*\`true\`/.test(prompt);`,
        `saveTranscript(${JSON.stringify(projectDir)}, ${JSON.stringify(session.id)}, {`,
        `  engine: 'antigravity_native',`,
        `  append,`,
        `  preserveExisting: true,`,
        `  chunkIndices,`,
        `  segments: chunkIndices.map((idx) => ({ startSec: idx * 10, endSec: idx * 10 + 5, speakerKey: 'Me', chunkIndex: idx, text: 'Native live #' + idx })),`,
        `});`,
        `saveSummary(${JSON.stringify(projectDir)}, ${JSON.stringify(session.id)}, {`,
        `  template: 'standup_sprint',`,
        `  markdown: '# Live Draft: ' + chunkIndices.join(','),`,
        `  stage: 'live_draft',`,
        `});`,
        `console.log(JSON.stringify({ type: 'result', result: 'ok' }));`,
      ].join('\n'),
      { mode: 0o755 }
    );

    const svc = new MeetingService(dataDir, {
      agyDetectFn: () => fakeAgy,
    });

    svc.livePipeline.startSession({
      projectPath: projectDir,
      meetingId: session.id,
      templateId: 'standup_sprint',
      engine: 'antigravity_native',
    });

    // Chunk 1 fails transiently -> stays queued in pendingChunkIndices without pausing recording
    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: session.id, chunk: chunks[0] });
    await svc.livePipeline.waitForIdle(session.id, 4000);
    const afterTransient = svc.livePipeline.getStatus(session.id);
    assert.equal(afterTransient.status, 'listening');
    assert.equal(afterTransient.pendingChunkCount, 1);

    // Chunk 2 arrives -> auto-coalesces [1, 2] into ONE agy run and succeeds!
    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: session.id, chunk: chunks[1] });
    await svc.livePipeline.waitForIdle(session.id, 5000);

    const afterCoalesce = getMeeting(projectDir, session.id, { includeContent: true });
    assert.deepEqual(afterCoalesce.transcribedChunkIndices, [1, 2]);
    assert.equal(afterCoalesce.summaryStage, 'live_draft');
    assert.match(afterCoalesce.summaryMarkdown, /1,2/);

    // Pause -> enqueue Round 2 chunk 3 -> stays queued until Resume
    await svc.handleToolCall('app_meeting_set_live_processing', {
      projectPath: projectDir,
      meetingId: session.id,
      action: 'pause',
    });
    assert.equal(svc.livePipeline.getStatus(session.id).paused, true);
    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: session.id, chunk: chunks[2] });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(svc.livePipeline.getStatus(session.id).pendingChunkCount, 1);

    // Resume processes Round 2 chunk 3 and preserves Round 1 segments
    await svc.handleToolCall('app_meeting_set_live_processing', {
      projectPath: projectDir,
      meetingId: session.id,
      action: 'resume',
    });
    await svc.livePipeline.waitForIdle(session.id, 5000);

    const afterRound2 = getMeeting(projectDir, session.id, { includeContent: true });
    assert.deepEqual(afterRound2.transcribedChunkIndices, [1, 2, 3]);
    assert.equal(afterRound2.transcriptSegments.length, 3);

    // Regression: buildSnapshot during active recording must prioritize recording.meetingId over a stale meetingId
    const olderSession = createMeetingSession({
      projectPath: projectDir,
      title: 'Older Meeting',
      template: 'general_mom',
    });
    svc.recorder.active = {
      state: 'recording',
      meetingId: session.id,
      projectPath: projectDir,
      title: session.title,
      source: 'both',
      sessionIndex: 2,
      micMuted: false,
      liveMode: true,
      elapsedSec: 120,
      micLevel: 0.2,
      micDb: -30,
      systemLevel: 0.1,
      systemDb: -40,
      chunkIndex: 3,
      chunks: [],
      lastError: null,
    };
    try {
      const snapWhileRec = svc.buildSnapshot({
        projectPath: projectDir,
        meetingId: olderSession.id,
      });
      assert.equal(snapWhileRec.selectedMeeting.id, session.id);
      assert.ok(snapWhileRec.selectedMeeting.summaryMarkdown.includes('Live Draft'));
      assert.equal(snapWhileRec.livePipeline?.meetingId, session.id);
    } finally {
      svc.recorder.active = null;
    }
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

test('Fast Live optimizations: speed presets, inline summary + context carry-over, Fast First Paint, skip filler, liveAgyCliModel, and 429 cooldown', async () => {
  const projectDir = makeTempDir('fast-live-proj-');
  const dataDir = makeTempDir('fast-live-data-');
  const binDir = makeTempDir('fast-live-bin-');
  const fakeWhisper = path.join(dataDir, 'whisper-cli');
  const fakeModel = path.join(dataDir, 'ggml-model.bin');
  fs.writeFileSync(fakeWhisper, '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(fakeModel, '');
  fs.truncateSync(fakeModel, 11 * 1024 * 1024);

  try {
    // 1. Speed presets map correctly for both Whisper and Native engines
    const cfgFast = saveMeetingConfig(dataDir, {
      defaultEngine: 'local_whisper',
      whisperBinaryPath: fakeWhisper,
      whisperModelPath: fakeModel,
      geminiApiKey: 'fake-key',
      agyCliModel: 'Gemini Pro Main',
      liveAgyCliModel: 'Gemini Flash Live',
      liveSpeedPreset: 'fast',
      liveAutoFinalPolish: false,
    });
    assert.equal(cfgFast.liveChunkSecondsFast, 30);
    assert.equal(cfgFast.liveChunkSecondsNative, 60);
    assert.equal(cfgFast.liveAgyCliModel, 'Gemini Flash Live');

    const pBalancedNative = resolveLiveEnginePairing({
      config: cfgFast,
      pluginDataDir: dataDir,
      agyCliPath: '/usr/local/bin/agy',
      preferredEngine: 'antigravity_native',
      speedPreset: 'balanced',
    });
    assert.equal(pBalancedNative.liveChunkSeconds, 120);

    const pSaverWhisper = resolveLiveEnginePairing({
      config: cfgFast,
      pluginDataDir: dataDir,
      agyCliPath: '/usr/local/bin/agy',
      preferredEngine: 'local_whisper',
      speedPreset: 'saver',
    });
    assert.equal(pSaverWhisper.liveChunkSeconds, 60);
    assert.equal(pSaverWhisper.summaryEveryChunks, 3);

    // 2. Inline summary.md + Context Carry-over (last 3 segments) + Skip filler guidance
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Fast Live Test Meeting',
      template: 'general_mom',
    });
    saveTranscript(projectDir, session.id, {
      engine: 'local_whisper',
      chunkIndices: [1],
      segments: [
        { startSec: 1, endSec: 5, speakerKey: 'Me', text: 'ประโยคที่หนึ่ง' },
        { startSec: 6, endSec: 10, speakerKey: 'Participant', text: 'ประโยคที่สอง' },
        { startSec: 11, endSec: 15, speakerKey: 'Me', text: 'เดี๋ยวเราจะแก้ระบบ Login' },
      ],
    });
    saveSummary(projectDir, session.id, {
      template: 'general_mom',
      markdown: '# สรุปฉบับร่างเดิม\n\n- ประเด็นเรื่อง Authentication',
      stage: 'live_draft',
    });
    const fullM = getMeeting(projectDir, session.id, { includeContent: true });

    const audioPrompt = buildAgentLiveAudioDeltaPrompt({
      meeting: fullM,
      entries: [{ chunkIndex: 2, sessionIndex: 1, startSec: 60, endSec: 120, path: '/tmp/chunk-002-mix.m4a' }],
      templateId: 'general_mom',
      append: true,
      completedChunkIndices: [2],
    });
    assert.ok(audioPrompt.includes('ประเด็นเรื่อง Authentication'), 'Expected summary.md to be inlined directly');
    assert.ok(audioPrompt.includes('เดี๋ยวเราจะแก้ระบบ Login'), 'Expected last 3 transcript segments carry-over');
    assert.ok(audioPrompt.includes('สามารถข้ามการเรียก `meeting_save_summary`'));

    const textPrompt = buildAgentLiveTextDeltaPrompt({
      meeting: fullM,
      deltaSegments: [{ startSec: 61, endSec: 70, speakerKey: 'Participant', text: 'ให้รองรับ OAuth ด้วยครับ' }],
      templateId: 'general_mom',
    });
    assert.ok(textPrompt.includes('ประเด็นเรื่อง Authentication'));
    assert.ok(textPrompt.includes('เดี๋ยวเราจะแก้ระบบ Login'));
    assert.ok(textPrompt.includes('ให้รองรับ OAuth ด้วยครับ'));

    // 3. Fast First Paint + Skip Low-Substance Delta
    assert.equal(hasSubstantialDeltaText([{ text: 'ครับ โอเค' }]), false);
    assert.equal(
      hasSubstantialDeltaText([{ text: 'ตกลงเราจะใช้ Redis Cache สำหรับ API หลักภายในวันศุกร์นี้' }]),
      true
    );

    const wavBuf = makeTinyWavBuffer(200);
    const s2 = createMeetingSession({
      projectPath: projectDir,
      title: 'Fast First Paint Session',
      template: 'general_mom',
    });
    for (let i = 1; i <= 2; i += 1) {
      fs.writeFileSync(path.join(s2.audioDir, `chunk-00${i}-mic.wav`), wavBuf);
    }
    const c2 = [
      { chunkIndex: 1, sessionIndex: 1, startSec: 0, endSec: 30, durationSec: 30, micFile: 'chunk-001-mic.wav', micHasSpeech: true },
      { chunkIndex: 2, sessionIndex: 1, startSec: 30, endSec: 60, durationSec: 30, micFile: 'chunk-002-mic.wav', micHasSpeech: true },
    ];
    updateMeetingMeta(projectDir, s2.id, { status: 'recording', chunks: c2 });

    let summaryCalls = 0;
    const svc = new MeetingService(dataDir, {
      agyDetectFn: () => null,
      liveRunWhisperFn: async ({ wavPath, outPrefix }) => {
        const isChunk1 = path.basename(wavPath).includes('chunk-001');
        const jsonFile = `${outPrefix}.json`;
        fs.writeFileSync(
          jsonFile,
          JSON.stringify({
            transcription: [
              {
                offsets: { from: 500, to: 3000 },
                text: isChunk1
                  ? 'ครับ โอเค'
                  : 'เราตกลงจะเปิดตัวระบบรายงานประชุมสดภายในสัปดาห์หน้าแน่นอนครับ',
              },
            ],
          })
        );
        return jsonFile;
      },
      liveSummarizeGeminiFn: async () => {
        summaryCalls += 1;
        return {
          markdown: '# สรุปสด Fast First Paint\n\n- เปิดตัวสัปดาห์หน้า',
          decisions: ['เปิดตัวสัปดาห์หน้า'],
          actionItems: [],
        };
      },
    });

    // Even with saver preset (summaryEveryChunks = 3), Fast First Paint fires on first substantial chunk, skipping filler chunk #1!
    svc.livePipeline.startSession({
      projectPath: projectDir,
      meetingId: s2.id,
      templateId: 'general_mom',
      engine: 'local_whisper',
      speedPreset: 'saver',
    });

    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: s2.id, chunk: c2[0] });
    await svc.livePipeline.waitForIdle(s2.id, 4000);
    assert.equal(summaryCalls, 0, 'Tiny filler chunk #1 should NOT trigger summary call');

    svc.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: s2.id, chunk: c2[1] });
    await svc.livePipeline.waitForIdle(s2.id, 4000);
    assert.equal(summaryCalls, 1, 'Substantive chunk #2 should trigger Fast First Paint summary immediately');

    // 4. Separate liveAgyCliModel forwarded to agy CLI + 429 cooldown handling
    const argsLog = path.join(dataDir, 'live-model-args.txt');
    const fakeAgy429 = path.join(binDir, 'agy-429.mjs');
    fs.writeFileSync(
      fakeAgy429,
      [
        `#!${process.execPath}`,
        `import fs from 'node:fs';`,
        `fs.writeFileSync(${JSON.stringify(argsLog)}, process.argv.slice(2).join(' '));`,
        `console.error('HTTP 429 Too Many Requests: rate limit exceeded');`,
        `process.exit(1);`,
      ].join('\n'),
      { mode: 0o755 }
    );
    const s3 = createMeetingSession({
      projectPath: projectDir,
      title: 'Rate Limit Cooldown Session',
      template: 'general_mom',
    });
    fs.writeFileSync(path.join(s3.audioDir, 'chunk-001-mix.m4a'), Buffer.alloc(2048, 1));
    const c3 = [{ chunkIndex: 1, sessionIndex: 1, startSec: 0, endSec: 60, durationSec: 60, mixFile: 'chunk-001-mix.m4a', micHasSpeech: true }];
    updateMeetingMeta(projectDir, s3.id, { status: 'recording', chunks: c3 });

    const svc3 = new MeetingService(dataDir, { agyDetectFn: () => fakeAgy429 });
    svc3.livePipeline.startSession({
      projectPath: projectDir,
      meetingId: s3.id,
      templateId: 'general_mom',
      engine: 'antigravity_native',
      speedPreset: 'fast',
    });
    assert.equal(svc3.livePipeline.getStatus(s3.id).liveModel, 'Gemini Flash Live');

    svc3.livePipeline.enqueueChunk({ projectPath: projectDir, meetingId: s3.id, chunk: c3[0] });
    await svc3.livePipeline.waitForIdle(s3.id, 5000);

    const passedArgs = fs.readFileSync(argsLog, 'utf-8');
    assert.match(passedArgs, /--model Gemini Flash Live/);
    const st3 = svc3.livePipeline.getStatus(s3.id);
    assert.equal(st3.status, 'listening', '429 rate limit should cooldown without stopping recording or entering paused_error');
    assert.equal(st3.pendingChunkCount, 1);
    assert.ok(st3.cooldownUntil && st3.cooldownUntil > Date.now());
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});
