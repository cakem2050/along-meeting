import { describe, expect, it } from 'vitest';
import type { AudioChunk } from '../schema/meeting-schema';
import {
  buildUnifiedPlaylist,
  locateGlobalTime,
  resolvePrimaryAudioFile,
} from './playlist';

function makeChunk(overrides: Partial<AudioChunk> & { chunkIndex: number }): AudioChunk {
  return {
    sessionIndex: 1,
    startSec: 0,
    endSec: 300,
    durationSec: 300,
    ...overrides,
  };
}

describe('Unified audio playlist utilities', () => {
  it('resolves primary playable file in priority order while skipping explicitly missing files', () => {
    expect(
      resolvePrimaryAudioFile(
        makeChunk({
          chunkIndex: 1,
          mixFile: 'chunk-001-mix.m4a',
          micFile: 'chunk-001-mic.wav',
          mixExists: true,
          micExists: true,
        })
      )
    ).toBe('chunk-001-mix.m4a');

    expect(
      resolvePrimaryAudioFile(
        makeChunk({
          chunkIndex: 1,
          mixFile: 'chunk-001-mix.m4a',
          mixExists: false,
          micFile: 'chunk-001-mic.wav',
          micExists: true,
        })
      )
    ).toBe('chunk-001-mic.wav');

    expect(
      resolvePrimaryAudioFile(
        makeChunk({
          chunkIndex: 2,
          importFile: 'chunk-002-import.mp3',
          importExists: true,
        })
      )
    ).toBe('chunk-002-import.mp3');

    expect(
      resolvePrimaryAudioFile(
        makeChunk({
          chunkIndex: 3,
          mixFile: 'chunk-003-mix.m4a',
          mixExists: false,
        })
      )
    ).toBeNull();
  });

  it('stitches chunks across multiple rounds in sorted order with cumulative offsets and round markers', () => {
    const playlist = buildUnifiedPlaylist([
      makeChunk({
        chunkIndex: 3,
        sessionIndex: 2,
        startSec: 0,
        endSec: 120,
        durationSec: 120,
        mixFile: 'chunk-003-mix.m4a',
      }),
      makeChunk({
        chunkIndex: 2,
        sessionIndex: 1,
        startSec: 300,
        endSec: 480,
        durationSec: 180,
        mixFile: 'chunk-002-mix.m4a',
      }),
      makeChunk({
        chunkIndex: 1,
        sessionIndex: 1,
        startSec: 0,
        endSec: 300,
        durationSec: 300,
        mixFile: 'chunk-001-mix.m4a',
      }),
    ]);

    expect(playlist.hasMultipleRounds).toBe(true);
    expect(playlist.totalDurationSec).toBe(600);
    expect(playlist.entries.map((e) => e.chunkIndex)).toEqual([1, 2, 3]);
    expect(playlist.entries[0]).toMatchObject({
      globalStartSec: 0,
      globalEndSec: 300,
      isRoundStart: false,
    });
    expect(playlist.entries[1]).toMatchObject({
      globalStartSec: 300,
      globalEndSec: 480,
      isRoundStart: false,
    });
    expect(playlist.entries[2]).toMatchObject({
      globalStartSec: 480,
      globalEndSec: 600,
      isRoundStart: true,
    });
  });

  it('refines chunk durations using loadedmetadata overrides', () => {
    const playlist = buildUnifiedPlaylist(
      [
        makeChunk({ chunkIndex: 1, durationSec: 0, startSec: 0, endSec: 0, importFile: 'part1.mp3' }),
        makeChunk({ chunkIndex: 2, durationSec: 100, importFile: 'part2.mp3' }),
      ],
      { 'part1.mp3': 75.4 }
    );

    expect(playlist.entries[0].durationSec).toBe(75.4);
    expect(playlist.entries[1].globalStartSec).toBe(75.4);
    expect(playlist.totalDurationSec).toBe(175.4);
  });

  it('locates global timestamps accurately across chunk boundaries and clamps out-of-range values', () => {
    const playlist = buildUnifiedPlaylist([
      makeChunk({ chunkIndex: 1, durationSec: 300, mixFile: 'c1.m4a' }),
      makeChunk({ chunkIndex: 2, durationSec: 180, mixFile: 'c2.m4a' }),
      makeChunk({ chunkIndex: 3, durationSec: 120, mixFile: 'c3.m4a' }),
    ]);

    expect(locateGlobalTime(playlist, -10)).toMatchObject({
      entryIndex: 0,
      localSec: 0,
      clampedGlobalSec: 0,
    });
    expect(locateGlobalTime(playlist, 300)).toMatchObject({
      entryIndex: 1,
      localSec: 0,
      clampedGlobalSec: 300,
    });
    expect(locateGlobalTime(playlist, 510)).toMatchObject({
      entryIndex: 2,
      localSec: 30,
      clampedGlobalSec: 510,
    });
    expect(locateGlobalTime(playlist, 9999)).toMatchObject({
      entryIndex: 2,
      localSec: 120,
      clampedGlobalSec: 600,
    });
  });
});
