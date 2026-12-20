import AlongMeetingCore
import Combine
import Foundation

@MainActor
final class PopoverViewModel: ObservableObject {
    @Published var snapshot: SnapshotPayload?
    @Published var isConnecting = true
    @Published var isBusy = false
    @Published var errorMessage: String?
    @Published var selectedSource: String = "both"
    @Published var bookmarkText: String = ""
    @Published var bookmarkTag: String = "decision"
    @Published var isPinned: Bool = false

    private var client: LocalServerClient?
    private var pollTimer: Timer?
    private var isPolling = false

    var onRecordingBadgeChanged: ((Bool, Double, Bool) -> Void)?
    var onOpenStudio: ((String?, String?) -> Void)?
    var onRetryEngine: (() -> Void)?
    var onQuit: (() -> Void)?

    func attach(client: LocalServerClient) {
        self.client = client
        self.isConnecting = false
        self.errorMessage = nil
        startPolling()
        Task { await refresh(initial: true) }
    }

    func setEngineError(_ message: String) {
        self.isConnecting = false
        self.errorMessage = message
    }

    func setConnecting() {
        self.isConnecting = true
        self.errorMessage = nil
    }

    var isRecording: Bool {
        snapshot?.recording.isRecording == true
    }

    var isPaused: Bool {
        snapshot?.recording.state == "paused"
    }

    var isMicMuted: Bool {
        snapshot?.recording.micMuted == true
    }

    var needsPermissions: Bool {
        guard let perms = snapshot?.environment.permissions else { return false }
        let needMic = (selectedSource == "both" || selectedSource == "mic") && perms.micPermission != "authorized"
        let needScreen = (selectedSource == "both" || selectedSource == "system") && !perms.screenPermission
        return needMic || needScreen
    }

    var activeTranscriptionJob: TranscriptionJobPayload? {
        guard let job = snapshot?.transcriptionJob, job.status == "running" else { return nil }
        return job
    }

    var recentMeetings: [MeetingListItem] {
        Array((snapshot?.meetings ?? []).prefix(4))
    }

    var recentBookmarks: [BookmarkPayload] {
        Array((snapshot?.selectedMeeting?.bookmarks ?? []).suffix(2))
    }

    var projectBadgeName: String {
        MeetingFormatters.projectDisplayName(snapshot?.projectPath ?? "")
    }

    func refresh(initial: Bool = false) async {
        guard let client else { return }
        if isPolling { return }
        isPolling = true
        defer { isPolling = false }

        do {
            let snap = try await client.fetchSnapshot()
            applySnapshot(snap, syncDefaults: initial)
            if errorMessage != nil { errorMessage = nil }
        } catch {
            if snapshot == nil {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func applySnapshot(_ snap: SnapshotPayload, syncDefaults: Bool = false) {
        self.snapshot = snap
        if syncDefaults && !snap.recording.isRecording {
            self.selectedSource = snap.config.defaultSource
        }
        onRecordingBadgeChanged?(
            snap.recording.isRecording,
            snap.recording.elapsedSec,
            snap.recording.state == "paused"
        )
        adjustPollingCadence(fast: snap.recording.isRecording || snap.transcriptionJob?.status == "running" || snap.runtime?.whisperDownload?.state == "downloading")
    }

    private func startPolling() {
        adjustPollingCadence(fast: false)
    }

    private func adjustPollingCadence(fast: Bool) {
        let desiredInterval: TimeInterval = fast ? 0.5 : 3.0
        if let existing = pollTimer, abs(existing.timeInterval - desiredInterval) < 0.05 {
            return
        }
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: desiredInterval, repeats: true) { [weak self] _ in
            guard let self else { return }
            Task { @MainActor in
                await self.refresh()
            }
        }
    }

    func stopPolling() {
        pollTimer?.invalidate()
        pollTimer = nil
    }

    func startRecording() async {
        guard let client, !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        let df = DateFormatter()
        df.dateFormat = "d MMM HH:mm"
        let defaultTitle = "Meeting \(df.string(from: Date()))"
        let cfg = snapshot?.config

        do {
            let snap = try await client.callTool(
                "app_meeting_start_recording",
                arguments: [
                    "title": defaultTitle,
                    "template": cfg?.defaultTemplate ?? "general_mom",
                    "source": selectedSource,
                    "language": cfg?.defaultLanguage ?? "th",
                    "liveMode": cfg?.liveModeEnabled ?? false,
                    "engine": cfg?.defaultEngine ?? "local_whisper",
                ],
                as: SnapshotPayload.self
            )
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func toggleMicMute() async {
        guard let client, !isBusy else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            let snap = try await client.callTool(
                "app_meeting_set_mic_muted",
                arguments: ["muted": !isMicMuted],
                as: SnapshotPayload.self
            )
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func togglePause() async {
        guard let client, !isBusy else { return }
        isBusy = true
        defer { isBusy = false }
        let tool = isPaused ? "app_meeting_resume_recording" : "app_meeting_pause_recording"
        do {
            let snap = try await client.callTool(tool, arguments: [:], as: SnapshotPayload.self)
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func stopRecording() async {
        guard let client, !isBusy else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            let snap = try await client.callTool("app_meeting_stop_recording", arguments: [:], as: SnapshotPayload.self)
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func submitBookmark() async {
        let text = bookmarkText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let client, !text.isEmpty, let meetingId = snapshot?.recording.meetingId else { return }
        bookmarkText = ""
        do {
            let snap = try await client.callTool(
                "app_meeting_add_bookmark",
                arguments: [
                    "meetingId": meetingId,
                    "timeSec": snapshot?.recording.elapsedSec ?? 0,
                    "tag": bookmarkTag,
                    "text": text,
                ],
                as: SnapshotPayload.self
            )
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func requestPermissions(_ action: String) async {
        guard let client else { return }
        do {
            let snap = try await client.callTool(
                "app_meeting_permissions",
                arguments: ["action": action],
                as: SnapshotPayload.self
            )
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func downloadWhisperModel(_ action: String) async {
        guard let client else { return }
        do {
            let snap = try await client.callTool(
                "app_meeting_download_whisper_model",
                arguments: ["action": action],
                as: SnapshotPayload.self
            )
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func cancelTranscription() async {
        guard let client, let meetingId = activeTranscriptionJob?.meetingId else { return }
        do {
            let snap = try await client.callTool(
                "app_meeting_cancel_transcription",
                arguments: ["meetingId": meetingId],
                as: SnapshotPayload.self
            )
            applySnapshot(snap)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func openMeetingInStudio(_ meetingId: String?) {
        let projectPath = snapshot?.projectPath
        onOpenStudio?(projectPath, meetingId)
        if let client, let meetingId {
            Task { await client.focusMeetingInStudio(projectPath: projectPath, meetingId: meetingId) }
        }
    }
}
