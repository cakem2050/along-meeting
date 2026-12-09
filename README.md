# Along Meeting

Standalone Antigravity Plugin & MCP App สำหรับ **บันทึกเสียงประชุม ถอดเสียงเป็นข้อความ สรุปรายงานการประชุม (MOM) และส่งออก Executive A4 PDF** บน macOS โดยไม่ต้องติดตั้ง Virtual Audio Driver เพิ่ม (ไม่ต้องใช้ BlackHole) และพร้อมใช้งานแบบ **Zero-Setup** (ไม่ต้องติดตั้ง `xcode-select` หรือ Homebrew บนเครื่องผู้ใช้)

---

## ความสามารถหลัก (Features)

- **macOS Dual-Channel Capture:** บันทึก **System Audio** (`ScreenCaptureKit`) + **Microphone** (`AVAudioEngine`) พร้อมกัน รองรับ Pause / Resume / Mute Mic, แถบควบคุมบน macOS Menu Bar, แบ่งไฟล์เสียงแบบ Crash-safe WAV Chunks และอัดเพิ่มเติมหลายรอบ (Multi-round) ในห้องประชุมเดิมได้
- **Audio File Import:** นำเข้าไฟล์เสียง `.m4a`, `.mp3`, `.wav`, `.ogg`, `.webm`, `.flac`, `.aac`, `.caf` เข้า `docs/meetings/<meeting-id>/audio/`
- **3 โหมดถอดเสียง (Selectable STT Engines):**
  - **Antigravity Native (ค่าเริ่มต้น — Zero-Config):** ให้ Antigravity Agent วิเคราะห์เสียงและสรุปโดยตรง ไม่ต้องตั้งค่า API Key หรือดาวน์โหลดโมเดลเพิ่ม
  - **Local Offline (`whisper.cpp`):** ประมวลผลบนเครื่อง 100% ด้วย Prebuilt Universal `whisper-cli` (รองรับ Metal GPU บน Apple Silicon) + โมเดล `ggml-large-v3-turbo-q5_0.bin` แยกแชนแนลไมค์ (`Me`) กับเสียงระบบ (`Participant`) อัตโนมัติ เหมาะกับประชุมที่ติด NDA
  - **Gemini API (Optional Cloud STT):** ใช้ `GEMINI_API_KEY` ของผู้ใช้เอง (ค่าเริ่มต้น `gemini-2.5-flash`)
- **Multi-Template Summarization & Executive A4 PDF:** รองรับ 4 รูปแบบสรุป (`General MOM`, `Client Discovery`, `Standup / Sprint`, `Tech Review`), ไฮไลต์ Live Bookmarks/Notes และสร้างรายงาน **Executive A4 PDF** (`report.pdf`) อัตโนมัติ (ปรับแต่งชื่อองค์กร โลโก้ ข้อความท้ายกระดาษ และแนบ Full Transcript ได้)
- **Soft Downstream Integration:** ใช้งานแบบ Standalone ได้ 100% (`transcript.md`, `summary.md`, `report.pdf`) และส่งต่อ Action Items / Requirements ไปยัง `prd-requirement`, PM Workspace, ClickUp หรือ Google Sheets แบบมี Preview ยืนยันก่อนเขียนจริงได้หากติดตั้ง Plugin เหล่านั้นไว้

---

## ข้อกำหนดของระบบ (Prerequisites)

| ส่วนประกอบ | ข้อกำหนด | หมายเหตุ |
| :--- | :--- | :--- |
| **Node.js** | `>= 20.0.0` | จำเป็นสำหรับรัน MCP Server (ใช้ Node built-in ล้วน ไม่ต้อง `npm install`) |
| **Antigravity** | เวอร์ชันที่รองรับ MCP Apps & Plugins | ใช้โหลด Plugin และเปิดหน้าต่าง Along Meeting |
| **ระบบปฏิบัติการ (อัดเสียงสด)** | **macOS 13.0 (Ventura) ขึ้นไป** (Apple Silicon & Intel) | แนบ Prebuilt Universal Binary (`arm64` + `x86_64`) มาพร้อม Plugin แล้ว — **ไม่ต้องลง `xcode-select`** |
| **Local Offline Whisper (ทางเลือก)** | พื้นที่ว่างประมาณ **600 MB+** | แนบ Prebuilt Universal `whisper-cli` มาให้แล้ว (macOS 13+) — **ไม่ต้องลง Homebrew** แค่รัน `npm run setup` เพื่อดาวน์โหลดไฟล์โมเดล (~574 MB) ครั้งเดียว |
| **ตัวแปลงเสียง (Audio Converter)** | macOS ใช้ `afconvert` ในเครื่องได้เลย / Windows & Linux ต้องมี **`ffmpeg`** | ใช้แปลงไฟล์เสียงนำเข้าที่ไม่ใช่ `.wav` เป็น WAV 16kHz mono สำหรับ Local Whisper |
| **ส่งออก PDF (ทางเลือก)** | **Google Chrome**, **Brave**, **Microsoft Edge** หรือ **Chromium** | ใช้โหมด Headless ในการเรนเดอร์ `report.pdf` |

> **สำหรับ Maintainer / นักพัฒนาเท่านั้น:** `xcode-select --install` (`swiftc`) และ `cmake` จำเป็นเฉพาะเมื่อต้องการแก้ไขโค้ด Swift หรือคอมไพล์ Prebuilt Binary ใหม่เอง

---

## คู่มือการติดตั้ง (Installation & Setup)

### 1. เชื่อมต่อ Plugin เข้ากับ Antigravity (พร้อมใช้งานทันที — Zero-Setup)

Clone หรือวางโฟลเดอร์ `along-meeting` ไว้บนเครื่อง แล้วสร้าง Symlink (หรือคัดลอกโฟลเดอร์) ไปยังไดเรกทอรี Plugins ของ Antigravity:

```bash
mkdir -p ~/.gemini/config/plugins
ln -s /path/to/along-meeting ~/.gemini/config/plugins/along-meeting
```

จากนั้นรีสตาร์ทหรือรีโหลด Antigravity แล้วเปิด **Along Meeting** (จากแถบด้านข้างหรือพิมพ์สั่ง *"เปิด Along Meeting"*) ก็สามารถเริ่มใช้งานโหมด **Antigravity Native** ได้ทันทีโดยไม่ต้องรันคำสั่ง build หรือติดตั้งเครื่องมือเสริมใดๆ

### 2. อนุญาตสิทธิ์บน macOS (เฉพาะการอัดเสียงสด)

กดขอสิทธิ์จากหน้าแบนเนอร์/Settings ภายในแอป หรือเปิดสิทธิ์ด้วยตนเองที่ **System Settings > Privacy & Security**:
- **Microphone** — สำหรับอัดเสียงไมโครโฟน
- **Screen & System Audio Recording** — สำหรับจับเสียงระบบผ่าน `ScreenCaptureKit`
- *(หลังเปิดสิทธิ์ Screen & System Audio Recording ครั้งแรก macOS มักต้องให้ **Quit & Reopen Antigravity** ก่อนสิทธิ์จึงจะมีผล)*

### 3. เปิดใช้โหมด Local Offline Whisper (ทางเลือก — สำหรับประชุมติด NDA)

เนื่องจาก Plugin แนบ Prebuilt Universal `whisper-cli` (`arm64` + `x86_64`, `macOS 13.0+`) ไว้ใน `scripts/meeting/bin/whisper-cli` แล้ว คุณเพียงรันคำสั่งนี้ครั้งเดียวเพื่อดาวน์โหลดไฟล์โมเดล `ggml-large-v3-turbo-q5_0.bin` (~574 MB) ไปไว้ที่ `~/.gemini/config/plugin-data/along-meeting/models/`:

```bash
cd /path/to/along-meeting
npm run setup
```

- คำสั่งนี้จะใช้ Prebuilt UI, Prebuilt `meeting-audio-capture` และ Prebuilt `whisper-cli` ที่มีอยู่โดยอัตโนมัติ (ไม่รัน `npm install`, ไม่ใช้ `swiftc`, ไม่ใช้ Homebrew) และใช้ `curl` ที่มากับ macOS ดาวน์โหลดเฉพาะไฟล์โมเดล
- หลังดาวน์โหลดเสร็จ สามารถเลือกสลับโหมดเป็น **Local Offline (whisper.cpp)** ได้ในหน้า Settings หรือก่อนกดวิเคราะห์เสียง

### 4. การตั้งค่าเพิ่มเติม (Optional)

สามารถปรับแต่งได้จากหน้า **Settings** ภายในแอป (บันทึกที่ `~/.gemini/config/plugin-data/along-meeting/meeting-config.json` ด้วยสิทธิ์ไฟล์ `0600`) หรือกำหนดผ่าน Environment Variables:

- `WHISPER_CLI_PATH` — ระบุ Path ของ `whisper-cli` / `whisper-cpp` เอง (เช่น บน Windows / Linux)
- `WHISPER_MODEL_PATH` — ระบุ Path ของไฟล์โมเดล Whisper (`.bin`) เอง
- `GEMINI_API_KEY` — เปิดใช้โหมด Gemini API Cloud STT (หรือกรอกใน Settings ของแอป)
- `ALONG_MEETING_BROWSER_PATH` หรือ `CHROME_PATH` — ระบุ Path ของเบราว์เซอร์ตระกูล Chromium สำหรับสร้าง PDF หากไม่ได้ติดตั้งในตำแหน่งมาตรฐาน

### คำสั่งสำหรับนักพัฒนาและ Maintainer (Development & Maintainer Commands)

*(ต้องการ `xcode-select --install` สำหรับ `build:native` และ `cmake` สำหรับ `build:whisper`)*

```bash
npm run build        # ติดตั้ง Dependencies และ Build UI (apps/meeting-studio/dist/index.html)
npm run build:ui     # Build เฉพาะ UI (กรณีติดตั้ง node_modules ของ UI แล้ว)
npm run build:native # คอมไพล์ Universal meeting-audio-capture (arm64 + x86_64, macOS 13.0+)
npm run build:whisper# คอมไพล์ Static Universal whisper-cli (arm64 + x86_64, macOS 13.0+, Metal embedded)
node scripts/setup.mjs --rebuild --no-whisper # บังคับ Build UI + Native Recorder ใหม่พร้อมกัน
npm run dev:ui       # รัน UI Dev Server (Vite)
npm run typecheck    # ตรวจสอบ TypeScript ของฝั่ง UI
npm run lint         # ตรวจสอบ ESLint ของฝั่ง UI
npm test             # รันชุดทดสอบทั้งฝั่ง Server (node:test) และ UI (vitest)
```

---

## ข้อจำกัดและข้อควรทราบ (Limitations & Known Constraints)

### 1. ระบบปฏิบัติการและการบันทึกเสียงสด (OS & Live Capture)

- **บันทึกเสียงสดได้เฉพาะ macOS (macOS 13.0+):** ตัวอัดเสียง Dual-Channel (`ScreenCaptureKit` + `AVAudioEngine`) รองรับเฉพาะ macOS (`arm64` และ `x86_64`) เท่านั้น บน **Windows และ Linux** จะไม่สามารถกดอัดเสียงสดได้ แต่ยังใช้ฟีเจอร์ **นำเข้าไฟล์เสียง (Import Audio File)** ถอดเสียง สรุปประชุม และส่งออก PDF ได้ตามปกติ
- **macOS Gatekeeper / Quarantine (กรณีแชร์เป็นไฟล์ Zip หรือ AirDrop):** Prebuilt binaries ใน `scripts/meeting/bin/` ถูก Ad-hoc signed (`codesign -s -`) ซึ่งใช้งานได้ทันทีเมื่อติดตั้งผ่าน `git clone`, แต่หากดาวน์โหลดเป็นไฟล์ `.zip` ผ่านเบราว์เซอร์หรือส่งผ่าน AirDrop แล้ว macOS บล็อกการรัน ให้ปลด quarantine ด้วยคำสั่ง:
  ```bash
  xattr -dr com.apple.quarantine /path/to/along-meeting/scripts/meeting/bin/
  ```
- **ต้องมีหน้าจอ (Display) เชื่อมต่ออยู่:** `ScreenCaptureKit` ต้องอ้างอิง Display อย่างน้อย 1 จอในการสร้างสตรีมจับเสียงระบบ จึงไม่สามารถอัด System Audio บนเครื่อง macOS แบบ Headless ที่ไม่มีจอหรือ Virtual Display ได้
- **ต้องขอสิทธิ์ Screen Recording แม้ไม่ได้อัดวิดีโอ:** เป็นข้อกำหนดระดับระบบปฏิบัติการของ macOS สำหรับ `ScreenCaptureKit` (แอปตั้งค่าเฟรมวิดีโอไว้ที่ `2×2 px` และบันทึกเฉพาะข้อมูลเสียง)
- **อัดเสียงได้ทีละ 1 ห้องประชุม:** รองรับการบันทึกเสียงพร้อมกันได้ครั้งละ 1 session เท่านั้น ต้องกด Stop ก่อนเริ่มอัดประชุมใหม่
- **Native File/Folder Picker:** ตัวเลือกโฟลเดอร์และไฟล์โลโก้แบบ Native ทำงานได้สมบูรณ์บน macOS (ผ่าน `osascript`) บน Windows/Linux บางส่วนอาจต้องใช้ตัวเลือกโฟลเดอร์ภายในแอปหรือกรอก Path ของไฟล์ภาพโดยตรง

### 2. การถอดเสียงและขนาดไฟล์เสียง (Transcription & Audio Limits)

- **Local Offline Whisper (`whisper.cpp`):**
  - Prebuilt `whisper-cli` ที่แนบมาใน Plugin รองรับเฉพาะ **macOS 13.0+ (`arm64` + `x86_64`)** (Apple Silicon ใช้ Metal GPU อัตโนมัติ, Intel ใช้ Apple Accelerate/CPU) ส่วนบน **Windows / Linux** ต้องติดตั้ง `whisper-cli` และ `ffmpeg` เองแล้วระบุ `WHISPER_CLI_PATH`
  - ไฟล์โมเดล `ggml-large-v3-turbo-q5_0.bin` (~574 MB) ไม่ได้รวมอยู่ใน Git Repo ต้องรัน `npm run setup` เพื่อดาวน์โหลดลงเครื่องครั้งเดียวก่อนใช้โหมด Local Whisper
  - แยกผู้พูดอัตโนมัติได้เฉพาะระดับ **2 แชนแนล** (`Me` จากไมค์ vs `Participant` จากเสียงระบบ) ยังไม่ได้ทำ Voiceprint Speaker Diarization แยกรายบุคคลหลายคนในแชนแนลเสียงระบบ
  - ไฟล์เสียงที่นำเข้าจากภายนอก (Audio Import) จะถูกจัดเป็นแชนแนลเดียว (`Speaker`)
- **Gemini API (Cloud STT):**
  - ไฟล์เสียงแต่ละ Chunk ต้องมีขนาดไม่เกิน **19 MB** (ข้อจำกัด inline payload) หากนำเข้าไฟล์เสียงที่ใหญ่เกิน 19 MB แนะนำให้แบ่งไฟล์ ลดค่า `chunkSeconds` หรือสลับไปใช้ Local Whisper แทน
  - มีการส่งไฟล์เสียงไปยัง Google Gemini API จึงไม่เหมาะกับประชุมที่มีนโยบายห้ามส่งเสียงออกนอกเครื่อง
- **Antigravity Native:**
  - การส่งงานวิเคราะห์/สรุปแบบอัตโนมัติในเบื้องหลัง (Background Conversation จากโหมด Global View) ต้องอาศัย Antigravity ConversationService (`ANTIGRAVITY_LS_ADDRESS` และ `ANTIGRAVITY_CSRF_TOKEN`) ซึ่ง Antigravity จะส่งให้ MCP Server อัตโนมัติ หากไม่พร้อมใช้งานสามารถคัดลอก Prompt ที่แอปสร้างให้ไปวางในแชตได้โดยตรง
- **การเล่นไฟล์เสียงภายในแอป (In-App Playback):**
  - จำกัดขนาดไฟล์เสียงที่โหลดเล่นแบบ inline ไว้สูงสุด **25 MB ต่อไฟล์** เพื่อป้องกัน Payload ของ MCP App เกินขนาด (หากไฟล์ใหญ่กว่านี้ยังสามารถเปิดฟังผ่าน Finder / โปรแกรมเล่นเสียงของเครื่องได้)

### 3. การส่งออกรายงาน PDF (PDF Export)

- **ต้องมีเบราว์เซอร์ตระกูล Chromium:** การสร้าง `report.pdf` ใช้คำสั่ง `--headless=new --print-to-pdf` ผ่าน Google Chrome, Brave, Microsoft Edge หรือ Chromium เท่านั้น (ยังไม่รองรับ Safari หรือ Firefox)
- **ฟอนต์ภาษาไทยใน PDF:** หากไม่ได้ติดตั้ง `apps/meeting-studio/node_modules` (เช่น ใช้งานแบบ Zero-Setup) PDF จะใช้ฟอนต์ระบบของเครื่องแทนโดยอัตโนมัติ (เช่น `Sukhumvit Set` / `Thonburi` บน macOS) แทนฟอนต์ `@fontsource/ibm-plex-sans-thai`
- **เงื่อนไขไฟล์และ Timeout:**
  - ต้องมีไฟล์สรุป `summary.md` ก่อนจึงจะส่งออก PDF ได้
  - โลโก้องค์กรรองรับเฉพาะ `.png`, `.jpg`, `.jpeg`, `.svg`, `.webp` ขนาดไม่เกิน **2 MB**
  - เวลาในการเรนเดอร์ PDF จำกัดไว้ที่ **45 วินาที** (การแนบ Full Transcript ที่ยาวมากอาจใช้เวลาเรนเดอร์นานขึ้น)

### 4. การจัดเก็บข้อมูลและพื้นที่ดิสก์ (Storage & Git Hygiene)

- ข้อมูลการประชุมเก็บไว้ใน `<projectPath>/docs/meetings/<meeting-id>/` โดยแอปจะเพิ่มกฎ `.gitignore` ให้โปรเจกต์อัตโนมัติสำหรับไฟล์เสียงดิบ (`docs/meetings/**/audio/`, `*.wav`, `*.m4a`, `*.mp3`, `*.ogg`, `*.webm`, `*.flac`) และ `docs/meetings/**/report.pdf` — **ห้าม `git add -f` ไฟล์เสียงดิบเข้า Repository**
- ไฟล์เสียงดิบแบบ WAV 16kHz mono อาจใช้พื้นที่ดิสก์สะสมเมื่ออัดประชุมต่อเนื่องหลายชั่วโมง หลังได้ `transcript.md` และ `summary.md` ครบถ้วนแล้ว สามารถกด **"ลบเฉพาะไฟล์เสียง"** ในแอปเพื่อคืนพื้นที่ได้
