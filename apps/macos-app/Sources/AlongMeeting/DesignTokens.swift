import AppKit
import SwiftUI

/// Locked Design Tokens — 1:1 parity with `apps/meeting-studio/src/styles.css`
/// (macOS Native Studio Craft + Apple System Blue).
enum StudioRadius {
    static let chip: CGFloat = 6
    static let ctrl: CGFloat = 8
    static let panel: CGFloat = 12
    static let modal: CGFloat = 14
    static let pill: CGFloat = 999
}

struct StudioPalette {
    let scheme: ColorScheme

    var isDark: Bool { scheme == .dark }

    var bgTint: Color {
        isDark ? Color(hex: 0x1C1C1E, alpha: 0.86) : Color(hex: 0xF5F5F7, alpha: 0.90)
    }
    var surface: Color {
        isDark ? Color(hex: 0x242426) : Color(hex: 0xFFFFFF)
    }
    var segmentActive: Color {
        isDark ? Color(hex: 0x3A3A3C) : Color(hex: 0xFFFFFF)
    }
    var trackBg: Color {
        isDark ? Color.black.opacity(0.24) : Color.black.opacity(0.055)
    }
    var hover: Color {
        isDark ? Color.white.opacity(0.06) : Color.black.opacity(0.045)
    }
    var hairline: Color {
        isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.08)
    }
    var hairlineStrong: Color {
        isDark ? Color.white.opacity(0.14) : Color.black.opacity(0.14)
    }
    var ink: Color {
        isDark ? Color(hex: 0xF5F5F7) : Color(hex: 0x1D1D1F)
    }
    var ink2: Color {
        isDark ? Color(hex: 0xA1A1A6) : Color(hex: 0x636366)
    }
    var ink3: Color {
        isDark ? Color(hex: 0x8E8E93) : Color(hex: 0x6E6E73)
    }
    var ctaBg: Color {
        isDark ? Color(hex: 0x0071E3) : Color(hex: 0x0066D6)
    }
    var ctaInk: Color {
        Color.white
    }
    var rec: Color {
        isDark ? Color(hex: 0xFF453A) : Color(hex: 0xD70015)
    }
    var recSoft: Color {
        isDark ? Color(hex: 0xFF453A, alpha: 0.16) : Color(hex: 0xD70015, alpha: 0.11)
    }
    var ok: Color {
        isDark ? Color(hex: 0x30D158) : Color(hex: 0x248A3D)
    }
    var warn: Color {
        isDark ? Color(hex: 0xF5A623) : Color(hex: 0xB25000)
    }
}

extension Color {
    init(hex: UInt32, alpha: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: alpha)
    }
}

/// Native macOS popover vibrancy backdrop layered with adaptive Distilled Editorial tint.
struct VisualEffectBackdrop: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = .popover
        view.blendingMode = .behindWindow
        view.state = .active
        return view
    }

    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
        nsView.material = .popover
        nsView.state = .active
    }
}
