//go:build windows

package main

import (
	"encoding/binary"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	mfplat                        = syscall.NewLazyDLL("mfplat.dll")
	procMFStartup                 = mfplat.NewProc("MFStartup")
	procMFShutdown                = mfplat.NewProc("MFShutdown")
	procMFCreateMediaType         = mfplat.NewProc("MFCreateMediaType")
	procMFCreateAttributes        = mfplat.NewProc("MFCreateAttributes")
	procMFCreateSample            = mfplat.NewProc("MFCreateSample")
	procMFCreateMemoryBuffer      = mfplat.NewProc("MFCreateMemoryBuffer")
	mfreadwrite                   = syscall.NewLazyDLL("mfreadwrite.dll")
	procMFCreateSinkWriterFromURL = mfreadwrite.NewProc("MFCreateSinkWriterFromURL")
)

const (
	mfVersion     = 0x00020070
	mfStartupLite = 0x00000001

	mfAacSampleRate = 44100
	mfAacBitrateBps = 96000 // 96 kbps (minimum guaranteed bitrate for Windows MF AAC Encoder at 44.1kHz mono)
	mfAacAvgBytes   = mfAacBitrateBps / 8
)

var (
	mfMediaTypeAudio                 = GUID{0x73647561, 0x0000, 0x0010, [8]byte{0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71}}
	mfAudioFormatPCM                 = GUID{0x00000001, 0x0000, 0x0010, [8]byte{0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71}}
	mfAudioFormatAAC                 = GUID{0x00001610, 0x0000, 0x0010, [8]byte{0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71}}
	mfMTMajorType                    = GUID{0x48EBA18E, 0xF8C9, 0x4687, [8]byte{0xBF, 0x11, 0x0A, 0x74, 0xC9, 0xF9, 0x6A, 0x8F}}
	mfMTSubtype                      = GUID{0xF7E34C9A, 0x42E8, 0x4714, [8]byte{0xB7, 0x4B, 0xCB, 0x29, 0xD7, 0x2C, 0x35, 0xE5}}
	mfMTAudioBitsPerSample           = GUID{0xF2DEB57F, 0x40FA, 0x4764, [8]byte{0xAA, 0x33, 0xED, 0x4F, 0x2D, 0x1F, 0xF6, 0x69}}
	mfMTAudioSamplesPerSecond        = GUID{0x5FAEEAE7, 0x0290, 0x4C31, [8]byte{0x9E, 0x8A, 0xC5, 0x34, 0xF6, 0x8D, 0x9D, 0xBA}}
	mfMTAudioNumChannels             = GUID{0x37E48BF5, 0x645E, 0x4C5B, [8]byte{0x89, 0xDE, 0xAD, 0xA9, 0xE2, 0x9B, 0x69, 0x6A}}
	mfMTAudioAvgBytesPerSecond       = GUID{0x1AAB75C8, 0xCFEF, 0x451C, [8]byte{0xAB, 0x95, 0xAC, 0x03, 0x4B, 0x8E, 0x17, 0x31}}
	mfMTAudioBlockAlignment          = GUID{0x322DE230, 0x9EEB, 0x43BD, [8]byte{0xAB, 0x7A, 0xFF, 0x41, 0x22, 0x51, 0x54, 0x1D}}
	mfMTAACPayloadType               = GUID{0xBFBABE79, 0x7434, 0x4D1C, [8]byte{0x94, 0xF0, 0x72, 0xA3, 0xB9, 0xE1, 0x71, 0x88}}
	mfMTAACAudioProfileLevel         = GUID{0x7632F0E6, 0x9538, 0x4D61, [8]byte{0xAC, 0xDA, 0xEA, 0x29, 0xC8, 0xC1, 0x44, 0x56}}
	mfTranscodeContainerType         = GUID{0x150FF23F, 0x4ABC, 0x478B, [8]byte{0xAC, 0x4F, 0xE1, 0x91, 0x6F, 0xBA, 0x1C, 0xCA}}
	mfTranscodeContainerTypeMPEG4    = GUID{0xDC6CD05D, 0xB9D0, 0x40EF, [8]byte{0xBD, 0x35, 0xFA, 0x62, 0x2C, 0x1A, 0xB2, 0x8A}}
)

func mfSetGUID(attr unsafe.Pointer, key *GUID, val *GUID) uintptr {
	// IMFAttributes::SetGUID is vtable index 24
	return comCall(attr, 24, uintptr(unsafe.Pointer(key)), uintptr(unsafe.Pointer(val)))
}

func mfSetUINT32(attr unsafe.Pointer, key *GUID, val uint32) uintptr {
	// IMFAttributes::SetUINT32 is vtable index 21
	return comCall(attr, 21, uintptr(unsafe.Pointer(key)), uintptr(val))
}

// encodeFloat16kToM4aViaMF encodes 16kHz mono float32 samples into an M4A (AAC-LC)
// file using Windows Media Foundation (built into Windows 10/11).
func encodeFloat16kToM4aViaMF(samples16k []float32, outM4aPath string) error {
	if len(samples16k) == 0 {
		return fmt.Errorf("no samples to encode")
	}
	if err := mfplat.Load(); err != nil {
		return err
	}
	if err := mfreadwrite.Load(); err != nil {
		return err
	}

	uninit := coInitMTA()
	defer coUninit(uninit)

	hr, _, _ := procMFStartup.Call(mfVersion, mfStartupLite)
	if hrFailed(hr) {
		return fmt.Errorf("MFStartup failed: %s", hrHex(hr))
	}
	defer procMFShutdown.Call()

	// Windows MF AAC Encoder requires 44100 Hz or 48000 Hz input
	samples44k := ResampleLinearMono(samples16k, float64(targetSampleRate), float64(mfAacSampleRate))
	if len(samples44k) == 0 {
		return fmt.Errorf("resample to 44.1kHz produced empty buffer")
	}

	var attrs unsafe.Pointer
	hr, _, _ = procMFCreateAttributes.Call(uintptr(unsafe.Pointer(&attrs)), 1)
	if !hrFailed(hr) && attrs != nil {
		defer comRelease(attrs)
		_ = mfSetGUID(attrs, &mfTranscodeContainerType, &mfTranscodeContainerTypeMPEG4)
	}

	urlPtr, err := syscall.UTF16PtrFromString(outM4aPath)
	if err != nil {
		return err
	}

	var writer unsafe.Pointer
	hr, _, _ = procMFCreateSinkWriterFromURL.Call(
		uintptr(unsafe.Pointer(urlPtr)),
		0,
		uintptr(attrs),
		uintptr(unsafe.Pointer(&writer)),
	)
	if hrFailed(hr) || writer == nil {
		return fmt.Errorf("MFCreateSinkWriterFromURL failed: %s", hrHex(hr))
	}
	defer comRelease(writer)

	// Output media type: AAC-LC 44.1kHz mono 96kbps
	var outType unsafe.Pointer
	hr, _, _ = procMFCreateMediaType.Call(uintptr(unsafe.Pointer(&outType)))
	if hrFailed(hr) || outType == nil {
		return fmt.Errorf("MFCreateMediaType(out) failed: %s", hrHex(hr))
	}
	defer comRelease(outType)

	_ = mfSetGUID(outType, &mfMTMajorType, &mfMediaTypeAudio)
	_ = mfSetGUID(outType, &mfMTSubtype, &mfAudioFormatAAC)
	_ = mfSetUINT32(outType, &mfMTAudioBitsPerSample, 16)
	_ = mfSetUINT32(outType, &mfMTAudioSamplesPerSecond, mfAacSampleRate)
	_ = mfSetUINT32(outType, &mfMTAudioNumChannels, 1)
	_ = mfSetUINT32(outType, &mfMTAudioAvgBytesPerSecond, mfAacAvgBytes)
	_ = mfSetUINT32(outType, &mfMTAACPayloadType, 0)
	_ = mfSetUINT32(outType, &mfMTAACAudioProfileLevel, 0x29)

	var streamIndex uint32
	hr = comCall(writer, 3, uintptr(outType), uintptr(unsafe.Pointer(&streamIndex))) // AddStream
	if hrFailed(hr) {
		return fmt.Errorf("IMFSinkWriter.AddStream(AAC) failed: %s", hrHex(hr))
	}

	// Input media type: PCM 16-bit 44.1kHz mono
	var inType unsafe.Pointer
	hr, _, _ = procMFCreateMediaType.Call(uintptr(unsafe.Pointer(&inType)))
	if hrFailed(hr) || inType == nil {
		return fmt.Errorf("MFCreateMediaType(in) failed: %s", hrHex(hr))
	}
	defer comRelease(inType)

	_ = mfSetGUID(inType, &mfMTMajorType, &mfMediaTypeAudio)
	_ = mfSetGUID(inType, &mfMTSubtype, &mfAudioFormatPCM)
	_ = mfSetUINT32(inType, &mfMTAudioBitsPerSample, 16)
	_ = mfSetUINT32(inType, &mfMTAudioSamplesPerSecond, mfAacSampleRate)
	_ = mfSetUINT32(inType, &mfMTAudioNumChannels, 1)
	_ = mfSetUINT32(inType, &mfMTAudioBlockAlignment, 2)
	_ = mfSetUINT32(inType, &mfMTAudioAvgBytesPerSecond, mfAacSampleRate*2)

	hr = comCall(writer, 4, uintptr(streamIndex), uintptr(inType), 0) // SetInputMediaType
	if hrFailed(hr) {
		return fmt.Errorf("IMFSinkWriter.SetInputMediaType(PCM) failed: %s", hrHex(hr))
	}

	hr = comCall(writer, 5) // BeginWriting
	if hrFailed(hr) {
		return fmt.Errorf("IMFSinkWriter.BeginWriting failed: %s", hrHex(hr))
	}

	// Feed samples in 1-second frames (44100 samples = 88200 bytes)
	const blockSamples = mfAacSampleRate
	var writtenSamples int64
	for offset := 0; offset < len(samples44k); offset += blockSamples {
		end := offset + blockSamples
		if end > len(samples44k) {
			end = len(samples44k)
		}
		chunk := samples44k[offset:end]
		byteCount := uint32(len(chunk) * 2)

		var memBuf unsafe.Pointer
		hr, _, _ = procMFCreateMemoryBuffer.Call(uintptr(byteCount), uintptr(unsafe.Pointer(&memBuf)))
		if hrFailed(hr) || memBuf == nil {
			return fmt.Errorf("MFCreateMemoryBuffer failed: %s", hrHex(hr))
		}

		var dstPtr unsafe.Pointer
		hr = comCall(memBuf, 3, uintptr(unsafe.Pointer(&dstPtr)), 0, 0) // Lock
		if hrFailed(hr) || dstPtr == nil {
			comRelease(memBuf)
			return fmt.Errorf("IMFMediaBuffer.Lock failed: %s", hrHex(hr))
		}
		dst := unsafe.Slice((*byte)(dstPtr), int(byteCount))
		for i, s := range chunk {
			if s > 1.0 {
				s = 1.0
			} else if s < -1.0 {
				s = -1.0
			}
			binary.LittleEndian.PutUint16(dst[i*2:i*2+2], uint16(int16(s*32767.0)))
		}
		_ = comCall(memBuf, 4)                     // Unlock
		_ = comCall(memBuf, 6, uintptr(byteCount)) // SetCurrentLength

		var sample unsafe.Pointer
		hr, _, _ = procMFCreateSample.Call(uintptr(unsafe.Pointer(&sample)))
		if hrFailed(hr) || sample == nil {
			comRelease(memBuf)
			return fmt.Errorf("MFCreateSample failed: %s", hrHex(hr))
		}
		_ = comCall(sample, 42, uintptr(memBuf)) // AddBuffer

		sampleTimeHns := (writtenSamples * 10_000_000) / mfAacSampleRate
		sampleDurHns := (int64(len(chunk)) * 10_000_000) / mfAacSampleRate
		_ = comCall(sample, 36, uintptr(sampleTimeHns)) // SetSampleTime
		_ = comCall(sample, 38, uintptr(sampleDurHns))  // SetSampleDuration

		hr = comCall(writer, 6, uintptr(streamIndex), uintptr(sample)) // WriteSample
		comRelease(sample)
		comRelease(memBuf)
		if hrFailed(hr) {
			return fmt.Errorf("IMFSinkWriter.WriteSample failed: %s", hrHex(hr))
		}
		writtenSamples += int64(len(chunk))
	}

	hr = comCall(writer, 11) // Finalize
	if hrFailed(hr) {
		return fmt.Errorf("IMFSinkWriter.Finalize failed: %s", hrHex(hr))
	}

	st, err := os.Stat(outM4aPath)
	if err != nil || st.Size() < 128 {
		return fmt.Errorf("encoded m4a is missing or too small")
	}
	return nil
}

func encodeWavToM4aViaFfmpeg(inWavPath, outM4aPath string) error {
	ffmpegPath, err := exec.LookPath("ffmpeg")
	if err != nil {
		return err
	}
	cmd := exec.Command(ffmpegPath, "-y", "-i", inWavPath, "-c:a", "aac", "-b:a", "48k", "-ac", "1", "-ar", "16000", outM4aPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Run(); err != nil {
		return err
	}
	st, err := os.Stat(outM4aPath)
	if err != nil || st.Size() < 128 {
		return fmt.Errorf("ffmpeg output m4a missing or empty")
	}
	return nil
}

// buildMixFile mixes mic + system WAV chunks and produces the final mix file
// using a 3-layer fallback chain: Media Foundation AAC (.m4a) -> ffmpeg (.m4a) -> .wav.
func buildMixFile(micPath, systemPath, outputDir, prefix string) string {
	mixWavPath := filepath.Join(outputDir, prefix+"-mix.wav")
	mixM4aPath := filepath.Join(outputDir, prefix+"-mix.m4a")

	mixedSamples, err := MixPCM16Files(micPath, systemPath, mixWavPath)
	if err != nil || len(mixedSamples) == 0 {
		_ = os.Remove(mixWavPath)
		return ""
	}

	// Layer 1: Native Windows Media Foundation AAC (.m4a)
	if err := encodeFloat16kToM4aViaMF(mixedSamples, mixM4aPath); err == nil {
		_ = os.Remove(mixWavPath)
		return filepath.Base(mixM4aPath)
	}
	_ = os.Remove(mixM4aPath)

	// Layer 2: Optional ffmpeg AAC (.m4a)
	if err := encodeWavToM4aViaFfmpeg(mixWavPath, mixM4aPath); err == nil {
		_ = os.Remove(mixWavPath)
		return filepath.Base(mixM4aPath)
	}
	_ = os.Remove(mixM4aPath)

	// Layer 3: Crash-safe uncompressed WAV fallback (always works on Windows N)
	if _, err := os.Stat(mixWavPath); err == nil {
		return filepath.Base(mixWavPath)
	}
	return ""
}
