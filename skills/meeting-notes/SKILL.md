---
name: meeting-notes
description: >-
  Record, transcribe, and summarize meetings with Along Meeting (MCP App) — supports
  macOS & Windows Dual-Channel System Audio + Mic capture, audio file import, Local Offline Whisper
  (whisper.cpp) or Antigravity Native audio analysis, Multi-Template MOM generation
  (General MOM, Client Discovery, Standup/Sprint, Tech Review), and optional Human-in-the-loop
  handoff to PRD, PM Workspace, ClickUp, or Google Sheets.
---

# Along Meeting & Summarizer (`meeting-notes`)

สกิลสำหรับบันทึกเสียงประชุม ถอดเสียงเป็นข้อความ และสรุปรายงานการประชุมของทีมผ่าน **Along Meeting** ใช้งานได้อิสระ 100% (`transcript.md` + `summary.md` + Export Markdown) และสามารถส่งต่อ Action Items / Requirements ไปยัง Pipeline ปลายน้ำ (เช่น `prd-requirement`, `PM Workspace` / `ClickUp`, หรือ `Google Sheet`) ได้อัตโนมัติหากมี Plugin เหล่านั้นติดตั้งอยู่ในเครื่อง

---

## 1. เมื่อไหร่ให้ใช้สกิลนี้

- ผู้ใช้สั่ง **เปิด Along Meeting / อัดเสียงประชุม / นำเข้าไฟล์เสียงประชุม** ➔ เรียก MCP tool `ui_preview_meeting_studio` พร้อมส่ง `projectPath` ของ workspace ปัจจุบัน
- ผู้ใช้ส่งงานมาจากปุ่ม **"วิเคราะห์เสียง (Native)"** หรือ **"สรุปประชุมด้วย Agent"** ใน Along Meeting
- ผู้ใช้ต้องการ **สรุปไฟล์เสียงหรือ Transcript** ใน `docs/meetings/<meeting-id>/` หรือส่งต่อ Action Items / Requirements ไปยังระบบงานปลายน้ำ

---

## 2. โหมดการถอดเสียง (Selectable STT)

1. **Local Offline (`whisper.cpp` + `ggml-large-v3-turbo-q5_0.bin`)**:
   - รันบนเครื่อง 100% ไม่ส่งไฟล์เสียงออกนอกเครื่อง (เหมาะสำหรับประชุมติด NDA/ความลับสูง)
   - แยกแชนแนลอัตโนมัติ: ไมค์ (`Me`) vs เสียงระบบ (`Participant`)
   - ได้ไฟล์ `docs/meetings/<id>/transcript.md` แล้วค่อยให้ Agent สรุปเฉพาะข้อความ
2. **Antigravity Native (Zero-Config Audio Analysis)**:
   - ใช้เมื่อต้องการความแม่นยำภาษาไทยปนศัพท์เทคนิคอังกฤษสูงสุดโดยไม่ต้องตั้งค่า API Key เพิ่ม
   - **ขั้นตอนของ Agent:**
     1. อ่านไฟล์เสียงทีละ Chunk ตามลำดับด้วย `read_file` (`docs/meetings/<id>/audio/chunk-001-mix.m4a`, ...)
     2. ถอดความพูดพร้อม Timestamp และระบุผู้พูด (อิง Speaker Mapping จาก `meeting_get`)
     3. บันทึก Transcript ผ่าน MCP tool `meeting_save_transcript` (`engine: "antigravity_native"`, ส่ง `segments` ครบถ้วน)
     4. ดำเนินการสรุปตาม Template ในข้อ 3 และบันทึกผ่าน `meeting_save_summary`
3. **Optional Cloud STT (Gemini API)**:
   - หากผู้ใช้ตั้งค่า `GEMINI_API_KEY` ไว้ใน Along Meeting Settings ระบบจะถอดเสียงและแยกผู้พูดให้เป็น `transcript.md` ก่อน แล้วส่งให้ Agent สรุป

---

## 3. กฎการสรุปประชุมตาม 4 Templates (`summary.md`)

**หลักการสำคัญทุก Template:**
- เขียนสรุปเป็น **ภาษาไทยที่กระชับ ชัดเจน** โดย **คงศัพท์เทคนิคภาษาอังกฤษ** (เช่น API, Endpoint, Database, Sprint, PR, GeoJSON, RBAC) ตามที่ทีมใช้จริง
- **ต้องนำ Bookmarks / Live Notes** ที่ผู้ใช้จดไว้ระหว่างอัดมาตรวจสอบและไฮไลต์ในหัวข้อที่เกี่ยวข้องเสมอ พร้อมอ้างอิง Timestamp `[MM:SS]`
- **ห้ามเดาหรือแต่งเติมมติ/เจ้าของงานที่ไม่ได้พูดในที่ประชุม** — หากไม่ระบุ Owner หรือ Deadline ให้ใส่ `TBD` และยกไปไว้ใน `Open Questions`
- บันทึกผลสรุปผ่าน MCP tool `meeting_save_summary` โดยส่งทั้ง `markdown`, `decisions[]`, และ `actionItems[{ title, owner, dueDate, priority }]` เพื่อให้ Along Meeting แสดงการ์ด Action Items, ปุ่มส่งต่อ และ **สร้างรายงาน Executive A4 PDF (`docs/meetings/<id>/report.pdf`) ให้อัตโนมัติ**
- หากต้องการสร้างรายงาน PDF ใหม่หรือแนบ Transcript เต็มเป็นภาคผนวก สามารถเรียก MCP tool `meeting_export_pdf` (ส่ง `includeTranscript: true` ได้ตามต้องการ) หรือกดปุ่ม **ส่งออก PDF / เปิด PDF / แสดงใน Finder** ในหน้า Summary ของ Along Meeting ได้ทันที (ตั้งค่าชื่อองค์กร / โลโก้ / ข้อความท้ายกระดาษเพิ่มเติมได้ใน Settings)

### Template A: `general_mom` (General MOM)
```markdown
# สรุปการประชุม: <ชื่อประชุม>
- **วันที่:** <YYYY-MM-DD> | **ระยะเวลา:** <MM:SS> | **ผู้เข้าร่วม:** <รายชื่อจาก Speaker Map>

## 1. Executive Summary
- (3–5 ประเด็นหลักของที่ประชุม)

## 2. Key Decisions (มติที่ประชุม)
- **[MM:SS]** ...

## 3. Action Items
| งาน (Task) | ผู้รับผิดชอบ (Owner) | กำหนดส่ง (Due) | ความสำคัญ | อ้างอิงเวลา |
| :--- | :--- | :--- | :--- | :--- |

## 4. Bookmarks & Key Highlights
- ...

## 5. Open Questions / Risks
- ...
```

### Template B: `client_discovery` (Client Requirement Discovery)
- **Business Goal & Problem Statement**
- **Target User Roles & Permissions**
- **Functional Requirements (แยกตาม Module — ยึดกฎ Path-Agnostic ไม่คิด URL/API path เอง)**
- **Non-Functional Constraints & Integrations (External Systems, Security, Compliance)**
- **Bookmarks & Customer Quotes (`[MM:SS]`)**
- **Open Questions to Clarify with Client**
- **Next Action Items**

### Template C: `standup_sprint` (Standup / Sprint Planning)
- **Sprint Goal / Context**
- **Completed & Progress Updates**
- **Blockers & Risks (พร้อมผู้ปลดล็อก)**
- **Committed / New Tasks (ตาราง Task, Owner, Priority, Estimate/Due)**
- **Decisions & Scope Changes**

### Template D: `tech_review` (Technical / Architecture Review)
- **Problem Context & Motivation**
- **Options & Trade-offs Discussed**
- **Architectural Decisions (ADR Summary)**
- **Impact Analysis (Database / API / Frontend / Infra / Security)**
- **Follow-up Engineering Action Items & Risks**

---

## 4. การส่งต่อ Pipeline ปลายน้ำ (Optional Integration & Human-in-the-Loop Gate)

**กฎเหล็ก:** ห้ามสร้าง Task ใน ClickUp/PM Workspace หรือเขียนแถวลง Google Sheet อัตโนมัติโดยไม่ให้ผู้ใช้ตรวจสอบ Preview ก่อนเสมอ! หากเครื่องผู้ใช้ไม่ได้ติดตั้ง Plugin ปลายน้ำ ให้ส่งออกเป็น Markdown / ตาราง Action Items แทนอย่างเรียบร้อย

1. **ส่งต่อไปร่าง PRD (`prd-requirement` — ถ้ามี):**
   - หากมีสกิล `prd-requirement` ให้โหลดใช้ร่วมกับ `summary.md` + `transcript.md` เพื่อร่าง PRD / User Stories และ Open Questions ให้ผู้ใช้ยืนยัน (หากไม่มี ให้ร่างโครง PRD เป็น Markdown ใน `docs/` แทน)
2. **แตก Action Items เข้า PM Workspace / ClickUp (ถ้ามี):**
   - ดึง `actionItems` จาก `summary.md` / `meeting_get`
   - แสดงตาราง Preview (Title, Assignee, Priority, Due Date, Target List) ให้ผู้ใช้ยืนยัน
   - เมื่อผู้ใช้ยืนยันแล้ว เรียก `pm_create_task` หรือ `clickup_create_task` ตามเครื่องมือที่มีในเครื่อง
3. **ซิงค์ Requirement / Defect เข้า Google Sheet (ถ้ามี):**
   - แสดงตาราง Preview ของแถวที่จะเพิ่มก่อนเขียนจริงเสมอ (ใช้ `sheet-manager.mjs` หรือ `gsheets` CLI ตามที่มีในเครื่อง)

---

## 5. ความปลอดภัยและ Git Hygiene

- ไฟล์เสียงดิบทั้งหมด (`docs/meetings/<id>/audio/`) และไฟล์รายงาน PDF ที่สร้างจากสรุป (`docs/meetings/<id>/report.pdf`) ถูกเพิ่มใน `.gitignore` อัตโนมัติ
- ห้าม `git add -f` ไฟล์เสียงดิบเข้า Repository
- หากประชุมเสร็จสิ้นและได้ `transcript.md` + `summary.md` + `report.pdf` ครบถ้วนแล้ว ผู้ใช้สามารถกด **"ลบเฉพาะไฟล์เสียง"** ใน Along Meeting เพื่อประหยัดพื้นที่ดิสก์ได้ทันที
