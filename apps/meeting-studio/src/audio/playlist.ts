import type { AudioChunk } from '../schema/meeting-schema';

export interface PlayableChunkEntry {
  index: number;
  chunkIndex: number;
  sessionIndex: number;
  fileName: string;
  globalStartSec: number;
  durationSec: number;
  globalEndSec: number;
  isRoundStart: boolean;
}

export interface UnifiedPlaylist {
  entries: PlayableChunkEntry[];
  totalDurationSec: number;
  hasMultipleRounds: boolean;
}

export interface LocatedTimelinePosition {
  entryIndex: number;
  entry: PlayableChunkEntry;
  localSec: number;
  clampedGlobalSec: number;
}

/**
 * Resolve the primary playable file for a chunk in priority order:
 * mixFile -> importFile -> micFile -> systemFile.
 * Respects explicit `*Exists === false` flags when present.
 */
export function resolvePrimaryAudioFile(chunk: AudioChunk): string | null {
  if (chunk.mixFile && chunk.mixExists !== false) return chunk.mixFile;
  if (chunk.importFile && chunk.importExists !== false) return chunk.importFile;
  if (chunk.micFile && chunk.micExists !== false) return chunk.micFile;
  if (chunk.systemFile && chunk.systemExists !== false) return chunk.systemFile;
  return null;
}

function resolveChunkDuration(
  chunk: AudioChunk,
  fileName: string,
  durationOverrides?: Record<string, number>
): number {
  const override = durationOverrides?.[fileName];
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return Math.round(override * 10) / 10;
  }
  if (typeof chunk.durationSec === 'number' && Number.isFinite(chunk.durationSec) && chunk.durationSec > 0) {
    return Math.round(chunk.durationSec * 10) / 10;
  }
  const span = (Number(chunk.endSec) || 0) - (Number(chunk.startSec) || 0);
  if (Number.isFinite(span) && span > 0) {
    return Math.round(span * 10) / 10;
  }
  return 0;
}

/**
 * Build a single continuous timeline across all playable chunks and recording rounds.
 */
export function buildUnifiedPlaylist(
  chunks: AudioChunk[],
  durationOverrides?: Record<string, number>
): UnifiedPlaylist {
  const sorted = [...(Array.isArray(chunks) ? chunks : [])].sort(
    (a, b) => (a.sessionIndex || 1) - (b.sessionIndex || 1) || a.chunkIndex - b.chunkIndex
  );

  const entries: PlayableChunkEntry[] = [];
  const sessions = new Set<number>();
  let cursor = 0;

  for (const chunk of sorted) {
    const fileName = resolvePrimaryAudioFile(chunk);
    if (!fileName) continue;

    const sessionIndex = chunk.sessionIndex || 1;
    const durationSec = resolveChunkDuration(chunk, fileName, durationOverrides);
    const globalStartSec = Math.round(cursor * 10) / 10;
    const globalEndSec = Math.round((cursor + durationSec) * 10) / 10;
    const prev = entries.at(-1);
    const isRoundStart = Boolean(prev && prev.sessionIndex !== sessionIndex);

    entries.push({
      index: entries.length,
      chunkIndex: chunk.chunkIndex,
      sessionIndex,
      fileName,
      globalStartSec,
      durationSec,
      globalEndSec,
      isRoundStart,
    });

    sessions.add(sessionIndex);
    cursor += durationSec;
  }

  return {
    entries,
    totalDurationSec: Math.round(cursor * 10) / 10,
    hasMultipleRounds: sessions.size > 1,
  };
}

/**
 * Map a global timeline position (seconds from 00:00) to the target chunk index and local offset.
 */
export function locateGlobalTime(
  playlist: UnifiedPlaylist,
  globalSec: number
): LocatedTimelinePosition | null {
  const { entries, totalDurationSec } = playlist;
  if (entries.length === 0) return null;

  const safeGlobal = Number.isFinite(globalSec) ? globalSec : 0;
  const clampedGlobalSec = Math.max(0, Math.min(totalDurationSec, safeGlobal));

  if (totalDurationSec <= 0) {
    return {
      entryIndex: 0,
      entry: entries[0],
      localSec: 0,
      clampedGlobalSec: 0,
    };
  }

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const isLast = i === entries.length - 1;
    if (clampedGlobalSec < entry.globalEndSec || isLast) {
      const localSec = Math.max(0, Math.min(entry.durationSec, clampedGlobalSec - entry.globalStartSec));
      return {
        entryIndex: i,
        entry,
        localSec,
        clampedGlobalSec,
      };
    }
  }

  const last = entries[entries.length - 1];
  return {
    entryIndex: entries.length - 1,
    entry: last,
    localSec: last.durationSec,
    clampedGlobalSec: totalDurationSec,
  };
}

/**
 * Convert a base64 data URL into a Blob URL for smoother HTML5 audio seeking and lower memory overhead.
 * Falls back to the original data URL in environments without URL.createObjectURL (e.g. minimal jsdom).
 */
export function dataUrlToBlobUrl(
  dataUrl: string,
  fallbackMime = 'audio/mp4'
): { url: string; isBlob: boolean } {
  if (
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Blob === 'undefined' ||
    typeof atob !== 'function'
  ) {
    return { url: dataUrl, isBlob: false };
  }
  const match = /^data:([^;,]+)?;base64,(.*)$/i.exec(dataUrl);
  if (!match) {
    return { url: dataUrl, isBlob: false };
  }
  try {
    const mimeType = match[1] || fallbackMime;
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType });
    return { url: URL.createObjectURL(blob), isBlob: true };
  } catch {
    return { url: dataUrl, isBlob: false };
  }
}
