import Foundation

public struct ToolResponseEnvelope<T: Decodable>: Decodable {
    public let isError: Bool?
    public let structuredContent: T?
    public let content: [ToolTextContent]?
}

public struct ToolTextContent: Decodable {
    public let type: String?
    public let text: String?
}

public struct SnapshotPayload: Decodable, Sendable {
    public let projectPath: String
    public let generatedAt: String?
    public let runtime: RuntimePayload?
    public let environment: EnvironmentPayload
    public let config: ConfigPayload
    public let recording: RecordingPayload
    public let transcriptionJob: TranscriptionJobPayload?
    public let meetings: [MeetingListItem]
    public let selectedMeeting: SelectedMeetingPayload?
}

public struct RuntimePayload: Decodable, Sendable {
    public let mode: String?
    public let defaultLibraryPath: String?
    public let keychainManaged: Bool?
    public let whisperDownload: WhisperDownloadPayload?
}

public struct WhisperDownloadPayload: Decodable, Sendable {
    public let state: String
    public let percent: Int
    public let downloadedBytes: Int64?
    public let totalBytes: Int64?
    public let speedBps: Int64?
    public let error: String?
}

public struct EnvironmentPayload: Decodable, Sendable {
    public let platform: String?
    public let arch: String?
    public let liveRecordingSupported: Bool
    public let nativeRecorderReady: Bool
    public let permissions: PermissionsPayload
    public let whisperReady: Bool
    public let agyCliReady: Bool?
}

public struct PermissionsPayload: Decodable, Sendable {
    public let micPermission: String
    public let screenPermission: Bool
}

public struct ConfigPayload: Decodable, Sendable {
    public let defaultEngine: String
    public let defaultSource: String
    public let defaultTemplate: String
    public let defaultLanguage: String
    public let liveModeEnabled: Bool?
    public let hasGeminiApiKey: Bool?
}

public struct RecordingPayload: Decodable, Sendable {
    public let isRecording: Bool
    public let state: String
    public let meetingId: String?
    public let projectPath: String?
    public let title: String?
    public let source: String?
    public let micMuted: Bool
    public let liveMode: Bool?
    public let elapsedSec: Double
    public let micLevel: Double
    public let micDb: Double
    public let systemLevel: Double
    public let systemDb: Double
    public let chunkIndex: Int
    public let chunksRecorded: Int
    public let lastError: String?
}

public struct TranscriptionJobPayload: Decodable, Sendable {
    public let meetingId: String
    public let engine: String
    public let status: String
    public let percent: Double
    public let message: String
    public let error: String?
}

public struct BookmarkPayload: Decodable, Identifiable, Sendable {
    public let id: String
    public let timeSec: Double
    public let timestamp: String
    public let tag: String
    public let text: String
}

public struct MeetingListItem: Decodable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let template: String
    public let source: String
    public let status: String
    public let createdAt: String
    public let durationSec: Double
    public let hasTranscript: Bool
    public let hasSummary: Bool
    public let lastError: String?
}

public struct SelectedMeetingPayload: Decodable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let status: String
    public let bookmarks: [BookmarkPayload]
}

public struct ReadyHandshake: Decodable, Equatable, Sendable {
    public let port: Int
    public let host: String
    public let pid: Int

    public init(port: Int, host: String, pid: Int) {
        self.port = port
        self.host = host
        self.pid = pid
    }
}

public enum SidecarLineParser {
    public static let readyPrefix = "ALONG_LOCAL_READY "

    public static func parseReadyLine(_ line: String) -> ReadyHandshake? {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix(readyPrefix) else { return nil }
        let jsonPart = String(trimmed.dropFirst(readyPrefix.count))
        guard let data = jsonPart.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(ReadyHandshake.self, from: data)
    }
}

public enum MeetingFormatters {
    public static func formatTimer(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded(.down)))
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        return String(format: "%02d:%02d:%02d", h, m, s)
    }

    public static func formatCompactTimer(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded(.down)))
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        if h > 0 {
            return String(format: "%d:%02d:%02d", h, m, s)
        }
        return String(format: "%02d:%02d", m, s)
    }

    public static func formatDurationShort(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded()))
        if total < 60 { return "\(total)s" }
        let hours = total / 3600
        let mins = (total % 3600) / 60
        if hours > 0 {
            return mins > 0 ? "\(hours)h \(String(format: "%02d", mins))m" : "\(hours)h"
        }
        return "\(mins)m"
    }

    public static func formatRelativeDate(_ iso: String, now: Date = Date()) -> String {
        let isoFmt = ISO8601DateFormatter()
        isoFmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = isoFmt.date(from: iso)
        if date == nil {
            isoFmt.formatOptions = [.withInternetDateTime]
            date = isoFmt.date(from: iso)
        }
        guard let parsed = date else {
            return String(iso.prefix(10))
        }
        let cal = Calendar.current
        if cal.isDate(parsed, inSameDayAs: now) { return "Today" }
        if let yesterday = cal.date(byAdding: .day, value: -1, to: now),
           cal.isDate(parsed, inSameDayAs: yesterday) {
            return "Yesterday"
        }
        let df = DateFormatter()
        df.locale = Locale(identifier: "en_US_POSIX")
        df.dateFormat = "d MMM"
        return df.string(from: parsed)
    }

    public static func sourceLabel(_ source: String) -> String {
        switch source {
        case "both": return "System + Mic"
        case "mic": return "Mic"
        case "system": return "System"
        default: return source
        }
    }

    public static func projectDisplayName(_ projectPath: String) -> String {
        let trimmed = projectPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "AlongMeeting" }
        return URL(fileURLWithPath: trimmed).lastPathComponent
    }
}
