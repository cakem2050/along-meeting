//go:build windows

package main

import (
	"encoding/binary"
	"fmt"
	"syscall"
	"time"
	"unsafe"
)

type GUID struct {
	Data1 uint32
	Data2 uint16
	Data3 uint16
	Data4 [8]byte
}

type propertyKey struct {
	fmtid GUID
	pid   uint32
}

var (
	ole32                = syscall.NewLazyDLL("ole32.dll")
	procCoInitializeEx   = ole32.NewProc("CoInitializeEx")
	procCoUninitialize   = ole32.NewProc("CoUninitialize")
	procCoCreateInstance = ole32.NewProc("CoCreateInstance")
	procCoTaskMemFree    = ole32.NewProc("CoTaskMemFree")
	procPropVariantClear = ole32.NewProc("PropVariantClear")

	kernel32                 = syscall.NewLazyDLL("kernel32.dll")
	procCreateEventW         = kernel32.NewProc("CreateEventW")
	procWaitForSingleObject  = kernel32.NewProc("WaitForSingleObject")
	procCloseHandle          = kernel32.NewProc("CloseHandle")

	advapi32            = syscall.NewLazyDLL("advapi32.dll")
	procRegOpenKeyExW   = advapi32.NewProc("RegOpenKeyExW")
	procRegQueryValueEx = advapi32.NewProc("RegQueryValueExW")
	procRegCloseKey     = advapi32.NewProc("RegCloseKey")
)

const (
	coinitMultithreaded = 0x0
	clsctxAll           = 0x17
	stgmRead            = 0x0

	eRender  = 0
	eCapture = 1

	eConsole = 0

	deviceStateActive = 0x00000001

	audclntSharemodeShared         = 0
	audclntStreamflagsLoopback     = 0x00020000
	audclntStreamflagsEventCallback = 0x00040000

	audclntBufferflagsSilent = 0x00000002

	waveFormatPCM        = 1
	waveFormatIEEEFloat  = 3
	waveFormatExtensible = 0xFFFE

	vtLPWSTR = 31

	hkeyCurrentUser = uintptr(0x80000001)
	keyRead         = 0x20019

	hrAccessDenied             = 0x80070005
	hrAudclntDeviceInvalidated = 0x88890004
	hrAudclntBufferEmpty       = 0x08890001
	hrNotFound                 = 0x80070490
)

var (
	clsidMMDeviceEnumerator = GUID{0xBCDE0395, 0xE52F, 0x467C, [8]byte{0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}}
	iidIMMDeviceEnumerator  = GUID{0xA95664D2, 0x9614, 0x4F35, [8]byte{0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}}
	iidIAudioClient         = GUID{0x1CB9AD4C, 0xDBFA, 0x4C32, [8]byte{0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2}}
	iidIAudioCaptureClient  = GUID{0xC8ADBD64, 0xE71E, 0x48A0, [8]byte{0xA4, 0xDE, 0x18, 0x5C, 0x39, 0x5C, 0xD3, 0x17}}
	iidIAudioRenderClient   = GUID{0xF294ACFC, 0x3146, 0x4483, [8]byte{0xA7, 0xBF, 0xAD, 0xDC, 0xA7, 0xC2, 0x60, 0xE2}}

	ksSubtypePCM       = GUID{0x00000001, 0x0000, 0x0010, [8]byte{0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71}}
	ksSubtypeIEEEFloat = GUID{0x00000003, 0x0000, 0x0010, [8]byte{0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71}}

	pkeyDeviceFriendlyName = propertyKey{
		fmtid: GUID{0xA45C254E, 0xDF1C, 0x4EFD, [8]byte{0x80, 0x20, 0x67, 0xD1, 0x46, 0xA8, 0x50, 0xE0}},
		pid:   14,
	}
)

func comCall(obj unsafe.Pointer, vtableIndex uintptr, args ...uintptr) uintptr {
	vtbl := *(*unsafe.Pointer)(obj)
	fn := *(*uintptr)(unsafe.Add(vtbl, vtableIndex*unsafe.Sizeof(uintptr(0))))
	allArgs := make([]uintptr, 0, len(args)+1)
	allArgs = append(allArgs, uintptr(obj))
	allArgs = append(allArgs, args...)
	hr, _, _ := syscall.SyscallN(fn, allArgs...)
	return hr
}

func comRelease(obj unsafe.Pointer) {
	if obj != nil {
		comCall(obj, 2)
	}
}

func hrFailed(hr uintptr) bool {
	return int32(uint32(hr)) < 0
}

func hrHex(hr uintptr) string {
	return fmt.Sprintf("0x%08X", uint32(hr))
}

func utf16PtrToString(p unsafe.Pointer) string {
	if p == nil {
		return ""
	}
	var chars []uint16
	for i := uintptr(0); i < 1024; i++ {
		ch := *(*uint16)(unsafe.Add(p, i*2))
		if ch == 0 {
			break
		}
		chars = append(chars, ch)
	}
	return syscall.UTF16ToString(chars)
}

func coInitMTA() bool {
	hr, _, _ := procCoInitializeEx.Call(0, coinitMultithreaded)
	// S_OK (0) or S_FALSE (1) require matching CoUninitialize
	return uint32(hr) == 0 || uint32(hr) == 1
}

func coUninit(shouldUninit bool) {
	if shouldUninit {
		procCoUninitialize.Call()
	}
}

func createDeviceEnumerator() (unsafe.Pointer, error) {
	var enumerator unsafe.Pointer
	hr, _, _ := procCoCreateInstance.Call(
		uintptr(unsafe.Pointer(&clsidMMDeviceEnumerator)),
		0,
		clsctxAll,
		uintptr(unsafe.Pointer(&iidIMMDeviceEnumerator)),
		uintptr(unsafe.Pointer(&enumerator)),
	)
	if hrFailed(hr) || enumerator == nil {
		return nil, fmt.Errorf("CoCreateInstance(MMDeviceEnumerator) failed: %s", hrHex(hr))
	}
	return enumerator, nil
}

func getDefaultEndpoint(enumerator unsafe.Pointer, dataFlow uint32) (unsafe.Pointer, uintptr) {
	var dev unsafe.Pointer
	hr := comCall(enumerator, 4, uintptr(dataFlow), uintptr(eConsole), uintptr(unsafe.Pointer(&dev)))
	return dev, hr
}

func getDeviceFriendlyName(dev unsafe.Pointer) string {
	var store unsafe.Pointer
	hr := comCall(dev, 4, stgmRead, uintptr(unsafe.Pointer(&store)))
	if hrFailed(hr) || store == nil {
		return ""
	}
	defer comRelease(store)

	var pv [32]byte
	hr = comCall(store, 5, uintptr(unsafe.Pointer(&pkeyDeviceFriendlyName)), uintptr(unsafe.Pointer(&pv[0])))
	if hrFailed(hr) {
		return ""
	}
	defer procPropVariantClear.Call(uintptr(unsafe.Pointer(&pv[0])))

	vt := binary.LittleEndian.Uint16(pv[0:2])
	if vt != vtLPWSTR {
		return ""
	}
	strPtr := *(*unsafe.Pointer)(unsafe.Pointer(&pv[8]))
	return utf16PtrToString(strPtr)
}

func parseWaveFormat(ptr unsafe.Pointer) (AudioFormat, error) {
	if ptr == nil {
		return AudioFormat{}, fmt.Errorf("null WAVEFORMATEX pointer")
	}
	b := unsafe.Slice((*byte)(ptr), 40)
	formatTag := binary.LittleEndian.Uint16(b[0:2])
	channels := binary.LittleEndian.Uint16(b[2:4])
	sampleRate := binary.LittleEndian.Uint32(b[4:8])
	bitsPerSample := binary.LittleEndian.Uint16(b[14:16])

	isFloat := false
	switch formatTag {
	case waveFormatIEEEFloat:
		isFloat = true
	case waveFormatPCM:
		isFloat = false
	case waveFormatExtensible:
		var sub GUID
		sub.Data1 = binary.LittleEndian.Uint32(b[24:28])
		sub.Data2 = binary.LittleEndian.Uint16(b[28:30])
		sub.Data3 = binary.LittleEndian.Uint16(b[30:32])
		copy(sub.Data4[:], b[32:40])
		if sub == ksSubtypeIEEEFloat {
			isFloat = true
		} else if sub == ksSubtypePCM {
			isFloat = false
		} else {
			return AudioFormat{}, fmt.Errorf("unsupported WAVEFORMATEXTENSIBLE subtype")
		}
	default:
		return AudioFormat{}, fmt.Errorf("unsupported wave format tag %d", formatTag)
	}

	return AudioFormat{
		SampleRate:    sampleRate,
		Channels:      channels,
		BitsPerSample: bitsPerSample,
		IsFloat:       isFloat,
	}, nil
}

func readRegistryStringValue(subKey, valueName string) (string, bool) {
	subKeyPtr, err := syscall.UTF16PtrFromString(subKey)
	if err != nil {
		return "", false
	}
	var hKey uintptr
	r, _, _ := procRegOpenKeyExW.Call(
		hkeyCurrentUser,
		uintptr(unsafe.Pointer(subKeyPtr)),
		0,
		keyRead,
		uintptr(unsafe.Pointer(&hKey)),
	)
	if r != 0 {
		return "", false
	}
	defer procRegCloseKey.Call(hKey)

	valPtr, err := syscall.UTF16PtrFromString(valueName)
	if err != nil {
		return "", false
	}
	var valType uint32
	var buf [256]uint16
	bufBytes := uint32(len(buf) * 2)
	r, _, _ = procRegQueryValueEx.Call(
		hKey,
		uintptr(unsafe.Pointer(valPtr)),
		0,
		uintptr(unsafe.Pointer(&valType)),
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(unsafe.Pointer(&bufBytes)),
	)
	if r != 0 {
		return "", false
	}
	return syscall.UTF16ToString(buf[:]), true
}

func detectWindowsMicPrivacyStatus() string {
	// Check both overall microphone privacy toggle and desktop (NonPackaged) app toggle
	paths := []string{
		`SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged`,
	}
	for _, p := range paths {
		if val, ok := readRegistryStringValue(p, "Value"); ok {
			if val == "Deny" {
				return "denied"
			}
		}
	}
	return "authorized"
}

func checkWindowsPermissionsPayload() map[string]any {
	uninit := coInitMTA()
	defer coUninit(uninit)

	micPerm := detectWindowsMicPrivacyStatus()
	devices := []map[string]any{}
	hasCapture := false
	hasRender := false

	enumerator, err := createDeviceEnumerator()
	if err == nil && enumerator != nil {
		defer comRelease(enumerator)

		// Enumerate active capture devices (microphones)
		var coll unsafe.Pointer
		if hr := comCall(enumerator, 3, eCapture, deviceStateActive, uintptr(unsafe.Pointer(&coll))); !hrFailed(hr) && coll != nil {
			var count uint32
			if hr2 := comCall(coll, 3, uintptr(unsafe.Pointer(&count))); !hrFailed(hr2) {
				for i := uint32(0); i < count; i++ {
					var dev unsafe.Pointer
					if hr3 := comCall(coll, 4, uintptr(i), uintptr(unsafe.Pointer(&dev))); !hrFailed(hr3) && dev != nil {
						hasCapture = true
						name := getDeviceFriendlyName(dev)
						if name == "" {
							name = fmt.Sprintf("Microphone %d", i+1)
						}
						devices = append(devices, map[string]any{
							"id":   fmt.Sprintf("capture-%d", i),
							"name": name,
							"kind": "mic",
						})
						comRelease(dev)
					}
				}
			}
			comRelease(coll)
		}

		// Verify default capture endpoint accessibility (catches access denied even if registry differs)
		if dev, hr := getDefaultEndpoint(enumerator, eCapture); !hrFailed(hr) && dev != nil {
			hasCapture = true
			var ac unsafe.Pointer
			hrAct := comCall(dev, 3, uintptr(unsafe.Pointer(&iidIAudioClient)), clsctxAll, 0, uintptr(unsafe.Pointer(&ac)))
			if uint32(hrAct) == hrAccessDenied {
				micPerm = "denied"
			} else if !hrFailed(hrAct) && ac != nil {
				var mixFmt unsafe.Pointer
				if hrFmt := comCall(ac, 8, uintptr(unsafe.Pointer(&mixFmt))); !hrFailed(hrFmt) && mixFmt != nil {
					hrInit := comCall(ac, 3, audclntSharemodeShared, 0, uintptr(2000000), 0, uintptr(mixFmt), 0)
					if uint32(hrInit) == hrAccessDenied {
						micPerm = "denied"
					}
					procCoTaskMemFree.Call(uintptr(mixFmt))
				}
				comRelease(ac)
			}
			comRelease(dev)
		}

		// Check default render endpoint (required for WASAPI loopback system audio)
		if dev, hr := getDefaultEndpoint(enumerator, eRender); !hrFailed(hr) && dev != nil {
			hasRender = true
			comRelease(dev)
		}
	}

	if !hasCapture && micPerm == "authorized" {
		// No active microphone connected, keep authorized unless privacy explicitly denied
		micPerm = "authorized"
	}

	return map[string]any{
		"type":             "permissions",
		"platform":         "win32",
		"arch":             "x64",
		"micPermission":    micPerm,
		"screenPermission": hasRender, // WASAPI loopback requires no Screen Recording permission on Windows
		"devices":          devices,
	}
}

// wasapiStream captures either the default microphone (loopback=false) or default
// system audio output via WASAPI loopback (loopback=true).
type wasapiStream struct {
	loopback bool
	onAudio  func(samples16k []float32, isSilent bool)
}

// run blocks until stopCh is closed, automatically recovering if the Windows
// default audio endpoint changes (e.g. headset unplugged or Bluetooth switched).
func (s *wasapiStream) run(stopCh <-chan struct{}, readyCh chan<- error) {
	uninit := coInitMTA()
	defer coUninit(uninit)

	sentReady := false
	signalReady := func(err error) {
		if !sentReady && readyCh != nil {
			sentReady = true
			readyCh <- err
		}
	}

	for {
		select {
		case <-stopCh:
			signalReady(nil)
			return
		default:
		}

		invalidated, fatalErr := s.captureOnce(stopCh, func() {
			signalReady(nil)
		})
		if fatalErr != nil {
			if !sentReady {
				signalReady(fatalErr)
				return
			}
			// Transient error after already running — wait briefly and retry
			select {
			case <-stopCh:
				return
			case <-time.After(400 * time.Millisecond):
				continue
			}
		}
		if !invalidated {
			return
		}
		// Endpoint changed/invalidated: wait briefly and reconnect to new default endpoint
		select {
		case <-stopCh:
			return
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func (s *wasapiStream) captureOnce(stopCh <-chan struct{}, onStarted func()) (invalidated bool, fatalErr error) {
	enumerator, err := createDeviceEnumerator()
	if err != nil {
		return false, err
	}
	defer comRelease(enumerator)

	dataFlow := uint32(eCapture)
	streamFlags := uint32(0)
	if s.loopback {
		dataFlow = eRender
		streamFlags = audclntStreamflagsLoopback
	}

	dev, hr := getDefaultEndpoint(enumerator, dataFlow)
	if hrFailed(hr) || dev == nil {
		if uint32(hr) == hrNotFound {
			if s.loopback {
				return false, fmt.Errorf("ไม่พบอุปกรณ์ลำโพง/Output สำหรับจับเสียงระบบ (WASAPI Loopback)")
			}
			return false, fmt.Errorf("ไม่พบไมโครโฟนที่เปิดใช้งานอยู่ใน Windows")
		}
		return false, fmt.Errorf("GetDefaultAudioEndpoint failed: %s", hrHex(hr))
	}
	defer comRelease(dev)

	var audioClient unsafe.Pointer
	hr = comCall(dev, 3, uintptr(unsafe.Pointer(&iidIAudioClient)), clsctxAll, 0, uintptr(unsafe.Pointer(&audioClient)))
	if hrFailed(hr) || audioClient == nil {
		if uint32(hr) == hrAccessDenied {
			return false, fmt.Errorf("MIC_PERMISSION_DENIED: Windows ปิดสิทธิ์ไมโครโฟนสำหรับแอปเดสก์ท็อป กรุณาเปิดใน Settings > Privacy & security > Microphone")
		}
		return false, fmt.Errorf("IMMDevice.Activate(IAudioClient) failed: %s", hrHex(hr))
	}
	defer comRelease(audioClient)

	var mixFmtPtr unsafe.Pointer
	hr = comCall(audioClient, 8, uintptr(unsafe.Pointer(&mixFmtPtr)))
	if hrFailed(hr) || mixFmtPtr == nil {
		return false, fmt.Errorf("IAudioClient.GetMixFormat failed: %s", hrHex(hr))
	}
	defer procCoTaskMemFree.Call(uintptr(mixFmtPtr))

	audioFmt, err := parseWaveFormat(mixFmtPtr)
	if err != nil {
		return false, err
	}

	// 200ms buffer duration in 100-nanosecond units
	const bufferDurationHns = uintptr(2000000)
	hr = comCall(audioClient, 3, audclntSharemodeShared, uintptr(streamFlags), bufferDurationHns, 0, uintptr(mixFmtPtr), 0)
	if hrFailed(hr) {
		if uint32(hr) == hrAccessDenied {
			return false, fmt.Errorf("MIC_PERMISSION_DENIED: Windows ปิดสิทธิ์ไมโครโฟน กรุณาเปิดใน Settings > Privacy & security > Microphone")
		}
		return false, fmt.Errorf("IAudioClient.Initialize failed: %s", hrHex(hr))
	}

	var captureClient unsafe.Pointer
	hr = comCall(audioClient, 14, uintptr(unsafe.Pointer(&iidIAudioCaptureClient)), uintptr(unsafe.Pointer(&captureClient)))
	if hrFailed(hr) || captureClient == nil {
		return false, fmt.Errorf("IAudioClient.GetService(IAudioCaptureClient) failed: %s", hrHex(hr))
	}
	defer comRelease(captureClient)

	// For WASAPI Loopback, keep a silent render stream open on the same render endpoint
	// so Windows keeps advancing the loopback audio clock even when all apps are silent.
	var silenceClient unsafe.Pointer
	var silenceStopCh chan struct{}
	if s.loopback {
		var rc unsafe.Pointer
		if hrS := comCall(dev, 3, uintptr(unsafe.Pointer(&iidIAudioClient)), clsctxAll, 0, uintptr(unsafe.Pointer(&rc))); !hrFailed(hrS) && rc != nil {
			var sFmt unsafe.Pointer
			if hrF := comCall(rc, 8, uintptr(unsafe.Pointer(&sFmt))); !hrFailed(hrF) && sFmt != nil {
				if hrI := comCall(rc, 3, audclntSharemodeShared, 0, bufferDurationHns, 0, uintptr(sFmt), 0); !hrFailed(hrI) {
					var renderClient unsafe.Pointer
					if hrG := comCall(rc, 14, uintptr(unsafe.Pointer(&iidIAudioRenderClient)), uintptr(unsafe.Pointer(&renderClient))); !hrFailed(hrG) && renderClient != nil {
						var bufFrames uint32
						_ = comCall(rc, 4, uintptr(unsafe.Pointer(&bufFrames)))
						var pData unsafe.Pointer
						if bufFrames > 0 {
							if hrB := comCall(renderClient, 3, uintptr(bufFrames), uintptr(unsafe.Pointer(&pData))); !hrFailed(hrB) {
								_ = comCall(renderClient, 4, uintptr(bufFrames), audclntBufferflagsSilent)
							}
						}
						if hrStart := comCall(rc, 10); !hrFailed(hrStart) {
							silenceClient = rc
							silenceStopCh = make(chan struct{})
							go pumpSilenceLoop(rc, renderClient, bufFrames, silenceStopCh)
						} else {
							comRelease(renderClient)
							comRelease(rc)
						}
					} else {
						comRelease(rc)
					}
				} else {
					comRelease(rc)
				}
				procCoTaskMemFree.Call(uintptr(sFmt))
			} else {
				comRelease(rc)
			}
		}
	}
	if silenceClient != nil {
		defer func() {
			close(silenceStopCh)
			_ = comCall(silenceClient, 11) // Stop
			comRelease(silenceClient)
		}()
	}

	hr = comCall(audioClient, 10) // Start
	if hrFailed(hr) {
		return false, fmt.Errorf("IAudioClient.Start failed: %s", hrHex(hr))
	}
	defer func() {
		_ = comCall(audioClient, 11) // Stop
	}()

	onStarted()

	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-stopCh:
			return false, nil
		case <-ticker.C:
			for {
				var packetFrames uint32
				hr = comCall(captureClient, 5, uintptr(unsafe.Pointer(&packetFrames)))
				if hrFailed(hr) {
					if uint32(hr) == hrAudclntDeviceInvalidated {
						return true, nil
					}
					return false, fmt.Errorf("GetNextPacketSize failed: %s", hrHex(hr))
				}
				if packetFrames == 0 {
					break
				}

				var dataPtr unsafe.Pointer
				var numFrames uint32
				var flags uint32
				var devPos uint64
				var qpcPos uint64
				hr = comCall(
					captureClient,
					3,
					uintptr(unsafe.Pointer(&dataPtr)),
					uintptr(unsafe.Pointer(&numFrames)),
					uintptr(unsafe.Pointer(&flags)),
					uintptr(unsafe.Pointer(&devPos)),
					uintptr(unsafe.Pointer(&qpcPos)),
				)
				if uint32(hr) == hrAudclntBufferEmpty {
					break
				}
				if hrFailed(hr) {
					if uint32(hr) == hrAudclntDeviceInvalidated {
						return true, nil
					}
					return false, fmt.Errorf("GetBuffer failed: %s", hrHex(hr))
				}

				if numFrames > 0 {
					isSilent := (flags&audclntBufferflagsSilent) != 0 || dataPtr == nil
					var samples16k []float32
					if isSilent {
						outCount := int(float64(numFrames) * float64(targetSampleRate) / float64(audioFmt.SampleRate))
						if outCount < 1 {
							outCount = 1
						}
						samples16k = make([]float32, outCount)
					} else {
						byteLen := int(numFrames) * int(audioFmt.Channels) * int(audioFmt.BitsPerSample/8)
						raw := unsafe.Slice((*byte)(dataPtr), byteLen)
						mono := DecodeFramesToMonoFloat32(raw, int(numFrames), audioFmt)
						samples16k = ResampleLinearMono(mono, float64(audioFmt.SampleRate), float64(targetSampleRate))
					}
					_ = comCall(captureClient, 4, uintptr(numFrames)) // ReleaseBuffer

					if len(samples16k) > 0 && s.onAudio != nil {
						s.onAudio(samples16k, isSilent)
					}
				} else {
					_ = comCall(captureClient, 4, 0)
				}
			}
		}
	}
}

func pumpSilenceLoop(audioClient, renderClient unsafe.Pointer, bufferFrames uint32, stopCh <-chan struct{}) {
	defer comRelease(renderClient)
	ticker := time.NewTicker(40 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-stopCh:
			return
		case <-ticker.C:
			var padding uint32
			if hr := comCall(audioClient, 6, uintptr(unsafe.Pointer(&padding))); hrFailed(hr) {
				return
			}
			if bufferFrames <= padding {
				continue
			}
			avail := bufferFrames - padding
			var pData unsafe.Pointer
			if hr := comCall(renderClient, 3, uintptr(avail), uintptr(unsafe.Pointer(&pData))); !hrFailed(hr) {
				_ = comCall(renderClient, 4, uintptr(avail), audclntBufferflagsSilent)
			}
		}
	}
}
