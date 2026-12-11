//go:build windows && amd64

package main

import "unsafe"

// Compile-time ABI size assertions for Windows x64 Win32 structs.
// If any size mismatches MSVC x64 layout, cross-compilation fails immediately.
var (
	_ [976]byte = [unsafe.Sizeof(notifyIconDataW{})]byte{}
	_ [80]byte  = [unsafe.Sizeof(wndClassExW{})]byte{}
	_ [32]byte  = [unsafe.Sizeof(iconInfo{})]byte{}
	_ [48]byte  = [unsafe.Sizeof(winMsg{})]byte{}
	_ [16]byte  = [unsafe.Sizeof(GUID{})]byte{}
)
