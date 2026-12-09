import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDemoSnapshot } from '../demo-fixture';
import type { MeetingItem } from '../schema/meeting-schema';
import { UnifiedAudioPlayer } from './UnifiedAudioPlayer';

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function buildMultiChunkMeeting(): MeetingItem {
  const base = buildDemoSnapshot('default').selectedMeeting!;
  return {
    ...base,
    durationSec: 600,
    sessions: [
      { sessionIndex: 1, source: 'both', recordedAt: '2026-12-03T09:00:00.000Z', durationSec: 480 },
      { sessionIndex: 2, source: 'mic', recordedAt: '2026-12-03T10:00:00.000Z', durationSec: 120 },
    ],
    chunks: [
      {
        chunkIndex: 1,
        sessionIndex: 1,
        startSec: 0,
        endSec: 300,
        durationSec: 300,
        mixFile: 'chunk-001-mix.m4a',
        mixExists: true,
      },
      {
        chunkIndex: 2,
        sessionIndex: 1,
        startSec: 300,
        endSec: 480,
        durationSec: 180,
        mixFile: 'chunk-002-mix.m4a',
        mixExists: true,
      },
      {
        chunkIndex: 3,
        sessionIndex: 2,
        startSec: 0,
        endSec: 120,
        durationSec: 120,
        mixFile: 'chunk-003-mix.m4a',
        mixExists: true,
      },
    ],
  };
}

describe('UnifiedAudioPlayer', () => {
  let playSpy: ReturnType<typeof vi.spyOn>;
  let pauseSpy: ReturnType<typeof vi.spyOn>;
  let loadSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    playSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'play')
      .mockImplementation(() => Promise.resolve());
    pauseSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    loadSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    playSpy.mockRestore();
    pauseSpy.mockRestore();
    loadSpy.mockRestore();
  });

  it('lazy-loads on mount, plays from chunk 1, preloads chunk 2, and advances seamlessly through all chunks', async () => {
    const meeting = buildMultiChunkMeeting();
    const readAudio = vi.fn().mockImplementation(async ({ fileName }: { fileName: string }) => ({
      fileName,
      mimeType: 'audio/mp4',
      sizeBytes: 1024,
      dataUrl: `data:audio/mp4;base64,AAAA`,
    }));

    const { container } = render(
      <UnifiedAudioPlayer
        meeting={meeting}
        projectPath="/tmp/proj"
        readAudio={readAudio}
        playRequest={null}
        formatTime={formatTime}
      />
    );

    // Zero audio fetches before user interaction, timeline already displays total duration (10:00)
    expect(readAudio).not.toHaveBeenCalled();
    expect(screen.getByText('00:00 / 10:00')).toBeInTheDocument();

    // Click Play -> loads Chunk #1 and immediately preloads Chunk #2
    fireEvent.click(screen.getByRole('button', { name: 'ฟังเสียงประชุม' }));

    await waitFor(() => {
      expect(readAudio).toHaveBeenCalledWith({
        projectPath: '/tmp/proj',
        meetingId: meeting.id,
        fileName: 'chunk-001-mix.m4a',
      });
      expect(readAudio).toHaveBeenCalledWith({
        projectPath: '/tmp/proj',
        meetingId: meeting.id,
        fileName: 'chunk-002-mix.m4a',
      });
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'พักเสียงประชุม' })).toBeInTheDocument();

    const audioEl = container.querySelector('audio')!;

    // Chunk #1 ends -> auto-advances to Chunk #2 (from cache) and preloads Chunk #3
    fireEvent.ended(audioEl);

    await waitFor(() => {
      expect(readAudio).toHaveBeenCalledWith({
        projectPath: '/tmp/proj',
        meetingId: meeting.id,
        fileName: 'chunk-003-mix.m4a',
      });
    });
    // Chunk #2 was already cached so total calls = 3 (c1, c2, c3)
    expect(readAudio).toHaveBeenCalledTimes(3);
    expect(screen.getByText('รอบ 1 · #2')).toBeInTheDocument();

    // Chunk #2 ends -> auto-advances to Chunk #3 (Round 2)
    fireEvent.ended(audioEl);
    await waitFor(() => {
      expect(screen.getByText('รอบ 2 · #3')).toBeInTheDocument();
    });

    // Final Chunk #3 ends -> stops cleanly at 10:00
    fireEvent.ended(audioEl);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'ฟังเสียงประชุม' })).toBeInTheDocument();
      expect(screen.getByText('10:00 / 10:00')).toBeInTheDocument();
    });

    // Clicking Play again at the end restarts from 00:00 (Chunk #1 from cache!)
    fireEvent.click(screen.getByRole('button', { name: 'ฟังเสียงประชุม' }));
    await waitFor(() => {
      expect(screen.getByText('รอบ 1 · #1')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'พักเสียงประชุม' })).toBeInTheDocument();
    });
    // Still only 3 MCP fetches because Chunk #1 was cached
    expect(readAudio).toHaveBeenCalledTimes(3);
  });

  it('seeks across chunks via the unified scrubber and ±15s buttons, and cycles playback speed', async () => {
    const meeting = buildMultiChunkMeeting();
    const readAudio = vi.fn().mockImplementation(async ({ fileName }: { fileName: string }) => ({
      fileName,
      mimeType: 'audio/mp4',
      sizeBytes: 1024,
      dataUrl: `data:audio/mp4;base64,AAAA`,
    }));

    const { container } = render(
      <UnifiedAudioPlayer
        meeting={meeting}
        projectPath="/tmp/proj"
        readAudio={readAudio}
        playRequest={null}
        formatTime={formatTime}
      />
    );

    const slider = screen.getByRole('slider', { name: 'แถบเวลาเสียงประชุม' });
    // Jump directly into Round 2 Chunk #3 (global 490s -> local 10s)
    fireEvent.change(slider, { target: { value: '490' } });

    await waitFor(() => {
      expect(readAudio).toHaveBeenCalledWith({
        projectPath: '/tmp/proj',
        meetingId: meeting.id,
        fileName: 'chunk-003-mix.m4a',
      });
      expect(screen.getByText('รอบ 2 · #3')).toBeInTheDocument();
    });

    const audioEl = container.querySelector('audio')!;
    expect(audioEl.currentTime).toBe(10);

    // Rewind 15s -> crosses boundary backwards into Chunk #2 (global 475s -> local 175s)
    fireEvent.click(screen.getByRole('button', { name: 'ย้อนกลับ 15 วินาที' }));
    await waitFor(() => {
      expect(readAudio).toHaveBeenCalledWith({
        projectPath: '/tmp/proj',
        meetingId: meeting.id,
        fileName: 'chunk-002-mix.m4a',
      });
      expect(screen.getByText('รอบ 1 · #2')).toBeInTheDocument();
    });
    expect(audioEl.currentTime).toBe(175);

    // Cycle playback speed: 1x -> 1.25x -> 1.5x -> 2x -> 1x
    const speedBtn = screen.getByRole('button', { name: 'ความเร็วการเล่น' });
    expect(speedBtn).toHaveTextContent('1x');
    fireEvent.click(speedBtn);
    expect(speedBtn).toHaveTextContent('1.25x');
    expect(audioEl.playbackRate).toBe(1.25);
    fireEvent.click(speedBtn);
    expect(speedBtn).toHaveTextContent('1.5x');
    fireEvent.click(speedBtn);
    expect(speedBtn).toHaveTextContent('2x');
    fireEvent.click(speedBtn);
    expect(speedBtn).toHaveTextContent('1x');
  });

  it('notifies and skips automatically when a middle chunk fails to load', async () => {
    const meeting = buildMultiChunkMeeting();
    const onNotify = vi.fn();
    const onError = vi.fn();
    const readAudio = vi.fn().mockImplementation(async ({ fileName }: { fileName: string }) => {
      if (fileName === 'chunk-002-mix.m4a') {
        throw new Error('Audio file not found: chunk-002-mix.m4a');
      }
      return {
        fileName,
        mimeType: 'audio/mp4',
        sizeBytes: 1024,
        dataUrl: 'data:audio/mp4;base64,AAAA',
      };
    });

    const { container } = render(
      <UnifiedAudioPlayer
        meeting={meeting}
        projectPath="/tmp/proj"
        readAudio={readAudio}
        playRequest={null}
        onNotify={onNotify}
        onError={onError}
        formatTime={formatTime}
      />
    );

    // Start playing Chunk #1
    fireEvent.click(screen.getByRole('button', { name: 'ฟังเสียงประชุม' }));
    await waitFor(() => {
      expect(screen.getByText('รอบ 1 · #1')).toBeInTheDocument();
    });

    // End Chunk #1 -> Chunk #2 fails -> skips automatically to Chunk #3 with toast
    fireEvent.ended(container.querySelector('audio')!);

    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('ข้าม Chunk #2'));
      expect(screen.getByText('รอบ 2 · #3')).toBeInTheDocument();
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it('starts from a specific chunk requested via playRequest and continues playing to subsequent chunks', async () => {
    const meeting = buildMultiChunkMeeting();
    const readAudio = vi.fn().mockImplementation(async ({ fileName }: { fileName: string }) => ({
      fileName,
      mimeType: 'audio/mp4',
      sizeBytes: 1024,
      dataUrl: 'data:audio/mp4;base64,AAAA',
    }));

    const { container, rerender } = render(
      <UnifiedAudioPlayer
        meeting={meeting}
        projectPath="/tmp/proj"
        readAudio={readAudio}
        playRequest={null}
        formatTime={formatTime}
      />
    );

    // External request from Audio tab to play Chunk #2
    rerender(
      <UnifiedAudioPlayer
        meeting={meeting}
        projectPath="/tmp/proj"
        readAudio={readAudio}
        playRequest={{ chunkIndex: 2, seq: 1 }}
        formatTime={formatTime}
      />
    );

    await waitFor(() => {
      expect(readAudio).toHaveBeenCalledWith({
        projectPath: '/tmp/proj',
        meetingId: meeting.id,
        fileName: 'chunk-002-mix.m4a',
      });
      expect(screen.getByText('รอบ 1 · #2')).toBeInTheDocument();
    });

    // When Chunk #2 ends, continues to Chunk #3 automatically
    fireEvent.ended(container.querySelector('audio')!);
    await waitFor(() => {
      expect(screen.getByText('รอบ 2 · #3')).toBeInTheDocument();
    });
  });
});
