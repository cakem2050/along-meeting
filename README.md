<div align="center">
  <img src="docs/images/hero-banner.png" alt="Along Meeting — macOS Menu Bar App & Antigravity Plugin" width="100%" />

  <br />
  <br />

  <img src="assets/logo.svg" alt="Along Meeting Logo" width="84" height="84" />

  <h1>Along Meeting</h1>

  <p><strong>Standalone macOS Menu Bar App &amp; Antigravity Plugin สำหรับอัดเสียง ถอดความ และสรุปการประชุมอัตโนมัติ</strong></p>

  <p>
    อัดเสียงประชุมครบทั้ง 2 ฝั่ง (<strong>System Audio + Microphone</strong>) โดยไม่ต้องลง Virtual Audio Driver<br />
    จดโน้ตปักหมุดระหว่างคุย ดูสรุปสด (Live Mode) แล้วส่งออกเป็นรายงาน <strong>MOM</strong>, <strong>Transcript PDF</strong> และ <strong>Executive A4 PDF</strong> ภาษาไทย<br />
    <strong>ใช้งานได้ 2 รูปแบบ: แอป macOS Menu Bar อิสระ (ไม่ต้องมี Antigravity) หรือติดตั้งเป็น Antigravity Plugin (macOS &amp; Windows)</strong>
  </p>

  <p>
    <a href="#standalone-macos-menu-bar-app">Standalone macOS App</a> ·
    <a href="#คู่มือการติดตั้ง-installation--setup">เริ่มติดตั้ง</a> ·
    <a href="#คู่มือการใช้งานทีละขั้น-step-by-step-user-guide">คู่มือการใช้งาน</a> ·
    <a href="#เปรียบเทียบ-3-โหมดถอดเสียง-selectable-stt-engines">เทียบ 3 โหมดถอดเสียง</a> ·
    <a href="#แก้ไขปัญหาที่พบบ่อย-troubleshooting-faq">แก้ไขปัญหา</a>
  </p>
</div>

### เริ่มใช้งานด่วน (เลือกได้ 2 รูปแบบ)

**รูปแบบที่ 1 — Standalone macOS Menu Bar App (Apple Silicon M1–M4 + Intel · 1 คำสั่งติดตั้งลง Applications ทันที):**

```bash
curl -fsSL https://raw.githubusercontent.com/cakem2050/along-meeting/main/scripts/install-macos.sh | bash
```

*(หรือโหลดไฟล์ `Along-Meeting-*-universal.dmg` จาก [GitHub Releases](https://github.com/cakem2050/along-meeting/releases) หรือบิ้วเองในเครื่องด้วย `npm run build:macos:universal`)*

**รูปแบบที่ 2 — Antigravity Plugin (macOS & Windows · 1 คำสั่งจบ):**

```bash
agy plugin install https://github.com/cakem2050/along-meeting
```

> ยังไม่มี `agy` CLI? ดูคำสั่งติดตั้ง `agy` แบบ 1 คลิก และวิธีติดตั้งแบบ Manual ได้ที่ [คู่มือการติดตั้ง (Installation & Setup)](#คู่มือการติดตั้ง-installation--setup)

---

## สารบัญ (Table of Contents)

1. [Standalone macOS Menu Bar App](#standalone-macos-menu-bar-app)
2. [ความสามารถหลักและเปรียบเทียบ 3 โหมดถอดเสียง](#ความสามารถหลักและเปรียบเทียบ-3-โหมดถอดเสียง)
3. [ภาพรวมขั้นตอนการใช้งาน (Workflow)](#ภาพรวมขั้นตอนการใช้งาน-workflow)
4. [ข้อกำหนดของระบบ (Prerequisites)](#ข้อกำหนดของระบบ-prerequisites)
5. [คู่มือการติดตั้ง (Installation & Setup)](#คู่มือการติดตั้ง-installation--setup)
6. [คู่มือการใช้งานทีละขั้น (Step-by-Step User Guide)](#คู่มือการใช้งานทีละขั้น-step-by-step-user-guide)
   - [ขั้นที่ 1: เปิดแอป เลือกโปรเจกต์/คลัง และเริ่มอัดหรือนำเข้าไฟล์เสียง](#ขั้นที่-1-เปิดแอป-เลือกโปรเจกต์คลัง-และเริ่มอัดหรือนำเข้าไฟล์เสียง)
   - [ขั้นที่ 2: ควบคุมระหว่างอัดเสียงสด, สรุปสด (Live Mode) & จดโน้ตปักหมุด](#ขั้นที่-2-ควบคุมระหว่างอัดเสียงสด-สรุปสด-live-mode--จดโน้ตปักหมุด)
   - [ขั้นที่ 3: กด "วิเคราะห์และสรุป" ผ่าน `agy` CLI และเปิดดู Log ความคืบหน้า](#ขั้นที่-3-กด-วิเคราะห์และสรุป-ผ่าน-agy-cli-และเปิดดู-log-ความคืบหน้า)
   - [ขั้นที่ 4: อ่านสรุปประชุม เช็ก Action Items และส่งออก Executive A4 PDF](#ขั้นที่-4-อ่านสรุปประชุม-เช็ก-action-items-และส่งออก-executive-a4-pdf)
   - [ขั้นที่ 5: ตรวจทานบทสนทนา, ส่งออก Transcript PDF, จัดการผู้พูด และอัดเพิ่มหลายรอบ](#ขั้นที่-5-ตรวจทานบทสนทนา-ส่งออก-transcript-pdf-จัดการผู้พูด-และอัดเพิ่มหลายรอบ)
   - [ขั้นที่ 6: ตั้งค่าแอป, สิทธิ์ macOS, โหมดสรุปสด, ดาวน์โหลด Whisper และ Keychain](#ขั้นที่-6-ตั้งค่าแอป-สิทธิ์-macos-โหมดสรุปสด-ดาวน์โหลด-whisper-และ-keychain)
   - [การส่งต่องานปลายน้ำ (PRD / PM Workspace / ClickUp / Google Sheet)](#การส่งต่องานปลายน้ำ-prd--pm-workspace--clickup--google-sheet)
   - [การลบไฟล์เสียงดิบเพื่อคืนพื้นที่ดิสก์](#การลบไฟล์เสียงดิบเพื่อคืนพื้นที่ดิสก์)
7. [คู่มือการตั้งค่าทั้งหมด (Settings Reference)](#คู่มือการตั้งค่าทั้งหมด-settings-reference)
8. [แก้ไขปัญหาที่พบบ่อย (Troubleshooting FAQ)](#แก้ไขปัญหาที่พบบ่อย-troubleshooting-faq)
9. [ข้อจำกัดและข้อควรทราบ (Limitations & Known Constraints)](#ข้อจำกัดและข้อควรทราบ-limitations--known-constraints)
10. [คำสั่งสำหรับนักพัฒนาและ Maintainer](#คำสั่งสำหรับนักพัฒนาและ-maintainer)

---

## Standalone macOS Menu Bar App

นอกจากโหมด Plugin บน Antigravity แล้ว **Along Meeting** ยังสามารถบิ้วเป็น **Native macOS Menu Bar App** (`Along Meeting.app` / `.dmg`) ที่ฝังอยู่บนแถบด้านบนของ MacBook ตลอดวัน (Idle RAM ~35–50 MB) โดยแชร์โค้ดแกนกลาง (`MeetingService`, React Studio UI, Thai PDF Engine, `meeting-audio-capture`, `whisper-cli`) ร่วมกัน 100%:

![Along Meeting Standalone macOS Menu Bar App — Idle, Live Recording และ Auto Light Mode](docs/images/macos-menubar.png)

- **Native SwiftUI Menu Bar Popover (`NSPanel`):** กดไอคอนบนแถบด้านบนของ MacBook เพื่อเริ่มอัดทันที (`⌥⌘R`), ดูเวลาและระดับเสียง Dual-Channel (`System` + `Mic`), กด `Mute Mic` / `Pause` / `Stop`, จด **Quick Bookmark** (`Decision` / `Action` / `Note`), และเปิดประวัติการประชุมล่าสุดได้ทันที — **เด้งลอยเหนือหน้าจอ Zoom / Google Meet / Teams แบบ Fullscreen ได้โดยไม่เปลี่ยน Space**
- **Auto Light/Dark + Native macOS Vibrancy:** ปรับสีพื้นผิวอัตโนมัติตาม System Appearance ของ macOS (Warm Neutral Obsidian `#111113` ใน Dark Mode และ Editorial Paper `#FAF9F7` ใน Light Mode)
- **Pop-out Full Studio (`⌘O`):** กดเปิดหน้าต่างเต็มจอ (`WKWebView` + Local Loopback HTTP/SSE Server พร้อม `X-Along-Token` แบบสุ่มต่อรอบการรัน) เพื่ออ่าน Transcript, จัดกลุ่มประชุม, แก้ MOM และส่งออก PDF ภาษาไทย
- **Central Library + Project Switcher:** กดอัดได้ทันทีลงคลังกลาง `~/Documents/AlongMeeting` โดยไม่ต้องเลือกโปรเจกต์ก่อน และยังสลับหรือปักหมุดโฟลเดอร์โปรเจกต์โค้ด (`docs/meetings/`) ได้เหมือนตัว Plugin ทุกประการ
- **macOS Keychain & On-Demand Offline Whisper:** จัดเก็บ `GEMINI_API_KEY` อย่างปลอดภัยใน **macOS Keychain** (ไม่เขียนลงไฟล์ JSON) และรองรับปุ่มดาวน์โหลดโมเดล `ggml-large-v3-turbo-q5_0.bin` (~574 MB) ภายในหน้า Settings เพื่อใช้งานออฟไลน์ 100% ได้ทันที (และตรวจจับ `agy` CLI ให้อัตโนมัติหากมีติดตั้งไว้ในเครื่อง)

---

## ความสามารถหลักและเปรียบเทียบ 3 โหมดถอดเสียง

- **Dual-Channel Capture (macOS & Windows):** บันทึก **System Audio** + **Microphone** พร้อมกันโดยไม่ต้องลง Virtual Audio Driver (macOS ใช้ `ScreenCaptureKit` + `AVAudioEngine` ไม่ต้องลง BlackHole; Windows 10/11 ใช้ **WASAPI Loopback** ในตัว ไม่ต้องลง VB-Cable) รองรับ Pause / Resume / ปิด-เปิดไมค์ชั่วคราว (Mute Mic), แถบควบคุมบน macOS Menu Bar / Windows System Tray, แบ่งไฟล์เสียงแบบ Crash-safe WAV Chunks และอัดเพิ่มเติมหลายรอบ (Multi-round) ในห้องประชุมเดิมได้
- **Live Incremental Mode (สรุปสดระหว่างอัด):** เปิดสวิตช์ **"สรุปสดระหว่างอัด"** เพื่อถอดเสียงและสร้างร่างสรุป (Live Draft) อัปเดตทีละ Chunk ระหว่างประชุม พร้อมปรับระดับความเร็ว (`เร็ว` / `สมดุล` / `ประหยัดโควต้า` / `กำหนดเอง`) และสั่ง **Final Polish + สร้าง PDF อัตโนมัติ** ทันทีหลังกดหยุดอัด
- **Meeting Groups, Pin & Bulk Organize:** จัดหมวดหมู่การประชุมด้วยกลุ่มสี (เช่น `Sprint & Planning`, `ลูกค้า GIS`), ปักหมุดประชุมสำคัญไว้ด้านบน, ค้นหาด้วยชื่อ/กลุ่ม/วันที่ และเลือกจัดกลุ่มหลายรายการพร้อมกัน
- **Audio File Import:** ลากวางหรือนำเข้าไฟล์เสียง `.m4a`, `.mp3`, `.wav`, `.ogg`, `.webm`, `.flac`, `.aac`, `.caf` เข้า `docs/meetings/<meeting-id>/audio/`
- **รันวิเคราะห์และสรุปแบบไร้แชท (Zero-Chat via `agy` CLI):** ในโหมด Antigravity กดปุ่ม **"วิเคราะห์และสรุป"** จากแถบซ้าย (Global View) หรือ Side Pane ได้ในคลิกเดียวโดยไม่ต้องเปิดแชท พร้อมแผง **"ดู Log"** แบบเรียลไทม์และปุ่มยกเลิกงานที่หยุดโปรเซสได้จริง
- **Multi-Template MOM, Executive A4 PDF & Transcript PDF:** รองรับ 4 รูปแบบสรุป (`General MOM`, `Client Discovery`, `Standup / Sprint`, `Tech Review`), สร้างรายงาน **Executive A4 PDF** (`report.pdf` แบบเฉพาะสรุป หรือสรุป + บทสนทนา) และ **Transcript PDF** (`transcript.pdf`) แบบ **Built-in ไร้เบราว์เซอร์ 100%** พร้อมฟอนต์ภาษาไทย `IBM Plex Sans Thai` และ `Intl.Segmenter('th')` ตัดคำไทยอัตโนมัติ
- **Soft Downstream Integration:** ใช้งานแบบ Standalone ได้ 100% (`transcript.md`, `summary.md`, `report.pdf`, `transcript.pdf`) และส่งต่อ Action Items / Requirements ไปยัง `prd-requirement`, PM Workspace, ClickUp หรือ Google Sheets แบบมี Preview ยืนยันก่อนบันทึกจริงได้เมื่อใช้งานบน Antigravity

### เปรียบเทียบ 3 โหมดถอดเสียง (Selectable STT Engines)

| โหมดประมวลผล | จุดเด่น | ขั้นตอนการทำงาน | เหมาะกับใคร / สถานการณ์ไหน | สิ่งที่ต้องตั้งค่า |
| :--- | :--- | :--- | :--- | :--- |
| **Offline Whisper (`whisper.cpp`)** *(ค่าเริ่มต้นบน Standalone App)* | ประมวลผลบนเครื่อง **100%** ไม่ส่งไฟล์เสียงออกนอกเครื่อง แยกแชนแนลไมค์ (`Me`) กับเสียงระบบ (`Participant`) อัตโนมัติ | 2 ขั้น (ถอดเสียงออฟไลน์ → สรุปด้วย Gemini / `agy`) หรือใช้ร่วมกับ Live Mode | ประชุมที่ติด **NDA / ข้อมูลลับสูง** หรือใช้งานออฟไลน์บน Standalone macOS App | กดปุ่ม **"ดาวน์โหลดโมเดล"** ใน Settings (หรือรัน `npm run setup`) เพื่อโหลดโมเดล ~574 MB ครั้งเดียว |
| **Gemini API** *(BYOK)* | ใช้ API Key ของคุณเอง (ค่าเริ่มต้น `gemini-2.5-flash`) รองรับทั้งถอดเสียง, Live Summary และ Final MOM Polish | **1 คลิกจบ** หรือสรุปสดระหว่างอัด | ผู้ใช้ Standalone macOS App ที่ต้องการความเร็วสูงและครบจบใน Key เดียว | ใส่ `GEMINI_API_KEY` ใน Settings *(เก็บใน macOS Keychain บน Standalone App)* |
| **Antigravity Native** *(ค่าเริ่มต้นบน Antigravity Plugin)* | แม่นยำภาษาไทยปนศัพท์เทคนิคอังกฤษสูงสุด ใช้บัญชี Antigravity ตรง ไม่ต้องใช้ API Key | **1 คลิกจบ** (ฟังเสียง → ถอดเสียง → สรุป MOM → สร้าง PDF) | ผู้ใช้ Antigravity Plugin (และ Standalone App ที่มี `agy` CLI ในเครื่อง) | ติดตั้ง & ล็อกอิน `agy` CLI ครั้งเดียว (1 คลิกจากในแอป) |

---

## ภาพรวมขั้นตอนการใช้งาน (Workflow)

![ภาพรวมขั้นตอนการใช้งาน Along Meeting 5 ขั้นตอน](docs/images/workflow.png)

1. **Capture:** เปิดจาก **macOS Menu Bar Popover** (Standalone App) หรือแถบซ้าย/Side Pane ของ Antigravity แล้วอัดเสียงสดครบ 2 ฝั่ง (`System + Mic`) หรือนำเข้าไฟล์เสียงที่มีอยู่
2. **Bookmarks:** จดโน้ต มติ หรือประเด็นสำคัญระหว่างคุยพร้อมผูกเวลา `[MM:SS]` อัตโนมัติ
3. **Transcribe:** ถอดเสียงและวิเคราะห์แบบ **Offline Whisper**, **Gemini API**, **Antigravity Native (`agy` CLI)** หรือเปิด **Live Mode** ให้ถอดและสรุปสดระหว่างประชุม
4. **MOM Summary:** รับเอกสารสรุปการประชุม, บทสนทนาเต็ม (Transcript) ที่แก้ชื่อผู้พูดได้ และรายการ Action Items ที่เช็กสถานะและกระโดดข้ามเวลาได้ทันที
5. **PDF & Handoff:** ส่งออกรายงาน **Executive A4 PDF** (`report.pdf`), **Transcript PDF** (`transcript.pdf`) และส่งต่องานไปยัง PRD, PM Workspace, ClickUp หรือ Google Sheet (หากติดตั้งไว้)

---

## ข้อกำหนดของระบบ (Prerequisites)

| ส่วนประกอบ | Standalone macOS App | Antigravity Plugin (macOS / Windows) |
| :--- | :--- | :--- |
| **ระบบปฏิบัติการ** | **macOS 13.0+** (`arm64` & `x86_64`) | **macOS 13.0+** และ **Windows 10/11** (`x64` / `arm64`) *(Linux รองรับนำเข้าไฟล์เสียง)* |
| **Node.js** | **ฝังมาใน `.app` แล้ว** *(ไม่ต้องลง Node เอง)* | `>= 20.0.0` (Node built-in ล้วน ไม่ต้อง `npm install` ที่ root) |
| **ตัวอัดเสียง Dual-Channel** | **ฝังมาใน `.app/Contents/Helpers/` แล้ว** | แนบ Prebuilt Binary ทั้ง macOS Universal และ Windows `.exe` *(ไม่ต้องลง BlackHole / VB-Cable)* |
| **Offline Whisper (`whisper.cpp`)** | ฝัง `whisper-cli` Universal แล้ว + โหลดโมเดล (~574 MB) จากปุ่มใน Settings | macOS ฝัง `whisper-cli` Universal แล้ว / Windows โหลดอัตโนมัติเมื่อรัน `npm run setup` |
| **ส่งออก PDF (ไทย/อังกฤษ)** | **Built-in ในตัว 100%** (`pdfmake` + `IBM Plex Sans Thai`, ไม่ต้องมีเบราว์เซอร์) | **Built-in ในตัว 100%** (ไม่ต้องมี Chrome/Edge) |
| **Antigravity & `agy` CLI** | ไม่จำเป็น *(ตรวจจับให้อัตโนมัติหากมีติดตั้งไว้)* | จำเป็นสำหรับโหมด Plugin และปุ่มวิเคราะห์ไร้แชท |

---

## คู่มือการติดตั้ง (Installation & Setup)

### เส้นทาง A: ติดตั้งหรือบิ้ว Standalone macOS Menu Bar App (`.app` / Universal `.dmg`)

#### วิธีที่ 1: ติดตั้งด่วน 1 คำสั่งสำหรับเครื่องทั่วไป (Apple Silicon & Intel — ไม่ติด Gatekeeper)

```bash
curl -fsSL https://raw.githubusercontent.com/cakem2050/along-meeting/main/scripts/install-macos.sh | bash
```

*(สคริปต์จะดาวน์โหลด Universal `.dmg` ล่าสุดจาก GitHub Releases, คัดลอก `Along Meeting.app` ไปที่ `/Applications`, ล้าง `com.apple.quarantine` และเปิดแอปบน Menu Bar ให้ทันที)*

#### วิธีที่ 2: บิ้ว Universal `.dmg` เองจากเครื่องเพื่อส่งให้ทีม (`M1–M4 + Intel` ในไฟล์เดียว)

*(ต้องมี `xcode-select --install` และ Node.js `>= 20` เฉพาะบนเครื่องที่บิ้ว — เครื่องปลายทางที่รับ `.dmg` ไม่ต้องลง Node หรือ Xcode)*

```bash
git clone https://github.com/cakem2050/along-meeting.git
cd along-meeting
npm run build
npm run build:macos:universal
```

- สคริปต์จะดึง Node.js binary ทางการทั้ง `arm64` และ `x64` มารวมเป็น **Universal 2 `.dmg`** (`dist/macos/Along-Meeting-<version>-universal.dmg`) พร้อมแนบไฟล์ `README-INSTALL.txt` วิธีปลดล็อก Gatekeeper 1 บรรทัดให้เพื่อนร่วมทีม
- เมื่อเปิดแอปครั้งแรก กดอนุญาตสิทธิ์ **Microphone** และ **Screen & System Audio Recording** จาก Popover (หากเปิดครั้งแรกให้ Quit & Reopen แอป 1 ครั้ง) แล้วตั้งค่า **Gemini API Key** (เก็บลง macOS Keychain) และ/หรือกด **"ดาวน์โหลดโมเดล"** Offline Whisper (~574 MB) ใน Settings ได้ทันที

*(หากต้องการบิ้วเฉพาะสถาปัตยกรรมของเครื่องปัจจุบันอย่างรวดเร็วใช้ `npm run build:macos:dmg` หรือสำหรับเซ็นด้วย Apple Developer ID + Notarization ดูคำสั่งในหัวข้อ [คำสั่งสำหรับนักพัฒนาและ Maintainer](#คำสั่งสำหรับนักพัฒนาและ-maintainer))*

---

### เส้นทาง B: ติดตั้งเป็น Antigravity Plugin (macOS & Windows)

#### 1. ติดตั้งผ่าน `agy` CLI (แนะนำ — 1 คำสั่งจบ)

```bash
agy plugin install https://github.com/cakem2050/along-meeting
```

> **ยังไม่มี `agy` CLI บนเครื่อง?** รันคำสั่งติดตั้งด้านล่าง 1 ครั้งก่อน:
> - **macOS / Linux:** `curl -fsSL https://antigravity.google/cli/install.sh | bash`
> - **Windows (PowerShell):** `irm https://antigravity.google/cli/install.ps1 | iex`

เมื่อติดตั้งเสร็จ รีสตาร์ทหรือรีโหลด Antigravity จะเห็น **Along Meeting** ปรากฏในแถบด้านซ้าย (Global View) และเมนู Side Pane (`+`) ทันที

**อัปเดต / ถอนการติดตั้ง:**
```bash
agy plugin install https://github.com/cakem2050/along-meeting   # อัปเดตเป็นเวอร์ชันล่าสุด
agy plugin uninstall along-meeting                              # ถอนการติดตั้ง
```

<details>
<summary><strong>วิธีทางเลือก: ติดตั้ง Plugin แบบ Manual (Git Clone + Symlink / Junction)</strong></summary>

<br />

**macOS / Linux:**
```bash
git clone https://github.com/cakem2050/along-meeting.git && mkdir -p ~/.gemini/config/plugins && ln -s "$(pwd)/along-meeting" ~/.gemini/config/plugins/along-meeting
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/cakem2050/along-meeting.git; New-Item -ItemType Directory -Force "$HOME\.gemini\config\plugins" | Out-Null; New-Item -ItemType Junction -Path "$HOME\.gemini\config\plugins\along-meeting" -Target "$PWD\along-meeting"
```

</details>

#### 2. ล็อกอิน `agy` CLI & อนุญาตสิทธิ์ macOS (โหมด Plugin)
- รัน `agy login` ใน Terminal 1 ครั้ง (หรือกดปุ่ม **"ติดตั้ง & ล็อกอิน agy"** จากในแอป) เพื่อรันวิเคราะห์และสรุปแบบไร้แชท
- บน macOS กด **"ขอสิทธิ์"** ในแอปเพื่ออนุญาต **Microphone** และ **Screen & System Audio Recording** แล้ว Quit & Reopen Antigravity 1 ครั้ง
- *(ทางเลือก)* สำหรับโหมด Offline Whisper สามารถกด **"ดาวน์โหลดโมเดล"** ใน Settings หรือรัน `cd ~/.gemini/config/plugins/along-meeting && npm run setup`

---

## คู่มือการใช้งานทีละขั้น (Step-by-Step User Guide)

*(หน้าจอ Full Studio ด้านล่างเหมือนกันทุกประการทั้งเมื่อเปิดจาก **Standalone macOS App (`⌘O`)** และเมื่อเปิดใน **Antigravity**)*

### ขั้นที่ 1: เปิดแอป เลือกโปรเจกต์/คลัง และเริ่มอัดหรือนำเข้าไฟล์เสียง

![หน้าเริ่มอัดเสียงและนำเข้าไฟล์เสียง](docs/images/01-capture.png)

1. **เลือกคลังเก็บหรือโฟลเดอร์โปรเจกต์ (Project Switcher):** คลิกปุ่มชื่อโฟลเดอร์มุมขวาบนเพื่อสลับระหว่างคลังกลาง (`AlongMeeting`) กับโฟลเดอร์โปรเจกต์โค้ดต่างๆ หรือปักหมุดโฟลเดอร์ที่ใช้บ่อย เอกสารทั้งหมดจะเก็บไว้ใน `<projectPath>/docs/meetings/`
2. **ตั้งชื่อและคุณสมบัติการประชุม:** พิมพ์ชื่อหัวข้อ เลือกแหล่งเสียง (`System + Mic`, `Mic`, `System`), เปิด **"เริ่มแบบปิดไมค์ไว้ก่อน"**, เปิดสวิตช์ **"สรุปสดระหว่างอัด" (Live Mode)**, เลือก **Template สรุปประชุม**, ภาษาหลัก (`ไทย + EN`) และกลุ่มการประชุม
3. **เริ่มอัดเสียงสด:** กดปุ่ม **`● อัดเสียงประชุม`** เพื่อเริ่มจับเสียง Dual-Channel ลงเครื่องแบบ Crash-safe *(บน Standalone App กดเริ่มจาก Menu Bar Popover ด้วย `⌥⌘R` ได้เลย)*
4. **นำเข้าไฟล์เสียงที่มีอยู่แล้ว:** ลากไฟล์เสียง (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.webm`, `.flac`, `.aac`) มาวางในกรอบ หรือกด **`เลือกไฟล์`** / **`Path`** เพื่อนำเข้าไฟล์จากเครื่อง

---

### ขั้นที่ 2: ควบคุมระหว่างอัดเสียงสด, สรุปสด (Live Mode) & จดโน้ตปักหมุด

ระหว่างอัดเสียงสด คุณสามารถคุมไมโครโฟน ดูมิเตอร์เสียง จดประเด็นปักหมุด และติดตามร่างสรุปสดได้ทันที (แถบซ้ายยังแสดงการประชุมจัดแยกตาม **กลุ่มสี** ให้สลับดูได้ง่าย)

![หน้ากำลังอัดเสียงสดและจดโน้ตปักหมุด](docs/images/02-recording.png)

1. **แถบสถานะและมิเตอร์เสียง Dual-Channel:** แสดงเวลาอัดสด คลื่นเสียง และระดับความดังแยกช่อง `Mic (dB)` กับ `Sys (dB)` ให้มั่นใจว่าเสียงเข้าครบทั้ง 2 ฝั่ง
2. **ปิด/เปิดไมค์ชั่วคราว (`ปิดไมค์`):** กดปิดไมค์ได้ทันทีโดยไม่หยุดอัดเสียงระบบ (และคุมจาก **macOS Menu Bar** หรือ **Windows System Tray** ได้แม้พับหน้าต่างแอปลง)
3. **พัก / หยุดอัด (`พัก` / `หยุด`):** กด **`พัก`** เพื่อหยุดชั่วคราวและ **`อัดต่อ`** ได้ หรือกด **`หยุด`** เมื่อจบประชุมเพื่อบันทึกไฟล์เสียง (หากเปิด Live Mode ระบบจะรัน Final Polish และสร้าง PDF ให้อัตโนมัติ)
4. **จดโน้ตปักหมุด (Live Bookmarks):** พิมพ์ประเด็นสำคัญ เลือกแท็ก (`โน้ต`, `มติ`, `งานต่อ`, `Requirement`, `คำถาม`) แล้วกด `Enter` ระบบจะผูกเวลา `[MM:SS]` อัตโนมัติและนำไปไฮไลต์ในเอกสารสรุป

---

### ขั้นที่ 3: กด "วิเคราะห์และสรุป" ผ่าน `agy` CLI และเปิดดู Log ความคืบหน้า

เมื่อหยุดอัดหรือนำเข้าไฟล์เสียงแล้ว กดปุ่ม **"วิเคราะห์และสรุป"** เพียง 1 คลิก ระบบจะประมวลผลในเบื้องหลังพร้อมรายงานความคืบหน้าทีละขั้น (รองรับทั้ง `agy` CLI, Offline Whisper และ Gemini API)

![หน้าวิเคราะห์ผ่าน agy CLI พร้อมแผงดู Log ความคืบหน้า](docs/images/03-analyzing-log.png)

1. **แถบสถานะการทำงานสด:** แสดงขั้นตอนที่กำลังประมวลผลแบบเรียลไทม์ (เช่น กำลังฟังไฟล์เสียง Chunk #2, กำลังบันทึกบทสนทนา, กำลังสร้าง PDF)
2. **ปุ่มเปิด/ปิด Log และปุ่มยกเลิก (`ซ่อน Log` / `ยกเลิก`):** แผง Log พับเก็บเป็นค่าเริ่มต้นเพื่อให้หน้าจอสะอาดตา กดเปิดดูรายละเอียดหรือกด **`ยกเลิก`** เพื่อหยุดโปรเซสได้ทันที
3. **Step Timeline ความคืบหน้า:** แสดงประวัติแต่ละขั้นพร้อมเวลา `[HH:MM:SS]`, จุดสีแยกระดับ (`info` / `step` / `warn` / `error`) และชื่อไฟล์ที่กำลังประมวลผล
4. **ปุ่มคัดลอก Log (`คัดลอก Log`):** คัดลอกประวัติการทำงานทั้งหมดเพื่อใช้ส่งต่อหรือตรวจสอบปัญหาในคลิกเดียว

---

### ขั้นที่ 4: อ่านสรุปประชุม เช็ก Action Items และส่งออก Executive A4 PDF

เมื่อวิเคราะห์เสร็จ หน้าจอจะแสดงเอกสารสรุปประชุมพร้อมแถบส่งออก PDF และรายการ Action Items ที่เช็กสถานะได้ทันที

![หน้าเอกสารสรุปประชุม แถบ PDF และ Action Items](docs/images/04-summary-pdf.png)

1. **เครื่องเล่นเสียงต่อเนื่อง & ปุ่มอัดเสียงเพิ่ม:** เล่นไฟล์เสียงข้ามทุก Chunk ต่อเนื่องในแอป (ปรับความเร็ว `1x–2x` และข้ามหน้า/หลัง `15 วินาที`) พร้อมปุ่ม **`อัดเสียงเพิ่ม`** เพื่ออัดต่อในห้องประชุมเดิม
2. **แถบเครื่องมือเอกสารสรุป:** แสดง Template และเอนจินที่ใช้ กด **`คัดลอก`** Markdown ทั้งหมด หรือกด **`วิเคราะห์ / สรุปใหม่`** เพื่อเปลี่ยน Template, สลับโหมดประมวลผล หรือเลือก **"ไม่รวมเสียงไมค์"**
3. **แถบรายงาน PDF (`report.pdf`):** เลือกขอบเขต **`เฉพาะสรุป`** หรือ **`สรุป + บทสนทนา`** แล้วกด **`ส่งออก PDF`** เพื่อสร้างรายงาน Executive A4 PDF แบบ Built-in ออฟไลน์ทันที (พร้อมปุ่ม **`เปิด PDF`** และ **`แสดงใน Finder`** / Explorer เมื่อสร้างเสร็จ)
4. **รายการ Action Items แบบเช็กสถานะได้:** แสดงชื่องาน ระดับความสำคัญ (`High` / `Normal`) ผู้รับผิดชอบ และกำหนดส่ง พร้อมปุ่ม **`คัดลอกรายการ`** — และคลิกป้ายเวลา (เช่น `01:30`) ใน Key Decisions เพื่อกระโดดไปยังคำพูดนั้นในแท็บบทสนทนาได้ทันที

---

### ขั้นที่ 5: ตรวจทานบทสนทนา, ส่งออก Transcript PDF, จัดการผู้พูด และอัดเพิ่มหลายรอบ

สลับไปยังแท็บ **`บทสนทนา`** เพื่ออ่านคำพูดทั้งหมดพร้อมเวลา กรองตามผู้พูด และส่งออกเอกสารบทสนทนาฉบับเต็มแยกต่างหาก

![แท็บบทสนทนา ส่งออก Transcript PDF กรองผู้พูด และค้นหาคำพูด](docs/images/05-transcript.png)

1. **แถบรายงาน PDF บทสนทนา (`transcript.pdf`):** กด **`คัดลอก`** บทสนทนาทั้งหมด หรือกด **`ส่งออก PDF`** เพื่อสร้างไฟล์ **`transcript.pdf`** ขนาด A4 แยกต่างหากได้ทันทีแม้ยังไม่ได้สรุปประชุม
2. **กรองผู้พูด จัดการชื่อ และค้นหาคำพูด:** คลิกชิปชื่อผู้พูดเพื่อกรองดูเฉพาะบางคน, กด **`จัดการชื่อ`** เพื่อเปลี่ยนชื่อจริง/ตำแหน่ง (เช่น `Me` → `Bank (Tech Lead)` ซึ่งจะอัปเดตทั้งในบทสนทนาและ PDF อัตโนมัติ) หรือพิมพ์คำค้นในช่อง **`ค้นหาคำพูด...`**
3. **ไทม์ไลน์บทสนทนา:** แสดงคำพูดเรียงตามเวลาพร้อมแถบแบ่ง **`รอบที่ 1` / `รอบที่ 2`** เมื่อมีการอัดหรือนำเข้าไฟล์เสียงเพิ่มหลายรอบ (Multi-Round) ในห้องประชุมเดิม

---

### ขั้นที่ 6: ตั้งค่าแอปแบบ 2-Pane (สิทธิ์เสียง, เอนจิน AI, สรุปสด & แบรนด์ PDF)

คลิกไอคอนฟันเฟืองมุมขวาบนเพื่อเปิดหน้า **ตั้งค่า** แบบ 2 คอลัมน์ (แยกหมวดชัดเจนและยุบเป็นแถบแท็บด้านบนอัตโนมัติบน Antigravity Side Pane)

![หน้าตั้งค่า Along Meeting](docs/images/06-settings.png)

1. **แถบหมวดการตั้งค่า 4 หมวด:** สลับดูได้ทันทีระหว่าง **`เสียงและสิทธิ์`** (สิทธิ์ macOS/Windows Audio, ปุ่ม Reset TCC & ขนาดช่วง Chunk), **`AI & ถอดเสียง`**, **`สรุปสด (Live)`** (Preset ความเร็ว + สวิตช์ Auto Final Polish) และ **`รายงาน PDF`** (ชื่อองค์กร โลโก้ ข้อความท้ายกระดาษพร้อม Mini Preview)
2. **โหมดถอดเสียงเริ่มต้น & โมเดล AI:** สลับระหว่าง `Antigravity Native`, `Offline Whisper` (พร้อมปุ่มดาวน์โหลดโมเดล ~574 MB ในคลิกเดียว) และ `Gemini API` (เก็บ API Key ลง **macOS Keychain** บน Standalone App) พร้อมเลือกโมเดล `Pro` / `Flash`
3. **สถานะเชื่อมต่อ `agy` CLI:** แสดงสถานะและ path ที่ตรวจพบอัตโนมัติ พร้อมปุ่ม **`ล็อกอิน`** (หรือ **`ติดตั้ง & ล็อกอิน`**) และ **`ตรวจสอบ`**
4. **ตั้งค่าขั้นสูง (Progressive Disclosure):** พับเก็บ Path ของไบนารี (`agy` / `whisper-cli` / โมเดล) และชื่อโมเดลกำหนดเองไว้เป็นค่าเริ่มต้น กดคลี่ออกเฉพาะเมื่อต้องการปรับแต่งละเอียด

---

### การส่งต่องานปลายน้ำ (PRD / PM Workspace / ClickUp / Google Sheet)

Along Meeting ทำงานได้สมบูรณ์แบบ Standalone แต่เมื่อใช้งานร่วมกับ Antigravity และติดตั้ง Plugin ปลายน้ำของทีมไว้ สามารถสั่งผ่านแชทได้ทันที (แสดง Preview ยืนยันก่อนบันทึกจริงเสมอ):
- *"นำสรุปประชุมล่าสุดใน `docs/meetings/` ไปร่าง PRD ด้วยสกิล `prd-requirement`"*
- *"ดึง Action Items จากสรุปประชุมล่าสุดมาแสดง Preview เพื่อสร้าง Task ใน PM Workspace / ClickUp"*
- *"สรุป Requirement จากประชุมล่าสุดเป็น Preview เตรียมลง Google Sheet"*

### การลบไฟล์เสียงดิบเพื่อคืนพื้นที่ดิสก์

ไฟล์เสียงดิบ (`.wav` / `.m4a`) ใน `docs/meetings/<id>/audio/` ถูกกันไม่ให้เข้า Git อัตโนมัติใน `.gitignore` เมื่อได้ `transcript.md`, `summary.md`, `report.pdf` และ `transcript.pdf` ครบแล้ว สามารถไปที่แท็บ **`ไฟล์เสียง`** แล้วกด **`ลบเฉพาะไฟล์เสียง`** เพื่อคืนพื้นที่ดิสก์โดยยังคงเอกสารสรุปและบทสนทนาไว้ครบถ้วน

---

## คู่มือการตั้งค่าทั้งหมด (Settings Reference)

- **Antigravity Plugin Mode:** เก็บค่าตั้งค่าที่ `~/.gemini/config/plugin-data/along-meeting/meeting-config.json` (สิทธิ์ไฟล์ `0600`)
- **Standalone macOS App Mode:** เก็บค่าตั้งค่าและโมเดลที่ `~/Library/Application Support/AlongMeeting/`, คลังประชุมเริ่มต้นที่ `~/Documents/AlongMeeting/`, และเก็บ `GEMINI_API_KEY` ใน **macOS Keychain (`com.along.meeting`)**

| การตั้งค่า / Env Var | ค่าเริ่มต้น | คำอธิบาย |
| :--- | :--- | :--- |
| **โหมดถอดเสียงเริ่มต้น** (`defaultEngine`) | `local_whisper` *(Standalone)* / `antigravity_native` *(Plugin)* | เลือกระหว่าง `antigravity_native`, `local_whisper`, `gemini_api` |
| **โหมดสรุปสดระหว่างอัด** (`liveModeEnabled`, `liveSpeedPreset`) | ปิด / `fast` | ปรับความถี่ Chunk (`fast` / `balanced` / `saver` / `custom`) และ Auto Final Polish + PDF |
| **Antigravity CLI (`agy`)** / `AGY_CLI_PATH` | Auto-Detect | ตรวจจับจาก `~/.local/bin/agy`, Homebrew, `PATH` อัตโนมัติ |
| **ขนาด Chunk** (`chunkSeconds`) | `300` วินาที (5 นาที) | แบ่งไฟล์เสียงเป็นช่วงๆ เพื่อกันไฟล์เสียระหว่างประชุมยาว |
| **Whisper CLI & Model** / `WHISPER_CLI_PATH`, `WHISPER_MODEL_PATH` | Auto-Detect | ใช้สำหรับโหมด Local Offline (`ggml-large-v3-turbo-q5_0.bin`) โหลดผ่านปุ่มใน Settings ได้ |
| **Gemini API Key** / `GEMINI_API_KEY` | ว่าง *(Keychain บน Standalone)* | ใช้สำหรับโหมด Gemini API (ถอดเสียง + สรุป MOM) |
| **รายงาน PDF Branding** (`pdfOrgName`, `pdfLogoPath`, `pdfFooterText`) | ว่าง / Built-in PDF Engine | ชื่อองค์กร, โลโก้ (`.png/.jpg/.svg` ≤ 2 MB), ข้อความท้ายกระดาษ |

---

## แก้ไขปัญหาที่พบบ่อย (Troubleshooting FAQ)

| อาการที่พบ | สาเหตุที่เป็นไปได้ | วิธีแก้ไข |
| :--- | :--- | :--- |
| **อัด System Audio ไม่ได้ / ไม่มีเสียงผู้ร่วมประชุมบน macOS** | macOS ยังไม่ได้อนุญาตสิทธิ์ Screen & System Audio Recording หรือยังไม่ได้รีสตาร์ทแอปหลังเปิดสิทธิ์ | เปิด **System Settings → Privacy & Security → Screen & System Audio Recording** เปิดสิทธิ์ให้ **Along Meeting** (โหมด Standalone) หรือ **Antigravity** (โหมด Plugin) แล้ว **Quit & Reopen แอป** |
| **กดวิเคราะห์แล้วขึ้นว่า `agy` ยังไม่ได้ล็อกอิน** | ติดตั้ง `agy` CLI แล้วแต่ยังไม่ได้ sign in เข้าบัญชี Antigravity | กดปุ่ม **`ล็อกอิน agy`** ในแถบแจ้งเตือน (หรือรัน `agy login` ใน Terminal) ล็อกอินผ่านเบราว์เซอร์ 1 ครั้งแล้วกดลองใหม่ |
| **Standalone App ไม่เจอโมเดล Whisper** | ยังไม่ได้ดาวน์โหลดไฟล์โมเดล (~574 MB) เพื่อลดขนาด `.dmg` | เปิด **Settings** → กดปุ่ม **`ดาวน์โหลดโมเดล`** ภายในแอป รอแถบความคืบหน้าเสร็จ 100% แล้วใช้งานออฟไลน์ได้ทันที |
| **ส่งออก PDF ไม่ได้ หรือโลโก้ไม่แสดง** | ไฟล์ `report.pdf` เดิมเปิดค้างอยู่ในโปรแกรมอื่น (พบบ่อยบน Windows) หรือตั้งค่าโลโก้เป็น `.webp` | ปิดโปรแกรมที่เปิด PDF ค้างอยู่แล้วลองใหม่ และใช้โลโก้ `.png`, `.jpg`, หรือ `.svg` (≤ 2 MB) |
| **macOS บล็อกแอป/ไบนารีเมื่อแชร์ผ่าน Zip / AirDrop** | macOS Gatekeeper ติด flag quarantine (กรณีบิ้ว ad-hoc ยังไม่ได้ Notarize) | รัน `xattr -dr com.apple.quarantine "/Applications/Along Meeting.app"` (หรือเซ็นด้วย Apple Developer ID + `--notarize`) |
| **Windows SmartScreen เตือน `meeting-audio-capture-win-x64.exe`** | ไฟล์ `.exe` ยังไม่ได้เซ็น Code Signing Certificate | คลิกขวาไฟล์ → **Properties → Unblock** (หรือรัน `Unblock-File .\scripts\meeting\bin\meeting-audio-capture-win-x64.exe` ใน PowerShell) |
| **อัปเดต Plugin แล้วหน้าจอยังเป็นเวอร์ชันเก่า** | MCP Server เดิมยังรันโปรเซสเก่าค้างอยู่ | รีสตาร์ท MCP Server `along-meeting_meeting` ในหน้า **MCP Servers** ของ Antigravity แล้วเปิดใหม่ |

---

## ข้อจำกัดและข้อควรทราบ (Limitations & Known Constraints)

- **ระบบปฏิบัติการ:** อัดเสียงสดแบบ Dual-Channel รองรับ **macOS 13.0+** (`arm64` & `x86_64`) และ **Windows 10/11** (`x64` & `arm64` emulation) ส่วน **Linux** รองรับโหมดนำเข้าไฟล์เสียง; ตัว Standalone Menu Bar App (`apps/macos-app`) รองรับ **macOS 13.0+**
- **อัดเสียงทีละ 1 ห้องประชุม:** รองรับการอัดเสียงพร้อมกันครั้งละ 1 session ต้องกด Stop ก่อนเริ่มอัดห้องใหม่
- **Offline Whisper Diarization:** แยกผู้พูดอัตโนมัติระดับ 2 แชนแนล (`Me` จากไมค์ vs `Participant` จากเสียงระบบ) ยังไม่ได้ทำ Voiceprint แยกรายบุคคลหลายคนในแชนแนลเสียงระบบ
- **Gemini API Chunk Limit:** จำกัดขนาดไฟล์เสียงต่อ Chunk ไม่เกิน **19 MB** (inline payload) หากนำเข้าไฟล์ใหญ่กว่านี้แนะนำใช้ Offline Whisper หรือ Antigravity Native
- **PDF Engine:** ใช้ Pure-JS `pdfmake` + ฟอนต์ `IBM Plex Sans Thai` / `IBM Plex Mono` แบบออฟไลน์ 100% ทุก OS (รองรับทั้ง `report.pdf` และ `transcript.pdf`, ไม่ต้องมีเบราว์เซอร์)
- **Storage & Git Hygiene:** ไฟล์เสียงดิบและไฟล์ PDF ถูกกันไม่ให้เข้า Git อัตโนมัติใน `.gitignore` ของโฟลเดอร์ประชุม — **ห้าม `git add -f` ไฟล์เสียงดิบเข้า Repository**

---

## คำสั่งสำหรับนักพัฒนาและ Maintainer

*(ต้องการ `xcode-select --install` สำหรับ macOS App/Native, `Go 1.22+` สำหรับ Windows Native และ `cmake` สำหรับ `build:whisper`)*

```bash
# UI & Backend
npm run build             # ติดตั้ง Dependencies และ Build UI (apps/meeting-studio/dist/index.html)
npm run build:ui          # Build เฉพาะ UI
npm run dev:ui            # รัน UI Dev Server (Vite)
npm run typecheck         # ตรวจสอบ TypeScript ฝั่ง UI
npm run lint              # ตรวจสอบ ESLint ฝั่ง UI
npm test                  # รันชุดทดสอบทั้ง Server (node:test) และ UI (vitest)

# Standalone macOS Menu Bar App
npm run build:macos           # บิ้ว dist/macos/Along Meeting.app (สถาปัตยกรรมเครื่องปัจจุบัน)
npm run build:macos:dmg       # บิ้ว Along Meeting.app และแพ็กเป็น .dmg (เครื่องปัจจุบัน)
npm run build:macos:universal # บิ้ว Universal 2 .dmg (Apple Silicon M1–M4 + Intel ไฟล์เดียวสำหรับส่งเครื่องอื่น)
npm run dev:macos             # รัน Swift Menu Bar App ในโหมด Dev ชี้มาที่โค้ดใน Repo ตรงๆ
npm run test:macos            # รัน Swift Unit Tests (AlongMeetingCoreTests)
node scripts/generate-macos-icon.mjs # เรนเดอร์ assets/app-icon-1024.png และ apps/macos-app/Resources/AppIcon.icns ใหม่

# Native Binaries & Release
npm run build:native      # คอมไพล์ Universal meeting-audio-capture (arm64 + x86_64, macOS 13.0+)
npm run build:native:win  # Cross-compile meeting-audio-capture-win-x64.exe (Pure Go, Windows 10/11)
npm run build:pdf         # บันเดิล standalone pdfmake engine ลง scripts/meeting/vendor/pdf-engine.mjs
npm run build:whisper     # คอมไพล์ Static Universal whisper-cli (arm64 + x86_64, macOS 13.0+)
npm run test:native:win   # รัน Go unit tests ของ Windows Native Recorder
npm run check:version     # ตรวจความตรงกันของเวอร์ชันใน plugin.json / package.json / UI
npm run release -- patch --dry-run # พรีวิวการอัปเดตเวอร์ชันและ CHANGELOG.md ก่อนออกรุ่นจริง
```

**บิ้ว `.dmg` สำหรับแจก Public (Signed + Notarized):**
```bash
node scripts/build-macos-app.mjs --dmg --sign "Developer ID Application: <Your Name>" --notarize --keychain-profile "along-notary"
```

### การจัดการเวอร์ชันและออกรุ่น (Version Control & Release Workflow)

โปรเจกต์ใช้แนวทาง **Feature Branch + Stable `main` + Semantic Versioning (`vX.Y.Z`)**:
1. พัฒนาบน Feature Branch (`feat/...` / `fix/...`) และเปิด PR เพื่อให้ GitHub Actions รัน `check:version`, `typecheck`, `lint`, `npm test` และ `test:native:win`
2. ออกรุ่นใหม่ด้วย `npm run release -- patch` (หรือ `minor` / `major`) ซึ่งจะอัปเดตเวอร์ชันทุกไฟล์, rebuild UI, รัน test/lint/typecheck/`agy plugin validate --strict`, อัปเดต [CHANGELOG.md](CHANGELOG.md), สร้าง commit `[Release]: vX.Y.Z` และติด tag `vX.Y.Z`
3. Push ขึ้น GitHub ด้วย `git push origin main --follow-tags` เพื่อให้ `.github/workflows/release.yml` เผยแพร่ GitHub Release อัตโนมัติ
