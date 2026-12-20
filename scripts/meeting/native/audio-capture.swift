import AppKit
import AVFoundation
import CoreAudio
import CoreGraphics
import CoreMedia
import Foundation
import ScreenCaptureKit

// ============================================================================
// Along Meeting — Native macOS Dual-Channel Audio Recorder
// Captures Microphone (AVAudioEngine) + System Audio (ScreenCaptureKit)
// with zero external virtual audio drivers (no BlackHole required).
// Writes crash-safe 16kHz mono 16-bit PCM WAV chunks + emits NDJSON events.
// ============================================================================

private let kTargetSampleRate: Double = 16000.0
private let kSpeechPeakThreshold: Float = 0.012

final class JsonEmitter: @unchecked Sendable {
    private let lock = NSLock()

    func emit(_ dict: [String: Any]) {
        lock.lock()
        defer { lock.unlock() }
        guard let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
              let line = String(data: data, encoding: .utf8) else {
            return
        }
        FileHandle.standardOutput.write(Data((line + "\n").utf8))
        fflush(stdout)
    }
}

final class CrashSafeWavWriter: @unchecked Sendable {
    let url: URL
    let sampleRate: UInt32
    private let lock = NSLock()
    private var handle: FileHandle?
    private var dataBytes: UInt32 = 0
    private var peakAbs: Float = 0.0
    private var lastHeaderFlush = Date()

    init(url: URL, sampleRate: UInt32 = 16000) throws {
        self.url = url
        self.sampleRate = sampleRate
        FileManager.default.createFile(atPath: url.path, contents: nil, attributes: nil)
        let fh = try FileHandle(forWritingTo: url)
        self.handle = fh
        try writeHeaderLocked(dataSize: 0)
    }

    var hasSpeech: Bool {
        lock.lock()
        defer { lock.unlock() }
        return peakAbs >= kSpeechPeakThreshold && dataBytes > 0
    }

    var totalBytes: UInt32 {
        lock.lock()
        defer { lock.unlock() }
        return dataBytes
    }

    func append(floatSamples: [Float]) {
        guard !floatSamples.isEmpty else { return }
        lock.lock()
        defer { lock.unlock() }
        guard let fh = handle else { return }

        var pcm = [Int16](repeating: 0, count: floatSamples.count)
        for i in 0..<floatSamples.count {
            let s = max(-1.0, min(1.0, floatSamples[i]))
            let a = abs(s)
            if a > peakAbs { peakAbs = a }
            pcm[i] = Int16(s * 32767.0)
        }

        let byteCount = pcm.count * MemoryLayout<Int16>.size
        pcm.withUnsafeBytes { rawBuf in
            if let base = rawBuf.baseAddress {
                fh.write(Data(bytes: base, count: byteCount))
            }
        }
        dataBytes = dataBytes &+ UInt32(byteCount)

        let now = Date()
        if now.timeIntervalSince(lastHeaderFlush) >= 2.0 {
            try? flushHeaderLocked()
            lastHeaderFlush = now
        }
    }

    func finalize() {
        lock.lock()
        defer { lock.unlock() }
        try? flushHeaderLocked()
        try? handle?.close()
        handle = nil
    }

    private func writeHeaderLocked(dataSize: UInt32) throws {
        guard let fh = handle else { return }
        var header = Data()
        let channels: UInt16 = 1
        let bitsPerSample: UInt16 = 16
        let byteRate: UInt32 = sampleRate * UInt32(channels) * UInt32(bitsPerSample / 8)
        let blockAlign: UInt16 = channels * (bitsPerSample / 8)
        let riffSize: UInt32 = 36 &+ dataSize

        header.append(contentsOf: "RIFF".utf8)
        header.append(leBytes(riffSize))
        header.append(contentsOf: "WAVE".utf8)
        header.append(contentsOf: "fmt ".utf8)
        header.append(leBytes(UInt32(16)))
        header.append(leBytes(UInt16(1))) // PCM
        header.append(leBytes(channels))
        header.append(leBytes(sampleRate))
        header.append(leBytes(byteRate))
        header.append(leBytes(blockAlign))
        header.append(leBytes(bitsPerSample))
        header.append(contentsOf: "data".utf8)
        header.append(leBytes(dataSize))

        try fh.seek(toOffset: 0)
        fh.write(header)
    }

    private func flushHeaderLocked() throws {
        guard let fh = handle else { return }
        let endOffset = try fh.seekToEnd()
        try fh.seek(toOffset: 4)
        fh.write(leBytes(UInt32(36) &+ dataBytes))
        try fh.seek(toOffset: 40)
        fh.write(leBytes(dataBytes))
        try fh.seek(toOffset: endOffset)
    }

    private func leBytes<T: FixedWidthInteger>(_ value: T) -> Data {
        var le = value.littleEndian
        return Data(bytes: &le, count: MemoryLayout<T>.size)
    }
}

private func resampleLinearMono(_ input: [Float], fromRate: Double, toRate: Double) -> [Float] {
    guard !input.isEmpty, fromRate > 0, toRate > 0 else { return [] }
    if abs(fromRate - toRate) < 1.0 {
        return input
    }
    let ratio = fromRate / toRate
    let outCount = max(1, Int(Double(input.count) / ratio))
    var out = [Float](repeating: 0, count: outCount)
    for i in 0..<outCount {
        let srcPos = Double(i) * ratio
        let idx = Int(srcPos)
        let frac = Float(srcPos - Double(idx))
        let s0 = input[min(idx, input.count - 1)]
        let s1 = input[min(idx + 1, input.count - 1)]
        out[i] = s0 + (s1 - s0) * frac
    }
    return out
}

private func computeRmsAndLevel(_ samples: [Float]) -> (db: Double, level: Double) {
    guard !samples.isEmpty else { return (-90.0, 0.0) }
    var sum: Double = 0
    for s in samples {
        let d = Double(s)
        sum += d * d
    }
    let rms = sqrt(sum / Double(samples.count))
    let db = rms > 1e-6 ? 20.0 * log10(rms) : -90.0
    let normalized = max(0.0, min(1.0, (db + 60.0) / 55.0))
    return (round(db * 10) / 10, round(normalized * 1000) / 1000)
}

private func mixWavFilesToM4a(micUrl: URL?, systemUrl: URL?, outMixWav: URL, outM4a: URL) -> Bool {
    func readPcm16(_ url: URL) -> [Int16] {
        guard let data = try? Data(contentsOf: url), data.count > 44 else { return [] }
        let pcmData = data.subdata(in: 44..<data.count)
        let count = pcmData.count / 2
        var result = [Int16](repeating: 0, count: count)
        _ = result.withUnsafeMutableBytes { dst in
            pcmData.copyBytes(to: dst)
        }
        return result
    }

    let micSamples = micUrl.map(readPcm16) ?? []
    let sysSamples = systemUrl.map(readPcm16) ?? []
    let maxLen = max(micSamples.count, sysSamples.count)
    guard maxLen > 0 else { return false }

    var mixed = [Float](repeating: 0, count: maxLen)
    let hasBoth = !micSamples.isEmpty && !sysSamples.isEmpty
    let gain: Float = hasBoth ? 0.75 : 1.0
    for i in 0..<maxLen {
        let m: Float = i < micSamples.count ? Float(micSamples[i]) / 32768.0 : 0.0
        let s: Float = i < sysSamples.count ? Float(sysSamples[i]) / 32768.0 : 0.0
        mixed[i] = max(-1.0, min(1.0, (m + s) * gain))
    }

    do {
        let writer = try CrashSafeWavWriter(url: outMixWav, sampleRate: UInt32(kTargetSampleRate))
        writer.append(floatSamples: mixed)
        writer.finalize()
    } catch {
        return false
    }

    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/afconvert")
    proc.arguments = ["-f", "m4af", "-d", "aac", "-b", "48000", outMixWav.path, outM4a.path]
    proc.standardOutput = Pipe()
    proc.standardError = Pipe()
    do {
        try proc.run()
        proc.waitUntilExit()
        try? FileManager.default.removeItem(at: outMixWav)
        return proc.terminationStatus == 0 && FileManager.default.fileExists(atPath: outM4a.path)
    } catch {
        try? FileManager.default.removeItem(at: outMixWav)
        return false
    }
}

private func decodeSampleBufferToMono16k(_ sampleBuffer: CMSampleBuffer) -> [Float]? {
    guard CMSampleBufferIsValid(sampleBuffer),
          let formatDesc = CMSampleBufferGetFormatDescription(sampleBuffer),
          let asbdPtr = CMAudioFormatDescriptionGetStreamBasicDescription(formatDesc) else {
        return nil
    }
    let asbd = asbdPtr.pointee
    let numFrames = CMSampleBufferGetNumSamples(sampleBuffer)
    guard numFrames > 0, asbd.mSampleRate > 0 else { return nil }

    var blockBuffer: CMBlockBuffer?
    var bufferListSize = 0
    CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
        sampleBuffer,
        bufferListSizeNeededOut: &bufferListSize,
        bufferListOut: nil,
        bufferListSize: 0,
        blockBufferAllocator: nil,
        blockBufferMemoryAllocator: nil,
        flags: 0,
        blockBufferOut: nil
    )
    guard bufferListSize > 0 else { return nil }

    let rawPtr = UnsafeMutableRawPointer.allocate(
        byteCount: bufferListSize,
        alignment: MemoryLayout<AudioBufferList>.alignment
    )
    defer { rawPtr.deallocate() }
    let ablPtr = rawPtr.bindMemory(to: AudioBufferList.self, capacity: 1)

    let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
        sampleBuffer,
        bufferListSizeNeededOut: nil,
        bufferListOut: ablPtr,
        bufferListSize: bufferListSize,
        blockBufferAllocator: nil,
        blockBufferMemoryAllocator: nil,
        flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
        blockBufferOut: &blockBuffer
    )
    guard status == noErr else { return nil }

    let abl = UnsafeMutableAudioBufferListPointer(ablPtr)
    let isFloat = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
    let isNonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
    let channels = max(1, Int(asbd.mChannelsPerFrame))

    var mono = [Float](repeating: 0, count: numFrames)

    if isFloat {
        if isNonInterleaved {
            let bufCount = min(abl.count, channels)
            guard bufCount > 0 else { return nil }
            for c in 0..<bufCount {
                guard let data = abl[c].mData else { continue }
                let count = min(numFrames, Int(abl[c].mDataByteSize) / MemoryLayout<Float>.size)
                let floats = data.bindMemory(to: Float.self, capacity: count)
                for i in 0..<count {
                    mono[i] += floats[i] / Float(bufCount)
                }
            }
        } else if let data = abl.first?.mData {
            let totalFloats = Int(abl[0].mDataByteSize) / MemoryLayout<Float>.size
            let floats = data.bindMemory(to: Float.self, capacity: totalFloats)
            let frames = min(numFrames, totalFloats / channels)
            for i in 0..<frames {
                var acc: Float = 0
                for c in 0..<channels {
                    acc += floats[i * channels + c]
                }
                mono[i] = acc / Float(channels)
            }
        } else {
            return nil
        }
    } else if asbd.mBitsPerChannel == 16 {
        if isNonInterleaved {
            let bufCount = min(abl.count, channels)
            guard bufCount > 0 else { return nil }
            for c in 0..<bufCount {
                guard let data = abl[c].mData else { continue }
                let count = min(numFrames, Int(abl[c].mDataByteSize) / MemoryLayout<Int16>.size)
                let ints = data.bindMemory(to: Int16.self, capacity: count)
                for i in 0..<count {
                    mono[i] += (Float(ints[i]) / 32768.0) / Float(bufCount)
                }
            }
        } else if let data = abl.first?.mData {
            let totalInts = Int(abl[0].mDataByteSize) / MemoryLayout<Int16>.size
            let ints = data.bindMemory(to: Int16.self, capacity: totalInts)
            let frames = min(numFrames, totalInts / channels)
            for i in 0..<frames {
                var acc: Float = 0
                for c in 0..<channels {
                    acc += Float(ints[i * channels + c]) / 32768.0
                }
                mono[i] = acc / Float(channels)
            }
        } else {
            return nil
        }
    } else if asbd.mBitsPerChannel == 32 {
        let scale: Float = 2147483648.0
        if isNonInterleaved {
            let bufCount = min(abl.count, channels)
            guard bufCount > 0 else { return nil }
            for c in 0..<bufCount {
                guard let data = abl[c].mData else { continue }
                let count = min(numFrames, Int(abl[c].mDataByteSize) / MemoryLayout<Int32>.size)
                let ints = data.bindMemory(to: Int32.self, capacity: count)
                for i in 0..<count {
                    mono[i] += (Float(ints[i]) / scale) / Float(bufCount)
                }
            }
        } else if let data = abl.first?.mData {
            let totalInts = Int(abl[0].mDataByteSize) / MemoryLayout<Int32>.size
            let ints = data.bindMemory(to: Int32.self, capacity: totalInts)
            let frames = min(numFrames, totalInts / channels)
            for i in 0..<frames {
                var acc: Float = 0
                for c in 0..<channels {
                    acc += Float(ints[i * channels + c]) / scale
                }
                mono[i] = acc / Float(channels)
            }
        } else {
            return nil
        }
    } else {
        return nil
    }

    let resampled = resampleLinearMono(mono, fromRate: asbd.mSampleRate, toRate: kTargetSampleRate)
    return resampled.isEmpty ? nil : resampled
}

final class MicAudioCaptureOutput: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    var onAudioSamples: (([Float]) -> Void)?

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        if let resampled = decodeSampleBufferToMono16k(sampleBuffer) {
            onAudioSamples?(resampled)
        }
    }
}

final class SystemAudioStreamOutput: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    var onAudioSamples: (([Float]) -> Void)?
    var onStreamError: ((Error) -> Void)?

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio else { return }
        if let resampled = decodeSampleBufferToMono16k(sampleBuffer) {
            onAudioSamples?(resampled)
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        onStreamError?(error)
    }
}

final class DualChannelRecorder: @unchecked Sendable {
    let outputDir: URL
    let source: String // "both" | "mic" | "system"
    let chunkSeconds: Double
    let startChunkIndex: Int
    let emitter: JsonEmitter
    var onStatusUpdate: ((_ elapsedSec: Double, _ paused: Bool, _ micMuted: Bool) -> Void)?

    private let lock = NSLock()
    private var paused = false
    private var micMuted = false
    private var stopped = false
    private var startDate = Date()
    private var pausedDuration: TimeInterval = 0
    private var pauseStartedAt: Date?

    private var chunkIndex = 1
    private var chunkStartElapsed: Double = 0
    private var micWriter: CrashSafeWavWriter?
    private var sysWriter: CrashSafeWavWriter?
    private var finalizedChunks: [[String: Any]] = []

    private var lastMicDb: Double = -90.0
    private var lastMicLevel: Double = 0.0
    private var lastSysDb: Double = -90.0
    private var lastSysLevel: Double = 0.0

    private var micCaptureSession: AVCaptureSession?
    private var micCaptureOutput: MicAudioCaptureOutput?
    private var scStream: SCStream?
    private var scOutput: SystemAudioStreamOutput?
    private var meterTimer: DispatchSourceTimer?

    init(
        outputDir: URL,
        source: String,
        chunkSeconds: Double,
        startChunkIndex: Int = 1,
        startMicMuted: Bool = false,
        emitter: JsonEmitter
    ) {
        self.outputDir = outputDir
        self.source = source
        self.chunkSeconds = max(15.0, chunkSeconds)
        self.startChunkIndex = max(1, startChunkIndex)
        self.chunkIndex = max(1, startChunkIndex)
        self.micMuted = startMicMuted && (source == "both" || source == "mic")
        self.emitter = emitter
    }

    var isMicMuted: Bool {
        lock.withLock { micMuted }
    }

    var isPaused: Bool {
        lock.withLock { paused }
    }

    private func currentElapsedLocked() -> Double {
        let now = Date()
        let activePause = pauseStartedAt.map { now.timeIntervalSince($0) } ?? 0
        return max(0, now.timeIntervalSince(startDate) - pausedDuration - activePause)
    }

    private func openChunkWritersLocked() throws {
        let prefix = String(format: "chunk-%03d", chunkIndex)
        if source == "both" || source == "mic" {
            let url = outputDir.appendingPathComponent("\(prefix)-mic.wav")
            micWriter = try CrashSafeWavWriter(url: url, sampleRate: UInt32(kTargetSampleRate))
        }
        if source == "both" || source == "system" {
            let url = outputDir.appendingPathComponent("\(prefix)-system.wav")
            sysWriter = try CrashSafeWavWriter(url: url, sampleRate: UInt32(kTargetSampleRate))
        }
    }

    private func finalizeCurrentChunkLocked(endElapsed: Double) -> [String: Any]? {
        let idx = chunkIndex
        let startSec = round(chunkStartElapsed * 10) / 10
        let endSec = round(endElapsed * 10) / 10

        let mWriter = micWriter
        let sWriter = sysWriter
        micWriter = nil
        sysWriter = nil

        mWriter?.finalize()
        sWriter?.finalize()

        let micHasSpeech = mWriter?.hasSpeech ?? false
        let sysHasSpeech = sWriter?.hasSpeech ?? false
        let micBytes = mWriter?.totalBytes ?? 0
        let sysBytes = sWriter?.totalBytes ?? 0

        if micBytes == 0 && sysBytes == 0 {
            if let u = mWriter?.url { try? FileManager.default.removeItem(at: u) }
            if let u = sWriter?.url { try? FileManager.default.removeItem(at: u) }
            return nil
        }

        let prefix = String(format: "chunk-%03d", idx)
        let tmpMixWav = outputDir.appendingPathComponent("\(prefix)-mix.tmp.wav")
        let outM4a = outputDir.appendingPathComponent("\(prefix)-mix.m4a")
        let mixOk = mixWavFilesToM4a(
            micUrl: micBytes > 0 ? mWriter?.url : nil,
            systemUrl: sysBytes > 0 ? sWriter?.url : nil,
            outMixWav: tmpMixWav,
            outM4a: outM4a
        )

        var info: [String: Any] = [
            "chunkIndex": idx,
            "startSec": startSec,
            "endSec": endSec,
            "durationSec": round(max(0, endSec - startSec) * 10) / 10,
            "micHasSpeech": micHasSpeech,
            "systemHasSpeech": sysHasSpeech,
        ]
        if micBytes > 0, let u = mWriter?.url {
            info["micFile"] = u.lastPathComponent
        }
        if sysBytes > 0, let u = sWriter?.url {
            info["systemFile"] = u.lastPathComponent
        }
        if mixOk {
            info["mixFile"] = outM4a.lastPathComponent
        }

        finalizedChunks.append(info)
        return info
    }

    func start() async throws {
        try FileManager.default.createDirectory(at: outputDir, withIntermediateDirectories: true)

        try lock.withLock {
            startDate = Date()
            chunkIndex = startChunkIndex
            chunkStartElapsed = 0
            try openChunkWritersLocked()
        }

        if source == "both" || source == "mic" {
            try startMicrophone()
        }
        if source == "both" || source == "system" {
            try await startSystemAudio()
        }

        startMeterTimer()

        emitter.emit([
            "type": "ready",
            "source": source,
            "sampleRate": Int(kTargetSampleRate),
            "chunkSeconds": Int(chunkSeconds),
            "micMuted": isMicMuted,
            "startedAt": ISO8601DateFormatter().string(from: Date()),
        ])
    }

    private func startMicrophone() throws {
        guard let device = AVCaptureDevice.default(for: .audio) else {
            throw NSError(domain: "MeetingRecorder", code: 10, userInfo: [
                NSLocalizedDescriptionKey: "No active microphone input device found."
            ])
        }

        let session = AVCaptureSession()
        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else {
            throw NSError(domain: "MeetingRecorder", code: 11, userInfo: [
                NSLocalizedDescriptionKey: "Could not attach microphone input to capture session."
            ])
        }
        session.addInput(input)

        let audioOutput = AVCaptureAudioDataOutput()
        let delegate = MicAudioCaptureOutput()
        delegate.onAudioSamples = { [weak self] resampled in
            guard let self = self else { return }
            let (db, lvl) = computeRmsAndLevel(resampled)

            self.lock.lock()
            let muted = self.micMuted
            if muted {
                self.lastMicDb = -90.0
                self.lastMicLevel = 0.0
            } else {
                self.lastMicDb = db
                self.lastMicLevel = lvl
            }
            if !self.paused && !self.stopped {
                if muted {
                    let silence = [Float](repeating: 0.0, count: resampled.count)
                    self.micWriter?.append(floatSamples: silence)
                } else {
                    self.micWriter?.append(floatSamples: resampled)
                }
            }
            self.lock.unlock()
        }

        let micQueue = DispatchQueue(label: "onegeo.meeting.mic-audio", qos: .userInitiated)
        audioOutput.setSampleBufferDelegate(delegate, queue: micQueue)

        guard session.canAddOutput(audioOutput) else {
            throw NSError(domain: "MeetingRecorder", code: 12, userInfo: [
                NSLocalizedDescriptionKey: "Could not attach microphone audio output to capture session."
            ])
        }
        session.addOutput(audioOutput)
        session.startRunning()

        self.micCaptureOutput = delegate
        self.micCaptureSession = session
    }

    private func startSystemAudio() async throws {
        let shareable = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        guard let display = shareable.displays.first else {
            throw NSError(domain: "MeetingRecorder", code: 20, userInfo: [
                NSLocalizedDescriptionKey: "No display available for ScreenCaptureKit system audio capture."
            ])
        }

        let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.sampleRate = Int(kTargetSampleRate)
        config.channelCount = 1
        // Minimal video footprint because SCStream requires a display filter
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        config.queueDepth = 1

        let output = SystemAudioStreamOutput()
        output.onAudioSamples = { [weak self] samples in
            guard let self = self else { return }
            let (db, lvl) = computeRmsAndLevel(samples)
            self.lock.lock()
            self.lastSysDb = db
            self.lastSysLevel = lvl
            if !self.paused && !self.stopped {
                self.sysWriter?.append(floatSamples: samples)
            }
            self.lock.unlock()
        }
        output.onStreamError = { [weak self] err in
            self?.emitter.emit([
                "type": "warning",
                "code": "SYSTEM_STREAM_ERROR",
                "message": err.localizedDescription,
            ])
        }

        let stream = SCStream(filter: filter, configuration: config, delegate: output)
        let audioQueue = DispatchQueue(label: "onegeo.meeting.system-audio", qos: .userInitiated)
        try stream.addStreamOutput(output, type: .audio, sampleHandlerQueue: audioQueue)
        try await stream.startCapture()

        self.scOutput = output
        self.scStream = stream
    }

    private func startMeterTimer() {
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "onegeo.meeting.meter"))
        timer.schedule(deadline: .now() + 0.25, repeating: 0.25)
        timer.setEventHandler { [weak self] in
            guard let self = self else { return }
            var chunkToEmit: [String: Any]?
            var levelEvent: [String: Any]?
            var statusSnapshot: (Double, Bool, Bool)?

            self.lock.lock()
            if !self.stopped {
                let elapsed = self.currentElapsedLocked()
                if !self.paused && (elapsed - self.chunkStartElapsed) >= self.chunkSeconds {
                    chunkToEmit = self.finalizeCurrentChunkLocked(endElapsed: elapsed)
                    self.chunkIndex += 1
                    self.chunkStartElapsed = elapsed
                    try? self.openChunkWritersLocked()
                }
                levelEvent = [
                    "type": "level",
                    "micDb": self.micMuted ? -90.0 : self.lastMicDb,
                    "micLevel": self.micMuted ? 0.0 : self.lastMicLevel,
                    "micMuted": self.micMuted,
                    "systemDb": self.lastSysDb,
                    "systemLevel": self.lastSysLevel,
                    "elapsedSec": round(elapsed * 10) / 10,
                    "paused": self.paused,
                    "chunkIndex": self.chunkIndex,
                ]
                statusSnapshot = (elapsed, self.paused, self.micMuted)
            }
            self.lock.unlock()

            if let chunk = chunkToEmit {
                var ev = chunk
                ev["type"] = "chunk_finalized"
                self.emitter.emit(ev)
            }
            if let ev = levelEvent {
                self.emitter.emit(ev)
            }
            if let snap = statusSnapshot {
                self.onStatusUpdate?(snap.0, snap.1, snap.2)
            }
        }
        timer.resume()
        self.meterTimer = timer
    }

    func setMicMuted(_ muted: Bool) -> Bool {
        guard source == "both" || source == "mic" else { return false }
        let (elapsed, pausedState, nextMuted): (Double, Bool, Bool) = lock.withLock {
            if !stopped {
                micMuted = muted
                if micMuted {
                    lastMicDb = -90.0
                    lastMicLevel = 0.0
                }
            }
            return (currentElapsedLocked(), paused, micMuted)
        }
        emitter.emit([
            "type": "mic_muted",
            "micMuted": nextMuted,
            "elapsedSec": round(elapsed * 10) / 10,
        ])
        onStatusUpdate?(elapsed, pausedState, nextMuted)
        return nextMuted
    }

    func toggleMicMuted() -> Bool {
        let current = isMicMuted
        return setMicMuted(!current)
    }

    func pause() {
        let (elapsed, mutedState): (Double, Bool) = lock.withLock {
            if !paused && !stopped {
                paused = true
                pauseStartedAt = Date()
            }
            return (currentElapsedLocked(), micMuted)
        }
        emitter.emit(["type": "paused", "elapsedSec": round(elapsed * 10) / 10])
        onStatusUpdate?(elapsed, true, mutedState)
    }

    func resume() {
        let (elapsed, mutedState): (Double, Bool) = lock.withLock {
            if paused && !stopped {
                if let ps = pauseStartedAt {
                    pausedDuration += Date().timeIntervalSince(ps)
                }
                pauseStartedAt = nil
                paused = false
            }
            return (currentElapsedLocked(), micMuted)
        }
        emitter.emit(["type": "resumed", "elapsedSec": round(elapsed * 10) / 10])
        onStatusUpdate?(elapsed, false, mutedState)
    }

    func rotateNow() {
        lock.lock()
        guard !stopped else {
            lock.unlock()
            return
        }
        let elapsed = currentElapsedLocked()
        let chunk = finalizeCurrentChunkLocked(endElapsed: elapsed)
        chunkIndex += 1
        chunkStartElapsed = elapsed
        try? openChunkWritersLocked()
        lock.unlock()

        if var c = chunk {
            c["type"] = "chunk_finalized"
            emitter.emit(c)
        }
    }

    func stop() async {
        let totalElapsedOpt: Double? = lock.withLock {
            if stopped { return nil }
            stopped = true
            return currentElapsedLocked()
        }
        guard let totalElapsed = totalElapsedOpt else { return }

        meterTimer?.cancel()
        meterTimer = nil

        if let session = micCaptureSession {
            session.stopRunning()
            micCaptureSession = nil
            micCaptureOutput = nil
        }
        if let stream = scStream {
            try? await stream.stopCapture()
            scStream = nil
            scOutput = nil
        }

        let (lastChunk, allChunks): ([String: Any]?, [[String: Any]]) = lock.withLock {
            let last = finalizeCurrentChunkLocked(endElapsed: totalElapsed)
            return (last, finalizedChunks)
        }

        if var c = lastChunk {
            c["type"] = "chunk_finalized"
            emitter.emit(c)
        }

        emitter.emit([
            "type": "stopped",
            "totalSec": round(totalElapsed * 10) / 10,
            "chunks": allChunks,
            "stoppedAt": ISO8601DateFormatter().string(from: Date()),
        ])
    }
}

private func micAuthString(_ status: AVAuthorizationStatus) -> String {
    switch status {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "notDetermined"
    @unknown default: return "unknown"
    }
}

private func listInputDevices() -> [[String: Any]] {
    let deviceTypes: [AVCaptureDevice.DeviceType]
    if #available(macOS 14.0, *) {
        deviceTypes = [.microphone, .external]
    } else {
        deviceTypes = [.builtInMicrophone, .externalUnknown]
    }
    let discovery = AVCaptureDevice.DiscoverySession(
        deviceTypes: deviceTypes,
        mediaType: .audio,
        position: .unspecified
    )
    return discovery.devices.map { dev in
        [
            "id": dev.uniqueID,
            "name": dev.localizedName,
            "isConnected": dev.isConnected,
        ]
    }
}

private func checkPermissionsPayload() -> [String: Any] {
    let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)
    let screenOk = CGPreflightScreenCaptureAccess()
    #if arch(arm64)
    let arch = "arm64"
    #else
    let arch = "x86_64"
    #endif
    return [
        "platform": "darwin",
        "arch": arch,
        "micPermission": micAuthString(micStatus),
        "screenPermission": screenOk,
        "devices": listInputDevices(),
    ]
}

private func formatClockShort(_ sec: Double) -> String {
    let safe = max(0, Int(sec))
    let h = safe / 3600
    let m = (safe % 3600) / 60
    let s = safe % 60
    if h > 0 {
        return String(format: "%02d:%02d:%02d", h, m, s)
    }
    return String(format: "%02d:%02d", m, s)
}

@MainActor
final class RecordingMenuBarController: NSObject {
    private var statusItem: NSStatusItem?
    private let recorder: DualChannelRecorder
    private let canMuteMic: Bool
    private let meetingTitle: String
    private let onRequestStop: () -> Void

    private var elapsedSec: Double = 0
    private var paused: Bool = false
    private var micMuted: Bool

    init(
        recorder: DualChannelRecorder,
        meetingTitle: String,
        canMuteMic: Bool,
        initialMicMuted: Bool,
        onRequestStop: @escaping () -> Void
    ) {
        self.recorder = recorder
        self.meetingTitle = meetingTitle
        self.canMuteMic = canMuteMic
        self.micMuted = initialMicMuted
        self.onRequestStop = onRequestStop
        super.init()
    }

    func setup() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item.button {
            button.target = self
            button.action = #selector(handleStatusClick(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
            button.imagePosition = .imageLeading
            button.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        }
        self.statusItem = item
        refreshUI()
    }

    func update(elapsedSec: Double, paused: Bool, micMuted: Bool) {
        self.elapsedSec = elapsedSec
        self.paused = paused
        self.micMuted = micMuted
        refreshUI()
    }

    func teardown() {
        if let item = statusItem {
            NSStatusBar.system.removeStatusItem(item)
            statusItem = nil
        }
    }

    private func refreshUI() {
        guard let button = statusItem?.button else { return }
        let clock = formatClockShort(elapsedSec)

        let symbolName: String
        let tintColor: NSColor?
        let label: String

        if paused {
            symbolName = "pause.circle.fill"
            tintColor = NSColor.systemOrange
            label = " พัก \(clock)"
        } else if !canMuteMic {
            symbolName = "waveform"
            tintColor = NSColor.systemRed
            label = " \(clock)"
        } else if micMuted {
            symbolName = "mic.slash.fill"
            tintColor = NSColor.secondaryLabelColor
            label = " ปิดไมค์ \(clock)"
        } else {
            symbolName = "mic.fill"
            tintColor = NSColor.systemRed
            label = " \(clock)"
        }

        if let baseImg = NSImage(systemSymbolName: symbolName, accessibilityDescription: "Along Meeting") {
            let cfg = NSImage.SymbolConfiguration(pointSize: 13, weight: .semibold)
            let styled = baseImg.withSymbolConfiguration(cfg) ?? baseImg
            if let color = tintColor {
                let tintedCfg = NSImage.SymbolConfiguration(hierarchicalColor: color)
                button.image = styled.withSymbolConfiguration(tintedCfg) ?? styled
                button.image?.isTemplate = false
            } else {
                styled.isTemplate = true
                button.image = styled
            }
        }

        button.title = label
        if canMuteMic {
            let stateHint = micMuted ? "ไมค์ปิดอยู่ (คลิกซ้ายเพื่อเปิดไมค์)" : "ไมค์เปิดอยู่ (คลิกซ้ายเพื่อปิดไมค์)"
            button.toolTip = "Along Meeting — \(stateHint) · คลิกขวาเพื่อเปิดเมนู"
        } else {
            button.toolTip = "Along Meeting — กำลังอัดเสียงระบบ · คลิกเพื่อเปิดเมนู"
        }
    }

    @objc private func handleStatusClick(_ sender: NSStatusBarButton) {
        let event = NSApp.currentEvent
        let isRightClick = event?.type == .rightMouseUp || (event?.modifierFlags.contains(.control) ?? false)
        if isRightClick || !canMuteMic {
            showContextMenu(anchor: sender)
        } else {
            let nextMuted = recorder.toggleMicMuted()
            self.micMuted = nextMuted
            refreshUI()
        }
    }

    private func showContextMenu(anchor: NSStatusBarButton) {
        let menu = NSMenu()

        let headerTitle = meetingTitle.isEmpty ? "Along Meeting" : meetingTitle
        let headerItem = NSMenuItem(title: "\(headerTitle) (\(formatClockShort(elapsedSec)))", action: nil, keyEquivalent: "")
        headerItem.isEnabled = false
        menu.addItem(headerItem)
        menu.addItem(NSMenuItem.separator())

        if canMuteMic {
            let muteTitle = micMuted ? "เปิดไมค์ (Unmute Mic)" : "ปิดไมค์ (Mute Mic)"
            let muteItem = NSMenuItem(title: muteTitle, action: #selector(handleToggleMic), keyEquivalent: "")
            muteItem.target = self
            menu.addItem(muteItem)
        }

        let pauseTitle = paused ? "อัดต่อ (Resume)" : "พักชั่วคราว (Pause)"
        let pauseItem = NSMenuItem(title: pauseTitle, action: #selector(handleTogglePause), keyEquivalent: "")
        pauseItem.target = self
        menu.addItem(pauseItem)

        menu.addItem(NSMenuItem.separator())

        let stopItem = NSMenuItem(title: "หยุดบันทึกเสียง (Stop)", action: #selector(handleStop), keyEquivalent: "")
        stopItem.target = self
        menu.addItem(stopItem)

        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: anchor.bounds.height + 4), in: anchor)
    }

    @objc private func handleToggleMic() {
        let nextMuted = recorder.toggleMicMuted()
        self.micMuted = nextMuted
        refreshUI()
    }

    @objc private func handleTogglePause() {
        if paused {
            recorder.resume()
            self.paused = false
        } else {
            recorder.pause()
            self.paused = true
        }
        refreshUI()
    }

    @objc private func handleStop() {
        onRequestStop()
    }
}

#if !ALONG_MEETING_EMBEDDED_RECORDER
@main
struct MeetingAudioCaptureMain {
    static func main() {
        runMeetingAudioCapture(args: CommandLine.arguments)
    }
}
#endif

func runMeetingAudioCapture(args: [String]) {
        let emitter = JsonEmitter()

        if args.contains("--check-permissions") {
            emitter.emit(checkPermissionsPayload())
            return
        }

        if args.contains("--request-permissions") {
            let sem = DispatchSemaphore(value: 0)
            Task {
                let currentMic = AVCaptureDevice.authorizationStatus(for: .audio)
                if currentMic == .notDetermined {
                    _ = await AVCaptureDevice.requestAccess(for: .audio)
                }
                if !CGPreflightScreenCaptureAccess() {
                    _ = CGRequestScreenCaptureAccess()
                }
                emitter.emit(checkPermissionsPayload())
                sem.signal()
            }
            sem.wait()
            return
        }

        if args.contains("--record") {
            var outputDirPath = ""
            var source = "both"
            var chunkSeconds: Double = 300.0
            var startChunkIndex = 1
            var startMicMuted = false
            var disableMenuBar = false
            var title = "Along Meeting"
            var i = 1
            while i < args.count {
                switch args[i] {
                case "--output-dir":
                    if i + 1 < args.count { outputDirPath = args[i + 1]; i += 1 }
                case "--source":
                    if i + 1 < args.count { source = args[i + 1]; i += 1 }
                case "--chunk-seconds":
                    if i + 1 < args.count, let v = Double(args[i + 1]) { chunkSeconds = v; i += 1 }
                case "--start-chunk-index":
                    if i + 1 < args.count, let v = Int(args[i + 1]) { startChunkIndex = max(1, v); i += 1 }
                case "--start-mic-muted":
                    startMicMuted = true
                case "--no-menubar":
                    disableMenuBar = true
                case "--title":
                    if i + 1 < args.count { title = args[i + 1]; i += 1 }
                default:
                    break
                }
                i += 1
            }

            guard !outputDirPath.isEmpty else {
                emitter.emit(["type": "error", "code": "MISSING_OUTPUT_DIR", "message": "--output-dir is required"])
                exit(2)
            }

            let app = NSApplication.shared
            app.setActivationPolicy(disableMenuBar ? .prohibited : .accessory)

            let recorder = DualChannelRecorder(
                outputDir: URL(fileURLWithPath: outputDirPath),
                source: source,
                chunkSeconds: chunkSeconds,
                startChunkIndex: startChunkIndex,
                startMicMuted: startMicMuted,
                emitter: emitter
            )

            let stopStateLock = NSLock()
            var stopInitiated = false
            var menuBarController: RecordingMenuBarController?

            let triggerStop: @Sendable () -> Void = {
                let shouldRun = stopStateLock.withLock { () -> Bool in
                    if stopInitiated { return false }
                    stopInitiated = true
                    return true
                }
                guard shouldRun else { return }
                Task {
                    await recorder.stop()
                    await MainActor.run {
                        menuBarController?.teardown()
                        NSApp.terminate(nil)
                    }
                }
            }

            let canMuteMic = (source == "both" || source == "mic")
            let capturedSource = source
            let capturedTitle = title
            let capturedStartMuted = startMicMuted && canMuteMic

            Task {
                if capturedSource == "both" || capturedSource == "mic" {
                    let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)
                    if micStatus == .notDetermined {
                        let granted = await AVCaptureDevice.requestAccess(for: .audio)
                        if !granted {
                            emitter.emit(["type": "error", "code": "MIC_PERMISSION_DENIED", "message": "Microphone permission was denied. Enable it in System Settings > Privacy & Security > Microphone."])
                            exit(3)
                        }
                    } else if micStatus != .authorized {
                        emitter.emit(["type": "error", "code": "MIC_PERMISSION_DENIED", "message": "Microphone permission is \(micAuthString(micStatus)). Enable it in System Settings > Privacy & Security > Microphone."])
                        exit(3)
                    }
                }

                if capturedSource == "both" || capturedSource == "system" {
                    if !CGPreflightScreenCaptureAccess() {
                        _ = CGRequestScreenCaptureAccess()
                        emitter.emit([
                            "type": "error",
                            "code": "SCREEN_PERMISSION_REQUIRED",
                            "message": "Screen & System Audio Recording permission is required for system audio capture. Grant it in System Settings > Privacy & Security > Screen & System Audio Recording, or switch source to 'mic'.",
                        ])
                        exit(4)
                    }
                }

                do {
                    try await recorder.start()
                } catch {
                    emitter.emit([
                        "type": "error",
                        "code": "START_FAILED",
                        "message": error.localizedDescription,
                    ])
                    exit(5)
                }

                let shouldShowMenuBar = !disableMenuBar
                if shouldShowMenuBar {
                    await MainActor.run {
                        let ctrl = RecordingMenuBarController(
                            recorder: recorder,
                            meetingTitle: capturedTitle,
                            canMuteMic: canMuteMic,
                            initialMicMuted: capturedStartMuted,
                            onRequestStop: triggerStop
                        )
                        ctrl.setup()
                        menuBarController = ctrl
                    }

                    recorder.onStatusUpdate = { elapsed, isPaused, isMuted in
                        Task { @MainActor in
                            menuBarController?.update(elapsedSec: elapsed, paused: isPaused, micMuted: isMuted)
                        }
                    }
                }

                // Handle SIGINT / SIGTERM gracefully
                signal(SIGINT, SIG_IGN)
                signal(SIGTERM, SIG_IGN)

                let sigIntSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .global())
                sigIntSource.setEventHandler { triggerStop() }
                sigIntSource.resume()

                let sigTermSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
                sigTermSource.setEventHandler { triggerStop() }
                sigTermSource.resume()

                // Keep signal sources alive on stdin reader queue
                DispatchQueue.global(qos: .userInitiated).async {
                    withExtendedLifetime((sigIntSource, sigTermSource)) {
                        while let line = readLine(strippingNewline: true) {
                            let cmd = line.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                            if cmd == "pause" {
                                recorder.pause()
                            } else if cmd == "resume" {
                                recorder.resume()
                            } else if cmd == "mute_mic" {
                                _ = recorder.setMicMuted(true)
                            } else if cmd == "unmute_mic" {
                                _ = recorder.setMicMuted(false)
                            } else if cmd == "toggle_mic" {
                                _ = recorder.toggleMicMuted()
                            } else if cmd == "rotate" {
                                recorder.rotateNow()
                            } else if cmd == "stop" || cmd == "quit" {
                                triggerStop()
                                return
                            }
                        }
                        // EOF on stdin
                        triggerStop()
                    }
                }
            }

            app.run()
            return
        }

        emitter.emit([
            "type": "usage",
            "commands": ["--check-permissions", "--request-permissions", "--record --output-dir <dir> --source <both|mic|system> --chunk-seconds <300> [--start-chunk-index <1>] [--start-mic-muted] [--no-menubar] [--title <name>]"],
        ])
}
