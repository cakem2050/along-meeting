//go:build windows

package main

import (
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
)

func main() {
	emitter := NewJsonEmitter(os.Stdout)
	opts := ParseCliArgs(os.Args[1:])

	if opts.CheckPermissions || opts.RequestPermissions {
		emitter.Emit(checkWindowsPermissionsPayload())
		return
	}

	if !opts.Record {
		emitter.Emit(map[string]any{
			"type": "usage",
			"commands": []string{
				"--check-permissions",
				"--request-permissions",
				"--record --output-dir <dir> --source <both|mic|system> --chunk-seconds <300> [--start-chunk-index <1>] [--start-mic-muted] [--title <name>]",
			},
		})
		return
	}

	if strings.TrimSpace(opts.OutputDir) == "" {
		emitter.Emit(map[string]any{
			"type":    "error",
			"code":    "MISSING_OUTPUT_DIR",
			"message": "--output-dir is required",
		})
		os.Exit(2)
	}

	recorder := NewDualChannelRecorder(opts, emitter)

	var stopOnce sync.Once
	var tray *RecordingTrayController
	doneCh := make(chan struct{})

	triggerStop := func() {
		stopOnce.Do(func() {
			recorder.Stop()
			if tray != nil {
				tray.Stop()
			}
			close(doneCh)
		})
	}

	if err := recorder.Start(); err != nil {
		code := "START_FAILED"
		msg := err.Error()
		if strings.Contains(msg, "MIC_PERMISSION_DENIED") {
			code = "MIC_PERMISSION_DENIED"
		}
		emitter.Emit(map[string]any{
			"type":    "error",
			"code":    code,
			"message": msg,
		})
		os.Exit(5)
	}

	canMuteMic := opts.Source == "both" || opts.Source == "mic"
	tray = NewRecordingTrayController(
		opts.Title,
		canMuteMic,
		opts.StartMicMuted && canMuteMic,
		func() { _ = recorder.ToggleMicMuted() },
		func() { recorder.TogglePause() },
		triggerStop,
	)
	recorder.onStatusUpdate = func(elapsedSec float64, paused, micMuted bool) {
		tray.Update(elapsedSec, paused, micMuted)
	}
	tray.Start()

	// Graceful OS signal handling
	sigCh := make(chan os.Signal, 2)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigCh
		triggerStop()
	}()

	// Stdin command reader (pause/resume/mute_mic/unmute_mic/toggle_mic/rotate/stop/EOF)
	go func() {
		RunStdinCommandLoop(os.Stdin, &stdinAdapter{
			rec:  recorder,
			stop: triggerStop,
		})
	}()

	<-doneCh
}

type stdinAdapter struct {
	rec  *DualChannelRecorder
	stop func()
}

func (a *stdinAdapter) Pause()                      { a.rec.Pause() }
func (a *stdinAdapter) Resume()                     { a.rec.Resume() }
func (a *stdinAdapter) SetMicMuted(muted bool) bool { return a.rec.SetMicMuted(muted) }
func (a *stdinAdapter) ToggleMicMuted() bool        { return a.rec.ToggleMicMuted() }
func (a *stdinAdapter) RotateNow()                  { a.rec.RotateNow() }
func (a *stdinAdapter) Stop()                       { a.stop() }
