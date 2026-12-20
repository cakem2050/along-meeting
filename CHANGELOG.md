# Changelog

All notable changes to **Along Meeting** are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0] - 2026-12-21

### Added

- **Standalone Native macOS Menu Bar App (`Along Meeting.app`):** SwiftUI Menu Bar Popover (`⌥⌘R` to record, `⌘O` for Full Studio), `WKWebView` Full Studio window, embedded Node.js local sidecar server with token auth, macOS Keychain secret storage (`GEMINI_API_KEY`), and native `AppIcon.icns` (Obsidian Waveform).
- **Universal 2 macOS `.dmg` & 1-Line Installer:** Cross-architecture `arm64 + x86_64` DMG build script (`npm run build:macos:universal`), Hardened Runtime entitlements, `scripts/install-macos.sh`, local code-signing cert helper (`npm run setup:macos:cert`), and automated `build-macos-dmg` GitHub Actions release job.
- **Live Incremental Mode (`LiveConsole` & `LivePipelineManager`):** Real-time chunk transcription and incremental MOM drafts while recording, configurable speed presets (`fast` / `balanced` / `saver` / `custom`), and automatic Final Polish + PDF export upon stopping.
- **On-Demand Offline Whisper Downloader & Large-Audio Auto-Batching:** One-click `ggml-large-v3-turbo-q5_0.bin` model download with live progress/cancel in Settings, plus automatic media-budget slicing and multi-batch summarization (`native-audio-planner.mjs`) for long recordings.

### Changed

- **macOS Native Studio Craft UI Overhaul (Plugin & Standalone App):** Upgraded typography to native `SF Pro` + offline variable `Anuphan` (loopless Thai, reducing singlefile UI bundle size by ~55%), macOS Sequoia Charcoal / Alabaster Paper surfaces, tonal filled controls with top specular highlights, elevated segmented controls, and WCAG AA accessible Apple Blue (`#0071E3` / `#0066D6`) & Voice Memos Crimson REC accents.
- **2-Pane Preferences Dialog (`SettingsModal`):** Replaced the single-column developer form with a 4-section macOS/Linear Preferences layout (`เสียงและสิทธิ์`, `AI & ถอดเสียง`, `สรุปสด (Live)`, `รายงาน PDF`) featuring contextual engine views, collapsed `ขั้นสูง` disclosure, live PDF header preview, and automatic top-tab collapse on narrow Antigravity Side Panes (`≤ 640px`).
- **Documentation & Visuals:** Updated `README.md` with Dual-Mode installation guides and refreshed all Studio & Settings screenshots (`docs/images/`).

### Fixed

- **macOS Screen Recording TCC Persistence:** Embedded `DualChannelRecorder` directly into `Contents/MacOS/AlongMeeting` (`com.along.meeting`) so macOS attributes Screen Recording permission to the app bundle itself, prioritized prebuilt native binaries on macOS, and added a 1-click TCC `รีเซ็ต` action in Settings.
- **UI Polish:** Fixed WebKit `SummaryView` Re-analyze Action Bar wrapping, normalized native `<select>` appearance across macOS WebKit and Chromium, and improved Thai diacritic line clearance in sidebar items.

## [1.1.3] - 2026-12-11

### Fixed

- allow along-meeting MCP tools via session --settings for headless agy CLI and detect MCP permission denials
- deduplicate PDF summary sections in-place, preserve action item timestamps, and polish Thai wrapping

## [1.1.2] - 2026-12-11

### Fixed

- open Windows Explorer and PDF files via PowerShell Start-Process and use OS-aware file manager labels

## [1.1.1] - 2026-12-11

### Fixed

- launch Windows agy CLI setup via PowerShell EncodedCommand to prevent quote parsing errors

## [1.1.0] - 2026-12-11

### Added

- logical meeting groups, pinning, drag-and-drop, bulk organize, filters, timeline view, and resizable sidebar

## [1.0.0] - 2026-12-11

### Added

- Standalone Antigravity MCP App plugin (`along-meeting`) with Global View & Side Pane support.
- Dual-Channel live audio capture (`System Audio + Microphone`) with zero virtual audio drivers:
  - **macOS 13.0+ (Universal `arm64` + `x86_64`):** `ScreenCaptureKit` + `AVAudioEngine` with macOS Menu Bar controls.
  - **Windows 10/11 (`x64` / `arm64`):** Pure Go WASAPI Loopback + Mic recorder (`meeting-audio-capture-win-x64.exe`) with System Tray controls and Media Foundation `.m4a` encoding.
- Multi-engine speech-to-text & summarization: **Antigravity Native** (Zero-Chat 1-click via `agy` CLI with live step log & cancel), **Local Offline Whisper (`whisper.cpp`)**, and **Gemini API**.
- Live timestamped bookmarks, multi-round audio recording/import, speaker mapping, and 4 MOM templates (`General MOM`, `Client Discovery`, `Standup / Sprint`, `Tech Review`).
- Built-in offline Executive A4 PDF export (`pdfmake` + bundled `IBM Plex Sans Thai` / `IBM Plex Mono` fonts, zero browser dependency).
- One-command CLI installation (`agy plugin install https://github.com/cakem2050/along-meeting`) and automated release/versioning workflow (`npm run release`, `npm run check:version`, GitHub Actions CI & Release).
