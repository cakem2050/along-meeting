//go:build windows

package main

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// DualChannelRecorder captures Microphone and/or System Audio (WASAPI Loopback)
// into crash-safe 16kHz mono PCM16 WAV chunks + compressed M4A/WAV mix files.
type DualChannelRecorder struct {
	outputDir       string
	source          string
	chunkSeconds    float64
	startChunkIndex int
	emitter         *JsonEmitter
	onStatusUpdate  func(elapsedSec float64, paused, micMuted bool)

	mu                sync.Mutex
	chunkIndex        int
	chunkStartSec     float64
	activeElapsedSec  float64
	lastTickTime      time.Time
	paused            bool
	micMuted          bool
	stopped           bool
	micWriter         *CrashSafeWavWriter
	sysWriter         *CrashSafeWavWriter
	micLevel          float64
	micDb             float64
	sysLevel          float64
	sysDb             float64
	finalizedChunks   []map[string]any
	finalizeWG        sync.WaitGroup

	stopStreamsCh chan struct{}
	streamsWG     sync.WaitGroup
}

func NewDualChannelRecorder(opts CliOptions, emitter *JsonEmitter) *DualChannelRecorder {
	canMute := opts.Source == "both" || opts.Source == "mic"
	return &DualChannelRecorder{
		outputDir:       opts.OutputDir,
		source:          opts.Source,
		chunkSeconds:    opts.ChunkSeconds,
		startChunkIndex: opts.StartChunkIndex,
		chunkIndex:      opts.StartChunkIndex,
		micMuted:        opts.StartMicMuted && canMute,
		micDb:           -90.0,
		sysDb:           -90.0,
		emitter:         emitter,
		stopStreamsCh:   make(chan struct{}),
	}
}

func (r *DualChannelRecorder) openChunkWritersLocked() error {
	if err := os.MkdirAll(r.outputDir, 0o755); err != nil {
		return err
	}
	prefix := fmt.Sprintf("chunk-%03d", r.chunkIndex)
	if r.source == "both" || r.source == "mic" {
		w, err := NewCrashSafeWavWriter(filepath.Join(r.outputDir, prefix+"-mic.wav"), targetSampleRate)
		if err != nil {
			return err
		}
		r.micWriter = w
	}
	if r.source == "both" || r.source == "system" {
		w, err := NewCrashSafeWavWriter(filepath.Join(r.outputDir, prefix+"-system.wav"), targetSampleRate)
		if err != nil {
			if r.micWriter != nil {
				_ = r.micWriter.Finalize()
				r.micWriter = nil
			}
			return err
		}
		r.sysWriter = w
	}
	return nil
}

func (r *DualChannelRecorder) Start() error {
	r.mu.Lock()
	if err := r.openChunkWritersLocked(); err != nil {
		r.mu.Unlock()
		return err
	}
	r.lastTickTime = time.Now()
	r.mu.Unlock()

	if r.source == "both" || r.source == "mic" {
		readyCh := make(chan error, 1)
		stream := &wasapiStream{
			loopback: false,
			onAudio:  r.handleMicAudio,
		}
		r.streamsWG.Add(1)
		go func() {
			defer r.streamsWG.Done()
			stream.run(r.stopStreamsCh, readyCh)
		}()
		if err := <-readyCh; err != nil {
			close(r.stopStreamsCh)
			r.streamsWG.Wait()
			return err
		}
	}

	if r.source == "both" || r.source == "system" {
		readyCh := make(chan error, 1)
		stream := &wasapiStream{
			loopback: true,
			onAudio:  r.handleSystemAudio,
		}
		r.streamsWG.Add(1)
		go func() {
			defer r.streamsWG.Done()
			stream.run(r.stopStreamsCh, readyCh)
		}()
		if err := <-readyCh; err != nil {
			close(r.stopStreamsCh)
			r.streamsWG.Wait()
			return err
		}
	}

	// Start 150ms level + chunk rotation loop
	r.streamsWG.Add(1)
	go func() {
		defer r.streamsWG.Done()
		r.runLevelAndRotationLoop()
	}()

	r.mu.Lock()
	micMuted := r.micMuted
	chunkIdx := r.chunkIndex
	r.mu.Unlock()

	r.emitter.Emit(map[string]any{
		"type":         "ready",
		"source":       r.source,
		"outputDir":    r.outputDir,
		"chunkSeconds": r.chunkSeconds,
		"chunkIndex":   chunkIdx,
		"micMuted":     micMuted,
	})
	return nil
}

func (r *DualChannelRecorder) handleMicAudio(samples []float32, isSilent bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.stopped || r.paused || r.micWriter == nil {
		return
	}
	if r.micMuted || isSilent {
		_ = r.micWriter.AppendSilence(len(samples))
		r.micDb = -90.0
		r.micLevel = 0.0
		return
	}
	db, lvl := ComputeRmsAndLevel(samples)
	r.micDb = db
	r.micLevel = lvl
	_ = r.micWriter.AppendFloat32(samples)
}

func (r *DualChannelRecorder) handleSystemAudio(samples []float32, isSilent bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.stopped || r.paused || r.sysWriter == nil {
		return
	}
	if isSilent {
		_ = r.sysWriter.AppendSilence(len(samples))
		r.sysDb = -90.0
		r.sysLevel = 0.0
		return
	}
	db, lvl := ComputeRmsAndLevel(samples)
	r.sysDb = db
	r.sysLevel = lvl
	_ = r.sysWriter.AppendFloat32(samples)
}

func (r *DualChannelRecorder) advanceClockLocked(now time.Time) {
	if !r.paused && !r.stopped && !r.lastTickTime.IsZero() {
		dt := now.Sub(r.lastTickTime).Seconds()
		if dt > 0 && dt < 5.0 {
			r.activeElapsedSec += dt
		}
	}
	r.lastTickTime = now
}

func (r *DualChannelRecorder) runLevelAndRotationLoop() {
	ticker := time.NewTicker(150 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-r.stopStreamsCh:
			return
		case now := <-ticker.C:
			r.mu.Lock()
			if r.stopped {
				r.mu.Unlock()
				return
			}
			r.advanceClockLocked(now)
			elapsed := math.Round(r.activeElapsedSec*10) / 10
			paused := r.paused
			micMuted := r.micMuted
			chunkIdx := r.chunkIndex
			micLvl := r.micLevel
			micDb := r.micDb
			sysLvl := r.sysLevel
			sysDb := r.sysDb
			if paused || micMuted {
				micLvl = 0
				micDb = -90
			}
			if paused {
				sysLvl = 0
				sysDb = -90
			}
			shouldRotate := !paused && (r.activeElapsedSec-r.chunkStartSec) >= r.chunkSeconds
			cb := r.onStatusUpdate
			r.mu.Unlock()

			r.emitter.Emit(map[string]any{
				"type":        "level",
				"micLevel":    micLvl,
				"micDb":       micDb,
				"systemLevel": sysLvl,
				"systemDb":    sysDb,
				"elapsedSec":  elapsed,
				"chunkIndex":  chunkIdx,
				"paused":      paused,
				"micMuted":    micMuted,
			})
			if cb != nil {
				cb(elapsed, paused, micMuted)
			}

			if shouldRotate {
				r.RotateNow()
			}
		}
	}
}

func (r *DualChannelRecorder) Pause() {
	r.mu.Lock()
	if r.stopped || r.paused {
		r.mu.Unlock()
		return
	}
	r.advanceClockLocked(time.Now())
	r.paused = true
	elapsed := math.Round(r.activeElapsedSec*10) / 10
	micMuted := r.micMuted
	cb := r.onStatusUpdate
	r.mu.Unlock()

	r.emitter.Emit(map[string]any{
		"type":       "paused",
		"elapsedSec": elapsed,
	})
	if cb != nil {
		cb(elapsed, true, micMuted)
	}
}

func (r *DualChannelRecorder) Resume() {
	r.mu.Lock()
	if r.stopped || !r.paused {
		r.mu.Unlock()
		return
	}
	r.paused = false
	r.lastTickTime = time.Now()
	elapsed := math.Round(r.activeElapsedSec*10) / 10
	micMuted := r.micMuted
	cb := r.onStatusUpdate
	r.mu.Unlock()

	r.emitter.Emit(map[string]any{
		"type":       "resumed",
		"elapsedSec": elapsed,
	})
	if cb != nil {
		cb(elapsed, false, micMuted)
	}
}

func (r *DualChannelRecorder) TogglePause() {
	r.mu.Lock()
	isPaused := r.paused
	r.mu.Unlock()
	if isPaused {
		r.Resume()
	} else {
		r.Pause()
	}
}

func (r *DualChannelRecorder) SetMicMuted(muted bool) bool {
	r.mu.Lock()
	if r.stopped || (r.source != "both" && r.source != "mic") {
		cur := r.micMuted
		r.mu.Unlock()
		return cur
	}
	r.micMuted = muted
	if muted {
		r.micLevel = 0
		r.micDb = -90
	}
	elapsed := math.Round(r.activeElapsedSec*10) / 10
	paused := r.paused
	cb := r.onStatusUpdate
	r.mu.Unlock()

	r.emitter.Emit(map[string]any{
		"type":     "mic_muted",
		"micMuted": muted,
	})
	if cb != nil {
		cb(elapsed, paused, muted)
	}
	return muted
}

func (r *DualChannelRecorder) ToggleMicMuted() bool {
	r.mu.Lock()
	next := !r.micMuted
	r.mu.Unlock()
	return r.SetMicMuted(next)
}

func (r *DualChannelRecorder) RotateNow() {
	r.mu.Lock()
	if r.stopped {
		r.mu.Unlock()
		return
	}
	r.advanceClockLocked(time.Now())
	oldIdx := r.chunkIndex
	oldStart := r.chunkStartSec
	oldEnd := r.activeElapsedSec
	oldMic := r.micWriter
	oldSys := r.sysWriter

	r.chunkIndex++
	r.chunkStartSec = oldEnd
	r.micWriter = nil
	r.sysWriter = nil
	_ = r.openChunkWritersLocked()
	r.mu.Unlock()

	r.finalizeWG.Add(1)
	go func() {
		defer r.finalizeWG.Done()
		r.finalizeChunk(oldIdx, oldStart, oldEnd, oldMic, oldSys)
	}()
}

func (r *DualChannelRecorder) finalizeChunk(
	idx int,
	startSec, endSec float64,
	micW, sysW *CrashSafeWavWriter,
) {
	var micPath, sysPath string
	var micHasSpeech, sysHasSpeech bool
	var micBytes, sysBytes uint32

	if micW != nil {
		micHasSpeech = micW.HasSpeech()
		micBytes = micW.TotalBytes()
		_ = micW.Finalize()
		if micBytes > 0 {
			micPath = micW.Path
		} else {
			_ = os.Remove(micW.Path)
		}
	}
	if sysW != nil {
		sysHasSpeech = sysW.HasSpeech()
		sysBytes = sysW.TotalBytes()
		_ = sysW.Finalize()
		if sysBytes > 0 {
			sysPath = sysW.Path
		} else {
			_ = os.Remove(sysW.Path)
		}
	}

	if micPath == "" && sysPath == "" {
		return
	}

	prefix := fmt.Sprintf("chunk-%03d", idx)
	mixFile := buildMixFile(micPath, sysPath, r.outputDir, prefix)

	dur := math.Round(math.Max(0, endSec-startSec)*10) / 10
	if dur <= 0 {
		maxBytes := micBytes
		if sysBytes > maxBytes {
			maxBytes = sysBytes
		}
		dur = math.Round((float64(maxBytes)/float64(targetSampleRate*2))*10) / 10
	}

	info := map[string]any{
		"type":            "chunk_finalized",
		"chunkIndex":      idx,
		"startSec":        math.Round(startSec*10) / 10,
		"endSec":          math.Round(endSec*10) / 10,
		"durationSec":     dur,
		"micFile":         nil,
		"systemFile":      nil,
		"mixFile":         nil,
		"micHasSpeech":    micHasSpeech,
		"systemHasSpeech": sysHasSpeech,
	}
	if micPath != "" {
		info["micFile"] = filepath.Base(micPath)
	}
	if sysPath != "" {
		info["systemFile"] = filepath.Base(sysPath)
	}
	if mixFile != "" {
		info["mixFile"] = mixFile
	}

	r.mu.Lock()
	r.finalizedChunks = append(r.finalizedChunks, info)
	r.mu.Unlock()

	r.emitter.Emit(info)
}

func (r *DualChannelRecorder) Stop() {
	r.mu.Lock()
	if r.stopped {
		r.mu.Unlock()
		return
	}
	r.advanceClockLocked(time.Now())
	r.stopped = true
	lastIdx := r.chunkIndex
	lastStart := r.chunkStartSec
	lastEnd := r.activeElapsedSec
	lastMic := r.micWriter
	lastSys := r.sysWriter
	r.micWriter = nil
	r.sysWriter = nil
	r.mu.Unlock()

	close(r.stopStreamsCh)
	r.streamsWG.Wait()

	// Finalize active chunk synchronously
	r.finalizeChunk(lastIdx, lastStart, lastEnd, lastMic, lastSys)
	// Wait for any previous rotation finalizations
	r.finalizeWG.Wait()

	r.mu.Lock()
	chunksCopy := make([]map[string]any, len(r.finalizedChunks))
	copy(chunksCopy, r.finalizedChunks)
	totalSec := math.Round(r.activeElapsedSec*10) / 10
	r.mu.Unlock()

	r.emitter.Emit(map[string]any{
		"type":     "stopped",
		"totalSec": totalSec,
		"chunks":   chunksCopy,
	})
}
