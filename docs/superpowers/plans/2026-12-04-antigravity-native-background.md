# Antigravity Native Background Execution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run Antigravity Native "วิเคราะห์และสรุป" and "สรุปประชุม" actions in an Antigravity background conversation (`target: "new"`) with live status feedback and automatic UI refresh when `summary.md` is saved.

**Architecture:** Extend `MeetingBridge.sendChatPrompt` to support `{ target?: 'current' | 'new' }` using the Antigravity MCP App `_meta['com.google.antigravity/message']` extension, pass the selected UI `template` through `app_meeting_start_transcription`, and track background runs in `App.tsx` with automatic snapshot polling until `summaryUpdatedAt` advances.

**Tech Stack:** TypeScript, React 19, Vitest, Testing Library, Node.js (`node:test`), Vite (`vite-plugin-singlefile`).

**Spec:** `docs/superpowers/specs/2026-12-04-antigravity-native-background-design.md`

## Global Constraints

- Antigravity MCP App background dispatch uses `_meta: { 'com.google.antigravity/message': { target: 'new' } }` on `app.sendMessage`.
- Interactive handoff actions (`handoff_prd`, `handoff_pm`, `handoff_sheet`) must remain on `target: 'current'`.
- Clipboard + prompt preview fallback must remain functional when `canSendMessage()` is `false` (Global Sidebar View).
- No `any` or `@ts-ignore` in TypeScript.

## Review Focus

- Global Sidebar View (`canSendMessage() === false`): must copy prompt, show prompt preview, and show a Thai toast explaining that Side Pane is needed for automatic background execution.
- `sendMessage` returning `{ isError: true }` or throwing: must fall back cleanly to clipboard + prompt preview without getting stuck in a background polling state.
- Switching to another meeting while a background agent is running: status banner only displays on the owning `meetingId`, and polling still detects completion when the user returns or stays on that meeting.
- Re-analyzing a meeting that ALREADY has a summary (`summaryUpdatedAt` already set): polling compares against the baseline `summaryUpdatedAt` captured at launch time, so it does not falsely complete immediately.
- Selecting a different template in the dropdown before clicking "วิเคราะห์และสรุป": server prompt must use the passed `template`, not the stale `meeting.template`.

---

### Task 1: Pass `template` through `app_meeting_start_transcription`

**Files:**
- Modify: `scripts/meeting/meeting-service.mjs`
- Modify: `scripts/meeting/transcribe-manager.mjs`
- Test: `scripts/meeting/meeting.test.mjs`

**Interfaces:**
- Produces: `app_meeting_start_transcription` accepts optional `template: string`; `TranscribeManager.startTranscription({ ..., template })` passes `template || meeting.template` into `buildAgentSummaryPrompt`.

- [ ] **Step 1: Add failing server test in `scripts/meeting/meeting.test.mjs`**
  Verify `MeetingService.callTool('app_meeting_start_transcription', { projectPath, meetingId, engine: 'antigravity_native', template: 'tech_review' })` produces an `agentPrompt` containing ``Template:** `tech_review` `` even when `meeting.template` is `general_mom`.
- [ ] **Step 2: Run `npm run test:server` to verify it fails**
- [ ] **Step 3: Add `template` parameter to `meeting-service.mjs` tool schema & handler and `transcribe-manager.mjs` `startTranscription`**
- [ ] **Step 4: Run `npm run test:server` to verify it passes**

### Task 2: Support `target: 'new'` background conversations in `meeting-bridge.ts`

**Files:**
- Modify: `apps/meeting-studio/src/bridge/meeting-bridge.ts`
- Modify: `apps/meeting-studio/src/demo-fixture.ts`
- Create: `apps/meeting-studio/src/bridge/meeting-bridge.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface SendChatPromptOptions {
    target?: 'current' | 'new';
  }
  export interface SendChatPromptResult {
    ok: boolean;
    conversationId?: string;
  }
  // MeetingBridge:
  startTranscription(params: { ..., template?: string }): Promise<MeetingSnapshot>;
  sendChatPrompt(text: string, options?: SendChatPromptOptions): Promise<SendChatPromptResult>;
  ```

- [ ] **Step 1: Write failing unit tests in `apps/meeting-studio/src/bridge/meeting-bridge.test.ts`**
  Cover: `target: 'new'` attaches `_meta: { 'com.google.antigravity/message': { target: 'new' } }` and extracts `conversationId` from response `_meta`; default/`current` omits `_meta`; `isError: true` returns `{ ok: false }`.
- [ ] **Step 2: Run `npm run test:ui` to verify it fails**
- [ ] **Step 3: Implement `sendChatPrompt` and `startTranscription` template param in `meeting-bridge.ts` and update `demo-fixture.ts`**
- [ ] **Step 4: Run `npm run test:ui` to verify bridge tests pass**

### Task 3: Background dispatch, status banner, and auto-polling in `App.tsx`

**Files:**
- Modify: `apps/meeting-studio/src/App.tsx`
- Modify: `apps/meeting-studio/src/App.test.tsx`

**Interfaces:**
- Consumes: `bridge.sendChatPrompt(text, { target }) -> Promise<SendChatPromptResult>` and `bridge.startTranscription({ ..., template })`.

- [ ] **Step 1: Update `makeMockBridge` and add failing UI tests in `apps/meeting-studio/src/App.test.tsx`**
  Cover:
  1. Clicking "วิเคราะห์และสรุป" in `antigravity_native` mode sends `template`, dispatches with `{ target: 'new' }`, hides the raw prompt preview box, and displays the background status banner.
  2. Clicking "สรุปประชุม" dispatches with `{ target: 'new' }`; clicking "สร้าง Task ใน PM / ClickUp" dispatches with `{ target: 'current' }`.
  3. Polling updates the meeting and clears the background banner + shows completion toast once `summaryUpdatedAt` advances beyond baseline.
  4. When `canSendMessage()` is `false` (Global View), falls back to clipboard + shows prompt preview box + Side Pane hint toast.
- [ ] **Step 2: Run `npm run test:ui` to verify new tests fail**
- [ ] **Step 3: Implement background dispatch, `bgAgentJob` state + polling effect, status banner with dismiss button, and fallback copy in `App.tsx`**
- [ ] **Step 4: Run `npm run test:ui` to verify all UI tests pass**

### Task 4: Full Verification & UI Build

- [ ] **Step 1: Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build:ui`**
- [ ] **Step 2: Confirm zero errors and clean bundle output in `apps/meeting-studio/dist/index.html`**
