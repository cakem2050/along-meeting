import type { MeetingBridge } from './bridge/meeting-bridge';
import type { GroupColor, MeetingGroup, MeetingItem, MeetingSnapshot } from './schema/meeting-schema';

export function buildDemoSnapshot(
  mode: 'default' | 'recording' | 'empty' | 'analyzing' = 'default'
): MeetingSnapshot {
  const sampleGroups: MeetingGroup[] =
    mode === 'empty'
      ? []
      : [
          {
            id: 'grp-sprint',
            name: 'Sprint & Planning',
            color: 'blue',
            order: 0,
            createdAt: '2026-12-01T08:00:00.000Z',
            updatedAt: '2026-12-01T08:00:00.000Z',
          },
          {
            id: 'grp-client',
            name: 'ลูกค้า GIS',
            color: 'emerald',
            order: 1,
            createdAt: '2026-12-01T08:05:00.000Z',
            updatedAt: '2026-12-01T08:05:00.000Z',
          },
        ];

  const sampleMeetings: MeetingItem[] =
    mode === 'empty'
      ? []
      : [
          {
            id: '2026-12-03-sprint-14-planning-a1b2c3',
            title: 'Sprint 14 Planning — ระบบแผนที่ GIS',
            template: 'standup_sprint',
            source: 'both',
            language: 'th',
            groupId: 'grp-sprint',
            pinned: false,
            status: 'summarized',
            createdAt: '2026-12-03T09:00:00.000Z',
            durationSec: 425,
            sessions: [
              {
                sessionIndex: 1,
                source: 'both',
                recordedAt: '2026-12-03T09:00:00.000Z',
                durationSec: 425,
              },
            ],
            chunks: [
              {
                chunkIndex: 1,
                sessionIndex: 1,
                recordedAt: '2026-12-03T09:00:00.000Z',
                startSec: 0,
                endSec: 425,
                durationSec: 425,
                micFile: 'chunk-001-mic.wav',
                systemFile: 'chunk-001-system.wav',
                mixFile: 'chunk-001-mix.m4a',
                micExists: true,
                systemExists: true,
                mixExists: true,
              },
            ],
            speakers: {
              Me: 'Bank (Tech Lead)',
              Participant: 'คุณสมชาย (Product Owner)',
              'Speaker 2': 'คุณนก (Backend Engineer)',
              Speaker: 'Speaker',
            },
            analysisEngine: 'local_whisper',
            actionItems: [
              { title: 'ออกแบบ OpenAPI 3.1 สำหรับ Layer Export', owner: 'Bank', dueDate: '2026-12-05', priority: 'High' },
              { title: 'เพิ่ม PostGIS Spatial Index ในตาราง parcels', owner: 'Nok', dueDate: '2026-12-06', priority: 'High' },
              { title: 'ส่ง Prototype หน้า Filter แผนที่ให้ลูกค้ารีวิว', owner: 'Mint', dueDate: '2026-12-08', priority: 'Normal' },
            ],
            decisions: [
              'ใช้รูปแบบ GeoJSON RFC 7946 สำหรับ Export ข้อมูลแปลงที่ดิน [01:30]',
              'แยก Worker Queue สำหรับงาน Export ไฟล์ใหญ่เกิน 50MB [04:12]',
            ],
            hasAudioFiles: true,
            audioTotalBytes: 2_840_000,
            bookmarks: [
              { id: 'bm-1', sessionIndex: 1, timeSec: 90, timestamp: '01:30', tag: 'decision', text: 'ยืนยันใช้ GeoJSON RFC 7946 เป็นมาตรฐานส่งออกหลัก' },
              { id: 'bm-2', sessionIndex: 1, timeSec: 195, timestamp: '03:15', tag: 'requirement', text: 'ลูกค้าต้องการกรองแปลงที่ดินตามจังหวัดและอำเภอได้พร้อมกัน' },
              { id: 'bm-3', sessionIndex: 1, timeSec: 252, timestamp: '04:12', tag: 'action', text: 'แยก Background Worker เพื่อไม่ให้ API Timeout' },
            ],
            hasTranscript: true,
            hasSummary: true,
            transcribedChunkIndices: [1],
            untranscribedChunkIndices: [],
            untranscribedChunkCount: 0,
            hasPendingAudio: false,
            summaryStale: false,
            transcriptSegments: [
              { sessionIndex: 1, chunkIndex: 1, startSec: 12, endSec: 28, speakerKey: 'Me', text: 'สวัสดีครับ วันนี้สรุป Scope ของ Sprint 14 สำหรับระบบแผนที่ GIS และฟีเจอร์ Export แปลงที่ดินกันครับ' },
              { sessionIndex: 1, chunkIndex: 1, startSec: 30, endSec: 58, speakerKey: 'Participant', text: 'ฝั่งลูกค้าเน้นเรื่องการกรองตามจังหวัดกับอำเภอ แล้วกด Export เป็น GeoJSON เพื่อเอาไปเปิดใน QGIS ต่อได้ทันที' },
              { sessionIndex: 1, chunkIndex: 1, startSec: 88, endSec: 112, speakerKey: 'Me', text: 'รับทราบครับ งั้นเรายืนยันมาตรฐานเป็น GeoJSON RFC 7946 และเพิ่ม Spatial Index บน PostGIS เพื่อให้ Query เร็วขึ้น' },
              { sessionIndex: 1, chunkIndex: 1, startSec: 148, endSec: 184, speakerKey: 'Speaker 2', text: 'ส่วนฐานข้อมูล parcels เดี๋ยวผมเพิ่ม GiST Index บนคอลัมน์ geom แล้วทำ Benchmark กับข้อมูล 100,000 แปลงให้ภายในวันศุกร์ครับ' },
              { sessionIndex: 1, chunkIndex: 1, startSec: 245, endSec: 270, speakerKey: 'Participant', text: 'ถ้าแปลงที่ดินมีมากกว่า 50,000 รายการ แนะนำให้ทำเป็น Background Worker แล้วแจ้งเตือนเมื่อไฟล์พร้อมดาวน์โหลดครับ' },
            ],
            transcriptMarkdown:
              '# Transcript: Sprint 14 Planning — ระบบแผนที่ GIS\n\n- **[00:12 – 00:28] Bank (Tech Lead):** สวัสดีครับ วันนี้สรุป Scope ของ Sprint 14\n- **[00:30 – 00:58] คุณสมชาย (Product Owner):** ฝั่งลูกค้าเน้น Export GeoJSON',
            summaryMarkdown: [
              '# สรุปการประชุม: Sprint 14 Planning — ระบบแผนที่ GIS',
              '',
              '## 1. Executive Summary',
              '- ทีมตกลงขอบเขตงานหลักของ Sprint 14 ในโมดูลแผนที่ GIS และการส่งออกข้อมูลแปลงที่ดิน',
              '- ยืนยันมาตรฐานข้อมูลขาออกเป็น `GeoJSON RFC 7946` พร้อมรองรับการเปิดต่อบน QGIS',
              '- เพิ่มประสิทธิภาพการค้นหาด้วย `PostGIS Spatial Index` และแยก Background Worker สำหรับไฟล์ขนาดใหญ่',
              '',
              '## 2. Key Decisions',
              '- [01:30] ใช้มาตรฐาน **GeoJSON RFC 7946** เป็นรูปแบบ Export หลักของระบบ',
              '- [04:12] แยก Async Background Worker สำหรับคำขอ Export ที่มีขนาดเกิน 50MB',
              '',
              '## 3. Action Items',
              '| งาน (Task) | ผู้รับผิดชอบ | กำหนดส่ง | ความสำคัญ |',
              '| :--- | :--- | :--- | :--- |',
              '| ออกแบบ OpenAPI 3.1 สำหรับ Layer Export | Bank | 2026-12-05 | High |',
              '| เพิ่ม PostGIS Spatial Index ในตาราง parcels | Nok | 2026-12-06 | High |',
              '| ส่ง Prototype หน้า Filter แผนที่ให้ลูกค้ารีวิว | Mint | 2026-12-08 | Normal |',
            ].join('\n'),
          },
          {
            id: '2026-12-02-client-gis-kickoff-d4e5f6',
            title: 'Client Discovery — ระบบตรวจสอบแนวเขต',
            template: 'client_discovery',
            source: 'both',
            language: 'th',
            groupId: 'grp-client',
            pinned: false,
            status: 'transcribed',
            createdAt: '2026-12-02T14:30:00.000Z',
            durationSec: 1122,
            sessions: [{ sessionIndex: 1, source: 'both', recordedAt: '2026-12-02T14:30:00.000Z', durationSec: 1122 }],
            chunks: [],
            speakers: { Me: 'Bank', Participant: 'ลูกค้ากรมที่ดิน' },
            analysisEngine: 'local_whisper',
            actionItems: [],
            decisions: [],
            hasAudioFiles: true,
            audioTotalBytes: 8_420_000,
            bookmarks: [
              { id: 'bm-k1', timeSec: 410, timestamp: '06:50', tag: 'question', text: 'ต้องยืนยันสิทธิ์ RBAC ของเจ้าหน้าที่ภาคสนาม' },
            ],
            hasTranscript: true,
            hasSummary: false,
            transcribedChunkIndices: [],
            untranscribedChunkIndices: [],
            untranscribedChunkCount: 0,
            hasPendingAudio: false,
            summaryStale: false,
            transcriptMarkdown: '# Transcript\n- **[00:15 – 00:40] Bank:** เริ่มเก็บ Requirement ระบบตรวจสอบแนวเขต',
            summaryMarkdown: '',
          },
          {
            id: '2026-12-01-api-contract-review-789abc',
            title: 'Technical Review — OpenAPI 3.1 & Auth',
            template: 'tech_review',
            source: 'mic',
            language: 'th',
            groupId: null,
            pinned: false,
            status: 'recorded',
            createdAt: '2026-12-01T16:00:00.000Z',
            durationSec: 1935,
            sessions: [{ sessionIndex: 1, source: 'mic', recordedAt: '2026-12-01T16:00:00.000Z', durationSec: 1935 }],
            chunks: [],
            speakers: { Me: 'Bank' },
            analysisEngine: null,
            actionItems: [],
            decisions: [],
            hasAudioFiles: true,
            audioTotalBytes: 14_100_000,
            bookmarks: [],
            hasTranscript: false,
            hasSummary: false,
            transcribedChunkIndices: [],
            untranscribedChunkIndices: [],
            untranscribedChunkCount: 0,
            hasPendingAudio: false,
            summaryStale: false,
            transcriptMarkdown: '',
            summaryMarkdown: '',
          },
        ];

  return {
    projectPath: '/Users/sukapat/Documents/Jobs/agent-skills',
    generatedAt: '2026-12-03T11:25:00.000Z',
    environment: {
      platform: 'darwin',
      arch: 'x86_64',
      liveRecordingSupported: true,
      nativeRecorderReady: true,
      permissions: {
        micPermission: 'authorized',
        screenPermission: true,
        devices: [{ id: 'mic-1', name: 'MacBook Pro Microphone' }],
      },
      whisperReady: true,
      whisperBinaryPath: '/usr/local/bin/whisper-cli',
      whisperModelPath: '/Users/sukapat/.gemini/config/plugin-data/along-meeting/models/ggml-large-v3-turbo-q5_0.bin',
      agyCliReady: true,
      agyCliPath: '/Users/sukapat/.local/bin/agy',
    },
    config: {
      defaultEngine: 'antigravity_native',
      defaultSource: 'both',
      defaultTemplate: 'general_mom',
      defaultLanguage: 'th',
      chunkSeconds: 300,
      liveModeEnabled: false,
      liveSpeedPreset: 'fast',
      liveChunkSecondsFast: 30,
      liveChunkSecondsNative: 60,
      liveSummaryEveryChunks: 2,
      liveAutoFinalPolish: true,
      whisperBinaryPath: '',
      whisperModelPath: '',
      agyCliPath: '',
      liveAgyCliModel: '',
      detectedWhisperBinary: '/usr/local/bin/whisper-cli',
      detectedWhisperModel: 'ggml-large-v3-turbo-q5_0.bin',
      detectedAgyCli: '/Users/sukapat/.local/bin/agy',
      hasGeminiApiKey: false,
      geminiApiKeyMasked: '',
      geminiModel: 'gemini-2.5-flash',
    },
    templates: [
      { id: 'general_mom', label: 'General MOM (สรุปประชุมทั่วไป)', description: 'Executive Summary, Decisions, Action Items' },
      { id: 'client_discovery', label: 'Client Requirement Discovery', description: 'Business Goals, User Roles, Feature Requirements' },
      { id: 'standup_sprint', label: 'Standup / Sprint Planning', description: 'Completed, Blockers, New Sprint Tasks' },
      { id: 'tech_review', label: 'Technical / Architecture Review', description: 'Trade-offs, ADR Decisions, Impact Analysis' },
    ],
    recording:
      mode === 'recording'
        ? {
            isRecording: true,
            state: 'recording',
            meetingId: sampleMeetings[0].id,
            projectPath: '/Users/sukapat/Documents/Jobs/agent-skills',
            title: 'Client Discovery — ระบบแผนที่ GIS',
            source: 'both',
            micMuted: false,
            liveMode: false,
            elapsedSec: 254,
            micLevel: 0.62,
            micDb: -18.4,
            systemLevel: 0.44,
            systemDb: -26.2,
            chunkIndex: 1,
            chunksRecorded: 0,
            lastError: null,
          }
        : {
            isRecording: false,
            state: 'idle',
            meetingId: null,
            projectPath: null,
            source: null,
            micMuted: false,
            liveMode: false,
            elapsedSec: 0,
            micLevel: 0,
            micDb: -90,
            systemLevel: 0,
            systemDb: -90,
            chunkIndex: 0,
            chunksRecorded: 0,
            lastError: null,
          },
    transcriptionJob: null,
    ...(mode === 'analyzing' && sampleMeetings[1]
      ? {
          backgroundAgentJob: {
            meetingId: sampleMeetings[1].id,
            runner: 'agy_cli' as const,
            title: `สรุปประชุม: ${sampleMeetings[1].title}`,
            label: 'วิเคราะห์และสรุปด้วย Antigravity Native',
            progressMessage: 'กำลังฟังไฟล์เสียง Chunk #2...',
            logs: [
              {
                ts: '2026-12-11T02:45:01.000Z',
                level: 'info' as const,
                message: 'เริ่มรัน Antigravity CLI (agy)...',
                detail: 'model: ค่าเริ่มต้นของ agy',
              },
              {
                ts: '2026-12-11T02:45:02.000Z',
                level: 'info' as const,
                message: 'เชื่อมต่อ Antigravity CLI (agy) สำเร็จ',
              },
              {
                ts: '2026-12-11T02:45:05.000Z',
                level: 'step' as const,
                message: 'กำลังโหลดแนวทางสรุปประชุม (meeting-notes)...',
                detail: 'SKILL.md',
              },
              {
                ts: '2026-12-11T02:45:09.000Z',
                level: 'step' as const,
                message: 'กำลังฟังไฟล์เสียง Chunk #1...',
                detail: 'chunk-001-mix.m4a',
              },
              {
                ts: '2026-12-11T02:45:24.000Z',
                level: 'step' as const,
                message: 'กำลังฟังไฟล์เสียง Chunk #2...',
                detail: 'chunk-002-mix.m4a',
              },
            ],
            baselineSummaryUpdatedAt: null,
            startedAt: Date.now() - 25_000,
            status: 'running' as const,
            runState: 'RUN_STATE_RUNNING',
            needsAuth: false,
            error: null,
          },
        }
      : {}),
    groups: sampleGroups,
    meetings: sampleMeetings,
    selectedMeeting:
      mode === 'analyzing' ? sampleMeetings[1] || sampleMeetings[0] || null : sampleMeetings[0] || null,
    recentProjects: [
      {
        path: '/Users/sukapat/Documents/Jobs/agent-skills',
        name: 'agent-skills',
        lastOpenedAt: '2026-12-04T10:00:00.000Z',
        pinned: true,
        exists: true,
        meetingCount: sampleMeetings.length,
        isCurrent: true,
      },
      {
        path: '/Users/sukapat/Documents/Jobs/along-meeting',
        name: 'along-meeting',
        lastOpenedAt: '2026-12-03T11:25:00.000Z',
        pinned: false,
        exists: true,
        meetingCount: 2,
        isCurrent: false,
      },
    ],
  };
}

export function createDemoBridge(initial: MeetingSnapshot): MeetingBridge {
  let state = initial;
  const resolveSelected = (meetingId?: string) => {
    const found = meetingId ? state.meetings.find((m) => m.id === meetingId) : state.selectedMeeting;
    state = { ...state, selectedMeeting: found || state.meetings[0] || null };
    return state;
  };
  return {
    fetchSnapshot: async ({ meetingId }) => resolveSelected(meetingId),
    startRecording: async ({ meetingId, title, source, startMicMuted }) => {
      const target = meetingId ? state.meetings.find((m) => m.id === meetingId) : null;
      const nextSessionIndex = target ? (target.sessions.length || 1) + 1 : 1;
      const nextChunkIndex = target
        ? target.chunks.reduce((acc, c) => Math.max(acc, c.chunkIndex), 0) + 1
        : 1;
      const micMuted = Boolean(startMicMuted && (source === 'both' || source === 'mic'));
      state = {
        ...state,
        recording: {
          ...state.recording,
          isRecording: true,
          state: 'recording',
          meetingId: target ? target.id : state.recording.meetingId,
          title: target ? target.title : title,
          source,
          sessionIndex: nextSessionIndex,
          micMuted,
          elapsedSec: 12,
          micLevel: micMuted ? 0 : 0.55,
          micDb: micMuted ? -90 : -21.0,
          systemLevel: 0.35,
          systemDb: -31.5,
          chunkIndex: nextChunkIndex,
        },
      };
      return state;
    },
    setMicMuted: async (muted) => {
      state = {
        ...state,
        recording: {
          ...state.recording,
          micMuted: Boolean(muted),
          micLevel: muted ? 0 : 0.55,
          micDb: muted ? -90 : -21.0,
        },
      };
      return state;
    },
    pauseRecording: async () => {
      state = { ...state, recording: { ...state.recording, state: 'paused' } };
      return state;
    },
    resumeRecording: async () => {
      state = { ...state, recording: { ...state.recording, state: 'recording' } };
      return state;
    },
    stopRecording: async () => {
      state = { ...state, recording: { ...state.recording, isRecording: false, state: 'idle' } };
      return state;
    },
    importAudio: async ({ meetingId, fileName }) => {
      if (!meetingId) return state;
      const nowIso = new Date().toISOString();
      const appendTo = (m: MeetingItem): MeetingItem => {
        const nextSessionIndex = (m.sessions.length || 1) + 1;
        const nextChunkIndex = m.chunks.reduce((acc, c) => Math.max(acc, c.chunkIndex), 0) + 1;
        const chunkFile = `chunk-${String(nextChunkIndex).padStart(3, '0')}-import.m4a`;
        const newChunk = {
          chunkIndex: nextChunkIndex,
          sessionIndex: nextSessionIndex,
          recordedAt: nowIso,
          startSec: 0,
          endSec: 120,
          durationSec: 120,
          mixFile: chunkFile,
          importFile: fileName || chunkFile,
          mixExists: true,
          importExists: true,
        };
        const newSession = {
          sessionIndex: nextSessionIndex,
          source: 'import',
          recordedAt: nowIso,
          durationSec: 120,
        };
        return {
          ...m,
          durationSec: m.durationSec + 120,
          sessions: [...m.sessions, newSession],
          chunks: [...m.chunks, newChunk],
          hasAudioFiles: true,
          untranscribedChunkIndices: [...m.untranscribedChunkIndices, nextChunkIndex],
          untranscribedChunkCount: m.untranscribedChunkCount + 1,
          hasPendingAudio: true,
          summaryStale: m.hasSummary,
        };
      };
      state = {
        ...state,
        meetings: state.meetings.map((m) => (m.id === meetingId ? appendTo(m) : m)),
        selectedMeeting:
          state.selectedMeeting?.id === meetingId ? appendTo(state.selectedMeeting) : state.selectedMeeting,
      };
      return state;
    },
    addBookmark: async ({ meetingId, text, tag }) => {
      const nextBm = { id: `bm-${Date.now()}`, timeSec: 254, timestamp: '04:14', tag, text };
      state = {
        ...state,
        meetings: state.meetings.map((m) =>
          m.id === meetingId ? { ...m, bookmarks: [...m.bookmarks, nextBm] } : m
        ),
        selectedMeeting:
          state.selectedMeeting?.id === meetingId
            ? { ...state.selectedMeeting, bookmarks: [...state.selectedMeeting.bookmarks, nextBm] }
            : state.selectedMeeting,
      };
      return state;
    },
    deleteBookmark: async ({ meetingId, bookmarkId }) => {
      state = {
        ...state,
        meetings: state.meetings.map((m) =>
          m.id === meetingId
            ? { ...m, bookmarks: m.bookmarks.filter((b) => b.id !== bookmarkId) }
            : m
        ),
        selectedMeeting:
          state.selectedMeeting?.id === meetingId
            ? {
                ...state.selectedMeeting,
                bookmarks: state.selectedMeeting.bookmarks.filter((b) => b.id !== bookmarkId),
              }
            : state.selectedMeeting,
      };
      return state;
    },
    updateMeta: async ({ meetingId, title, template, language, groupId, pinned, speakers }) => {
      const cleanTitle = typeof title === 'string' && title.trim() ? title.trim() : undefined;
      const nowIso = new Date().toISOString();
      const patchMeeting = (m: MeetingItem): MeetingItem => ({
        ...m,
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(template ? { template } : {}),
        ...(language ? { language } : {}),
        ...(groupId !== undefined ? { groupId } : {}),
        ...(typeof pinned === 'boolean' ? { pinned } : {}),
        ...(speakers
          ? {
              speakers: { ...m.speakers, ...speakers },
              speakersUpdatedAt: nowIso,
              ...(m.hasPdfReport
                ? { pdfReportStale: true, pdfReportStaleReason: 'speakers' as const }
                : {}),
              ...(m.hasTranscriptPdf
                ? { transcriptPdfStale: true, transcriptPdfStaleReason: 'speakers' as const }
                : {}),
            }
          : {}),
      });
      state = {
        ...state,
        meetings: state.meetings.map((m) => (m.id === meetingId ? patchMeeting(m) : m)),
        selectedMeeting:
          state.selectedMeeting?.id === meetingId
            ? patchMeeting(state.selectedMeeting)
            : state.selectedMeeting,
        recording:
          cleanTitle && state.recording.meetingId === meetingId
            ? { ...state.recording, title: cleanTitle }
            : state.recording,
      };
      return state;
    },
    manageGroups: async ({ action, groupId, name, color, orderedIds }) => {
      const nowIso = new Date().toISOString();
      const safeColor = (color || 'neutral') as GroupColor;
      if (action === 'create' && name?.trim()) {
        const created: MeetingGroup = {
          id: `grp-${Date.now().toString(36)}`,
          name: name.trim(),
          color: safeColor,
          order: state.groups.length,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        state = { ...state, groups: [...state.groups, created] };
      } else if (action === 'update' && groupId) {
        state = {
          ...state,
          groups: state.groups.map((g) =>
            g.id === groupId
              ? {
                  ...g,
                  ...(name?.trim() ? { name: name.trim() } : {}),
                  ...(color ? { color: safeColor } : {}),
                  updatedAt: nowIso,
                }
              : g
          ),
        };
      } else if (action === 'delete' && groupId) {
        state = {
          ...state,
          groups: state.groups
            .filter((g) => g.id !== groupId)
            .map((g, idx) => ({ ...g, order: idx })),
          meetings: state.meetings.map((m) =>
            m.groupId === groupId ? { ...m, groupId: null } : m
          ),
          selectedMeeting:
            state.selectedMeeting?.groupId === groupId
              ? { ...state.selectedMeeting, groupId: null }
              : state.selectedMeeting,
        };
      } else if (action === 'reorder' && Array.isArray(orderedIds)) {
        const byId = new Map(state.groups.map((g) => [g.id, g]));
        const next: MeetingGroup[] = [];
        for (const id of orderedIds) {
          const found = byId.get(id);
          if (found) {
            next.push(found);
            byId.delete(id);
          }
        }
        for (const rem of byId.values()) next.push(rem);
        state = {
          ...state,
          groups: next.map((g, idx) => ({ ...g, order: idx })),
        };
      }
      return state;
    },
    bulkUpdateMeetings: async ({ meetingIds, groupId, pinned }) => {
      const idSet = new Set(meetingIds);
      const patchMeeting = (m: MeetingItem): MeetingItem =>
        idSet.has(m.id)
          ? {
              ...m,
              ...(groupId !== undefined ? { groupId } : {}),
              ...(typeof pinned === 'boolean' ? { pinned } : {}),
            }
          : m;
      state = {
        ...state,
        meetings: state.meetings.map(patchMeeting),
        selectedMeeting: state.selectedMeeting ? patchMeeting(state.selectedMeeting) : null,
      };
      return state;
    },
    startTranscription: async () => state,
    cancelTranscription: async () => {
      state = { ...state, transcriptionJob: null };
      return state;
    },
    cancelBackgroundJob: async ({ conversationId }) => {
      state = { ...state, backgroundAgentJob: null };
      return {
        ok: true,
        cancelled: true,
        deletedConversation: Boolean(conversationId),
        conversationId: conversationId || null,
        deleteError: null,
        snapshot: state,
      };
    },
    buildPrompt: async ({ action, meetingId }) => ({
      action,
      meetingId,
      prompt: `Demo prompt for ${action} on ${meetingId}`,
    }),
    readAudio: async ({ fileName }) => ({
      fileName,
      mimeType: 'audio/mp4',
      sizeBytes: 1024,
      dataUrl: 'data:audio/mp4;base64,',
    }),
    deleteAudio: async () => state,
    deleteMeeting: async ({ meetingId, selectedMeetingId }) => {
      const nextMeetings = state.meetings.filter((m) => m.id !== meetingId);
      const nextSelected =
        selectedMeetingId && selectedMeetingId !== meetingId
          ? nextMeetings.find((m) => m.id === selectedMeetingId) || nextMeetings[0] || null
          : state.selectedMeeting?.id === meetingId
            ? nextMeetings[0] || null
            : state.selectedMeeting;
      state = { ...state, meetings: nextMeetings, selectedMeeting: nextSelected };
      return state;
    },
    updateConfig: async () => state,
    permissions: async () => state,
    pickFolder: async () => ({ status: 'cancelled', path: null, message: null }),
    browseDirs: async ({ dirPath } = {}) => ({
      ok: true,
      currentPath: dirPath || state.projectPath,
      parentPath: '/Users/sukapat/Documents/Jobs',
      breadcrumbs: [
        { label: '/', path: '/' },
        { label: 'Users', path: '/Users' },
        { label: 'Jobs', path: '/Users/sukapat/Documents/Jobs' },
      ],
      shortcuts: [{ id: 'home', label: 'Home', path: '/Users/sukapat' }],
      entries: [],
      truncated: false,
      currentMeetingCount: state.meetings.length,
      errorMessage: null,
    }),
    manageProjects: async ({ action, projectPath }) => {
      const next =
        action === 'remove'
          ? state.recentProjects.filter((p) => p.path !== projectPath)
          : state.recentProjects.map((p) =>
              p.path === projectPath ? { ...p, pinned: action === 'pin' } : p
            );
      state = { ...state, recentProjects: next };
      return state;
    },
    revealFolder: async ({ projectPath } = {}) => ({
      ok: true,
      openedPath: projectPath || state.projectPath,
      message: null,
    }),
    exportPdf: async ({ meetingId, kind = 'report', includeTranscript = false }) => {
      const nowIso = new Date().toISOString();
      const isTx = kind === 'transcript';
      const patchMeeting = (m: MeetingItem): MeetingItem =>
        isTx
          ? {
              ...m,
              hasTranscriptPdf: true,
              transcriptPdfUpdatedAt: nowIso,
              transcriptPdfStale: false,
              transcriptPdfStaleReason: null,
              transcriptPdfError: null,
              transcriptPdfPath: `${state.projectPath}/docs/meetings/${m.id}/transcript.pdf`,
            }
          : {
              ...m,
              hasPdfReport: true,
              pdfReportUpdatedAt: nowIso,
              pdfReportIncludesTranscript: Boolean(includeTranscript),
              pdfReportStale: false,
              pdfReportStaleReason: null,
              pdfReportError: null,
              pdfReportPath: `${state.projectPath}/docs/meetings/${m.id}/report.pdf`,
            };
      state = {
        ...state,
        meetings: state.meetings.map((m) => (m.id === meetingId ? patchMeeting(m) : m)),
        selectedMeeting:
          state.selectedMeeting?.id === meetingId
            ? patchMeeting(state.selectedMeeting)
            : state.selectedMeeting,
      };
      return {
        pdfPath: `${state.projectPath}/docs/meetings/${meetingId}/${isTx ? 'transcript.pdf' : 'report.pdf'}`,
        kind,
        sizeBytes: 48200,
        updatedAt: nowIso,
        includeTranscript: isTx ? true : Boolean(includeTranscript),
        pdfEngine: 'builtin-pdfmake',
        engineName: 'Built-in PDF Engine (pdfmake)',
        warnings: [],
        snapshot: state,
      };
    },
    openPdf: async ({ meetingId, kind = 'report' }) => ({
      ok: true,
      openedPath: `${state.projectPath}/docs/meetings/${meetingId}/${kind === 'transcript' ? 'transcript.pdf' : 'report.pdf'}`,
      message: null,
    }),
    canSendMessage: () => true,
    sendChatPrompt: async (_text, options) =>
      options?.target === 'new'
        ? { ok: true, conversationId: 'demo-bg-conv' }
        : { ok: true },
  };
}
