import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  detectWhisperBinary,
  getNativeRecorderPath,
  isLiveRecordingSupportedPlatform,
  loadMeetingConfig,
  redactMeetingConfigForUi,
  saveMeetingConfig,
} from './meeting-config.mjs';
import {
  DEFAULT_INLINE_AUDIO_MAX_BYTES,
  addBookmark,
  bulkUpdateMeetings,
  createGroup,
  createMeetingSession,
  deleteBookmark,
  deleteGroup,
  deleteMeeting,
  deleteMeetingAudio,
  ensureMeetingsGitignore,
  formatTimestamp,
  getMeeting,
  getNextChunkAndSessionInfo,
  listGroups,
  listMeetings,
  readMeetingAudioBase64,
  reorderGroups,
  saveSummary,
  saveTranscript,
  updateGroup,
  updateMeetingMeta,
} from './meeting-store.mjs';
import {
  buildAgentSummaryPrompt,
  parseWhisperJsonFile,
} from './transcribe-manager.mjs';
import { MeetingService } from './meeting-service.mjs';
import { formatNativeRecorderError, probeAudioDurationSec } from './recorder-manager.mjs';
import {
  openFileInOs,
  pickImageFileNative,
  revealFileInOs,
  revealFolderInOs,
} from './project-picker.mjs';
import {
  buildAgySessionSettings,
  buildAgySetupCommand,
  isAuthRequiredError,
  isMcpPermissionError,
  isMediaBudgetError,
  isUnsupportedSettingsFlagError,
  launchAgySetupTerminal,
  parseAgyStreamLine,
  resolveAgyCliModelArg,
} from './agy-cli-runner.mjs';
import {
  packAudioBatches,
  parseWavHeader,
  planNativeAgyExecution,
  slicePcmWavFile,
} from './native-audio-planner.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTinyWavBuffer(durationMs = 100, sampleRate = 16000) {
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

test('formatTimestamp formats mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(formatTimestamp(0), '00:00');
  assert.equal(formatTimestamp(65), '01:05');
  assert.equal(formatTimestamp(3661), '01:01:01');
});

test('meeting-store creates session, manages .gitignore idempotently, bookmarks, transcript, speaker rename, summary, and cleanup', () => {
  const projectDir = makeTempDir('meeting-proj-');
  try {
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Client Kickoff — ระบบแผนที่ GIS',
      template: 'client_discovery',
      source: 'both',
      language: 'th',
    });

    assert.ok(session.id.includes('client-kickoff'));
    assert.ok(fs.existsSync(path.join(projectDir, '.gitignore')));

    // Ensure .gitignore is idempotent
    const firstGi = fs.readFileSync(path.join(projectDir, '.gitignore'), 'utf-8');
    assert.ok(firstGi.includes('docs/meetings/**/audio/'));
    const secondRes = ensureMeetingsGitignore(projectDir);
    assert.equal(secondRes.updated, false);

    // Bookmarks
    const bmRes = addBookmark(projectDir, session.id, {
      timeSec: 125,
      text: 'ลูกค้าต้องการ Export GeoJSON',
      tag: 'requirement',
    });
    assert.equal(bmRes.bookmarks.length, 1);
    assert.equal(bmRes.bookmark.timestamp, '02:05');

    // Save transcript with dual channels
    const afterTranscript = saveTranscript(projectDir, session.id, {
      engine: 'local_whisper',
      language: 'th',
      segments: [
        { startSec: 10, endSec: 18, speakerKey: 'Me', text: 'สวัสดีครับ เริ่มประชุมกันเลย' },
        { startSec: 20, endSec: 32, speakerKey: 'Participant', text: 'ต้องการหน้า Dashboard แสดงแผนที่และ Export GeoJSON' },
      ],
    });
    assert.equal(afterTranscript.status, 'transcribed');
    assert.ok(afterTranscript.transcriptMarkdown.includes('Me (Mic)'));
    assert.ok(afterTranscript.transcriptMarkdown.includes('ลูกค้าต้องการ Export GeoJSON'));

    // Rename speaker and verify transcript.md re-renders
    const afterRename = updateMeetingMeta(projectDir, session.id, {
      speakers: { Me: 'Bank (Lead)', Participant: 'คุณสมชาย (ลูกค้า)' },
    });
    assert.ok(afterRename.transcriptMarkdown.includes('Bank (Lead)'));
    assert.ok(afterRename.transcriptMarkdown.includes('คุณสมชาย (ลูกค้า)'));

    // Save summary
    const afterSummary = saveSummary(projectDir, session.id, {
      template: 'client_discovery',
      markdown: '# Summary\n\n- สร้างระบบ Export GeoJSON',
      decisions: ['ใช้ GeoJSON RFC 7946'],
      actionItems: [{ title: 'ร่าง PRD หน้าแผนที่', owner: 'Bank', priority: 'High' }],
    });
    assert.equal(afterSummary.status, 'summarized');
    assert.equal(afterSummary.actionItems.length, 1);
    assert.equal(afterSummary.decisions.length, 1);

    // Rename meeting title: updates meeting.json & re-renders transcript.md, preserves id & summary.md
    const afterTitleRename = updateMeetingMeta(projectDir, session.id, {
      title: '  Client Kickoff v2 — แผนที่ GIS  ',
    });
    assert.equal(afterTitleRename.id, session.id);
    assert.equal(afterTitleRename.title, 'Client Kickoff v2 — แผนที่ GIS');
    assert.ok(afterTitleRename.transcriptMarkdown.startsWith('# Transcript: Client Kickoff v2 — แผนที่ GIS'));
    assert.equal(afterTitleRename.summaryMarkdown.trim(), '# Summary\n\n- สร้างระบบ Export GeoJSON');

    // Whitespace-only title is ignored and keeps previous title
    const afterBlankTitle = updateMeetingMeta(projectDir, session.id, { title: '   ' });
    assert.equal(afterBlankTitle.title, 'Client Kickoff v2 — แผนที่ GIS');

    // Delete bookmark
    const remainingBm = deleteBookmark(projectDir, session.id, bmRes.bookmark.id);
    assert.equal(remainingBm.length, 0);

    // Audio read (supports up to 25 MB inline playback) & delete audio only
    assert.equal(DEFAULT_INLINE_AUDIO_MAX_BYTES, 25 * 1024 * 1024);
    fs.writeFileSync(path.join(session.audioDir, 'chunk-001-mix.wav'), makeTinyWavBuffer());
    const audioData = readMeetingAudioBase64(projectDir, session.id, 'chunk-001-mix.wav');
    assert.ok(audioData.dataUrl.startsWith('data:audio/wav;base64,'));

    // Accepts a 7 MB audio file (above old 6 MB limit) and rejects files exceeding maxBytes
    const sevenMbPath = path.join(session.audioDir, 'chunk-002-mic.wav');
    fs.writeFileSync(sevenMbPath, Buffer.alloc(7 * 1024 * 1024));
    const largeAudio = readMeetingAudioBase64(projectDir, session.id, 'chunk-002-mic.wav');
    assert.equal(largeAudio.sizeBytes, 7 * 1024 * 1024);
    assert.throws(
      () => readMeetingAudioBase64(projectDir, session.id, 'chunk-002-mic.wav', 6 * 1024 * 1024),
      /exceeds inline playback limit/
    );

    const delAudio = deleteMeetingAudio(projectDir, session.id);
    assert.equal(delAudio.removedFiles, 2);
    assert.equal(delAudio.meeting.hasAudioFiles, false);
    assert.equal(delAudio.meeting.hasSummary, true);

    assert.equal(listMeetings(projectDir).length, 1);
    const delMeeting = deleteMeeting(projectDir, session.id);
    assert.equal(delMeeting.deleted, true);
    assert.equal(listMeetings(projectDir).length, 0);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('parseWhisperJsonFile parses offsets, adds chunk offset, and filters blank hallucinations', () => {
  const dir = makeTempDir('whisper-parse-');
  try {
    const jsonPath = path.join(dir, 'out.json');
    fs.writeFileSync(
      jsonPath,
      JSON.stringify({
        transcription: [
          { offsets: { from: 0, to: 1500 }, text: ' [BLANK_AUDIO] ' },
          { offsets: { from: 2000, to: 5500 }, text: ' ทดสอบการถอดเสียง API ' },
        ],
      })
    );
    const segs = parseWhisperJsonFile(jsonPath, { speakerKey: 'Me', offsetSec: 300 });
    assert.equal(segs.length, 1);
    assert.equal(segs[0].startSec, 302);
    assert.equal(segs[0].endSec, 305.5);
    assert.equal(segs[0].speakerKey, 'Me');
    assert.equal(segs[0].text, 'ทดสอบการถอดเสียง API');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('meeting-config stores preferences securely and masks geminiApiKey', () => {
  const dataDir = makeTempDir('meeting-data-');
  try {
    saveMeetingConfig(dataDir, {
      defaultEngine: 'antigravity_native',
      geminiApiKey: 'AIzaSyTestSecretKey123456',
      chunkSeconds: 240,
    });
    const loaded = loadMeetingConfig(dataDir);
    assert.equal(loaded.defaultEngine, 'antigravity_native');
    assert.equal(loaded.chunkSeconds, 240);
    assert.equal(loaded.geminiApiKey, 'AIzaSyTestSecretKey123456');

    const ui = redactMeetingConfigForUi(loaded, dataDir);
    assert.equal(ui.hasGeminiApiKey, true);
    assert.ok(ui.geminiApiKeyMasked.includes('••••'));
    assert.ok(!ui.geminiApiKeyMasked.includes('TestSecret'));
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('MeetingService handles import and native prompt generation', async () => {
  const projectDir = makeTempDir('meeting-svc-proj-');
  const dataDir = makeTempDir('meeting-svc-data-');
  try {
    const svc = new MeetingService(dataDir);
    const wavB64 = makeTinyWavBuffer(200).toString('base64');

    const imported = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      base64Data: wavB64,
      fileName: 'sprint-sync.wav',
      title: 'Sprint 14 Sync',
      template: 'standup_sprint',
      language: 'th',
    });

    const meetingId = imported.structuredContent.selectedMeeting.id;
    assert.equal(imported.structuredContent.selectedMeeting.title, 'Sprint 14 Sync');

    // Simulate active recording for this meetingId and verify app_meeting_update_meta syncs recording.title
    svc.recorder.active = {
      meetingId,
      projectPath: projectDir,
      title: 'Sprint 14 Sync',
      source: 'both',
      state: 'recording',
      elapsedSec: 42,
      micLevel: 0.2,
      micDb: -30,
      systemLevel: 0.1,
      systemDb: -40,
      chunkIndex: 1,
      chunks: [],
      lastError: null,
    };
    const renamed = await svc.handleToolCall('app_meeting_update_meta', {
      projectPath: projectDir,
      meetingId,
      title: 'Sprint 14 Planning (Renamed)',
    });
    assert.equal(renamed.structuredContent.selectedMeeting.title, 'Sprint 14 Planning (Renamed)');
    assert.equal(renamed.structuredContent.recording.title, 'Sprint 14 Planning (Renamed)');
    svc.recorder.active = null;

    const nativeTx = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId,
      engine: 'antigravity_native',
    });
    assert.equal(nativeTx.structuredContent.transcriptionJob.status, 'ready_for_agent');
    assert.ok(nativeTx.structuredContent.transcriptionJob.agentPrompt.includes('read_file'));

    const meeting = getMeeting(projectDir, meetingId, { includeContent: true });
    const summaryPrompt = buildAgentSummaryPrompt({ meeting, mode: 'from_transcript' });
    assert.ok(summaryPrompt.includes('meeting_save_summary'));

    await assert.rejects(
      () =>
        svc.handleToolCall('app_meeting_build_prompt', {
          projectPath: projectDir,
          meetingId,
          action: 'handoff_pm',
        }),
      /Unknown prompt action/
    );
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Multi-part recordings: import append, incremental native prompt, append transcript, stale summary & legacy compatibility', async () => {
  const projectDir = makeTempDir('meeting-multi-proj-');
  const dataDir = makeTempDir('meeting-multi-data-');
  try {
    const svc = new MeetingService(dataDir);
    const wav1 = makeTinyWavBuffer(300).toString('base64');
    const wav2 = makeTinyWavBuffer(400).toString('base64');

    // 1. Round 1 import
    const r1 = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      base64Data: wav1,
      fileName: 'part1.wav',
      title: 'Architecture Workshop',
      template: 'tech_review',
      language: 'th',
    });
    const meetingId = r1.structuredContent.selectedMeeting.id;
    assert.equal(r1.structuredContent.selectedMeeting.sessions.length, 1);
    assert.equal(r1.structuredContent.selectedMeeting.chunks.length, 1);
    assert.equal(r1.structuredContent.selectedMeeting.chunks[0].sessionIndex, 1);
    assert.equal(r1.structuredContent.selectedMeeting.hasPendingAudio, true);

    // 2. Transcribe + Summarize Round 1
    await svc.handleToolCall('meeting_save_transcript', {
      projectPath: projectDir,
      meetingId,
      engine: 'antigravity_native',
      sessionIndex: 1,
      chunkIndices: [1],
      segments: [{ startSec: 2, endSec: 8, speakerKey: 'Me', text: 'เริ่มประชุมรอบแรก' }],
    });
    const afterSum1 = await svc.handleToolCall('meeting_save_summary', {
      projectPath: projectDir,
      meetingId,
      template: 'tech_review',
      markdown: '# สรุปการประชุม: Architecture Workshop\n\n- รอบแรกตกลงใช้ PostGIS',
    });
    assert.equal(afterSum1.structuredContent.hasPendingAudio, false);
    assert.equal(afterSum1.structuredContent.summaryStale, false);

    // 3. Append Round 2 into SAME meeting
    const r2 = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      meetingId,
      base64Data: wav2,
      fileName: 'part2.wav',
    });
    const m2 = r2.structuredContent.selectedMeeting;
    assert.equal(m2.id, meetingId);
    assert.equal(m2.sessions.length, 2);
    assert.equal(m2.chunks.length, 2);
    assert.equal(m2.chunks[1].chunkIndex, 2);
    assert.equal(m2.chunks[1].sessionIndex, 2);
    assert.equal(m2.untranscribedChunkCount, 1);
    assert.equal(m2.hasPendingAudio, true);
    assert.equal(m2.summaryStale, true);

    // Verify getNextChunkAndSessionInfo guards against orphan disk chunk files
    fs.writeFileSync(path.join(m2.audioDir, 'chunk-005-mix.m4a'), Buffer.from('stub'));
    const nextInfo = getNextChunkAndSessionInfo(projectDir, meetingId);
    assert.equal(nextInfo.nextChunkIndex, 6);
    assert.equal(nextInfo.nextSessionIndex, 3);
    fs.unlinkSync(path.join(m2.audioDir, 'chunk-005-mix.m4a'));

    // 4. Incremental Antigravity Native prompt should only reference chunk-002 and request append: true
    const incNative = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId,
      engine: 'antigravity_native',
    });
    assert.ok(incNative.structuredContent.transcriptionJob.agentPrompt.includes('chunk-002-import.wav'));
    assert.ok(!incNative.structuredContent.transcriptionJob.agentPrompt.includes('chunk-001-import.wav'));
    assert.ok(incNative.structuredContent.transcriptionJob.agentPrompt.includes('append: `true`'));

    // Force retranscribe should reference BOTH chunks
    const fullNative = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId,
      engine: 'antigravity_native',
      forceRetranscribe: true,
    });
    assert.ok(fullNative.structuredContent.transcriptionJob.agentPrompt.includes('chunk-001-import.wav'));
    assert.ok(fullNative.structuredContent.transcriptionJob.agentPrompt.includes('chunk-002-import.wav'));

    // 5. Append Round 2 transcript -> merges both rounds, renders ### รอบที่ 1 / รอบที่ 2 dividers
    await new Promise((resolve) => setTimeout(resolve, 10));
    const afterTx2 = await svc.handleToolCall('meeting_save_transcript', {
      projectPath: projectDir,
      meetingId,
      engine: 'antigravity_native',
      append: true,
      sessionIndex: 2,
      chunkIndices: [2],
      segments: [{ startSec: 1, endSec: 6, speakerKey: 'Participant', text: 'รอบสองสรุปเรื่อง Cache' }],
    });
    const mTx2 = afterTx2.structuredContent;
    assert.equal(mTx2.transcriptSegments.length, 2);
    assert.equal(mTx2.transcriptSegments[0].sessionIndex, 1);
    assert.equal(mTx2.transcriptSegments[1].sessionIndex, 2);
    assert.ok(mTx2.transcriptMarkdown.includes('### รอบที่ 1'));
    assert.ok(mTx2.transcriptMarkdown.includes('### รอบที่ 2'));
    assert.equal(mTx2.hasPendingAudio, false);
    assert.equal(mTx2.summaryStale, true);

    // 6. Updating summary clears summaryStale
    await new Promise((resolve) => setTimeout(resolve, 10));
    const afterSum2 = await svc.handleToolCall('meeting_save_summary', {
      projectPath: projectDir,
      meetingId,
      template: 'tech_review',
      markdown: '# สรุปการประชุม: Architecture Workshop\n\n- รอบแรก PostGIS\n- รอบสอง Redis Cache',
    });
    assert.equal(afterSum2.structuredContent.summaryStale, false);

    // 7. Legacy compatibility: strip sessions & transcribedChunkIndices from disk -> should NOT falsely flag pending
    const metaPath = path.join(m2.meetingDir, 'meeting.json');
    const rawMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    delete rawMeta.sessions;
    delete rawMeta.transcribedChunkIndices;
    delete rawMeta.transcriptUpdatedAt;
    delete rawMeta.summaryUpdatedAt;
    fs.writeFileSync(metaPath, JSON.stringify(rawMeta, null, 2));
    const tJsonPath = path.join(m2.meetingDir, 'transcript.json');
    const rawTJson = JSON.parse(fs.readFileSync(tJsonPath, 'utf-8'));
    delete rawTJson.transcribedChunkIndices;
    fs.writeFileSync(tJsonPath, JSON.stringify(rawTJson, null, 2));

    const legacyLoaded = getMeeting(projectDir, meetingId, { includeContent: true });
    assert.ok(legacyLoaded.sessions.length >= 1);
    assert.equal(legacyLoaded.hasPendingAudio, false);
    assert.equal(legacyLoaded.summaryStale, false);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Live mic mute control and excludeMic transcription safety net work cleanly', async () => {
  const projectDir = makeTempDir('meeting-mute-proj-');
  const dataDir = makeTempDir('meeting-mute-data-');
  try {
    const svc = new MeetingService(dataDir);
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Client Call — Mute Test',
      template: 'general_mom',
      source: 'both',
      language: 'th',
    });

    // Write separate mic, system, and mix files for Chunk #1
    fs.writeFileSync(path.join(session.audioDir, 'chunk-001-mic.wav'), makeTinyWavBuffer(200));
    fs.writeFileSync(path.join(session.audioDir, 'chunk-001-system.wav'), makeTinyWavBuffer(200));
    fs.writeFileSync(path.join(session.audioDir, 'chunk-001-mix.m4a'), Buffer.from('stub-mix'));
    updateMeetingMeta(projectDir, session.id, {
      status: 'recorded',
      chunks: [
        {
          chunkIndex: 1,
          sessionIndex: 1,
          startSec: 0,
          endSec: 60,
          durationSec: 60,
          micFile: 'chunk-001-mic.wav',
          systemFile: 'chunk-001-system.wav',
          mixFile: 'chunk-001-mix.m4a',
          micHasSpeech: true,
          systemHasSpeech: true,
        },
      ],
    });

    // 1. Live mic mute / unmute writes stdin commands & updates snapshot.recording.micMuted
    const written = [];
    svc.recorder.active = {
      proc: { stdin: { write: (cmd) => written.push(cmd) } },
      meetingId: session.id,
      projectPath: projectDir,
      title: session.title,
      source: 'both',
      sessionIndex: 1,
      micMuted: false,
      state: 'recording',
      elapsedSec: 15,
      micLevel: 0.7,
      micDb: -12,
      systemLevel: 0.4,
      systemDb: -24,
      chunkIndex: 1,
      chunks: [],
      lastError: null,
    };

    const mutedSnap = await svc.handleToolCall('app_meeting_set_mic_muted', { muted: true });
    assert.equal(mutedSnap.structuredContent.recording.micMuted, true);
    assert.equal(mutedSnap.structuredContent.recording.micLevel, 0);
    assert.equal(written[0], 'mute_mic\n');

    const unmutedSnap = await svc.handleToolCall('app_meeting_set_mic_muted', { muted: false });
    assert.equal(unmutedSnap.structuredContent.recording.micMuted, false);
    assert.equal(written[1], 'unmute_mic\n');
    svc.recorder.active = null;

    // 2. excludeMic: true in antigravity_native uses system.wav instead of mix.m4a
    const nativeExcludeMic = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId: session.id,
      engine: 'antigravity_native',
      excludeMic: true,
    });
    const prompt = nativeExcludeMic.structuredContent.transcriptionJob.agentPrompt;
    assert.ok(prompt.includes('chunk-001-system.wav'));
    assert.ok(!prompt.includes('chunk-001-mix.m4a'));
    assert.ok(prompt.includes('ไม่รวมเสียงไมค์'));
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('MCP server registers Along Meeting resource/tools and serves built singlefile HTML', async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const serverPath = path.resolve(__dirname, '..', 'meeting-mcp-server.mjs');
  const dataDir = makeTempDir('meeting-mcp-data-');
  const projDir = makeTempDir('meeting-mcp-proj-');

  const proc = spawn(process.execPath, [serverPath, `--data-dir=${dataDir}`], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const pending = new Map();
  const rl = readline.createInterface({ input: proc.stdout });
  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    } catch {
      // ignore
    }
  });

  const rpc = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 5000);
      pending.set(id, (msg) => {
        clearTimeout(t);
        resolve(msg);
      });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    const toolsRes = await rpc(1, 'tools/list');
    const msTool = toolsRes.result.tools.find((t) => t.name === 'ui_preview_meeting_studio');
    assert.ok(msTool, 'ui_preview_meeting_studio should be registered');
    assert.equal(msTool._meta.ui.resourceUri, 'ui://meeting-studio/app.html');
    assert.equal(msTool._meta['com.google.antigravity/ui'].entrypoints.length, 2);

    const resList = await rpc(2, 'resources/list');
    assert.ok(resList.result.resources.some((r) => r.uri === 'ui://meeting-studio/app.html'));

    const resRead = await rpc(3, 'resources/read', { uri: 'ui://meeting-studio/app.html' });
    const content = resRead.result.contents[0];
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.ok(content.text.includes('<!doctype html>') || content.text.includes('<!DOCTYPE html>'));

    const callRes = await rpc(4, 'tools/call', {
      name: 'ui_preview_meeting_studio',
      arguments: { projectPath: projDir },
    });
    assert.equal(callRes.result.isError, undefined);
    assert.equal(callRes.result.structuredContent.projectPath, projDir);
    assert.equal(callRes.result.structuredContent.templates.length, 4);
  } finally {
    proc.kill('SIGTERM');
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});

test('transcript segments missing startSec/endSec/speakerKey are normalized on save and on legacy disk read', async () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeting-norm-proj-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeting-norm-data-'));
  const svc = new MeetingService({ pluginDataDir: dataDir, defaultProjectPath: projectDir });

  try {
    const meeting = createMeetingSession({
      projectPath: projectDir,
      title: 'Missing Timestamps Meeting',
      template: 'general_mom',
      source: 'both',
      language: 'th',
    });

    // 1. Save segments omitting startSec, endSec, and speakerKey (matching Antigravity Native partial payloads)
    const saved = await svc.handleToolCall('meeting_save_transcript', {
      projectPath: projectDir,
      meetingId: meeting.id,
      engine: 'antigravity_native',
      segments: [
        { chunkIndex: 1, endSec: 5, sessionIndex: 1, speakerKey: 'Participant', text: 'ทดสอบไม่มี startSec' },
        { chunkIndex: 1, startSec: 5, text: 'ทดสอบไม่มี endSec และ speakerKey' },
      ],
    });
    const segsAfterSave = saved.structuredContent.transcriptSegments;
    assert.equal(segsAfterSave.length, 2);
    assert.equal(typeof segsAfterSave[0].startSec, 'number');
    assert.equal(segsAfterSave[0].startSec, 0);
    assert.equal(segsAfterSave[0].endSec, 5);
    assert.equal(segsAfterSave[1].startSec, 5);
    assert.equal(segsAfterSave[1].endSec, 5);
    assert.equal(segsAfterSave[1].speakerKey, 'Speaker');

    // 2. Simulate an already-saved legacy transcript.json on disk missing startSec
    const tJsonPath = path.join(meeting.meetingDir, 'transcript.json');
    fs.writeFileSync(
      tJsonPath,
      JSON.stringify(
        {
          engine: 'antigravity_native',
          language: 'th',
          generatedAt: new Date().toISOString(),
          segments: [
            { chunkIndex: 1, endSec: 11, sessionIndex: 1, speakerKey: 'Participant', text: 'legacy no startSec' },
          ],
        },
        null,
        2
      )
    );

    const snap = await svc.handleToolCall('app_meeting_snapshot', {
      projectPath: projectDir,
      meetingId: meeting.id,
    });
    const snapSegs = snap.structuredContent.selectedMeeting.transcriptSegments;
    assert.equal(snapSegs.length, 1);
    assert.equal(snapSegs[0].startSec, 0);
    assert.equal(snapSegs[0].endSec, 11);
    assert.equal(snapSegs[0].speakerKey, 'Participant');
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Project persistence remembers lastProjectPath, pin/remove, missing folder fallback, browseDirs, and recording guard', async () => {
  const dataDir = makeTempDir('meeting-proj-data-');
  const rootDir = makeTempDir('meeting-proj-root-');
  const projA = path.join(rootDir, 'alpha-project');
  const projB = path.join(rootDir, 'beta-project');
  fs.mkdirSync(projA, { recursive: true });
  fs.mkdirSync(projB, { recursive: true });

  try {
    // Create a meeting in projA so meetingCount > 0
    createMeetingSession({ projectPath: projA, title: 'Alpha Kickoff' });

    const svc1 = new MeetingService(dataDir);
    await svc1.handleToolCall('ui_preview_meeting_studio', { projectPath: projA });
    const snapB = await svc1.handleToolCall('app_meeting_snapshot', { projectPath: projB });
    assert.equal(snapB.structuredContent.projectPath, projB);
    assert.equal(snapB.structuredContent.recentProjects.length, 2);
    assert.equal(snapB.structuredContent.recentProjects[0].path, projB);

    // Pin projA -> moves to top
    const pinnedRes = await svc1.handleToolCall('app_meeting_manage_projects', {
      action: 'pin',
      projectPath: projA,
      activeProjectPath: projB,
    });
    assert.equal(pinnedRes.structuredContent.recentProjects[0].path, projA);
    assert.equal(pinnedRes.structuredContent.recentProjects[0].pinned, true);
    assert.equal(pinnedRes.structuredContent.recentProjects[0].meetingCount, 1);

    // Simulate MCP server restart (new MeetingService instance) opening with {}
    const svc2 = new MeetingService(dataDir);
    const restored = await svc2.handleToolCall('ui_preview_meeting_studio', {});
    assert.equal(restored.structuredContent.projectPath, projB);

    // Delete projB on disk -> restart should fall back to projA (next existing recent project)
    fs.rmSync(projB, { recursive: true, force: true });
    const svc3 = new MeetingService(dataDir);
    const fallback = await svc3.handleToolCall('ui_preview_meeting_studio', {});
    assert.equal(fallback.structuredContent.projectPath, projA);
    const missingEntry = fallback.structuredContent.recentProjects.find((p) => p.path === projB);
    assert.equal(missingEntry?.exists, false);

    // Remove missing projB from recent list
    const removedRes = await svc3.handleToolCall('app_meeting_manage_projects', {
      action: 'remove',
      projectPath: projB,
      activeProjectPath: projA,
    });
    assert.equal(removedRes.structuredContent.recentProjects.length, 1);

    // In-app directory browser lists projA with hasMeetings=true
    const browseRes = await svc3.handleToolCall('app_meeting_browse_dirs', {
      dirPath: rootDir,
      currentProjectPath: projA,
    });
    assert.equal(browseRes.structuredContent.ok, true);
    const alphaEntry = browseRes.structuredContent.entries.find((e) => e.name === 'alpha-project');
    assert.equal(alphaEntry?.hasMeetings, true);
    assert.equal(alphaEntry?.meetingCount, 1);

    // Recording guard blocks switching project while recording
    svc3.recorder.active = { projectPath: projA, meetingId: 'rec-1', title: 'Live' };
    await assert.rejects(
      () => svc3.handleToolCall('app_meeting_snapshot', { projectPath: rootDir }),
      /หยุดการอัดเสียงก่อนเปลี่ยนโปรเจกต์/
    );
    await assert.rejects(
      () => svc3.handleToolCall('app_meeting_pick_folder', {}),
      /หยุดการอัดเสียงก่อนเปลี่ยนโปรเจกต์/
    );
    svc3.recorder.active = null;
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('app_meeting_start_transcription passes selected template to antigravity_native agentPrompt', async () => {
  const projectDir = makeTempDir('meeting-tpl-proj-');
  const dataDir = makeTempDir('meeting-tpl-data-');
  try {
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Architecture Sync',
      template: 'general_mom',
      source: 'both',
      language: 'th',
    });
    fs.writeFileSync(path.join(session.audioDir, 'chunk-001-mix.m4a'), Buffer.from('fake-audio'));

    const svc = new MeetingService(dataDir);
    const res = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId: session.id,
      engine: 'antigravity_native',
      template: 'tech_review',
    });

    assert.equal(res.structuredContent.transcriptionJob.status, 'ready_for_agent');
    assert.ok(res.structuredContent.transcriptionJob.agentPrompt.includes('**Template:** `tech_review`'));
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('buildSnapshot caches environment/PDF browser checks and pause/resume sets pending control guard', async () => {
  const projectDir = makeTempDir('meeting-perf-proj-');
  const dataDir = makeTempDir('meeting-perf-data-');
  try {
    const svc = new MeetingService(dataDir);

    // 1. Environment cache returns same cached object within TTL and refreshes on force/invalidation
    const env1 = svc.recorder.checkEnvironment();
    const env2 = svc.recorder.checkEnvironment();
    assert.strictEqual(env1, env2, 'Expected checkEnvironment() to reuse cached object within TTL');

    const envForced = svc.recorder.checkEnvironment({ force: true });
    assert.notStrictEqual(env1, envForced, 'Expected checkEnvironment({ force: true }) to recompute');

    // 2. buildSnapshot reuses cached env and PDF browser, while app_meeting_update_config invalidates cache
    const snap1 = svc.buildSnapshot({ projectPath: projectDir });
    const cachedEnvAfterSnap1 = svc.recorder._envCache;
    const snap2 = svc.buildSnapshot({ projectPath: projectDir });
    assert.strictEqual(svc.recorder._envCache, cachedEnvAfterSnap1, 'Expected repeated buildSnapshot() to keep cached env');
    assert.equal(snap1.projectPath, snap2.projectPath);

    await svc.handleToolCall('app_meeting_update_config', { defaultLanguage: 'en' });
    assert.notStrictEqual(svc.recorder._envCache, cachedEnvAfterSnap1, 'Expected config update to refresh env cache');

    // 3. pauseRecording / resumeRecording writes stdin and sets pendingState guard
    const written = [];
    svc.recorder.active = {
      projectPath: projectDir,
      meetingId: 'rec-guard-1',
      title: 'Guard Test',
      source: 'both',
      state: 'recording',
      micMuted: false,
      micLevel: 0.4,
      micDb: -18,
      systemLevel: 0.3,
      systemDb: -22,
      elapsedSec: 12,
      chunkIndex: 1,
      chunks: [],
      startedAt: new Date().toISOString(),
      proc: { stdin: { write: (s) => written.push(s) } },
    };

    const pausedStatus = svc.recorder.pauseRecording();
    assert.equal(pausedStatus.state, 'paused');
    assert.equal(svc.recorder.active.pendingState, 'paused');
    assert.ok(svc.recorder.active.pendingStateUntil > Date.now());
    assert.deepEqual(written, ['pause\n']);

    const resumedStatus = svc.recorder.resumeRecording();
    assert.equal(resumedStatus.state, 'recording');
    assert.equal(svc.recorder.active.pendingState, 'recording');
    assert.deepEqual(written, ['pause\n', 'resume\n']);

    svc.recorder.active = null;
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('buildAgentSummaryPrompt emits absolute paths and explicit projectPath in both modes', () => {
  const projectDir = makeTempDir('meeting-abs-proj-');
  try {
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Absolute Path Check',
      template: 'general_mom',
      source: 'import',
      language: 'th',
    });
    fs.writeFileSync(path.join(session.audioDir, 'chunk-001-import.wav'), makeTinyWavBuffer(100));
    const updated = updateMeetingMeta(projectDir, session.id, {
      chunks: [
        {
          chunkIndex: 1,
          sessionIndex: 1,
          importFile: 'chunk-001-import.wav',
          durationSec: 5,
        },
      ],
    });
    saveTranscript(projectDir, session.id, {
      engine: 'local_whisper',
      segments: [{ startSec: 0, endSec: 5, speakerKey: 'Me', text: 'ทดสอบ' }],
    });
    const full = getMeeting(projectDir, session.id, { includeContent: true });
    const resolvedProject = path.resolve(projectDir);
    const expectedAudioAbs = path.join(full.audioDir, 'chunk-001-import.wav');
    const expectedTranscriptAbs = full.transcriptPath;

    const nativePrompt = buildAgentSummaryPrompt({ meeting: full, mode: 'antigravity_native' });
    assert.ok(nativePrompt.includes(resolvedProject), 'native prompt should include resolved projectPath');
    assert.ok(nativePrompt.includes(expectedAudioAbs), 'native prompt should include absolute audio path');
    assert.ok(nativePrompt.includes(`projectPath: \`${resolvedProject}\``));

    const summaryPrompt = buildAgentSummaryPrompt({ meeting: full, mode: 'from_transcript' });
    assert.ok(summaryPrompt.includes(`**Project Path:** \`${resolvedProject}\``));
    assert.ok(summaryPrompt.includes(expectedTranscriptAbs), 'summary prompt should include absolute transcript path');
    assert.ok(summaryPrompt.includes(`projectPath: \`${resolvedProject}\``));
    assert.ok(updated.id === session.id);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('ConversationService background dispatch, antigravityModel config, and GetConversation status tracking', async () => {
  const projectDir = makeTempDir('meeting-conv-proj-');
  const dataDir = makeTempDir('meeting-conv-data-');
  try {
    const rpcCalls = [];
    let mockRunState = 'RUN_STATE_RUNNING';

    const mockFetch = async (url, init) => {
      const body = JSON.parse(init.body);
      rpcCalls.push({ url, headers: init.headers, body });
      if (url.endsWith('/CreateConversation')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            conversation: {
              id: 'conv-bg-999',
              annotations: { title: body.title },
              state: { runState: 'RUN_STATE_RUNNING' },
            },
          }),
        };
      }
      if (url.endsWith('/GetConversation')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            conversation: {
              id: body.conversationId,
              state: { runState: mockRunState },
            },
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const svc = new MeetingService(dataDir, {
      conversationEnv: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387',
        ANTIGRAVITY_CSRF_TOKEN: 'test-csrf-token',
      },
      agyDetectFn: () => null,
      fetchImpl: mockFetch,
    });

    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Q4 Roadmap Sync',
      template: 'general_mom',
      source: 'both',
      language: 'th',
    });

    // Default antigravityModel is pro, and conversationServiceReady is true
    const snap0 = svc.buildSnapshot({ projectPath: projectDir, meetingId: session.id });
    assert.equal(snap0.environment.conversationServiceReady, true);
    assert.equal(snap0.config.antigravityModel, 'pro');

    // Update antigravityModel to flash
    const afterCfg = await svc.handleToolCall('app_meeting_update_config', {
      antigravityModel: 'flash',
    });
    assert.equal(afterCfg.structuredContent.config.antigravityModel, 'flash');

    // Dispatch background conversation
    const dispatched = await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Summarize Q4 Roadmap Sync',
      label: 'สรุปประชุม',
    });
    assert.equal(dispatched.structuredContent.ok, true);
    assert.equal(dispatched.structuredContent.conversationId, 'conv-bg-999');
    assert.equal(dispatched.structuredContent.title, 'สรุปประชุม: Q4 Roadmap Sync');
    assert.equal(rpcCalls[0].headers['x-antigravity-csrf-token'], 'test-csrf-token');
    assert.equal(rpcCalls[0].body.model, 'flash');
    assert.deepEqual(rpcCalls[0].body.tags, ['along-meeting']);
    assert.equal(rpcCalls[0].body.title, 'สรุปประชุม: Q4 Roadmap Sync');

    // Snapshot while still running keeps backgroundAgentJob running
    const snapRunning = await svc.handleToolCall('app_meeting_snapshot', {
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(snapRunning.structuredContent.backgroundAgentJob.status, 'running');
    assert.equal(snapRunning.structuredContent.backgroundAgentJob.runState, 'RUN_STATE_RUNNING');

    // Simulate job stopping prematurely (RUN_STATE_IDLE twice after grace period)
    svc.bgJobs.get(session.id).startedAt = Date.now() - 10_000;
    mockRunState = 'RUN_STATE_IDLE';
    const snapIdle1 = await svc.handleToolCall('app_meeting_snapshot', {
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(snapIdle1.structuredContent.backgroundAgentJob.status, 'running');

    const snapIdle2 = await svc.handleToolCall('app_meeting_snapshot', {
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(snapIdle2.structuredContent.backgroundAgentJob.status, 'stopped');
    assert.ok(snapIdle2.structuredContent.backgroundAgentJob.error.includes('สรุปประชุม: Q4 Roadmap Sync'));

    // Dismissing clears backgroundAgentJob
    const snapDismissed = await svc.handleToolCall('app_meeting_dismiss_bg_job', {
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(snapDismissed.structuredContent.backgroundAgentJob, null);

    // Without env vars, conversationServiceReady is false
    const offlineSvc = new MeetingService(dataDir, { conversationEnv: {} });
    const offlineSnap = offlineSvc.buildSnapshot({ projectPath: projectDir, meetingId: session.id });
    assert.equal(offlineSnap.environment.conversationServiceReady, false);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Cancelling local_whisper kills child process and performs clean rollback without partial transcript or error', async () => {
  const projectDir = makeTempDir('meeting-cancel-whisper-proj-');
  const dataDir = makeTempDir('meeting-cancel-whisper-data-');
  const binDir = makeTempDir('meeting-cancel-whisper-bin-');
  try {
    const fakeWhisper = path.join(binDir, 'fake-whisper-cli');
    const fakeModel = path.join(binDir, 'fake-model.bin');
    const pidFile = path.join(binDir, 'whisper.pid');
    fs.writeFileSync(fakeModel, '');
    fs.truncateSync(fakeModel, 11 * 1024 * 1024);
    fs.writeFileSync(
      fakeWhisper,
      `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`,
      { mode: 0o755 }
    );

    saveMeetingConfig(dataDir, {
      whisperBinaryPath: fakeWhisper,
      whisperModelPath: fakeModel,
    });

    const svc = new MeetingService(dataDir);
    const wavB64 = makeTinyWavBuffer(200).toString('base64');
    const imported = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      base64Data: wavB64,
      fileName: 'long-call.wav',
      title: 'Cancel Whisper Test',
    });
    const meetingId = imported.structuredContent.selectedMeeting.id;

    const started = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId,
      engine: 'local_whisper',
    });
    assert.equal(started.structuredContent.transcriptionJob.status, 'running');
    assert.equal(started.structuredContent.selectedMeeting.status, 'transcribing');

    // Wait until fake whisper process has spawned and written its PID
    const deadline = Date.now() + 3000;
    while (!fs.existsSync(pidFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.ok(fs.existsSync(pidFile), 'Expected fake whisper-cli to spawn');
    const spawnedPid = Number(fs.readFileSync(pidFile, 'utf-8').trim());
    assert.ok(Number.isFinite(spawnedPid) && spawnedPid > 0);

    const cancelled = await svc.handleToolCall('app_meeting_cancel_transcription', {
      projectPath: projectDir,
      meetingId,
    });
    assert.equal(cancelled.structuredContent.transcriptionJob, null);
    assert.equal(cancelled.structuredContent.selectedMeeting.status, 'recorded');
    assert.equal(cancelled.structuredContent.selectedMeeting.hasTranscript, false);
    assert.equal(cancelled.structuredContent.selectedMeeting.lastError, null);

    // Give process a brief moment to terminate and verify clean rollback persists
    await new Promise((r) => setTimeout(r, 250));
    let alive = false;
    try {
      process.kill(spawnedPid, 0);
      alive = true;
    } catch {
      alive = false;
    }
    assert.equal(alive, false, 'Expected spawned whisper-cli process to be terminated');
    assert.equal(svc.transcriber.getJob(meetingId), null);

    const after = getMeeting(projectDir, meetingId, { includeContent: true });
    assert.equal(after.status, 'recorded');
    assert.equal(after.hasTranscript, false);
    assert.equal(after.lastError, null);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

test('Cancelling gemini_api aborts in-flight fetch on chunk 2 and discards partial chunk 1 segments', async () => {
  const projectDir = makeTempDir('meeting-cancel-gemini-proj-');
  const dataDir = makeTempDir('meeting-cancel-gemini-data-');
  try {
    saveMeetingConfig(dataDir, {
      geminiApiKey: 'AIzaSyFakeTestKeyForCancel123',
      geminiModel: 'gemini-2.5-flash',
    });

    let callCount = 0;
    let chunk2Aborted = false;
    let resolveChunk2Started;
    const chunk2Started = new Promise((resolve) => {
      resolveChunk2Started = resolve;
    });

    const mockFetch = async (_url, init) => {
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        segments: [{ startSec: 0, endSec: 5, speakerKey: 'Speaker 1', text: 'Chunk 1 partial' }],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      resolveChunk2Started();
      return new Promise((_resolve, reject) => {
        if (init?.signal?.aborted) {
          chunk2Aborted = true;
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        init?.signal?.addEventListener(
          'abort',
          () => {
            chunk2Aborted = true;
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true }
        );
      });
    };

    const svc = new MeetingService(dataDir, { fetchImpl: mockFetch });
    const wavB64 = makeTinyWavBuffer(200).toString('base64');
    const r1 = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      base64Data: wavB64,
      fileName: 'part-1.wav',
      title: 'Cancel Gemini Multi-Chunk',
    });
    const meetingId = r1.structuredContent.selectedMeeting.id;
    await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      meetingId,
      base64Data: wavB64,
      fileName: 'part-2.wav',
    });

    const started = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId,
      engine: 'gemini_api',
    });
    assert.equal(started.structuredContent.transcriptionJob.status, 'running');

    // Wait until chunk 1 finished and chunk 2 fetch is in-flight
    await chunk2Started;

    const cancelled = await svc.handleToolCall('app_meeting_cancel_transcription', {
      projectPath: projectDir,
      meetingId,
    });
    assert.equal(chunk2Aborted, true, 'Expected in-flight Gemini fetch signal to abort');
    assert.equal(cancelled.structuredContent.transcriptionJob, null);
    assert.equal(cancelled.structuredContent.selectedMeeting.status, 'recorded');
    assert.equal(cancelled.structuredContent.selectedMeeting.hasTranscript, false);
    assert.equal(cancelled.structuredContent.selectedMeeting.lastError, null);

    // Wait a tick to ensure background async handler does not save partial segments
    await new Promise((r) => setTimeout(r, 50));
    const after = getMeeting(projectDir, meetingId, { includeContent: true });
    assert.equal(after.hasTranscript, false);
    assert.equal(after.status, 'recorded');
    assert.equal(after.lastError, null);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('app_meeting_cancel_bg_job stops tracking and calls DeleteConversation when ready (and falls back cleanly when unavailable)', async () => {
  const projectDir = makeTempDir('meeting-cancel-bg-proj-');
  const dataDir = makeTempDir('meeting-cancel-bg-data-');
  try {
    const deletedIds = [];
    const mockFetch = async (url, init) => {
      const body = JSON.parse(init.body);
      if (url.endsWith('/CreateConversation')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            conversation: {
              id: 'conv-cancel-1',
              annotations: { title: body.title },
              state: { runState: 'RUN_STATE_RUNNING' },
            },
          }),
        };
      }
      if (url.endsWith('/DeleteConversation')) {
        deletedIds.push(body.conversationId);
        return { ok: true, status: 200, json: async () => ({}) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const svc = new MeetingService(dataDir, {
      conversationEnv: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387',
        ANTIGRAVITY_CSRF_TOKEN: 'test-csrf',
      },
      agyDetectFn: () => null,
      fetchImpl: mockFetch,
    });
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Cancel BG Agent Test',
      template: 'general_mom',
      source: 'both',
      language: 'th',
    });

    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Analyze audio',
    });

    const cancelRes = await svc.handleToolCall('app_meeting_cancel_bg_job', {
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(cancelRes.structuredContent.ok, true);
    assert.equal(cancelRes.structuredContent.cancelled, true);
    assert.equal(cancelRes.structuredContent.deletedConversation, true);
    assert.deepEqual(deletedIds, ['conv-cancel-1']);
    assert.equal(cancelRes.structuredContent.snapshot.backgroundAgentJob, null);

    // Also works when conversationId is passed directly from Side Pane sendChatPrompt
    const sidePaneCancel = await svc.handleToolCall('app_meeting_cancel_bg_job', {
      projectPath: projectDir,
      meetingId: session.id,
      conversationId: 'conv-sidepane-2',
    });
    assert.equal(sidePaneCancel.structuredContent.deletedConversation, true);
    assert.deepEqual(deletedIds, ['conv-cancel-1', 'conv-sidepane-2']);

    // Offline fallback when ConversationService is not configured
    const offlineSvc = new MeetingService(dataDir, { conversationEnv: {} });
    const offlineCancel = await offlineSvc.handleToolCall('app_meeting_cancel_bg_job', {
      projectPath: projectDir,
      meetingId: session.id,
      conversationId: 'conv-offline-3',
    });
    assert.equal(offlineCancel.structuredContent.ok, true);
    assert.equal(offlineCancel.structuredContent.cancelled, true);
    assert.equal(offlineCancel.structuredContent.deletedConversation, false);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('formatNativeRecorderError summarizes macOS NSException stack dumps into a concise message', () => {
  const rawCrash = [
    "*** Terminating app due to uncaught exception 'com.apple.coreaudio.avfaudio', reason: 'Failed to create tap due to format mismatch <AVAudioFormat 0x7fc205125c60: 1 ch, 48000 Hz, Float32>'",
    '*** First throw call stack:',
    '( 0 CoreFoundation 0x00007ff80a0c9 __exceptionPreprocess + 241',
    '1 libobjc.A.dylib 0x00007ff809b4b032 objc_exception_throw + 62',
    '5 meeting-audio-capture 0x000000010d99fb23 $s4main19DualChannelRecorderC5startyyYaKFTY0_ + 1091 )',
    'libc++abi: terminating due to uncaught exception of type NSException',
  ].join('\n');

  const formatted = formatNativeRecorderError(rawCrash);
  assert.match(formatted, /com\.apple\.coreaudio\.avfaudio/);
  assert.match(formatted, /Failed to create tap due to format mismatch/);
  assert.doesNotMatch(formatted, /First throw call stack/);
  assert.doesNotMatch(formatted, /0x00007ff8/);

  assert.equal(formatNativeRecorderError('Microphone permission was denied.'), 'Microphone permission was denied.');
  assert.equal(formatNativeRecorderError('   '), '');
});

test('lastError is cleared automatically on saveTranscript, saveSummary, importAudio, antigravity_native start, and app_meeting_update_meta clearError', async () => {
  const projectDir = makeTempDir('meeting-clear-error-proj-');
  const dataDir = makeTempDir('meeting-clear-error-data-');
  try {
    const svc = new MeetingService(dataDir);
    const wavB64 = makeTinyWavBuffer(200).toString('base64');
    const created = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      base64Data: wavB64,
      fileName: 'round-1.wav',
      title: 'Clear Error Lifecycle Test',
    });
    const meetingId = created.structuredContent.selectedMeeting.id;

    // 1. saveTranscript clears stale lastError
    updateMeetingMeta(projectDir, meetingId, { lastError: 'Old recording crash' });
    const afterTx = saveTranscript(projectDir, meetingId, {
      engine: 'antigravity_native',
      segments: [{ startSec: 0, endSec: 2, speakerKey: 'Me', text: 'Hello' }],
    });
    assert.equal(afterTx.lastError, null);

    // 2. saveSummary clears stale lastError
    updateMeetingMeta(projectDir, meetingId, { lastError: 'Old recording crash' });
    const afterSum = saveSummary(projectDir, meetingId, {
      template: 'general_mom',
      markdown: '# Summary\nDone.',
    });
    assert.equal(afterSum.lastError, null);

    // 3. importAudioFile (append round) clears stale lastError
    updateMeetingMeta(projectDir, meetingId, { lastError: 'Old recording crash' });
    const afterImport = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      meetingId,
      base64Data: wavB64,
      fileName: 'round-2.wav',
    });
    assert.equal(afterImport.structuredContent.selectedMeeting.lastError, null);

    // 4. antigravity_native startTranscription clears stale lastError
    updateMeetingMeta(projectDir, meetingId, { lastError: 'Old recording crash' });
    const afterNativeStart = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId,
      engine: 'antigravity_native',
    });
    assert.equal(afterNativeStart.structuredContent.selectedMeeting.lastError, null);

    // 5. app_meeting_update_meta({ clearError: true }) clears both meeting.lastError and errored transcriptionJob
    updateMeetingMeta(projectDir, meetingId, { lastError: 'Stale error to dismiss' });
    svc.transcriber.jobs.set(meetingId, {
      meetingId,
      engine: 'local_whisper',
      status: 'error',
      percent: 0,
      message: 'Failed',
      error: 'Whisper failed',
    });
    const afterDismiss = await svc.handleToolCall('app_meeting_update_meta', {
      projectPath: projectDir,
      meetingId,
      clearError: true,
    });
    assert.equal(afterDismiss.structuredContent.selectedMeeting.lastError, null);
    assert.equal(afterDismiss.structuredContent.transcriptionJob, null);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('agy-cli-runner parses NDJSON stream progress, detects auth errors, and builds setup commands', () => {
  assert.equal(parseAgyStreamLine('not json'), null);
  assert.equal(
    parseAgyStreamLine(JSON.stringify({ type: 'init' }))?.message,
    'กำลังเชื่อมต่อ Antigravity CLI (agy)...'
  );
  assert.equal(
    parseAgyStreamLine(
      JSON.stringify({
        type: 'step_update',
        toolName: 'read_file',
        args: { Path: '/proj/docs/meetings/m1/audio/chunk-002-mix.m4a' },
      })
    )?.message,
    'กำลังฟังไฟล์เสียง Chunk #2...'
  );
  assert.equal(
    parseAgyStreamLine(
      JSON.stringify({
        type: 'tool_use',
        name: 'meeting_save_transcript',
      })
    )?.message,
    'กำลังบันทึกบทสนทนา (transcript.md)...'
  );
  assert.equal(
    parseAgyStreamLine(
      JSON.stringify({
        type: 'tool_use',
        name: 'meeting_save_summary',
      })
    )?.message,
    'กำลังบันทึกสรุปประชุมและสร้างรายงาน PDF...'
  );

  assert.equal(isAuthRequiredError('Error: Authentication required. Please run `agy` to login.'), true);
  assert.equal(isAuthRequiredError('Network timeout while connecting'), false);

  const installCmd = buildAgySetupCommand({ binaryPath: null, platform: 'darwin' });
  assert.equal(installCmd.mode, 'install_and_login');
  assert.match(installCmd.command, /antigravity\.google\/cli\/install\.sh/);
  assert.match(installCmd.command, /agy login/);

  const loginCmd = buildAgySetupCommand({ binaryPath: '/Users/me/.local/bin/agy', platform: 'darwin' });
  assert.equal(loginCmd.mode, 'login');
  assert.match(loginCmd.command, /\/Users\/me\/\.local\/bin\/agy' login/);

  assert.equal(resolveAgyCliModelArg(''), null);
  assert.equal(resolveAgyCliModelArg('pro'), null);
  assert.equal(resolveAgyCliModelArg('flash'), null);
  assert.equal(resolveAgyCliModelArg('flash_lite'), null);
  assert.equal(resolveAgyCliModelArg('Gemini 4 Neon (High)'), 'Gemini 4 Neon (High)');
});

test('loadMeetingConfig migrates legacy v1 config defaultEngine from local_whisper to antigravity_native while preserving explicit v2 local_whisper', () => {
  const dataDir = makeTempDir('meeting-cfg-migrate-');
  try {
    const cfgPath = path.join(dataDir, 'meeting-config.json');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ defaultEngine: 'local_whisper', defaultLanguage: 'th' }, null, 2)
    );
    const migrated = loadMeetingConfig(dataDir);
    assert.equal(migrated.defaultEngine, 'antigravity_native');
    assert.equal(migrated.configVersion, 2);

    // Explicitly saving local_whisper under v2 is preserved
    saveMeetingConfig(dataDir, { defaultEngine: 'local_whisper' });
    const explicit = loadMeetingConfig(dataDir);
    assert.equal(explicit.defaultEngine, 'local_whisper');
    assert.equal(explicit.configVersion, 2);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('MeetingService dispatches via agy CLI (primary), streams live progress, supports cancel, detects auth error, and handles app_meeting_setup_agy', async () => {
  const projectDir = makeTempDir('meeting-agy-proj-');
  const dataDir = makeTempDir('meeting-agy-data-');
  const binDir = makeTempDir('meeting-agy-bin-');
  try {
    const argsLogFile = path.join(binDir, 'agy-args.txt');
    const pidFile = path.join(binDir, 'agy.pid');
    const fakeAgyOk = path.join(binDir, 'fake-agy-ok');
    const fakeAgyAuthErr = path.join(binDir, 'fake-agy-auth');
    const fakeAgyHang = path.join(binDir, 'fake-agy-hang');

    fs.writeFileSync(
      fakeAgyOk,
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" > "${argsLogFile}"`,
        'echo \'{"type":"init"}\'',
        'echo \'{"type":"step_update","toolName":"read_file","args":{"Path":"chunk-001-mix.m4a"}}\'',
        'sleep 0.2',
        'echo \'{"type":"step_update","toolName":"meeting_save_summary"}\'',
        'sleep 0.2',
        'echo \'{"type":"result","text":"done"}\'',
      ].join('\n'),
      { mode: 0o755 }
    );

    fs.writeFileSync(
      fakeAgyAuthErr,
      [
        '#!/bin/sh',
        'echo "Authentication required. Please run agy to sign in." >&2',
        'exit 1',
      ].join('\n'),
      { mode: 0o755 }
    );

    fs.writeFileSync(
      fakeAgyHang,
      [
        '#!/bin/sh',
        `echo $$ > "${pidFile}"`,
        'echo \'{"type":"init"}\'',
        'exec sleep 30',
      ].join('\n'),
      { mode: 0o755 }
    );

    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Agy CLI Native Test',
      template: 'general_mom',
      source: 'both',
      language: 'th',
    });

    // 1. Primary priority: uses agy CLI even if ConversationService env is set
    let currentBinary = fakeAgyOk;
    const setupCalls = [];
    const svc = new MeetingService(dataDir, {
      conversationEnv: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387',
        ANTIGRAVITY_CSRF_TOKEN: 'ignored-because-agy-is-primary',
      },
      agyDetectFn: () => currentBinary,
      agySetupFn: async (opts) => {
        setupCalls.push(opts);
        return {
          ok: true,
          launched: true,
          mode: opts.binaryPath ? 'login' : 'install_and_login',
          command: 'agy',
          message: 'Launched Terminal',
        };
      },
    });

    await svc.handleToolCall('app_meeting_update_config', { antigravityModel: 'flash' });

    const snapReady = svc.buildSnapshot({ projectPath: projectDir, meetingId: session.id });
    assert.equal(snapReady.environment.agyCliReady, true);
    assert.equal(snapReady.environment.agyCliPath, fakeAgyOk);

    const dispatched = await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Analyze audio via agy',
      label: 'วิเคราะห์และสรุป',
    });
    assert.equal(dispatched.structuredContent.ok, true);
    assert.equal(dispatched.structuredContent.runner, 'agy_cli');

    // Wait for fake agy script to spawn and emit NDJSON progress
    const waitUntil = async (fn, timeoutMs = 4000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        if (await fn()) return true;
        await new Promise((r) => setTimeout(r, 30));
      }
      return false;
    };

    let snapWithProgress = null;
    const gotProgress = await waitUntil(async () => {
      const s = await svc.handleToolCall('app_meeting_snapshot', {
        projectPath: projectDir,
        meetingId: session.id,
      });
      snapWithProgress = s;
      return Boolean(
        fs.existsSync(argsLogFile) &&
          /Chunk #1|บันทึกสรุป/.test(s.structuredContent.backgroundAgentJob?.progressMessage || '')
      );
    });
    assert.equal(gotProgress, true, 'Expected fake agy script to write args and stream NDJSON progress');
    const midLogs = snapWithProgress.structuredContent.backgroundAgentJob.logs || [];
    assert.ok(midLogs.length >= 2, 'Expected structured progress logs on backgroundAgentJob');
    assert.ok(
      midLogs.some((entry) => /Chunk #1/.test(entry.message)),
      'Expected Chunk #1 step in backgroundAgentJob.logs'
    );

    // Save summary so agy exit sees updated summaryUpdatedAt and clears job cleanly
    saveSummary(projectDir, session.id, {
      template: 'general_mom',
      markdown: '# สรุป\nเรียบร้อย',
    });
    const clearedOnDone = await waitUntil(async () => {
      const s = await svc.handleToolCall('app_meeting_snapshot', {
        projectPath: projectDir,
        meetingId: session.id,
      });
      return s.structuredContent.backgroundAgentJob === null;
    });
    assert.equal(clearedOnDone, true, 'Expected backgroundAgentJob to clear once summary updates');

    const passedArgs = fs.readFileSync(argsLogFile, 'utf-8');
    assert.match(passedArgs, /--mode/);
    assert.match(passedArgs, /auto/);
    assert.match(passedArgs, /stream-json/);
    assert.doesNotMatch(passedArgs, /--model/, 'agy CLI should omit --model when using ConversationService tier aliases like flash/pro');

    // Verify explicit agyCliModel is forwarded as --model
    await svc.handleToolCall('app_meeting_update_config', { agyCliModel: 'Gemini 4 Neon (High)' });
    fs.rmSync(argsLogFile, { force: true });
    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Custom model run',
    });
    const gotCustomArgs = await waitUntil(() => fs.existsSync(argsLogFile));
    assert.equal(gotCustomArgs, true);
    const customArgs = fs.readFileSync(argsLogFile, 'utf-8');
    assert.match(customArgs, /--model/);
    assert.match(customArgs, /Gemini 4 Neon \(High\)/);
    svc.agyRunner.cancelJob(session.id);
    svc.bgJobs.delete(session.id);

    // 2. Auth-required error sets needsAuth: true
    currentBinary = fakeAgyAuthErr;
    svc._agyCliCache = undefined;
    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Retry auth test',
    });
    let snapAuthErr = null;
    const gotAuthErr = await waitUntil(async () => {
      snapAuthErr = await svc.handleToolCall('app_meeting_snapshot', {
        projectPath: projectDir,
        meetingId: session.id,
      });
      return snapAuthErr.structuredContent.backgroundAgentJob?.status === 'stopped';
    });
    assert.equal(gotAuthErr, true, 'Expected auth-error agy job to transition to stopped');
    assert.equal(snapAuthErr.structuredContent.backgroundAgentJob.status, 'stopped');
    assert.equal(snapAuthErr.structuredContent.backgroundAgentJob.needsAuth, true);
    assert.match(snapAuthErr.structuredContent.backgroundAgentJob.error, /ยังไม่ได้ล็อกอิน/);
    assert.ok(
      (snapAuthErr.structuredContent.backgroundAgentJob.logs || []).some(
        (entry) => entry.level === 'error' && /Authentication required|ยังไม่ได้ล็อกอิน/.test(entry.message)
      ),
      'Expected error logs preserved when agy job stops with auth error'
    );

    // 3. Cancel kills running agy CLI process cleanly
    currentBinary = fakeAgyHang;
    svc._agyCliCache = undefined;
    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Long running job',
    });
    const deadline = Date.now() + 3000;
    while (!fs.existsSync(pidFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30));
    }
    const spawnedPid = Number(fs.readFileSync(pidFile, 'utf-8').trim());
    assert.ok(Number.isFinite(spawnedPid) && spawnedPid > 0);

    const cancelRes = await svc.handleToolCall('app_meeting_cancel_bg_job', {
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(cancelRes.structuredContent.ok, true);
    assert.equal(cancelRes.structuredContent.killedProcess, true);
    assert.equal(cancelRes.structuredContent.snapshot.backgroundAgentJob, null);

    await new Promise((r) => setTimeout(r, 250));
    let alive = false;
    try {
      process.kill(spawnedPid, 0);
      alive = true;
    } catch {
      alive = false;
    }
    assert.equal(alive, false, 'Expected agy child process to be terminated');

    // 4. app_meeting_setup_agy supports login and check
    const setupRes = await svc.handleToolCall('app_meeting_setup_agy', {
      action: 'login',
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(setupRes.structuredContent.ok, true);
    assert.equal(setupRes.structuredContent.launched, true);
    assert.equal(setupRes.structuredContent.mode, 'login');
    assert.equal(setupCalls.length, 1);

    const checkRes = await svc.handleToolCall('app_meeting_setup_agy', {
      action: 'check',
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(checkRes.structuredContent.agyCliReady, true);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

test('Windows parity: recorder path, whisper isolation, ffprobe duration, image picker, and explorer exit code 1', async () => {
  const tmpDir = makeTempDir('along-meeting-win-');
  const dataDir = makeTempDir('along-meeting-win-data-');
  try {
    // 1. Live recording platform & binary resolution
    assert.equal(isLiveRecordingSupportedPlatform('darwin'), true);
    assert.equal(isLiveRecordingSupportedPlatform('win32'), true);
    assert.equal(isLiveRecordingSupportedPlatform('linux'), false);

    const winBinPath = getNativeRecorderPath('win32');
    assert.ok(winBinPath.endsWith('meeting-audio-capture-win-x64.exe'));
    assert.equal(fs.existsSync(winBinPath), true, 'Expected prebuilt meeting-audio-capture-win-x64.exe to exist');

    // 2. detectWhisperBinary on win32 must NOT return the bundled macOS Mach-O whisper-cli
    const fakeWinBinDir = path.join(dataDir, 'bin');
    fs.mkdirSync(fakeWinBinDir, { recursive: true });
    const detectedEmpty = detectWhisperBinary('', dataDir, 'win32');
    if (detectedEmpty) {
      assert.ok(
        !detectedEmpty.endsWith(path.join('scripts', 'meeting', 'bin', 'whisper-cli')),
        'win32 must never pick the macOS bundled whisper-cli'
      );
    }
    const fakeWinWhisper = path.join(fakeWinBinDir, 'whisper-cli.exe');
    fs.writeFileSync(fakeWinWhisper, 'stub-win-whisper');
    assert.equal(detectWhisperBinary('', dataDir, 'win32'), fakeWinWhisper);

    // 3. probeAudioDurationSec falls back to ffprobe for non-WAV files on Windows
    const fakeM4a = path.join(tmpDir, 'meeting.m4a');
    fs.writeFileSync(fakeM4a, 'not-a-wav');
    const probed = probeAudioDurationSec(fakeM4a, {
      platform: 'win32',
      ffprobePath: 'C:\\ffmpeg\\bin\\ffprobe.exe',
      spawnSyncFn: (cmd, args) => {
        assert.equal(cmd, 'C:\\ffmpeg\\bin\\ffprobe.exe');
        assert.ok(args.includes('format=duration'));
        return { status: 0, stdout: '123.456\n', stderr: '' };
      },
    });
    assert.equal(probed, 123.5);

    // 4. pickImageFileNative on win32 invokes PowerShell OpenFileDialog
    const fakeLogo = path.join(tmpDir, 'logo.png');
    fs.writeFileSync(fakeLogo, 'png');
    const picked = await pickImageFileNative(
      { defaultPath: tmpDir, prompt: 'Select Logo' },
      {
        platform: 'win32',
        execFileFn: async (cmd, args, opts) => {
          assert.equal(cmd, 'powershell.exe');
          assert.ok(args.join(' ').includes('OpenFileDialog'));
          assert.equal(opts.windowsHide, true);
          return { ok: true, stdout: `${fakeLogo}\r\n`, stderr: '', exitCode: 0, errCode: null, killed: false };
        },
      }
    );
    assert.equal(picked.status, 'picked');
    assert.equal(picked.path, path.resolve(fakeLogo));

    // 5. revealFolderInOs / revealFileInOs / openFileInOs on win32 launch via PowerShell Start-Process + UTF-16LE -EncodedCommand
    const spacedDir = path.join(tmpDir, "Client O'Brien & Co");
    fs.mkdirSync(spacedDir, { recursive: true });
    const spacedPdf = path.join(spacedDir, 'report.pdf');
    fs.writeFileSync(spacedPdf, '%PDF-1.4');

    const decodePsEncoded = (args) => {
      const idx = args.indexOf('-EncodedCommand');
      assert.ok(idx >= 0, `expected -EncodedCommand in args: ${JSON.stringify(args)}`);
      return Buffer.from(args[idx + 1], 'base64').toString('utf16le');
    };

    const revealDir = await revealFolderInOs(spacedDir, {
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        assert.equal(cmd, 'powershell.exe');
        assert.equal(opts.windowsHide, true);
        const script = decodePsEncoded(args);
        assert.match(script, /Start-Process -FilePath 'explorer\.exe' -WindowStyle Normal/);
        assert.ok(
          script.includes(`'"${path.resolve(spacedDir).replace(/'/g, "''")}"'`),
          `expected quoted folder path in Start-Process args, got: ${script}`
        );
        assert.match(script, /-ErrorAction Stop/);
        return { ok: true, stdout: '', stderr: '', exitCode: 0, errCode: null, killed: false };
      },
    });
    assert.equal(revealDir.ok, true);

    const revealFile = await revealFileInOs(spacedPdf, {
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        assert.equal(cmd, 'powershell.exe');
        assert.equal(opts.windowsHide, true);
        const script = decodePsEncoded(args);
        assert.match(script, /Start-Process -FilePath 'explorer\.exe' -WindowStyle Normal/);
        assert.ok(
          script.includes(`'/select,"${path.resolve(spacedPdf).replace(/'/g, "''")}"'`),
          `expected /select,"<path>" in Start-Process args, got: ${script}`
        );
        assert.match(script, /-ErrorAction Stop/);
        return { ok: true, stdout: '', stderr: '', exitCode: 0, errCode: null, killed: false };
      },
    });
    assert.equal(revealFile.ok, true);

    const openPdfWin = await openFileInOs(spacedPdf, {
      platform: 'win32',
      execFileFn: async (cmd, args, opts) => {
        assert.equal(cmd, 'powershell.exe');
        assert.equal(opts.windowsHide, true);
        const script = decodePsEncoded(args);
        assert.ok(
          script.includes(`Start-Process -FilePath '${path.resolve(spacedPdf).replace(/'/g, "''")}' -WindowStyle Normal`),
          `expected Start-Process -FilePath for PDF open, got: ${script}`
        );
        assert.match(script, /-ErrorAction Stop/);
        return { ok: true, stdout: '', stderr: '', exitCode: 0, errCode: null, killed: false };
      },
    });
    assert.equal(openPdfWin.ok, true);

    // 6. launchAgySetupTerminal on win32 uses PowerShell Start-Process + UTF-16LE -EncodedCommand (never cmd.exe /c start with raw quotes/&/|)
    const calls = [];
    const winInstallRes = await launchAgySetupTerminal(
      { binaryPath: null, mode: 'auto' },
      {
        platform: 'win32',
        execFileFn: async (cmd, args, opts) => {
          calls.push({ cmd, args, opts });
          return { ok: true, stdout: '', stderr: '', exitCode: 0, errCode: null };
        },
      }
    );
    assert.equal(winInstallRes.ok, true);
    assert.equal(winInstallRes.launched, true);
    assert.equal(winInstallRes.mode, 'install_and_login');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, 'powershell.exe');
    assert.equal(calls[0].opts.windowsHide, true);
    const launchCmdIdx = calls[0].args.indexOf('-Command');
    assert.ok(launchCmdIdx >= 0, 'expected -Command argument for launcher powershell.exe');
    const launchScript = calls[0].args[launchCmdIdx + 1];
    assert.ok(
      !launchScript.includes('"'),
      'launcher command must not embed double quotes that break Windows command-line parsing'
    );
    const b64Match = launchScript.match(/-EncodedCommand'\s*,\s*'([A-Za-z0-9+/=]+)'/);
    assert.ok(b64Match, `expected Start-Process -EncodedCommand base64 payload, got: ${launchScript}`);
    const decodedInstall = Buffer.from(b64Match[1], 'base64').toString('utf16le');
    assert.equal(decodedInstall, winInstallRes.command);
    assert.match(decodedInstall, /irm https:\/\/antigravity\.google\/cli\/install\.ps1 \| iex/);
    assert.match(decodedInstall, /GetEnvironmentVariable\('Path'\s*,\s*'User'\)/);
    assert.match(decodedInstall, /agy login/);

    // Login mode with spaces and single quote in Windows binary path
    const winLoginCalls = [];
    const winLoginRes = await launchAgySetupTerminal(
      { binaryPath: "C:\\Users\\O'Brien Name\\.local\\bin\\agy.exe", mode: 'login' },
      {
        platform: 'win32',
        execFileFn: async (cmd, args, opts) => {
          winLoginCalls.push({ cmd, args, opts });
          return { ok: true, stdout: '', stderr: '', exitCode: 0, errCode: null };
        },
      }
    );
    assert.equal(winLoginRes.ok, true);
    assert.equal(winLoginRes.mode, 'login');
    assert.equal(winLoginCalls[0].cmd, 'powershell.exe');
    const loginLaunchScript = winLoginCalls[0].args[winLoginCalls[0].args.indexOf('-Command') + 1];
    const loginB64Match = loginLaunchScript.match(/-EncodedCommand'\s*,\s*'([A-Za-z0-9+/=]+)'/);
    assert.ok(loginB64Match);
    const decodedLogin = Buffer.from(loginB64Match[1], 'base64').toString('utf16le');
    assert.equal(decodedLogin, winLoginRes.command);
    assert.ok(
      decodedLogin.includes("& 'C:\\Users\\O''Brien Name\\.local\\bin\\agy.exe' login"),
      `expected single-quoted PowerShell binary invocation, got: ${decodedLogin}`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('logical meeting groups: CRUD, reorder, safe delete ungroups meetings, bulk update, and MCP tools preserve selectedMeetingId', async () => {
  const projectDir = makeTempDir('meeting-groups-proj-');
  const dataDir = makeTempDir('meeting-groups-data-');
  try {
    // Store-level CRUD
    assert.deepEqual(listGroups(projectDir), []);
    const g1 = createGroup(projectDir, { name: 'ลูกค้า GIS', color: 'emerald' });
    const g2 = createGroup(projectDir, { name: 'Sprint', color: 'blue' });
    assert.equal(g1.group.color, 'emerald');
    assert.equal(g2.groups.length, 2);
    assert.deepEqual(
      g2.groups.map((g) => g.id),
      [g1.group.id, g2.group.id]
    );

    // Update name + invalid color falls back to neutral
    const updatedG1 = updateGroup(projectDir, g1.group.id, { name: 'ลูกค้าภาครัฐ', color: 'amber' });
    assert.equal(updatedG1.group.name, 'ลูกค้าภาครัฐ');
    assert.equal(updatedG1.group.color, 'amber');

    // Reorder groups
    const reordered = reorderGroups(projectDir, [g2.group.id, g1.group.id]);
    assert.deepEqual(
      reordered.map((g) => g.id),
      [g2.group.id, g1.group.id]
    );
    assert.equal(reordered[0].order, 0);
    assert.equal(reordered[1].order, 1);

    // Create meetings (one directly in g1, one ungrouped)
    const m1 = createMeetingSession({
      projectPath: projectDir,
      title: 'Kickoff ลูกค้า',
      groupId: g1.group.id,
    });
    const m2 = createMeetingSession({
      projectPath: projectDir,
      title: 'Daily Standup',
    });
    assert.equal(m1.groupId, g1.group.id);
    assert.equal(m1.pinned, false);
    assert.equal(m2.groupId, null);

    // Reject unknown groupId
    assert.throws(
      () => updateMeetingMeta(projectDir, m2.id, { groupId: 'grp-nonexistent' }),
      /Group not found/
    );

    // Bulk update assigns both to g2 and pins them
    const bulkRes = bulkUpdateMeetings(projectDir, [m1.id, m2.id], {
      groupId: g2.group.id,
      pinned: true,
    });
    assert.equal(bulkRes.updatedIds.length, 2);
    assert.equal(getMeeting(projectDir, m1.id).groupId, g2.group.id);
    assert.equal(getMeeting(projectDir, m2.id).pinned, true);

    // Safe delete group: ungroups meetings without deleting meeting folders
    const delRes = deleteGroup(projectDir, g2.group.id);
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.ungroupedCount, 2);
    assert.equal(listMeetings(projectDir).length, 2);
    assert.equal(getMeeting(projectDir, m1.id).groupId, null);
    assert.equal(getMeeting(projectDir, m2.id).groupId, null);
    assert.equal(getMeeting(projectDir, m2.id).pinned, true);

    // Service-level MCP tools
    const svc = new MeetingService(dataDir);
    const createdViaTool = await svc.handleToolCall('app_meeting_manage_groups', {
      action: 'create',
      projectPath: projectDir,
      meetingId: m1.id,
      name: 'Tech Review',
      color: 'violet',
    });
    const techGroup = createdViaTool.structuredContent.groups.find((g) => g.name === 'Tech Review');
    assert.ok(techGroup);
    assert.equal(techGroup.color, 'violet');
    assert.equal(createdViaTool.structuredContent.selectedMeeting.id, m1.id);

    // Import audio directly into techGroup
    const wavB64 = makeTinyWavBuffer(120).toString('base64');
    const imported = await svc.handleToolCall('app_meeting_import_audio', {
      projectPath: projectDir,
      base64Data: wavB64,
      fileName: 'arch-review.wav',
      title: 'Architecture Review',
      groupId: techGroup.id,
    });
    const m3 = imported.structuredContent.selectedMeeting;
    assert.equal(m3.groupId, techGroup.id);

    // Update non-selected meeting m2 while preserving selectedMeetingId = m1.id
    const updatedNonSelected = await svc.handleToolCall('app_meeting_update_meta', {
      projectPath: projectDir,
      meetingId: m2.id,
      groupId: techGroup.id,
      pinned: false,
      selectedMeetingId: m1.id,
    });
    assert.equal(updatedNonSelected.structuredContent.selectedMeeting.id, m1.id);
    assert.equal(
      updatedNonSelected.structuredContent.meetings.find((m) => m.id === m2.id)?.groupId,
      techGroup.id
    );

    // Bulk update via MCP tool
    const bulkViaTool = await svc.handleToolCall('app_meeting_bulk_update', {
      projectPath: projectDir,
      meetingIds: [m1.id, m2.id],
      groupId: g1.group.id,
      selectedMeetingId: m1.id,
    });
    assert.equal(bulkViaTool.structuredContent.selectedMeeting.groupId, g1.group.id);
    assert.equal(
      bulkViaTool.structuredContent.meetings.find((m) => m.id === m2.id)?.groupId,
      g1.group.id
    );

    // Delete non-selected meeting m3 while preserving selectedMeetingId = m1.id
    const delNonSelected = await svc.handleToolCall('app_meeting_delete', {
      projectPath: projectDir,
      meetingId: m3.id,
      selectedMeetingId: m1.id,
    });
    assert.equal(delNonSelected.structuredContent.selectedMeeting.id, m1.id);
    assert.equal(delNonSelected.structuredContent.meetings.length, 2);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('agy-cli-runner passes session-scoped --settings for along-meeting MCP tools, retries legacy CLI without --settings, and detects headless MCP permission denial', async () => {
  const settings = buildAgySessionSettings();
  assert.deepEqual(settings.permissions?.allow, [
    'mcp(along-meeting_meeting/*)',
    'mcp(meeting/*)',
  ]);
  assert.equal(
    isMcpPermissionError('a tool required the "mcp" permission that headless mode cannot prompt for, so it was auto-denied.'),
    true
  );
  assert.equal(isMcpPermissionError('Network connection reset'), false);
  assert.equal(isUnsupportedSettingsFlagError('flag provided but not defined: -settings'), true);
  assert.equal(isUnsupportedSettingsFlagError('unknown flag: --settings'), true);
  assert.equal(isUnsupportedSettingsFlagError('Authentication required'), false);

  const projectDir = makeTempDir('meeting-agy-mcp-proj-');
  const dataDir = makeTempDir('meeting-agy-mcp-data-');
  const binDir = makeTempDir('meeting-agy-mcp-bin-');
  try {
    const argsLogFile = path.join(binDir, 'agy-args.txt');
    const retryLogFile = path.join(binDir, 'agy-retry-count.txt');
    const fakeAgySettingsCheck = path.join(binDir, 'fake-agy-settings');
    const fakeAgyMcpDenied = path.join(binDir, 'fake-agy-mcp-denied');
    const fakeAgyLegacyNoSettings = path.join(binDir, 'fake-agy-legacy');

    fs.writeFileSync(
      fakeAgySettingsCheck,
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" > "${argsLogFile}"`,
        'echo \'{"type":"init"}\'',
        'echo \'{"type":"result","text":"ok"}\'',
      ].join('\n'),
      { mode: 0o755 }
    );

    // Simulates agy headless soft-deny (exits 0 while reporting mcp permission auto-deny)
    fs.writeFileSync(
      fakeAgyMcpDenied,
      [
        '#!/bin/sh',
        'echo \'{"type":"init"}\'',
        'echo \'Warning: a tool required the "mcp" permission that headless mode cannot prompt for, so it was auto-denied.\' >&2',
        'echo \'{"type":"result","text":"Could not save summary because MCP permission was auto-denied."}\'',
        'exit 0',
      ].join('\n'),
      { mode: 0o755 }
    );

    // Simulates an older agy CLI that rejects --settings on attempt 1 and succeeds without it on attempt 2
    fs.writeFileSync(
      fakeAgyLegacyNoSettings,
      [
        '#!/bin/sh',
        `echo "call:$*" >> "${retryLogFile}"`,
        'for arg in "$@"; do',
        '  if [ "$arg" = "--settings" ]; then',
        '    echo "flag provided but not defined: -settings" >&2',
        '    exit 2',
        '  fi',
        'done',
        'echo \'{"type":"init"}\'',
        'echo \'{"type":"result","text":"legacy ok"}\'',
        'exit 0',
      ].join('\n'),
      { mode: 0o755 }
    );

    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'MCP Permission Test',
      template: 'general_mom',
    });

    const waitUntil = async (fn, timeoutMs = 4000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        if (await fn()) return true;
        await new Promise((r) => setTimeout(r, 30));
      }
      return false;
    };

    let currentBin = fakeAgySettingsCheck;
    const svc = new MeetingService(dataDir, {
      agyDetectFn: () => currentBin,
    });

    // 1. Dispatches with --settings allowing only along-meeting MCP server (never --dangerously-skip-permissions)
    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Summarize meeting',
    });
    const wroteArgs = await waitUntil(() => fs.existsSync(argsLogFile));
    assert.equal(wroteArgs, true);
    const passedArgs = fs.readFileSync(argsLogFile, 'utf-8');
    assert.match(passedArgs, /--settings/);
    assert.match(passedArgs, /mcp\(along-meeting_meeting\/\*\)/);
    assert.match(passedArgs, /mcp\(meeting\/\*\)/);
    assert.doesNotMatch(passedArgs, /--dangerously-skip-permissions/);
    svc.agyRunner.cancelJob(session.id);
    svc.bgJobs.delete(session.id);

    // 2. When agy soft-denies MCP in headless mode, stops with clear actionable settings.json guidance
    currentBin = fakeAgyMcpDenied;
    svc._agyCliCache = undefined;
    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Summarize meeting with denied MCP',
    });
    let snapDenied = null;
    const gotDenied = await waitUntil(async () => {
      snapDenied = await svc.handleToolCall('app_meeting_snapshot', {
        projectPath: projectDir,
        meetingId: session.id,
      });
      return snapDenied.structuredContent.backgroundAgentJob?.status === 'stopped';
    });
    assert.equal(gotDenied, true);
    assert.match(snapDenied.structuredContent.backgroundAgentJob.error, /settings\.json/);
    assert.match(snapDenied.structuredContent.backgroundAgentJob.error, /mcp\(along-meeting_meeting\/\*\)/);

    // 3. When legacy agy CLI rejects --settings, automatically retries once without --settings
    currentBin = fakeAgyLegacyNoSettings;
    svc._agyCliCache = undefined;
    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Summarize meeting on legacy agy',
    });
    const retried = await waitUntil(() => {
      if (!fs.existsSync(retryLogFile)) return false;
      const lines = fs.readFileSync(retryLogFile, 'utf-8').trim().split('\n').filter(Boolean);
      return lines.length >= 2;
    });
    assert.equal(retried, true, 'Expected AgyCliRunner to retry once without --settings on legacy CLI');
    const retryLines = fs.readFileSync(retryLogFile, 'utf-8').trim().split('\n');
    assert.match(retryLines[0], /--settings/);
    assert.doesNotMatch(retryLines[1], /--settings/);
    svc.agyRunner.cancelJob(session.id);
    svc.bgJobs.delete(session.id);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

test('isMediaBudgetError, part step labels, and saveTranscript multi-batch preservation work safely', () => {
  assert.equal(
    isMediaBudgetError(
      'error: agent executor error: generating and executing: resolving message[24] media: mediaresolve: request inline media budget exceeded: request media exceeds limit 25165824'
    ),
    true
  );
  assert.equal(isMediaBudgetError('network timeout'), false);

  const partEv = parseAgyStreamLine(
    JSON.stringify({
      type: 'tool_use',
      name: 'read_file',
      input: { Path: '/tmp/docs/meetings/m1/audio/.native-prep/run-1/chunk-001-part-003.m4a' },
    })
  );
  assert.equal(partEv.kind, 'progress');
  assert.match(partEv.message, /Chunk #1 \(ส่วนที่ 3\)/);

  const projectDir = makeTempDir('meeting-batch-tx-');
  try {
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Long Multi-Batch Session',
      template: 'general_mom',
    });
    updateMeetingMeta(projectDir, session.id, {
      chunks: [
        { chunkIndex: 1, sessionIndex: 1, startSec: 0, endSec: 300, durationSec: 300, mixFile: 'chunk-001-mix.m4a' },
        { chunkIndex: 2, sessionIndex: 1, startSec: 300, endSec: 600, durationSec: 300, mixFile: 'chunk-002-mix.m4a' },
        { chunkIndex: 3, sessionIndex: 1, startSec: 600, endSec: 900, durationSec: 300, mixFile: 'chunk-003-mix.m4a' },
        { chunkIndex: 4, sessionIndex: 1, startSec: 900, endSec: 1200, durationSec: 300, mixFile: 'chunk-004-mix.m4a' },
      ],
    });

    // Batch 1 saves chunks [1, 2] within session 1 (omitting chunkIndex on individual segments)
    const afterB1 = saveTranscript(projectDir, session.id, {
      engine: 'antigravity_native',
      sessionIndex: 1,
      chunkIndices: [1, 2],
      segments: [
        { startSec: 5, endSec: 20, speakerKey: 'Me', text: 'Batch 1 segment A' },
        { startSec: 310, endSec: 330, speakerKey: 'Participant', text: 'Batch 1 segment B' },
      ],
    });
    assert.deepEqual(afterB1.transcribedChunkIndices, [1, 2]);
    assert.equal(afterB1.transcriptSegments.length, 2);

    // Batch 2 appends chunks [3, 4] in the SAME session 1 -> must NOT drop Batch 1 segments even without preserveExisting
    const afterB2 = saveTranscript(projectDir, session.id, {
      engine: 'antigravity_native',
      append: true,
      sessionIndex: 1,
      chunkIndices: [3, 4],
      segments: [
        { startSec: 605, endSec: 625, speakerKey: 'Me', text: 'Batch 2 segment C' },
      ],
    });
    assert.deepEqual(afterB2.transcribedChunkIndices, [1, 2, 3, 4]);
    assert.equal(afterB2.transcriptSegments.length, 3);
    assert.equal(afterB2.transcriptSegments[0].text, 'Batch 1 segment A');
    assert.equal(afterB2.transcriptSegments[2].text, 'Batch 2 segment C');

    // Split single chunk: partial batch passes chunkIndices: [] (does not mark chunk 5 done yet)
    updateMeetingMeta(projectDir, session.id, {
      chunks: [
        ...afterB2.chunks,
        { chunkIndex: 5, sessionIndex: 2, startSec: 0, endSec: 600, durationSec: 600, importFile: 'chunk-005-import.wav' },
      ],
    });
    const afterSplitPart1 = saveTranscript(projectDir, session.id, {
      engine: 'antigravity_native',
      append: true,
      preserveExisting: true,
      sessionIndex: 2,
      chunkIndices: [],
      segments: [{ startSec: 10, endSec: 30, speakerKey: 'Speaker', chunkIndex: 5, text: 'Chunk 5 part 1' }],
    });
    assert.deepEqual(afterSplitPart1.transcribedChunkIndices, [1, 2, 3, 4]);
    assert.equal(afterSplitPart1.transcriptSegments.length, 4);

    // Split single chunk final part passes preserveExisting: true + chunkIndices: [5] -> keeps part 1 AND marks chunk 5 done
    const afterSplitPart2 = saveTranscript(projectDir, session.id, {
      engine: 'antigravity_native',
      append: true,
      preserveExisting: true,
      sessionIndex: 2,
      chunkIndices: [5],
      segments: [{ startSec: 310, endSec: 340, speakerKey: 'Speaker', chunkIndex: 5, text: 'Chunk 5 part 2' }],
    });
    assert.deepEqual(afterSplitPart2.transcribedChunkIndices, [1, 2, 3, 4, 5]);
    assert.equal(afterSplitPart2.transcriptSegments.length, 5);
    assert.ok(afterSplitPart2.transcriptSegments.some((s) => s.text === 'Chunk 5 part 1'));
    assert.ok(afterSplitPart2.transcriptSegments.some((s) => s.text === 'Chunk 5 part 2'));
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('native-audio-planner slices oversized PCM WAVs, packs media-budget batches, and cleans up .native-prep', () => {
  const projectDir = makeTempDir('meeting-planner-');
  try {
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Oversized WAV Import',
      template: 'general_mom',
    });

    // Write a 30-second PCM WAV (16kHz * 2 bytes * 30s = 960,044 bytes)
    const wav30s = makeTinyWavBuffer(30_000, 16000);
    const wavPath = path.join(session.audioDir, 'chunk-001-import.wav');
    fs.writeFileSync(wavPath, wav30s);

    const parsed = parseWavHeader(wavPath);
    assert.ok(parsed);
    assert.equal(parsed.sampleRate, 16000);
    assert.equal(parsed.durationSec, 30);

    // Direct PCM WAV slicing
    const sliceDir = path.join(session.audioDir, 'test-slices');
    const sliced = slicePcmWavFile(wavPath, sliceDir, {
      prefix: 'chunk-001',
      sliceSeconds: 10,
      baseStartSec: 0,
    });
    assert.equal(sliced.length, 3);
    assert.equal(sliced[0].startSec, 0);
    assert.equal(sliced[0].endSec, 10);
    assert.equal(sliced[1].startSec, 10);
    assert.equal(sliced[2].endSec, 30);
    fs.rmSync(sliceDir, { recursive: true, force: true });

    updateMeetingMeta(projectDir, session.id, {
      chunks: [
        {
          chunkIndex: 1,
          sessionIndex: 1,
          startSec: 0,
          endSec: 30,
          durationSec: 30,
          importFile: 'chunk-001-import.wav',
          mixFile: 'chunk-001-import.wav',
        },
      ],
    });
    const fullMeeting = getMeeting(projectDir, session.id, { includeContent: true });

    // Force split without external converter (pure Node.js WAV slicing path)
    const plan = planNativeAgyExecution({
      meeting: fullMeeting,
      templateId: 'general_mom',
      maxSingleFileBytes: 400_000,
      maxBatchBytes: 450_000,
      maxFilesPerBatch: 2,
      sliceSeconds: 10,
      converterOverride: null,
    });
    assert.equal(plan.mode, 'batched');
    assert.equal(plan.split, true);
    assert.ok(plan.prepDir && fs.existsSync(plan.prepDir));
    assert.ok(plan.batchSteps.length >= 2);
    // Only the final batch marks chunk #1 as completed
    for (let i = 0; i < plan.batchSteps.length - 1; i += 1) {
      assert.deepEqual(plan.batchSteps[i].completedChunkIndices, []);
      assert.ok(plan.batchSteps[i].prompt.includes('chunkIndices: `[]`'));
    }
    const lastBatch = plan.batchSteps[plan.batchSteps.length - 1];
    assert.deepEqual(lastBatch.completedChunkIndices, [1]);
    assert.ok(lastBatch.prompt.includes('preserveExisting: `true`'));
    assert.ok(lastBatch.prompt.includes('chunkIndices: `[1]`'));

    // Cleanup removes .native-prep directory cleanly
    plan.cleanup();
    assert.equal(fs.existsSync(path.join(session.audioDir, '.native-prep')), false);

    // Pack check: verify small meeting stays single-step without prepDir
    const smallPlan = planNativeAgyExecution({
      meeting: fullMeeting,
      templateId: 'general_mom',
      maxSingleFileBytes: 2 * 1024 * 1024,
      maxBatchBytes: 2 * 1024 * 1024,
    });
    assert.equal(smallPlan.mode, 'single');
    assert.equal(smallPlan.prepDir, null);

    // packAudioBatches respects maxFilesPerBatch as well as maxBatchBytes
    const packed = packAudioBatches(
      [1, 2, 3, 4, 5].map((n) => ({ chunkIndex: n, sizeBytes: 100 })),
      { maxBatchBytes: 10_000, maxFilesPerBatch: 2 }
    );
    assert.equal(packed.length, 3);
    assert.deepEqual(packed[0].completedChunkIndices, [1, 2]);
    assert.deepEqual(packed[1].completedChunkIndices, [3, 4]);
    assert.deepEqual(packed[2].completedChunkIndices, [5]);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('MeetingService auto-batches large antigravity_native meetings across fresh agy CLI sessions and finishes with text-only summary', async () => {
  const projectDir = makeTempDir('meeting-multibatch-proj-');
  const dataDir = makeTempDir('meeting-multibatch-data-');
  const binDir = makeTempDir('meeting-multibatch-bin-');
  const promptsLogFile = path.join(dataDir, 'prompts.jsonl');
  const storeModuleUrl = new URL('./meeting-store.mjs', import.meta.url).href;

  try {
    const session = createMeetingSession({
      projectPath: projectDir,
      title: '2-Hour Roadmap Sync',
      template: 'general_mom',
    });

    // Create 4 chunks of ~30 KB each (~120 KB total); configure agyMaxBatchBytes = 70 KB so it splits into 2 audio batches + 1 summary
    const chunkMeta = [];
    for (let i = 1; i <= 4; i += 1) {
      const name = `chunk-${String(i).padStart(3, '0')}-mix.m4a`;
      fs.writeFileSync(path.join(session.audioDir, name), Buffer.alloc(30_000, i));
      chunkMeta.push({
        chunkIndex: i,
        sessionIndex: 1,
        startSec: (i - 1) * 300,
        endSec: i * 300,
        durationSec: 300,
        mixFile: name,
      });
    }
    updateMeetingMeta(projectDir, session.id, { chunks: chunkMeta, durationSec: 1200 });

    // Fake agy CLI that inspects the prompt and simulates MCP save_transcript (for batch steps) or save_summary (for final text-only step)
    const fakeAgyMulti = path.join(binDir, 'agy-multi.mjs');
    fs.writeFileSync(
      fakeAgyMulti,
      [
        `#!${process.execPath}`,
        `import fs from 'node:fs';`,
        `import { saveSummary, saveTranscript } from ${JSON.stringify(storeModuleUrl)};`,
        `const args = process.argv.slice(2);`,
        `const pIdx = args.indexOf('-p');`,
        `const prompt = pIdx >= 0 ? args[pIdx + 1] : '';`,
        `fs.appendFileSync(${JSON.stringify(promptsLogFile)}, JSON.stringify({ prompt }) + '\\n');`,
        `console.log(JSON.stringify({ type: 'init' }));`,
        `if (prompt.includes('ห้ามเรียก \`meeting_save_summary\`')) {`,
        `  const m = prompt.match(/chunkIndices:\\s*\`(\\[[^\\]]*\\])\`/);`,
        `  const chunkIndices = m ? JSON.parse(m[1]) : [];`,
        `  const append = /append:\\s*\`true\`/.test(prompt);`,
        `  const preserveExisting = /preserveExisting:\\s*\`true\`/.test(prompt);`,
        `  const segs = chunkIndices.map((idx) => ({`,
        `    startSec: (idx - 1) * 300 + 5,`,
        `    endSec: (idx - 1) * 300 + 25,`,
        `    speakerKey: 'Me',`,
        `    sessionIndex: 1,`,
        `    chunkIndex: idx,`,
        `    text: 'Transcribed chunk #' + idx,`,
        `  }));`,
        `  saveTranscript(${JSON.stringify(projectDir)}, ${JSON.stringify(session.id)}, {`,
        `    engine: 'antigravity_native',`,
        `    append,`,
        `    preserveExisting,`,
        `    sessionIndex: 1,`,
        `    chunkIndices,`,
        `    segments: segs,`,
        `  });`,
        `  console.log(JSON.stringify({ type: 'result', result: 'batch saved' }));`,
        `} else {`,
        `  saveSummary(${JSON.stringify(projectDir)}, ${JSON.stringify(session.id)}, {`,
        `    template: 'general_mom',`,
        `    markdown: '# สรุปการประชุม: 2-Hour Roadmap Sync\\n\\n- สรุปครบทั้ง 4 ช่วงจาก transcript.md',`,
        `    decisions: ['อนุมัติ Roadmap Q3'],`,
        `    actionItems: [{ title: 'จัดทำแผนเปิดตัว', owner: 'ทีม Product', priority: 'P1' }],`,
        `  });`,
        `  console.log(JSON.stringify({ type: 'result', result: 'summary saved' }));`,
        `}`,
      ].join('\n'),
      { mode: 0o755 }
    );

    const fakeAgyMediaErr = path.join(binDir, 'agy-media-err.mjs');
    fs.writeFileSync(
      fakeAgyMediaErr,
      [
        `#!${process.execPath}`,
        `console.log(JSON.stringify({ type: 'init' }));`,
        `console.error('error: agent executor error: generating and executing: resolving message[24] media: mediaresolve: request inline media budget exceeded: request media exceeds limit 25165824');`,
        `process.exit(1);`,
      ].join('\n'),
      { mode: 0o755 }
    );

    let currentBin = fakeAgyMulti;
    const svc = new MeetingService(dataDir, {
      agyDetectFn: () => currentBin,
      agyMaxBatchBytes: 70_000,
      agyMaxSingleFileBytes: 50_000,
      agyMaxFilesPerBatch: 8,
    });

    const startedTx = await svc.handleToolCall('app_meeting_start_transcription', {
      projectPath: projectDir,
      meetingId: session.id,
      engine: 'antigravity_native',
      template: 'general_mom',
    });
    const nativePrompt = startedTx.structuredContent.transcriptionJob.agentPrompt;

    const dispatched = await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: nativePrompt,
      label: 'วิเคราะห์และสรุปด้วย Antigravity Native',
    });
    assert.equal(dispatched.structuredContent.ok, true);
    assert.equal(dispatched.structuredContent.runner, 'agy_cli');

    const waitUntil = async (fn, timeoutMs = 8000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        if (await fn()) return true;
        await new Promise((r) => setTimeout(r, 30));
      }
      return false;
    };

    const finished = await waitUntil(async () => {
      const snap = await svc.handleToolCall('app_meeting_snapshot', {
        projectPath: projectDir,
        meetingId: session.id,
      });
      return (
        snap.structuredContent.backgroundAgentJob === null &&
        Boolean(snap.structuredContent.selectedMeeting?.hasSummary)
      );
    });
    assert.equal(finished, true, 'Expected multi-batch agy pipeline to complete transcript batches and final summary');

    // Verify 3 distinct agy CLI invocations: Batch 1 (chunks 1-2), Batch 2 (chunks 3-4), Summary (text-only!)
    const prompts = fs
      .readFileSync(promptsLogFile, 'utf-8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l).prompt);
    assert.equal(prompts.length, 3);
    assert.ok(prompts[0].includes('chunk-001-mix.m4a'));
    assert.ok(prompts[0].includes('chunk-002-mix.m4a'));
    assert.ok(!prompts[0].includes('chunk-003-mix.m4a'));
    assert.ok(prompts[1].includes('chunk-003-mix.m4a'));
    assert.ok(prompts[1].includes('chunk-004-mix.m4a'));
    assert.ok(!prompts[1].includes('chunk-001-mix.m4a'));
    assert.ok(prompts[1].includes('append: `true`'));
    assert.ok(prompts[1].includes('preserveExisting: `true`'));
    assert.ok(prompts[2].includes('transcript.md'));
    assert.ok(!prompts[2].includes('chunk-001-mix.m4a'));
    assert.ok(!prompts[2].includes('chunk-004-mix.m4a'));

    // Verify final meeting state has ALL 4 chunks transcribed and summarized
    const finalMeeting = getMeeting(projectDir, session.id, { includeContent: true });
    assert.deepEqual(finalMeeting.transcribedChunkIndices, [1, 2, 3, 4]);
    assert.equal(finalMeeting.transcriptSegments.length, 4);
    assert.equal(finalMeeting.hasSummary, true);
    assert.equal(finalMeeting.hasPendingAudio, false);
    assert.equal(finalMeeting.summaryStale, false);

    // Also verify mediaBudgetExceeded surfaces a clear actionable Thai error if it ever occurs
    currentBin = fakeAgyMediaErr;
    svc._agyCliCache = undefined;
    await svc.handleToolCall('app_meeting_dispatch_background', {
      projectPath: projectDir,
      meetingId: session.id,
      prompt: 'Direct single run media error test',
    });
    let snapMediaErr = null;
    const gotMediaErr = await waitUntil(async () => {
      snapMediaErr = await svc.handleToolCall('app_meeting_snapshot', {
        projectPath: projectDir,
        meetingId: session.id,
      });
      return snapMediaErr.structuredContent.backgroundAgentJob?.status === 'stopped';
    });
    assert.equal(gotMediaErr, true);
    assert.match(snapMediaErr.structuredContent.backgroundAgentJob.error, /24 MB/);
    assert.match(snapMediaErr.structuredContent.backgroundAgentJob.error, /Local Whisper|ffmpeg/);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});
