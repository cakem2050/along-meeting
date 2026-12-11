# Changelog

All notable changes to **Along Meeting** are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
