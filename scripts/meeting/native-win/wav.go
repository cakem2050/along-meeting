package main

import (
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"sync"
	"time"
)

const (
	targetSampleRate    = 16000
	speechPeakThreshold = float32(0.012)
	wavHeaderSize       = 44
)

// CrashSafeWavWriter writes 16kHz mono 16-bit PCM WAV files while periodically
// flushing RIFF/data chunk sizes so audio remains playable even on abrupt exit.
type CrashSafeWavWriter struct {
	Path       string
	SampleRate uint32

	mu              sync.Mutex
	file            *os.File
	dataBytes       uint32
	peakAbs         float32
	lastHeaderFlush time.Time
}

func NewCrashSafeWavWriter(filePath string, sampleRate uint32) (*CrashSafeWavWriter, error) {
	if sampleRate == 0 {
		sampleRate = targetSampleRate
	}
	f, err := os.OpenFile(filePath, os.O_CREATE|os.O_RDWR|os.O_TRUNC, 0o644)
	if err != nil {
		return nil, err
	}
	w := &CrashSafeWavWriter{
		Path:            filePath,
		SampleRate:      sampleRate,
		file:            f,
		lastHeaderFlush: time.Now(),
	}
	if err := w.writeHeaderLocked(0); err != nil {
		_ = f.Close()
		return nil, err
	}
	return w, nil
}

func (w *CrashSafeWavWriter) HasSpeech() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.peakAbs >= speechPeakThreshold && w.dataBytes > 0
}

func (w *CrashSafeWavWriter) TotalBytes() uint32 {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.dataBytes
}

func (w *CrashSafeWavWriter) TotalSamples() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return int(w.dataBytes / 2)
}

func (w *CrashSafeWavWriter) AppendFloat32(samples []float32) error {
	if len(samples) == 0 {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}

	buf := make([]byte, len(samples)*2)
	for i, s := range samples {
		if s > 1.0 {
			s = 1.0
		} else if s < -1.0 {
			s = -1.0
		}
		a := float32(math.Abs(float64(s)))
		if a > w.peakAbs {
			w.peakAbs = a
		}
		v := int16(s * 32767.0)
		binary.LittleEndian.PutUint16(buf[i*2:i*2+2], uint16(v))
	}

	if _, err := w.file.Write(buf); err != nil {
		return err
	}
	w.dataBytes += uint32(len(buf))

	now := time.Now()
	if now.Sub(w.lastHeaderFlush) >= 2*time.Second {
		_ = w.flushHeaderLocked()
		w.lastHeaderFlush = now
	}
	return nil
}

func (w *CrashSafeWavWriter) AppendSilence(sampleCount int) error {
	if sampleCount <= 0 {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	zeros := make([]byte, sampleCount*2)
	if _, err := w.file.Write(zeros); err != nil {
		return err
	}
	w.dataBytes += uint32(len(zeros))
	now := time.Now()
	if now.Sub(w.lastHeaderFlush) >= 2*time.Second {
		_ = w.flushHeaderLocked()
		w.lastHeaderFlush = now
	}
	return nil
}

func (w *CrashSafeWavWriter) Finalize() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	flushErr := w.flushHeaderLocked()
	closeErr := w.file.Close()
	w.file = nil
	if flushErr != nil {
		return flushErr
	}
	return closeErr
}

func (w *CrashSafeWavWriter) writeHeaderLocked(dataSize uint32) error {
	if w.file == nil {
		return nil
	}
	var hdr [wavHeaderSize]byte
	const channels uint16 = 1
	const bitsPerSample uint16 = 16
	byteRate := w.SampleRate * uint32(channels) * uint32(bitsPerSample/8)
	blockAlign := channels * (bitsPerSample / 8)
	riffSize := uint32(36) + dataSize

	copy(hdr[0:4], "RIFF")
	binary.LittleEndian.PutUint32(hdr[4:8], riffSize)
	copy(hdr[8:12], "WAVE")
	copy(hdr[12:16], "fmt ")
	binary.LittleEndian.PutUint32(hdr[16:20], 16)
	binary.LittleEndian.PutUint16(hdr[20:22], 1) // PCM
	binary.LittleEndian.PutUint16(hdr[22:24], channels)
	binary.LittleEndian.PutUint32(hdr[24:28], w.SampleRate)
	binary.LittleEndian.PutUint32(hdr[28:32], byteRate)
	binary.LittleEndian.PutUint16(hdr[32:34], blockAlign)
	binary.LittleEndian.PutUint16(hdr[34:36], bitsPerSample)
	copy(hdr[36:40], "data")
	binary.LittleEndian.PutUint32(hdr[40:44], dataSize)

	if _, err := w.file.Seek(0, 0); err != nil {
		return err
	}
	_, err := w.file.Write(hdr[:])
	return err
}

func (w *CrashSafeWavWriter) flushHeaderLocked() error {
	if w.file == nil {
		return nil
	}
	endOffset, err := w.file.Seek(0, 2)
	if err != nil {
		return err
	}
	var le [4]byte
	binary.LittleEndian.PutUint32(le[:], uint32(36)+w.dataBytes)
	if _, err := w.file.Seek(4, 0); err != nil {
		return err
	}
	if _, err := w.file.Write(le[:]); err != nil {
		return err
	}
	binary.LittleEndian.PutUint32(le[:], w.dataBytes)
	if _, err := w.file.Seek(40, 0); err != nil {
		return err
	}
	if _, err := w.file.Write(le[:]); err != nil {
		return err
	}
	_, err = w.file.Seek(endOffset, 0)
	return err
}

func ReadWavPCM16(filePath string) ([]int16, uint32, error) {
	data, err := os.ReadFile(filePath)
	if err != nil {
		return nil, 0, err
	}
	if len(data) <= wavHeaderSize {
		return nil, 0, fmt.Errorf("wav too small: %d bytes", len(data))
	}
	if string(data[0:4]) != "RIFF" || string(data[8:12]) != "WAVE" {
		return nil, 0, fmt.Errorf("invalid wav header")
	}
	sampleRate := binary.LittleEndian.Uint32(data[24:28])
	pcmBytes := data[wavHeaderSize:]
	count := len(pcmBytes) / 2
	out := make([]int16, count)
	for i := 0; i < count; i++ {
		out[i] = int16(binary.LittleEndian.Uint16(pcmBytes[i*2 : i*2+2]))
	}
	return out, sampleRate, nil
}
