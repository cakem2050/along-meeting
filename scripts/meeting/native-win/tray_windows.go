//go:build windows

package main

import (
	"fmt"
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

var (
	user32                  = syscall.NewLazyDLL("user32.dll")
	procRegisterClassExW    = user32.NewProc("RegisterClassExW")
	procCreateWindowExW     = user32.NewProc("CreateWindowExW")
	procDestroyWindow       = user32.NewProc("DestroyWindow")
	procDefWindowProcW      = user32.NewProc("DefWindowProcW")
	procGetMessageW         = user32.NewProc("GetMessageW")
	procTranslateMessage    = user32.NewProc("TranslateMessage")
	procDispatchMessageW    = user32.NewProc("DispatchMessageW")
	procPostMessageW        = user32.NewProc("PostMessageW")
	procPostQuitMessage     = user32.NewProc("PostQuitMessage")
	procCreatePopupMenu     = user32.NewProc("CreatePopupMenu")
	procAppendMenuW         = user32.NewProc("AppendMenuW")
	procDestroyMenu         = user32.NewProc("DestroyMenu")
	procTrackPopupMenu      = user32.NewProc("TrackPopupMenu")
	procGetCursorPos        = user32.NewProc("GetCursorPos")
	procSetForegroundWindow = user32.NewProc("SetForegroundWindow")
	procCreateIconIndirect  = user32.NewProc("CreateIconIndirect")
	procDestroyIcon         = user32.NewProc("DestroyIcon")

	gdi32                  = syscall.NewLazyDLL("gdi32.dll")
	procCreateBitmap       = gdi32.NewProc("CreateBitmap")
	procDeleteObject       = gdi32.NewProc("DeleteObject")
	shell32                = syscall.NewLazyDLL("shell32.dll")
	procShellNotifyIconW   = shell32.NewProc("Shell_NotifyIconW")
	procGetModuleHandleW   = kernel32.NewProc("GetModuleHandleW")
)

const (
	wmDestroy    = 0x0002
	wmCommand    = 0x0111
	wmApp        = 0x8000
	wmTrayIcon   = wmApp + 1
	wmTrayUpdate = wmApp + 2
	wmTrayQuit   = wmApp + 3

	wmLButtonUp = 0x0202
	wmRButtonUp = 0x0205

	nimAdd    = 0x00000000
	nimModify = 0x00000001
	nimDelete = 0x00000002

	nifMessage = 0x00000001
	nifIcon    = 0x00000002
	nifTip     = 0x00000004

	mfString    = 0x00000000
	mfSeparator = 0x00000800
	mfGrayed    = 0x00000001

	tpmRightButton  = 0x0002
	tpmBottomAlign  = 0x0020
	tpmReturnCmd    = 0x0100

	cmdToggleMic   = 1001
	cmdTogglePause = 1002
	cmdStopRec     = 1003
)

type wndClassExW struct {
	cbSize        uint32
	style         uint32
	lpfnWndProc   uintptr
	cbClsExtra    int32
	cbWndExtra    int32
	hInstance     uintptr
	hIcon         uintptr
	hCursor       uintptr
	hbrBackground uintptr
	lpszMenuName  *uint16
	lpszClassName *uint16
	hIconSm       uintptr
}

type winPoint struct {
	x int32
	y int32
}

type winMsg struct {
	hWnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      winPoint
}

type notifyIconDataW struct {
	cbSize            uint32
	hWnd              uintptr
	uID               uint32
	uFlags            uint32
	uCallbackMessage  uint32
	hIcon             uintptr
	szTip             [128]uint16
	dwState           uint32
	dwStateMask       uint32
	szInfo            [256]uint16
	uVersionOrTimeout uint32
	szInfoTitle       [64]uint16
	dwInfoFlags       uint32
	guidItem          GUID
	hBalloonIcon      uintptr
}

type iconInfo struct {
	fIcon    int32
	xHotspot uint32
	yHotspot uint32
	hbmMask  uintptr
	hbmColor uintptr
}

var (
	activeTrayMu sync.Mutex
	activeTray   *RecordingTrayController
)

// RecordingTrayController displays a Windows System Tray icon during recording:
//   - Left-click: Toggle mic mute immediately (matches macOS Menu Bar behavior)
//   - Right-click: Context menu (Mute/Unmute Mic, Pause/Resume, Stop Recording)
type RecordingTrayController struct {
	title         string
	canMuteMic    bool
	onToggleMic   func()
	onTogglePause func()
	onStop        func()

	mu         sync.Mutex
	hwnd       uintptr
	elapsedSec float64
	paused     bool
	micMuted   bool
	iconRec    uintptr
	iconMuted  uintptr
	iconPaused uintptr
	started    bool
	stopped    bool
	doneCh     chan struct{}
}

func NewRecordingTrayController(
	title string,
	canMuteMic bool,
	initialMicMuted bool,
	onToggleMic func(),
	onTogglePause func(),
	onStop func(),
) *RecordingTrayController {
	return &RecordingTrayController{
		title:         title,
		canMuteMic:    canMuteMic,
		micMuted:      initialMicMuted,
		onToggleMic:   onToggleMic,
		onTogglePause: onTogglePause,
		onStop:        onStop,
		doneCh:        make(chan struct{}),
	}
}

func createCircleIcon(r, g, b byte) uintptr {
	const size = 16
	colorBits := make([]byte, size*size*4)
	maskBits := make([]byte, size*size/8)

	cx := 7.5
	cy := 7.5
	outerR2 := 6.5 * 6.5
	innerR2 := 5.2 * 5.2

	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			dx := float64(x) - cx
			dy := float64(y) - cy
			d2 := dx*dx + dy*dy
			idx := (y*size + x) * 4
			if d2 <= outerR2 {
				if d2 <= innerR2 {
					colorBits[idx+0] = b
					colorBits[idx+1] = g
					colorBits[idx+2] = r
					colorBits[idx+3] = 255
				} else {
					// Clean white ring border so icon stays crisp on both dark & light taskbars
					colorBits[idx+0] = 255
					colorBits[idx+1] = 255
					colorBits[idx+2] = 255
					colorBits[idx+3] = 255
				}
			} else {
				// Transparent pixel: set bit in AND mask
				byteIdx := (y*size + x) / 8
				bitIdx := uint(7 - ((y*size + x) % 8))
				maskBits[byteIdx] |= 1 << bitIdx
			}
		}
	}

	hbmColor, _, _ := procCreateBitmap.Call(size, size, 1, 32, uintptr(unsafe.Pointer(&colorBits[0])))
	hbmMask, _, _ := procCreateBitmap.Call(size, size, 1, 1, uintptr(unsafe.Pointer(&maskBits[0])))
	if hbmColor == 0 || hbmMask == 0 {
		if hbmColor != 0 {
			procDeleteObject.Call(hbmColor)
		}
		if hbmMask != 0 {
			procDeleteObject.Call(hbmMask)
		}
		return 0
	}

	ii := iconInfo{
		fIcon:    1,
		hbmMask:  hbmMask,
		hbmColor: hbmColor,
	}
	hIcon, _, _ := procCreateIconIndirect.Call(uintptr(unsafe.Pointer(&ii)))
	procDeleteObject.Call(hbmColor)
	procDeleteObject.Call(hbmMask)
	return hIcon
}

func trayWndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	activeTrayMu.Lock()
	ctrl := activeTray
	activeTrayMu.Unlock()

	switch msg {
	case wmTrayIcon:
		ev := uint32(lParam & 0xFFFF)
		if ctrl != nil {
			if ev == wmLButtonUp {
				if ctrl.canMuteMic && ctrl.onToggleMic != nil {
					go ctrl.onToggleMic()
				}
				return 0
			}
			if ev == wmRButtonUp {
				ctrl.showContextMenu(hwnd)
				return 0
			}
		}
		return 0

	case wmTrayUpdate:
		if ctrl != nil {
			ctrl.applyTrayIconUpdate(hwnd)
		}
		return 0

	case wmTrayQuit:
		procDestroyWindow.Call(hwnd)
		return 0

	case wmDestroy:
		procPostQuitMessage.Call(0)
		return 0
	}

	ret, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
	return ret
}

func (t *RecordingTrayController) Start() {
	go t.runLoop()
}

func (t *RecordingTrayController) Update(elapsedSec float64, paused, micMuted bool) {
	t.mu.Lock()
	t.elapsedSec = elapsedSec
	t.paused = paused
	t.micMuted = micMuted
	hwnd := t.hwnd
	stopped := t.stopped
	t.mu.Unlock()

	if hwnd != 0 && !stopped {
		procPostMessageW.Call(hwnd, wmTrayUpdate, 0, 0)
	}
}

func (t *RecordingTrayController) Stop() {
	t.mu.Lock()
	if t.stopped {
		t.mu.Unlock()
		return
	}
	t.stopped = true
	hwnd := t.hwnd
	started := t.started
	t.mu.Unlock()

	if hwnd != 0 {
		procPostMessageW.Call(hwnd, wmTrayQuit, 0, 0)
	}
	if started {
		<-t.doneCh
	}
}

func (t *RecordingTrayController) runLoop() {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	defer close(t.doneCh)

	t.mu.Lock()
	t.started = true
	t.mu.Unlock()

	hInst, _, _ := procGetModuleHandleW.Call(0)
	className, _ := syscall.UTF16PtrFromString("AlongMeetingTrayWindowClass")
	winTitle, _ := syscall.UTF16PtrFromString("Along Meeting Recorder")

	wc := wndClassExW{
		cbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
		lpfnWndProc:   syscall.NewCallback(trayWndProc),
		hInstance:     hInst,
		lpszClassName: className,
	}
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	hwnd, _, _ := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(winTitle)),
		0, 0, 0, 0, 0,
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		return
	}

	t.iconRec = createCircleIcon(220, 38, 38)    // Red: live recording
	t.iconMuted = createCircleIcon(245, 158, 11) // Amber: mic muted
	t.iconPaused = createCircleIcon(100, 116, 139) // Slate: paused

	activeTrayMu.Lock()
	activeTray = t
	activeTrayMu.Unlock()

	t.mu.Lock()
	t.hwnd = hwnd
	alreadyStopped := t.stopped
	t.mu.Unlock()

	if alreadyStopped {
		procDestroyWindow.Call(hwnd)
		t.cleanupIcons()
		return
	}

	nid := t.buildNotifyIconData(hwnd)
	procShellNotifyIconW.Call(nimAdd, uintptr(unsafe.Pointer(&nid)))

	var m winMsg
	for {
		r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}

	delNid := notifyIconDataW{
		cbSize: uint32(unsafe.Sizeof(notifyIconDataW{})),
		hWnd:   hwnd,
		uID:    1,
	}
	procShellNotifyIconW.Call(nimDelete, uintptr(unsafe.Pointer(&delNid)))
	t.cleanupIcons()

	activeTrayMu.Lock()
	if activeTray == t {
		activeTray = nil
	}
	activeTrayMu.Unlock()
}

func (t *RecordingTrayController) cleanupIcons() {
	if t.iconRec != 0 {
		procDestroyIcon.Call(t.iconRec)
		t.iconRec = 0
	}
	if t.iconMuted != 0 {
		procDestroyIcon.Call(t.iconMuted)
		t.iconMuted = 0
	}
	if t.iconPaused != 0 {
		procDestroyIcon.Call(t.iconPaused)
		t.iconPaused = 0
	}
}

func (t *RecordingTrayController) buildNotifyIconData(hwnd uintptr) notifyIconDataW {
	t.mu.Lock()
	elapsed := t.elapsedSec
	paused := t.paused
	micMuted := t.micMuted
	t.mu.Unlock()

	icon := t.iconRec
	stateLabel := "REC"
	if paused {
		icon = t.iconPaused
		stateLabel = "PAUSED"
	} else if t.canMuteMic && micMuted {
		icon = t.iconMuted
		stateLabel = "MIC MUTED"
	}

	tip := fmt.Sprintf("Along Meeting [%s %s] - %s", stateLabel, FormatElapsedClock(elapsed), t.title)
	tipUTF16, _ := syscall.UTF16FromString(tip)

	nid := notifyIconDataW{
		cbSize:           uint32(unsafe.Sizeof(notifyIconDataW{})),
		hWnd:             hwnd,
		uID:              1,
		uFlags:           nifMessage | nifIcon | nifTip,
		uCallbackMessage: wmTrayIcon,
		hIcon:            icon,
	}
	maxCopy := len(nid.szTip) - 1
	if len(tipUTF16) < maxCopy {
		maxCopy = len(tipUTF16)
	}
	copy(nid.szTip[:], tipUTF16[:maxCopy])
	return nid
}

func (t *RecordingTrayController) applyTrayIconUpdate(hwnd uintptr) {
	nid := t.buildNotifyIconData(hwnd)
	procShellNotifyIconW.Call(nimModify, uintptr(unsafe.Pointer(&nid)))
}

func (t *RecordingTrayController) showContextMenu(hwnd uintptr) {
	t.mu.Lock()
	elapsed := t.elapsedSec
	paused := t.paused
	micMuted := t.micMuted
	t.mu.Unlock()

	menu, _, _ := procCreatePopupMenu.Call()
	if menu == 0 {
		return
	}
	defer procDestroyMenu.Call(menu)

	headerText, _ := syscall.UTF16PtrFromString(
		fmt.Sprintf("Along Meeting (%s)", FormatElapsedClock(elapsed)),
	)
	procAppendMenuW.Call(menu, mfString|mfGrayed, 0, uintptr(unsafe.Pointer(headerText)))
	procAppendMenuW.Call(menu, mfSeparator, 0, 0)

	if t.canMuteMic {
		micLabel := "Mute Microphone (Left-Click Tray)"
		if micMuted {
			micLabel = "Unmute Microphone (Left-Click Tray)"
		}
		micPtr, _ := syscall.UTF16PtrFromString(micLabel)
		procAppendMenuW.Call(menu, mfString, cmdToggleMic, uintptr(unsafe.Pointer(micPtr)))
	}

	pauseLabel := "Pause Recording"
	if paused {
		pauseLabel = "Resume Recording"
	}
	pausePtr, _ := syscall.UTF16PtrFromString(pauseLabel)
	procAppendMenuW.Call(menu, mfString, cmdTogglePause, uintptr(unsafe.Pointer(pausePtr)))

	procAppendMenuW.Call(menu, mfSeparator, 0, 0)

	stopPtr, _ := syscall.UTF16PtrFromString("Stop Recording")
	procAppendMenuW.Call(menu, mfString, cmdStopRec, uintptr(unsafe.Pointer(stopPtr)))

	var pt winPoint
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	procSetForegroundWindow.Call(hwnd)

	cmd, _, _ := procTrackPopupMenu.Call(
		menu,
		tpmRightButton|tpmBottomAlign|tpmReturnCmd,
		uintptr(pt.x),
		uintptr(pt.y),
		0,
		hwnd,
		0,
	)

	switch uint32(cmd) {
	case cmdToggleMic:
		if t.onToggleMic != nil {
			go t.onToggleMic()
		}
	case cmdTogglePause:
		if t.onTogglePause != nil {
			go t.onTogglePause()
		}
	case cmdStopRec:
		if t.onStop != nil {
			go t.onStop()
		}
	}
}
