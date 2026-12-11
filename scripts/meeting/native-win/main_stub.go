//go:build !windows

package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Fprintln(os.Stderr, "meeting-audio-capture-win is a Windows-only binary. Cross-compile with GOOS=windows GOARCH=amd64 CGO_ENABLED=0.")
	os.Exit(1)
}
