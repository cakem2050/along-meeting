// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "AlongMeeting",
    platforms: [
        .macOS(.v13),
    ],
    products: [
        .executable(name: "AlongMeeting", targets: ["AlongMeeting"]),
        .library(name: "AlongMeetingCore", targets: ["AlongMeetingCore"]),
    ],
    targets: [
        .target(
            name: "AlongMeetingCore",
            path: "Sources/AlongMeetingCore"
        ),
        .executableTarget(
            name: "AlongMeeting",
            dependencies: ["AlongMeetingCore"],
            path: "Sources/AlongMeeting",
            swiftSettings: [
                .define("ALONG_MEETING_EMBEDDED_RECORDER"),
            ],
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("CoreMedia"),
                .linkedFramework("CoreAudio"),
                .linkedFramework("CoreGraphics"),
            ]
        ),
        .testTarget(
            name: "AlongMeetingCoreTests",
            dependencies: ["AlongMeetingCore"],
            path: "Tests/AlongMeetingCoreTests"
        ),
    ]
)
