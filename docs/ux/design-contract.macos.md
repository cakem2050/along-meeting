# Along Meeting — macOS Standalone App Design Contract

> **Scope:** New native macOS surfaces (`Along Meeting.app` SwiftUI Menu Bar Popover, First-Run Onboarding / Permissions / Whisper Model Download, Standalone Window Chrome & Library Switcher).
> **Incumbent Authority Preserved:** Full Studio (`apps/meeting-studio`) retains its established **Distilled Editorial Studio** design system (`apps/meeting-studio/src/styles.css`). Every new macOS surface extends this exact visual language with zero drift.

---

## 1. Product Contract

- **Audience:** MacBook users (PMs, engineers, founders, team leads) running Zoom, Google Meet, Teams, or in-person Thai/English meetings who want 1-click Menu Bar capture and instant MOM/PDF generation without opening an IDE or installing virtual audio drivers.
- **Primary Task:** Click the macOS Menu Bar icon ➔ start/control Dual-Channel (`System + Mic`) recording in 1 click, jot timestamped bookmarks live, and pop open Full Studio to review transcripts, MOM, and Thai PDF.
- **Category Default (Avoid):** Bloated floating meeting bots or noisy dark-neon "AI assistant" widgets filled with glowing gradients, marketing badges, and fake waveform cartoons.
- **Predictable Opposite (Avoid):** Bare system menu dropdown with plain text items only (no live level visibility, no inline quick bookmark, no recent meeting jump).
- **Along Meeting Proof (Default View Without a Click):** Calm, editorial macOS popover showing immediate source readiness (`System + Mic`), one crisp primary capture action, active workspace/library indicator (`AlongMeeting`), and recent real meetings with duration/status — zero fake stats, zero invented testimonials, zero decorative clutter.

---

## 2. UIZZE Visual Reference Anchors

Sourced via `ui-radar` from [UIZZE](https://uizze.com) (structural & ergonomic calibration only; zero brand copying):

| Product | Canonical UIZZE URL | Visible Pattern Applied | Excluded Brand Elements |
| :--- | :--- | :--- | :--- |
| **Granola** | https://uizze.com/packs/9828aab2-4e76-4567-a600-f89238144708 | Editorial note-first restraint, quiet neutral rows, scannable meeting titles & timestamps | Granola wordmark, green palette, proprietary templates |
| **Voicenotes** | https://uizze.com/packs/25a1fc9d-a14f-46a5-9628-c53fd2d5d540 | Single clear capture CTA with compact vertical density | Brand colors and social sharing controls |
| **Cap** | https://uizze.com/packs/d42c56d0-5ab9-43d1-820d-f944a56738dc | macOS desktop recorder popover ergonomics: compact source selector, status bar, clear destructive stop separation | Brand gradients and video controls |
| **ElevenLabs** | https://uizze.com/packs/1650da2e-d7a0-45a3-92c9-740ce3c38433 | Monochrome audio studio controls, tabular monospace timers, crisp segmented level bars | Brand typography and logo |

---

## 3. Locked Visual Tokens (1:1 Parity with `apps/meeting-studio/src/styles.css`)

### Surfaces & Native macOS Vibrancy
- Popover backdrop uses macOS `NSVisualEffectView` (`.popover` material, `.withinWindow` blending) layered with a subtle adaptive tint matching the Studio palette:

| Token | Dark (Warm Neutral Obsidian) | Light (Editorial Paper) | Usage |
| :--- | :--- | :--- | :--- |
| `bg` | `#111113` (88% opacity over `.popover` material) | `#FAF9F7` (88% opacity over `.popover` material) | Popover root & Studio canvas |
| `surface` | `#19191D` | `#FFFFFF` | Elevated controls, inputs, recent rows container |
| `hover` | `rgba(255, 255, 255, 0.05)` | `rgba(24, 24, 27, 0.045)` | Interactive row & button hover |
| `hairline` | `rgba(255, 255, 255, 0.08)` | `rgba(24, 24, 27, 0.09)` | Section dividers & control strokes (`1pt`) |
| `hairlineStrong` | `rgba(255, 255, 255, 0.14)` | `rgba(24, 24, 27, 0.16)` | Focused input border & active segmented pill |
| `ink` | `#EDEDEF` | `#18181B` | Primary titles, labels, timers |
| `ink2` | `#9B9BA3` | `#62626A` | Secondary metadata, timestamps, subtitles |
| `ink3` | `#686870` | `#8E8E96` | Tertiary hints, keyboard shortcut hints |
| `ctaBg` | `#F4F4F5` | `#18181B` | Primary monochrome CTA button background |
| `ctaInk` | `#111113` | `#FAF9F7` | Primary monochrome CTA label & icon |
| `rec` *(Sole Semantic Accent)* | `#E5484D` | `#DC2626` | **Strictly** Live REC dot, active REC timer accent, destructive Stop |
| `recSoft` | `rgba(229, 72, 77, 0.14)` | `rgba(220, 38, 38, 0.10)` | Live recording status pill background |
| `ok` | `#30A46C` | `#18794E` | Permission granted / model ready status dot |
| `warn` | `#E5A00D` | `#B45309` | Missing permission / paused state dot |

### Corner Radius Scale (Locked — Hard Count Gate)
`6px`, `8px`, `12px`, `14px`, `999px`
- `6px` (`chip`): Status chips, tag pills, source segment items
- `8px` (`ctrl`): Primary & secondary buttons, bookmark input, row hover highlight
- `12px` (`panel`): Popover outer container, inline status strip, segmented control track
- `14px` (`modal`): Standalone dialogs / onboarding sheet
- `999px` (`pill`): Live REC dot, circular mute/pause controls, progress track

### Typography
- Primary UI: `.system` (SF Pro) + fallback `IBM Plex Sans Thai` for Thai copy
- Timers / Counters / dB Meters: `.monospacedDigit()` (`SF Mono` / tabular numerals) so live counters never jitter horizontally
- Hierarchy:
  - Header title: `13pt` Semibold (`ink`)
  - Live Timer: `26pt` Medium `monospacedDigit` (`ink`)
  - Primary CTA: `13pt` Semibold
  - Meeting Row Title: `13pt` Medium, single-line truncate with `.truncationMode(.tail)`
  - Metadata / Hints: `11pt` Regular (`ink2`)

### Hard Anti-Slop Constraints
- **1 semantic accent hue** (Studio Crimson `#E5484D`/`#DC2626` strictly for Live REC / Stop); primary chrome stays monochrome.
- **0 gradients** on buttons, cards, backgrounds, or meters.
- **0 emoji in UI chrome** — use crisp `SF Symbols` (weight `.medium`) in SwiftUI and stroke SVGs in React.
- **0 nested card boxes** — separate sections with clean `1pt` hairlines and `12–16pt` whitespace, not boxes inside boxes.
- **0 inert controls** — every visible button, chip, and row must trigger a real action.
- **0 duplicate labels** for one intent.

---

## 4. Popover Geometry & Required States (`340pt` Width)

Popover width is locked at **`340pt`**, dynamic height **`380–520pt`** (scrollable recent list only if >4 items).

1. **Idle / Ready State**:
   - **Top Bar (`40pt`)**: Brand mark + `Along Meeting` title (left); Library badge (`AlongMeeting` / active repo name) + Pin toggle + Settings gear icon (right).
   - **Capture Section**:
     - Segmented Audio Source selector (`System + Mic` | `Mic` | `System`) inside `12px` track, `6px` active pill.
     - Single full-width primary CTA (`Start Recording` with `8px` radius, `ctaBg`/`ctaInk`, red `6px` REC dot prefix + `⌥⌘R` hint).
   - **Hairline Divider**
   - **Recent Meetings (`max 4 rows`)**: Compact editorial rows (`title`, `date · duration · status dot`). Clicking opens/focuses that meeting in Full Studio.
   - **Footer Bar (`38pt`)**: `Open Studio` (`⌘O`, left) + `Quit` (quiet tertiary text, right).

2. **Live Recording State**:
   - **Live Header**: Pulsing Crimson dot + `Recording` / `Paused` status label + active Source badge (`System + Mic`).
   - **Timer & Dual-Channel Meters**:
     - Centered/left-aligned `26pt` tabular timer (`00:12:45`) + chunk indicator (`Chunk 2`).
     - Two ultra-clean `4pt`-tall segmented horizontal level bars (`System` & `Mic`, monochrome ink fill, muted when mic is muted — zero rainbow/neon gradients).
   - **Transport Controls Row**:
     - `Mute Mic` / `Unmute` (`8px` secondary button) + `Pause` / `Resume` (`8px` secondary button) + `Stop` (`8px` Crimson button, clearly separated).
   - **Inline Quick Bookmark**:
     - Single-line text input (`Add timestamped note...`) + 3 compact tag chips (`Decision`, `Action`, `Note`, `6px` radius) + submit on `Return`.
   - **Footer Bar**: `Open Live Studio` (`⌘O`).

3. **Processing / Transcribing State**:
   - Shows inline status row under header (`Transcribing chunk 3/5...` or `Summarizing MOM...`) with `4pt` monochrome progress bar and quiet `Cancel` action.

4. **Loading / Connecting State**:
   - Calm centered skeleton/spinner (`Starting local engine...`) while `NodeSidecarManager` completes startup handshake (<1s).

5. **Empty State**:
   - Keeps the full Capture Section immediately usable at the top; below the hairline shows quiet 1-line guidance (`No meetings yet — press Start Recording above to capture System + Mic audio.`).

6. **Error / Permission Gate State**:
   - Inline actionable checklist card (no modal lockouts):
     - Microphone permission status + `Grant` / `Open Settings`
     - Screen & System Audio Recording status + `Grant` / `Open Settings`
     - Offline Whisper model optional download status (`Download 574 MB` with live `%` progress bar & Cancel) or `Using Gemini API` badge.
   - Sidecar failure shows inline `Retry Engine` action with concise error detail.

---

## 5. Image-First Visual Targets

| Target | Path | Pixel Dimensions / Context | Status |
| :--- | :--- | :--- | :--- |
| Popover Idle (Dark + Light) | `docs/ux/targets/macos-popover-idle.png` | `1248 × 832 px` (straight-on Dark + Light side-by-side, `340pt` Popover proportion) | Generated — Pending User Approval |
| Popover Live Recording (Dark + Light) | `docs/ux/targets/macos-popover-recording.png` | `1248 × 832 px` (straight-on Dark + Light side-by-side, `340pt` Popover proportion) | Generated — Pending User Approval |

---

## 6. Hard Finish Gate Checklist (Phase 5)

- [ ] `count-finish.mjs --radius 6,8,12,14,999` passes with **0 failures** on all changed `apps/meeting-studio` files.
- [ ] All 6 Popover states (`Idle`, `Live Recording`, `Processing`, `Loading`, `Empty`, `Error/Permissions`) verified in both Dark and Light macOS appearance.
- [ ] Real screenshots captured of SwiftUI Popover + Full Studio `WKWebView` and reviewed by a **separate read-only critic subagent** (up to 3 fix rounds, never self-graded).
