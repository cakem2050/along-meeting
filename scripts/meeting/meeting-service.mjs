import path from 'node:path';
import {
  MEETING_TEMPLATES,
  listEnrichedRecentProjects,
  loadMeetingConfig,
  manageRecentProject,
  recordRecentProject,
  redactMeetingConfigForUi,
  resolveInitialProjectPath,
  saveMeetingConfig,
} from './meeting-config.mjs';
import {
  browseDirectories,
  isExistingDirectory,
  normalizeUserDirPath,
  openFileInOs,
  pickImageFileNative,
  pickProjectFolderNative,
  revealFileInOs,
  revealFolderInOs,
} from './project-picker.mjs';
import {
  detectPdfBrowser,
  generateMeetingPdf,
  getBrowserDisplayName,
} from './pdf-report.mjs';
import {
  addBookmark,
  deleteBookmark,
  deleteMeeting,
  deleteMeetingAudio,
  getMeeting,
  listMeetings,
  readMeetingAudioBase64,
  saveSummary,
  saveTranscript,
  updateMeetingMeta,
} from './meeting-store.mjs';
import { RecorderManager } from './recorder-manager.mjs';
import {
  TranscribeManager,
  buildAgentSummaryPrompt,
} from './transcribe-manager.mjs';
import {
  createBackgroundConversation,
  deleteConversation,
  getConversationStatus,
  isConversationServiceConfigured,
} from './conversation-client.mjs';

export const MEETING_STUDIO_URI = 'ui://meeting-studio/app.html';

export function buildMeetingToolDefinitions() {
  return [
    {
      name: 'ui_preview_meeting_studio',
      description:
        'Open Along Meeting (MCP App) in the side pane or sidebar to record meetings (macOS Dual-Channel System Audio + Mic, no BlackHole required), import audio files, take timestamped bookmarks, transcribe offline via whisper.cpp or Antigravity Native, summarize with templates, and optionally hand off to PRD / PM Workspace / ClickUp / Google Sheet.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: {
            type: 'string',
            description: 'Optional workspace root path where docs/meetings/ is stored (defaults to current working directory)',
          },
          meetingId: {
            type: 'string',
            description: 'Optional meeting ID to select immediately',
          },
        },
      },
      _meta: {
        ui: {
          resourceUri: MEETING_STUDIO_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Along Meeting' },
            { type: 'global', title: 'Along Meeting' },
          ],
        },
      },
    },
    {
      name: 'meeting_list',
      description: 'List recorded or imported meetings stored in <projectPath>/docs/meetings/.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string', description: 'Workspace root path' },
        },
        required: ['projectPath'],
      },
    },
    {
      name: 'meeting_get',
      description: 'Get full details, bookmarks, transcript, and summary of a specific meeting in docs/meetings/.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string', description: 'Workspace root path' },
          meetingId: { type: 'string', description: 'Meeting folder ID' },
        },
        required: ['projectPath', 'meetingId'],
      },
    },
    {
      name: 'meeting_save_transcript',
      description:
        'Save a transcribed meeting transcript (structured segments and/or markdown) into docs/meetings/<meetingId>/transcript.md & transcript.json.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string', description: 'Workspace root path' },
          meetingId: { type: 'string', description: 'Meeting folder ID' },
          engine: {
            type: 'string',
            enum: ['local_whisper', 'antigravity_native', 'gemini_api'],
          },
          language: { type: 'string' },
          segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                startSec: { type: 'number' },
                endSec: { type: 'number' },
                speakerKey: { type: 'string' },
                text: { type: 'string' },
                sessionIndex: { type: 'number' },
                chunkIndex: { type: 'number' },
              },
              required: ['text'],
            },
          },
          rawMarkdown: { type: 'string' },
          append: { type: 'boolean', description: 'Append new round segments onto existing transcript instead of replacing.' },
          sessionIndex: { type: 'number', description: 'Recording round number for incoming segments.' },
          chunkIndices: {
            type: 'array',
            items: { type: 'number' },
            description: 'Chunk indices covered by this transcription.',
          },
        },
        required: ['projectPath', 'meetingId'],
      },
    },
    {
      name: 'meeting_save_summary',
      description:
        'Save a meeting summary Markdown into docs/meetings/<meetingId>/summary.md along with structured decisions and action items, and auto-generate report.pdf.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string', description: 'Workspace root path' },
          meetingId: { type: 'string', description: 'Meeting folder ID' },
          template: {
            type: 'string',
            enum: ['general_mom', 'client_discovery', 'standup_sprint', 'tech_review'],
          },
          markdown: { type: 'string', description: 'Full Markdown summary content' },
          decisions: {
            type: 'array',
            items: { type: 'string' },
          },
          actionItems: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                owner: { type: 'string' },
                dueDate: { type: 'string' },
                priority: { type: 'string' },
              },
              required: ['title'],
            },
          },
        },
        required: ['projectPath', 'meetingId', 'markdown'],
      },
    },
    {
      name: 'meeting_export_pdf',
      description:
        'Generate an Executive A4 PDF meeting report at docs/meetings/<meetingId>/report.pdf from summary.md, decisions, action items, bookmarks, and optionally the full transcript appendix.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string', description: 'Workspace root path' },
          meetingId: { type: 'string', description: 'Meeting folder ID' },
          includeTranscript: {
            type: 'boolean',
            description: 'Append full transcript as an appendix in the PDF (default: false)',
          },
        },
        required: ['projectPath', 'meetingId'],
      },
    },
    // App-only tools
    {
      name: 'app_meeting_snapshot',
      description: 'App-only tool to fetch Along Meeting state, meetings list, active recording meters, and transcription progress.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_start_recording',
      description: 'App-only tool to start native macOS dual-channel audio recording (optionally appending a new round to an existing meetingId).',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          title: { type: 'string' },
          template: { type: 'string' },
          source: { type: 'string', enum: ['both', 'mic', 'system'] },
          language: { type: 'string' },
          chunkSeconds: { type: 'number' },
          startMicMuted: { type: 'boolean' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_set_mic_muted',
      description: 'App-only tool to mute or unmute microphone capture during an active recording without stopping.',
      inputSchema: {
        type: 'object',
        properties: {
          muted: { type: 'boolean' },
        },
        required: ['muted'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_pause_recording',
      description: 'App-only tool to pause active audio recording.',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_resume_recording',
      description: 'App-only tool to resume paused audio recording.',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_stop_recording',
      description: 'App-only tool to stop active audio recording and finalize chunks.',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_import_audio',
      description: 'App-only tool to import an audio file (by local path or base64 upload) into docs/meetings/ (optionally appending as a new round to an existing meetingId).',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          sourceFilePath: { type: 'string' },
          base64Data: { type: 'string' },
          fileName: { type: 'string' },
          title: { type: 'string' },
          template: { type: 'string' },
          language: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_add_bookmark',
      description: 'App-only tool to add a timestamped bookmark or live note to a meeting.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          timeSec: { type: 'number' },
          text: { type: 'string' },
          tag: { type: 'string', enum: ['note', 'decision', 'action', 'question', 'requirement'] },
        },
        required: ['meetingId', 'text'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_delete_bookmark',
      description: 'App-only tool to delete a bookmark from a meeting.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          bookmarkId: { type: 'string' },
        },
        required: ['meetingId', 'bookmarkId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_update_meta',
      description: 'App-only tool to update meeting title, template, language, or speaker display names.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          title: { type: 'string' },
          template: { type: 'string' },
          language: { type: 'string' },
          speakers: { type: 'object', additionalProperties: { type: 'string' } },
          clearError: { type: 'boolean', description: 'Clear stale meeting.lastError and errored transcription job notice.' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_start_transcription',
      description: 'App-only tool to transcribe a meeting using Local Offline Whisper, optional Gemini API, or Antigravity Native.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          engine: { type: 'string', enum: ['local_whisper', 'antigravity_native', 'gemini_api'] },
          language: { type: 'string' },
          template: { type: 'string' },
          forceRetranscribe: { type: 'boolean' },
          excludeMic: { type: 'boolean' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_cancel_transcription',
      description: 'App-only tool to cancel an in-progress Local Offline Whisper or Gemini API transcription job and roll back cleanly.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_build_prompt',
      description: 'App-only tool to build a ready-to-send Agent prompt for summarization or native audio analysis.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          action: { type: 'string', enum: ['summarize', 'native_analyze'] },
          template: { type: 'string' },
          customInstructions: { type: 'string' },
        },
        required: ['meetingId', 'action'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_read_audio',
      description: 'App-only tool to load an audio chunk as a data URL for inline HTML playback.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          fileName: { type: 'string' },
        },
        required: ['meetingId', 'fileName'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_delete_audio',
      description: 'App-only tool to delete raw audio files while preserving transcript and summary markdown.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_delete',
      description: 'App-only tool to delete an entire meeting folder.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_update_config',
      description: 'App-only tool to update global Along Meeting preferences (stored in ${PLUGIN_DATA} with mode 0600).',
      inputSchema: {
        type: 'object',
        properties: {
          defaultEngine: { type: 'string' },
          defaultSource: { type: 'string' },
          defaultTemplate: { type: 'string' },
          defaultLanguage: { type: 'string' },
          chunkSeconds: { type: 'number' },
          whisperBinaryPath: { type: 'string' },
          whisperModelPath: { type: 'string' },
          geminiApiKey: { type: 'string' },
          geminiModel: { type: 'string' },
          antigravityModel: { type: 'string', enum: ['pro', 'flash', 'flash_lite'] },
          pdfOrgName: { type: 'string' },
          pdfLogoPath: { type: 'string' },
          pdfFooterText: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_permissions',
      description: 'App-only tool to check, request, or open macOS System Settings for Microphone / Screen & System Audio permissions.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['check', 'request', 'open_mic', 'open_screen'] },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_pick_folder',
      description: 'App-only tool to open the native OS folder picker dialog and switch to the chosen project folder.',
      inputSchema: {
        type: 'object',
        properties: {
          defaultPath: { type: 'string' },
          prompt: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_browse_dirs',
      description: 'App-only tool to browse directories in-app as a fallback when native folder picker is unavailable.',
      inputSchema: {
        type: 'object',
        properties: {
          dirPath: { type: 'string' },
          currentProjectPath: { type: 'string' },
          showHidden: { type: 'boolean' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_manage_projects',
      description: 'App-only tool to pin, unpin, or remove a project from the persistent recentProjects list.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['pin', 'unpin', 'remove'] },
          projectPath: { type: 'string' },
          activeProjectPath: { type: 'string' },
        },
        required: ['action', 'projectPath'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_reveal_folder',
      description: 'App-only tool to reveal the project meetings folder (or project root) in the OS file manager (Finder/Explorer).',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_export_pdf',
      description: 'App-only tool to export or regenerate docs/meetings/<meetingId>/report.pdf and return updated snapshot.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          includeTranscript: { type: 'boolean' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_open_pdf',
      description: 'App-only tool to open docs/meetings/<meetingId>/report.pdf in default viewer (Preview) or reveal it in Finder.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          mode: { type: 'string', enum: ['open', 'reveal'] },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_pick_logo',
      description: 'App-only tool to open the native OS image file picker for selecting a PDF report organization logo.',
      inputSchema: {
        type: 'object',
        properties: {
          defaultPath: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_dispatch_background',
      description:
        'App-only tool to dispatch a meeting analysis/summarization prompt to a new Antigravity background conversation via ConversationService when Global View lacks message capability.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          prompt: { type: 'string' },
          title: { type: 'string' },
          label: { type: 'string' },
          baselineSummaryUpdatedAt: { type: 'string' },
          model: { type: 'string', enum: ['pro', 'flash', 'flash_lite'] },
        },
        required: ['meetingId', 'prompt'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_dismiss_bg_job',
      description: 'App-only tool to dismiss a tracked server-side background agent job banner.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_cancel_bg_job',
      description: 'App-only tool to cancel a running Antigravity background agent job by stopping tracking and attempting DeleteConversation when ConversationService is available.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          conversationId: { type: 'string' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
  ];
}

const PDF_BROWSER_CACHE_TTL_MS = 60_000;
const BG_JOB_GRACE_MS = 4_000;
const BG_JOB_TIMEOUT_MS = 10 * 60 * 1000;

export class MeetingService {
  constructor(pluginDataDir, options = {}) {
    this.pluginDataDir = pluginDataDir;
    this.conversationEnv = options.conversationEnv || process.env;
    this.fetchImpl = options.fetchImpl || fetch;
    this.recorder = new RecorderManager(pluginDataDir);
    this.transcriber = new TranscribeManager(pluginDataDir, { fetchImpl: this.fetchImpl });
    this.bgJobs = new Map();
    this.lastProjectPath = null;
    this._pdfBrowserCache = undefined;
    this._pdfBrowserCacheAt = 0;
  }

  _serializeBgJob(job) {
    if (!job) return null;
    return {
      meetingId: job.meetingId,
      conversationId: job.conversationId,
      title: job.title,
      label: job.label,
      baselineSummaryUpdatedAt: job.baselineSummaryUpdatedAt,
      startedAt: job.startedAt,
      status: job.status,
      runState: job.runState,
      error: job.error || null,
    };
  }

  async _refreshBackgroundJob(meetingId, selectedMeeting) {
    if (!meetingId) return null;
    const job = this.bgJobs.get(meetingId);
    if (!job) return null;

    const currentUpdatedAt = selectedMeeting?.summaryUpdatedAt || null;
    if (currentUpdatedAt && currentUpdatedAt !== job.baselineSummaryUpdatedAt) {
      this.bgJobs.delete(meetingId);
      return null;
    }

    if (job.status !== 'running') {
      return this._serializeBgJob(job);
    }

    if (Date.now() - job.startedAt > BG_JOB_TIMEOUT_MS) {
      job.status = 'stopped';
      job.error = `แชท Background "${job.title}" ใช้เวลานานเกินกำหนดโดยยังไม่ได้บันทึกสรุป — ลองเปิดดูแชทในแถบซ้ายหรือกดลองใหม่`;
      return this._serializeBgJob(job);
    }

    if (job.conversationId && isConversationServiceConfigured(this.conversationEnv)) {
      try {
        const st = await getConversationStatus(job.conversationId, {
          env: this.conversationEnv,
          fetchImpl: this.fetchImpl,
        });
        job.runState = st.runState;
        if (st.runState === 'RUN_STATE_CANCELLING') {
          job.status = 'stopped';
          job.error = `แชท Background "${job.title}" ถูกยกเลิกก่อนบันทึกสรุป — สามารถกดลองใหม่ได้`;
        } else if (st.runState === 'RUN_STATE_IDLE') {
          job.idleChecks = (job.idleChecks || 0) + 1;
          if (Date.now() - job.startedAt >= BG_JOB_GRACE_MS && job.idleChecks >= 2) {
            job.status = 'stopped';
            job.error = `แชท Background "${job.title}" หยุดทำงานโดยยังไม่ได้บันทึกสรุป — อาจติดสิทธิ์อ่านไฟล์ (Non-Workspace File Access) หรือเกิดข้อผิดพลาด ลองเปิดดูแชทในแถบซ้ายหรือกดลองใหม่`;
          }
        } else if (st.runState === 'RUN_STATE_RUNNING') {
          job.idleChecks = 0;
        }
      } catch {
        // Ignore transient GetConversation errors; keep waiting on summaryUpdatedAt
      }
    }

    return this._serializeBgJob(job);
  }

  getCachedPdfBrowser({ force = false } = {}) {
    if (!force && this._pdfBrowserCache !== undefined && Date.now() - this._pdfBrowserCacheAt < PDF_BROWSER_CACHE_TTL_MS) {
      return this._pdfBrowserCache;
    }
    const detected = detectPdfBrowser();
    this._pdfBrowserCache = detected;
    this._pdfBrowserCacheAt = Date.now();
    return detected;
  }

  resolveProjectPath(candidate, { persist = true } = {}) {
    if (typeof candidate === 'string' && candidate.trim()) {
      const normalized = normalizeUserDirPath(candidate) || path.resolve(candidate.trim());
      this.lastProjectPath = normalized;
      if (persist && isExistingDirectory(normalized)) {
        recordRecentProject(this.pluginDataDir, normalized);
      }
      return normalized;
    }
    if (this.recorder.active?.projectPath) {
      return this.recorder.active.projectPath;
    }
    if (this.lastProjectPath && isExistingDirectory(this.lastProjectPath)) {
      return this.lastProjectPath;
    }
    const persisted = resolveInitialProjectPath(this.pluginDataDir);
    this.lastProjectPath = persisted;
    return persisted;
  }

  buildSnapshot({ projectPath, meetingId, refreshEnv = false } = {}) {
    const resolvedProject = this.resolveProjectPath(projectPath);
    const meetings = listMeetings(resolvedProject);
    const recording = this.recorder.getRecordingStatus();
    const selectedId = meetingId || recording.meetingId || meetings[0]?.id || null;
    const selectedMeeting = selectedId ? getMeeting(resolvedProject, selectedId, { includeContent: true }) : null;
    const transcriptionJob = selectedId ? this.transcriber.getJob(selectedId) : null;
    const backgroundAgentJob = selectedId ? this._serializeBgJob(this.bgJobs.get(selectedId)) : null;
    const config = loadMeetingConfig(this.pluginDataDir);
    const recentProjects = listEnrichedRecentProjects(this.pluginDataDir, resolvedProject);
    const detectedPdfBrowserPath = this.getCachedPdfBrowser({ force: refreshEnv });
    const env = this.recorder.checkEnvironment({ force: refreshEnv });
    const uiConfig = redactMeetingConfigForUi(config, this.pluginDataDir);

    return {
      projectPath: resolvedProject,
      generatedAt: new Date().toISOString(),
      environment: {
        ...env,
        pdfReady: Boolean(detectedPdfBrowserPath),
        pdfBrowserPath: detectedPdfBrowserPath,
        conversationServiceReady: isConversationServiceConfigured(this.conversationEnv),
      },
      config: {
        ...uiConfig,
        detectedPdfBrowser: getBrowserDisplayName(detectedPdfBrowserPath),
      },
      templates: MEETING_TEMPLATES,
      recording,
      transcriptionJob,
      backgroundAgentJob,
      meetings,
      selectedMeeting,
      recentProjects,
    };
  }

  async handleToolCall(toolName, toolArgs = {}) {
    if (toolName === 'ui_preview_meeting_studio') {
      const snapshot = this.buildSnapshot({
        projectPath: toolArgs.projectPath,
        meetingId: toolArgs.meetingId,
      });
      const recLine = snapshot.recording.isRecording
        ? `Recording active: "${snapshot.recording.title}" (${snapshot.recording.elapsedSec}s, ${snapshot.recording.state})`
        : 'Recorder: idle';
      const summaryText = [
        `Along Meeting (${snapshot.meetings.length} meetings in ${snapshot.projectPath}/docs/meetings/).`,
        recLine,
        `Local Whisper: ${snapshot.environment.whisperReady ? 'Ready' : 'Not configured'} | Native macOS Recorder: ${snapshot.environment.nativeRecorderReady ? 'Ready' : 'Pending/Non-macOS'} | ConversationService: ${snapshot.environment.conversationServiceReady ? 'Ready' : 'Unavailable'}`,
      ].join('\n');
      return {
        content: [{ type: 'text', text: summaryText }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'meeting_list') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const meetings = listMeetings(projectPath);
      return {
        content: [
          {
            type: 'text',
            text:
              meetings.length === 0
                ? `No meetings found in ${projectPath}/docs/meetings/.`
                : meetings
                    .map(
                      (m) =>
                        `- ${m.id} | "${m.title}" | status=${m.status} | duration=${m.durationSec}s | transcript=${m.hasTranscript} | summary=${m.hasSummary}`
                    )
                    .join('\n'),
          },
        ],
        structuredContent: { projectPath, meetings },
      };
    }

    if (toolName === 'meeting_get') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const meeting = getMeeting(projectPath, toolArgs.meetingId, { includeContent: true });
      if (!meeting) throw new Error(`Meeting not found: ${toolArgs.meetingId}`);
      return {
        content: [
          {
            type: 'text',
            text: `Meeting "${meeting.title}" (${meeting.id}) — status: ${meeting.status}, duration: ${meeting.durationSec}s, bookmarks: ${meeting.bookmarks.length}, hasTranscript: ${meeting.hasTranscript}, hasSummary: ${meeting.hasSummary}`,
          },
        ],
        structuredContent: meeting,
      };
    }

    if (toolName === 'meeting_save_transcript') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const updated = saveTranscript(projectPath, toolArgs.meetingId, {
        engine: toolArgs.engine || 'antigravity_native',
        language: toolArgs.language,
        segments: Array.isArray(toolArgs.segments) ? toolArgs.segments : [],
        rawMarkdown: toolArgs.rawMarkdown || '',
        append: Boolean(toolArgs.append),
        sessionIndex: toolArgs.sessionIndex,
        chunkIndices: Array.isArray(toolArgs.chunkIndices) ? toolArgs.chunkIndices : undefined,
      });
      return {
        content: [
          {
            type: 'text',
            text: `Saved transcript to ${updated.transcriptPath} (${updated.transcriptSegments?.length || 0} segments).`,
          },
        ],
        structuredContent: updated,
      };
    }

    if (toolName === 'meeting_save_summary') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      let updated = saveSummary(projectPath, toolArgs.meetingId, {
        template: toolArgs.template,
        markdown: toolArgs.markdown,
        decisions: toolArgs.decisions,
        actionItems: toolArgs.actionItems,
      });

      const config = loadMeetingConfig(this.pluginDataDir);
      let pdfNote = '';
      try {
        const pdfRes = await generateMeetingPdf({
          projectPath,
          meetingId: toolArgs.meetingId,
          branding: {
            pdfOrgName: config.pdfOrgName,
            pdfLogoPath: config.pdfLogoPath,
            pdfFooterText: config.pdfFooterText,
          },
          includeTranscript: false,
        });
        updated = pdfRes.meeting;
        pdfNote = ` Auto-generated PDF report at ${pdfRes.pdfPath}.`;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        updated = getMeeting(projectPath, toolArgs.meetingId, { includeContent: true }) || updated;
        pdfNote = ` (PDF auto-export skipped: ${errMsg})`;
      }

      return {
        content: [
          {
            type: 'text',
            text: `Saved summary to ${updated.summaryPath} (${updated.actionItems?.length || 0} action items, ${updated.decisions?.length || 0} decisions).${pdfNote}`,
          },
        ],
        structuredContent: updated,
      };
    }

    if (toolName === 'meeting_export_pdf') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const config = loadMeetingConfig(this.pluginDataDir);
      const pdfRes = await generateMeetingPdf({
        projectPath,
        meetingId: toolArgs.meetingId,
        branding: {
          pdfOrgName: config.pdfOrgName,
          pdfLogoPath: config.pdfLogoPath,
          pdfFooterText: config.pdfFooterText,
        },
        includeTranscript: Boolean(toolArgs.includeTranscript),
      });
      return {
        content: [
          {
            type: 'text',
            text: `Exported PDF report to ${pdfRes.pdfPath} (${Math.round(pdfRes.sizeBytes / 1024)} KB${pdfRes.includeTranscript ? ', with full transcript appendix' : ''}).`,
          },
        ],
        structuredContent: {
          pdfPath: pdfRes.pdfPath,
          sizeBytes: pdfRes.sizeBytes,
          updatedAt: pdfRes.updatedAt,
          includeTranscript: pdfRes.includeTranscript,
          browserName: pdfRes.browserName,
          meeting: pdfRes.meeting,
        },
      };
    }

    if (toolName === 'app_meeting_snapshot') {
      if (typeof toolArgs.projectPath === 'string' && toolArgs.projectPath.trim()) {
        const requested = normalizeUserDirPath(toolArgs.projectPath);
        if (!requested || !isExistingDirectory(requested)) {
          throw new Error(`ไม่พบโฟลเดอร์โปรเจกต์: ${toolArgs.projectPath.trim()}`);
        }
        if (this.recorder.active && this.recorder.active.projectPath !== requested) {
          throw new Error('กรุณาหยุดการอัดเสียงก่อนเปลี่ยนโปรเจกต์ เพื่อป้องกันไฟล์เสียงบันทึกผิดโฟลเดอร์');
        }
      }
      const snapshot = this.buildSnapshot({
        projectPath: toolArgs.projectPath,
        meetingId: toolArgs.meetingId,
      });
      if (snapshot.selectedMeeting?.id && this.bgJobs.has(snapshot.selectedMeeting.id)) {
        snapshot.backgroundAgentJob = await this._refreshBackgroundJob(
          snapshot.selectedMeeting.id,
          snapshot.selectedMeeting
        );
      }
      return {
        content: [{ type: 'text', text: `Along Meeting snapshot @ ${snapshot.generatedAt}` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_start_recording') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const config = loadMeetingConfig(this.pluginDataDir);
      const result = await this.recorder.startRecording({
        projectPath,
        meetingId: toolArgs.meetingId,
        title: toolArgs.title || 'Untitled Meeting',
        template: toolArgs.template || config.defaultTemplate,
        source: toolArgs.source || config.defaultSource,
        language: toolArgs.language || config.defaultLanguage,
        chunkSeconds: toolArgs.chunkSeconds || config.chunkSeconds,
        startMicMuted: Boolean(toolArgs.startMicMuted),
      });
      const snapshot = this.buildSnapshot({ projectPath, meetingId: result.meeting.id });
      return {
        content: [{ type: 'text', text: `Started recording "${result.meeting.title}" (round ${result.recording.sessionIndex || 1})` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_set_mic_muted') {
      const status = this.recorder.setMicMuted(Boolean(toolArgs.muted));
      const snapshot = this.buildSnapshot();
      return {
        content: [{ type: 'text', text: status.micMuted ? 'Microphone muted' : 'Microphone unmuted' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_pause_recording') {
      this.recorder.pauseRecording();
      const snapshot = this.buildSnapshot();
      return {
        content: [{ type: 'text', text: 'Recording paused' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_resume_recording') {
      this.recorder.resumeRecording();
      const snapshot = this.buildSnapshot();
      return {
        content: [{ type: 'text', text: 'Recording resumed' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_stop_recording') {
      const res = await this.recorder.stopRecording();
      const snapshot = this.buildSnapshot({
        projectPath: res.meeting?.meetingDir ? path.resolve(res.meeting.meetingDir, '..', '..', '..') : undefined,
        meetingId: res.meeting?.id,
      });
      return {
        content: [{ type: 'text', text: `Stopped recording "${res.meeting?.title || ''}"` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_import_audio') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const config = loadMeetingConfig(this.pluginDataDir);
      const imported = this.recorder.importAudioFile({
        projectPath,
        meetingId: toolArgs.meetingId,
        sourceFilePath: toolArgs.sourceFilePath,
        base64Data: toolArgs.base64Data,
        fileName: toolArgs.fileName,
        title: toolArgs.title,
        template: toolArgs.template || config.defaultTemplate,
        language: toolArgs.language || config.defaultLanguage,
      });
      const snapshot = this.buildSnapshot({ projectPath, meetingId: imported.id });
      return {
        content: [{ type: 'text', text: `Imported audio as "${imported.title}" (${imported.id})` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_add_bookmark') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const rec = this.recorder.getRecordingStatus();
      const timeSec =
        toolArgs.timeSec !== undefined && toolArgs.timeSec !== null
          ? Number(toolArgs.timeSec)
          : rec.meetingId === toolArgs.meetingId
            ? rec.elapsedSec
            : 0;
      const sessionIndex =
        rec.meetingId === toolArgs.meetingId && rec.sessionIndex ? rec.sessionIndex : undefined;
      addBookmark(projectPath, toolArgs.meetingId, {
        timeSec,
        text: toolArgs.text,
        tag: toolArgs.tag || 'note',
        sessionIndex,
      });
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [{ type: 'text', text: 'Bookmark added' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_delete_bookmark') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      deleteBookmark(projectPath, toolArgs.meetingId, toolArgs.bookmarkId);
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [{ type: 'text', text: 'Bookmark deleted' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_update_meta') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const patch = {};
      if (typeof toolArgs.title === 'string' && toolArgs.title.trim()) patch.title = toolArgs.title.trim();
      if (typeof toolArgs.template === 'string') patch.template = toolArgs.template;
      if (typeof toolArgs.language === 'string') patch.language = toolArgs.language;
      if (toolArgs.speakers && typeof toolArgs.speakers === 'object') patch.speakers = toolArgs.speakers;
      if (toolArgs.clearError === true || toolArgs.lastError === null) {
        patch.lastError = null;
        const job = this.transcriber.getJob(toolArgs.meetingId);
        if (job && job.status === 'error') {
          this.transcriber.jobs.delete(toolArgs.meetingId);
        }
      }
      updateMeetingMeta(projectPath, toolArgs.meetingId, patch);
      if (patch.title) {
        this.recorder.updateActiveTitle(toolArgs.meetingId, patch.title);
      }
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [{ type: 'text', text: 'Meeting updated' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_start_transcription') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const result = await this.transcriber.startTranscription({
        projectPath,
        meetingId: toolArgs.meetingId,
        engine: toolArgs.engine,
        language: toolArgs.language,
        template: toolArgs.template,
        forceRetranscribe: Boolean(toolArgs.forceRetranscribe),
        excludeMic: Boolean(toolArgs.excludeMic),
      });
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [{ type: 'text', text: result.job.message }],
        structuredContent: {
          ...snapshot,
          transcriptionJob: result.job,
        },
      };
    }

    if (toolName === 'app_meeting_cancel_transcription') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const res = this.transcriber.cancelTranscription({
        projectPath,
        meetingId: toolArgs.meetingId,
      });
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [
          {
            type: 'text',
            text: res.cancelled ? 'Transcription cancelled.' : 'No active transcription to cancel.',
          },
        ],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_build_prompt') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const meeting = getMeeting(projectPath, toolArgs.meetingId, { includeContent: true });
      if (!meeting) throw new Error(`Meeting not found: ${toolArgs.meetingId}`);

      let prompt = '';
      if (toolArgs.action === 'summarize') {
        prompt = buildAgentSummaryPrompt({
          meeting,
          templateId: toolArgs.template || meeting.template,
          mode: 'from_transcript',
          customInstructions: toolArgs.customInstructions || '',
        });
      } else if (toolArgs.action === 'native_analyze') {
        prompt = buildAgentSummaryPrompt({
          meeting,
          templateId: toolArgs.template || meeting.template,
          mode: 'antigravity_native',
          customInstructions: toolArgs.customInstructions || '',
        });
      } else {
        throw new Error(`Unknown prompt action: ${toolArgs.action}`);
      }

      return {
        content: [{ type: 'text', text: prompt }],
        structuredContent: {
          action: toolArgs.action,
          meetingId: meeting.id,
          prompt,
        },
      };
    }

    if (toolName === 'app_meeting_read_audio') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const audio = readMeetingAudioBase64(projectPath, toolArgs.meetingId, toolArgs.fileName);
      return {
        content: [{ type: 'text', text: `Loaded ${audio.fileName} (${audio.sizeBytes} bytes)` }],
        structuredContent: audio,
      };
    }

    if (toolName === 'app_meeting_delete_audio') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      this.transcriber.cancelTranscription({ projectPath, meetingId: toolArgs.meetingId });
      const res = deleteMeetingAudio(projectPath, toolArgs.meetingId);
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [{ type: 'text', text: `Removed ${res.removedFiles} audio file(s).` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_delete') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      this.transcriber.cancelTranscription({ projectPath, meetingId: toolArgs.meetingId });
      if (toolArgs.meetingId) {
        this.bgJobs.delete(toolArgs.meetingId);
      }
      deleteMeeting(projectPath, toolArgs.meetingId);
      const snapshot = this.buildSnapshot({ projectPath });
      return {
        content: [{ type: 'text', text: `Deleted meeting ${toolArgs.meetingId}` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_update_config') {
      saveMeetingConfig(this.pluginDataDir, toolArgs);
      this.recorder.invalidateEnvironmentCache();
      this._pdfBrowserCache = undefined;
      this._pdfBrowserCacheAt = 0;
      const snapshot = this.buildSnapshot({ refreshEnv: true });
      return {
        content: [{ type: 'text', text: 'Along Meeting config updated.' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_permissions') {
      const action = toolArgs.action || 'check';
      if (action === 'request') {
        this.recorder.requestPermissions();
      } else if (action === 'open_mic') {
        this.recorder.openSystemSettings('mic');
      } else if (action === 'open_screen') {
        this.recorder.openSystemSettings('screen');
      }
      const snapshot = this.buildSnapshot({ refreshEnv: true });
      return {
        content: [{ type: 'text', text: `Permissions action "${action}" completed.` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_pick_folder') {
      if (this.recorder.active) {
        throw new Error('กรุณาหยุดการอัดเสียงก่อนเปลี่ยนโปรเจกต์ เพื่อป้องกันไฟล์เสียงบันทึกผิดโฟลเดอร์');
      }
      const defaultPath = toolArgs.defaultPath || this.resolveProjectPath(undefined, { persist: false });
      const result = await pickProjectFolderNative({
        defaultPath,
        prompt: toolArgs.prompt,
      });
      if (result.status === 'picked' && result.path) {
        const snapshot = this.buildSnapshot({ projectPath: result.path });
        return {
          content: [{ type: 'text', text: `Switched project to ${result.path}` }],
          structuredContent: {
            ...result,
            snapshot,
          },
        };
      }
      return {
        content: [{ type: 'text', text: result.message || `Folder picker: ${result.status}` }],
        structuredContent: result,
      };
    }

    if (toolName === 'app_meeting_browse_dirs') {
      const currentProjectPath =
        toolArgs.currentProjectPath || this.resolveProjectPath(undefined, { persist: false });
      const browse = browseDirectories({
        dirPath: toolArgs.dirPath,
        currentProjectPath,
        showHidden: Boolean(toolArgs.showHidden),
      });
      return {
        content: [{ type: 'text', text: `Browsing ${browse.currentPath} (${browse.entries.length} folders)` }],
        structuredContent: browse,
      };
    }

    if (toolName === 'app_meeting_manage_projects') {
      manageRecentProject(this.pluginDataDir, {
        action: toolArgs.action,
        projectPath: toolArgs.projectPath,
      });
      const activePath =
        typeof toolArgs.activeProjectPath === 'string' && toolArgs.activeProjectPath.trim()
          ? toolArgs.activeProjectPath
          : undefined;
      const snapshot = this.buildSnapshot({ projectPath: activePath });
      return {
        content: [{ type: 'text', text: `Project "${toolArgs.projectPath}" updated (${toolArgs.action}).` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_reveal_folder') {
      const targetProject = toolArgs.projectPath || this.resolveProjectPath(undefined, { persist: false });
      const res = await revealFolderInOs(targetProject);
      if (!res.ok) {
        throw new Error(res.message || 'ไม่สามารถเปิดโฟลเดอร์ได้');
      }
      return {
        content: [{ type: 'text', text: `Opened ${res.openedPath}` }],
        structuredContent: res,
      };
    }

    if (toolName === 'app_meeting_export_pdf') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const config = loadMeetingConfig(this.pluginDataDir);
      const pdfRes = await generateMeetingPdf({
        projectPath,
        meetingId: toolArgs.meetingId,
        branding: {
          pdfOrgName: config.pdfOrgName,
          pdfLogoPath: config.pdfLogoPath,
          pdfFooterText: config.pdfFooterText,
        },
        includeTranscript: Boolean(toolArgs.includeTranscript),
      });
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [{ type: 'text', text: `Exported PDF report to ${pdfRes.pdfPath}` }],
        structuredContent: {
          pdfPath: pdfRes.pdfPath,
          sizeBytes: pdfRes.sizeBytes,
          updatedAt: pdfRes.updatedAt,
          includeTranscript: pdfRes.includeTranscript,
          browserName: pdfRes.browserName,
          snapshot,
        },
      };
    }

    if (toolName === 'app_meeting_open_pdf') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const meeting = getMeeting(projectPath, toolArgs.meetingId, { includeContent: false });
      if (!meeting || !meeting.pdfReportPath) {
        throw new Error('ยังไม่พบไฟล์ report.pdf สำหรับการประชุมนี้ กรุณากดส่งออก PDF ก่อน');
      }
      const mode = toolArgs.mode === 'reveal' ? 'reveal' : 'open';
      const res =
        mode === 'reveal'
          ? await revealFileInOs(meeting.pdfReportPath)
          : await openFileInOs(meeting.pdfReportPath);
      if (!res.ok) {
        throw new Error(res.message || 'ไม่สามารถเปิดไฟล์ PDF ได้');
      }
      return {
        content: [{ type: 'text', text: `${mode === 'reveal' ? 'Revealed' : 'Opened'} ${res.openedPath}` }],
        structuredContent: res,
      };
    }

    if (toolName === 'app_meeting_pick_logo') {
      const result = await pickImageFileNative({
        defaultPath: toolArgs.defaultPath,
      });
      return {
        content: [{ type: 'text', text: result.message || `Logo picker: ${result.status}` }],
        structuredContent: result,
      };
    }

    if (toolName === 'app_meeting_dispatch_background') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const meeting = getMeeting(projectPath, toolArgs.meetingId, { includeContent: false });
      if (!meeting) throw new Error(`Meeting not found: ${toolArgs.meetingId}`);

      const config = loadMeetingConfig(this.pluginDataDir);
      const chatTitle =
        typeof toolArgs.title === 'string' && toolArgs.title.trim()
          ? toolArgs.title.trim()
          : `สรุปประชุม: ${meeting.title}`;
      const chosenModel = toolArgs.model || config.antigravityModel || 'pro';
      const created = await createBackgroundConversation(
        {
          prompt: toolArgs.prompt,
          title: chatTitle,
          model: chosenModel,
          tags: ['along-meeting'],
        },
        {
          env: this.conversationEnv,
          fetchImpl: this.fetchImpl,
        }
      );

      const job = {
        meetingId: meeting.id,
        conversationId: created.conversationId,
        title: created.title || chatTitle,
        label:
          typeof toolArgs.label === 'string' && toolArgs.label.trim()
            ? toolArgs.label.trim()
            : 'วิเคราะห์และสรุปประชุม',
        baselineSummaryUpdatedAt:
          typeof toolArgs.baselineSummaryUpdatedAt === 'string'
            ? toolArgs.baselineSummaryUpdatedAt
            : meeting.summaryUpdatedAt || null,
        startedAt: Date.now(),
        status: 'running',
        runState: created.runState || 'RUN_STATE_RUNNING',
        idleChecks: 0,
        error: null,
      };
      this.bgJobs.set(meeting.id, job);

      return {
        content: [
          {
            type: 'text',
            text: `Started background conversation "${job.title}" (${created.conversationId})`,
          },
        ],
        structuredContent: {
          ok: true,
          conversationId: created.conversationId,
          title: job.title,
          runState: job.runState,
          job: this._serializeBgJob(job),
        },
      };
    }

    if (toolName === 'app_meeting_dismiss_bg_job') {
      if (toolArgs.meetingId) {
        this.bgJobs.delete(toolArgs.meetingId);
      }
      const snapshot = this.buildSnapshot({
        projectPath: toolArgs.projectPath,
        meetingId: toolArgs.meetingId,
      });
      return {
        content: [{ type: 'text', text: 'Dismissed background job status' }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_cancel_bg_job') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const existing = toolArgs.meetingId ? this.bgJobs.get(toolArgs.meetingId) : null;
      const targetConvId =
        (typeof toolArgs.conversationId === 'string' && toolArgs.conversationId.trim()) ||
        existing?.conversationId ||
        '';

      if (toolArgs.meetingId) {
        this.bgJobs.delete(toolArgs.meetingId);
        if (this.transcriber.getJob(toolArgs.meetingId)?.engine === 'antigravity_native') {
          this.transcriber.cancelTranscription({ projectPath, meetingId: toolArgs.meetingId });
        }
      }

      let deletedConversation = false;
      let deleteError = null;
      if (targetConvId && isConversationServiceConfigured(this.conversationEnv)) {
        try {
          await deleteConversation(targetConvId, {
            env: this.conversationEnv,
            fetchImpl: this.fetchImpl,
          });
          deletedConversation = true;
        } catch (err) {
          deleteError = err instanceof Error ? err.message : String(err);
        }
      }

      const snapshot = this.buildSnapshot({
        projectPath,
        meetingId: toolArgs.meetingId,
      });
      return {
        content: [
          {
            type: 'text',
            text: deletedConversation
              ? `Cancelled background job and deleted conversation ${targetConvId}`
              : 'Cancelled background job tracking',
          },
        ],
        structuredContent: {
          ok: true,
          cancelled: true,
          deletedConversation,
          conversationId: targetConvId || null,
          deleteError,
          snapshot,
        },
      };
    }

    return null;
  }
}
