import AlongMeetingCore
import AppKit
import SwiftUI

@main
@MainActor
final class AlongMeetingAppDelegate: NSObject, NSApplicationDelegate {
    private let keychain = KeychainStore()
    private lazy var sidecar = NodeSidecarManager(keychain: keychain)
    private lazy var studioWindow = StudioWindowController(keychain: keychain)
    private let viewModel = PopoverViewModel()
    private lazy var menuBar = MenuBarController(viewModel: viewModel)

    static func main() {
        let args = CommandLine.arguments
        if args.contains("--check-permissions") || args.contains("--request-permissions") || args.contains("--record") {
            runMeetingAudioCapture(args: args)
            return
        }

        let app = NSApplication.shared
        let delegate = AlongMeetingAppDelegate()
        app.delegate = delegate
        app.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)

        if let idx = CommandLine.arguments.firstIndex(of: "--capture-previews"),
           idx + 1 < CommandLine.arguments.count {
            let outDir = CommandLine.arguments[idx + 1]
            renderPreviewCaptures(to: outDir)
            NSApp.terminate(nil)
            return
        }

        menuBar.setup()

        viewModel.onOpenStudio = { [weak self] projectPath, meetingId in
            self?.menuBar.closePopover()
            self?.studioWindow.showStudio(projectPath: projectPath, meetingId: meetingId)
        }
        viewModel.onRetryEngine = { [weak self] in
            self?.bootSidecar()
        }
        viewModel.onQuit = {
            NSApp.terminate(nil)
        }

        bootSidecar()
    }

    func applicationWillTerminate(_ notification: Notification) {
        viewModel.stopPolling()
        menuBar.teardown()
        sidecar.stop()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        studioWindow.showStudio()
        return true
    }

    private func bootSidecar() {
        viewModel.setConnecting()
        Task {
            do {
                let endpoint = try await sidecar.start()
                let client = LocalServerClient(endpoint: endpoint)
                studioWindow.configure(endpoint: endpoint, client: client)
                viewModel.attach(client: client)
            } catch {
                viewModel.setEngineError(error.localizedDescription)
            }
        }
    }

    // MARK: - Deterministic Real SwiftUI Render Captures (UIZZE Visual Verification)

    private func renderPreviewCaptures(to outDir: String) {
        let fm = FileManager.default
        try? fm.createDirectory(atPath: outDir, withIntermediateDirectories: true)

        let idleSnap = makePreviewSnapshot(isRecording: false)
        let recSnap = makePreviewSnapshot(isRecording: true)
        let onboardingSnap = makePreviewSnapshot(isRecording: false, emptyMeetings: true, missingPermissions: true)

        capturePopover(snapshot: idleSnap, appearance: .darkAqua, outputPath: "\(outDir)/popover-idle-dark.png")
        capturePopover(snapshot: idleSnap, appearance: .aqua, outputPath: "\(outDir)/popover-idle-light.png")
        capturePopover(snapshot: recSnap, appearance: .darkAqua, outputPath: "\(outDir)/popover-recording-dark.png")
        capturePopover(snapshot: recSnap, appearance: .aqua, outputPath: "\(outDir)/popover-recording-light.png")
        capturePopover(snapshot: onboardingSnap, appearance: .darkAqua, outputPath: "\(outDir)/popover-onboarding-dark.png")
    }

    private func capturePopover(snapshot: SnapshotPayload, appearance name: NSAppearance.Name, outputPath: String) {
        let vm = PopoverViewModel()
        vm.isConnecting = false
        vm.snapshot = snapshot
        vm.selectedSource = "both"

        let colorScheme: ColorScheme = (name == .darkAqua) ? .dark : .light
        let rootView = PopoverView(vm: vm)
            .environment(\.colorScheme, colorScheme)

        let hosting = NSHostingView(rootView: rootView)
        hosting.appearance = NSAppearance(named: name)
        let size = hosting.fittingSize
        let width: CGFloat = 340
        let height: CGFloat = max(360, size.height)
        hosting.frame = NSRect(x: 0, y: 0, width: width, height: height)

        let offscreen = NSWindow(
            contentRect: NSRect(x: -2000, y: -2000, width: width, height: height),
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        offscreen.appearance = NSAppearance(named: name)
        offscreen.isOpaque = false
        offscreen.backgroundColor = (name == .darkAqua)
            ? NSColor(srgbRed: 0.067, green: 0.067, blue: 0.075, alpha: 1)
            : NSColor(srgbRed: 0.980, green: 0.976, blue: 0.969, alpha: 1)
        offscreen.contentView = hosting
        hosting.layoutSubtreeIfNeeded()
        hosting.displayIfNeeded()

        guard let rep = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return }
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        guard let pngData = rep.representation(using: .png, properties: [:]) else { return }
        try? pngData.write(to: URL(fileURLWithPath: outputPath))
        offscreen.orderOut(nil)
    }

    private func makePreviewSnapshot(isRecording: Bool, emptyMeetings: Bool = false, missingPermissions: Bool = false) -> SnapshotPayload {
        let nowIso = ISO8601DateFormatter().string(from: Date())
        let yesterdayIso = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-86400))
        let meetingsJson = emptyMeetings ? "[]" : """
        [
            { "id": "m-1", "title": "Sprint 14 Architecture Sync", "template": "general_mom", "source": "both", "status": "done", "createdAt": "\(nowIso)", "durationSec": 2520, "hasTranscript": true, "hasSummary": true, "lastError": null },
            { "id": "m-2", "title": "Q4 Product Roadmap Review", "template": "general_mom", "source": "both", "status": "done", "createdAt": "\(yesterdayIso)", "durationSec": 3900, "hasTranscript": true, "hasSummary": true, "lastError": null },
            { "id": "m-3", "title": "Client Discovery — Mobile App", "template": "client_discovery", "source": "both", "status": "done", "createdAt": "2026-12-18T10:00:00Z", "durationSec": 1680, "hasTranscript": true, "hasSummary": true, "lastError": null },
            { "id": "m-4", "title": "Weekly Design Critique", "template": "tech_review", "source": "both", "status": "done", "createdAt": "2026-12-16T09:00:00Z", "durationSec": 2100, "hasTranscript": true, "hasSummary": true, "lastError": null }
          ]
        """
        let json = """
        {
          "projectPath": "/Users/demo/Documents/AlongMeeting",
          "generatedAt": "\(nowIso)",
          "runtime": {
            "mode": "standalone",
            "defaultLibraryPath": "/Users/demo/Documents/AlongMeeting",
            "keychainManaged": true,
            "whisperDownload": { "state": "ready", "percent": 100 }
          },
          "environment": {
            "platform": "darwin",
            "arch": "arm64",
            "liveRecordingSupported": true,
            "nativeRecorderReady": true,
            "permissions": { "micPermission": "\(missingPermissions ? "notDetermined" : "authorized")", "screenPermission": \(missingPermissions ? "false" : "true") },
            "whisperReady": true,
            "agyCliReady": false
          },
          "config": {
            "defaultEngine": "local_whisper",
            "defaultSource": "both",
            "defaultTemplate": "general_mom",
            "defaultLanguage": "th",
            "liveModeEnabled": true,
            "hasGeminiApiKey": true
          },
          "recording": {
            "isRecording": \(isRecording ? "true" : "false"),
            "state": "\(isRecording ? "recording" : "idle")",
            "meetingId": \(isRecording ? "\"m-live\"" : "null"),
            "projectPath": "/Users/demo/Documents/AlongMeeting",
            "title": "Sprint 14 Architecture Sync",
            "source": "both",
            "micMuted": false,
            "liveMode": true,
            "elapsedSec": \(isRecording ? "868" : "0"),
            "micLevel": \(isRecording ? "0.42" : "0"),
            "micDb": -18,
            "systemLevel": \(isRecording ? "0.65" : "0"),
            "systemDb": -12,
            "chunkIndex": 3,
            "chunksRecorded": 2,
            "lastError": null
          },
          "transcriptionJob": null,
          "meetings": \(meetingsJson),
          "selectedMeeting": {
            "id": "m-live",
            "title": "Sprint 14 Architecture Sync",
            "status": "recording",
            "bookmarks": [
              { "id": "b-1", "timeSec": 252, "timestamp": "00:04:12", "tag": "decision", "text": "Switch API gateway to loopback token" },
              { "id": "b-2", "timeSec": 665, "timestamp": "00:11:05", "tag": "action", "text": "Finalize macOS signing cert by Friday" }
            ]
          }
        }
        """
        return try! JSONDecoder().decode(SnapshotPayload.self, from: Data(json.utf8))
    }
}
