import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { detectAudioConverter } from './meeting-config.mjs';
import { probeAudioDurationSec } from './recorder-manager.mjs';
import { buildAgentBatchTranscriptPrompt, buildAgentSummaryPrompt } from './transcribe-manager.mjs';

/**
 * Hard per-request inline media budget enforced by Antigravity backend (`mediaresolve`):
 * 25,165,824 bytes (24 MiB) cumulative across all messages in a single conversation.
 */
export const AGY_HARD_INLINE_MEDIA_LIMIT_BYTES = 24 * 1024 * 1024;

/**
 * Conservative per-session raw audio budget (12 MiB raw ≈ 16 MiB base64),
 * leaving generous headroom below the 24 MiB hard limit.
 */
export const DEFAULT_AGY_MAX_BATCH_BYTES = 12 * 1024 * 1024;

/**
 * Any single audio file above 10 MiB is compacted/split into smaller segments
 * so no single `read_file` call can approach the 24 MiB request budget.
 */
export const DEFAULT_AGY_MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Cap audio file count per agy session to keep conversation turns short and
 * avoid output truncation when saving structured transcript segments.
 */
export const DEFAULT_AGY_MAX_FILES_PER_BATCH = 8;

/**
 * Default segment duration when splitting oversized audio files (5 minutes ≈ 1.8 MB at 48 kbps AAC).
 */
export const DEFAULT_SPLIT_SLICE_SECONDS = 300;

export function formatBytesMb(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function safeStatSize(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

export function parseWavHeader(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const fileSize = fs.fstatSync(fd).size;
    if (fileSize < 44) return null;

    const riff = Buffer.alloc(12);
    if (fs.readSync(fd, riff, 0, 12, 0) < 12) return null;
    if (riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') {
      return null;
    }

    let offset = 12;
    let fmt = null;
    let dataOffset = -1;
    let dataSize = 0;
    const chunkHeader = Buffer.alloc(8);

    while (offset + 8 <= fileSize) {
      if (fs.readSync(fd, chunkHeader, 0, 8, offset) < 8) break;
      const chunkId = chunkHeader.toString('ascii', 0, 4);
      const chunkSize = chunkHeader.readUInt32LE(4);
      const bodyOffset = offset + 8;

      if (chunkId === 'fmt ' && chunkSize >= 16 && bodyOffset + 16 <= fileSize) {
        const fmtBuf = Buffer.alloc(16);
        fs.readSync(fd, fmtBuf, 0, 16, bodyOffset);
        fmt = {
          audioFormat: fmtBuf.readUInt16LE(0),
          numChannels: fmtBuf.readUInt16LE(2),
          sampleRate: fmtBuf.readUInt32LE(4),
          byteRate: fmtBuf.readUInt32LE(8),
          blockAlign: fmtBuf.readUInt16LE(12),
          bitsPerSample: fmtBuf.readUInt16LE(14),
        };
      } else if (chunkId === 'data') {
        dataOffset = bodyOffset;
        dataSize = Math.min(chunkSize, Math.max(0, fileSize - bodyOffset));
        break;
      }

      const paddedSize = chunkSize + (chunkSize % 2);
      const nextOffset = bodyOffset + paddedSize;
      if (nextOffset <= offset) break;
      offset = nextOffset;
    }

    if (!fmt || dataOffset < 0 || dataSize <= 0 || fmt.byteRate <= 0 || fmt.blockAlign <= 0) {
      return null;
    }
    // Only PCM (1) or IEEE Float (3) raw WAVs can be byte-sliced safely
    if (fmt.audioFormat !== 1 && fmt.audioFormat !== 3) {
      return null;
    }

    return {
      ...fmt,
      dataOffset,
      dataSize,
      durationSec: Math.round((dataSize / fmt.byteRate) * 10) / 10,
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function buildPcmWavHeader(fmt, dataBytes) {
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0, 4, 'ascii');
  hdr.writeUInt32LE(36 + dataBytes, 4);
  hdr.write('WAVE', 8, 4, 'ascii');
  hdr.write('fmt ', 12, 4, 'ascii');
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(fmt.audioFormat, 20);
  hdr.writeUInt16LE(fmt.numChannels, 22);
  hdr.writeUInt32LE(fmt.sampleRate, 24);
  hdr.writeUInt32LE(fmt.byteRate, 28);
  hdr.writeUInt16LE(fmt.blockAlign, 32);
  hdr.writeUInt16LE(fmt.bitsPerSample, 34);
  hdr.write('data', 36, 4, 'ascii');
  hdr.writeUInt32LE(dataBytes, 40);
  return hdr;
}

/**
 * Zero-dependency streaming PCM WAV slicer.
 * Splits a large WAV file into aligned time slices without loading the full file into memory.
 */
export function slicePcmWavFile(
  wavPath,
  outDir,
  { prefix = 'chunk-001', sliceSeconds = DEFAULT_SPLIT_SLICE_SECONDS, baseStartSec = 0 } = {}
) {
  const info = parseWavHeader(wavPath);
  if (!info) return [];

  const targetSliceSec = Math.max(10, Number(sliceSeconds) || DEFAULT_SPLIT_SLICE_SECONDS);
  const rawSliceBytes = Math.floor(targetSliceSec * info.byteRate);
  const alignedSliceBytes = Math.max(
    info.blockAlign,
    Math.floor(rawSliceBytes / info.blockAlign) * info.blockAlign
  );

  fs.mkdirSync(outDir, { recursive: true });
  const parts = [];
  const copyBuf = Buffer.alloc(1024 * 1024);
  const inFd = fs.openSync(wavPath, 'r');

  try {
    let writtenOffset = 0;
    let partIndex = 0;
    while (writtenOffset < info.dataSize) {
      partIndex += 1;
      const remaining = info.dataSize - writtenOffset;
      const partBytes = Math.min(alignedSliceBytes, remaining);
      const outPath = path.join(outDir, `${prefix}-part-${String(partIndex).padStart(3, '0')}.wav`);
      const outFd = fs.openSync(outPath, 'w');
      try {
        fs.writeSync(outFd, buildPcmWavHeader(info, partBytes));
        let copied = 0;
        while (copied < partBytes) {
          const toRead = Math.min(copyBuf.length, partBytes - copied);
          const n = fs.readSync(inFd, copyBuf, 0, toRead, info.dataOffset + writtenOffset + copied);
          if (n <= 0) break;
          fs.writeSync(outFd, copyBuf, 0, n);
          copied += n;
        }
      } finally {
        fs.closeSync(outFd);
      }

      const startSec = Math.round((baseStartSec + writtenOffset / info.byteRate) * 10) / 10;
      const durSec = Math.round((partBytes / info.byteRate) * 10) / 10;
      const endSec = Math.round((startSec + durSec) * 10) / 10;
      parts.push({
        partIndex,
        path: outPath,
        startSec,
        endSec,
        durationSec: durSec,
        sizeBytes: safeStatSize(outPath),
      });
      writtenOffset += partBytes;
    }
  } finally {
    fs.closeSync(inFd);
  }

  return parts;
}

function encodeToCompactM4a(inputPath, outM4aPath, converter, { spawnSyncFn = spawnSync } = {}) {
  if (!converter) return false;
  if (converter.kind === 'afconvert') {
    const res = spawnSyncFn(
      converter.path,
      ['-f', 'm4af', '-d', 'aac', '-b', '48000', inputPath, outM4aPath],
      { encoding: 'utf-8', timeout: 120_000 }
    );
    return Boolean(res && res.status === 0 && safeStatSize(outM4aPath) > 0);
  }
  if (converter.kind === 'ffmpeg') {
    const res = spawnSyncFn(
      converter.path,
      ['-y', '-i', inputPath, '-c:a', 'aac', '-b:a', '48k', '-ac', '1', '-ar', '16000', outM4aPath],
      { encoding: 'utf-8', timeout: 120_000, windowsHide: true }
    );
    return Boolean(res && res.status === 0 && safeStatSize(outM4aPath) > 0);
  }
  return false;
}

function convertToTempPcmWav(inputPath, outWavPath, converter, { spawnSyncFn = spawnSync } = {}) {
  if (!converter) return false;
  if (converter.kind === 'afconvert') {
    const res = spawnSyncFn(
      converter.path,
      ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', inputPath, outWavPath],
      { encoding: 'utf-8', timeout: 180_000 }
    );
    return Boolean(res && res.status === 0 && safeStatSize(outWavPath) > 0);
  }
  if (converter.kind === 'ffmpeg') {
    const res = spawnSyncFn(
      converter.path,
      ['-y', '-i', inputPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', outWavPath],
      { encoding: 'utf-8', timeout: 180_000, windowsHide: true }
    );
    return Boolean(res && res.status === 0 && safeStatSize(outWavPath) > 0);
  }
  return false;
}

function splitWithFfmpeg(
  inputPath,
  outDir,
  { prefix, sliceSeconds, baseStartSec, converter, pluginDataDir, platform, spawnSyncFn = spawnSync }
) {
  if (!converter || converter.kind !== 'ffmpeg') return [];
  fs.mkdirSync(outDir, { recursive: true });
  const pattern = path.join(outDir, `${prefix}-part-%03d.m4a`);
  const res = spawnSyncFn(
    converter.path,
    [
      '-y',
      '-i',
      inputPath,
      '-f',
      'segment',
      '-segment_time',
      String(Math.max(30, Number(sliceSeconds) || DEFAULT_SPLIT_SLICE_SECONDS)),
      '-segment_start_number',
      '1',
      '-reset_timestamps',
      '1',
      '-c:a',
      'aac',
      '-b:a',
      '48k',
      '-ac',
      '1',
      '-ar',
      '16000',
      pattern,
    ],
    { encoding: 'utf-8', timeout: 300_000, windowsHide: true }
  );
  if (!res || res.status !== 0) return [];

  const matched = fs
    .readdirSync(outDir)
    .filter((f) => f.startsWith(`${prefix}-part-`) && f.endsWith('.m4a'))
    .sort();
  if (matched.length === 0) return [];

  const parts = [];
  let cursorSec = Number(baseStartSec) || 0;
  for (let i = 0; i < matched.length; i += 1) {
    const partPath = path.join(outDir, matched[i]);
    const sizeBytes = safeStatSize(partPath);
    if (sizeBytes <= 0) continue;
    const probedDur = probeAudioDurationSec(partPath, { pluginDataDir, platform });
    const durSec = probedDur > 0 ? probedDur : Math.max(30, Number(sliceSeconds) || DEFAULT_SPLIT_SLICE_SECONDS);
    const startSec = Math.round(cursorSec * 10) / 10;
    const endSec = Math.round((startSec + durSec) * 10) / 10;
    parts.push({
      partIndex: parts.length + 1,
      path: partPath,
      startSec,
      endSec,
      durationSec: durSec,
      sizeBytes,
    });
    cursorSec = endSec;
  }
  return parts;
}

function splitEntryIntoParts(
  entry,
  prepDir,
  {
    converter,
    maxSingleFileBytes,
    sliceSeconds = DEFAULT_SPLIT_SLICE_SECONDS,
    pluginDataDir,
    platform,
    spawnSyncFn = spawnSync,
  }
) {
  const prefix = `chunk-${String(entry.chunkIndex).padStart(3, '0')}`;
  const baseStartSec = Number(entry.startSec) || 0;

  // Path 1: ffmpeg single-command segmented AAC transcode
  if (converter && converter.kind === 'ffmpeg') {
    const ffParts = splitWithFfmpeg(entry.path, prepDir, {
      prefix,
      sliceSeconds,
      baseStartSec,
      converter,
      pluginDataDir,
      platform,
      spawnSyncFn,
    });
    if (ffParts.length > 0) {
      return ffParts.map((p) => ({
        ...entry,
        path: p.path,
        fileName: path.basename(p.path),
        sizeBytes: p.sizeBytes,
        startSec: p.startSec,
        endSec: p.endSec,
        durationSec: p.durationSec,
        partIndex: p.partIndex,
        partCount: ffParts.length,
        isPrepared: true,
      }));
    }
  }

  // Path 2: PCM WAV slicing (+ optional afconvert/ffmpeg AAC encoding per slice)
  let sourceWavPath = null;
  let tempDecodedWav = null;

  if (path.extname(entry.path).toLowerCase() === '.wav' && parseWavHeader(entry.path)) {
    sourceWavPath = entry.path;
  } else if (entry.whisperWavPath && fs.existsSync(entry.whisperWavPath) && parseWavHeader(entry.whisperWavPath)) {
    sourceWavPath = entry.whisperWavPath;
  } else if (converter) {
    fs.mkdirSync(prepDir, { recursive: true });
    tempDecodedWav = path.join(prepDir, `${prefix}-decoded.tmp.wav`);
    if (convertToTempPcmWav(entry.path, tempDecodedWav, converter, { spawnSyncFn })) {
      sourceWavPath = tempDecodedWav;
    }
  }

  if (!sourceWavPath) return null;

  try {
    const wavInfo = parseWavHeader(sourceWavPath);
    if (!wavInfo) return null;

    // When no AAC encoder is available, compute slice duration so each raw WAV slice fits inside maxSingleFileBytes
    const effectiveSliceSec = converter
      ? sliceSeconds
      : Math.max(
          15,
          Math.min(
            sliceSeconds,
            Math.floor((Math.max(256 * 1024, maxSingleFileBytes) * 0.85) / wavInfo.byteRate)
          )
        );

    const wavParts = slicePcmWavFile(sourceWavPath, prepDir, {
      prefix,
      sliceSeconds: effectiveSliceSec,
      baseStartSec,
    });
    if (wavParts.length === 0) return null;

    const finalParts = [];
    for (const part of wavParts) {
      let finalPath = part.path;
      let finalSize = part.sizeBytes;
      if (converter) {
        const m4aPath = part.path.replace(/\.wav$/i, '.m4a');
        if (encodeToCompactM4a(part.path, m4aPath, converter, { spawnSyncFn })) {
          finalPath = m4aPath;
          finalSize = safeStatSize(m4aPath);
          try {
            fs.unlinkSync(part.path);
          } catch {
            // ignore
          }
        }
      }
      finalParts.push({
        ...entry,
        path: finalPath,
        fileName: path.basename(finalPath),
        sizeBytes: finalSize,
        startSec: part.startSec,
        endSec: part.endSec,
        durationSec: part.durationSec,
        partIndex: part.partIndex,
        partCount: wavParts.length,
        isPrepared: true,
      });
    }
    return finalParts;
  } finally {
    if (tempDecodedWav) {
      try {
        if (fs.existsSync(tempDecodedWav)) fs.unlinkSync(tempDecodedWav);
      } catch {
        // ignore
      }
    }
  }
}

export function resolveTargetAudioEntries(meeting, targetChunks = null, { excludeMic = false } = {}) {
  const chunksToUse =
    Array.isArray(targetChunks) && targetChunks.length > 0 ? targetChunks : meeting.chunks || [];
  const relDir = `docs/meetings/${meeting.id}`;

  return chunksToUse
    .map((c) => {
      const file = excludeMic
        ? c.systemFile || c.importFile || (!c.micFile ? c.mixFile : null)
        : c.mixFile || c.importFile || c.micFile || c.systemFile;
      if (!file) return null;
      const fullPath = meeting.audioDir ? path.join(meeting.audioDir, file) : `${relDir}/audio/${file}`;
      const whisperWavPath =
        c.whisperWavFile && meeting.audioDir ? path.join(meeting.audioDir, c.whisperWavFile) : null;
      const startSec = Number.isFinite(Number(c.startSec)) ? Number(c.startSec) : 0;
      const durationSec = Number.isFinite(Number(c.durationSec)) ? Number(c.durationSec) : 0;
      const endSec =
        Number.isFinite(Number(c.endSec)) && Number(c.endSec) > startSec
          ? Number(c.endSec)
          : Math.round((startSec + durationSec) * 10) / 10;
      return {
        chunkIndex: c.chunkIndex,
        sessionIndex: c.sessionIndex || 1,
        startSec,
        endSec,
        durationSec,
        fileName: file,
        path: fullPath,
        whisperWavPath,
        sizeBytes: safeStatSize(fullPath),
        partIndex: 1,
        partCount: 1,
        isPrepared: false,
      };
    })
    .filter(Boolean);
}

/**
 * Greedily packs chronological audio entries into media-budget-safe batches.
 * A chunkIndex is included in `completedChunkIndices` only on the LAST batch
 * containing any part of that chunk, so partial split chunks are never marked done early.
 */
export function packAudioBatches(
  entries,
  {
    maxBatchBytes = DEFAULT_AGY_MAX_BATCH_BYTES,
    maxFilesPerBatch = DEFAULT_AGY_MAX_FILES_PER_BATCH,
  } = {}
) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) return [];

  const byteLimit = Math.max(1, Number(maxBatchBytes) || DEFAULT_AGY_MAX_BATCH_BYTES);
  const fileLimit = Math.max(1, Number(maxFilesPerBatch) || DEFAULT_AGY_MAX_FILES_PER_BATCH);

  const rawBatches = [];
  let current = [];
  let currentBytes = 0;

  for (const entry of list) {
    const entryBytes = Math.max(0, Number(entry.sizeBytes) || 0);
    const wouldExceedBytes = current.length > 0 && currentBytes + entryBytes > byteLimit;
    const wouldExceedCount = current.length >= fileLimit;

    if (wouldExceedBytes || wouldExceedCount) {
      rawBatches.push({ entries: current, totalBytes: currentBytes });
      current = [];
      currentBytes = 0;
    }

    current.push(entry);
    currentBytes += entryBytes;
  }

  if (current.length > 0) {
    rawBatches.push({ entries: current, totalBytes: currentBytes });
  }

  // Track which batch index is the FINAL batch for each chunkIndex
  const lastBatchForChunk = new Map();
  for (let bIdx = 0; bIdx < rawBatches.length; bIdx += 1) {
    for (const entry of rawBatches[bIdx].entries) {
      lastBatchForChunk.set(entry.chunkIndex, bIdx);
    }
  }

  return rawBatches.map((batch, bIdx) => {
    const chunkIndicesInBatch = [...new Set(batch.entries.map((e) => e.chunkIndex))];
    const completedChunkIndices = chunkIndicesInBatch.filter(
      (chunkIdx) => lastBatchForChunk.get(chunkIdx) === bIdx
    );
    return {
      batchIndex: bIdx + 1,
      totalBatches: rawBatches.length,
      entries: batch.entries,
      totalBytes: batch.totalBytes,
      chunkIndicesInBatch,
      completedChunkIndices,
    };
  });
}

function createPrepCleanup(prepDir, audioDir) {
  let cleaned = false;
  return () => {
    if (cleaned || !prepDir) return;
    cleaned = true;
    try {
      if (fs.existsSync(prepDir)) {
        fs.rmSync(prepDir, { recursive: true, force: true });
      }
      const parentPrep = audioDir ? path.join(audioDir, '.native-prep') : null;
      if (parentPrep && fs.existsSync(parentPrep) && fs.readdirSync(parentPrep).length === 0) {
        fs.rmdirSync(parentPrep);
      }
    } catch {
      // ignore cleanup failures
    }
  };
}

/**
 * Plans how an Antigravity Native job should execute through `agy CLI` so no
 * single `agy` conversation ever exceeds the 24 MiB inline media budget.
 *
 * - Short meetings (<= maxBatchBytes & <= maxFilesPerBatch & no oversized single file):
 *   returns `mode: 'single'` (exact 1-step behavior, zero overhead).
 * - Uncompressed WAV meetings (e.g. `excludeMic: true` system.wav) or oversized single files:
 *   compacts/splits into `.native-prep/<runId>/` inside the meeting audio directory.
 * - Large meetings (> maxBatchBytes or > maxFilesPerBatch after prep):
 *   returns `mode: 'batched'` with N media-safe transcribe batches + 1 final text-only summary step.
 */
export function planNativeAgyExecution({
  meeting,
  targetChunks = null,
  templateId,
  incremental = false,
  excludeMic = false,
  customInstructions = '',
  pluginDataDir,
  platform = process.platform,
  maxBatchBytes = DEFAULT_AGY_MAX_BATCH_BYTES,
  maxSingleFileBytes = DEFAULT_AGY_MAX_SINGLE_FILE_BYTES,
  maxFilesPerBatch = DEFAULT_AGY_MAX_FILES_PER_BATCH,
  sliceSeconds = DEFAULT_SPLIT_SLICE_SECONDS,
  converterOverride,
  spawnSyncFn = spawnSync,
} = {}) {
  const originalEntries = resolveTargetAudioEntries(meeting, targetChunks, { excludeMic });
  const totalRawBytes = originalEntries.reduce((sum, e) => sum + e.sizeBytes, 0);

  if (originalEntries.length === 0) {
    return {
      mode: 'single',
      usedPreparedFiles: false,
      compacted: false,
      split: false,
      totalRawBytes: 0,
      preparedTotalBytes: 0,
      prepDir: null,
      cleanup: () => {},
      batches: [],
      singlePrompt: null,
    };
  }

  const hasOversizedFile = originalEntries.some((e) => e.sizeBytes > maxSingleFileBytes);
  const hasWavWhenOverBudget =
    totalRawBytes > maxBatchBytes &&
    originalEntries.some((e) => path.extname(e.path).toLowerCase() === '.wav');

  let prepDir = null;
  let compacted = false;
  let split = false;
  let preparedEntries = originalEntries;

  if ((hasOversizedFile || hasWavWhenOverBudget) && meeting.audioDir) {
    const converter =
      converterOverride !== undefined
        ? converterOverride
        : detectAudioConverter(pluginDataDir, platform);

    const runId = `run-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const candidatePrepDir = path.join(meeting.audioDir, '.native-prep', runId);
    const nextEntries = [];

    for (const entry of originalEntries) {
      const ext = path.extname(entry.path).toLowerCase();
      const isOversized = entry.sizeBytes > maxSingleFileBytes;
      const shouldCompactWav = ext === '.wav' && (hasWavWhenOverBudget || isOversized);

      // Step 1: If it's a WAV (not huge after AAC) and we have an AAC encoder, compact first
      if (shouldCompactWav && !isOversized && converter) {
        fs.mkdirSync(candidatePrepDir, { recursive: true });
        prepDir = candidatePrepDir;
        const outM4a = path.join(
          candidatePrepDir,
          `chunk-${String(entry.chunkIndex).padStart(3, '0')}-compact.m4a`
        );
        if (encodeToCompactM4a(entry.path, outM4a, converter, { spawnSyncFn })) {
          const compactSize = safeStatSize(outM4a);
          if (compactSize > 0 && compactSize < entry.sizeBytes) {
            compacted = true;
            nextEntries.push({
              ...entry,
              path: outM4a,
              fileName: path.basename(outM4a),
              sizeBytes: compactSize,
              isPrepared: true,
            });
            continue;
          }
        }
      }

      // Step 2: Oversized single file -> compact if WAV shrinks under limit, else split into parts
      if (isOversized) {
        fs.mkdirSync(candidatePrepDir, { recursive: true });
        prepDir = candidatePrepDir;

        if (ext === '.wav' && converter) {
          const outM4a = path.join(
            candidatePrepDir,
            `chunk-${String(entry.chunkIndex).padStart(3, '0')}-compact.m4a`
          );
          if (encodeToCompactM4a(entry.path, outM4a, converter, { spawnSyncFn })) {
            const compactSize = safeStatSize(outM4a);
            if (compactSize > 0 && compactSize <= maxSingleFileBytes) {
              compacted = true;
              nextEntries.push({
                ...entry,
                path: outM4a,
                fileName: path.basename(outM4a),
                sizeBytes: compactSize,
                isPrepared: true,
              });
              continue;
            }
            // Still larger than maxSingleFileBytes -> delete and fall through to split
            try {
              fs.unlinkSync(outM4a);
            } catch {
              // ignore
            }
          }
        }

        const parts = splitEntryIntoParts(entry, candidatePrepDir, {
          converter,
          maxSingleFileBytes,
          sliceSeconds,
          pluginDataDir,
          platform,
          spawnSyncFn,
        });
        if (parts && parts.length > 0) {
          split = true;
          if (converter) compacted = true;
          nextEntries.push(...parts);
          continue;
        }
      }

      nextEntries.push(entry);
    }

    preparedEntries = nextEntries;
    if (!compacted && !split && prepDir) {
      createPrepCleanup(prepDir, meeting.audioDir)();
      prepDir = null;
    }
  }

  const cleanup = createPrepCleanup(prepDir, meeting.audioDir);
  const preparedTotalBytes = preparedEntries.reduce((sum, e) => sum + e.sizeBytes, 0);
  const batches = packAudioBatches(preparedEntries, { maxBatchBytes, maxFilesPerBatch });
  const usedPreparedFiles = compacted || split;

  if (batches.length <= 1) {
    const singlePrompt = usedPreparedFiles
      ? buildAgentSummaryPrompt({
          meeting,
          templateId,
          mode: 'antigravity_native',
          overrideEntries: preparedEntries,
          incremental,
          excludeMic,
          customInstructions,
        })
      : null;

    return {
      mode: 'single',
      usedPreparedFiles,
      compacted,
      split,
      totalRawBytes,
      preparedTotalBytes,
      prepDir,
      cleanup,
      batches,
      singlePrompt,
    };
  }

  const batchSteps = batches.map((batch, idx) => {
    const isFirstBatch = idx === 0;
    const append = incremental || !isFirstBatch;
    const preserveExisting = append;
    return {
      kind: 'transcribe_batch',
      batchIndex: batch.batchIndex,
      totalBatches: batch.totalBatches,
      entries: batch.entries,
      totalBytes: batch.totalBytes,
      chunkIndicesInBatch: batch.chunkIndicesInBatch,
      completedChunkIndices: batch.completedChunkIndices,
      prompt: buildAgentBatchTranscriptPrompt({
        meeting,
        entries: batch.entries,
        batchIndex: batch.batchIndex,
        totalBatches: batch.totalBatches,
        append,
        preserveExisting,
        completedChunkIndices: batch.completedChunkIndices,
        excludeMic,
        customInstructions,
      }),
    };
  });

  return {
    mode: 'batched',
    usedPreparedFiles,
    compacted,
    split,
    totalRawBytes,
    preparedTotalBytes,
    prepDir,
    cleanup,
    batches,
    batchSteps,
    templateId: templateId || meeting.template,
    customInstructions,
  };
}
