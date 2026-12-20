import Foundation

public enum LocalClientError: Error, LocalizedError {
    case invalidUrl
    case httpStatus(Int, String)
    case toolError(String)
    case missingPayload

    public var errorDescription: String? {
        switch self {
        case .invalidUrl: return "Invalid local server URL"
        case .httpStatus(let code, let msg): return "Local server HTTP \(code): \(msg)"
        case .toolError(let msg): return msg
        case .missingPayload: return "Local server returned empty payload"
        }
    }
}

public final class LocalServerClient: Sendable {
    public let endpoint: SidecarEndpoint
    private let session: URLSession

    public init(endpoint: SidecarEndpoint) {
        self.endpoint = endpoint
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 300
        self.session = URLSession(configuration: cfg)
    }

    public func callTool<T: Decodable>(
        _ name: String,
        arguments: [String: Any] = [:],
        as type: T.Type = T.self
    ) async throws -> T {
        guard let encodedName = name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(endpoint.baseUrl)/api/tool/\(encodedName)") else {
            throw LocalClientError.invalidUrl
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(endpoint.token, forHTTPHeaderField: "X-Along-Token")
        req.httpBody = try JSONSerialization.data(withJSONObject: arguments, options: [])

        let (data, response) = try await session.data(for: req)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            let text = String(data: data, encoding: .utf8) ?? ""
            throw LocalClientError.httpStatus(http.statusCode, text)
        }

        let envelope = try JSONDecoder().decode(ToolResponseEnvelope<T>.self, from: data)
        if envelope.isError == true {
            let msg = envelope.content?.compactMap(\.text).first ?? "Tool \(name) failed"
            throw LocalClientError.toolError(msg)
        }
        guard let payload = envelope.structuredContent else {
            throw LocalClientError.missingPayload
        }
        return payload
    }

    public func fetchSnapshot(projectPath: String? = nil, meetingId: String? = nil) async throws -> SnapshotPayload {
        var args: [String: Any] = [:]
        if let projectPath, !projectPath.isEmpty { args["projectPath"] = projectPath }
        if let meetingId, !meetingId.isEmpty { args["meetingId"] = meetingId }
        return try await callTool("app_meeting_snapshot", arguments: args, as: SnapshotPayload.self)
    }

    public func focusMeetingInStudio(projectPath: String?, meetingId: String?) async {
        guard let url = URL(string: "\(endpoint.baseUrl)/api/focus-meeting") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(endpoint.token, forHTTPHeaderField: "X-Along-Token")
        var body: [String: Any] = [:]
        if let projectPath { body["projectPath"] = projectPath }
        if let meetingId { body["meetingId"] = meetingId }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body, options: [])
        _ = try? await session.data(for: req)
    }

    public func updateRuntimeGeminiKey(_ apiKey: String) async throws -> SnapshotPayload {
        try await callTool(
            "app_meeting_set_runtime_secret",
            arguments: ["geminiApiKey": apiKey],
            as: SnapshotPayload.self
        )
    }
}
