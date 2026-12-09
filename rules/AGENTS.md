# Along Meeting — Meeting Recording, Transcription & Summarization Rules

Applies **only** when the user asks to open **Along Meeting**, record a meeting, import meeting audio, transcribe/summarize a meeting in `docs/meetings/`, or hand off meeting action items/requirements. Ignore this rule for unrelated coding tasks.

## 1. Opening & Running Along Meeting

- When the user asks to open **Along Meeting** / record a meeting / import meeting audio, call MCP tool `ui_preview_meeting_studio` with `projectPath` set to the active workspace root, and load the `meeting-notes` skill for transcription, summarization, or handoff tasks.
- Never guess or fabricate decisions, owners, or deadlines that were not spoken in the meeting — mark missing owners/dates as `TBD` and place them under **Open Questions**.

## 2. Human-in-the-Loop & Soft Integration

- Always show a clear preview table and ask for user confirmation before creating tasks in any PM tool (PM Workspace, ClickUp, Jira, etc.) or writing rows to Google Sheets.
- **Along Meeting** works 100% standalone (`transcript.md`, `summary.md`, Executive A4 `report.pdf`, Markdown export). Only invoke downstream skills/tools (`prd-requirement`, `pm_create_task`, `clickup_create_task`, `sheet-manager.mjs`) when they are available in the user's environment and requested by the user.

## 3. Git Hygiene & Privacy

- Raw audio files live in `docs/meetings/<meeting-id>/audio/` and generated PDF reports live at `docs/meetings/<meeting-id>/report.pdf`; both are automatically excluded via `.gitignore`.
- **Never** `git add -f` raw audio files into version control.
