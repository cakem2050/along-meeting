import AlongMeetingCore
import XCTest

final class AlongMeetingCoreTests: XCTestCase {
    func testReadyHandshakeParsing() {
        let parsed = SidecarLineParser.parseReadyLine("ALONG_LOCAL_READY {\"port\":51234,\"host\":\"127.0.0.1\",\"pid\":999}\n")
        XCTAssertEqual(parsed, ReadyHandshake(port: 51234, host: "127.0.0.1", pid: 999))
        XCTAssertNil(SidecarLineParser.parseReadyLine("random log line"))
    }

    func testTimerAndDurationFormatting() {
        XCTAssertEqual(MeetingFormatters.formatTimer(0), "00:00:00")
        XCTAssertEqual(MeetingFormatters.formatTimer(868), "00:14:28")
        XCTAssertEqual(MeetingFormatters.formatCompactTimer(252), "04:12")
        XCTAssertEqual(MeetingFormatters.formatCompactTimer(3665), "1:01:05")
        XCTAssertEqual(MeetingFormatters.formatDurationShort(42), "42s")
        XCTAssertEqual(MeetingFormatters.formatDurationShort(2520), "42m")
        XCTAssertEqual(MeetingFormatters.formatDurationShort(3900), "1h 05m")
    }

    func testSourceAndProjectDisplayHelpers() {
        XCTAssertEqual(MeetingFormatters.sourceLabel("both"), "System + Mic")
        XCTAssertEqual(MeetingFormatters.sourceLabel("mic"), "Mic")
        XCTAssertEqual(MeetingFormatters.sourceLabel("system"), "System")
        XCTAssertEqual(MeetingFormatters.projectDisplayName("/Users/demo/Documents/AlongMeeting"), "AlongMeeting")
    }

    func testAuthTokenEntropyLength() {
        let t1 = NodeSidecarManager.generateAuthToken()
        let t2 = NodeSidecarManager.generateAuthToken()
        XCTAssertEqual(t1.count, 48)
        XCTAssertNotEqual(t1, t2)
    }
}
