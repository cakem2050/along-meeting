import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  MEETING_TEMPLATES,
  detectWhisperBinary,
  detectWhisperModel,
  loadMeetingConfig,
  resolveEffectiveGeminiKey,
} from './meeting-config.mjs';
import {
  formatTimestamp,
  getMeeting,
  saveTranscript,
  updateMeetingMeta,
} from './meeting-store.mjs';

const BLANK_HALLUCINATION_RE =
  /^(\[BLANK_AUDIO\]|\(music\)|\[music\]|\[silence\]|\(silence\)|\[inaudible\]|\.\.\.|thank you\.?)$/i;

export class TranscriptionCancelledError extends Error {
  constructor(message = 'Transcription cancelled by user') {
    super(message);
    this.name = 'TranscriptionCancelledError';
    this.code = 'TRANSCRIPTION_CANCELLED';
  }
}

function isCancelledError(err) {
  return Boolean(
    err &&
      (err instanceof TranscriptionCancelledError ||
        err.code === 'TRANSCRIPTION_CANCELLED' ||
        err.name === 'AbortError')
  );
}

function terminateChildProcess(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return null;
  try {
    proc.kill(process.platform === 'win32' ? undefined : 'SIGTERM');
  } catch {
    // ignore already-exited process
  }
  const killTimer = setTimeout(() => {
    if (proc.exitCode === null && proc.signalCode === null) {
      try {
        proc.kill(process.platform === 'win32' ? undefined : 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }, 1500);
  if (typeof killTimer.unref === 'function') {
    killTimer.unref();
  }
  return killTimer;
}

export function parseWhisperJsonFile(jsonPath, { speakerKey = 'Speaker', offsetSec = 0 } = {}) {
  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
  const entries = Array.isArray(raw.transcription) ? raw.transcription : [];
  const segments = [];

  for (const item of entries) {
    const text = String(item.text || '').trim();
    if (!text || BLANK_HALLUCINATION_RE.test(text)) continue;

    let startSec = offsetSec;
    let endSec = offsetSec;
    if (item.offsets && Number.isFinite(item.offsets.from)) {
      startSec = offsetSec + Number(item.offsets.from) / 1000;
      endSec = offsetSec + Number(item.offsets.to || item.offsets.from) / 1000;
    } else if (item.timestamps?.from) {
      startSec = offsetSec + parseTimestampToSec(item.timestamps.from);
      endSec = offsetSec + parseTimestampToSec(item.timestamps.to || item.timestamps.from);
    }

    segments.push({
      startSec: Math.round(startSec * 10) / 10,
      endSec: Math.round(Math.max(startSec, endSec) * 10) / 10,
      speakerKey,
      text,
    });
  }
  return segments;
}

function parseTimestampToSec(ts) {
  const clean = String(ts || '').trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(clean) || 0;
}

export function runWhisperCli({ whisperBin, modelPath, wavPath, language, outPrefix, signal, onSpawn }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TranscriptionCancelledError());
      return;
    }

    const args = [
      '-m',
      modelPath,
      '-f',
      wavPath,
      '-l',
      language && language !== 'auto' ? language : 'auto',
      '-oj',
      '-of',
      outPrefix,
      '--no-prints',
    ];
    const proc = spawn(whisperBin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    if (typeof onSpawn === 'function') {
      onSpawn(proc);
    }

    let stderr = '';
    let killTimer = null;
    let settled = false;

    const cleanup = () => {
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) {
        reject(err);
      } else {
        resolve(value);
      }
    };

    const onAbort = () => {
      killTimer = terminateChildProcess(proc);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stderr.on('data', (d) => {
      stderr += d.toString('utf-8');
    });
    proc.on('error', (err) => {
      if (signal?.aborted) {
        finish(new TranscriptionCancelledError());
        return;
      }
      finish(err);
    });
    proc.on('exit', () => {
      if (signal?.aborted) {
        finish(new TranscriptionCancelledError());
      }
    });
    proc.on('close', (code) => {
      if (signal?.aborted) {
        finish(new TranscriptionCancelledError());
        return;
      }
      const jsonFile = `${outPrefix}.json`;
      if (code !== 0 || !fs.existsSync(jsonFile)) {
        finish(new Error(`whisper-cli failed (code ${code}): ${stderr.trim() || 'no JSON output produced'}`));
        return;
      }
      finish(null, jsonFile);
    });
  });
}

export async function transcribeChunkWithGemini({
  apiKey,
  model,
  filePath,
  language,
  offsetSec,
  signal,
  fetchImpl = fetch,
}) {
  if (signal?.aborted) {
    throw new TranscriptionCancelledError();
  }
  const ext = path.extname(filePath).toLowerCase();
  const mimeMap = {
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.webm': 'audio/webm',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
  };
  const mimeType = mimeMap[ext] || 'audio/mp4';
  const stat = fs.statSync(filePath);
  if (stat.size > 19 * 1024 * 1024) {
    throw new Error(
      `Chunk ${path.basename(filePath)} (${Math.round(stat.size / 1024 / 1024)} MB) exceeds 19 MB inline Gemini limit. Use smaller chunkSeconds or Local Whisper.`
    );
  }
  const b64 = fs.readFileSync(filePath).toString('base64');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    'Transcribe this meeting audio accurately.',
    `Primary language hint: ${language || 'th'} (preserve English technical terms accurately when spoken alongside Thai).`,
    'Identify speakers consistently (e.g. "Speaker 1", "Speaker 2").',
    'Return ONLY valid JSON matching this schema:',
    '{"segments":[{"startSec":0,"endSec":12.5,"speakerKey":"Speaker 1","text":"..."}]}',
    'Do not wrap in markdown code fences.',
  ].join('\n');

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: b64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });
  } catch (err) {
    if (signal?.aborted || isCancelledError(err)) {
      throw new TranscriptionCancelledError();
    }
    throw err;
  }

  if (signal?.aborted) {
    throw new TranscriptionCancelledError();
  }

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errBody.slice(0, 300)}`);
  }
  const data = await res.json();
  if (signal?.aborted) {
    throw new TranscriptionCancelledError();
  }
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned);
  const segs = Array.isArray(parsed.segments) ? parsed.segments : [];
  return segs
    .filter((s) => s && String(s.text || '').trim())
    .map((s) => ({
      startSec: Math.round((offsetSec + (Number(s.startSec) || 0)) * 10) / 10,
      endSec: Math.round((offsetSec + (Number(s.endSec) || Number(s.startSec) || 0)) * 10) / 10,
      speakerKey: String(s.speakerKey || 'Speaker 1').trim() || 'Speaker 1',
      text: String(s.text).trim(),
    }));
}

export async function summarizeDeltaWithGemini({
  apiKey,
  model = 'gemini-2.5-flash',
  meeting,
  templateId,
  deltaSegments = [],
  recentContextSegments = [],
  existingSummaryMarkdown = '',
  fullTranscriptMarkdown = '',
  stage = 'live_draft',
  signal,
  fetchImpl = fetch,
}) {
  if (signal?.aborted) {
    throw new TranscriptionCancelledError();
  }
  const tpl = MEETING_TEMPLATES.find((t) => t.id === (templateId || meeting?.template)) || MEETING_TEMPLATES[0];
  const speakers = meeting?.speakers || {};
  const deltaLines = (Array.isArray(deltaSegments) ? deltaSegments : [])
    .map((s) => {
      const label = speakers[s.speakerKey] || s.speakerKey || 'Speaker';
      return `- [${formatTimestamp(s.startSec || 0)} – ${formatTimestamp(s.endSec || s.startSec || 0)}] ${label}: ${String(s.text || '').trim()}`;
    })
    .filter(Boolean)
    .join('\n');
  const recentLines = (Array.isArray(recentContextSegments) ? recentContextSegments : [])
    .slice(-3)
    .map((s) => {
      const label = speakers[s.speakerKey] || s.speakerKey || 'Speaker';
      return `- [${formatTimestamp(s.startSec || 0)}] ${label}: ${String(s.text || '').trim()}`;
    })
    .filter(Boolean)
    .join('\n');

  const bookmarksBlock =
    Array.isArray(meeting?.bookmarks) && meeting.bookmarks.length > 0
      ? meeting.bookmarks
          .map((b) =>
            b.sessionIndex
              ? `- [รอบ ${b.sessionIndex} · ${b.timestamp}] (${b.tag}) ${b.text}`
              : `- [${b.timestamp}] (${b.tag}) ${b.text}`
          )
          .join('\n')
      : '(ไม่มี Bookmark)';

  const isFinal = stage === 'final';
  const prompt = isFinal
    ? [
        `คุณเป็นผู้ช่วยสรุปรายงานการประชุมภาษาไทย (คงศัพท์เทคนิคอังกฤษ) ตาม Template "${tpl.id}" (${tpl.description})`,
        `ชื่อการประชุม: ${meeting?.title || 'Untitled Meeting'}`,
        'เรียบเรียงสรุปการประชุมฉบับสมบูรณ์ (Final MOM) จากบทสนทนาทั้งหมดด้านล่าง ให้กระชับ ชัดเจน ไม่เดาเจ้าของงาน/กำหนดส่งที่ไม่ได้พูด (ใส่ TBD หากไม่ระบุ)',
        '',
        '### Bookmarks ที่จดระหว่างประชุม:',
        bookmarksBlock,
        '',
        '### บทสนทนาทั้งหมด (transcript.md):',
        fullTranscriptMarkdown || deltaLines || '(ไม่มีข้อความ)',
        '',
        'Return ONLY valid JSON matching this schema (no markdown fences):',
        '{"markdown":"# สรุปการประชุม: ...","decisions":["..."],"actionItems":[{"title":"...","owner":"TBD","dueDate":"TBD","priority":"P2","timestamp":"MM:SS"}]}',
      ].join('\n')
    : [
        `คุณเป็นผู้ช่วยสรุปประชุมสดแบบ Incremental (Live Draft) ภาษาไทย (คงศัพท์เทคนิคอังกฤษ) ตามโครงสร้าง Template "${tpl.id}" (${tpl.description})`,
        `ชื่อการประชุม: ${meeting?.title || 'Untitled Meeting'}`,
        'ผสาน (Delta Merge) เฉพาะประเด็นใหม่ มติใหม่ Action Items ใหม่ หรือแก้ไขมติเดิมหากที่ประชุมเปลี่ยนใจ โดยคงรายละเอียดเดิมที่ยังถูกต้องไว้ครบถ้วน ห้ามแต่งเติมสิ่งที่ไม่ได้พูด',
        '',
        '### สรุปฉบับร่างล่าสุดก่อนหน้า:',
        existingSummaryMarkdown && existingSummaryMarkdown.trim()
          ? existingSummaryMarkdown.trim()
          : '(ยังไม่มีสรุปก่อนหน้า — สร้างโครงสรุปตาม Template นี้เลย)',
        '',
        '### Bookmarks ล่าสุดที่จดระหว่างประชุม:',
        bookmarksBlock,
        ...(recentLines
          ? ['', '### บริบท 3 ประโยคท้ายจากช่วงก่อนหน้า (ใช้ต่อประโยคที่อาจโดนตัดกลางคัน):', recentLines]
          : []),
        '',
        '### บทสนทนาใหม่ที่เพิ่งเพิ่มเข้ามา:',
        deltaLines || '(ไม่มีข้อความใหม่)',
        '',
        'Return ONLY valid JSON matching this schema (no markdown fences):',
        '{"markdown":"# สรุปการประชุม: ...","decisions":["..."],"actionItems":[{"title":"...","owner":"TBD","dueDate":"TBD","priority":"P2","timestamp":"MM:SS"}]}',
      ].join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });
  } catch (err) {
    if (signal?.aborted || isCancelledError(err)) {
      throw new TranscriptionCancelledError();
    }
    throw err;
  }

  if (signal?.aborted) {
    throw new TranscriptionCancelledError();
  }
  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gemini Summary API error (${res.status}): ${errBody.slice(0, 300)}`);
  }
  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned);
  const markdown = String(parsed?.markdown || '').trim();
  if (!markdown) {
    throw new Error('Gemini Summary API returned empty markdown');
  }
  return {
    markdown,
    decisions: Array.isArray(parsed?.decisions)
      ? parsed.decisions.map((d) => String(d || '').trim()).filter(Boolean)
      : [],
    actionItems: Array.isArray(parsed?.actionItems)
      ? parsed.actionItems
          .filter((a) => a && String(a.title || '').trim())
          .map((a) => ({
            title: String(a.title).trim(),
            owner: String(a.owner || 'TBD').trim() || 'TBD',
            dueDate: String(a.dueDate || 'TBD').trim() || 'TBD',
            priority: String(a.priority || 'P2').trim() || 'P2',
            ...(a.timestamp ? { timestamp: String(a.timestamp).trim() } : {}),
          }))
      : [],
  };
}

function formatChunkTimeWindow(entry) {
  const start = Number(entry?.startSec);
  const end = Number(entry?.endSec);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '';
  return `, ช่วงเวลา ${formatTimestamp(start)}–${formatTimestamp(end)}`;
}

const MAX_INLINE_SUMMARY_CHARS = 12_000;

function formatRecentTranscriptContext(meeting, excludeSegments = [], maxLines = 3) {
  const segs = Array.isArray(meeting?.transcriptSegments) ? meeting.transcriptSegments : [];
  if (segs.length === 0) return '';
  const excludeKeys = new Set(
    (Array.isArray(excludeSegments) ? excludeSegments : []).map(
      (s) => `${Number(s?.startSec) || 0}|${String(s?.text || '').trim()}`
    )
  );
  const filtered =
    excludeKeys.size > 0
      ? segs.filter((s) => !excludeKeys.has(`${Number(s?.startSec) || 0}|${String(s?.text || '').trim()}`))
      : segs;
  const slice = filtered.slice(-maxLines);
  if (slice.length === 0) return '';
  const speakers = meeting?.speakers || {};
  return slice
    .map((s) => {
      const label = speakers[s.speakerKey] || s.speakerKey || 'Speaker';
      return `- [${formatTimestamp(s.startSec || 0)}] ${label}: ${String(s.text || '').trim()}`;
    })
    .filter(Boolean)
    .join('\n');
}

function getInlineSummaryText(meeting) {
  const raw = String(meeting?.summaryMarkdown || '').trim();
  if (!raw) return { text: '', truncated: false };
  if (raw.length <= MAX_INLINE_SUMMARY_CHARS) {
    return { text: raw, truncated: false };
  }
  return {
    text: raw.slice(0, MAX_INLINE_SUMMARY_CHARS),
    truncated: true,
  };
}

export function buildAgentLiveAudioDeltaPrompt({
  meeting,
  entries = [],
  templateId,
  append = false,
  completedChunkIndices = [],
  excludeMic = false,
}) {
  const tpl = MEETING_TEMPLATES.find((t) => t.id === (templateId || meeting.template)) || MEETING_TEMPLATES[0];
  const projectPath = meeting.meetingDir ? path.resolve(meeting.meetingDir, '..', '..', '..') : '';
  const projectArg = projectPath ? `projectPath: \`${projectPath}\`, ` : '';
  const summaryFilePath =
    meeting.summaryPath ||
    (meeting.meetingDir ? path.join(meeting.meetingDir, 'summary.md') : `docs/meetings/${meeting.id}/summary.md`);
  const primarySessionIndex = entries[0]?.sessionIndex || 1;
  const speakerEntries = Object.entries(meeting.speakers || {})
    .map(([k, v]) => `- \`${k}\` = ${v}`)
    .join('\n');
  const bookmarksBlock =
    Array.isArray(meeting.bookmarks) && meeting.bookmarks.length > 0
      ? meeting.bookmarks
          .map((b) =>
            b.sessionIndex
              ? `- [รอบ ${b.sessionIndex} · ${b.timestamp}] (${b.tag}) ${b.text}`
              : `- [${b.timestamp}] (${b.tag}) ${b.text}`
          )
          .join('\n')
      : '(ไม่มี Bookmark)';
  const recentContext = formatRecentTranscriptContext(meeting, [], 3);
  const inlineSummary = getInlineSummaryText(meeting);
  const hasInlineSummary = Boolean(inlineSummary.text);

  const saveTxArgs = [
    `${projectArg}meetingId: \`${meeting.id}\``,
    'engine: `antigravity_native`',
    `append: \`${append ? 'true' : 'false'}\``,
    ...(append ? ['preserveExisting: `true`'] : []),
    `sessionIndex: \`${primarySessionIndex}\``,
    `chunkIndices: \`${JSON.stringify(completedChunkIndices)}\``,
  ].join(', ');

  return [
    `โหมดสรุปสดระหว่างอัด (Live Incremental — Fast) สำหรับการประชุม "${meeting.title}"`,
    '',
    `- **Project Path:** \`${projectPath}\``,
    `- **Meeting ID:** \`${meeting.id}\``,
    `- **Template:** \`${tpl.id}\` — ${tpl.label}`,
    `- **Language Hint:** \`${meeting.language || 'th'}\``,
    '',
    '### ไฟล์เสียงช่วงใหม่ที่ต้องอ่านด้วย `read_file` ตามลำดับ:',
    ...(excludeMic ? ['- **หมายเหตุ:** โหมดไม่รวมเสียงไมค์ — ใช้เฉพาะไฟล์เสียงระบบ (System Audio)'] : []),
    ...(entries.length > 0
      ? entries.map((c, idx) => {
          const timeLabel = formatChunkTimeWindow(c);
          return `${idx + 1}. \`${c.path}\` (รอบที่ ${c.sessionIndex}, chunk #${c.chunkIndex}${timeLabel})`;
        })
      : ['(ไม่พบไฟล์เสียง)']),
    ...(recentContext
      ? [
          '',
          '### บริบท 3 ประโยคท้ายจากช่วงก่อนหน้า (ใช้ต่อประโยคที่อาจโดนตัดกลางคัน — ไม่ต้องบันทึกซ้ำ):',
          recentContext,
        ]
      : []),
    '',
    '### Speaker Mapping (ใช้ชื่อผู้พูดให้ต่อเนื่องกับรอบก่อนหน้า):',
    speakerEntries || '- Me = Me (Mic)\n- Participant = Participant(s)',
    '',
    '### Bookmarks สดที่จดระหว่างประชุม:',
    bookmarksBlock,
    ...(hasInlineSummary
      ? [
          '',
          `### สรุปฉบับร่างล่าสุดก่อนหน้า (แนบมาให้แล้ว — ไม่ต้องเสียเวลาเรียก \`read_file\` อ่าน \`${summaryFilePath}\`${inlineSummary.truncated ? ' ยกเว้นต้องการดูส่วนท้ายที่ถูกตัด' : ''}):`,
          '```markdown',
          inlineSummary.text,
          '```',
        ]
      : []),
    '',
    '### สิ่งที่ต้องทำ (ทำเร็วที่สุดใน 2 tool calls เพราะยังอัดเสียงอยู่):',
    `1. ใช้ \`read_file\` ฟังเฉพาะไฟล์เสียงช่วงใหม่ด้านบน แล้วบันทึกต่อท้ายบทสนทนาด้วย MCP tool \`meeting_save_transcript\` (${saveTxArgs})`,
    hasInlineSummary
      ? `2. ผสาน (Delta Merge) เฉพาะประเด็นใหม่ มติใหม่ Action Items ใหม่ หรือปรับแก้หากที่ประชุมเปลี่ยนใจลงในสรุปฉบับร่างด้านบน (คงข้อมูลเดิมที่ยังถูกต้องไว้ ห้ามอ่านไฟล์เสียงเก่าหรือ summary.md ซ้ำ) แล้วบันทึกผ่าน MCP tool \`meeting_save_summary\` (${projectArg}meetingId: \`${meeting.id}\`, template: \`${tpl.id}\`, stage: \`live_draft\`, พร้อม \`actionItems\` และ \`decisions\`) — **หากช่วงใหม่มีเพียงคำทักทาย/คำตอบรับสั้นๆ ไม่มีประเด็นหรือมติใหม่ สามารถข้ามการเรียก \`meeting_save_summary\` ในรอบนี้ได้เลย**`
      : `2. สร้างสรุปฉบับร่าง (Live Draft) ตามโครงสร้าง Template \`${tpl.id}\` (ภาษาไทย คงศัพท์เทคนิคอังกฤษ) และบันทึกผ่าน MCP tool \`meeting_save_summary\` (${projectArg}meetingId: \`${meeting.id}\`, template: \`${tpl.id}\`, stage: \`live_draft\`, พร้อม \`actionItems\` และ \`decisions\`)`,
  ].join('\n');
}

export function buildAgentLiveTextDeltaPrompt({
  meeting,
  deltaSegments = [],
  recentContextSegments = [],
  templateId,
}) {
  const tpl = MEETING_TEMPLATES.find((t) => t.id === (templateId || meeting.template)) || MEETING_TEMPLATES[0];
  const projectPath = meeting.meetingDir ? path.resolve(meeting.meetingDir, '..', '..', '..') : '';
  const projectArg = projectPath ? `projectPath: \`${projectPath}\`, ` : '';
  const summaryFilePath =
    meeting.summaryPath ||
    (meeting.meetingDir ? path.join(meeting.meetingDir, 'summary.md') : `docs/meetings/${meeting.id}/summary.md`);
  const speakers = meeting.speakers || {};
  const deltaLines = (Array.isArray(deltaSegments) ? deltaSegments : [])
    .map((s) => {
      const label = speakers[s.speakerKey] || s.speakerKey || 'Speaker';
      return `- **[${formatTimestamp(s.startSec || 0)} – ${formatTimestamp(s.endSec || s.startSec || 0)}] ${label}:** ${String(s.text || '').trim()}`;
    })
    .filter(Boolean)
    .join('\n');
  const recentLines =
    Array.isArray(recentContextSegments) && recentContextSegments.length > 0
      ? recentContextSegments
          .slice(-3)
          .map((s) => {
            const label = speakers[s.speakerKey] || s.speakerKey || 'Speaker';
            return `- [${formatTimestamp(s.startSec || 0)}] ${label}: ${String(s.text || '').trim()}`;
          })
          .filter(Boolean)
          .join('\n')
      : formatRecentTranscriptContext(meeting, deltaSegments, 3);
  const bookmarksBlock =
    Array.isArray(meeting.bookmarks) && meeting.bookmarks.length > 0
      ? meeting.bookmarks
          .map((b) =>
            b.sessionIndex
              ? `- [รอบ ${b.sessionIndex} · ${b.timestamp}] (${b.tag}) ${b.text}`
              : `- [${b.timestamp}] (${b.tag}) ${b.text}`
          )
          .join('\n')
      : '(ไม่มี Bookmark)';
  const inlineSummary = getInlineSummaryText(meeting);
  const hasInlineSummary = Boolean(inlineSummary.text);

  return [
    `อัปเดตสรุปสดระหว่างอัด (Live Incremental Delta — Text Only, 1 Tool Call) สำหรับการประชุม "${meeting.title}"`,
    '',
    `- **Project Path:** \`${projectPath}\``,
    `- **Meeting ID:** \`${meeting.id}\``,
    `- **Template:** \`${tpl.id}\` — ${tpl.label}`,
    '',
    '### Bookmarks สดที่จดระหว่างประชุม:',
    bookmarksBlock,
    ...(hasInlineSummary
      ? [
          '',
          `### สรุปฉบับร่างล่าสุดก่อนหน้า (แนบมาให้แล้ว — ไม่ต้องเรียก \`read_file\` อ่าน \`${summaryFilePath}\`):`,
          '```markdown',
          inlineSummary.text,
          '```',
        ]
      : []),
    ...(recentLines
      ? ['', '### บริบท 3 ประโยคท้ายจากช่วงก่อนหน้า (ใช้ต่อประโยคที่อาจโดนตัดกลางคัน):', recentLines]
      : []),
    '',
    '### บทสนทนาช่วงใหม่ที่เพิ่งถอดเสียงได้ (ไม่ต้องอ่านไฟล์เสียง):',
    deltaLines || '(ไม่มีบทสนทนาใหม่)',
    '',
    '### สิ่งที่ต้องทำ (เรียก MCP tool เดียวจบ):',
    hasInlineSummary
      ? `1. ผสาน (Delta Merge) เฉพาะประเด็นใหม่ มติใหม่ Action Items ใหม่ และ Bookmarks ลงในสรุปฉบับร่างด้านบนตามโครงสร้าง Template \`${tpl.id}\` โดยคงข้อมูลเดิมที่ยังถูกต้องไว้ แล้วบันทึกทันทีด้วย MCP tool \`meeting_save_summary\` (${projectArg}meetingId: \`${meeting.id}\`, template: \`${tpl.id}\`, stage: \`live_draft\`, พร้อม \`actionItems\` และ \`decisions\`)`
      : `1. สร้างสรุปฉบับร่าง (Live Draft) ตามโครงสร้าง Template \`${tpl.id}\` จากบทสนทนาช่วงใหม่ด้านบน (ภาษาไทย คงศัพท์เทคนิคอังกฤษ) แล้วบันทึกทันทีด้วย MCP tool \`meeting_save_summary\` (${projectArg}meetingId: \`${meeting.id}\`, template: \`${tpl.id}\`, stage: \`live_draft\`, พร้อม \`actionItems\` และ \`decisions\`)`,
  ].join('\n');
}

export function buildAgentBatchTranscriptPrompt({
  meeting,
  entries = [],
  batchIndex = 1,
  totalBatches = 1,
  append = false,
  preserveExisting = false,
  completedChunkIndices = [],
  excludeMic = false,
  customInstructions = '',
}) {
  const projectPath = meeting.meetingDir ? path.resolve(meeting.meetingDir, '..', '..', '..') : '';
  const projectArg = projectPath ? `projectPath: \`${projectPath}\`, ` : '';
  const primarySessionIndex = entries[0]?.sessionIndex || 1;
  const speakerEntries = Object.entries(meeting.speakers || {})
    .map(([k, v]) => `- \`${k}\` = ${v}`)
    .join('\n');

  const saveArgs = [
    `${projectArg}meetingId: \`${meeting.id}\``,
    'engine: `antigravity_native`',
    `append: \`${append ? 'true' : 'false'}\``,
    ...(append && preserveExisting ? ['preserveExisting: `true`'] : []),
    `sessionIndex: \`${primarySessionIndex}\``,
    `chunkIndices: \`${JSON.stringify(completedChunkIndices)}\``,
  ].join(', ');

  return [
    `ถอดเสียงประชุม "${meeting.title}" เฉพาะรอบที่ ${batchIndex}/${totalBatches} (โหมด Antigravity Native — แบ่งชุดไฟล์เสียงอัตโนมัติ)`,
    '',
    `- **Project Path:** \`${projectPath}\``,
    `- **Meeting ID:** \`${meeting.id}\``,
    `- **Language Hint:** \`${meeting.language || 'th'}\``,
    `- **Batch:** ${batchIndex}/${totalBatches} (อย่าเพิ่งสรุปประชุมในรอบนี้ — ให้ถอดเสียงและบันทึก Transcript เท่านั้น)`,
    '',
    '### ไฟล์เสียงเฉพาะรอบนี้ที่ต้องอ่านด้วย `read_file` ตามลำดับ:',
    ...(excludeMic ? ['- **หมายเหตุ:** โหมดไม่รวมเสียงไมค์ — ใช้เฉพาะไฟล์เสียงระบบ (System Audio) เท่านั้น'] : []),
    ...(entries.length > 0
      ? entries.map((c, idx) => {
          const partLabel = c.partCount > 1 ? `, ส่วนที่ ${c.partIndex}/${c.partCount}` : '';
          const timeLabel = formatChunkTimeWindow(c);
          return `${idx + 1}. \`${c.path}\` (รอบที่ ${c.sessionIndex}, chunk #${c.chunkIndex}${partLabel}${timeLabel})`;
        })
      : ['(ไม่พบไฟล์เสียง)']),
    '',
    '### Speaker Mapping:',
    speakerEntries || '- Me = Me (Mic)\n- Participant = Participant(s)',
    customInstructions ? `\n### คำสั่งเพิ่มเติม:\n${customInstructions}` : '',
    '',
    '### สิ่งที่ต้องทำ (รอบนี้ทำเฉพาะข้อ 1–2 เท่านั้น):',
    '1. ใช้ `read_file` ฟังเฉพาะไฟล์เสียงในรายการด้านบนทีละไฟล์ตามลำดับ ถอดความพูดเป็นภาษาไทยที่แม่นยำ (คงศัพท์เทคนิคภาษาอังกฤษ) พร้อมระบุ `startSec`/`endSec` (หน่วยวินาทีจากต้นรอบประชุม ตามช่วงเวลาของแต่ละไฟล์) และ `speakerKey` / `sessionIndex` / `chunkIndex` ให้ครบถ้วน',
    `2. บันทึกผลถอดเสียงของรอบนี้ด้วย MCP tool \`meeting_save_transcript\` (${saveArgs})`,
    '3. **ห้ามเรียก `meeting_save_summary` ในรอบนี้** — ระบบจะรันรอบถัดไปและสรุปรวมจาก `transcript.md` ให้อัตโนมัติหลังถอดเสียงครบทุกชุด',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

export function buildAgentSummaryPrompt({
  meeting,
  templateId,
  mode = 'from_transcript',
  customInstructions = '',
  targetChunks = null,
  overrideEntries = null,
  incremental = false,
  excludeMic = false,
}) {
  const tpl = MEETING_TEMPLATES.find((t) => t.id === (templateId || meeting.template)) || MEETING_TEMPLATES[0];
  const relDir = `docs/meetings/${meeting.id}`;
  const projectPath = meeting.meetingDir ? path.resolve(meeting.meetingDir, '..', '..', '..') : '';
  const transcriptFilePath =
    meeting.transcriptPath ||
    (meeting.meetingDir ? path.join(meeting.meetingDir, 'transcript.md') : `${relDir}/transcript.md`);
  const summaryFilePath =
    meeting.summaryPath ||
    (meeting.meetingDir ? path.join(meeting.meetingDir, 'summary.md') : `${relDir}/summary.md`);
  const chunksToUse = Array.isArray(targetChunks) && targetChunks.length > 0 ? targetChunks : (meeting.chunks || []);
  const chunkFiles =
    Array.isArray(overrideEntries) && overrideEntries.length > 0
      ? overrideEntries.map((entry) => ({
          chunkIndex: entry.chunkIndex,
          sessionIndex: entry.sessionIndex || 1,
          partIndex: entry.partIndex || 1,
          partCount: entry.partCount || 1,
          startSec: entry.startSec,
          endSec: entry.endSec,
          path: entry.path,
        }))
      : chunksToUse
          .map((c) => ({
            chunkIndex: c.chunkIndex,
            sessionIndex: c.sessionIndex || 1,
            startSec: c.startSec,
            endSec: c.endSec,
            file: excludeMic
              ? c.systemFile || c.importFile || (!c.micFile ? c.mixFile : null)
              : c.mixFile || c.importFile || c.micFile || c.systemFile,
          }))
          .filter((entry) => Boolean(entry.file))
          .map((entry) => ({
            ...entry,
            path: meeting.audioDir
              ? path.join(meeting.audioDir, entry.file)
              : `${relDir}/audio/${entry.file}`,
          }));

  const bookmarksBlock =
    Array.isArray(meeting.bookmarks) && meeting.bookmarks.length > 0
      ? meeting.bookmarks
          .map((b) =>
            b.sessionIndex
              ? `- [รอบ ${b.sessionIndex} · ${b.timestamp}] (${b.tag}) ${b.text}`
              : `- [${b.timestamp}] (${b.tag}) ${b.text}`
          )
          .join('\n')
      : '(ไม่มี Bookmark ที่จดระหว่างประชุม)';

  const speakerEntries = Object.entries(meeting.speakers || {})
    .map(([k, v]) => `- \`${k}\` = ${v}`)
    .join('\n');

  if (mode === 'antigravity_native') {
    const chunkIndices = [...new Set(chunkFiles.map((c) => c.chunkIndex))];
    const primarySessionIndex = chunkFiles[0]?.sessionIndex || 1;
    const projectArg = projectPath ? `projectPath: \`${projectPath}\`, ` : '';
    const transcriptStep = incremental
      ? `1. ใช้ \`read_file\` ฟังเฉพาะไฟล์เสียงรอบใหม่ด้านบน แล้วบันทึกต่อท้ายบทสนทนาเดิมด้วย MCP tool \`meeting_save_transcript\` (${projectArg}meetingId: \`${meeting.id}\`, engine: \`antigravity_native\`, append: \`true\`, sessionIndex: \`${primarySessionIndex}\`, chunkIndices: \`${JSON.stringify(chunkIndices)}\`)`
      : `1. ใช้ \`read_file\` ฟังไฟล์เสียงทีละส่วน แล้วบันทึกรายงานถอดเสียงด้วย MCP tool \`meeting_save_transcript\` (${projectArg}meetingId: \`${meeting.id}\`, engine: \`antigravity_native\`, chunkIndices: \`${JSON.stringify(chunkIndices)}\`)`;
    const summaryStep = incremental
      ? `2. อ่าน \`${transcriptFilePath}\` (ซึ่งรวมบทสนทนาทุกรอบแล้ว) แล้วอัปเดตสรุปประชุมรวมทุกรอบตาม Template \`${tpl.id}\` ให้ครบถ้วน บันทึกด้วย MCP tool \`meeting_save_summary\` (${projectArg}meetingId: \`${meeting.id}\`, template: \`${tpl.id}\`) พร้อมส่ง array \`actionItems\` และ \`decisions\` กลับมาด้วย`
      : `2. สรุปประชุมตาม Template \`${tpl.id}\` ให้ครบถ้วน (ภาษาไทย คงศัพท์เทคนิคอังกฤษ) แล้วบันทึกด้วย MCP tool \`meeting_save_summary\` (${projectArg}meetingId: \`${meeting.id}\`, template: \`${tpl.id}\`) พร้อมส่ง array \`actionItems\` และ \`decisions\` กลับมาด้วย`;

    return [
      incremental
        ? `ใช้สกิล \`meeting-notes\` เพื่อถอดเสียงรอบใหม่เพิ่มเติมและอัปเดตสรุปประชุม "${meeting.title}" (โหมด Antigravity Native — Incremental)`
        : `ใช้สกิล \`meeting-notes\` เพื่อถอดเสียงและสรุปประชุม "${meeting.title}" (โหมด Antigravity Native — Zero-Config)`,
      '',
      `- **Project Path:** \`${projectPath}\``,
      `- **Meeting ID:** \`${meeting.id}\``,
      `- **Template:** \`${tpl.id}\` — ${tpl.label}`,
      `- **Language Hint:** \`${meeting.language || 'th'}\``,
      '',
      incremental
        ? '### ไฟล์เสียงรอบใหม่ที่ต้องอ่านด้วย `read_file` ตามลำดับ:'
        : '### ไฟล์เสียงที่ต้องอ่านด้วย `read_file` ตามลำดับ:',
      ...(excludeMic ? ['- **หมายเหตุ:** โหมดไม่รวมเสียงไมค์ — ใช้เฉพาะไฟล์เสียงระบบ (System Audio) เท่านั้น'] : []),
      ...(chunkFiles.length > 0
        ? chunkFiles.map((c, idx) => {
            const partLabel = c.partCount > 1 ? `, ส่วนที่ ${c.partIndex}/${c.partCount}` : '';
            const timeLabel = formatChunkTimeWindow(c);
            return `${idx + 1}. \`${c.path}\` (รอบที่ ${c.sessionIndex}, chunk #${c.chunkIndex}${partLabel}${timeLabel})`;
          })
        : ['(ไม่พบไฟล์เสียง)']),
      '',
      '### Speaker Mapping:',
      speakerEntries || '- Me = Me (Mic)\n- Participant = Participant(s)',
      '',
      '### Bookmarks ที่จดระหว่างประชุม (ต้องไฮไลต์ในผลสรุปด้วย):',
      bookmarksBlock,
      customInstructions ? `\n### คำสั่งเพิ่มเติม:\n${customInstructions}` : '',
      '',
      '### สิ่งที่ต้องทำ:',
      transcriptStep,
      summaryStep,
    ]
      .filter((line) => line !== undefined)
      .join('\n');
  }

  const isMultiRound = (meeting.sessions?.length || 0) > 1;
  const projectArg = projectPath ? `projectPath: \`${projectPath}\`, ` : '';
  return [
    meeting.hasSummary
      ? `ใช้สกิล \`meeting-notes\` เพื่ออัปเดตสรุปประชุม "${meeting.title}" ให้ครอบคลุมบทสนทนาทุกรอบล่าสุดจาก Transcript`
      : `ใช้สกิล \`meeting-notes\` เพื่อสรุปประชุม "${meeting.title}" จาก Transcript ที่ถอดเสียงแล้ว`,
    '',
    `- **Project Path:** \`${projectPath}\``,
    `- **Meeting ID:** \`${meeting.id}\``,
    `- **Transcript File:** \`${transcriptFilePath}\``,
    `- **Template:** \`${tpl.id}\` — ${tpl.label}`,
    ...(isMultiRound ? [`- **Recording Rounds:** ${meeting.sessions.length} รอบ (รวมเนื้อหาทุกรอบเป็นสรุปเดียว)`] : []),
    '',
    '### Bookmarks ที่จดระหว่างประชุม (ต้องไฮไลต์และตรวจให้ครบในผลสรุป):',
    bookmarksBlock,
    customInstructions ? `\n### คำสั่งเพิ่มเติม:\n${customInstructions}` : '',
    '',
    '### สิ่งที่ต้องทำ:',
    `1. อ่าน \`${transcriptFilePath}\` (และตรวจบริบทโปรเจกต์ที่เกี่ยวข้องเท่าที่จำเป็น)`,
    `2. สร้างสรุปประชุมตาม Template \`${tpl.id}\` (${tpl.description}) เป็นภาษาไทยที่กระชับ ชัดเจน คงศัพท์เทคนิคอังกฤษ`,
    `3. บันทึกผลสรุปลง \`${summaryFilePath}\` ผ่าน MCP tool \`meeting_save_summary\` (${projectArg}meetingId: \`${meeting.id}\`, template: \`${tpl.id}\`, พร้อม \`actionItems\` และ \`decisions\`)`,
  ].join('\n');
}

export class TranscribeManager {
  constructor(pluginDataDir, options = {}) {
    this.pluginDataDir = pluginDataDir;
    this.fetchImpl = options.fetchImpl || fetch;
    this.jobs = new Map();
    this.activeControls = new Map();
  }

  getJob(meetingId) {
    return this.jobs.get(meetingId) || null;
  }

  cancelTranscription({ projectPath, meetingId } = {}) {
    if (!meetingId) {
      return { cancelled: false, wasRunning: false, engine: null };
    }
    const control = this.activeControls.get(meetingId);
    const job = this.jobs.get(meetingId);

    if (control) {
      control.cancelled = true;
      this.activeControls.delete(meetingId);
      if (this.jobs.get(meetingId) === control.job) {
        this.jobs.delete(meetingId);
      }
      try {
        control.controller.abort();
      } catch {
        // ignore
      }
      if (control.activeProc) {
        terminateChildProcess(control.activeProc);
      }

      const targetProject = projectPath || control.projectPath;
      const restoreStatus =
        control.prevStatus === 'summarized' || control.prevStatus === 'transcribed'
          ? control.prevStatus
          : 'recorded';
      if (targetProject) {
        try {
          updateMeetingMeta(targetProject, meetingId, {
            status: restoreStatus,
            analysisEngine: control.prevAnalysisEngine ?? null,
            lastError: null,
          });
        } catch {
          // ignore if meeting folder was already deleted
        }
      }

      return {
        cancelled: true,
        wasRunning: true,
        engine: control.job.engine,
      };
    }

    if (job) {
      this.jobs.delete(meetingId);
      return {
        cancelled: true,
        wasRunning: false,
        engine: job.engine,
      };
    }

    // Defensive recovery if metadata remained in 'transcribing' without an active in-memory job
    if (projectPath) {
      try {
        const meeting = getMeeting(projectPath, meetingId, { includeContent: false });
        if (meeting && meeting.status === 'transcribing') {
          const fallbackStatus = meeting.hasSummary
            ? 'summarized'
            : meeting.hasTranscript
              ? 'transcribed'
              : 'recorded';
          updateMeetingMeta(projectPath, meetingId, {
            status: fallbackStatus,
            lastError: null,
          });
          return { cancelled: true, wasRunning: false, engine: meeting.analysisEngine || null };
        }
      } catch {
        // ignore
      }
    }

    return { cancelled: false, wasRunning: false, engine: null };
  }

  async startTranscription({
    projectPath,
    meetingId,
    engine,
    language,
    template,
    forceRetranscribe = false,
    excludeMic = false,
  }) {
    const meeting = getMeeting(projectPath, meetingId, { includeContent: true });
    if (!meeting) throw new Error(`Meeting not found: ${meetingId}`);

    const config = loadMeetingConfig(this.pluginDataDir);
    const chosenEngine = engine || config.defaultEngine || 'antigravity_native';
    const lang = language || meeting.language || config.defaultLanguage || 'th';
    const transcribedSet = new Set(meeting.transcribedChunkIndices || []);
    const incremental = Boolean(!forceRetranscribe && meeting.hasTranscript && meeting.untranscribedChunkCount > 0);
    const targetChunks = incremental
      ? (meeting.chunks || []).filter((c) => !transcribedSet.has(c.chunkIndex))
      : (meeting.chunks || []);

    if (chosenEngine === 'antigravity_native') {
      if (meeting.lastError) {
        updateMeetingMeta(projectPath, meetingId, { lastError: null });
      }
      const prompt = buildAgentSummaryPrompt({
        meeting,
        templateId: template || meeting.template,
        mode: 'antigravity_native',
        targetChunks,
        incremental,
        excludeMic,
      });
      const job = {
        meetingId,
        engine: 'antigravity_native',
        status: 'ready_for_agent',
        percent: 100,
        message: incremental
          ? `พร้อมส่งไฟล์เสียงรอบใหม่ (${targetChunks.length} ไฟล์) ให้ Antigravity Agent วิเคราะห์และอัปเดตสรุป`
          : 'พร้อมส่งไฟล์เสียงให้ Antigravity Agent ฟังและสรุปโดยตรง (Zero-Config)',
        agentPrompt: prompt,
        updatedAt: new Date().toISOString(),
      };
      this.jobs.set(meetingId, job);
      return {
        job,
        meeting,
        nativeMeta: {
          templateId: template || meeting.template,
          incremental,
          excludeMic,
          targetChunkIndices: targetChunks.map((c) => c.chunkIndex),
          customInstructions: '',
        },
      };
    }

    const existing = this.jobs.get(meetingId);
    if (existing && existing.status === 'running') {
      return { job: existing, meeting };
    }

    if (chosenEngine === 'local_whisper') {
      const whisperBin = detectWhisperBinary(config.whisperBinaryPath, this.pluginDataDir);
      const modelPath = detectWhisperModel(this.pluginDataDir, config.whisperModelPath);
      if (!whisperBin) {
        throw new Error(
          'ไม่พบ `whisper-cli` (whisper.cpp) ในเครื่อง — กรุณารัน `npm run setup` (หรือ `brew install whisper-cpp`) หรือสลับไปใช้โหมด Antigravity Native'
        );
      }
      if (!modelPath) {
        throw new Error(
          'ไม่พบไฟล์โมเดล Whisper (`ggml-large-v3-turbo-q5_0.bin`) — กรุณารัน `npm run setup` หรือระบุ Path ใน Settings หรือสลับไปใช้โหมด Antigravity Native'
        );
      }

      const job = {
        meetingId,
        engine: 'local_whisper',
        status: 'running',
        percent: 5,
        currentStep: 0,
        totalSteps: Math.max(1, targetChunks.length),
        message: incremental
          ? 'กำลังเตรียมถอดเสียงรอบใหม่แบบ Local Offline (whisper.cpp)...'
          : 'กำลังเตรียมถอดเสียงแบบ Local Offline (whisper.cpp)...',
        error: null,
        updatedAt: new Date().toISOString(),
      };
      const prevStatus = meeting.status;
      const prevAnalysisEngine = meeting.analysisEngine ?? null;
      const control = {
        controller: new AbortController(),
        job,
        projectPath,
        prevStatus,
        prevAnalysisEngine,
        activeProc: null,
        cancelled: false,
      };
      this.jobs.set(meetingId, job);
      this.activeControls.set(meetingId, control);
      if (prevStatus !== 'summarized') {
        updateMeetingMeta(projectPath, meetingId, {
          status: 'transcribing',
          analysisEngine: 'local_whisper',
          lastError: null,
        });
      } else {
        updateMeetingMeta(projectPath, meetingId, { lastError: null });
      }

      // Run asynchronously so MCP call returns immediately and UI polls progress
      this._runLocalWhisperJob({
        projectPath,
        meeting,
        targetChunks,
        incremental,
        excludeMic,
        prevStatus,
        whisperBin,
        modelPath,
        language: lang,
        job,
        control,
      }).catch(() => {
        // Error recorded inside job
      });

      return { job, meeting: getMeeting(projectPath, meetingId, { includeContent: true }) };
    }

    if (chosenEngine === 'gemini_api') {
      const apiKey = resolveEffectiveGeminiKey(config);
      if (!apiKey) {
        throw new Error(
          'ยังไม่ได้ตั้งค่า GEMINI_API_KEY — กรุณาใส่ใน Settings หรือสลับไปใช้ Local Offline (Whisper) หรือ Antigravity Native'
        );
      }
      const job = {
        meetingId,
        engine: 'gemini_api',
        status: 'running',
        percent: 5,
        currentStep: 0,
        totalSteps: Math.max(1, targetChunks.length),
        message: incremental
          ? 'กำลังถอดเสียงรอบใหม่ผ่าน Gemini API...'
          : 'กำลังถอดเสียงผ่าน Gemini API...',
        error: null,
        updatedAt: new Date().toISOString(),
      };
      const prevStatus = meeting.status;
      const prevAnalysisEngine = meeting.analysisEngine ?? null;
      const control = {
        controller: new AbortController(),
        job,
        projectPath,
        prevStatus,
        prevAnalysisEngine,
        activeProc: null,
        cancelled: false,
      };
      this.jobs.set(meetingId, job);
      this.activeControls.set(meetingId, control);
      if (prevStatus !== 'summarized') {
        updateMeetingMeta(projectPath, meetingId, {
          status: 'transcribing',
          analysisEngine: 'gemini_api',
          lastError: null,
        });
      } else {
        updateMeetingMeta(projectPath, meetingId, { lastError: null });
      }

      this._runGeminiJob({
        projectPath,
        meeting,
        targetChunks,
        incremental,
        excludeMic,
        prevStatus,
        apiKey,
        model: config.geminiModel || 'gemini-2.5-flash',
        language: lang,
        job,
        control,
      }).catch(() => {
        // Error recorded inside job
      });

      return { job, meeting: getMeeting(projectPath, meetingId, { includeContent: true }) };
    }

    throw new Error(`Unsupported transcription engine: ${chosenEngine}`);
  }

  async _runLocalWhisperJob({
    projectPath,
    meeting,
    targetChunks,
    incremental,
    excludeMic = false,
    prevStatus,
    whisperBin,
    modelPath,
    language,
    job,
    control,
  }) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onegeo-whisper-'));
    const isCancelled = () => Boolean(control?.cancelled || control?.controller?.signal?.aborted);
    try {
      const tasks = [];
      const processedChunkIndices = [];
      for (const chunk of targetChunks || []) {
        const offsetSec = Number(chunk.startSec) || 0;
        const sessionIndex = chunk.sessionIndex || 1;
        let addedForChunk = false;
        if (!excludeMic && chunk.micFile && chunk.micExists && chunk.micHasSpeech !== false) {
          tasks.push({
            wavPath: path.join(meeting.audioDir, chunk.micFile),
            speakerKey: 'Me',
            offsetSec,
            sessionIndex,
            chunkIndex: chunk.chunkIndex,
            label: `รอบที่ ${sessionIndex} · Chunk #${chunk.chunkIndex} (Mic)`,
          });
          addedForChunk = true;
        }
        if (chunk.systemFile && chunk.systemExists && chunk.systemHasSpeech !== false) {
          tasks.push({
            wavPath: path.join(meeting.audioDir, chunk.systemFile),
            speakerKey: 'Participant',
            offsetSec,
            sessionIndex,
            chunkIndex: chunk.chunkIndex,
            label: `รอบที่ ${sessionIndex} · Chunk #${chunk.chunkIndex} (System)`,
          });
          addedForChunk = true;
        }
        if (!chunk.micFile && !chunk.systemFile) {
          const wavName = chunk.whisperWavFile || (chunk.importFile?.endsWith('.wav') ? chunk.importFile : null);
          if (wavName && fs.existsSync(path.join(meeting.audioDir, wavName))) {
            tasks.push({
              wavPath: path.join(meeting.audioDir, wavName),
              speakerKey: 'Speaker',
              offsetSec,
              sessionIndex,
              chunkIndex: chunk.chunkIndex,
              label: `รอบที่ ${sessionIndex} · Chunk #${chunk.chunkIndex} (Imported)`,
            });
            addedForChunk = true;
          }
        }
        if (addedForChunk) processedChunkIndices.push(chunk.chunkIndex);
      }

      if (tasks.length === 0) {
        throw new Error(
          excludeMic
            ? 'ไม่พบไฟล์เสียงระบบ (System Audio) ที่มีเสียงพูดสำหรับโหมดไม่รวมเสียงไมค์'
            : 'ไม่พบไฟล์เสียง WAV ที่มีเสียงพูดสำหรับการถอดเสียงด้วย whisper.cpp'
        );
      }

      job.totalSteps = tasks.length;
      const allSegments = [];

      for (let i = 0; i < tasks.length; i += 1) {
        if (isCancelled()) throw new TranscriptionCancelledError();
        const t = tasks[i];
        job.currentStep = i + 1;
        job.percent = Math.min(95, Math.round(((i + 0.2) / tasks.length) * 90) + 5);
        job.message = `กำลังถอดเสียง ${t.label} (${i + 1}/${tasks.length})...`;
        job.updatedAt = new Date().toISOString();

        const outPrefix = path.join(tmpDir, `out-${i}`);
        const jsonFile = await runWhisperCli({
          whisperBin,
          modelPath,
          wavPath: t.wavPath,
          language,
          outPrefix,
          signal: control?.controller?.signal,
          onSpawn: (proc) => {
            if (control) control.activeProc = proc;
          },
        });
        if (control) control.activeProc = null;
        if (isCancelled()) throw new TranscriptionCancelledError();

        const segs = parseWhisperJsonFile(jsonFile, {
          speakerKey: t.speakerKey,
          offsetSec: t.offsetSec,
        }).map((seg) => ({
          ...seg,
          sessionIndex: t.sessionIndex,
          chunkIndex: t.chunkIndex,
        }));
        allSegments.push(...segs);
      }

      if (isCancelled()) throw new TranscriptionCancelledError();

      allSegments.sort((a, b) => (a.sessionIndex - b.sessionIndex) || (a.startSec - b.startSec));
      const updated = saveTranscript(projectPath, meeting.id, {
        engine: 'local_whisper',
        segments: allSegments,
        language,
        append: incremental,
        chunkIndices: processedChunkIndices,
      });

      if (isCancelled()) throw new TranscriptionCancelledError();

      job.status = 'completed';
      job.percent = 100;
      job.message = incremental
        ? `ถอดเสียงรอบใหม่สำเร็จ (+${allSegments.length} ช่วงคำพูด) — พร้อมอัปเดตสรุปประชุม`
        : `ถอดเสียงสำเร็จ (${allSegments.length} ช่วงคำพูด) — พร้อมกดให้ Antigravity Agent สรุปประชุม`;
      job.agentPrompt = buildAgentSummaryPrompt({
        meeting: updated,
        templateId: updated.template,
        mode: 'from_transcript',
      });
      job.updatedAt = new Date().toISOString();
    } catch (err) {
      if (isCancelled() || isCancelledError(err)) {
        if (this.jobs.get(meeting.id) === job) {
          this.jobs.delete(meeting.id);
        }
        return;
      }
      job.status = 'error';
      job.error = err.message;
      job.message = `ถอดเสียงไม่สำเร็จ: ${err.message}`;
      job.updatedAt = new Date().toISOString();
      try {
        updateMeetingMeta(projectPath, meeting.id, {
          status: prevStatus === 'summarized' || prevStatus === 'transcribed' ? prevStatus : 'recorded',
          lastError: err.message,
        });
      } catch {
        // ignore
      }
    } finally {
      if (control) {
        control.activeProc = null;
        if (this.activeControls.get(meeting.id) === control) {
          this.activeControls.delete(meeting.id);
        }
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  async _runGeminiJob({
    projectPath,
    meeting,
    targetChunks,
    incremental,
    excludeMic = false,
    prevStatus,
    apiKey,
    model,
    language,
    job,
    control,
  }) {
    const isCancelled = () => Boolean(control?.cancelled || control?.controller?.signal?.aborted);
    try {
      const resolveGeminiFile = (c) =>
        excludeMic
          ? c.systemFile || c.importFile || (!c.micFile ? c.mixFile : null)
          : c.mixFile || c.importFile || c.micFile || c.systemFile;
      const chunks = (targetChunks || []).filter((c) => Boolean(resolveGeminiFile(c)));
      if (chunks.length === 0) {
        throw new Error(
          excludeMic
            ? 'ไม่พบไฟล์เสียงระบบ (System Audio) สำหรับส่งเข้า Gemini API ในโหมดไม่รวมเสียงไมค์'
            : 'ไม่พบไฟล์เสียงสำหรับส่งเข้า Gemini API'
        );
      }
      job.totalSteps = chunks.length;
      const allSegments = [];
      const processedChunkIndices = [];

      for (let i = 0; i < chunks.length; i += 1) {
        if (isCancelled()) throw new TranscriptionCancelledError();
        const chunk = chunks[i];
        const sessionIndex = chunk.sessionIndex || 1;
        const fileName = resolveGeminiFile(chunk);
        const filePath = path.join(meeting.audioDir, fileName);
        job.currentStep = i + 1;
        job.percent = Math.min(95, Math.round(((i + 0.2) / chunks.length) * 90) + 5);
        job.message = `กำลังถอดเสียงผ่าน Gemini API รอบที่ ${sessionIndex} · Chunk #${chunk.chunkIndex} (${i + 1}/${chunks.length})...`;
        job.updatedAt = new Date().toISOString();

        const segs = (
          await transcribeChunkWithGemini({
            apiKey,
            model,
            filePath,
            language,
            offsetSec: Number(chunk.startSec) || 0,
            signal: control?.controller?.signal,
            fetchImpl: this.fetchImpl,
          })
        ).map((seg) => ({
          ...seg,
          sessionIndex,
          chunkIndex: chunk.chunkIndex,
        }));
        if (isCancelled()) throw new TranscriptionCancelledError();
        allSegments.push(...segs);
        processedChunkIndices.push(chunk.chunkIndex);
      }

      if (isCancelled()) throw new TranscriptionCancelledError();

      allSegments.sort((a, b) => (a.sessionIndex - b.sessionIndex) || (a.startSec - b.startSec));
      const updated = saveTranscript(projectPath, meeting.id, {
        engine: 'gemini_api',
        segments: allSegments,
        language,
        append: incremental,
        chunkIndices: processedChunkIndices,
      });

      if (isCancelled()) throw new TranscriptionCancelledError();

      job.status = 'completed';
      job.percent = 100;
      job.message = incremental
        ? `ถอดเสียงรอบใหม่ผ่าน Gemini API สำเร็จ (+${allSegments.length} ช่วงคำพูด) — พร้อมอัปเดตสรุปประชุม`
        : `ถอดเสียงผ่าน Gemini API สำเร็จ (${allSegments.length} ช่วงคำพูด) — พร้อมกดให้ Agent สรุปประชุม`;
      job.agentPrompt = buildAgentSummaryPrompt({
        meeting: updated,
        templateId: updated.template,
        mode: 'from_transcript',
      });
      job.updatedAt = new Date().toISOString();
    } catch (err) {
      if (isCancelled() || isCancelledError(err)) {
        if (this.jobs.get(meeting.id) === job) {
          this.jobs.delete(meeting.id);
        }
        return;
      }
      job.status = 'error';
      job.error = err.message;
      job.message = `ถอดเสียงผ่าน Gemini API ไม่สำเร็จ: ${err.message}`;
      job.updatedAt = new Date().toISOString();
      try {
        updateMeetingMeta(projectPath, meeting.id, {
          status: prevStatus === 'summarized' || prevStatus === 'transcribed' ? prevStatus : 'recorded',
          lastError: err.message,
        });
      } catch {
        // ignore
      }
    } finally {
      if (control && this.activeControls.get(meeting.id) === control) {
        this.activeControls.delete(meeting.id);
      }
    }
  }
}
