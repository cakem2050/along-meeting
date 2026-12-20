import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { VALID_SOURCES, VALID_TEMPLATES } from './meeting-config.mjs';

const GITIGNORE_MARKER = '# Along Meeting audio artifacts (auto-managed by along-meeting)';
const GITIGNORE_PDF_RULE = 'docs/meetings/**/report.pdf';
const GITIGNORE_TRANSCRIPT_PDF_RULE = 'docs/meetings/**/transcript.pdf';
const GITIGNORE_RULES = [
  GITIGNORE_MARKER,
  'docs/meetings/**/audio/',
  'docs/meetings/**/*.wav',
  'docs/meetings/**/*.m4a',
  'docs/meetings/**/*.mp3',
  'docs/meetings/**/*.ogg',
  'docs/meetings/**/*.webm',
  'docs/meetings/**/*.flac',
  GITIGNORE_PDF_RULE,
  GITIGNORE_TRANSCRIPT_PDF_RULE,
];

export const ALLOWED_AUDIO_EXTS = new Set(['.m4a', '.mp3', '.wav', '.ogg', '.webm', '.flac', '.aac', '.caf']);

export const VALID_GROUP_COLORS = new Set([
  'neutral',
  'slate',
  'blue',
  'emerald',
  'amber',
  'rose',
  'violet',
  'teal',
]);

function normalizeGroupColor(color) {
  const clean = typeof color === 'string' ? color.trim().toLowerCase() : '';
  return VALID_GROUP_COLORS.has(clean) ? clean : 'neutral';
}

function normalizeGroupId(groupId) {
  if (groupId === null || groupId === undefined) return null;
  const clean = String(groupId).trim();
  return clean ? clean : null;
}

export function resolveGroupsFilePath(projectPath) {
  return path.join(resolveMeetingsRoot(projectPath), 'groups.json');
}

function writeGroupsList(projectPath, groups) {
  const filePath = resolveGroupsFilePath(projectPath);
  const normalized = groups.map((g, idx) => ({
    id: g.id,
    name: g.name,
    color: normalizeGroupColor(g.color),
    order: idx,
    createdAt: g.createdAt || new Date().toISOString(),
    updatedAt: g.updatedAt || g.createdAt || new Date().toISOString(),
  }));
  writeJsonAtomic(filePath, { groups: normalized });
  return normalized;
}

export function listGroups(projectPath) {
  const filePath = resolveGroupsFilePath(projectPath);
  const raw = readJsonSafe(filePath, null);
  const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.groups) ? raw.groups : [];
  const seen = new Set();
  const items = [];
  for (let i = 0; i < arr.length; i += 1) {
    const entry = arr[i];
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const parsedOrder = Number(entry.order);
    items.push({
      id,
      name: name.slice(0, 80),
      color: normalizeGroupColor(entry.color),
      order: Number.isFinite(parsedOrder) ? parsedOrder : i,
      createdAt: typeof entry.createdAt === 'string' && entry.createdAt ? entry.createdAt : new Date(0).toISOString(),
      updatedAt:
        typeof entry.updatedAt === 'string' && entry.updatedAt
          ? entry.updatedAt
          : typeof entry.createdAt === 'string' && entry.createdAt
            ? entry.createdAt
            : new Date(0).toISOString(),
    });
  }
  items.sort((a, b) => a.order - b.order || String(a.createdAt).localeCompare(String(b.createdAt)));
  return items;
}

export function createGroup(projectPath, { name, color = 'neutral' } = {}) {
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) throw new Error('ชื่อกลุ่มต้องไม่ว่างเปล่า');
  const existing = listGroups(projectPath);
  const nowIso = new Date().toISOString();
  const group = {
    id: `grp-${crypto.randomBytes(4).toString('hex')}`,
    name: cleanName,
    color: normalizeGroupColor(color),
    order: existing.length,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const next = writeGroupsList(projectPath, [...existing, group]);
  const saved = next.find((g) => g.id === group.id) || group;
  return { group: saved, groups: next };
}

export function updateGroup(projectPath, groupId, { name, color } = {}) {
  const targetId = normalizeGroupId(groupId);
  if (!targetId) throw new Error('groupId is required.');
  const existing = listGroups(projectPath);
  const idx = existing.findIndex((g) => g.id === targetId);
  if (idx === -1) throw new Error(`Group not found: ${targetId}`);

  const current = existing[idx];
  const nextName =
    typeof name === 'string' ? name.trim().slice(0, 80) : current.name;
  if (!nextName) throw new Error('ชื่อกลุ่มต้องไม่ว่างเปล่า');

  const updated = {
    ...current,
    name: nextName,
    color: color !== undefined ? normalizeGroupColor(color) : current.color,
    updatedAt: new Date().toISOString(),
  };
  const copy = [...existing];
  copy[idx] = updated;
  const next = writeGroupsList(projectPath, copy);
  const saved = next.find((g) => g.id === targetId) || updated;
  return { group: saved, groups: next };
}

export function reorderGroups(projectPath, orderedIds) {
  if (!Array.isArray(orderedIds)) throw new Error('orderedIds must be an array.');
  const existing = listGroups(projectPath);
  const byId = new Map(existing.map((g) => [g.id, g]));
  const reordered = [];
  const placed = new Set();

  for (const rawId of orderedIds) {
    const id = normalizeGroupId(rawId);
    if (!id || placed.has(id) || !byId.has(id)) continue;
    placed.add(id);
    reordered.push(byId.get(id));
  }
  for (const g of existing) {
    if (!placed.has(g.id)) {
      reordered.push(g);
    }
  }
  return writeGroupsList(projectPath, reordered);
}

export function deleteGroup(projectPath, groupId) {
  const targetId = normalizeGroupId(groupId);
  if (!targetId) throw new Error('groupId is required.');
  const existing = listGroups(projectPath);
  const idx = existing.findIndex((g) => g.id === targetId);
  if (idx === -1) {
    return { deleted: false, id: targetId, ungroupedCount: 0, groups: existing };
  }

  const remaining = existing.filter((g) => g.id !== targetId);
  const nextGroups = writeGroupsList(projectPath, remaining);

  // Move any meetings in the deleted group back to ungrouped (groupId: null)
  const meetingsRoot = resolveMeetingsRoot(projectPath);
  let ungroupedCount = 0;
  if (fs.existsSync(meetingsRoot)) {
    const nowIso = new Date().toISOString();
    for (const entry of fs.readdirSync(meetingsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(meetingsRoot, entry.name, 'meeting.json');
      const meta = readJsonSafe(metaPath, null);
      if (meta && normalizeGroupId(meta.groupId) === targetId) {
        writeJsonAtomic(metaPath, {
          ...meta,
          groupId: null,
          updatedAt: nowIso,
        });
        ungroupedCount += 1;
      }
    }
  }

  return { deleted: true, id: targetId, ungroupedCount, groups: nextGroups };
}

export function resolveMeetingsRoot(projectPath) {
  if (typeof projectPath !== 'string' || !projectPath.trim()) {
    throw new Error('projectPath is required to access docs/meetings/.');
  }
  return path.join(path.resolve(projectPath.trim()), 'docs', 'meetings');
}

export function ensureMeetingsGitignore(projectPath) {
  const root = path.resolve(projectPath.trim());
  const gitignorePath = path.join(root, '.gitignore');
  let existing = '';
  if (fs.existsSync(gitignorePath)) {
    existing = fs.readFileSync(gitignorePath, 'utf-8');
    if (existing.includes(GITIGNORE_MARKER)) {
      const missing = [GITIGNORE_PDF_RULE, GITIGNORE_TRANSCRIPT_PDF_RULE].filter(
        (rule) => !existing.includes(rule)
      );
      if (missing.length === 0) {
        return { updated: false, path: gitignorePath };
      }
      const suffix = existing.endsWith('\n') ? '' : '\n';
      fs.writeFileSync(gitignorePath, `${existing}${suffix}${missing.join('\n')}\n`, 'utf-8');
      return { updated: true, path: gitignorePath };
    }
  }
  const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n\n' : existing.length > 0 ? '\n' : '';
  const block = `${prefix}${GITIGNORE_RULES.join('\n')}\n`;
  fs.writeFileSync(gitignorePath, `${existing}${block}`, 'utf-8');
  return { updated: true, path: gitignorePath };
}

export function slugifyTitle(title) {
  const raw = String(title || 'meeting').trim().toLowerCase();
  const ascii = raw
    .normalize('NFKD')
    .replace(/[^a-z0-9\u0E00-\u0E7F\s-_]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return ascii || 'meeting';
}

export function formatTimestamp(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function assertSafeId(meetingId) {
  if (typeof meetingId !== 'string' || !meetingId.trim()) {
    throw new Error('meetingId is required.');
  }
  const clean = meetingId.trim();
  if (clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
    throw new Error(`Invalid meetingId: ${meetingId}`);
  }
  return clean;
}

export function resolveMeetingDir(projectPath, meetingId) {
  const root = resolveMeetingsRoot(projectPath);
  const safeId = assertSafeId(meetingId);
  const dir = path.resolve(root, safeId);
  if (!dir.startsWith(`${root}${path.sep}`)) {
    throw new Error('Path traversal detected in meetingId.');
  }
  return dir;
}

function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmp, filePath);
}

export function createMeetingSession({
  projectPath,
  title = 'Untitled Meeting',
  template = 'general_mom',
  source = 'both',
  language = 'th',
  groupId = null,
}) {
  const meetingsRoot = resolveMeetingsRoot(projectPath);
  fs.mkdirSync(meetingsRoot, { recursive: true });
  ensureMeetingsGitignore(projectPath);

  const normalizedGroupId = normalizeGroupId(groupId);
  const validGroupId =
    normalizedGroupId && listGroups(projectPath).some((g) => g.id === normalizedGroupId)
      ? normalizedGroupId
      : null;

  const now = new Date();
  const datePrefix = now.toISOString().slice(0, 10);
  const shortId = crypto.randomBytes(3).toString('hex');
  const slug = `${datePrefix}-${slugifyTitle(title)}-${shortId}`;
  const meetingDir = resolveMeetingDir(projectPath, slug);
  const audioDir = path.join(meetingDir, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });

  const meta = {
    id: slug,
    title: String(title || 'Untitled Meeting').trim() || 'Untitled Meeting',
    template: VALID_TEMPLATES.has(template) ? template : 'general_mom',
    source: VALID_SOURCES.has(source) ? source : 'both',
    language: typeof language === 'string' && language.trim() ? language.trim() : 'th',
    groupId: validGroupId,
    pinned: false,
    status: 'idle',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    durationSec: 0,
    sessions: [
      {
        sessionIndex: 1,
        source: VALID_SOURCES.has(source) ? source : 'both',
        recordedAt: now.toISOString(),
        durationSec: 0,
      },
    ],
    chunks: [],
    transcribedChunkIndices: [],
    audioUpdatedAt: null,
    transcriptUpdatedAt: null,
    summaryUpdatedAt: null,
    speakers: {
      Me: 'Me (Mic)',
      Participant: 'Participant(s)',
      Speaker: 'Speaker',
    },
    analysisEngine: null,
    actionItems: [],
    decisions: [],
  };

  writeJsonAtomic(path.join(meetingDir, 'meeting.json'), meta);
  writeJsonAtomic(path.join(meetingDir, 'bookmarks.json'), []);

  return {
    ...meta,
    meetingDir,
    audioDir,
    bookmarks: [],
    hasTranscript: false,
    hasSummary: false,
  };
}

function collectAudioFilesInfo(meetingDir, chunks) {
  const audioDir = path.join(meetingDir, 'audio');
  const exists = fs.existsSync(audioDir);
  let totalBytes = 0;
  const filesOnDisk = new Set();
  if (exists) {
    for (const entry of fs.readdirSync(audioDir)) {
      const full = path.join(audioDir, entry);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile()) {
          totalBytes += stat.size;
          filesOnDisk.add(entry);
        }
      } catch {
        // ignore
      }
    }
  }
  const normalizedChunks = (Array.isArray(chunks) ? chunks : []).map((c) => ({
    ...c,
    sessionIndex: Number.isInteger(c.sessionIndex) && c.sessionIndex >= 1 ? c.sessionIndex : 1,
    micExists: Boolean(c.micFile && filesOnDisk.has(c.micFile)),
    systemExists: Boolean(c.systemFile && filesOnDisk.has(c.systemFile)),
    mixExists: Boolean(c.mixFile && filesOnDisk.has(c.mixFile)),
    importExists: Boolean(c.importFile && filesOnDisk.has(c.importFile)),
  }));
  return {
    audioDir,
    filesOnDisk,
    hasAudioFiles: filesOnDisk.size > 0,
    audioTotalBytes: totalBytes,
    chunks: normalizedChunks,
  };
}

function normalizeSessions(meta, chunks) {
  const byIndex = new Map();
  if (Array.isArray(meta.sessions) && meta.sessions.length > 0) {
    for (const s of meta.sessions) {
      const idx = Number.isInteger(s?.sessionIndex) && s.sessionIndex >= 1 ? s.sessionIndex : 1;
      byIndex.set(idx, {
        sessionIndex: idx,
        source: s.source || meta.source || 'both',
        recordedAt: s.recordedAt || meta.createdAt || new Date().toISOString(),
        durationSec: Math.max(0, Number(s.durationSec) || 0),
      });
    }
  } else if (chunks.length > 0 || (Number(meta.durationSec) || 0) > 0) {
    byIndex.set(1, {
      sessionIndex: 1,
      source: meta.source || 'both',
      recordedAt: meta.createdAt || new Date().toISOString(),
      durationSec: Math.max(0, Number(meta.durationSec) || 0),
    });
  }

  // Ensure every chunk's sessionIndex has a session record
  const chunkDurationsBySession = new Map();
  for (const c of chunks) {
    const idx = c.sessionIndex || 1;
    chunkDurationsBySession.set(
      idx,
      (chunkDurationsBySession.get(idx) || 0) + Math.max(0, Number(c.durationSec) || 0)
    );
    if (!byIndex.has(idx)) {
      byIndex.set(idx, {
        sessionIndex: idx,
        source: c.importFile ? 'import' : meta.source || 'both',
        recordedAt: c.recordedAt || meta.createdAt || new Date().toISOString(),
        durationSec: 0,
      });
    }
  }

  for (const [idx, sess] of byIndex.entries()) {
    const chunkSum = Math.round((chunkDurationsBySession.get(idx) || 0) * 10) / 10;
    if (sess.durationSec === 0 && chunkSum > 0) {
      sess.durationSec = chunkSum;
    }
  }

  return [...byIndex.values()].sort((a, b) => a.sessionIndex - b.sessionIndex);
}

export function getNextChunkAndSessionInfo(projectPath, meetingId) {
  const meeting = getMeeting(projectPath, meetingId, { includeContent: false });
  if (!meeting) throw new Error(`Meeting not found: ${meetingId}`);

  let maxDiskChunk = 0;
  if (fs.existsSync(meeting.audioDir)) {
    for (const entry of fs.readdirSync(meeting.audioDir)) {
      const m = entry.match(/^chunk-(\d+)-/i);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxDiskChunk) maxDiskChunk = n;
      }
    }
  }

  const maxMetaChunk = meeting.chunks.reduce(
    (acc, c) => Math.max(acc, Number(c.chunkIndex) || 0),
    0
  );
  const maxSession = Math.max(
    meeting.sessions.reduce((acc, s) => Math.max(acc, Number(s.sessionIndex) || 0), 0),
    meeting.chunks.reduce((acc, c) => Math.max(acc, Number(c.sessionIndex) || 0), 0)
  );

  return {
    meeting,
    nextChunkIndex: Math.max(maxMetaChunk, maxDiskChunk) + 1,
    nextSessionIndex: maxSession + 1,
    existingChunks: meeting.chunks,
    existingSessions: meeting.sessions,
  };
}

function normalizeTranscriptSegment(seg, fallbackSessionIndex = 1) {
  const rawStart = Number(seg?.startSec);
  const startSec = Number.isFinite(rawStart) && rawStart >= 0
    ? Math.round(rawStart * 10) / 10
    : 0;
  const rawEnd = Number(seg?.endSec);
  const endSec = Number.isFinite(rawEnd) && rawEnd >= 0
    ? Math.round(rawEnd * 10) / 10
    : startSec;
  const parsedSession = Number(seg?.sessionIndex);
  const sessionIndex = Number.isInteger(parsedSession) && parsedSession >= 1
    ? parsedSession
    : fallbackSessionIndex;
  const parsedChunk =
    seg?.chunkIndex !== undefined && seg?.chunkIndex !== null ? Number(seg.chunkIndex) : NaN;
  const normalized = {
    ...(seg && typeof seg === 'object' ? seg : {}),
    startSec,
    endSec,
    speakerKey: String(seg?.speakerKey || 'Speaker').trim() || 'Speaker',
    text: String(seg?.text ?? ''),
    sessionIndex,
  };
  if (Number.isInteger(parsedChunk) && parsedChunk >= 1) {
    normalized.chunkIndex = parsedChunk;
  } else {
    delete normalized.chunkIndex;
  }
  return normalized;
}

export function getMeeting(projectPath, meetingId, { includeContent = true } = {}) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const metaPath = path.join(meetingDir, 'meeting.json');
  if (!fs.existsSync(metaPath)) return null;

  const meta = readJsonSafe(metaPath, null);
  if (!meta) return null;

  const bookmarks = readJsonSafe(path.join(meetingDir, 'bookmarks.json'), []);
  const transcriptPath = path.join(meetingDir, 'transcript.md');
  const transcriptJsonPath = path.join(meetingDir, 'transcript.json');
  const summaryPath = path.join(meetingDir, 'summary.md');
  const pdfReportPath = path.join(meetingDir, 'report.pdf');
  const transcriptPdfPath = path.join(meetingDir, 'transcript.pdf');

  const hasTranscript = fs.existsSync(transcriptPath);
  const hasSummary = fs.existsSync(summaryPath);
  const hasPdfReport = fs.existsSync(pdfReportPath);
  const hasTranscriptPdf = fs.existsSync(transcriptPdfPath);
  const audioInfo = collectAudioFilesInfo(meetingDir, meta.chunks);
  const sessions = normalizeSessions(meta, audioInfo.chunks);

  const tJson = includeContent || !Array.isArray(meta.transcribedChunkIndices)
    ? readJsonSafe(transcriptJsonPath, null)
    : null;

  const existingAudioChunkIndices = audioInfo.chunks
    .filter((c) => c.micExists || c.systemExists || c.mixExists || c.importExists)
    .map((c) => c.chunkIndex);

  let transcribedChunkIndices;
  if (Array.isArray(meta.transcribedChunkIndices)) {
    transcribedChunkIndices = meta.transcribedChunkIndices;
  } else if (Array.isArray(tJson?.transcribedChunkIndices)) {
    transcribedChunkIndices = tJson.transcribedChunkIndices;
  } else if (hasTranscript) {
    // Legacy meeting that already had a transcript before multi-part tracking
    transcribedChunkIndices = audioInfo.chunks.map((c) => c.chunkIndex);
  } else {
    transcribedChunkIndices = [];
  }

  const transcribedSet = new Set(transcribedChunkIndices);
  const untranscribedChunkIndices = existingAudioChunkIndices.filter((idx) => !transcribedSet.has(idx));
  const untranscribedChunkCount = untranscribedChunkIndices.length;
  const hasPendingAudio = untranscribedChunkCount > 0;
  const summaryUpdatedAt = meta.summaryUpdatedAt || null;
  const transcriptUpdatedAt = meta.transcriptUpdatedAt || null;
  const audioUpdatedAt = meta.audioUpdatedAt || null;
  const speakersUpdatedAt = meta.speakersUpdatedAt || null;
  const pdfReportUpdatedAt = hasPdfReport ? meta.pdfReportUpdatedAt || null : null;
  const pdfReportIncludesTranscript = Boolean(hasPdfReport && meta.pdfReportIncludesTranscript);
  const pdfSummaryNewer = Boolean(
    hasPdfReport &&
      summaryUpdatedAt &&
      pdfReportUpdatedAt &&
      summaryUpdatedAt > pdfReportUpdatedAt
  );
  const pdfSpeakersNewer = Boolean(
    hasPdfReport &&
      speakersUpdatedAt &&
      pdfReportUpdatedAt &&
      speakersUpdatedAt > pdfReportUpdatedAt
  );
  const pdfReportStale = pdfSummaryNewer || pdfSpeakersNewer;
  const pdfReportStaleReason = pdfSummaryNewer ? 'summary' : pdfSpeakersNewer ? 'speakers' : null;
  const pdfReportError = typeof meta.pdfReportError === 'string' && meta.pdfReportError ? meta.pdfReportError : null;

  const transcriptPdfUpdatedAt = hasTranscriptPdf ? meta.transcriptPdfUpdatedAt || null : null;
  const txPdfTranscriptNewer = Boolean(
    hasTranscriptPdf &&
      transcriptUpdatedAt &&
      transcriptPdfUpdatedAt &&
      transcriptUpdatedAt > transcriptPdfUpdatedAt
  );
  const txPdfSpeakersNewer = Boolean(
    hasTranscriptPdf &&
      speakersUpdatedAt &&
      transcriptPdfUpdatedAt &&
      speakersUpdatedAt > transcriptPdfUpdatedAt
  );
  const transcriptPdfStale = txPdfTranscriptNewer || txPdfSpeakersNewer;
  const transcriptPdfStaleReason = txPdfTranscriptNewer
    ? 'transcript'
    : txPdfSpeakersNewer
      ? 'speakers'
      : null;
  const transcriptPdfError =
    typeof meta.transcriptPdfError === 'string' && meta.transcriptPdfError
      ? meta.transcriptPdfError
      : null;

  const summaryStale = Boolean(
    hasSummary &&
      (hasPendingAudio ||
        (transcriptUpdatedAt && summaryUpdatedAt && transcriptUpdatedAt > summaryUpdatedAt))
  );
  const summaryStage = hasSummary
    ? meta.summaryStage === 'live_draft'
      ? 'live_draft'
      : 'final'
    : null;

  const detail = {
    ...meta,
    groupId: normalizeGroupId(meta.groupId),
    pinned: Boolean(meta.pinned),
    meetingDir,
    audioDir: audioInfo.audioDir,
    sessions,
    chunks: audioInfo.chunks,
    hasAudioFiles: audioInfo.hasAudioFiles,
    audioTotalBytes: audioInfo.audioTotalBytes,
    bookmarks: Array.isArray(bookmarks) ? bookmarks : [],
    hasTranscript,
    hasSummary,
    summaryStage,
    hasPdfReport,
    hasTranscriptPdf,
    transcribedChunkIndices,
    untranscribedChunkIndices,
    untranscribedChunkCount,
    hasPendingAudio,
    summaryStale,
    pdfReportStale,
    pdfReportStaleReason,
    transcriptPdfStale,
    transcriptPdfStaleReason,
    audioUpdatedAt,
    transcriptUpdatedAt,
    summaryUpdatedAt,
    speakersUpdatedAt,
    pdfReportUpdatedAt,
    pdfReportIncludesTranscript,
    pdfReportError,
    transcriptPdfUpdatedAt,
    transcriptPdfError,
    transcriptPath: hasTranscript ? transcriptPath : null,
    summaryPath: hasSummary ? summaryPath : null,
    pdfReportPath: hasPdfReport ? pdfReportPath : null,
    transcriptPdfPath: hasTranscriptPdf ? transcriptPdfPath : null,
  };

  if (includeContent) {
    detail.transcriptMarkdown = hasTranscript ? fs.readFileSync(transcriptPath, 'utf-8') : '';
    detail.summaryMarkdown = hasSummary ? fs.readFileSync(summaryPath, 'utf-8') : '';
    detail.transcriptSegments = Array.isArray(tJson?.segments)
      ? tJson.segments.map((s) => normalizeTranscriptSegment(s, 1))
      : [];
  }

  return detail;
}

export function listMeetings(projectPath) {
  const meetingsRoot = resolveMeetingsRoot(projectPath);
  if (!fs.existsSync(meetingsRoot)) return [];

  const entries = fs.readdirSync(meetingsRoot, { withFileTypes: true });
  const items = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const item = getMeeting(projectPath, entry.name, { includeContent: false });
    if (item) items.push(item);
  }
  items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return items;
}

export function updateMeetingMeta(projectPath, meetingId, patch) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const metaPath = path.join(meetingDir, 'meeting.json');
  const current = readJsonSafe(metaPath, null);
  if (!current) throw new Error(`Meeting not found: ${meetingId}`);

  const nowIso = new Date().toISOString();
  const next = {
    ...current,
    ...patch,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: nowIso,
  };

  if (typeof patch.title === 'string') {
    const cleanTitle = patch.title.trim();
    next.title = cleanTitle || current.title;
  }

  let speakersChanged = false;
  if (patch.speakers && typeof patch.speakers === 'object') {
    const prevSpeakers = current.speakers || {};
    const mergedSpeakers = { ...prevSpeakers };
    for (const [k, v] of Object.entries(patch.speakers)) {
      if (typeof v !== 'string') continue;
      const trimmed = v.trim();
      const normalized = trimmed || k;
      if (prevSpeakers[k] !== normalized) {
        speakersChanged = true;
      }
      mergedSpeakers[k] = normalized;
    }
    next.speakers = mergedSpeakers;
    if (speakersChanged) {
      next.speakersUpdatedAt = nowIso;
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'groupId')) {
    const requestedGroupId = normalizeGroupId(patch.groupId);
    if (requestedGroupId === null) {
      next.groupId = null;
    } else {
      const exists = listGroups(projectPath).some((g) => g.id === requestedGroupId);
      if (!exists) {
        throw new Error(`Group not found: ${requestedGroupId}`);
      }
      next.groupId = requestedGroupId;
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'pinned')) {
    next.pinned = Boolean(patch.pinned);
  }

  writeJsonAtomic(metaPath, next);

  // Re-render transcript.md when speaker labels or title change
  const titleChanged = typeof patch.title === 'string' && next.title !== current.title;
  if (patch.speakers || titleChanged) {
    const tJsonPath = path.join(meetingDir, 'transcript.json');
    const tJson = readJsonSafe(tJsonPath, null);
    if (tJson && Array.isArray(tJson.segments)) {
      const bookmarks = readJsonSafe(path.join(meetingDir, 'bookmarks.json'), []);
      const rendered = renderTranscriptMarkdown({
        meeting: {
          ...next,
          sessions: normalizeSessions(next, Array.isArray(next.chunks) ? next.chunks : []),
        },
        segments: tJson.segments,
        bookmarks,
      });
      fs.writeFileSync(path.join(meetingDir, 'transcript.md'), rendered, 'utf-8');
    }
  }

  return getMeeting(projectPath, meetingId, { includeContent: true });
}

export function addBookmark(projectPath, meetingId, { timeSec = 0, text, tag = 'note', sessionIndex } = {}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) throw new Error('Bookmark text cannot be empty.');
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const bookmarksPath = path.join(meetingDir, 'bookmarks.json');
  const list = readJsonSafe(bookmarksPath, []);
  const parsedSession = Number.isInteger(Number(sessionIndex)) && Number(sessionIndex) >= 1
    ? Number(sessionIndex)
    : undefined;
  const bookmark = {
    id: `bm-${crypto.randomBytes(3).toString('hex')}`,
    ...(parsedSession ? { sessionIndex: parsedSession } : {}),
    timeSec: Math.max(0, Math.round((Number(timeSec) || 0) * 10) / 10),
    timestamp: formatTimestamp(timeSec),
    tag: ['decision', 'action', 'question', 'requirement', 'note'].includes(tag) ? tag : 'note',
    text: cleanText,
    createdAt: new Date().toISOString(),
  };
  list.push(bookmark);
  list.sort((a, b) => ((a.sessionIndex || 1) - (b.sessionIndex || 1)) || (a.timeSec - b.timeSec));
  writeJsonAtomic(bookmarksPath, list);
  return { bookmark, bookmarks: list };
}

export function deleteBookmark(projectPath, meetingId, bookmarkId) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const bookmarksPath = path.join(meetingDir, 'bookmarks.json');
  const list = readJsonSafe(bookmarksPath, []);
  const next = list.filter((b) => b.id !== bookmarkId);
  writeJsonAtomic(bookmarksPath, next);
  return next;
}

function formatSessionHeading(sessionIndex, sessionInfo) {
  const parts = [`รอบที่ ${sessionIndex}`];
  if (sessionInfo?.recordedAt) {
    const iso = String(sessionInfo.recordedAt);
    parts.push(`${iso.slice(0, 10)} ${iso.slice(11, 16)}`);
  }
  if (sessionInfo?.source) {
    const srcLabel =
      sessionInfo.source === 'both'
        ? 'System + Mic'
        : sessionInfo.source === 'import'
          ? 'Imported'
          : sessionInfo.source;
    parts.push(srcLabel);
  }
  return `### ${parts.join(' · ')}`;
}

export function renderTranscriptMarkdown({ meeting, segments, bookmarks = [] }) {
  const speakers = meeting.speakers || {};
  const sessions = Array.isArray(meeting.sessions) ? meeting.sessions : [];
  const sessionMap = new Map(sessions.map((s) => [s.sessionIndex || 1, s]));
  const sorted = [...(Array.isArray(segments) ? segments : [])]
    .map((s) => normalizeTranscriptSegment(s, 1))
    .sort((a, b) => (a.sessionIndex - b.sessionIndex) || (a.startSec - b.startSec));

  const distinctSessions = new Set(sorted.map((s) => s.sessionIndex));
  const isMultiSession = sessions.length > 1 || distinctSessions.size > 1;

  const lines = [
    `# Transcript: ${meeting.title}`,
    '',
    `- **Meeting ID:** \`${meeting.id}\``,
    `- **Date:** ${meeting.createdAt}`,
    `- **Duration:** ${formatTimestamp(meeting.durationSec)}`,
    `- **Engine:** ${meeting.analysisEngine || 'unknown'}`,
    `- **Language:** ${meeting.language || 'th'}`,
    ...(isMultiSession ? [`- **Recording Rounds:** ${Math.max(sessions.length, distinctSessions.size)}`] : []),
    '',
  ];

  if (Array.isArray(bookmarks) && bookmarks.length > 0) {
    lines.push('## Bookmarks & Live Notes', '');
    for (const bm of bookmarks) {
      const tsLabel = isMultiSession && bm.sessionIndex ? `รอบ ${bm.sessionIndex} · ${bm.timestamp}` : bm.timestamp;
      lines.push(`- **[${tsLabel}]** \`${bm.tag}\` — ${bm.text}`);
    }
    lines.push('');
  }

  lines.push('## Dialogue', '');
  let lastSession = null;
  for (const seg of sorted) {
    const text = String(seg.text || '').trim();
    if (!text) continue;
    if (isMultiSession && seg.sessionIndex !== lastSession) {
      if (lastSession !== null) lines.push('');
      lines.push(formatSessionHeading(seg.sessionIndex, sessionMap.get(seg.sessionIndex)), '');
      lastSession = seg.sessionIndex;
    }
    const start = formatTimestamp(seg.startSec);
    const end = formatTimestamp(seg.endSec);
    const speakerKey = seg.speakerKey || 'Speaker';
    const speakerLabel = speakers[speakerKey] || speakerKey;
    lines.push(`- **[${start} – ${end}] ${speakerLabel}:** ${text}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function saveTranscript(
  projectPath,
  meetingId,
  {
    engine,
    segments = [],
    rawMarkdown = '',
    language,
    append = false,
    preserveExisting = false,
    sessionIndex,
    chunkIndices,
  } = {}
) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const metaPath = path.join(meetingDir, 'meeting.json');
  const current = readJsonSafe(metaPath, null);
  if (!current) throw new Error(`Meeting not found: ${meetingId}`);

  const nowIso = new Date().toISOString();
  const transcriptJsonPath = path.join(meetingDir, 'transcript.json');
  const existingJson = readJsonSafe(transcriptJsonPath, null);
  const existingChunks = Array.isArray(current.chunks) ? current.chunks : [];

  const fallbackSessionIndex =
    Number.isInteger(Number(sessionIndex)) && Number(sessionIndex) >= 1
      ? Number(sessionIndex)
      : 1;

  const incomingSegments = (Array.isArray(segments) ? segments : []).map((seg) =>
    normalizeTranscriptSegment(seg, fallbackSessionIndex)
  );

  const hasExplicitChunkIndices = Array.isArray(chunkIndices);
  const normalizedChunkIndices = hasExplicitChunkIndices
    ? [...new Set(chunkIndices.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1))]
    : append && sessionIndex
      ? existingChunks
          .filter((c) => (c.sessionIndex || 1) === fallbackSessionIndex)
          .map((c) => c.chunkIndex)
      : existingChunks.map((c) => c.chunkIndex);

  let finalSegments;
  let finalTranscribedChunkIndices;

  if (append && existingJson && Array.isArray(existingJson.segments)) {
    const incomingChunkSet = new Set(normalizedChunkIndices);
    const incomingSessionSet = new Set(incomingSegments.map((s) => s.sessionIndex));
    const prevChunkIndices = Array.isArray(current.transcribedChunkIndices)
      ? current.transcribedChunkIndices
      : Array.isArray(existingJson.transcribedChunkIndices)
        ? existingJson.transcribedChunkIndices
        : existingChunks
            .filter((c) => !incomingChunkSet.has(c.chunkIndex))
            .map((c) => c.chunkIndex);
    const prevChunkSet = new Set(prevChunkIndices);
    const hasChunkOverlap =
      !hasExplicitChunkIndices || normalizedChunkIndices.some((idx) => prevChunkSet.has(idx));

    const keptSegments = existingJson.segments
      .map((s) => normalizeTranscriptSegment(s, 1))
      .filter((s) => {
        if (preserveExisting) return true;
        if (s.chunkIndex !== undefined && incomingChunkSet.has(Number(s.chunkIndex))) return false;
        if (
          s.chunkIndex === undefined &&
          sessionIndex &&
          incomingSessionSet.has(s.sessionIndex) &&
          hasChunkOverlap
        ) {
          return false;
        }
        return true;
      });

    finalSegments = [...keptSegments, ...incomingSegments].sort(
      (a, b) => (a.sessionIndex - b.sessionIndex) || ((a.startSec || 0) - (b.startSec || 0))
    );

    finalTranscribedChunkIndices = [...new Set([...prevChunkIndices, ...normalizedChunkIndices])].sort(
      (a, b) => a - b
    );
  } else {
    finalSegments = [...incomingSegments].sort(
      (a, b) => (a.sessionIndex - b.sessionIndex) || ((a.startSec || 0) - (b.startSec || 0))
    );
    const baseChunkIndices =
      append && Array.isArray(current.transcribedChunkIndices)
        ? current.transcribedChunkIndices
        : [];
    finalTranscribedChunkIndices = [...new Set([...baseChunkIndices, ...normalizedChunkIndices])].sort(
      (a, b) => a - b
    );
  }

  const isActiveRecording = current.status === 'recording' || current.status === 'paused';
  const updatedMeta = {
    ...current,
    status: isActiveRecording
      ? current.status
      : current.status === 'summarized'
        ? 'summarized'
        : 'transcribed',
    analysisEngine: engine || current.analysisEngine || 'antigravity_native',
    language: language || current.language,
    transcribedChunkIndices: finalTranscribedChunkIndices,
    transcriptUpdatedAt: nowIso,
    lastError: null,
    updatedAt: nowIso,
  };

  // Discover any new speaker keys from segments
  const speakerMap = { ...(updatedMeta.speakers || {}) };
  for (const seg of finalSegments) {
    if (seg.speakerKey && !speakerMap[seg.speakerKey]) {
      speakerMap[seg.speakerKey] = seg.speakerKey;
    }
  }
  updatedMeta.speakers = speakerMap;
  writeJsonAtomic(metaPath, updatedMeta);

  const bookmarks = readJsonSafe(path.join(meetingDir, 'bookmarks.json'), []);
  writeJsonAtomic(transcriptJsonPath, {
    engine: updatedMeta.analysisEngine,
    language: updatedMeta.language,
    generatedAt: nowIso,
    transcribedChunkIndices: finalTranscribedChunkIndices,
    segments: finalSegments,
  });

  const meetingForRender = {
    ...updatedMeta,
    sessions: normalizeSessions(updatedMeta, existingChunks),
  };
  const md = !append && rawMarkdown && rawMarkdown.trim()
    ? rawMarkdown
    : renderTranscriptMarkdown({ meeting: meetingForRender, segments: finalSegments, bookmarks });
  fs.writeFileSync(path.join(meetingDir, 'transcript.md'), md, 'utf-8');

  return getMeeting(projectPath, meetingId, { includeContent: true });
}

export function saveSummary(
  projectPath,
  meetingId,
  { template, markdown, actionItems = [], decisions = [], stage = 'final' }
) {
  const cleanMd = String(markdown || '').trim();
  if (!cleanMd) throw new Error('Summary markdown cannot be empty.');
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const metaPath = path.join(meetingDir, 'meeting.json');
  const current = readJsonSafe(metaPath, null);
  if (!current) throw new Error(`Meeting not found: ${meetingId}`);

  fs.writeFileSync(path.join(meetingDir, 'summary.md'), `${cleanMd}\n`, 'utf-8');

  const nowIso = new Date().toISOString();
  const normalizedStage = stage === 'live_draft' ? 'live_draft' : 'final';
  const isActiveRecording = current.status === 'recording' || current.status === 'paused';
  const next = {
    ...current,
    template: VALID_TEMPLATES.has(template) ? template : current.template,
    status: isActiveRecording ? current.status : 'summarized',
    summaryStage: normalizedStage,
    actionItems: Array.isArray(actionItems) ? actionItems : current.actionItems || [],
    decisions: Array.isArray(decisions) ? decisions : current.decisions || [],
    summaryUpdatedAt: nowIso,
    lastError: null,
    updatedAt: nowIso,
  };
  writeJsonAtomic(metaPath, next);

  return getMeeting(projectPath, meetingId, { includeContent: true });
}

export function recordPdfReportState(
  projectPath,
  meetingId,
  { updatedAt, includeTranscript, error = null } = {}
) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const metaPath = path.join(meetingDir, 'meeting.json');
  const current = readJsonSafe(metaPath, null);
  if (!current) throw new Error(`Meeting not found: ${meetingId}`);

  const next = {
    ...current,
    ...(updatedAt !== undefined ? { pdfReportUpdatedAt: updatedAt } : {}),
    ...(includeTranscript !== undefined
      ? { pdfReportIncludesTranscript: Boolean(includeTranscript) }
      : {}),
    pdfReportError: error ? String(error) : null,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(metaPath, next);
  return getMeeting(projectPath, meetingId, { includeContent: true });
}

export function recordTranscriptPdfState(
  projectPath,
  meetingId,
  { updatedAt, error = null } = {}
) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const metaPath = path.join(meetingDir, 'meeting.json');
  const current = readJsonSafe(metaPath, null);
  if (!current) throw new Error(`Meeting not found: ${meetingId}`);

  const next = {
    ...current,
    ...(updatedAt !== undefined ? { transcriptPdfUpdatedAt: updatedAt } : {}),
    transcriptPdfError: error ? String(error) : null,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(metaPath, next);
  return getMeeting(projectPath, meetingId, { includeContent: true });
}

export function deleteMeetingAudio(projectPath, meetingId) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const audioDir = path.join(meetingDir, 'audio');
  let removedFiles = 0;
  if (fs.existsSync(audioDir)) {
    for (const entry of fs.readdirSync(audioDir)) {
      const full = path.join(audioDir, entry);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile()) {
          fs.unlinkSync(full);
          removedFiles += 1;
        } else if (stat.isDirectory() && entry === '.native-prep') {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    }
  }
  return {
    removedFiles,
    meeting: getMeeting(projectPath, meetingId, { includeContent: true }),
  };
}

export function bulkUpdateMeetings(projectPath, meetingIds, patch = {}) {
  if (!Array.isArray(meetingIds) || meetingIds.length === 0) {
    return { updatedIds: [] };
  }
  const hasGroupPatch = Object.prototype.hasOwnProperty.call(patch, 'groupId');
  const hasPinnedPatch = Object.prototype.hasOwnProperty.call(patch, 'pinned');
  if (!hasGroupPatch && !hasPinnedPatch) {
    return { updatedIds: [] };
  }

  let targetGroupId = undefined;
  if (hasGroupPatch) {
    targetGroupId = normalizeGroupId(patch.groupId);
    if (targetGroupId !== null) {
      const exists = listGroups(projectPath).some((g) => g.id === targetGroupId);
      if (!exists) {
        throw new Error(`Group not found: ${targetGroupId}`);
      }
    }
  }

  const updatedIds = [];
  const seen = new Set();
  const nowIso = new Date().toISOString();
  for (const rawId of meetingIds) {
    if (typeof rawId !== 'string' || !rawId.trim() || seen.has(rawId.trim())) continue;
    const cleanId = rawId.trim();
    seen.add(cleanId);
    const meetingDir = resolveMeetingDir(projectPath, cleanId);
    const metaPath = path.join(meetingDir, 'meeting.json');
    const current = readJsonSafe(metaPath, null);
    if (!current) continue;
    const next = {
      ...current,
      ...(hasGroupPatch ? { groupId: targetGroupId } : {}),
      ...(hasPinnedPatch ? { pinned: Boolean(patch.pinned) } : {}),
      updatedAt: nowIso,
    };
    writeJsonAtomic(metaPath, next);
    updatedIds.push(cleanId);
  }
  return { updatedIds };
}

export function deleteMeeting(projectPath, meetingId) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  if (!fs.existsSync(meetingDir)) return { deleted: false };
  fs.rmSync(meetingDir, { recursive: true, force: true });
  return { deleted: true, id: meetingId };
}

export const DEFAULT_INLINE_AUDIO_MAX_BYTES = 25 * 1024 * 1024;

export function readMeetingAudioBase64(
  projectPath,
  meetingId,
  fileName,
  maxBytes = DEFAULT_INLINE_AUDIO_MAX_BYTES
) {
  const meetingDir = resolveMeetingDir(projectPath, meetingId);
  const baseName = path.basename(String(fileName || ''));
  if (!baseName || baseName !== fileName) {
    throw new Error('Invalid audio fileName.');
  }
  const ext = path.extname(baseName).toLowerCase();
  if (!ALLOWED_AUDIO_EXTS.has(ext)) {
    throw new Error(`Unsupported audio file type: ${ext}`);
  }
  const fullPath = path.join(meetingDir, 'audio', baseName);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Audio file not found: ${baseName}`);
  }
  const stat = fs.statSync(fullPath);
  if (stat.size > maxBytes) {
    throw new Error(
      `Audio file (${Math.round(stat.size / 1024 / 1024)} MB) exceeds inline playback limit (${Math.round(maxBytes / 1024 / 1024)} MB).`
    );
  }
  const mimeMap = {
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.webm': 'audio/webm',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
    '.caf': 'audio/x-caf',
  };
  const base64 = fs.readFileSync(fullPath).toString('base64');
  return {
    fileName: baseName,
    mimeType: mimeMap[ext] || 'audio/mp4',
    sizeBytes: stat.size,
    dataUrl: `data:${mimeMap[ext] || 'audio/mp4'};base64,${base64}`,
  };
}
