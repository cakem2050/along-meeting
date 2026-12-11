<div align="center">
  <img src="docs/images/hero-banner.png" alt="Along Meeting — Record, Transcribe, Summarize" width="100%" />

  <br />
  <br />

  <img src="assets/logo.svg" alt="Along Meeting Logo" width="76" height="76" />

  <h1>Along Meeting</h1>

  <p><strong>ผู้ช่วยอัดเสียง ถอดความ และสรุปการประชุมอัตโนมัติบน Antigravity</strong></p>

  <p>
    อัดเสียงประชุมบน macOS และ Windows ได้ครบทั้งเสียงของคุณและเสียงคู่สนทนา จดโน้ตปักหมุดระหว่างคุย<br />
    แล้วกดปุ่มเดียวเพื่อสรุปเป็นรายงานการประชุม (MOM) พร้อม Action Items และไฟล์ PDF พร้อมส่ง<br />
    <strong>ใช้งานได้ทันทีโดยไม่ต้องลงโปรแกรมเสริมหรือตั้งค่าไดรเวอร์เสียงให้ยุ่งยาก</strong>
  </p>

  <p>
    <a href="#คู่มือการติดตั้ง-installation--setup">เริ่มติดตั้ง</a> ·
    <a href="#คู่มือการใช้งานทีละขั้น-step-by-step-user-guide">คู่มือการใช้งาน</a> ·
    <a href="#เปรียบเทียบ-3-โหมดถอดเสียง-selectable-stt-engines">เทียบ 3 โหมดถอดเสียง</a> ·
    <a href="#แก้ไขปัญหาที่พบบ่อย-troubleshooting-faq">แก้ไขปัญหา</a>
  </p>
</div>

### ติดตั้งด่วนใน 1 คำสั่ง (คลิกปุ่ม Copy มุมขวาบนเพื่อวางรันได้ทันที)

```bash
agy plugin install https://github.com/cakem2050/along-meeting
```

> ยังไม่มี `agy` CLI? ดูคำสั่งติดตั้ง `agy` แบบ 1 คลิก และวิธีติดตั้งแบบ Manual ได้ที่ [คู่มือการติดตั้ง (Installation & Setup)](#คู่มือการติดตั้ง-installation--setup)

---

## สารบัญ (Table of Contents)

1. [ความสามารถหลักและเปรียบเทียบ 3 โหมดถอดเสียง](#ความสามารถหลักและเปรียบเทียบ-3-โหมดถอดเสียง)
2. [ภาพรวมขั้นตอนการใช้งาน (Workflow)](#ภาพรวมขั้นตอนการใช้งาน-workflow)
3. [ข้อกำหนดของระบบ (Prerequisites)](#ข้อกำหนดของระบบ-prerequisites)
4. [คู่มือการติดตั้ง (Installation & Setup)](#คู่มือการติดตั้ง-installation--setup)
5. [คู่มือการใช้งานทีละขั้น (Step-by-Step User Guide)](#คู่มือการใช้งานทีละขั้น-step-by-step-user-guide)
   - [ขั้นที่ 1: เปิดแอป เลือกโปรเจกต์ และเริ่มอัดหรือนำเข้าไฟล์เสียง](#ขั้นที่-1-เปิดแอป-เลือกโปรเจกต์-และเริ่มอัดหรือนำเข้าไฟล์เสียง)
   - [ขั้นที่ 2: ควบคุมระหว่างอัดเสียงสด & จดโน้ตปักหมุด (Bookmarks)](#ขั้นที่-2-ควบคุมระหว่างอัดเสียงสด--จดโน้ตปักหมุด-bookmarks)
   - [ขั้นที่ 3: กด "วิเคราะห์และสรุป" ผ่าน `agy` CLI และเปิดดู Log ความคืบหน้า](#ขั้นที่-3-กด-วิเคราะห์และสรุป-ผ่าน-agy-cli-และเปิดดู-log-ความคืบหน้า)
   - [ขั้นที่ 4: อ่านสรุปประชุม เช็ก Action Items และส่งออก Executive A4 PDF](#ขั้นที่-4-อ่านสรุปประชุม-เช็ก-action-items-และส่งออก-executive-a4-pdf)
   - [ขั้นที่ 5: ตรวจทานบทสนทนา แก้ชื่อผู้พูด และอัดเสียงเพิ่มหลายรอบ](#ขั้นที่-5-ตรวจทานบทสนทนา-แก้ชื่อผู้พูด-และอัดเสียงเพิ่มหลายรอบ)
   - [ขั้นที่ 6: ตั้งค่าแอป สิทธิ์ macOS และติดตั้ง/ล็อกอิน `agy` CLI](#ขั้นที่-6-ตั้งค่าแอป-สิทธิ์-macos-และติดตั้งล็อกอิน-agy-cli)
   - [การส่งต่องานปลายน้ำ (PRD / PM Workspace / ClickUp / Google Sheet)](#การส่งต่องานปลายน้ำ-prd--pm-workspace--clickup--google-sheet)
   - [การลบไฟล์เสียงดิบเพื่อคืนพื้นที่ดิสก์](#การลบไฟล์เสียงดิบเพื่อคืนพื้นที่ดิสก์)
6. [คู่มือการตั้งค่าทั้งหมด (Settings Reference)](#คู่มือการตั้งค่าทั้งหมด-settings-reference)
7. [แก้ไขปัญหาที่พบบ่อย (Troubleshooting FAQ)](#แก้ไขปัญหาที่พบบ่อย-troubleshooting-faq)
8. [ข้อจำกัดและข้อควรทราบ (Limitations & Known Constraints)](#ข้อจำกัดและข้อควรทราบ-limitations--known-constraints)
9. [คำสั่งสำหรับนักพัฒนาและ Maintainer](#คำสั่งสำหรับนักพัฒนาและ-maintainer)

---

## ความสามารถหลักและเปรียบเทียบ 3 โหมดถอดเสียง

- **Dual-Channel Capture (macOS & Windows):** บันทึก **System Audio** + **Microphone** พร้อมกันโดยไม่ต้องลง Virtual Audio Driver (macOS ใช้ `ScreenCaptureKit` + `AVAudioEngine` ไม่ต้องลง BlackHole; Windows 10/11 ใช้ **WASAPI Loopback** ในตัว ไม่ต้องลง VB-Cable) รองรับ Pause / Resume / ปิด-เปิดไมค์ชั่วคราว (Mute Mic), แถบควบคุมบน macOS Menu Bar / Windows System Tray, แบ่งไฟล์เสียงแบบ Crash-safe WAV Chunks และอัดเพิ่มเติมหลายรอบ (Multi-round) ในห้องประชุมเดิมได้
- **Audio File Import:** ลากวางหรือนำเข้าไฟล์เสียง `.m4a`, `.mp3`, `.wav`, `.ogg`, `.webm`, `.flac`, `.aac`, `.caf` เข้า `docs/meetings/<meeting-id>/audio/`
- **รันวิเคราะห์และสรุปแบบไร้แชท (Zero-Chat via `agy` CLI):** กดปุ่ม **"วิเคราะห์และสรุป"** จากแถบซ้าย (Global View) หรือ Side Pane ได้ในคลิกเดียวโดยไม่ต้องเปิดหน้าแชทหรือพิมพ์ข้อความนำ พร้อมแผง **"ดู Log"** แบบเปิด/ปิดได้และปุ่มยกเลิกงานที่หยุดโปรเซสได้จริง
- **Multi-Template Summarization & Built-in Executive A4 PDF:** รองรับ 4 รูปแบบสรุป (`General MOM`, `Client Discovery`, `Standup / Sprint`, `Tech Review`), ไฮไลต์ Live Bookmarks และสร้างรายงาน **Executive A4 PDF** (`report.pdf`) อัตโนมัติแบบ **Built-in ไร้เบราว์เซอร์ 100%** พร้อมฟอนต์ภาษาไทยในตัว (ไม่ต้องมี Chrome/Edge, ปรับแต่งชื่อองค์กร โลโก้ PNG/JPG/SVG ข้อความท้ายกระดาษ และแนบ Full Transcript ได้)
- **Soft Downstream Integration:** ใช้งานแบบ Standalone ได้ 100% (`transcript.md`, `summary.md`, `report.pdf`) และส่งต่อ Action Items / Requirements ไปยัง `prd-requirement`, PM Workspace, ClickUp หรือ Google Sheets แบบมี Preview ยืนยันก่อนบันทึกจริงได้หากติดตั้ง Plugin เหล่านั้นไว้

### เปรียบเทียบ 3 โหมดถอดเสียง (Selectable STT Engines)

| โหมดประมวลผล | จุดเด่น | ขั้นตอนการทำงาน | เหมาะกับใคร / สถานการณ์ไหน | สิ่งที่ต้องตั้งค่า |
| :--- | :--- | :--- | :--- | :--- |
| **Antigravity Native** *(ค่าเริ่มต้น)* | แม่นยำภาษาไทยปนศัพท์เทคนิคอังกฤษสูงสุด ไม่ต้องใช้ API Key | **1 คลิกจบ** (ฟังเสียง → ถอดเสียง → สรุป MOM → สร้าง PDF) | ประชุมทั่วไป, Client Discovery, Tech Review ที่ต้องการความเร็วและความแม่นยำสูงสุด | ติดตั้ง & ล็อกอิน `agy` CLI ครั้งเดียว (1 คลิกจากในแอป) หรือใช้ผ่าน Side Pane |
| **Offline Whisper (`whisper.cpp`)** | ประมวลผลบนเครื่อง **100%** ไม่ส่งไฟล์เสียงออกนอกเครื่อง แยกแชนแนลไมค์ (`Me`) กับเสียงระบบ (`Participant`) อัตโนมัติ | 2 ขั้น (ถอดเสียงออฟไลน์ → กดสรุปประชุม) | ประชุมที่ติด **NDA / ข้อมูลลับสูง** หรือใช้งานออฟไลน์ | รัน `npm run setup` ครั้งเดียวเพื่อโหลดโมเดล (~574 MB) |
| **Gemini API** *(ทางเลือก)* | ใช้ API Key ของผู้ใช้เอง (ค่าเริ่มต้น `gemini-2.5-flash`) | 2 ขั้น (ถอดเสียงผ่าน API → กดสรุปประชุม) | ทีมที่มีโควต้า `GEMINI_API_KEY` ของตนเอง | ใส่ `GEMINI_API_KEY` ใน Settings |

---

## ภาพรวมขั้นตอนการใช้งาน (Workflow)

![ภาพรวมขั้นตอนการใช้งาน Along Meeting 5 ขั้นตอน](docs/images/workflow.png)

1. **Record / Import:** เปิด Along Meeting (จากแถบซ้ายหรือ Side Pane) แล้วอัดเสียงสดครบ 2 ฝั่ง (`System + Mic`) หรือนำเข้าไฟล์เสียงที่มีอยู่
2. **Bookmarks:** จดโน้ต มติ หรือประเด็นสำคัญระหว่างคุยพร้อมผูกเวลา `[MM:SS]` อัตโนมัติ
3. **agy CLI (1-Click + Log):** กด **"วิเคราะห์และสรุป"** เพียงคลิกเดียวโดยไม่ต้องเปิดแชท พร้อมเปิด/ปิดดู Step Timeline Log ได้แบบเรียลไทม์
4. **MOM Summary:** รับเอกสารสรุปการประชุม, บทสนทนาเต็ม (Transcript) และรายการ Action Items ที่เช็กสถานะได้ทันที
5. **PDF & Handoff:** ส่งออกรายงาน **Executive A4 PDF** (`report.pdf`) และส่งต่องานไปยัง PRD, PM Workspace, ClickUp หรือ Google Sheet (หากติดตั้งไว้)

---

## ข้อกำหนดของระบบ (Prerequisites)

| ส่วนประกอบ | ข้อกำหนด | หมายเหตุ |
| :--- | :--- | :--- |
| **Node.js** | `>= 20.0.0` | จำเป็นสำหรับรัน MCP Server (ใช้ Node built-in ล้วน ไม่ต้อง `npm install`) |
| **Antigravity** | เวอร์ชันที่รองรับ MCP Apps & Plugins | ใช้โหลด Plugin และเปิดหน้าต่าง Along Meeting |
| **Antigravity CLI (`agy`)** *(แนะนำ)* | ติดตั้ง & ล็อกอิน 1 ครั้งผ่านปุ่มในแอป | ทำให้กด **"วิเคราะห์และสรุป"** จากแถบซ้ายได้ทันทีโดยไม่ต้องเปิดแชท (ใช้บัญชี Antigravity ตรง ไม่ต้องใช้ API Key) |
| **ระบบปฏิบัติการ (อัดเสียงสด)** | **macOS 13.0+ (Apple Silicon & Intel)** และ **Windows 10/11 (`x64` / `arm64`)** | แนบ Prebuilt Binary มาพร้อม Plugin แล้วทั้ง macOS Universal (`meeting-audio-capture`) และ Windows (`meeting-audio-capture-win-x64.exe`) — **ไม่ต้องลง `xcode-select`, Go หรือ Virtual Audio Driver** *(Linux รองรับโหมดนำเข้าไฟล์เสียง)* |
| **Local Offline Whisper (ทางเลือก)** | พื้นที่ว่างประมาณ **600 MB+** | macOS แนบ Prebuilt Universal `whisper-cli` มาให้แล้ว (ไม่ต้องลง Homebrew) / Windows ดาวน์โหลด `whisper-cli.exe` อัตโนมัติเมื่อรัน `npm run setup` ครั้งเดียว |
| **ตัวแปลงเสียง (Audio Converter)** | macOS ใช้ `afconvert` ในเครื่องได้เลย / Windows & Linux ต้องมี **`ffmpeg`** | ใช้แปลงไฟล์เสียงนำเข้าที่ไม่ใช่ `.wav` เป็น WAV 16kHz mono สำหรับ Local Whisper *(Windows บีบอัด `.m4a` ตอนอัดสดผ่าน Media Foundation ในตัว)* |
| **ส่งออก PDF** | **Built-in ในตัว (ไม่ต้องลงเบราว์เซอร์เพิ่ม)** | ใช้ Pure-JS `pdfmake` (`scripts/meeting/vendor/pdf-engine.mjs`) + ฟอนต์ `IBM Plex Sans Thai` / `IBM Plex Mono` (`assets/fonts/`) ทำงานออฟไลน์ทันทีทุก OS โดยไม่ต้องมี Chrome/Edge |

---

## คู่มือการติดตั้ง (Installation & Setup)

### 1. ติดตั้ง Plugin ผ่าน `agy` CLI (แนะนำ — 1 คำสั่งจบ)

คลิกปุ่ม **Copy** มุมขวาบนของกล่องคำสั่งด้านล่างแล้ววางรันใน Terminal (macOS/Linux) หรือ PowerShell (Windows) ได้ทันที:

```bash
agy plugin install https://github.com/cakem2050/along-meeting
```

> **ยังไม่มี `agy` CLI บนเครื่อง?** รันคำสั่งติดตั้ง `agy` CLI ด้านล่าง 1 ครั้งก่อน แล้วจึงรันคำสั่ง `agy plugin install` ข้างต้น:

**macOS / Linux:**

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://antigravity.google/cli/install.ps1 | iex
```

เมื่อติดตั้งเสร็จ รีสตาร์ทหรือรีโหลด Antigravity จะเห็น **Along Meeting** ปรากฏในแถบด้านซ้าย (Global View) และเมนู Side Pane (`+`) ทันที

**อัปเดตเป็นเวอร์ชันล่าสุด:**

```bash
agy plugin install https://github.com/cakem2050/along-meeting
```

**ถอนการติดตั้ง:**

```bash
agy plugin uninstall along-meeting
```

<details>
<summary><strong>วิธีทางเลือก: ติดตั้งแบบ Manual (Git Clone + Symlink / Junction สำหรับนักพัฒนาหรือกรณีไม่ใช้ CLI)</strong></summary>

<br />

**macOS / Linux:**

```bash
git clone https://github.com/cakem2050/along-meeting.git && mkdir -p ~/.gemini/config/plugins && ln -s "$(pwd)/along-meeting" ~/.gemini/config/plugins/along-meeting
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/cakem2050/along-meeting.git; New-Item -ItemType Directory -Force "$HOME\.gemini\config\plugins" | Out-Null; New-Item -ItemType Junction -Path "$HOME\.gemini\config\plugins\along-meeting" -Target "$PWD\along-meeting"
```

จากนั้นรีสตาร์ทหรือรีโหลด Antigravity เพื่อโหลด Plugin

</details>

### 2. ล็อกอิน `agy` CLI (ครั้งเดียว — เพื่อรันวิเคราะห์โดยไม่ต้องเปิดแชท)

รันคำสั่งด้านล่างใน Terminal เพื่อล็อกอินเข้าบัญชี Antigravity ผ่านเบราว์เซอร์ 1 ครั้ง (ไม่ต้องใช้ Gemini API Key):

```bash
agy login
```

หรือเปิด **Along Meeting** จากแถบซ้าย (หรือเข้าไปที่ปุ่ม **ตั้งค่า** มุมขวาบน) แล้วกดปุ่ม **"ติดตั้ง & ล็อกอิน agy"** / **"ล็อกอิน agy"** — เมื่อล็อกอินเสร็จ แอปจะตรวจจับสถานะพร้อมใช้งานให้อัตโนมัติทันที

### 3. อนุญาตสิทธิ์บน macOS (เฉพาะการอัดเสียงสด)

กดปุ่ม **"ขอสิทธิ์"** จากแถบแจ้งเตือนหรือหน้า **ตั้งค่า** ภายในแอป (หรือเปิดเองที่ **System Settings → Privacy & Security**):
- **Microphone** — สำหรับอัดเสียงไมโครโฟนของคุณ
- **Screen & System Audio Recording** — สำหรับจับเสียงผู้ร่วมประชุมผ่าน `ScreenCaptureKit`
- *(หลังเปิดสิทธิ์ Screen & System Audio Recording ครั้งแรก macOS มักต้องให้ **Quit & Reopen Antigravity** ก่อนสิทธิ์จึงจะมีผล)*

### 4. เปิดใช้โหมด Local Offline Whisper (ทางเลือก — สำหรับประชุมติด NDA)

รันคำสั่งด้านล่างครั้งเดียวเพื่อดาวน์โหลดไฟล์โมเดล `ggml-large-v3-turbo-q5_0.bin` (~574 MB) ไปไว้ที่ `~/.gemini/config/plugin-data/along-meeting/models/` (บน **macOS** จะใช้ Prebuilt Universal `whisper-cli` ใน `scripts/meeting/bin/whisper-cli` ทันที ส่วนบน **Windows** สคริปต์จะดาวน์โหลด official `whisper-cli.exe` ลง `plugin-data/bin/` ให้อัตโนมัติ):

**macOS / Linux:**

```bash
cd ~/.gemini/config/plugins/along-meeting && npm run setup
```

**Windows (PowerShell):**

```powershell
cd "$HOME\.gemini\config\plugins\along-meeting"; npm run setup
```

---

## คู่มือการใช้งานทีละขั้น (Step-by-Step User Guide)

### ขั้นที่ 1: เปิดแอป เลือกโปรเจกต์ และเริ่มอัดหรือนำเข้าไฟล์เสียง

เปิด **Along Meeting** จากไอคอนในแถบซ้ายของ Antigravity (ใช้งานเต็มจอได้ทันที ไม่ต้องเปิดแชทก่อน) หรือกดปุ่ม `+` ที่ Side Pane ด้านขวาของแชท

![หน้าเริ่มอัดเสียงและนำเข้าไฟล์เสียง](docs/images/01-capture.png)

1. **เลือกโฟลเดอร์โปรเจกต์ (Project Switcher):** คลิกปุ่มชื่อโปรเจกต์มุมขวาบนเพื่อสลับโปรเจกต์, ปักหมุดโปรเจกต์ที่ใช้บ่อย หรือเปิดโฟลเดอร์ใหม่ เอกสารการประชุมทั้งหมดจะถูกเก็บไว้ใน `<projectPath>/docs/meetings/`
2. **ตั้งชื่อและเลือกคุณสมบัติการประชุม:** พิมพ์ชื่อหัวข้อประชุม แล้วเลือกแหล่งเสียง (`System + Mic`, `Mic อย่างเดียว`, `System อย่างเดียว`), เปิดสวิตช์ **"เริ่มแบบปิดไมค์ไว้ก่อน"** หากต้องการฟังอย่างเดียวก่อน, เลือก **Template สรุปประชุม** และภาษาหลัก (`ไทย + EN`)
3. **เริ่มอัดเสียงสด:** กดปุ่ม **`● อัดเสียงประชุม`** เพื่อเริ่มจับเสียง Dual-Channel ลงเครื่องแบบ Crash-safe
4. **นำเข้าไฟล์เสียงที่มีอยู่แล้ว:** ลากไฟล์เสียง (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.webm`, `.flac`, `.aac`) มาวางในกรอบ หรือกดปุ่ม **`เลือกไฟล์`** / **`Path`** เพื่อนำเข้าไฟล์จากเครื่อง

---

### ขั้นที่ 2: ควบคุมระหว่างอัดเสียงสด & จดโน้ตปักหมุด (Bookmarks)

ระหว่างอัดเสียงสด คุณสามารถควบคุมไมโครโฟนและจดประเด็นสำคัญคู่กับเวลาจริงได้ทันที

![หน้ากำลังอัดเสียงสดและจดโน้ตปักหมุด](docs/images/02-recording.png)

1. **แถบสถานะและมิเตอร์เสียง Dual-Channel:** แสดงเวลาที่อัดไปแล้ว, คลื่นเสียงสด และระดับความดังแยกช่อง `Mic (dB)` กับ `Sys (dB)` ให้มั่นใจว่าเสียงเข้าครบทั้งสองฝั่ง
2. **ปิด/เปิดไมค์ชั่วคราว (`ปิดไมค์`):** กดปิดไมค์ได้ทันทีโดยไม่หยุดอัดเสียงระบบ (และควบคุมได้จากไอคอน Along Meeting บน **macOS Menu Bar** หรือ **Windows System Tray** แม้พับหน้าต่าง Antigravity ลง)
3. **พัก / หยุดอัด (`พัก` / `หยุด`):** กด **`พัก`** เพื่อหยุดชั่วคราวและ **`อัดต่อ`** ได้ หรือกด **`หยุด`** เมื่อจบประชุมเพื่อบันทึกไฟล์เสียงทั้งหมด
4. **จดโน้ตปักหมุด (Live Bookmarks):** พิมพ์ประเด็นสำคัญ มติ หรือคำถาม เลือกแท็ก (`โน้ต`, `มติ`, `งานต่อ`, `Requirement`, `คำถาม`) แล้วกด `Enter` ระบบจะผูกเวลา `[MM:SS]` ให้อัตโนมัติและนำไปไฮไลต์ในเอกสารสรุปตอนวิเคราะห์

---

### ขั้นที่ 3: กด "วิเคราะห์และสรุป" ผ่าน `agy` CLI และเปิดดู Log ความคืบหน้า

เมื่อหยุดอัดหรือนำเข้าไฟล์เสียงแล้ว ตั้งชื่อประชุมและเลือก Template ตามต้องการ จากนั้นกดปุ่ม **"วิเคราะห์และสรุป"** เพียง 1 คลิก — ระบบจะรัน `agy` CLI ในเบื้องหลังให้ทันทีโดยไม่ต้องเปิดแชทหรือคัดลอก Prompt

![หน้าวิเคราะห์ผ่าน agy CLI พร้อมแผงดู Log ความคืบหน้า](docs/images/03-analyzing-log.png)

1. **แถบสถานะการทำงานสด:** แสดงขั้นตอนที่ Antigravity CLI กำลังทำอยู่ในขณะนั้นแบบเรียลไทม์ (เช่น กำลังฟังไฟล์เสียง Chunk #1, กำลังบันทึกบทสนทนา, กำลังสรุปประชุมและสร้าง PDF)
2. **ปุ่มเปิด/ปิด Log และปุ่มยกเลิก (`ดู Log` / `ซ่อน Log` / `ยกเลิก`):** แผง Log จะพับเก็บไว้เป็นค่าเริ่มต้นเพื่อให้หน้าจอสะอาดตา กด **`ดู Log (N)`** เมื่ออยากติดตามรายละเอียด หรือกด **`ยกเลิก`** เพื่อหยุดโปรเซส `agy` ทันที
3. **Step Timeline ความคืบหน้า:** แสดงประวัติแต่ละขั้นพร้อมเวลา `[HH:MM:SS]`, จุดสีแยกระดับ (`info` / `step` / `warn` / `error`) และชื่อไฟล์/เครื่องมือที่กำลังทำงาน หากเกิดข้อผิดพลาด (เช่น ยังไม่ได้ล็อกอิน) แผง Log จะค้างไว้ในแถบแจ้งเตือนให้ตรวจสอบสาเหตุและกดปุ่ม **"ล็อกอิน agy"** แก้ไขได้ทันที
4. **ปุ่มคัดลอก Log (`คัดลอก Log`):** คัดลอกประวัติการทำงานทั้งหมดเป็นข้อความเพื่อส่งต่อหรือใช้ตรวจสอบปัญหาได้ในคลิกเดียว

> **เคล็ดลับกรณีอยู่ใน Side Pane แต่ยังไม่ได้ลง `agy` CLI:** ระบบจะ fallback ส่งคำสั่งเข้าแชทปัจจุบันให้อัตโนมัติ และหากแชทปัจจุบันไม่ว่างจะสลับไปสร้างแชท Background ให้อัตโนมัติโดยไม่ต้องกดซ้ำ

---

### ขั้นที่ 4: อ่านสรุปประชุม เช็ก Action Items และส่งออก Executive A4 PDF

เมื่อวิเคราะห์เสร็จ หน้าจอจะอัปเดตเอกสารสรุปประชุมและปิดแถบสถานะให้อัตโนมัติ

![หน้าเอกสารสรุปประชุม แถบ PDF และ Action Items](docs/images/04-summary-pdf.png)

1. **เครื่องเล่นเสียงต่อเนื่อง & ปุ่มอัดเสียงเพิ่ม:** เล่นไฟล์เสียงข้ามทุก Chunk ต่อเนื่องได้ในแอป (ปรับความเร็ว `1x–2x` และข้ามหน้า/หลัง `15 วินาที`) พร้อมปุ่ม **`อัดเสียงเพิ่ม`** เพื่ออัดต่อในห้องประชุมเดิม
2. **แถบเครื่องมือเอกสารสรุป:** แสดง Template และเอนจินที่ใช้ กด **`คัดลอก`** Markdown ทั้งหมด หรือกด **`วิเคราะห์ / สรุปใหม่`** เพื่อเปลี่ยน Template, สลับโหมดประมวลผล หรือเลือก **"ไม่รวมเสียงไมค์"**
3. **แถบรายงาน PDF (`report.pdf`):** กด **`ส่งออก PDF`** เพื่อสร้างรายงาน Executive A4 PDF ด้วยเอนจิน Built-in ในตัวแบบออฟไลน์ทันทีโดยไม่ต้องมีเบราว์เซอร์ (ติ๊ก **`แนบ Transcript`** เพื่อรวมบทสนทนาเต็มเป็นภาคผนวกได้) เมื่อสร้างเสร็จจะมีปุ่ม **`เปิด PDF`** และ **`แสดงใน Finder`** *(หรือ Explorer บน Windows)* ขึ้นมาทันที
4. **รายการ Action Items แบบเช็กสถานะได้:** แสดงชื่องาน, ระดับความสำคัญ (`High` / `Normal`), ผู้รับผิดชอบ และกำหนดส่ง พร้อมปุ่ม **`คัดลอกรายการ`** — และคุณสามารถคลิกป้ายเวลาสีเทา เช่น `01:30` ในหัวข้อ Key Decisions เพื่อกระโดดไปยังคำพูดนั้นในแท็บบทสนทนาได้ทันที

---

### ขั้นที่ 5: ตรวจทานบทสนทนา แก้ชื่อผู้พูด และอัดเสียงเพิ่มหลายรอบ

สลับไปยังแท็บ **`บทสนทนา`** เพื่ออ่านคำพูดทั้งหมดพร้อมเวลาและปรับชื่อผู้เข้าร่วมประชุม

![แท็บบทสนทนา แก้ชื่อผู้พูด และค้นหาคำพูด](docs/images/05-transcript.png)

1. **แก้ชื่อผู้พูด (Speaker Mapping):** แก้ชื่อจากค่าเริ่มต้น (`Me`, `Participant`) เป็นชื่อจริงและตำแหน่ง (เช่น `Bank (Tech Lead)`) แล้วกด **`บันทึก`** ชื่อผู้พูดจะอัปเดตทั้งในหน้าบทสนทนาและรายงาน PDF
2. **ค้นหาคำพูด:** พิมพ์คำค้นหาเพื่อกรองเฉพาะประโยคหรือชื่อผู้พูดที่ต้องการ
3. **ไทม์ไลน์บทสนทนา:** แสดงบทพูดเรียงตามเวลาพร้อมแถบแบ่ง **`รอบที่ 1` / `รอบที่ 2`** เมื่อมีการอัดหรือนำเข้าไฟล์เสียงเพิ่มหลายรอบ

**การอัดหรือนำเข้าเสียงเพิ่มหลายรอบ (Multi-Round):**
- กดปุ่ม **`อัดเสียงเพิ่ม`** (หรือไปที่แท็บ **`ไฟล์เสียง`** → **`นำเข้าไฟล์เสียงเพิ่ม`**) เพื่อเพิ่มเสียงรอบใหม่ลงในห้องประชุมเดิม
- เมื่อมีเสียงรอบใหม่ แอปจะขึ้นแถบแจ้งเตือนให้กด **"วิเคราะห์รอบใหม่และอัปเดตสรุป"** โดยถอดเฉพาะรอบใหม่มาต่อท้าย Transcript เดิมและอัปเดตสรุปให้ครอบคลุมทุกรอบโดยไม่ต้องเริ่มใหม่ตั้งแต่ต้น
- หากเสียงไมค์มีเสียงแทรกหรือไม่ต้องการนำเสียงไมค์ไปถอดความ สามารถเปิด **`ตั้งค่าเพิ่มเติม`** แล้วติ๊ก **"ไม่รวมเสียงไมค์ (ใช้เฉพาะเสียงระบบ)"** ได้

---

### ขั้นที่ 6: ตั้งค่าแอป สิทธิ์ macOS และติดตั้ง/ล็อกอิน `agy` CLI

คลิกไอคอนฟันเฟืองมุมขวาบนเพื่อเปิดหน้า **ตั้งค่า**

![หน้าตั้งค่า Along Meeting](docs/images/06-settings.png)

1. **สิทธิ์ macOS Audio:** ตรวจสถานะสิทธิ์ Microphone และ System Audio พร้อมปุ่ม **`ขอสิทธิ์`** และเปิด **`System Settings`**
2. **โหมดถอดเสียงเริ่มต้น:** ค่าเริ่มต้นคือ **`Antigravity Native (ค่าเริ่มต้น — Zero-Config)`** (สามารถสลับเป็น `Local Offline (whisper.cpp)` หรือ `Gemini API` ได้ และจะมีผลทันทีหลังกดบันทึก)
3. **Antigravity CLI (`agy`):** แสดงสถานะและ path ที่ตรวจพบอัตโนมัติ พร้อมปุ่ม 1 คลิก **`ติดตั้ง & ล็อกอิน agy`** / **`ล็อกอิน agy`** และปุ่ม **`ตรวจสอบ`**
4. **โมเดล `agy` CLI (ไม่บังคับ):** เว้นว่างไว้เพื่อใช้โมเดลเริ่มต้นของ `agy` CLI อัตโนมัติ (แนะนำ) หรือระบุชื่อโมเดลเต็มที่มีใน `agy models` เช่น `Gemini 4 Neon (High)`

*(เลื่อนลงด้านล่างในหน้า Settings เพื่อตั้งค่าขนาด Chunk, path ของ Whisper, `GEMINI_API_KEY`, และชื่อองค์กร / โลโก้ / ข้อความท้ายกระดาษสำหรับรายงาน PDF)*

---

### การส่งต่องานปลายน้ำ (PRD / PM Workspace / ClickUp / Google Sheet)

Along Meeting ทำงานได้สมบูรณ์แบบ Standalone แต่หากคุณติดตั้ง Plugin ปลายน้ำของทีมไว้ สามารถสั่งผ่านแชท Antigravity ได้ทันที (ทุกขั้นตอนจะแสดงตาราง Preview ให้ยืนยันก่อนบันทึกจริงเสมอ):
- *"นำสรุปประชุมล่าสุดใน `docs/meetings/` ไปร่าง PRD ด้วยสกิล `prd-requirement`"*
- *"ดึง Action Items จากสรุปประชุมล่าสุดมาแสดง Preview เพื่อสร้าง Task ใน PM Workspace / ClickUp"*
- *"สรุป Requirement จากประชุมล่าสุดเป็น Preview เตรียมลง Google Sheet"*

### การลบไฟล์เสียงดิบเพื่อคืนพื้นที่ดิสก์

ไฟล์เสียงดิบ (`.wav` / `.m4a`) ใน `docs/meetings/<id>/audio/` ถูกกันไม่ให้เข้า Git อัตโนมัติใน `.gitignore` เมื่อได้ `transcript.md`, `summary.md`, และ `report.pdf` ครบถ้วนแล้ว สามารถไปที่แท็บ **`ไฟล์เสียง`** แล้วกด **`ลบเฉพาะไฟล์เสียง`** เพื่อคืนพื้นที่ดิสก์โดยยังคงเอกสารสรุปและบทสนทนาไว้ครบถ้วน

---

## คู่มือการตั้งค่าทั้งหมด (Settings Reference)

ค่าตั้งค่าทั้งหมดถูกบันทึกอย่างปลอดภัยที่ `~/.gemini/config/plugin-data/along-meeting/meeting-config.json` (สิทธิ์ไฟล์ `0600`) และรองรับการกำหนดผ่าน Environment Variables:

| การตั้งค่า / Env Var | ค่าเริ่มต้น | คำอธิบาย |
| :--- | :--- | :--- |
| **โหมดถอดเสียงเริ่มต้น** (`defaultEngine`) | `antigravity_native` | เลือกระหว่าง `antigravity_native`, `local_whisper`, `gemini_api` |
| **Antigravity CLI (`agy`)** / `AGY_CLI_PATH` | Auto-Detect | ตรวจจับจาก `~/.local/bin/agy`, Homebrew, `PATH` อัตโนมัติ |
| **โมเดล `agy` CLI** (`agyCliModel`) | ว่าง *(ใช้ค่าเริ่มต้นของ `agy`)* | ระบุชื่อโมเดลเต็มจาก `agy models` เฉพาะเมื่อต้องการบังคับโมเดล |
| **ขนาด Chunk** (`chunkSeconds`) | `300` วินาที (5 นาที) | แบ่งไฟล์เสียงเป็นช่วงๆ เพื่อกันไฟล์เสียระหว่างประชุมยาว |
| **Whisper CLI & Model** / `WHISPER_CLI_PATH`, `WHISPER_MODEL_PATH` | Auto-Detect | ใช้สำหรับโหมด Local Offline (`ggml-large-v3-turbo-q5_0.bin`) |
| **Gemini API Key** / `GEMINI_API_KEY` | ว่าง | ไม่จำเป็นสำหรับ Antigravity Native / Offline Whisper |
| **รายงาน PDF Branding** (`pdfOrgName`, `pdfLogoPath`, `pdfFooterText`) | ว่าง / Built-in PDF Engine | ชื่อองค์กร, โลโก้ (`.png/.jpg/.svg` ≤ 2 MB), ข้อความท้ายกระดาษ (ไม่ต้องตั้งค่าเบราว์เซอร์) |

---

## แก้ไขปัญหาที่พบบ่อย (Troubleshooting FAQ)

| อาการที่พบ | สาเหตุที่เป็นไปได้ | วิธีแก้ไข |
| :--- | :--- | :--- |
| **กดวิเคราะห์แล้วขึ้นว่า `agy` ยังไม่ได้ล็อกอิน** | ติดตั้ง `agy` CLI แล้วแต่ยังไม่ได้ sign in เข้าบัญชี Antigravity บนเครื่อง | กดปุ่ม **`ล็อกอิน agy`** ในแถบแจ้งเตือน (หรือรัน `agy login` ใน Terminal) ล็อกอินผ่านเบราว์เซอร์ 1 ครั้งแล้วกดลองใหม่ |
| **เปิดจากแถบซ้ายแล้วขึ้นให้ติดตั้ง `agy` CLI** | เครื่องยังไม่ได้ติดตั้ง `agy` CLI | กดปุ่ม **`ติดตั้ง & ล็อกอิน agy`** ในหน้าแอปเพื่อเปิด Terminal ติดตั้งและล็อกอินในคลิกเดียว แอปจะตรวจจับพร้อมใช้อัตโนมัติเมื่อเสร็จ |
| **ขึ้น `invalid model selection` ตอนรัน `agy`** | กรอกชื่อโมเดลในช่อง `โมเดล agy CLI` ไม่ตรงกับชื่อที่ `agy` รู้จัก | เปิด **ตั้งค่า** → ล้างช่อง **`โมเดล agy CLI`** ให้ว่างไว้เพื่อใช้โมเดลเริ่มต้นของ `agy` (หรือรัน `agy models` เพื่อดูชื่อเต็มที่รองรับ) |
| **อัด System Audio ไม่ได้ / ไม่มีเสียงผู้ร่วมประชุม** | macOS ยังไม่ได้อนุญาตสิทธิ์ Screen & System Audio Recording หรือยังไม่ได้รีสตาร์ทแอปหลังเปิดสิทธิ์ | เปิด **System Settings → Privacy & Security → Screen & System Audio Recording** เปิดสิทธิ์ให้ Antigravity แล้ว **Quit & Reopen Antigravity** |
| **ส่งออก PDF ไม่ได้ หรือโลโก้ไม่แสดง** | ไฟล์ `report.pdf` เดิมเปิดค้างอยู่ในโปรแกรมอื่น (มักพบบน Windows), ตั้งค่าโลโก้เป็นไฟล์ `.webp`, หรือไฟล์ฟอนต์/bundle ไม่ครบ | ปิดโปรแกรมที่เปิด `report.pdf` อยู่แล้วลองใหม่; ใช้โลโก้ `.png`, `.jpg`, หรือ `.svg` (≤ 2 MB); และตรวจสอบว่ามีโฟลเดอร์ `assets/fonts/` กับ `scripts/meeting/vendor/pdf-engine.mjs` ครบถ้วน |
| **macOS บล็อกไฟล์ binary เมื่อแชร์ผ่าน Zip / AirDrop** | macOS Gatekeeper ติด flag quarantine | รันคำสั่ง `xattr -dr com.apple.quarantine /path/to/along-meeting/scripts/meeting/bin/` |
| **Windows Defender / SmartScreen เตือนไฟล์ `meeting-audio-capture-win-x64.exe`** | ไฟล์ `.exe` ที่บันเดิลมายังไม่ได้เซ็น Code Signing Certificate | คลิกขวาไฟล์ `scripts/meeting/bin/meeting-audio-capture-win-x64.exe` → **Properties → Unblock** (หรือรัน `Unblock-File .\scripts\meeting\bin\meeting-audio-capture-win-x64.exe` ใน PowerShell) |
| **แก้โค้ด/อัปเดตปลั๊กอินแล้วหน้าจอยังเป็นเวอร์ชันเก่า** | MCP Server เดิมยังรันโปรเซสเก่าค้างอยู่ | รีสตาร์ท MCP Server `along-meeting_meeting` ในหน้า **MCP Servers** ของ Antigravity แล้วเปิด Along Meeting ใหม่ |

---

## ข้อจำกัดและข้อควรทราบ (Limitations & Known Constraints)

### 1. ระบบปฏิบัติการและการบันทึกเสียงสด (OS & Live Capture)

- **บันทึกเสียงสดได้ทั้ง macOS (13.0+) และ Windows (10/11):**
  - **macOS (`arm64` และ `x86_64`):** ใช้ `ScreenCaptureKit` + `AVAudioEngine` (ต้องเชื่อมต่อ Display อย่างน้อย 1 จอ และอนุญาตสิทธิ์ Screen & System Audio Recording + Microphone)
  - **Windows 10/11 (`x64` และ `arm64` ผ่าน Emulation):** ใช้ **WASAPI Loopback + Mic** ในตัว (`scripts/meeting/bin/meeting-audio-capture-win-x64.exe`) ไม่ต้องขอสิทธิ์ Screen Recording และไม่ต้องลง Virtual Audio Driver พร้อมไอคอน Windows System Tray (คลิกซ้าย Mute/Unmute, คลิกขวา Pause/Resume/Stop) และบีบอัดไฟล์รวม `.m4a` ด้วย Windows Media Foundation (fallback เป็น `ffmpeg` หรือ `.wav` บน Windows N)
  - **Linux:** ยังไม่รองรับการอัดเสียงสด แต่ใช้ฟีเจอร์ **นำเข้าไฟล์เสียง (Import Audio File)** ถอดเสียง สรุปประชุม และส่งออก PDF ได้ตามปกติ
- **อัดเสียงได้ทีละ 1 ห้องประชุม:** รองรับการบันทึกเสียงพร้อมกันได้ครั้งละ 1 session เท่านั้น ต้องกด Stop ก่อนเริ่มอัดประชุมใหม่
- **Native File/Folder Picker:** ตัวเลือกโฟลเดอร์และไฟล์โลโก้แบบ Native ทำงานได้สมบูรณ์ทั้งบน **macOS** (ผ่าน `osascript`) และ **Windows** (ผ่าน PowerShell `FolderBrowserDialog` / `OpenFileDialog`) ส่วนบน Linux รองรับ `zenity`/`kdialog` หรือกรอก Path ภายในแอป

### 2. การถอดเสียงและขนาดไฟล์เสียง (Transcription & Audio Limits)

- **Antigravity Native (และปุ่มสรุปประชุมแบบไม่ต้องเปิดแชท):**
  - รองรับการรันอัตโนมัติในเบื้องหลังผ่าน **Antigravity CLI (`agy`)** ทั้งจากแถบซ้าย (Global View) และ Side Pane โดยไม่ต้องเปิดแชทหรือพิมพ์ข้อความนำ (แสดงสถานะสดทีละขั้นพร้อมแผงเปิด/ปิด Log และกดยกเลิกได้จริง)
  - หากเครื่องยังไม่ได้ติดตั้งหรือล็อกอิน `agy` CLI สามารถกดปุ่ม **"ติดตั้ง & ล็อกอิน agy"** ในหน้าแอปหรือ Settings เพื่อเปิด Terminal ติดตั้งและเข้าสู่ระบบใน 1 ขั้นตอน (หรือใน Side Pane จะ fallback ส่งเข้าแชทปัจจุบันและสลับเป็นแชท Background อัตโนมัติหากส่งไม่สำเร็จ)
- **Local Offline Whisper (`whisper.cpp`):**
  - Prebuilt `whisper-cli` ที่แนบมาใน Plugin รองรับ **macOS 13.0+ (`arm64` + `x86_64`)** ส่วนบน **Windows** สามารถรัน `npm run setup` เพื่อให้สคริปต์ดาวน์โหลด official `whisper-cli.exe` ลง `plugin-data/bin/` อัตโนมัติ (หรือติดตั้งเองแล้วระบุ `WHISPER_CLI_PATH`) สำหรับ **Linux** ให้ติดตั้ง `whisper-cli` และ `ffmpeg` เอง
  - แยกผู้พูดอัตโนมัติได้เฉพาะระดับ **2 แชนแนล** (`Me` จากไมค์ vs `Participant` จากเสียงระบบ) ยังไม่ได้ทำ Voiceprint Speaker Diarization แยกรายบุคคลหลายคนในแชนแนลเสียงระบบ
  - ไฟล์เสียงที่นำเข้าจากภายนอก (Audio Import) จะถูกจัดเป็นแชนแนลเดียว (`Speaker`)
- **Gemini API (Cloud STT):**
  - ไฟล์เสียงแต่ละ Chunk ต้องมีขนาดไม่เกิน **19 MB** (ข้อจำกัด inline payload) หากนำเข้าไฟล์เสียงที่ใหญ่เกิน 19 MB แนะนำให้แบ่งไฟล์ ลดค่า `chunkSeconds` หรือสลับไปใช้ Antigravity Native / Local Whisper แทน
  - มีการส่งไฟล์เสียงไปยัง Google Gemini API จึงไม่เหมาะกับประชุมที่มีนโยบายห้ามส่งเสียงออกนอกเครื่อง
- **การเล่นไฟล์เสียงภายในแอป (In-App Playback):**
  - จำกัดขนาดไฟล์เสียงที่โหลดเล่นแบบ inline ไว้สูงสุด **25 MB ต่อไฟล์** เพื่อป้องกัน Payload ของ MCP App เกินขนาด (หากไฟล์ใหญ่กว่านี้ยังสามารถเปิดฟังผ่าน Finder / โปรแกรมเล่นเสียงของเครื่องได้)

### 3. การส่งออกรายงาน PDF (PDF Export)

- **Built-in ไร้เบราว์เซอร์ 100% ทุกแพลตฟอร์ม:** การสร้าง `report.pdf` ใช้ Pure-JS **`pdfmake`** ที่บันเดิลไว้ล่วงหน้า (`scripts/meeting/vendor/pdf-engine.mjs`, ~708 KB) ร่วมกับ `Intl.Segmenter('th')` ใน Node.js 20+ เพื่อตัดคำภาษาไทยอัตโนมัติ — **ไม่ต้องมี Google Chrome, Brave, Microsoft Edge หรือ Chromium**, ไม่ต้องรัน `npm install` ที่ root และเรนเดอร์เสร็จภายในเสี้ยววินาทีแบบออฟไลน์ 100%
- **ฟอนต์ภาษาไทยและโค้ดในตัว (Zero-Setup):** บันเดิลฟอนต์ `IBM Plex Sans Thai` (Regular/SemiBold/Bold) และ `IBM Plex Mono` (`.ttf`, รวม ~473 KB) ไว้ใน `assets/fonts/` พร้อมใช้งานทันทีทุก OS (สลับใช้ Mono เฉพาะข้อความ ASCII เช่น timestamp/โค้ดอังกฤษ และตกกลับมาใช้ฟอนต์ไทยอัตโนมัติเมื่อมีภาษาไทยปน)
- **เงื่อนไขไฟล์และข้อควรทราบ:**
  - ต้องมีไฟล์สรุป `summary.md` ก่อนจึงจะส่งออก PDF ได้
  - โลโก้องค์กรรองรับ **`.png`, `.jpg`, `.jpeg`, `.svg`** ขนาดไม่เกิน **2 MB** *(หากตั้งค่าไฟล์ `.webp` ค้างจากเวอร์ชันเดิม หรือไฟล์ SVG มีโครงสร้างซับซ้อนเกินไป ระบบจะข้ามโลโก้พร้อมแจ้งเตือนโดยไม่ทำให้การสร้าง PDF ล้มเหลว)*
  - Emoji สีที่ไม่มีในฟอนต์ TTF จะถูกแทนที่ด้วยสัญลักษณ์ข้อความ (เช่น `[OK]`, `[!]`, `[X]`) หรือตัดออกอัตโนมัติเพื่อป้องกันตัวอักษรสี่เหลี่ยม (`□`) และวาด Checkbox/Badge เป็น Vector โดยตรง
  - ฟอนต์ `IBM Plex Sans Thai` ไม่มีไฟล์ตัวเอียง (Italic) แยก จึงแสดงข้อความ `*italic*` ด้วยโทนสีเน้นแทนตัวเอียงแท้

### 4. การจัดเก็บข้อมูลและพื้นที่ดิสก์ (Storage & Git Hygiene)

- ข้อมูลการประชุมเก็บไว้ใน `<projectPath>/docs/meetings/<meeting-id>/` โดยแอปจะเพิ่มกฎ `.gitignore` ให้โปรเจกต์อัตโนมัติสำหรับไฟล์เสียงดิบ (`docs/meetings/**/audio/`, `*.wav`, `*.m4a`, `*.mp3`, `*.ogg`, `*.webm`, `*.flac`) และ `docs/meetings/**/report.pdf` — **ห้าม `git add -f` ไฟล์เสียงดิบเข้า Repository**

---

## คำสั่งสำหรับนักพัฒนาและ Maintainer

*(ต้องการ `xcode-select --install` สำหรับ `build:native`, `Go 1.22+` สำหรับ `build:native:win`, และ `cmake` สำหรับ `build:whisper`)*

```bash
npm run build         # ติดตั้ง Dependencies และ Build UI (apps/meeting-studio/dist/index.html)
npm run build:ui      # Build เฉพาะ UI (กรณีติดตั้ง node_modules ของ UI แล้ว)
npm run build:native      # คอมไพล์ Universal meeting-audio-capture (arm64 + x86_64, macOS 13.0+)
npm run build:native:win  # Cross-compile meeting-audio-capture-win-x64.exe (Pure Go, Windows 10/11)
npm run build:pdf         # บันเดิล standalone pdfmake engine ลง scripts/meeting/vendor/pdf-engine.mjs
npm run test:native:win   # รัน Go unit tests ของ Windows Native Recorder
npm run build:whisper     # คอมไพล์ Static Universal whisper-cli (arm64 + x86_64, macOS 13.0+, Metal embedded)
node scripts/setup.mjs --rebuild --no-whisper # บังคับ Build UI + Native Recorder ใหม่พร้อมกัน
npm run dev:ui        # รัน UI Dev Server (Vite)
npm run typecheck     # ตรวจสอบ TypeScript ของฝั่ง UI
npm run lint          # ตรวจสอบ ESLint ของฝั่ง UI
npm test              # รันชุดทดสอบทั้งฝั่ง Server (node:test) และ UI (vitest)
npm run check:version # ตรวจสอบว่าเลขเวอร์ชันใน plugin.json / package.json / UI ตรงกันและมี dist/index.html
npm run release -- patch --dry-run # ดูตัวอย่างการอัปเดตเวอร์ชันและ CHANGELOG.md ก่อนออกรุ่นจริง
```

### การจัดการเวอร์ชันและออกรุ่น (Version Control & Release Workflow)

เนื่องจาก `agy plugin install https://github.com/cakem2050/along-meeting` จะดึงโค้ดจากกิ่ง `main` โดยตรง โปรเจกต์นี้จึงใช้แนวทาง **Feature Branch + Stable `main` + Semantic Versioning (`vX.Y.Z`)**:

1. **พัฒนางานบน Feature Branch:** แตกกิ่งใหม่เสมอ (เช่น `feat/...` หรือ `fix/...`) เพื่อไม่ให้โค้ดที่ยังไม่เสร็จหลุดไปที่กิ่ง `main` (รัน `npm run build:native` / `build:native:win` และ commit binary เฉพาะเมื่อแก้ไขโค้ด native จริงเท่านั้น)
2. **ตรวจ CI & Merge เข้า `main`:** เมื่อเปิด Pull Request เข้า `main` ตัว GitHub Actions (`.github/workflows/ci.yml`) จะรัน `check:version`, `typecheck`, `lint`, `npm test` และ `test:native:win` ให้อัตโนมัติ
3. **ออกรุ่นใหม่ด้วยคำสั่งเดียว (`npm run release`):**
   - ตัวอย่าง (ดูพรีวิวก่อนโดยยังไม่แก้ไฟล์):
     ```bash
     npm run release -- patch --dry-run
     ```
   - ออกรุ่นจริง (`patch` = แก้บั๊ก, `minor` = เพิ่มฟีเจอร์, `major` = breaking change):
     ```bash
     npm run release -- patch
     ```
   - สคริปต์จะอัปเดตเลขเวอร์ชันให้ตรงกันทั้ง `plugin.json`, `package.json`, `apps/meeting-studio/package.json`, rebuild UI (`apps/meeting-studio/dist/index.html`), รัน test/lint/typecheck/`agy plugin validate --strict`, อัปเดต [CHANGELOG.md](CHANGELOG.md) (รองรับทั้ง Conventional Commits และ `[Add]:` / `[Fix]:` / `[Edit]:`), สร้าง commit `[Release]: vX.Y.Z` และติด annotated tag `vX.Y.Z`
4. **Push ขึ้น GitHub เพื่อสร้าง GitHub Release อัตโนมัติ:**
   ```bash
   git push origin main --follow-tags
   ```
   เมื่อ push tag `v*` ตัว `.github/workflows/release.yml` จะตรวจความถูกต้อง, ดึง Release Notes จาก `CHANGELOG.md`, แพ็กไฟล์ `along-meeting-vX.Y.Z.zip` พร้อม `SHA256SUMS.txt` และเผยแพร่เป็น GitHub Release ให้อัตโนมัติ
