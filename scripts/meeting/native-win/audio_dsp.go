package main

import (
	"encoding/binary"
	"math"
)

// AudioFormat describes an incoming WASAPI audio stream format.
type AudioFormat struct {
	SampleRate    uint32
	Channels      uint16
	BitsPerSample uint16
	IsFloat       bool
}

// DecodeFramesToMonoFloat32 converts interleaved WASAPI frames (IEEE float32,
// PCM16, PCM24, or PCM32) into mono float32 samples at the source sample rate.
func DecodeFramesToMonoFloat32(raw []byte, numFrames int, format AudioFormat) []float32 {
	if numFrames <= 0 || format.Channels == 0 || format.BitsPerSample == 0 {
		return nil
	}
	ch := int(format.Channels)
	bytesPerSample := int(format.BitsPerSample / 8)
	frameStride := ch * bytesPerSample
	if frameStride <= 0 || len(raw) < frameStride {
		return nil
	}
	maxFrames := len(raw) / frameStride
	if numFrames > maxFrames {
		numFrames = maxFrames
	}
	out := make([]float32, numFrames)
	invCh := float32(1.0 / float64(ch))

	for f := 0; f < numFrames; f++ {
		base := f * frameStride
		var sum float32
		for c := 0; c < ch; c++ {
			off := base + c*bytesPerSample
			var s float32
			switch {
			case format.IsFloat && format.BitsPerSample == 32:
				bits := binary.LittleEndian.Uint32(raw[off : off+4])
				s = math.Float32frombits(bits)
			case !format.IsFloat && format.BitsPerSample == 16:
				v := int16(binary.LittleEndian.Uint16(raw[off : off+2]))
				s = float32(v) / 32768.0
			case !format.IsFloat && format.BitsPerSample == 24:
				v := int32(raw[off]) | int32(raw[off+1])<<8 | int32(int8(raw[off+2]))<<16
				s = float32(v) / 8388608.0
			case !format.IsFloat && format.BitsPerSample == 32:
				v := int32(binary.LittleEndian.Uint32(raw[off : off+4]))
				s = float32(v) / 2147483648.0
			}
			if math.IsNaN(float64(s)) || math.IsInf(float64(s), 0) {
				s = 0
			}
			sum += s
		}
		v := sum * invCh
		if v > 1.0 {
			v = 1.0
		} else if v < -1.0 {
			v = -1.0
		}
		out[f] = v
	}
	return out
}

// ResampleLinearMono resamples mono float32 audio between sample rates.
func ResampleLinearMono(input []float32, fromRate, toRate float64) []float32 {
	if len(input) == 0 || fromRate <= 0 || toRate <= 0 {
		return nil
	}
	if math.Abs(fromRate-toRate) < 1.0 {
		out := make([]float32, len(input))
		copy(out, input)
		return out
	}
	ratio := fromRate / toRate
	outCount := int(float64(len(input)) / ratio)
	if outCount < 1 {
		outCount = 1
	}
	out := make([]float32, outCount)
	lastIdx := len(input) - 1
	for i := 0; i < outCount; i++ {
		srcPos := float64(i) * ratio
		idx := int(srcPos)
		frac := float32(srcPos - float64(idx))
		i0 := idx
		if i0 > lastIdx {
			i0 = lastIdx
		}
		i1 := idx + 1
		if i1 > lastIdx {
			i1 = lastIdx
		}
		out[i] = input[i0] + (input[i1]-input[i0])*frac
	}
	return out
}

// ComputeRmsAndLevel matches the macOS Swift recorder's dB and normalized VU meter math.
func ComputeRmsAndLevel(samples []float32) (db float64, level float64) {
	if len(samples) == 0 {
		return -90.0, 0.0
	}
	var sum float64
	for _, s := range samples {
		d := float64(s)
		sum += d * d
	}
	rms := math.Sqrt(sum / float64(len(samples)))
	db = -90.0
	if rms > 1e-6 {
		db = 20.0 * math.Log10(rms)
	}
	normalized := (db + 60.0) / 55.0
	if normalized < 0.0 {
		normalized = 0.0
	} else if normalized > 1.0 {
		normalized = 1.0
	}
	return math.Round(db*10) / 10, math.Round(normalized*1000) / 1000
}

// MixPCM16Files mixes mic and system 16kHz mono PCM16 WAV files into a mono float32 slice
// and writes the mixed WAV to outMixWavPath. Returns the mixed float32 samples for AAC encoding.
func MixPCM16Files(micPath, systemPath, outMixWavPath string) ([]float32, error) {
	var micSamples []int16
	var sysSamples []int16

	if micPath != "" {
		if s, _, err := ReadWavPCM16(micPath); err == nil {
			micSamples = s
		}
	}
	if systemPath != "" {
		if s, _, err := ReadWavPCM16(systemPath); err == nil {
			sysSamples = s
		}
	}

	maxLen := len(micSamples)
	if len(sysSamples) > maxLen {
		maxLen = len(sysSamples)
	}
	if maxLen == 0 {
		return nil, nil
	}

	mixed := make([]float32, maxLen)
	gain := float32(1.0)
	if len(micSamples) > 0 && len(sysSamples) > 0 {
		gain = 0.75
	}
	for i := 0; i < maxLen; i++ {
		var m, s float32
		if i < len(micSamples) {
			m = float32(micSamples[i]) / 32768.0
		}
		if i < len(sysSamples) {
			s = float32(sysSamples[i]) / 32768.0
		}
		v := (m + s) * gain
		if v > 1.0 {
			v = 1.0
		} else if v < -1.0 {
			v = -1.0
		}
		mixed[i] = v
	}

	writer, err := NewCrashSafeWavWriter(outMixWavPath, targetSampleRate)
	if err != nil {
		return nil, err
	}
	if err := writer.AppendFloat32(mixed); err != nil {
		_ = writer.Finalize()
		return nil, err
	}
	if err := writer.Finalize(); err != nil {
		return nil, err
	}
	return mixed, nil
}
