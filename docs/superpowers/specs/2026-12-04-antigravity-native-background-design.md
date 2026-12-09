# Design: Antigravity Native Background Execution

Date: 2026-12-04

## Intent & Why

When clicking **"วิเคราะห์และสรุป"** (or **"วิเคราะห์รอบใหม่และอัปเดตสรุป"**, **"สรุปประชุม"**, **"อัปเดตสรุปประชุม"**) in Along Meeting with Antigravity Native, the app currently sends the prompt into the user's **current active conversation**, interrupting whatever the user is doing, and does not auto-refresh when the agent finishes. Users want it to run automatically in the **background** and update the UI once finished.

## Goals / Non-Goals

- **Goals:**
  - Dispatch Antigravity Native analysis & summarization prompts to a new background conversation via `app.sendMessage` with `_meta: { 'com.google.antigravity/message': { target: 'new' } }`.
  - Pass the currently selected `template` from the UI dropdown into `startTranscription` so the background agent uses the chosen template.
  - Show a live background status banner on the meeting and auto-poll `fetchSnapshot` until `summaryUpdatedAt` advances (then display the new summary/transcript and show a completion toast).
  - Keep interactive Human-in-the-loop handoff buttons (`ร่าง PRD`, `สร้าง Task`, `ส่งลง Google Sheet`) sending to the **current** chat.
  - Preserve graceful clipboard + prompt preview fallback when `canSendMessage()` is `false` (e.g. Global Sidebar View), with a clear hint to use Side Pane for automatic background execution.
- **Non-Goals:**
  - Changing `Gemini API` or `Local Whisper` transcription/summarization flows.
  - Calling Antigravity `ConversationService` HTTP directly from the Node MCP server.

## Approaches Considered

1. **MCP App `app.sendMessage` with `target: 'new'` + UI Background Polling (Picked)**
   - Uses the documented Antigravity MCP App extension (`_meta["com.google.antigravity/message"] = { target: "new" }`), returns `conversationId`, works cleanly inside Side Pane without touching server env/auth, and keeps clipboard fallback in Global View.
2. **Direct `ConversationService` HTTP from MCP Server (Rejected)**
   - MCP server stdio processes are not guaranteed to receive `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN`, and bypassing the MCP App SDK breaks host capability negotiation.
3. **Current-chat dispatch (Rejected)**
   - Current behavior; interrupts the active conversation.

## Key Implementation Details

- `apps/meeting-studio/src/bridge/meeting-bridge.ts`:
  - Update `sendChatPrompt(text, options?: { target?: 'current' | 'new' })` to return `{ ok: boolean; conversationId?: string }` and include `_meta: { 'com.google.antigravity/message': { target: 'new' } }` when `target === 'new'`.
- `scripts/meeting/meeting-service.mjs` & `scripts/meeting/transcribe-manager.mjs`:
  - Accept optional `template` in `app_meeting_start_transcription` -> `startTranscription` -> `buildAgentSummaryPrompt` (falling back to `meeting.template`).
- `apps/meeting-studio/src/App.tsx`:
  - Track background agent runs per meeting (`bgAgentJob: { meetingId, baselineSummaryUpdatedAt, conversationId?, label, startedAt } | null`).
  - Route `antigravity_native` transcription and `summarize` actions to `target: 'new'`; keep `handoff_*` on `target: 'current'`.
  - When background run succeeds, do not open the raw `generatedPrompt` box; instead show a clean status bar with a dismiss button and poll `fetchSnapshot` every 2s until `summaryUpdatedAt` changes (or timeout after 10 min).
  - Update tests in `apps/meeting-studio/src/App.test.tsx` and `scripts/meeting/meeting.test.mjs`, then run `npm test` and `npm run build`.
