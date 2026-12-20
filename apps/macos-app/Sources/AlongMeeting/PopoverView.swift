import AlongMeetingCore
import SwiftUI

struct PopoverView: View {
    @ObservedObject var vm: PopoverViewModel
    @Environment(\.colorScheme) private var scheme

    private var palette: StudioPalette { StudioPalette(scheme: scheme) }

    var body: some View {
        ZStack {
            VisualEffectBackdrop()
            palette.bgTint

            VStack(spacing: 0) {
                if vm.isConnecting {
                    loadingView
                } else if vm.isRecording {
                    recordingView
                } else {
                    idleView
                }
            }
            .frame(width: 340)
        }
        .frame(width: 340)
        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.panel, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: StudioRadius.panel, style: .continuous)
                .strokeBorder(palette.hairline, lineWidth: 1)
        )
    }

    // MARK: - Loading State

    private var loadingView: some View {
        VStack(spacing: 12) {
            ProgressView()
                .controlSize(.small)
            Text("Starting local engine...")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(palette.ink2)
        }
        .frame(maxWidth: .infinity, minHeight: 220)
        .padding(20)
    }

    // MARK: - Idle / Ready State (1:1 Target: macos-popover-idle.png)

    private var idleView: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Top Header Row
            HStack(spacing: 8) {
                Image(systemName: "waveform")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.ink)
                Text("Along Meeting")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.ink)

                Spacer(minLength: 6)

                Button {
                    vm.openMeetingInStudio(nil)
                } label: {
                    Text(vm.projectBadgeName)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(palette.ink2)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(palette.hover)
                        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous))
                }
                .buttonStyle(.plain)
                .help("Active workspace library")

                iconButton(
                    systemName: vm.isPinned ? "pin.fill" : "pin",
                    active: vm.isPinned,
                    help: vm.isPinned ? "Unpin popover" : "Pin popover open"
                ) {
                    vm.isPinned.toggle()
                }

                iconButton(systemName: "gearshape", active: false, help: "Open Studio Settings") {
                    vm.openMeetingInStudio(nil)
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 12)
            .padding(.bottom, 10)

            // Capture Controls Section
            VStack(spacing: 10) {
                sourceSegmentedPicker

                Button {
                    Task { await vm.startRecording() }
                } label: {
                    HStack(spacing: 8) {
                        Circle()
                            .fill(Color.white)
                            .frame(width: 7, height: 7)
                        Text("Start Recording")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Color.white)
                        Spacer()
                        Text("⌥⌘R")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(Color.white.opacity(0.76))
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 36)
                    .frame(maxWidth: .infinity)
                    .background(palette.rec)
                    .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
                }
                .buttonStyle(.plain)
                .disabled(vm.isBusy)
                .opacity(vm.isBusy ? 0.6 : 1)

                if let err = vm.errorMessage {
                    errorBanner(err)
                }

                if vm.needsPermissions {
                    permissionChecklist
                }

                if let job = vm.activeTranscriptionJob {
                    processingBanner(job)
                }

                if let dl = vm.snapshot?.runtime?.whisperDownload,
                   dl.state == "downloading" || dl.state == "verifying" {
                    whisperDownloadBanner(dl)
                }
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 14)

            hairlineDivider

            // Recent Meetings Section
            VStack(alignment: .leading, spacing: 6) {
                Text("RECENT")
                    .font(.system(size: 10, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(palette.ink3)
                    .padding(.horizontal, 14)
                    .padding(.top, 11)
                    .padding(.bottom, 2)

                if vm.recentMeetings.isEmpty {
                    Text("No meetings yet — press Start Recording above to capture System + Mic audio.")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                } else {
                    VStack(spacing: 2) {
                        ForEach(vm.recentMeetings) { item in
                            meetingRow(item)
                        }
                    }
                    .padding(.horizontal, 6)
                    .padding(.bottom, 8)
                }
            }

            hairlineDivider

            // Footer Bar
            HStack {
                Button {
                    vm.openMeetingInStudio(nil)
                } label: {
                    HStack(spacing: 6) {
                        Text("Open Studio")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(palette.ink)
                        Text("⌘O")
                            .font(.system(size: 11, weight: .regular))
                            .foregroundStyle(palette.ink3)
                    }
                }
                .buttonStyle(.plain)

                Spacer()

                Button {
                    vm.onQuit?()
                } label: {
                    Text("Quit")
                        .font(.system(size: 12, weight: .regular))
                        .foregroundStyle(palette.ink2)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .frame(height: 38)
        }
    }

    // MARK: - Live Recording State (1:1 Target: macos-popover-recording.png)

    private var recordingView: some View {
        let rec = vm.snapshot?.recording
        let elapsed = rec?.elapsedSec ?? 0
        let sysLevel = max(0, min(1, rec?.systemLevel ?? 0))
        let micLevel = vm.isMicMuted ? 0 : max(0, min(1, rec?.micLevel ?? 0))
        let chunkIdx = max(1, rec?.chunkIndex ?? 1)
        let title = (rec?.title?.isEmpty == false ? rec?.title : nil) ?? "Live Meeting"
        let liveOn = rec?.liveMode == true

        return VStack(alignment: .leading, spacing: 0) {
            // Top Live Status Bar
            HStack(spacing: 8) {
                Circle()
                    .fill(vm.isPaused ? palette.warn : palette.rec)
                    .frame(width: 7, height: 7)

                Text(vm.isPaused ? "Paused" : "Recording")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.ink)

                Text(MeetingFormatters.sourceLabel(rec?.source ?? vm.selectedSource))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(palette.ink2)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(palette.hover)
                    .clipShape(RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous))

                Spacer()

                iconButton(
                    systemName: vm.isPinned ? "pin.fill" : "pin",
                    active: vm.isPinned,
                    help: vm.isPinned ? "Unpin popover" : "Pin popover open"
                ) {
                    vm.isPinned.toggle()
                }

                iconButton(
                    systemName: "arrow.up.left.and.arrow.down.right",
                    active: false,
                    help: "Open Live Studio"
                ) {
                    vm.openMeetingInStudio(rec?.meetingId)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 11)

            hairlineDivider

            // Title, Timer, Dual-Channel Level Bars, Transport Controls
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.ink)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Spacer()
                    Text(vm.projectBadgeName)
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink3)
                        .lineLimit(1)
                }

                HStack(alignment: .lastTextBaseline) {
                    Text(MeetingFormatters.formatTimer(elapsed))
                        .font(.system(size: 26, weight: .medium, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(palette.ink)
                    Spacer()
                    Text("Chunk \(chunkIdx)")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(palette.ink2)
                }

                VStack(spacing: 7) {
                    levelBarRow(label: "System", level: sysLevel, muted: false)
                    levelBarRow(label: "Mic", level: micLevel, muted: vm.isMicMuted)
                }

                // Transport Controls Row
                HStack(spacing: 8) {
                    Button {
                        Task { await vm.toggleMicMute() }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: vm.isMicMuted ? "mic.slash" : "mic")
                                .font(.system(size: 11, weight: .medium))
                            Text(vm.isMicMuted ? "Unmute" : "Mute Mic")
                                .font(.system(size: 12, weight: .medium))
                        }
                        .foregroundStyle(vm.isMicMuted ? palette.rec : palette.ink)
                        .frame(maxWidth: .infinity)
                        .frame(height: 32)
                        .background(vm.isMicMuted ? palette.recSoft : palette.surface)
                        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous)
                                .strokeBorder(vm.isMicMuted ? palette.rec.opacity(0.35) : palette.hairlineStrong, lineWidth: 1)
                        )
                    }
                    .buttonStyle(.plain)
                    .disabled(vm.isBusy)

                    Button {
                        Task { await vm.togglePause() }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: vm.isPaused ? "play.fill" : "pause.fill")
                                .font(.system(size: 10, weight: .medium))
                            Text(vm.isPaused ? "Resume" : "Pause")
                                .font(.system(size: 12, weight: .medium))
                        }
                        .foregroundStyle(palette.ink)
                        .frame(maxWidth: .infinity)
                        .frame(height: 32)
                        .background(palette.surface)
                        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous)
                                .strokeBorder(palette.hairlineStrong, lineWidth: 1)
                        )
                    }
                    .buttonStyle(.plain)
                    .disabled(vm.isBusy)

                    Button {
                        Task { await vm.stopRecording() }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "stop.fill")
                                .font(.system(size: 10, weight: .medium))
                            Text("Stop")
                                .font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(Color.white)
                        .frame(maxWidth: .infinity)
                        .frame(height: 32)
                        .background(palette.rec)
                        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(vm.isBusy)
                }

                if let err = vm.errorMessage {
                    errorBanner(err)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 13)

            hairlineDivider

            // Inline Quick Bookmark Section
            VStack(alignment: .leading, spacing: 8) {
                Text("QUICK BOOKMARK")
                    .font(.system(size: 10, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(palette.ink3)

                ZStack(alignment: .leading) {
                    if vm.bookmarkText.isEmpty {
                        Text("Add timestamped note... (Return)")
                            .font(.system(size: 12))
                            .foregroundStyle(palette.ink3)
                            .allowsHitTesting(false)
                    }
                    TextField("", text: $vm.bookmarkText)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .foregroundStyle(palette.ink)
                        .onSubmit {
                            Task { await vm.submitBookmark() }
                        }
                }
                .padding(.horizontal, 10)
                .frame(height: 32)
                .background(palette.surface)
                .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous)
                        .strokeBorder(palette.hairlineStrong, lineWidth: 1)
                )

                HStack(spacing: 6) {
                    tagChip(id: "decision", label: "Decision")
                    tagChip(id: "action", label: "Action")
                    tagChip(id: "note", label: "Note")
                    Spacer()
                }

                if !vm.recentBookmarks.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(vm.recentBookmarks) { bm in
                            HStack(alignment: .firstTextBaseline, spacing: 5) {
                                Text(bm.timestamp)
                                    .font(.system(size: 10.5))
                                    .monospacedDigit()
                                    .foregroundStyle(palette.ink2)
                                    .fixedSize()
                                Text("·")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(palette.ink3)
                                Text(bm.text)
                                    .font(.system(size: 11))
                                    .foregroundStyle(palette.ink)
                                    .lineLimit(2)
                                    .truncationMode(.tail)
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 4)
                                Text(bm.tag.capitalized)
                                    .font(.system(size: 9.5, weight: .medium))
                                    .foregroundStyle(palette.ink2)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 2)
                                    .fixedSize()
                                    .overlay(
                                        RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous)
                                            .strokeBorder(palette.hairline, lineWidth: 1)
                                    )
                            }
                        }
                    }
                    .padding(.top, 2)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)

            hairlineDivider

            // Footer Bar
            HStack {
                Button {
                    vm.openMeetingInStudio(rec?.meetingId)
                } label: {
                    HStack(spacing: 6) {
                        Text("Open Live Studio")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(palette.ink)
                        Text("⌘O")
                            .font(.system(size: 11))
                            .foregroundStyle(palette.ink3)
                    }
                }
                .buttonStyle(.plain)

                Spacer()

                Text(liveOn ? "Live AI On" : "Local Capture")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(palette.ink2)
            }
            .padding(.horizontal, 14)
            .frame(height: 38)
        }
    }

    // MARK: - Subviews

    private var sourceSegmentedPicker: some View {
        let options: [(id: String, label: String)] = [
            ("both", "System + Mic"),
            ("mic", "Mic"),
            ("system", "System"),
        ]
        return HStack(spacing: 2) {
            ForEach(options, id: \.id) { opt in
                let active = vm.selectedSource == opt.id
                Button {
                    vm.selectedSource = opt.id
                } label: {
                    Text(opt.label)
                        .font(.system(size: 11.5, weight: active ? .semibold : .medium))
                        .foregroundStyle(active ? palette.ink : palette.ink2)
                        .frame(maxWidth: .infinity)
                        .frame(height: 26)
                        .background(active ? palette.segmentActive : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous)
                                .strokeBorder(active ? palette.hairlineStrong : Color.clear, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(palette.trackBg)
        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.panel, style: .continuous))
    }

    private func meetingRow(_ item: MeetingListItem) -> some View {
        let dateStr = MeetingFormatters.formatRelativeDate(item.createdAt)
        let durStr = MeetingFormatters.formatDurationShort(item.durationSec)
        let dotColor: Color = item.lastError != nil
            ? palette.rec
            : (item.hasSummary || item.hasTranscript ? palette.ok : palette.ink3)

        return Button {
            vm.openMeetingInStudio(item.id)
        } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(palette.ink)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Text("\(dateStr) · \(durStr)")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.ink2)
                }
                Spacer(minLength: 6)
                Circle()
                    .fill(dotColor)
                    .frame(width: 7, height: 7)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 7)
            .contentShape(Rectangle())
            .background(Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
        }
        .buttonStyle(HoverRowButtonStyle(hoverColor: palette.hover))
    }

    private func levelBarRow(label: String, level: Double, muted: Bool) -> some View {
        HStack(spacing: 10) {
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(muted ? palette.ink3 : palette.ink2)
                .frame(width: 44, alignment: .leading)

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(palette.hairline)
                    Capsule()
                        .fill(muted ? palette.ink3.opacity(0.4) : palette.ink)
                        .frame(width: max(4, geo.size.width * CGFloat(level)))
                        .animation(.linear(duration: 0.14), value: level)
                }
            }
            .frame(height: 4)
        }
    }

    private func tagChip(id: String, label: String) -> some View {
        let active = vm.bookmarkTag == id
        return Button {
            vm.bookmarkTag = id
        } label: {
            Text(label)
                .font(.system(size: 11, weight: active ? .semibold : .medium))
                .foregroundStyle(active ? palette.ink : palette.ink2)
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(active ? palette.surface : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous)
                        .strokeBorder(active ? palette.hairlineStrong : palette.hairline, lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
    }

    private var permissionChecklist: some View {
        let perms = vm.snapshot?.environment.permissions
        let micOk = perms?.micPermission == "authorized"
        let screenOk = perms?.screenPermission == true
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Circle()
                    .fill(palette.warn)
                    .frame(width: 6, height: 6)
                Text("macOS Audio Permissions Required")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.ink)
                Spacer()
                Button("Grant") {
                    Task { await vm.requestPermissions("request") }
                }
                .font(.system(size: 11, weight: .semibold))
                .buttonStyle(.plain)
                .foregroundStyle(palette.ink)
            }
            HStack(spacing: 12) {
                Text("Mic: \(micOk ? "OK" : "Pending")")
                Text("System Audio: \(screenOk ? "OK" : "Pending")")
                Spacer()
                Button("Reset") {
                    Task { await vm.requestPermissions("reset") }
                }
                .buttonStyle(.plain)
                .foregroundStyle(palette.ink2)
                .help("Reset stale macOS TCC entry and re-request permission")
                Button("Settings") {
                    Task { await vm.requestPermissions("open_screen") }
                }
                .buttonStyle(.plain)
                .foregroundStyle(palette.ink2)
            }
            .font(.system(size: 10.5))
            .foregroundStyle(palette.ink2)
        }
        .padding(10)
        .background(palette.surface)
        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous)
                .strokeBorder(palette.hairline, lineWidth: 1)
        )
    }

    private func processingBanner(_ job: TranscriptionJobPayload) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(job.message.isEmpty ? "Transcribing..." : job.message)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(palette.ink)
                    .lineLimit(1)
                Spacer()
                Button("Cancel") {
                    Task { await vm.cancelTranscription() }
                }
                .font(.system(size: 11))
                .buttonStyle(.plain)
                .foregroundStyle(palette.ink2)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(palette.hairline)
                    Capsule()
                        .fill(palette.ink)
                        .frame(width: max(4, geo.size.width * CGFloat(max(0, min(100, job.percent)) / 100.0)))
                }
            }
            .frame(height: 4)
        }
        .padding(10)
        .background(palette.surface)
        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous)
                .strokeBorder(palette.hairline, lineWidth: 1)
        )
    }

    private func whisperDownloadBanner(_ dl: WhisperDownloadPayload) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Downloading Whisper Model \(dl.percent)%")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(palette.ink)
                Spacer()
                Button("Cancel") {
                    Task { await vm.downloadWhisperModel("cancel") }
                }
                .font(.system(size: 11))
                .buttonStyle(.plain)
                .foregroundStyle(palette.ink2)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(palette.hairline)
                    Capsule()
                        .fill(palette.ink)
                        .frame(width: max(4, geo.size.width * CGFloat(Double(max(0, min(100, dl.percent))) / 100.0)))
                }
            }
            .frame(height: 4)
        }
        .padding(10)
        .background(palette.surface)
        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous)
                .strokeBorder(palette.hairline, lineWidth: 1)
        )
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(spacing: 8) {
            Text(message)
                .font(.system(size: 11))
                .foregroundStyle(palette.rec)
                .lineLimit(2)
            Spacer()
            if vm.snapshot == nil {
                Button("Retry") {
                    vm.onRetryEngine?()
                }
                .font(.system(size: 11, weight: .semibold))
                .buttonStyle(.plain)
                .foregroundStyle(palette.ink)
            }
        }
        .padding(9)
        .background(palette.recSoft)
        .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
    }

    private func iconButton(systemName: String, active: Bool, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(active ? palette.ink : palette.ink2)
                .frame(width: 24, height: 24)
                .background(active ? palette.hover : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: StudioRadius.chip, style: .continuous))
        }
        .buttonStyle(.plain)
        .help(help)
        .accessibilityLabel(help)
    }

    private var hairlineDivider: some View {
        Rectangle()
            .fill(palette.hairline)
            .frame(height: 1)
    }
}

private struct HoverRowButtonStyle: ButtonStyle {
    let hoverColor: Color
    @State private var hovered = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(hovered || configuration.isPressed ? hoverColor : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: StudioRadius.ctrl, style: .continuous))
            .onHover { hovered = $0 }
    }
}
