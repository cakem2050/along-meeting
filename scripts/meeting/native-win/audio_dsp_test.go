package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCrashSafeWavWriterAndRead(t *testing.T) {
	dir := t.TempDir()
	wavPath := filepath.Join(dir, "chunk-001-mic.wav")

	w, err := NewCrashSafeWavWriter(wavPath, 16000)
	if err != nil {
		t.Fatalf("NewCrashSafeWavWriter failed: %v", err)
	}
	// Write 1600 samples (0.1s) of 440Hz sine wave at amplitude 0.5
	samples := make([]float32, 1600)
	for i := range samples {
		samples[i] = float32(0.5 * math.Sin(2*math.Pi*440*float64(i)/16000))
	}
	if err := w.AppendFloat32(samples); err != nil {
		t.Fatalf("AppendFloat32 failed: %v", err)
	}
	if !w.HasSpeech() {
		t.Fatalf("expected HasSpeech() == true for 0.5 amplitude wave")
	}
	if err := w.Finalize(); err != nil {
		t.Fatalf("Finalize failed: %v", err)
	}

	raw, err := os.ReadFile(wavPath)
	if err != nil {
		t.Fatalf("ReadFile failed: %v", err)
	}
	expectedDataBytes := uint32(1600 * 2)
	if uint32(len(raw)) != wavHeaderSize+expectedDataBytes {
		t.Fatalf("unexpected wav length: got %d want %d", len(raw), wavHeaderSize+expectedDataBytes)
	}
	riffSize := binary.LittleEndian.Uint32(raw[4:8])
	dataSize := binary.LittleEndian.Uint32(raw[40:44])
	if riffSize != 36+expectedDataBytes || dataSize != expectedDataBytes {
		t.Fatalf("bad header sizes: riff=%d data=%d", riffSize, dataSize)
	}

	pcm, rate, err := ReadWavPCM16(wavPath)
	if err != nil {
		t.Fatalf("ReadWavPCM16 failed: %v", err)
	}
	if rate != 16000 || len(pcm) != 1600 {
		t.Fatalf("unexpected read result: rate=%d len=%d", rate, len(pcm))
	}
}

func TestDecodeFramesAndResample(t *testing.T) {
	// 48kHz stereo float32 -> 480 frames (10ms) -> expect 160 mono samples at 16kHz
	const numFrames = 480
	raw := make([]byte, numFrames*2*4)
	for f := 0; f < numFrames; f++ {
		left := float32(0.4)
		right := float32(0.2)
		off := f * 8
		binary.LittleEndian.PutUint32(raw[off:off+4], math.Float32bits(left))
		binary.LittleEndian.PutUint32(raw[off+4:off+8], math.Float32bits(right))
	}
	mono48 := DecodeFramesToMonoFloat32(raw, numFrames, AudioFormat{
		SampleRate:    48000,
		Channels:      2,
		BitsPerSample: 32,
		IsFloat:       true,
	})
	if len(mono48) != numFrames {
		t.Fatalf("expected %d mono frames, got %d", numFrames, len(mono48))
	}
	if math.Abs(float64(mono48[0]-0.3)) > 1e-4 {
		t.Fatalf("expected mono average 0.3, got %f", mono48[0])
	}

	mono16 := ResampleLinearMono(mono48, 48000, 16000)
	if len(mono16) != 160 {
		t.Fatalf("expected 160 resampled frames, got %d", len(mono16))
	}
	if math.Abs(float64(mono16[80]-0.3)) > 1e-4 {
		t.Fatalf("expected resampled value ~0.3, got %f", mono16[80])
	}
}

func TestDecodePCM16AndPCM24(t *testing.T) {
	// PCM16 mono: +16384 -> +0.5
	raw16 := make([]byte, 2)
	binary.LittleEndian.PutUint16(raw16, uint16(16384))
	out16 := DecodeFramesToMonoFloat32(raw16, 1, AudioFormat{
		SampleRate:    16000,
		Channels:      1,
		BitsPerSample: 16,
		IsFloat:       false,
	})
	if len(out16) != 1 || math.Abs(float64(out16[0]-0.5)) > 1e-3 {
		t.Fatalf("unexpected PCM16 decode: %v", out16)
	}

	// PCM24 mono: -4194304 (0xC00000) -> -0.5
	raw24 := []byte{0x00, 0x00, 0xC0}
	out24 := DecodeFramesToMonoFloat32(raw24, 1, AudioFormat{
		SampleRate:    16000,
		Channels:      1,
		BitsPerSample: 24,
		IsFloat:       false,
	})
	if len(out24) != 1 || math.Abs(float64(out24[0]+0.5)) > 1e-3 {
		t.Fatalf("unexpected PCM24 decode: %v", out24)
	}
}

func TestComputeRmsAndLevel(t *testing.T) {
	dbSilent, lvlSilent := ComputeRmsAndLevel(make([]float32, 100))
	if dbSilent != -90.0 || lvlSilent != 0.0 {
		t.Fatalf("expected silent (-90, 0), got (%v, %v)", dbSilent, lvlSilent)
	}

	loud := make([]float32, 100)
	for i := range loud {
		loud[i] = 0.5
	}
	dbLoud, lvlLoud := ComputeRmsAndLevel(loud)
	if dbLoud < -7.0 || dbLoud > -5.5 {
		t.Fatalf("expected ~-6 dB for 0.5 amplitude, got %v", dbLoud)
	}
	if lvlLoud <= 0.9 {
		t.Fatalf("expected high normalized level, got %v", lvlLoud)
	}
}

func TestMixPCM16Files(t *testing.T) {
	dir := t.TempDir()
	micPath := filepath.Join(dir, "chunk-001-mic.wav")
	sysPath := filepath.Join(dir, "chunk-001-system.wav")
	mixPath := filepath.Join(dir, "chunk-001-mix.wav")

	mw, _ := NewCrashSafeWavWriter(micPath, 16000)
	_ = mw.AppendFloat32([]float32{0.4, 0.4, 0.4, 0.4})
	_ = mw.Finalize()

	sw, _ := NewCrashSafeWavWriter(sysPath, 16000)
	_ = sw.AppendFloat32([]float32{0.4, 0.4})
	_ = sw.Finalize()

	mixed, err := MixPCM16Files(micPath, sysPath, mixPath)
	if err != nil {
		t.Fatalf("MixPCM16Files failed: %v", err)
	}
	if len(mixed) != 4 {
		t.Fatalf("expected 4 mixed samples, got %d", len(mixed))
	}
	// (0.4 + 0.4) * 0.75 = 0.6
	if math.Abs(float64(mixed[0]-0.6)) > 0.01 {
		t.Fatalf("expected mixed[0] ~0.6, got %f", mixed[0])
	}
	// (0.4 + 0.0) * 0.75 = 0.3
	if math.Abs(float64(mixed[3]-0.3)) > 0.01 {
		t.Fatalf("expected mixed[3] ~0.3, got %f", mixed[3])
	}
}

type mockStdinCtrl struct {
	events []string
	muted  bool
}

func (m *mockStdinCtrl) Pause()                      { m.events = append(m.events, "pause") }
func (m *mockStdinCtrl) Resume()                     { m.events = append(m.events, "resume") }
func (m *mockStdinCtrl) SetMicMuted(muted bool) bool { m.muted = muted; m.events = append(m.events, "mute"); return muted }
func (m *mockStdinCtrl) ToggleMicMuted() bool        { m.muted = !m.muted; m.events = append(m.events, "toggle"); return m.muted }
func (m *mockStdinCtrl) RotateNow()                  { m.events = append(m.events, "rotate") }
func (m *mockStdinCtrl) Stop()                       { m.events = append(m.events, "stop") }

func TestProtocolParsingAndStdinLoop(t *testing.T) {
	opts := ParseCliArgs([]string{
		"--record",
		"--output-dir", `C:\Meetings\audio`,
		"--source", "both",
		"--chunk-seconds", "180",
		"--start-chunk-index", "3",
		"--start-mic-muted",
		"--title", "Weekly Sync",
	})
	if !opts.Record || opts.OutputDir != `C:\Meetings\audio` || opts.Source != "both" ||
		opts.ChunkSeconds != 180 || opts.StartChunkIndex != 3 || !opts.StartMicMuted || opts.Title != "Weekly Sync" {
		t.Fatalf("unexpected parsed opts: %+v", opts)
	}

	var buf bytes.Buffer
	em := NewJsonEmitter(&buf)
	em.Emit(map[string]any{"type": "ready", "micMuted": true})
	var parsed map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(buf.Bytes()), &parsed); err != nil {
		t.Fatalf("invalid emitted json: %v", err)
	}
	if parsed["type"] != "ready" || parsed["micMuted"] != true {
		t.Fatalf("unexpected emitted payload: %v", parsed)
	}

	ctrl := &mockStdinCtrl{}
	RunStdinCommandLoop(strings.NewReader("pause\nresume\nmute_mic\ntoggle_mic\nrotate\nstop\n"), ctrl)
	want := "pause,resume,mute,toggle,rotate,stop"
	if got := strings.Join(ctrl.events, ","); got != want {
		t.Fatalf("unexpected stdin command sequence: got %q want %q", got, want)
	}
}
