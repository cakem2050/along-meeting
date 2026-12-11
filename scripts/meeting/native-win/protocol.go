package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"sync"
)

// JsonEmitter writes thread-safe NDJSON lines to stdout (flushed immediately).
type JsonEmitter struct {
	mu  sync.Mutex
	out io.Writer
}

func NewJsonEmitter(out io.Writer) *JsonEmitter {
	if out == nil {
		out = os.Stdout
	}
	return &JsonEmitter{out: out}
}

func (e *JsonEmitter) Emit(payload map[string]any) {
	e.mu.Lock()
	defer e.mu.Unlock()
	b, err := json.Marshal(payload)
	if err != nil {
		return
	}
	_, _ = e.out.Write(append(b, '\n'))
}

// CliOptions captures all parsed command-line options matching audio-capture.swift.
type CliOptions struct {
	CheckPermissions   bool
	RequestPermissions bool
	Record             bool
	OutputDir          string
	Source             string
	ChunkSeconds       float64
	StartChunkIndex    int
	StartMicMuted      bool
	Title              string
}

func ParseCliArgs(args []string) CliOptions {
	opts := CliOptions{
		Source:          "both",
		ChunkSeconds:    300.0,
		StartChunkIndex: 1,
		Title:           "Along Meeting",
	}
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--check-permissions":
			opts.CheckPermissions = true
		case "--request-permissions":
			opts.RequestPermissions = true
		case "--record":
			opts.Record = true
		case "--output-dir":
			if i+1 < len(args) {
				opts.OutputDir = args[i+1]
				i++
			}
		case "--source":
			if i+1 < len(args) {
				opts.Source = strings.ToLower(strings.TrimSpace(args[i+1]))
				i++
			}
		case "--chunk-seconds":
			if i+1 < len(args) {
				if v, err := strconv.ParseFloat(args[i+1], 64); err == nil && v > 0 {
					opts.ChunkSeconds = v
				}
				i++
			}
		case "--start-chunk-index":
			if i+1 < len(args) {
				if v, err := strconv.Atoi(args[i+1]); err == nil && v >= 1 {
					opts.StartChunkIndex = v
				}
				i++
			}
		case "--start-mic-muted":
			opts.StartMicMuted = true
		case "--title":
			if i+1 < len(args) {
				opts.Title = args[i+1]
				i++
			}
		}
	}
	if opts.Source != "both" && opts.Source != "mic" && opts.Source != "system" {
		opts.Source = "both"
	}
	if opts.ChunkSeconds < 15 {
		opts.ChunkSeconds = 15
	}
	return opts
}

// StdinController receives line-delimited commands from Node.js RecorderManager.
type StdinController interface {
	Pause()
	Resume()
	SetMicMuted(muted bool) bool
	ToggleMicMuted() bool
	RotateNow()
	Stop()
}

func RunStdinCommandLoop(r io.Reader, ctrl StdinController) {
	scanner := bufio.NewScanner(r)
	for scanner.Scan() {
		cmd := strings.ToLower(strings.TrimSpace(scanner.Text()))
		switch cmd {
		case "pause":
			ctrl.Pause()
		case "resume":
			ctrl.Resume()
		case "mute_mic":
			ctrl.SetMicMuted(true)
		case "unmute_mic":
			ctrl.SetMicMuted(false)
		case "toggle_mic":
			ctrl.ToggleMicMuted()
		case "rotate":
			ctrl.RotateNow()
		case "stop", "quit":
			ctrl.Stop()
			return
		}
	}
	// EOF on stdin -> stop gracefully
	ctrl.Stop()
}

func FormatElapsedClock(sec float64) string {
	total := int(sec)
	if total < 0 {
		total = 0
	}
	h := total / 3600
	m := (total % 3600) / 60
	s := total % 60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, s)
	}
	return fmt.Sprintf("%02d:%02d", m, s)
}
