import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import {
  buildUnifiedPlaylist,
  dataUrlToBlobUrl,
  locateGlobalTime,
  type PlayableChunkEntry,
} from '../audio/playlist';
import type { MeetingBridge } from '../bridge/meeting-bridge';
import type { MeetingItem } from '../schema/meeting-schema';
import { Forward15Icon, PauseIcon, PlayIcon, Rewind15Icon } from './Icons';

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;
const SKIP_SECONDS = 15;
const PRELOAD_LEAD_SECONDS = 20;

export interface ActiveAudioChunkState {
  chunkIndex: number | null;
  fileName: string | null;
  isPlaying: boolean;
  isLoading: boolean;
}

export interface ChunkPlayRequest {
  chunkIndex: number;
  seq: number;
}

export interface UnifiedAudioPlayerProps {
  meeting: MeetingItem;
  projectPath?: string;
  readAudio: MeetingBridge['readAudio'];
  playRequest: ChunkPlayRequest | null;
  onActiveChunkChange?: (state: ActiveAudioChunkState) => void;
  onNotify?: (message: string) => void;
  onError?: (message: string) => void;
  formatTime: (sec: number) => string;
  trailingSlot?: ReactNode;
}

interface CachedAudioResource {
  url: string;
  isBlob: boolean;
}

function revokeCachedResource(res: CachedAudioResource | undefined) {
  if (res?.isBlob && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(res.url);
    } catch {
      // ignore revoke errors
    }
  }
}

export function UnifiedAudioPlayer({
  meeting,
  projectPath,
  readAudio,
  playRequest,
  onActiveChunkChange,
  onNotify,
  onError,
  formatTime,
  trailingSlot,
}: UnifiedAudioPlayerProps) {
  const [durationOverrides, setDurationOverrides] = useState<Record<string, number>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [currentLocalSec, setCurrentLocalSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loadingChunkIndex, setLoadingChunkIndex] = useState<number | null>(null);
  const [hasLoadedAny, setHasLoadedAny] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [scrubbingSec, setScrubbingSec] = useState<number | null>(null);

  const playlist = useMemo(
    () => buildUnifiedPlaylist(meeting.chunks, durationOverrides),
    [meeting.chunks, durationOverrides]
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobCacheRef = useRef<Map<string, CachedAudioResource>>(new Map());
  const inFlightRef = useRef<Map<string, Promise<CachedAudioResource>>>(new Map());
  const preloadAttemptedRef = useRef<Set<string>>(new Set());
  const requestTokenRef = useRef(0);
  const meetingIdRef = useRef(meeting.id);
  const playlistRef = useRef(playlist);
  const activeIndexRef = useRef(activeIndex);
  const isPlayingRef = useRef(isPlaying);
  const hasLoadedAnyRef = useRef(hasLoadedAny);
  const playbackRateRef = useRef(playbackRate);
  const loadedFileNameRef = useRef<string | null>(null);
  const pendingSeekLocalRef = useRef<number | null>(null);
  const isTransitioningRef = useRef(false);
  const isPointerScrubbingRef = useRef(false);
  const lastHandledPlaySeqRef = useRef(0);

  playlistRef.current = playlist;
  activeIndexRef.current = activeIndex;
  isPlayingRef.current = isPlaying;
  hasLoadedAnyRef.current = hasLoadedAny;
  playbackRateRef.current = playbackRate;

  const clearAudioCache = useCallback(() => {
    for (const res of blobCacheRef.current.values()) {
      revokeCachedResource(res);
    }
    blobCacheRef.current.clear();
    inFlightRef.current.clear();
    preloadAttemptedRef.current.clear();
    loadedFileNameRef.current = null;
  }, []);

  // Reset player state and revoke cached Blob URLs when switching meetings or deleting audio
  useEffect(() => {
    meetingIdRef.current = meeting.id;
    requestTokenRef.current += 1;
    pendingSeekLocalRef.current = null;
    isPointerScrubbingRef.current = false;

    const audio = audioRef.current;
    if (audio && audio.getAttribute('src')) {
      try {
        audio.pause();
      } catch {
        // ignore pause errors in test environments
      }
      audio.removeAttribute('src');
      if (typeof audio.load === 'function') {
        try {
          audio.load();
        } catch {
          // ignore load errors in jsdom
        }
      }
    }

    clearAudioCache();
    setDurationOverrides({});
    setActiveIndex(0);
    setCurrentLocalSec(0);
    setIsPlaying(false);
    setLoadingChunkIndex(null);
    setHasLoadedAny(false);
    setScrubbingSec(null);
  }, [meeting.id, meeting.hasAudioFiles, clearAudioCache]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      requestTokenRef.current += 1;
      const audio = audioRef.current;
      if (audio && audio.getAttribute('src')) {
        try {
          audio.pause();
        } catch {
          // ignore
        }
      }
      clearAudioCache();
    };
  }, [clearAudioCache]);

  // Keep activeIndex in bounds if chunks shrink
  useEffect(() => {
    if (playlist.entries.length === 0) {
      setActiveIndex(0);
      setCurrentLocalSec(0);
      setIsPlaying(false);
    } else if (activeIndex >= playlist.entries.length) {
      setActiveIndex(playlist.entries.length - 1);
      setCurrentLocalSec(0);
    }
  }, [playlist.entries.length, activeIndex]);

  // Report active chunk state to parent (e.g. Audio tab row highlight)
  const activeEntry = playlist.entries[activeIndex] || null;
  useEffect(() => {
    if (!onActiveChunkChange) return;
    const isActive = hasLoadedAny || loadingChunkIndex !== null;
    onActiveChunkChange({
      chunkIndex: isActive ? (loadingChunkIndex ?? activeEntry?.chunkIndex ?? null) : null,
      fileName: isActive ? (activeEntry?.fileName ?? null) : null,
      isPlaying,
      isLoading: loadingChunkIndex !== null,
    });
  }, [onActiveChunkChange, hasLoadedAny, loadingChunkIndex, activeEntry, isPlaying]);

  const fetchChunkResource = useCallback(
    async (entry: PlayableChunkEntry, captureMeetingId: string): Promise<CachedAudioResource> => {
      const existing = blobCacheRef.current.get(entry.fileName);
      if (existing) return existing;

      const inflight = inFlightRef.current.get(entry.fileName);
      if (inflight) return inflight;

      const promise = readAudio({
        projectPath,
        meetingId: captureMeetingId,
        fileName: entry.fileName,
      })
        .then((res) => {
          const cached = dataUrlToBlobUrl(res.dataUrl, res.mimeType);
          if (meetingIdRef.current !== captureMeetingId) {
            revokeCachedResource(cached);
            throw new Error('Meeting changed while loading audio');
          }
          blobCacheRef.current.set(entry.fileName, cached);
          return cached;
        })
        .finally(() => {
          if (inFlightRef.current.get(entry.fileName) === promise) {
            inFlightRef.current.delete(entry.fileName);
          }
        });

      inFlightRef.current.set(entry.fileName, promise);
      return promise;
    },
    [projectPath, readAudio]
  );

  const preloadNextChunk = useCallback(
    (currentIdx: number) => {
      const nextEntry = playlistRef.current.entries[currentIdx + 1];
      if (!nextEntry) return;
      if (
        blobCacheRef.current.has(nextEntry.fileName) ||
        inFlightRef.current.has(nextEntry.fileName) ||
        preloadAttemptedRef.current.has(nextEntry.fileName)
      ) {
        return;
      }
      preloadAttemptedRef.current.add(nextEntry.fileName);
      void fetchChunkResource(nextEntry, meetingIdRef.current).catch(() => {
        // Silent preload failure; real playback will handle recovery/toast when reaching this chunk
      });
    },
    [fetchChunkResource]
  );

  const loadEntryAt = useCallback(
    async (startIdx: number, initialLocalSec: number, shouldPlay: boolean) => {
      const entries = playlistRef.current.entries;
      if (entries.length === 0) return;

      const token = ++requestTokenRef.current;
      const captureMeetingId = meetingIdRef.current;
      let idx = Math.max(0, Math.min(entries.length - 1, startIdx));
      let targetLocal = Math.max(0, initialLocalSec);
      let lastErrorMessage = 'ไม่สามารถโหลดไฟล์เสียงได้';

      while (idx < entries.length) {
        const entry = entries[idx];
        setActiveIndex(idx);
        setCurrentLocalSec(targetLocal);
        setLoadingChunkIndex(entry.chunkIndex);

        try {
          const resource = await fetchChunkResource(entry, captureMeetingId);
          if (token !== requestTokenRef.current || meetingIdRef.current !== captureMeetingId) {
            return;
          }

          const audio = audioRef.current;
          setLoadingChunkIndex(null);
          setHasLoadedAny(true);

          if (audio) {
            isTransitioningRef.current = true;
            try {
              const needsSrcChange = loadedFileNameRef.current !== entry.fileName || !audio.src;
              if (needsSrcChange) {
                loadedFileNameRef.current = entry.fileName;
                pendingSeekLocalRef.current = targetLocal > 0 ? targetLocal : null;
                audio.src = resource.url;
                if (typeof audio.load === 'function') {
                  try {
                    audio.load();
                  } catch {
                    // jsdom may not implement load()
                  }
                }
              } else {
                pendingSeekLocalRef.current = null;
              }

              audio.playbackRate = playbackRateRef.current;
              try {
                audio.currentTime = targetLocal;
              } catch {
                // Safari/WebKit may defer setting currentTime until loadedmetadata
                pendingSeekLocalRef.current = targetLocal;
              }

              if (shouldPlay) {
                try {
                  const playPromise = audio.play();
                  if (playPromise && typeof playPromise.then === 'function') {
                    await playPromise;
                  }
                  if (token !== requestTokenRef.current) return;
                  setIsPlaying(true);
                } catch (playErr) {
                  if (token !== requestTokenRef.current) return;
                  const errName =
                    playErr && typeof playErr === 'object' && 'name' in playErr
                      ? String((playErr as { name?: unknown }).name)
                      : '';
                  if (errName === 'AbortError') return;
                  setIsPlaying(false);
                  onError?.(playErr instanceof Error ? playErr.message : String(playErr));
                  return;
                }
              } else {
                try {
                  audio.pause();
                } catch {
                  // ignore
                }
                setIsPlaying(false);
              }
            } finally {
              isTransitioningRef.current = false;
            }
          } else {
            setIsPlaying(shouldPlay);
          }

          // Preload the next chunk in background so transitions are seamless
          if (shouldPlay) {
            preloadNextChunk(idx);
          }
          return;
        } catch (err) {
          if (token !== requestTokenRef.current || meetingIdRef.current !== captureMeetingId) {
            return;
          }
          lastErrorMessage = err instanceof Error ? err.message : String(err);
          const nextIdx = idx + 1;
          if (nextIdx < entries.length) {
            onNotify?.(`ข้าม Chunk #${entry.chunkIndex} (โหลดไฟล์เสียงไม่สำเร็จ) ไปช่วงถัดไป`);
            idx = nextIdx;
            targetLocal = 0;
            continue;
          }

          setLoadingChunkIndex(null);
          setIsPlaying(false);
          onError?.(lastErrorMessage);
          return;
        }
      }
    },
    [fetchChunkResource, preloadNextChunk, onNotify, onError]
  );

  // Handle external chunk play requests from the Audio tab
  useEffect(() => {
    if (!playRequest || playRequest.seq === lastHandledPlaySeqRef.current) return;
    lastHandledPlaySeqRef.current = playRequest.seq;

    const targetIdx = playlistRef.current.entries.findIndex(
      (e) => e.chunkIndex === playRequest.chunkIndex
    );
    if (targetIdx < 0) return;

    // If user clicks the exact chunk that is currently playing, toggle pause
    if (
      hasLoadedAnyRef.current &&
      activeIndexRef.current === targetIdx &&
      isPlayingRef.current
    ) {
      const audio = audioRef.current;
      if (audio && audio.getAttribute('src')) {
        try {
          audio.pause();
        } catch {
          // ignore
        }
      }
      setIsPlaying(false);
      return;
    }

    void loadEntryAt(targetIdx, 0, true);
  }, [playRequest, loadEntryAt]);

  const displayedGlobalSec = useMemo(() => {
    if (scrubbingSec !== null) return scrubbingSec;
    if (!activeEntry) return 0;
    const raw = activeEntry.globalStartSec + currentLocalSec;
    if (playlist.totalDurationSec > 0) {
      return Math.max(0, Math.min(playlist.totalDurationSec, raw));
    }
    return Math.max(0, raw);
  }, [scrubbingSec, activeEntry, currentLocalSec, playlist.totalDurationSec]);

  const seekToGlobal = useCallback(
    async (targetGlobalSec: number, explicitAutoPlay?: boolean) => {
      const currentPlaylist = playlistRef.current;
      const located = locateGlobalTime(currentPlaylist, targetGlobalSec);
      if (!located) return;

      const shouldPlay =
        explicitAutoPlay !== undefined
          ? explicitAutoPlay
          : isPlayingRef.current || !hasLoadedAnyRef.current;

      const audio = audioRef.current;
      const isSameLoadedChunk =
        hasLoadedAnyRef.current &&
        loadedFileNameRef.current === located.entry.fileName &&
        activeIndexRef.current === located.entryIndex &&
        Boolean(audio?.src);

      if (isSameLoadedChunk && audio) {
        setCurrentLocalSec(located.localSec);
        try {
          audio.currentTime = located.localSec;
        } catch {
          pendingSeekLocalRef.current = located.localSec;
        }
        if (shouldPlay && audio.paused) {
          try {
            const p = audio.play();
            if (p && typeof p.then === 'function') await p;
            setIsPlaying(true);
            preloadNextChunk(located.entryIndex);
          } catch {
            setIsPlaying(false);
          }
        }
        return;
      }

      await loadEntryAt(located.entryIndex, located.localSec, shouldPlay);
    },
    [loadEntryAt, preloadNextChunk]
  );

  const handleTogglePlayPause = useCallback(async () => {
    if (playlistRef.current.entries.length === 0) return;

    if (isPlayingRef.current || loadingChunkIndex !== null) {
      requestTokenRef.current += 1;
      const audio = audioRef.current;
      if (audio && audio.getAttribute('src')) {
        try {
          audio.pause();
        } catch {
          // ignore
        }
      }
      setLoadingChunkIndex(null);
      setIsPlaying(false);
      return;
    }

    const total = playlistRef.current.totalDurationSec;
    const atEnd =
      hasLoadedAnyRef.current && total > 0 && displayedGlobalSec >= Math.max(0, total - 0.25);

    if (atEnd) {
      await loadEntryAt(0, 0, true);
      return;
    }

    const currentEntry = playlistRef.current.entries[activeIndexRef.current];
    const audio = audioRef.current;
    if (
      hasLoadedAnyRef.current &&
      currentEntry &&
      loadedFileNameRef.current === currentEntry.fileName &&
      audio?.src
    ) {
      audio.playbackRate = playbackRateRef.current;
      try {
        const p = audio.play();
        if (p && typeof p.then === 'function') await p;
        setIsPlaying(true);
        preloadNextChunk(activeIndexRef.current);
      } catch (err) {
        setIsPlaying(false);
        onError?.(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    await loadEntryAt(activeIndexRef.current, currentLocalSec, true);
  }, [displayedGlobalSec, currentLocalSec, loadingChunkIndex, loadEntryAt, preloadNextChunk, onError]);

  const handleSkipBy = useCallback(
    (deltaSec: number) => {
      const total = playlistRef.current.totalDurationSec;
      const next = Math.max(0, Math.min(total, displayedGlobalSec + deltaSec));
      void seekToGlobal(next);
    },
    [displayedGlobalSec, seekToGlobal]
  );

  const handleCycleSpeed = useCallback(() => {
    setPlaybackRate((prev) => {
      const idx = PLAYBACK_RATES.indexOf(prev as (typeof PLAYBACK_RATES)[number]);
      const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
      if (audioRef.current) {
        audioRef.current.playbackRate = next;
      }
      return next;
    });
  }, []);

  const handleScrubChange = (e: ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    if (!Number.isFinite(val)) return;
    if (isPointerScrubbingRef.current) {
      setScrubbingSec(val);
    } else {
      void seekToGlobal(val);
    }
  };

  const commitPointerScrub = () => {
    if (!isPointerScrubbingRef.current) return;
    isPointerScrubbingRef.current = false;
    if (scrubbingSec !== null) {
      const target = scrubbingSec;
      setScrubbingSec(null);
      void seekToGlobal(target);
    }
  };

  // HTML5 <audio> element event handlers
  const handleLoadedMetadata = () => {
    const audio = audioRef.current;
    const entry = playlistRef.current.entries[activeIndexRef.current];
    if (!audio || !entry) return;

    audio.playbackRate = playbackRateRef.current;

    if (pendingSeekLocalRef.current !== null) {
      const desired = pendingSeekLocalRef.current;
      pendingSeekLocalRef.current = null;
      try {
        audio.currentTime = desired;
      } catch {
        // ignore
      }
    }

    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      const measured = Math.round(audio.duration * 10) / 10;
      if (entry.durationSec === 0 || Math.abs(measured - entry.durationSec) > 0.5) {
        setDurationOverrides((prev) =>
          prev[entry.fileName] === measured ? prev : { ...prev, [entry.fileName]: measured }
        );
      }
    }
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    const entry = playlistRef.current.entries[activeIndexRef.current];
    if (!audio || !entry) return;

    const local = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    setCurrentLocalSec(local);

    if (isPlayingRef.current) {
      const chunkDuration =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : entry.durationSec;
      if (chunkDuration > 0 && chunkDuration - local <= PRELOAD_LEAD_SECONDS) {
        preloadNextChunk(activeIndexRef.current);
      }
    }
  };

  const handleEnded = () => {
    const currentIdx = activeIndexRef.current;
    const entries = playlistRef.current.entries;
    if (currentIdx + 1 < entries.length) {
      void loadEntryAt(currentIdx + 1, 0, true);
      return;
    }

    const lastEntry = entries[currentIdx];
    if (lastEntry) {
      setCurrentLocalSec(lastEntry.durationSec);
    }
    setIsPlaying(false);
  };

  const handleAudioElementError = () => {
    const audio = audioRef.current;
    if (!audio?.getAttribute('src')) return;

    const currentIdx = activeIndexRef.current;
    const entries = playlistRef.current.entries;
    const failedEntry = entries[currentIdx];
    if (!failedEntry) return;

    if (currentIdx + 1 < entries.length) {
      onNotify?.(`ข้าม Chunk #${failedEntry.chunkIndex} (ไฟล์เสียงเล่นไม่ได้) ไปช่วงถัดไป`);
      void loadEntryAt(currentIdx + 1, 0, isPlayingRef.current);
    } else {
      setIsPlaying(false);
      setLoadingChunkIndex(null);
      onError?.(`ไม่สามารถเล่นไฟล์เสียง ${failedEntry.fileName} ได้`);
    }
  };

  if (!meeting.hasAudioFiles || playlist.entries.length === 0) {
    return (
      <div className="ms-player-strip">
        <span style={{ fontSize: 12, color: 'var(--ms-ink-3)' }}>
          ยังไม่มีไฟล์เสียงในประชุมนี้
        </span>
        {trailingSlot}
      </div>
    );
  }

  const effectiveTotal = Math.max(
    playlist.totalDurationSec,
    meeting.durationSec > 0 && playlist.totalDurationSec === 0 ? meeting.durationSec : 0
  );
  const progressPct =
    effectiveTotal > 0 ? Math.max(0, Math.min(100, (displayedGlobalSec / effectiveTotal) * 100)) : 0;
  const isLoading = loadingChunkIndex !== null;

  const chunkLabel = activeEntry
    ? playlist.hasMultipleRounds
      ? `รอบ ${activeEntry.sessionIndex} · #${activeEntry.chunkIndex}`
      : playlist.entries.length > 1
        ? `Chunk ${activeIndex + 1}/${playlist.entries.length}`
        : activeEntry.fileName
    : '';

  return (
    <div
      className="ms-player-strip ms-unified-player"
      role="region"
      aria-label="เครื่องเล่นเสียงประชุม"
    >
      <audio
        ref={audioRef}
        preload="auto"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        onPause={() => {
          // Sync pause state when paused externally (e.g., OS media controls)
          if (
            !isTransitioningRef.current &&
            loadingChunkIndex === null &&
            audioRef.current?.ended === false
          ) {
            setIsPlaying(false);
          }
        }}
        onError={handleAudioElementError}
        style={{ display: 'none' }}
      />

      <div className="ms-player-controls-main">
        <button
          type="button"
          className={`ms-player-play-btn ${isPlaying ? 'playing' : ''}`}
          aria-label={isPlaying ? 'พักเสียงประชุม' : 'ฟังเสียงประชุม'}
          title={isPlaying ? 'พักเสียง' : hasLoadedAny ? 'เล่นต่อ' : 'เริ่มฟังตั้งแต่ต้น'}
          onClick={() => void handleTogglePlayPause()}
        >
          {isLoading ? (
            <span className="ms-player-spinner" aria-hidden="true" />
          ) : isPlaying ? (
            <PauseIcon size={12} />
          ) : (
            <PlayIcon size={12} />
          )}
        </button>

        <button
          type="button"
          className="ms-player-skip-btn"
          aria-label={`ย้อนกลับ ${SKIP_SECONDS} วินาที`}
          title={`ย้อนกลับ ${SKIP_SECONDS} วินาที`}
          disabled={effectiveTotal <= 0}
          onClick={() => handleSkipBy(-SKIP_SECONDS)}
        >
          <Rewind15Icon size={12} />
          <span>{SKIP_SECONDS}</span>
        </button>

        <button
          type="button"
          className="ms-player-skip-btn"
          aria-label={`ข้ามไปข้างหน้า ${SKIP_SECONDS} วินาที`}
          title={`ข้ามไปข้างหน้า ${SKIP_SECONDS} วินาที`}
          disabled={effectiveTotal <= 0}
          onClick={() => handleSkipBy(SKIP_SECONDS)}
        >
          <Forward15Icon size={12} />
          <span>{SKIP_SECONDS}</span>
        </button>

        <div className="ms-player-timeline">
          <div className="ms-player-track" aria-hidden="true">
            <div className="ms-player-fill" style={{ width: `${progressPct}%` }} />
            {effectiveTotal > 0 &&
              playlist.entries.slice(1).map((entry) => {
                const leftPct = (entry.globalStartSec / effectiveTotal) * 100;
                if (leftPct <= 0 || leftPct >= 100) return null;
                return (
                  <span
                    key={`tick-${entry.chunkIndex}`}
                    className={`ms-player-tick ${entry.isRoundStart ? 'round' : ''}`}
                    style={{ left: `${leftPct}%` }}
                  />
                );
              })}
          </div>
          <input
            type="range"
            className="ms-player-range"
            aria-label="แถบเวลาเสียงประชุม"
            min={0}
            max={effectiveTotal > 0 ? effectiveTotal : 1}
            step={0.1}
            value={Math.min(displayedGlobalSec, effectiveTotal > 0 ? effectiveTotal : 1)}
            disabled={effectiveTotal <= 0}
            onPointerDown={() => {
              isPointerScrubbingRef.current = true;
            }}
            onChange={handleScrubChange}
            onPointerUp={commitPointerScrub}
            onPointerCancel={commitPointerScrub}
            onBlur={commitPointerScrub}
          />
        </div>

        <span className="ms-player-time ms-ts">
          {formatTime(displayedGlobalSec)} / {formatTime(effectiveTotal)}
        </span>
      </div>

      <div className="ms-player-controls-meta">
        {chunkLabel && (
          <span
            className="ms-player-chunk-pill"
            title={activeEntry ? `${activeEntry.fileName}` : undefined}
          >
            {chunkLabel}
          </span>
        )}

        <button
          type="button"
          className="ms-player-speed-btn"
          aria-label="ความเร็วการเล่น"
          title="เปลี่ยนความเร็วการเล่น"
          onClick={handleCycleSpeed}
        >
          {playbackRate}x
        </button>

        {trailingSlot}
      </div>
    </div>
  );
}
