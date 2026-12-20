import AlongMeetingCore
import AppKit
import WebKit

@MainActor
final class StudioWindowController: NSObject, NSWindowDelegate, WKScriptMessageHandler {
    private var window: NSWindow?
    private var webView: WKWebView?
    private var appearanceObservation: NSKeyValueObservation?
    private var endpoint: SidecarEndpoint?
    private var client: LocalServerClient?
    private let keychain: KeychainStore

    init(keychain: KeychainStore = KeychainStore()) {
        self.keychain = keychain
        super.init()
    }

    func configure(endpoint: SidecarEndpoint, client: LocalServerClient) {
        self.endpoint = endpoint
        self.client = client
    }

    func showStudio(projectPath: String? = nil, meetingId: String? = nil) {
        guard let endpoint else { return }

        if window == nil {
            createWindow(endpoint: endpoint)
        } else if let client, let meetingId {
            Task { await client.focusMeetingInStudio(projectPath: projectPath, meetingId: meetingId) }
        }

        NSApp.setActivationPolicy(.regular)
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func createWindow(endpoint: SidecarEndpoint) {
        let config = WKWebViewConfiguration()
        let contentController = WKUserContentController()
        contentController.add(self, name: "alongNative")

        let currentTheme = isDarkAppearance() ? "dark" : "light"
        let escapedBase = jsEscape(endpoint.baseUrl)
        let escapedToken = jsEscape(endpoint.token)
        let bootstrapJs = """
        window.__ALONG_DESKTOP__ = {
          baseUrl: "\(escapedBase)",
          token: "\(escapedToken)",
          platform: "macos",
          theme: "\(currentTheme)"
        };
        """
        let userScript = WKUserScript(source: bootstrapJs, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        contentController.addUserScript(userScript)
        config.userContentController = contentController

        let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 1160, height: 760), configuration: config)
        wv.setValue(false, forKey: "drawsBackground")
        self.webView = wv

        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1160, height: 760),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        win.title = "Along Meeting"
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.minSize = NSSize(width: 860, height: 600)
        win.center()
        win.setFrameAutosaveName("AlongMeetingStudioMainWindow")
        win.isReleasedWhenClosed = false
        win.delegate = self
        win.contentView = wv
        self.window = win

        if let url = endpoint.uiUrl {
            wv.load(URLRequest(url: url))
        }

        appearanceObservation = NSApp.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in
                self?.syncWebViewTheme()
            }
        }
    }

    private func isDarkAppearance() -> Bool {
        let best = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua])
        return best == .darkAqua
    }

    private func syncWebViewTheme() {
        let theme = isDarkAppearance() ? "dark" : "light"
        webView?.evaluateJavaScript("window.__ALONG_SET_THEME__ && window.__ALONG_SET_THEME__('\(theme)');", completionHandler: nil)
    }

    private func jsEscape(_ str: String) -> String {
        str
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: "\\n")
    }

    // MARK: - NSWindowDelegate

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        NSApp.setActivationPolicy(.accessory)
        return false
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "alongNative",
              let body = message.body as? [String: Any],
              let msgType = body["type"] as? String else {
            return
        }

        if msgType == "save_gemini_key", let apiKey = body["apiKey"] as? String {
            do {
                try keychain.saveSecret(apiKey, account: "GEMINI_API_KEY")
                if let client {
                    Task { _ = try? await client.updateRuntimeGeminiKey(apiKey) }
                }
            } catch {
                NSLog("[AlongMeeting] Failed to save GEMINI_API_KEY to Keychain: \(error.localizedDescription)")
            }
        }
    }
}
