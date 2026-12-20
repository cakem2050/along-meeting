import Foundation
import Security

public struct SidecarEndpoint: Sendable, Equatable {
    public let port: Int
    public let host: String
    public let token: String

    public var baseUrl: String {
        "http://\(host):\(port)"
    }

    public var uiUrl: URL? {
        var comps = URLComponents(string: "\(baseUrl)/ui")
        comps?.queryItems = [URLQueryItem(name: "token", value: token)]
        return comps?.url
    }
}

public enum SidecarError: Error, LocalizedError {
    case missingNodeBinary(String)
    case missingServerScript(String)
    case startupTimeout(String)
    case exitedEarly(Int32, String)

    public var errorDescription: String? {
        switch self {
        case .missingNodeBinary(let detail):
            return "Node runtime not found: \(detail)"
        case .missingServerScript(let detail):
            return "Local server script not found: \(detail)"
        case .startupTimeout(let stderr):
            return "Local engine timed out on startup. \(stderr)"
        case .exitedEarly(let code, let stderr):
            return "Local engine exited early (code \(code)). \(stderr)"
        }
    }
}

public struct SidecarPaths: Sendable {
    public let nodeBinary: String
    public let serverScript: String
    public let uiHtmlPath: String
    public let nativeRecorderPath: String?
    public let whisperBinaryPath: String?
    public let fontsDir: String?
    public let workingDirectory: String

    public static func resolve(bundle: Bundle = .main, env: [String: String] = ProcessInfo.processInfo.environment) throws -> SidecarPaths {
        let fm = FileManager.default

        // 1. Packaged .app bundle layout: Contents/Resources/{runtime/node,server/meeting-local-server.mjs,ui/index.html,assets/fonts}
        if let resDir = bundle.resourceURL?.path {
            let bundledNode = (resDir as NSString).appendingPathComponent("runtime/node")
            let bundledServer = (resDir as NSString).appendingPathComponent("server/meeting-local-server.mjs")
            let bundledUi = (resDir as NSString).appendingPathComponent("ui/index.html")
            let bundledFonts = (resDir as NSString).appendingPathComponent("assets/fonts")
            let contentsDir = (bundle.bundlePath as NSString).appendingPathComponent("Contents")
            let bundledAppExec = bundle.executablePath
            let helperRecorder = (contentsDir as NSString).appendingPathComponent("Helpers/meeting-audio-capture")
            let helperWhisper = (contentsDir as NSString).appendingPathComponent("Helpers/whisper-cli")

            if fm.isExecutableFile(atPath: bundledNode) && fm.fileExists(atPath: bundledServer) {
                let effectiveRecorder: String? =
                    (bundledAppExec != nil && fm.isExecutableFile(atPath: bundledAppExec!))
                    ? bundledAppExec
                    : (fm.isExecutableFile(atPath: helperRecorder) ? helperRecorder : nil)
                return SidecarPaths(
                    nodeBinary: bundledNode,
                    serverScript: bundledServer,
                    uiHtmlPath: bundledUi,
                    nativeRecorderPath: effectiveRecorder,
                    whisperBinaryPath: fm.isExecutableFile(atPath: helperWhisper) ? helperWhisper : nil,
                    fontsDir: fm.fileExists(atPath: bundledFonts) ? bundledFonts : nil,
                    workingDirectory: resDir
                )
            }
        }

        // 2. Development monorepo fallback (ALONG_MEETING_DEV_ROOT or walk up from cwd)
        let devRoot = resolveDevRepoRoot(env: env)
        let devServer = (devRoot as NSString).appendingPathComponent("scripts/meeting-local-server.mjs")
        let devUi = (devRoot as NSString).appendingPathComponent("apps/meeting-studio/dist/index.html")
        let devRecorder = (devRoot as NSString).appendingPathComponent("scripts/meeting/bin/meeting-audio-capture")
        let devWhisper = (devRoot as NSString).appendingPathComponent("scripts/meeting/bin/whisper-cli")
        let devFonts = (devRoot as NSString).appendingPathComponent("assets/fonts")

        guard fm.fileExists(atPath: devServer) else {
            throw SidecarError.missingServerScript(devServer)
        }

        guard let systemNode = findSystemNode(env: env) else {
            throw SidecarError.missingNodeBinary("Could not locate Node.js >=20 in PATH or standard install locations.")
        }

        return SidecarPaths(
            nodeBinary: systemNode,
            serverScript: devServer,
            uiHtmlPath: devUi,
            nativeRecorderPath: fm.isExecutableFile(atPath: devRecorder) ? devRecorder : nil,
            whisperBinaryPath: fm.isExecutableFile(atPath: devWhisper) ? devWhisper : nil,
            fontsDir: fm.fileExists(atPath: devFonts) ? devFonts : nil,
            workingDirectory: devRoot
        )
    }

    private static func resolveDevRepoRoot(env: [String: String]) -> String {
        if let explicit = env["ALONG_MEETING_DEV_ROOT"], !explicit.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return explicit
        }
        let fm = FileManager.default
        var dir = URL(fileURLWithPath: fm.currentDirectoryPath)
        for _ in 0..<6 {
            let candidate = dir.appendingPathComponent("scripts/meeting-local-server.mjs").path
            if fm.fileExists(atPath: candidate) {
                return dir.path
            }
            let parent = dir.deletingLastPathComponent()
            if parent.path == dir.path { break }
            dir = parent
        }
        return fm.currentDirectoryPath
    }

    private static func findSystemNode(env: [String: String]) -> String? {
        let fm = FileManager.default
        var candidates: [String] = []
        if let explicit = env["ALONG_MEETING_NODE_PATH"], !explicit.isEmpty {
            candidates.append(explicit)
        }
        if let pathVal = env["PATH"] {
            for part in pathVal.split(separator: ":") {
                candidates.append("\(part)/node")
            }
        }
        candidates.append(contentsOf: [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ])
        for path in candidates {
            if fm.isExecutableFile(atPath: path) {
                return path
            }
        }
        return nil
    }
}

private final class StartupStateBox: @unchecked Sendable {
    private let lock = NSLock()
    private var settled = false
    private var stdoutBuffer = ""
    private var stderrBuffer = ""

    func trySettle() -> Bool {
        lock.withLock {
            if settled { return false }
            settled = true
            return true
        }
    }

    func appendStdoutAndParseReady(_ chunk: String) -> ReadyHandshake? {
        lock.withLock {
            stdoutBuffer.append(chunk)
            while let nl = stdoutBuffer.firstIndex(of: "\n") {
                let line = String(stdoutBuffer[..<nl])
                stdoutBuffer = String(stdoutBuffer[stdoutBuffer.index(after: nl)...])
                if let parsed = SidecarLineParser.parseReadyLine(line) {
                    return parsed
                }
            }
            return nil
        }
    }

    func appendStderr(_ chunk: String) {
        lock.withLock {
            stderrBuffer.append(chunk)
            if stderrBuffer.count > 2000 {
                stderrBuffer = String(stderrBuffer.suffix(2000))
            }
        }
    }

    func currentStderr() -> String {
        lock.withLock { stderrBuffer }
    }
}

public final class NodeSidecarManager: @unchecked Sendable {
    private var process: Process?
    private let lock = NSLock()
    private var currentEndpoint: SidecarEndpoint?
    private let keychain: KeychainStore

    public init(keychain: KeychainStore = KeychainStore()) {
        self.keychain = keychain
    }

    public static func generateAuthToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 24)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    public func endpoint() -> SidecarEndpoint? {
        lock.withLock { currentEndpoint }
    }

    public func start(timeoutSeconds: TimeInterval = 12.0) async throws -> SidecarEndpoint {
        if let existing = endpoint(), let proc = lock.withLock({ process }), proc.isRunning {
            return existing
        }

        let paths = try SidecarPaths.resolve()
        let token = Self.generateAuthToken()

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: paths.nodeBinary)
        proc.arguments = [paths.serverScript]
        proc.currentDirectoryURL = URL(fileURLWithPath: paths.workingDirectory)

        var env = ProcessInfo.processInfo.environment
        env["ALONG_MEETING_STANDALONE"] = "1"
        env["ALONG_MEETING_DISABLE_HELPER_MENUBAR"] = "1"
        env["ALONG_MEETING_KEYCHAIN_MANAGED"] = "1"
        env["ALONG_MEETING_AUTH_TOKEN"] = token
        env["MEETING_STUDIO_APP_HTML"] = paths.uiHtmlPath
        if let recorder = paths.nativeRecorderPath {
            env["ALONG_MEETING_NATIVE_RECORDER_PATH"] = recorder
        }
        if let whisper = paths.whisperBinaryPath {
            env["ALONG_MEETING_WHISPER_BIN_PATH"] = whisper
        }
        if let fonts = paths.fontsDir {
            env["ALONG_MEETING_FONTS_DIR"] = fonts
        }
        if let geminiKey = keychain.readSecret(account: "GEMINI_API_KEY") {
            env["GEMINI_API_KEY"] = geminiKey
        }
        proc.environment = env

        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        proc.standardOutput = stdoutPipe
        proc.standardError = stderrPipe

        return try await withCheckedThrowingContinuation { continuation in
            let state = StartupStateBox()

            let finish: @Sendable (Result<SidecarEndpoint, Error>) -> Void = { result in
                guard state.trySettle() else { return }
                switch result {
                case .success(let ep):
                    self.lock.withLock {
                        self.process = proc
                        self.currentEndpoint = ep
                    }
                    continuation.resume(returning: ep)
                case .failure(let err):
                    if proc.isRunning { proc.terminate() }
                    continuation.resume(throwing: err)
                }
            }

            stdoutPipe.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
                if let handshake = state.appendStdoutAndParseReady(chunk) {
                    stdoutPipe.fileHandleForReading.readabilityHandler = nil
                    finish(.success(SidecarEndpoint(port: handshake.port, host: handshake.host, token: token)))
                }
            }

            stderrPipe.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
                state.appendStderr(chunk)
            }

            proc.terminationHandler = { exited in
                stdoutPipe.fileHandleForReading.readabilityHandler = nil
                stderrPipe.fileHandleForReading.readabilityHandler = nil
                let errText = state.currentStderr()
                self.lock.withLock {
                    if self.process === exited {
                        self.process = nil
                        self.currentEndpoint = nil
                    }
                }
                finish(.failure(SidecarError.exitedEarly(exited.terminationStatus, errText)))
            }

            do {
                try proc.run()
            } catch {
                finish(.failure(error))
                return
            }

            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeoutSeconds) {
                finish(.failure(SidecarError.startupTimeout(state.currentStderr())))
            }
        }
    }

    public func stop() {
        let proc: Process? = lock.withLock {
            let p = process
            process = nil
            currentEndpoint = nil
            return p
        }
        guard let proc, proc.isRunning else { return }
        proc.terminate()
    }
}
