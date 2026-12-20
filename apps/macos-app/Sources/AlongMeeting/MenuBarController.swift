import AlongMeetingCore
import AppKit
import SwiftUI

/// Borderless non-activating NSPanel that floats cleanly over macOS Fullscreen Spaces (Zoom/Meet/Teams).
final class FloatingPopoverPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class MenuBarController: NSObject {
    private var statusItem: NSStatusItem?
    private var panel: FloatingPopoverPanel?
    private var globalClickMonitor: Any?
    private var localKeyMonitor: Any?
    private let viewModel: PopoverViewModel

    init(viewModel: PopoverViewModel) {
        self.viewModel = viewModel
        super.init()
    }

    func setup() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item.button {
            button.target = self
            button.action = #selector(togglePopover(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
            updateStatusButton(isRecording: false, elapsedSec: 0, isPaused: false)
        }
        self.statusItem = item

        let hosting = NSHostingView(rootView: PopoverView(vm: viewModel))
        hosting.translatesAutoresizingMaskIntoConstraints = false

        let panel = FloatingPopoverPanel(
            contentRect: NSRect(x: 0, y: 0, width: 340, height: 460),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.isMovableByWindowBackground = false
        panel.contentView = hosting
        self.panel = panel

        viewModel.onRecordingBadgeChanged = { [weak self] isRec, elapsed, paused in
            self?.updateStatusButton(isRecording: isRec, elapsedSec: elapsed, isPaused: paused)
        }

        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, let panel = self.panel, panel.isVisible else { return event }
            if event.keyCode == 53 { // Escape
                self.closePopover()
                return nil
            }
            let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            if flags == .command && event.charactersIgnoringModifiers?.lowercased() == "o" {
                self.viewModel.openMeetingInStudio(self.viewModel.snapshot?.recording.meetingId)
                return nil
            }
            if flags == [.command, .option] && event.charactersIgnoringModifiers?.lowercased() == "r" {
                if !self.viewModel.isRecording {
                    Task { @MainActor in await self.viewModel.startRecording() }
                }
                return nil
            }
            return event
        }
    }

    func updateStatusButton(isRecording: Bool, elapsedSec: Double, isPaused: Bool) {
        guard let button = statusItem?.button else { return }
        if isRecording {
            let symbolName = isPaused ? "pause.circle.fill" : "record.circle.fill"
            let cfg = NSImage.SymbolConfiguration(pointSize: 13, weight: .semibold)
            let img = NSImage(systemSymbolName: symbolName, accessibilityDescription: "Recording")?.withSymbolConfiguration(cfg)
            img?.isTemplate = false
            button.image = img
            button.contentTintColor = isPaused
                ? NSColor(srgbRed: 0.90, green: 0.63, blue: 0.05, alpha: 1.0)
                : NSColor(srgbRed: 0.90, green: 0.28, blue: 0.30, alpha: 1.0)
            let timerText = " \(MeetingFormatters.formatCompactTimer(elapsedSec))"
            let attr = NSAttributedString(
                string: timerText,
                attributes: [
                    .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium),
                ]
            )
            button.attributedTitle = attr
            button.imagePosition = .imageLeading
        } else {
            let cfg = NSImage.SymbolConfiguration(pointSize: 14, weight: .medium)
            let img = NSImage(systemSymbolName: "waveform", accessibilityDescription: "Along Meeting")?.withSymbolConfiguration(cfg)
            img?.isTemplate = true
            button.image = img
            button.contentTintColor = nil
            button.title = ""
            button.imagePosition = .imageOnly
        }
    }

    @objc private func togglePopover(_ sender: Any?) {
        guard let panel else { return }
        if panel.isVisible {
            closePopover()
        } else {
            openPopover()
        }
    }

    func openPopover() {
        guard let panel, let button = statusItem?.button, let buttonWindow = button.window else { return }

        if let hosting = panel.contentView {
            let fitting = hosting.fittingSize
            let targetHeight = max(240, min(560, fitting.height))
            panel.setContentSize(NSSize(width: 340, height: targetHeight))
        }

        let buttonRectInWindow = button.convert(button.bounds, to: nil)
        let buttonScreenRect = buttonWindow.convertToScreen(buttonRectInWindow)

        let panelSize = panel.frame.size
        var originX = buttonScreenRect.midX - (panelSize.width / 2)
        let originY = buttonScreenRect.minY - panelSize.height - 6

        if let screen = buttonWindow.screen ?? NSScreen.main {
            let visible = screen.visibleFrame
            originX = max(visible.minX + 8, min(originX, visible.maxX - panelSize.width - 8))
        }

        panel.setFrameOrigin(NSPoint(x: originX, y: originY))
        panel.orderFrontRegardless()
        panel.makeKey()

        Task { await viewModel.refresh() }

        removeGlobalMonitor()
        globalClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            Task { @MainActor in
                guard let self, !self.viewModel.isPinned else { return }
                self.closePopover()
            }
        }
    }

    func closePopover() {
        panel?.orderOut(nil)
        removeGlobalMonitor()
    }

    private func removeGlobalMonitor() {
        if let monitor = globalClickMonitor {
            NSEvent.removeMonitor(monitor)
            globalClickMonitor = nil
        }
    }

    func teardown() {
        removeGlobalMonitor()
        if let monitor = localKeyMonitor {
            NSEvent.removeMonitor(monitor)
            localKeyMonitor = nil
        }
        if let item = statusItem {
            NSStatusBar.system.removeStatusItem(item)
            statusItem = nil
        }
    }
}
