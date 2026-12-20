import path from 'node:path';
import {
  MEETING_TEMPLATES,
  getDefaultStandaloneLibraryDir,
  isKeychainManagedMode,
  isStandaloneMode,
  listEnrichedRecentProjects,
  loadMeetingConfig,
  manageRecentProject,
  recordRecentProject,
  redactMeetingConfigForUi,
  resolveInitialProjectPath,
  saveMeetingConfig,
} from './meeting-config.mjs';
import { WhisperModelDownloader } from './whisper-downloader.mjs';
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
  PDF_ENGINE_DISPLAY_NAME,
  PDF_ENGINE_ID,
  generateMeetingPdf,
  generateTranscriptPdf,
} from './pdf-report.mjs';
import {
  addBookmark,
  bulkUpdateMeetings,
  createGroup,
  deleteBookmark,
  deleteGroup,
  deleteMeeting,
  deleteMeetingAudio,
  getMeeting,
  listGroups,
  listMeetings,
  readMeetingAudioBase64,
  reorderGroups,
  saveSummary,
  saveTranscript,
  updateGroup,
  updateMeetingMeta,
} from './meeting-store.mjs';
import { RecorderManager } from './recorder-manager.mjs';
import {
  TranscribeManager,
  buildAgentSummaryPrompt,
  summarizeDeltaWithGemini,
} from './transcribe-manager.mjs';
import {
  AgyCliRunner,
  detectAgyCli,
  launchAgySetupTerminal,
} from './agy-cli-runner.mjs';
import {
  DEFAULT_AGY_MAX_BATCH_BYTES,
  DEFAULT_AGY_MAX_FILES_PER_BATCH,
  DEFAULT_AGY_MAX_SINGLE_FILE_BYTES,
  formatBytesMb,
  planNativeAgyExecution,
} from './native-audio-planner.mjs';
import {
  LivePipelineManager,
  resolveLiveEnginePairing,
} from './live-pipeline-manager.mjs';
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
        'Open Along Meeting (MCP App) in the side pane or sidebar to record meetings (macOS & Windows Dual-Channel System Audio + Mic, no virtual audio drivers required), import audio files, take timestamped bookmarks, transcribe offline via whisper.cpp or Antigravity Native, summarize with templates, and optionally hand off to PRD / PM Workspace / ClickUp / Google Sheet.',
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
            enum: ['antigravity_native', 'local_whisper', 'gemini_api'],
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
          preserveExisting: {
            type: 'boolean',
            description: 'Keep all existing transcript segments when appending partial/batched chunks.',
          },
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
          stage: {
            type: 'string',
            enum: ['live_draft', 'final'],
            description: 'Summary stage: "live_draft" skips PDF generation during active live recording; "final" (default) auto-generates report.pdf.',
          },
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
                timestamp: { type: 'string' },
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
        'Generate an Executive A4 PDF report at docs/meetings/<meetingId>/report.pdf (summary + optional full transcript appendix) or docs/meetings/<meetingId>/transcript.pdf (standalone full transcript + bookmarks, works without a summary).',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string', description: 'Workspace root path' },
          meetingId: { type: 'string', description: 'Meeting folder ID' },
          kind: {
            type: 'string',
            enum: ['report', 'transcript'],
            description: 'PDF kind to generate: "report" (default, report.pdf) or "transcript" (standalone transcript.pdf)',
          },
          includeTranscript: {
            type: 'boolean',
            description: 'Append full transcript as an appendix in report.pdf (default: false; ignored when kind="transcript")',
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
      description: 'App-only tool to start native macOS/Windows dual-channel audio recording (optionally appending a new round to an existing meetingId).',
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
          liveMode: { type: 'boolean', description: 'Enable live incremental transcription & rolling summary while recording.' },
          liveSpeedPreset: { type: 'string', enum: ['fast', 'balanced', 'saver', 'custom'] },
          engine: { type: 'string', enum: ['antigravity_native', 'local_whisper', 'gemini_api'] },
          groupId: { type: ['string', 'null'] },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_set_live_processing',
      description: 'App-only tool to pause, resume, or retry the active live incremental transcription/summarization pipeline during recording.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          action: { type: 'string', enum: ['pause', 'resume', 'retry'] },
        },
        required: ['meetingId', 'action'],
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
          groupId: { type: ['string', 'null'] },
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
      description: 'App-only tool to update meeting title, template, language, speakers, group assignment, or pinned state.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          title: { type: 'string' },
          template: { type: 'string' },
          language: { type: 'string' },
          groupId: { type: ['string', 'null'] },
          pinned: { type: 'boolean' },
          speakers: { type: 'object', additionalProperties: { type: 'string' } },
          clearError: { type: 'boolean', description: 'Clear stale meeting.lastError and errored transcription job notice.' },
          selectedMeetingId: { type: 'string', description: 'Optional currently selected meetingId to preserve in snapshot.' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_manage_groups',
      description: 'App-only tool to create, update, reorder, or delete logical meeting groups in docs/meetings/groups.json.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'update', 'delete', 'reorder'] },
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          groupId: { type: 'string' },
          name: { type: 'string' },
          color: { type: 'string' },
          orderedIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['action'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_bulk_update',
      description: 'App-only tool to assign a group or pinned state to multiple meetings at once.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingIds: { type: 'array', items: { type: 'string' } },
          groupId: { type: ['string', 'null'] },
          pinned: { type: 'boolean' },
          selectedMeetingId: { type: 'string' },
        },
        required: ['meetingIds'],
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
          engine: { type: 'string', enum: ['antigravity_native', 'local_whisper', 'gemini_api'] },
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
          selectedMeetingId: { type: 'string', description: 'Optional currently selected meetingId to preserve if different from deleted meeting.' },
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
          liveModeEnabled: { type: 'boolean' },
          liveSpeedPreset: { type: 'string', enum: ['fast', 'balanced', 'saver', 'custom'] },
          liveChunkSecondsFast: { type: 'number' },
          liveChunkSecondsNative: { type: 'number' },
          liveSummaryEveryChunks: { type: 'number' },
          liveAutoFinalPolish: { type: 'boolean' },
          whisperBinaryPath: { type: 'string' },
          whisperModelPath: { type: 'string' },
          agyCliPath: { type: 'string' },
          agyCliModel: { type: 'string' },
          liveAgyCliModel: { type: 'string' },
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
      description: 'App-only tool to check, request, or open macOS/Windows audio permissions & privacy settings.',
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
      description: 'App-only tool to export or regenerate docs/meetings/<meetingId>/report.pdf or transcript.pdf and return updated snapshot.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          kind: { type: 'string', enum: ['report', 'transcript'] },
          includeTranscript: { type: 'boolean' },
        },
        required: ['meetingId'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_open_pdf',
      description: 'App-only tool to open docs/meetings/<meetingId>/report.pdf or transcript.pdf in default viewer (Preview) or reveal it in Finder.',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          kind: { type: 'string', enum: ['report', 'transcript'] },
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
        'App-only tool to dispatch a meeting analysis/summarization prompt in the background via agy CLI (primary) or Antigravity ConversationService (fallback).',
      inputSchema: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
          prompt: { type: 'string' },
          title: { type: 'string' },
          label: { type: 'string' },
          baselineSummaryUpdatedAt: { type: 'string' },
          model: { type: 'string' },
          runner: { type: 'string', enum: ['auto', 'agy_cli', 'conversation_service'] },
        },
        required: ['meetingId', 'prompt'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_setup_agy',
      description:
        'App-only tool to check Antigravity CLI (agy) availability or launch a terminal window to install and authenticate agy CLI.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['auto', 'install_and_login', 'login', 'check'] },
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
        },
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
      description: 'App-only tool to cancel a running Antigravity background agent job by terminating an active agy CLI process or attempting DeleteConversation when ConversationService is available.',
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
    {
      name: 'app_meeting_download_whisper_model',
      description: 'App-only tool to start, cancel, or inspect on-demand download of the offline Whisper model.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'cancel', 'status'] },
          projectPath: { type: 'string' },
          meetingId: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_meeting_set_runtime_secret',
      description: 'App-only tool used by the macOS Standalone Keychain host to update GEMINI_API_KEY in memory without writing plaintext secrets to disk.',
      inputSchema: {
        type: 'object',
        properties: {
          geminiApiKey: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
  ];
}

const AGY_CLI_CACHE_TTL_MS = 15_000;
const BG_JOB_GRACE_MS = 4_000;
const BG_JOB_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BG_JOB_LOGS = 100;

export class MeetingService {
  constructor(pluginDataDir, options = {}) {
    this.pluginDataDir = pluginDataDir;
    this.conversationEnv = options.conversationEnv || process.env;
    this.fetchImpl = options.fetchImpl || fetch;
    this.agyRunner =
      options.agyRunner ||
      new AgyCliRunner({
        env: options.agyEnv || process.env,
        ...(options.agySpawnFn ? { spawnFn: options.agySpawnFn } : {}),
        ...(options.agyTimeoutMs ? { timeoutMs: options.agyTimeoutMs } : {}),
      });
    this.agyDetectFn =
      options.agyDetectFn ||
      ((customPath) => detectAgyCli(customPath, { env: options.agyEnv || process.env }));
    this.agySetupFn = options.agySetupFn || ((opts) => launchAgySetupTerminal(opts));
    this.agyMaxBatchBytes = options.agyMaxBatchBytes ?? DEFAULT_AGY_MAX_BATCH_BYTES;
    this.agyMaxSingleFileBytes = options.agyMaxSingleFileBytes ?? DEFAULT_AGY_MAX_SINGLE_FILE_BYTES;
    this.agyMaxFilesPerBatch = options.agyMaxFilesPerBatch ?? DEFAULT_AGY_MAX_FILES_PER_BATCH;
    this.agySplitSliceSeconds = options.agySplitSliceSeconds;
    this.agyConverterOverride = options.agyConverterOverride;
    this.transcriber = new TranscribeManager(pluginDataDir, { fetchImpl: this.fetchImpl });
    this.whisperDownloader =
      options.whisperDownloader ||
      new WhisperModelDownloader({
        pluginDataDir,
        fetchImpl: this.fetchImpl,
        onProgress: (status) => {
          if (status.state === 'ready') {
            this.recorder?.invalidateEnvironmentCache?.();
          }
          if (typeof options.onWhisperDownloadProgress === 'function') {
            options.onWhisperDownloadProgress(status);
          }
        },
      });
    this.livePipeline =
      options.livePipeline ||
      new LivePipelineManager(pluginDataDir, {
        agyRunner: this.agyRunner,
        getAgyCliPath: () => this.getCachedAgyCli({ force: false }),
        fetchImpl: this.fetchImpl,
        ...(options.liveRunWhisperFn ? { runWhisperFn: options.liveRunWhisperFn } : {}),
        ...(options.liveTranscribeGeminiFn ? { transcribeGeminiFn: options.liveTranscribeGeminiFn } : {}),
        ...(options.liveSummarizeGeminiFn ? { summarizeGeminiFn: options.liveSummarizeGeminiFn } : {}),
        maxBatchBytes: this.agyMaxBatchBytes,
        maxFilesPerBatch: this.agyMaxFilesPerBatch,
        onFinalPolish: (payload) => this._runLiveFinalPolish(payload),
      });
    this.recorder = new RecorderManager(pluginDataDir, {
      onChunkFinalized: (ev) => {
        if (ev?.liveMode) {
          this.livePipeline.enqueueChunk(ev);
        }
      },
      onRecordingStopped: (ev) => {
        if (ev?.liveMode) {
          this.livePipeline.onRecordingStopped(ev);
        }
      },
    });
    this.bgJobs = new Map();
    this._nativePromptContexts = new Map();
    this.lastProjectPath = null;
    this._agyCliCache = undefined;
    this._agyCliCacheAt = 0;
  }

  async _runLiveFinalPolish({
    projectPath,
    meetingId,
    templateId,
    summaryEngine,
    geminiKey,
    geminiModel,
  }) {
    const latestMeeting = getMeeting(projectPath, meetingId, { includeContent: true });
    if (!latestMeeting || !latestMeeting.hasTranscript) return;
    const tpl = templateId || latestMeeting.template || 'general_mom';

    if (summaryEngine === 'gemini_api' && geminiKey) {
      const res = await (this.livePipeline?.summarizeGeminiFn || summarizeDeltaWithGemini)({
        apiKey: geminiKey,
        model: geminiModel || 'gemini-2.5-flash',
        meeting: latestMeeting,
        templateId: tpl,
        fullTranscriptMarkdown: latestMeeting.transcriptMarkdown || '',
        stage: 'final',
        fetchImpl: this.fetchImpl,
      });
      await this.handleToolCall('meeting_save_summary', {
        projectPath,
        meetingId,
        template: tpl,
        markdown: res.markdown,
        decisions: res.decisions,
        actionItems: res.actionItems,
        stage: 'final',
      });
      return;
    }

    if (summaryEngine === 'agy_cli' && this.getCachedAgyCli({ force: false })) {
      const summaryPrompt = buildAgentSummaryPrompt({
        meeting: latestMeeting,
        templateId: tpl,
        mode: 'from_transcript',
      });
      await this.handleToolCall('app_meeting_dispatch_background', {
        projectPath,
        meetingId,
        prompt: summaryPrompt,
        title: `สรุปฉบับสมบูรณ์: ${latestMeeting.title}`,
        label: 'เรียบเรียงสรุปฉบับสมบูรณ์ (Final Polish)',
        baselineSummaryUpdatedAt: latestMeeting.summaryUpdatedAt || null,
        runner: 'agy_cli',
      });
    }
  }

  _appendBgJobLog(job, entry) {
    if (!job || !entry || !entry.message) return;
    if (!Array.isArray(job.logs)) job.logs = [];
    const last = job.logs[job.logs.length - 1];
    if (
      last &&
      last.level === entry.level &&
      last.message === entry.message &&
      (last.detail || null) === (entry.detail || null)
    ) {
      return;
    }
    job.logs.push({
      ts: entry.ts || new Date().toISOString(),
      level: entry.level || 'info',
      message: String(entry.message),
      ...(entry.detail ? { detail: String(entry.detail) } : {}),
    });
    if (job.logs.length > MAX_BG_JOB_LOGS) {
      job.logs.splice(0, job.logs.length - MAX_BG_JOB_LOGS);
    }
  }

  _cleanupBgJob(meetingId) {
    if (!meetingId) return;
    const job = this.bgJobs.get(meetingId);
    if (!job) return;
    job.cancelled = true;
    if (typeof job.cleanupPrep === 'function') {
      const fn = job.cleanupPrep;
      job.cleanupPrep = null;
      try {
        fn();
      } catch {
        // ignore cleanup failures
      }
    }
  }

  _formatAgyStopError(res, stepContext = null) {
    const stepPrefix =
      stepContext?.phase === 'transcribe_batch'
        ? `รอบถอดเสียงที่ ${stepContext.batchIndex}/${stepContext.totalBatches}: `
        : '';
    if (res.timedOut) {
      return `${stepPrefix}Antigravity CLI (agy) ใช้เวลานานเกินกำหนดโดยยังไม่ได้บันทึกผล — สามารถกดลองใหม่ได้`;
    }
    if (res.needsAuth) {
      return 'Antigravity CLI (agy) ยังไม่ได้ล็อกอิน — กดปุ่ม "ล็อกอิน agy" เพื่อเข้าสู่ระบบครั้งเดียว แล้วลองใหม่';
    }
    if (res.needsMcpPermission) {
      return 'Antigravity CLI (agy) ถูกปฏิเสธสิทธิ์เรียก MCP ในโหมด headless — เพิ่ม "mcp(along-meeting_meeting/*)" ใน permissions.allow ของ ~/.gemini/antigravity-cli/settings.json (หรืออัปเดต agy CLI เป็นรุ่นล่าสุด) แล้วลองใหม่';
    }
    if (res.mediaBudgetExceeded) {
      return `${stepPrefix}ขนาดไฟล์เสียงเกินขีดจำกัดสื่อ 24 MB ต่อรอบของ Antigravity — แนะนำติดตั้ง ffmpeg เพื่อตัดแบ่งไฟล์ขนาดใหญ่อัตโนมัติ, ลดขนาด Chunk ใน Settings, หรือสลับใช้ Local Whisper`;
    }
    if (res.error) {
      const shortErr = String(res.error).replace(/\s+/g, ' ').slice(0, 260);
      return `${stepPrefix}Antigravity CLI (agy) หยุดทำงานก่อนบันทึก${stepContext?.phase === 'transcribe_batch' ? 'บทสนทนา' : 'สรุป'}: ${shortErr}`;
    }
    if (stepContext?.phase === 'transcribe_batch') {
      return `${stepPrefix}Antigravity CLI (agy) ทำงานเสร็จแล้วแต่ยังไม่พบบทสนทนาที่บันทึกใหม่ — ตรวจสอบว่าเชื่อมปลั๊กอิน along-meeting แล้วหรือกดลองใหม่`;
    }
    return 'Antigravity CLI (agy) ทำงานเสร็จแล้วแต่ยังไม่พบสรุปประชุมใหม่ — ตรวจสอบว่าเชื่อมปลั๊กอิน along-meeting แล้วหรือกดลองใหม่';
  }

  _resolveNativeDispatchPlan(meeting, promptText) {
    if (!meeting || !Array.isArray(meeting.chunks) || meeting.chunks.length === 0) return null;
    const rawPrompt = String(promptText || '');
    const cached = this._nativePromptContexts.get(meeting.id);

    let ctx = null;
    if (cached && cached.prompt === rawPrompt) {
      ctx = cached;
    } else if (
      meeting.audioDir &&
      rawPrompt.includes(meeting.audioDir) &&
      /chunk-\d+[^`\s]*\.(m4a|wav|mp3|ogg|webm|flac|aac|caf)/i.test(rawPrompt)
    ) {
      const matchedIndices = [];
      for (const m of rawPrompt.matchAll(/chunk-(\d+)-/gi)) {
        const idx = Number(m[1]);
        if (Number.isInteger(idx) && idx >= 1) matchedIndices.push(idx);
      }
      const uniqueIndices = [...new Set(matchedIndices)];
      const excludeMic = /-system\.wav/i.test(rawPrompt) && !/-mix\.m4a/i.test(rawPrompt);
      const incremental = /append:\s*`?true`?/i.test(rawPrompt);
      ctx = {
        templateId: meeting.template,
        incremental,
        excludeMic,
        targetChunkIndices:
          uniqueIndices.length > 0 ? uniqueIndices : meeting.chunks.map((c) => c.chunkIndex),
        customInstructions: '',
      };
    }

    if (!ctx) return null;

    const targetSet =
      Array.isArray(ctx.targetChunkIndices) && ctx.targetChunkIndices.length > 0
        ? new Set(ctx.targetChunkIndices)
        : null;
    const targetChunks = targetSet
      ? meeting.chunks.filter((c) => targetSet.has(c.chunkIndex))
      : meeting.chunks;

    if (targetChunks.length === 0) return null;

    return planNativeAgyExecution({
      meeting,
      targetChunks,
      templateId: ctx.templateId || meeting.template,
      incremental: Boolean(ctx.incremental),
      excludeMic: Boolean(ctx.excludeMic),
      customInstructions: ctx.customInstructions || '',
      pluginDataDir: this.pluginDataDir,
      maxBatchBytes: this.agyMaxBatchBytes,
      maxSingleFileBytes: this.agyMaxSingleFileBytes,
      maxFilesPerBatch: this.agyMaxFilesPerBatch,
      ...(this.agySplitSliceSeconds ? { sliceSeconds: this.agySplitSliceSeconds } : {}),
      ...(this.agyConverterOverride !== undefined ? { converterOverride: this.agyConverterOverride } : {}),
    });
  }

  _serializeBgJob(job) {
    if (!job) return null;
    return {
      meetingId: job.meetingId,
      conversationId: job.conversationId,
      runner: job.runner || 'conversation_service',
      title: job.title,
      label: job.label,
      progressMessage: job.progressMessage || null,
      logs: Array.isArray(job.logs) ? job.logs : [],
      baselineSummaryUpdatedAt: job.baselineSummaryUpdatedAt,
      startedAt: job.startedAt,
      status: job.status,
      runState: job.runState,
      needsAuth: Boolean(job.needsAuth),
      error: job.error || null,
    };
  }

  getCachedAgyCli({ force = false, customPath } = {}) {
    if (
      !force &&
      customPath === undefined &&
      this._agyCliCache !== undefined &&
      Date.now() - this._agyCliCacheAt < AGY_CLI_CACHE_TTL_MS
    ) {
      return this._agyCliCache;
    }
    const effectiveCustomPath =
      customPath !== undefined ? customPath : loadMeetingConfig(this.pluginDataDir).agyCliPath;
    const detected = this.agyDetectFn(effectiveCustomPath) || null;
    if (customPath === undefined) {
      this._agyCliCache = detected;
      this._agyCliCacheAt = Date.now();
    }
    return detected;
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

    if (Date.now() - job.startedAt > (job.maxDurationMs || BG_JOB_TIMEOUT_MS)) {
      if (job.runner === 'agy_cli') {
        this._cleanupBgJob(meetingId);
        this.agyRunner.cancelJob(meetingId);
      }
      job.status = 'stopped';
      job.error =
        job.runner === 'agy_cli'
          ? `Antigravity CLI (agy) ใช้เวลานานเกินกำหนดโดยยังไม่ได้บันทึกสรุป — สามารถกดลองใหม่ได้`
          : `แชท Background "${job.title}" ใช้เวลานานเกินกำหนดโดยยังไม่ได้บันทึกสรุป — ลองเปิดดูแชทในแถบซ้ายหรือกดลองใหม่`;
      return this._serializeBgJob(job);
    }

    if (job.runner === 'agy_cli') {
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
    const groups = listGroups(resolvedProject);
    const validGroupIds = new Set(groups.map((g) => g.id));
    const meetings = listMeetings(resolvedProject).map((m) =>
      m.groupId && !validGroupIds.has(m.groupId) ? { ...m, groupId: null } : m
    );
    const recording = this.recorder.getRecordingStatus();
    const selectedId =
      (recording.isRecording && recording.meetingId) ||
      meetingId ||
      recording.meetingId ||
      meetings[0]?.id ||
      null;
    const rawSelectedMeeting = selectedId ? getMeeting(resolvedProject, selectedId, { includeContent: true }) : null;
    const selectedMeeting =
      rawSelectedMeeting && rawSelectedMeeting.groupId && !validGroupIds.has(rawSelectedMeeting.groupId)
        ? { ...rawSelectedMeeting, groupId: null }
        : rawSelectedMeeting;
    const transcriptionJob = selectedId ? this.transcriber.getJob(selectedId) : null;
    const backgroundAgentJob = selectedId ? this._serializeBgJob(this.bgJobs.get(selectedId)) : null;
    const livePipelineId = (recording.isRecording && recording.meetingId) || selectedId;
    const livePipeline = livePipelineId ? this.livePipeline.getStatus(livePipelineId) : null;
    const config = loadMeetingConfig(this.pluginDataDir);
    const recentProjects = listEnrichedRecentProjects(this.pluginDataDir, resolvedProject);
    const detectedAgyCliPath = this.getCachedAgyCli({ force: refreshEnv });
    const env = this.recorder.checkEnvironment({ force: refreshEnv });
    const uiConfig = redactMeetingConfigForUi(config, this.pluginDataDir);
    const standalone = isStandaloneMode();

    return {
      projectPath: resolvedProject,
      generatedAt: new Date().toISOString(),
      runtime: {
        mode: standalone ? 'standalone' : 'mcp',
        defaultLibraryPath: standalone ? getDefaultStandaloneLibraryDir() : null,
        keychainManaged: isKeychainManagedMode(),
        whisperDownload: this.whisperDownloader.getStatus(),
      },
      environment: {
        ...env,
        pdfReady: true,
        pdfEngine: PDF_ENGINE_ID,
        agyCliReady: Boolean(detectedAgyCliPath),
        agyCliPath: detectedAgyCliPath,
        conversationServiceReady: isConversationServiceConfigured(this.conversationEnv),
      },
      config: {
        ...uiConfig,
        detectedAgyCli: detectedAgyCliPath,
        pdfEngine: PDF_ENGINE_ID,
        pdfEngineName: PDF_ENGINE_DISPLAY_NAME,
      },
      templates: MEETING_TEMPLATES,
      recording,
      transcriptionJob,
      backgroundAgentJob,
      livePipeline,
      groups,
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
        `Local Whisper: ${snapshot.environment.whisperReady ? 'Ready' : 'Not configured'} | Native Recorder (${snapshot.environment.platform}): ${snapshot.environment.nativeRecorderReady ? 'Ready' : 'Pending/Unsupported'} | agy CLI: ${snapshot.environment.agyCliReady ? 'Ready' : 'Not installed'} | ConversationService: ${snapshot.environment.conversationServiceReady ? 'Ready' : 'Unavailable'}`,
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
        preserveExisting: Boolean(toolArgs.preserveExisting),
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
      const stage = toolArgs.stage === 'live_draft' ? 'live_draft' : 'final';
      let updated = saveSummary(projectPath, toolArgs.meetingId, {
        template: toolArgs.template,
        markdown: toolArgs.markdown,
        decisions: toolArgs.decisions,
        actionItems: toolArgs.actionItems,
        stage,
      });

      const config = loadMeetingConfig(this.pluginDataDir);
      let pdfNote = '';
      if (stage === 'live_draft') {
        pdfNote = ' (Live draft saved — PDF report will be generated on Final Polish).';
      } else {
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
      const kind = toolArgs.kind === 'transcript' ? 'transcript' : 'report';
      const branding = {
        pdfOrgName: config.pdfOrgName,
        pdfLogoPath: config.pdfLogoPath,
        pdfFooterText: config.pdfFooterText,
      };
      const pdfRes =
        kind === 'transcript'
          ? await generateTranscriptPdf({
              projectPath,
              meetingId: toolArgs.meetingId,
              branding,
            })
          : await generateMeetingPdf({
              projectPath,
              meetingId: toolArgs.meetingId,
              branding,
              includeTranscript: Boolean(toolArgs.includeTranscript),
            });
      const warnText =
        Array.isArray(pdfRes.warnings) && pdfRes.warnings.length > 0
          ? ` (Warning: ${pdfRes.warnings.join('; ')})`
          : '';
      const label =
        kind === 'transcript'
          ? 'Exported transcript PDF'
          : 'Exported PDF report';
      const detailSuffix =
        kind === 'transcript'
          ? ', full transcript'
          : pdfRes.includeTranscript
            ? ', with full transcript appendix'
            : '';
      return {
        content: [
          {
            type: 'text',
            text: `${label} to ${pdfRes.pdfPath} (${Math.round(pdfRes.sizeBytes / 1024)} KB${detailSuffix}).${warnText}`,
          },
        ],
        structuredContent: {
          pdfPath: pdfRes.pdfPath,
          kind,
          sizeBytes: pdfRes.sizeBytes,
          updatedAt: pdfRes.updatedAt,
          includeTranscript: pdfRes.includeTranscript,
          pdfEngine: pdfRes.pdfEngine,
          engineName: pdfRes.engineName,
          warnings: pdfRes.warnings || [],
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
      const liveMode =
        typeof toolArgs.liveMode === 'boolean'
          ? toolArgs.liveMode
          : Boolean(config.liveModeEnabled);
      const speedPreset =
        typeof toolArgs.liveSpeedPreset === 'string' && toolArgs.liveSpeedPreset.trim()
          ? toolArgs.liveSpeedPreset.trim()
          : config.liveSpeedPreset || 'fast';
      const configPatch = {};
      if (typeof toolArgs.liveMode === 'boolean' && toolArgs.liveMode !== Boolean(config.liveModeEnabled)) {
        configPatch.liveModeEnabled = toolArgs.liveMode;
      }
      if (
        typeof toolArgs.liveSpeedPreset === 'string' &&
        toolArgs.liveSpeedPreset !== config.liveSpeedPreset
      ) {
        configPatch.liveSpeedPreset = toolArgs.liveSpeedPreset;
      }
      if (Object.keys(configPatch).length > 0) {
        try {
          saveMeetingConfig(this.pluginDataDir, configPatch);
        } catch {
          // ignore preference persistence failure
        }
      }

      const effectiveConfig = loadMeetingConfig(this.pluginDataDir);
      const chosenEngine = toolArgs.engine || effectiveConfig.defaultEngine || 'antigravity_native';
      let effectiveChunkSeconds = toolArgs.chunkSeconds || effectiveConfig.chunkSeconds;
      if (liveMode && !toolArgs.chunkSeconds) {
        const previewPairing = resolveLiveEnginePairing({
          config: effectiveConfig,
          pluginDataDir: this.pluginDataDir,
          agyCliPath: this.getCachedAgyCli({ force: false }),
          preferredEngine: chosenEngine,
          speedPreset,
        });
        effectiveChunkSeconds = previewPairing.liveChunkSeconds;
      }

      const result = await this.recorder.startRecording({
        projectPath,
        meetingId: toolArgs.meetingId,
        title: toolArgs.title || 'Untitled Meeting',
        template: toolArgs.template || effectiveConfig.defaultTemplate,
        source: toolArgs.source || effectiveConfig.defaultSource,
        language: toolArgs.language || effectiveConfig.defaultLanguage,
        chunkSeconds: effectiveChunkSeconds,
        startMicMuted: Boolean(toolArgs.startMicMuted),
        liveMode,
        groupId: toolArgs.groupId ?? null,
      });

      if (liveMode) {
        this.livePipeline.startSession({
          projectPath,
          meetingId: result.meeting.id,
          templateId: result.meeting.template || toolArgs.template || effectiveConfig.defaultTemplate,
          language: result.meeting.language || toolArgs.language || effectiveConfig.defaultLanguage,
          engine: chosenEngine,
          speedPreset,
        });
      }

      const snapshot = this.buildSnapshot({ projectPath, meetingId: result.meeting.id });
      return {
        content: [
          {
            type: 'text',
            text: `Started recording "${result.meeting.title}" (round ${result.recording.sessionIndex || 1}${liveMode ? ', live incremental mode' : ''})`,
          },
        ],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_set_live_processing') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const meetingId = toolArgs.meetingId;
      const action = toolArgs.action;
      if (action === 'pause') {
        this.livePipeline.pauseSession(meetingId);
      } else if (action === 'resume' || action === 'retry') {
        this._agyCliCache = undefined;
        this._agyCliCacheAt = 0;
        this.livePipeline.resumeSession(meetingId);
      } else {
        throw new Error(`Unknown live processing action: ${action}`);
      }
      const snapshot = this.buildSnapshot({ projectPath, meetingId });
      return {
        content: [{ type: 'text', text: `Live processing ${action} applied for ${meetingId}` }],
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
        groupId: toolArgs.groupId ?? null,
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
      if (Object.prototype.hasOwnProperty.call(toolArgs, 'groupId')) patch.groupId = toolArgs.groupId;
      if (typeof toolArgs.pinned === 'boolean') patch.pinned = toolArgs.pinned;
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
      const nextSelectedId =
        typeof toolArgs.selectedMeetingId === 'string' && toolArgs.selectedMeetingId.trim()
          ? toolArgs.selectedMeetingId.trim()
          : toolArgs.meetingId;
      const snapshot = this.buildSnapshot({ projectPath, meetingId: nextSelectedId });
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
      if (result.job?.engine === 'antigravity_native' && result.job?.agentPrompt && result.nativeMeta) {
        this._nativePromptContexts.set(toolArgs.meetingId, {
          prompt: result.job.agentPrompt,
          ...result.nativeMeta,
        });
      }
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
        this._nativePromptContexts.set(meeting.id, {
          prompt,
          templateId: toolArgs.template || meeting.template,
          incremental: false,
          excludeMic: false,
          targetChunkIndices: (meeting.chunks || []).map((c) => c.chunkIndex),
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
      if (toolArgs.meetingId) {
        this.livePipeline.cancelSession(toolArgs.meetingId);
        this._cleanupBgJob(toolArgs.meetingId);
        this.agyRunner.cancelJob(toolArgs.meetingId);
        this.bgJobs.delete(toolArgs.meetingId);
      }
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
        this.livePipeline.cancelSession(toolArgs.meetingId);
        this._cleanupBgJob(toolArgs.meetingId);
        this.agyRunner.cancelJob(toolArgs.meetingId);
        this.bgJobs.delete(toolArgs.meetingId);
        this._nativePromptContexts.delete(toolArgs.meetingId);
      }
      deleteMeeting(projectPath, toolArgs.meetingId);
      const keepSelectedId =
        typeof toolArgs.selectedMeetingId === 'string' &&
        toolArgs.selectedMeetingId.trim() &&
        toolArgs.selectedMeetingId.trim() !== toolArgs.meetingId
          ? toolArgs.selectedMeetingId.trim()
          : undefined;
      const snapshot = this.buildSnapshot({ projectPath, meetingId: keepSelectedId });
      return {
        content: [{ type: 'text', text: `Deleted meeting ${toolArgs.meetingId}` }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_update_config') {
      saveMeetingConfig(this.pluginDataDir, toolArgs);
      this.recorder.invalidateEnvironmentCache();
      this._agyCliCache = undefined;
      this._agyCliCacheAt = 0;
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
      } else if (action === 'reset') {
        this.recorder.resetPermissions();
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

    if (toolName === 'app_meeting_manage_groups') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const action = toolArgs.action;
      let summary = 'Groups updated.';
      if (action === 'create') {
        const res = createGroup(projectPath, { name: toolArgs.name, color: toolArgs.color });
        summary = `Created group "${res.group.name}" (${res.group.id}).`;
      } else if (action === 'update') {
        const res = updateGroup(projectPath, toolArgs.groupId, {
          name: toolArgs.name,
          color: toolArgs.color,
        });
        summary = `Updated group "${res.group.name}".`;
      } else if (action === 'delete') {
        const res = deleteGroup(projectPath, toolArgs.groupId);
        summary = `Deleted group ${res.id} (${res.ungroupedCount} meeting(s) moved to ungrouped).`;
      } else if (action === 'reorder') {
        reorderGroups(projectPath, toolArgs.orderedIds);
        summary = 'Reordered meeting groups.';
      } else {
        throw new Error(`Unknown group action: ${action}`);
      }
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_bulk_update') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const patch = {};
      if (Object.prototype.hasOwnProperty.call(toolArgs, 'groupId')) patch.groupId = toolArgs.groupId;
      if (typeof toolArgs.pinned === 'boolean') patch.pinned = toolArgs.pinned;
      const res = bulkUpdateMeetings(projectPath, toolArgs.meetingIds, patch);
      const snapshot = this.buildSnapshot({
        projectPath,
        meetingId: toolArgs.selectedMeetingId,
      });
      return {
        content: [{ type: 'text', text: `Updated ${res.updatedIds.length} meeting(s).` }],
        structuredContent: snapshot,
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
      const kind = toolArgs.kind === 'transcript' ? 'transcript' : 'report';
      const branding = {
        pdfOrgName: config.pdfOrgName,
        pdfLogoPath: config.pdfLogoPath,
        pdfFooterText: config.pdfFooterText,
      };
      const pdfRes =
        kind === 'transcript'
          ? await generateTranscriptPdf({
              projectPath,
              meetingId: toolArgs.meetingId,
              branding,
            })
          : await generateMeetingPdf({
              projectPath,
              meetingId: toolArgs.meetingId,
              branding,
              includeTranscript: Boolean(toolArgs.includeTranscript),
            });
      const snapshot = this.buildSnapshot({ projectPath, meetingId: toolArgs.meetingId });
      return {
        content: [
          {
            type: 'text',
            text: `Exported ${kind === 'transcript' ? 'transcript PDF' : 'PDF report'} to ${pdfRes.pdfPath}`,
          },
        ],
        structuredContent: {
          pdfPath: pdfRes.pdfPath,
          kind,
          sizeBytes: pdfRes.sizeBytes,
          updatedAt: pdfRes.updatedAt,
          includeTranscript: pdfRes.includeTranscript,
          pdfEngine: pdfRes.pdfEngine,
          engineName: pdfRes.engineName,
          warnings: pdfRes.warnings || [],
          snapshot,
        },
      };
    }

    if (toolName === 'app_meeting_open_pdf') {
      const projectPath = this.resolveProjectPath(toolArgs.projectPath);
      const meeting = getMeeting(projectPath, toolArgs.meetingId, { includeContent: false });
      const kind = toolArgs.kind === 'transcript' ? 'transcript' : 'report';
      const targetPath = kind === 'transcript' ? meeting?.transcriptPdfPath : meeting?.pdfReportPath;
      if (!meeting || !targetPath) {
        throw new Error(
          kind === 'transcript'
            ? 'ยังไม่พบไฟล์ transcript.pdf สำหรับการประชุมนี้ กรุณากดส่งออก PDF บทสนทนาก่อน'
            : 'ยังไม่พบไฟล์ report.pdf สำหรับการประชุมนี้ กรุณากดส่งออก PDF ก่อน'
        );
      }
      const mode = toolArgs.mode === 'reveal' ? 'reveal' : 'open';
      const res =
        mode === 'reveal'
          ? await revealFileInOs(targetPath)
          : await openFileInOs(targetPath);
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
      const label =
        typeof toolArgs.label === 'string' && toolArgs.label.trim()
          ? toolArgs.label.trim()
          : 'วิเคราะห์และสรุปประชุม';
      const baselineSummaryUpdatedAt =
        typeof toolArgs.baselineSummaryUpdatedAt === 'string'
          ? toolArgs.baselineSummaryUpdatedAt
          : meeting.summaryUpdatedAt || null;
      const runnerPref = toolArgs.runner || 'auto';
      const detectedAgyCli = this.getCachedAgyCli({ force: false });

      if (runnerPref !== 'conversation_service' && detectedAgyCli) {
        const agyModel =
          typeof toolArgs.model === 'string' && toolArgs.model.trim()
            ? toolArgs.model.trim()
            : config.agyCliModel || '';

        // Cancel & clean up any previous job for this meeting before planning a new one
        this._cleanupBgJob(meeting.id);
        this.agyRunner.cancelJob(meeting.id);

        const fullMeeting = getMeeting(projectPath, meeting.id, { includeContent: true }) || meeting;
        const nativePlan = this._resolveNativeDispatchPlan(fullMeeting, toolArgs.prompt);
        const isBatched = Boolean(nativePlan && nativePlan.mode === 'batched');
        const totalSteps = isBatched ? nativePlan.batchSteps.length + 1 : 1;

        const job = {
          meetingId: meeting.id,
          conversationId: undefined,
          runner: 'agy_cli',
          title: chatTitle,
          label,
          progressMessage: 'กำลังเชื่อมต่อ Antigravity CLI (agy)...',
          logs: [],
          baselineSummaryUpdatedAt,
          startedAt: Date.now(),
          maxDurationMs: Math.min(60 * 60 * 1000, BG_JOB_TIMEOUT_MS * totalSteps),
          status: 'running',
          runState: 'RUN_STATE_RUNNING',
          needsAuth: false,
          idleChecks: 0,
          cancelled: false,
          cleanupPrep: nativePlan?.cleanup || null,
          error: null,
        };
        this.bgJobs.set(meeting.id, job);

        const releasePrep = () => {
          if (typeof job.cleanupPrep === 'function') {
            const fn = job.cleanupPrep;
            job.cleanupPrep = null;
            try {
              fn();
            } catch {
              // ignore cleanup errors
            }
          }
        };

        const finishWithSummaryCheck = (res) => {
          releasePrep();
          if (this.bgJobs.get(meeting.id) !== job) return;
          if (res.cancelled || job.cancelled) {
            this.bgJobs.delete(meeting.id);
            return;
          }
          let latestSummaryUpdatedAt = null;
          try {
            const latest = getMeeting(projectPath, meeting.id, { includeContent: false });
            latestSummaryUpdatedAt = latest?.summaryUpdatedAt || null;
          } catch {
            // ignore disk read error on exit
          }
          if (latestSummaryUpdatedAt && latestSummaryUpdatedAt !== job.baselineSummaryUpdatedAt) {
            this.bgJobs.delete(meeting.id);
            return;
          }
          job.status = 'stopped';
          job.runState = 'RUN_STATE_IDLE';
          job.needsAuth = Boolean(res.needsAuth);
          job.error = this._formatAgyStopError(res);
          this._appendBgJobLog(job, {
            level: 'error',
            message: job.error,
          });
        };

        let startedInfo;
        try {
          if (!isBatched) {
            if (nativePlan?.compacted) {
              this._appendBgJobLog(job, {
                level: 'info',
                message: `บีบอัดไฟล์เสียงให้เหมาะสมกับขีดจำกัดสื่อ (${formatBytesMb(nativePlan.totalRawBytes)} → ${formatBytesMb(nativePlan.preparedTotalBytes)})`,
              });
            }
            const effectivePrompt = nativePlan?.singlePrompt || toolArgs.prompt;
            startedInfo = this.agyRunner.startJob({
              meetingId: meeting.id,
              projectPath,
              prompt: effectivePrompt,
              model: agyModel,
              binaryPath: detectedAgyCli,
              onProgress: (msg) => {
                if (this.bgJobs.get(meeting.id) === job && job.status === 'running') {
                  job.progressMessage = msg;
                }
              },
              onLog: (entry) => {
                if (this.bgJobs.get(meeting.id) === job) {
                  this._appendBgJobLog(job, entry);
                }
              },
              onExit: finishWithSummaryCheck,
            });
          } else {
            const prepNote = nativePlan.usedPreparedFiles
              ? ` (ปรับขนาด/แบ่งส่วนเป็น ${formatBytesMb(nativePlan.preparedTotalBytes)})`
              : '';
            this._appendBgJobLog(job, {
              level: 'info',
              message: `ไฟล์เสียงมีขนาดรวม ${formatBytesMb(nativePlan.totalRawBytes)}${prepNote} — แบ่งประมวลผลอัตโนมัติเป็น ${nativePlan.batchSteps.length} รอบถอดเสียง + 1 รอบสรุปรวม เพื่อไม่เกินขีดจำกัดสื่อ 24 MB ของ Antigravity`,
            });

            const formatBatchRange = (step) => {
              const chunks = step.chunkIndicesInBatch || [];
              if (chunks.length === 0) return `${step.entries.length} ไฟล์`;
              if (chunks.length === 1) {
                const firstPart = step.entries[0];
                const lastPart = step.entries[step.entries.length - 1];
                if (firstPart?.partCount > 1) {
                  return `Chunk #${chunks[0]} (ส่วนที่ ${firstPart.partIndex}–${lastPart.partIndex}/${firstPart.partCount})`;
                }
                return `Chunk #${chunks[0]}`;
              }
              return `Chunk #${chunks[0]}–#${chunks[chunks.length - 1]}`;
            };

            const runPipelineStep = (stepIdx) => {
              if (job.cancelled || this.bgJobs.get(meeting.id) !== job) {
                releasePrep();
                return null;
              }

              if (stepIdx < nativePlan.batchSteps.length) {
                const step = nativePlan.batchSteps[stepIdx];
                const rangeLabel = formatBatchRange(step);
                const batchHeader = `รอบถอดเสียง ${step.batchIndex}/${step.totalBatches} (${rangeLabel}, ${formatBytesMb(step.totalBytes)})`;

                let stepBaselineTranscriptUpdatedAt = null;
                let stepBaselineSegmentCount = 0;
                let stepBaselineChunkKey = '[]';
                try {
                  const snapBefore = getMeeting(projectPath, meeting.id, { includeContent: true });
                  stepBaselineTranscriptUpdatedAt = snapBefore?.transcriptUpdatedAt || null;
                  stepBaselineSegmentCount = Array.isArray(snapBefore?.transcriptSegments)
                    ? snapBefore.transcriptSegments.length
                    : 0;
                  stepBaselineChunkKey = JSON.stringify(snapBefore?.transcribedChunkIndices || []);
                } catch {
                  // ignore
                }

                job.progressMessage = `${batchHeader} — กำลังเริ่มต้น...`;
                this._appendBgJobLog(job, {
                  level: 'step',
                  message: `เริ่ม${batchHeader}`,
                });

                return this.agyRunner.startJob({
                  meetingId: meeting.id,
                  projectPath,
                  prompt: step.prompt,
                  model: agyModel,
                  binaryPath: detectedAgyCli,
                  onProgress: (msg) => {
                    if (this.bgJobs.get(meeting.id) === job && job.status === 'running') {
                      job.progressMessage = `รอบ ${step.batchIndex}/${step.totalBatches}: ${msg}`;
                    }
                  },
                  onLog: (entry) => {
                    if (this.bgJobs.get(meeting.id) === job) {
                      this._appendBgJobLog(job, entry);
                    }
                  },
                  onExit: (res) => {
                    if (this.bgJobs.get(meeting.id) !== job || res.cancelled || job.cancelled) {
                      releasePrep();
                      if (this.bgJobs.get(meeting.id) === job) {
                        this.bgJobs.delete(meeting.id);
                      }
                      return;
                    }

                    let transcriptAdvanced = false;
                    try {
                      const snapAfter = getMeeting(projectPath, meeting.id, { includeContent: true });
                      const afterUpdatedAt = snapAfter?.transcriptUpdatedAt || null;
                      const afterSegCount = Array.isArray(snapAfter?.transcriptSegments)
                        ? snapAfter.transcriptSegments.length
                        : 0;
                      const afterChunkKey = JSON.stringify(snapAfter?.transcribedChunkIndices || []);
                      transcriptAdvanced = Boolean(
                        (afterUpdatedAt && afterUpdatedAt !== stepBaselineTranscriptUpdatedAt) ||
                          afterSegCount !== stepBaselineSegmentCount ||
                          afterChunkKey !== stepBaselineChunkKey
                      );
                    } catch {
                      // ignore
                    }

                    if (transcriptAdvanced) {
                      this._appendBgJobLog(job, {
                        level: 'info',
                        message: `ถอดเสียงรอบที่ ${step.batchIndex}/${step.totalBatches} สำเร็จ — กำลังไปขั้นตอนถัดไป`,
                      });
                      runPipelineStep(stepIdx + 1);
                      return;
                    }

                    releasePrep();
                    job.status = 'stopped';
                    job.runState = 'RUN_STATE_IDLE';
                    job.needsAuth = Boolean(res.needsAuth);
                    job.error = this._formatAgyStopError(res, {
                      phase: 'transcribe_batch',
                      batchIndex: step.batchIndex,
                      totalBatches: step.totalBatches,
                    });
                    this._appendBgJobLog(job, {
                      level: 'error',
                      message: job.error,
                    });
                  },
                });
              }

              // Final step: summarize purely from saved transcript.md (0 bytes inline media)
              const latestMeeting = getMeeting(projectPath, meeting.id, { includeContent: true }) || fullMeeting;
              const summaryPrompt = buildAgentSummaryPrompt({
                meeting: latestMeeting,
                templateId: nativePlan.templateId,
                mode: 'from_transcript',
                customInstructions: nativePlan.customInstructions || '',
              });
              job.progressMessage = 'ขั้นตอนสุดท้าย: กำลังสรุปรายงานการประชุมจากบทสนทนาทั้งหมด...';
              this._appendBgJobLog(job, {
                level: 'step',
                message: 'ขั้นตอนสุดท้าย: กำลังสรุปรายงานการประชุมจาก transcript.md (ไม่โหลดไฟล์เสียงซ้ำ)...',
              });

              return this.agyRunner.startJob({
                meetingId: meeting.id,
                projectPath,
                prompt: summaryPrompt,
                model: agyModel,
                binaryPath: detectedAgyCli,
                onProgress: (msg) => {
                  if (this.bgJobs.get(meeting.id) === job && job.status === 'running') {
                    job.progressMessage = `สรุปรายงาน: ${msg}`;
                  }
                },
                onLog: (entry) => {
                  if (this.bgJobs.get(meeting.id) === job) {
                    this._appendBgJobLog(job, entry);
                  }
                },
                onExit: finishWithSummaryCheck,
              });
            };

            startedInfo = runPipelineStep(0) || { pid: null, model: agyModel || 'default', cwd: projectPath };
          }
        } catch (err) {
          releasePrep();
          if (this.bgJobs.get(meeting.id) === job) {
            this.bgJobs.delete(meeting.id);
          }
          throw err;
        }

        return {
          content: [
            {
              type: 'text',
              text: `Started agy CLI background job "${job.title}" (model=${startedInfo.model})`,
            },
          ],
          structuredContent: {
            ok: true,
            runner: 'agy_cli',
            title: job.title,
            runState: job.runState,
            job: this._serializeBgJob(job),
          },
        };
      }

      if (runnerPref !== 'agy_cli' && isConversationServiceConfigured(this.conversationEnv)) {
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
          runner: 'conversation_service',
          title: created.title || chatTitle,
          label,
          progressMessage: null,
          baselineSummaryUpdatedAt,
          startedAt: Date.now(),
          status: 'running',
          runState: created.runState || 'RUN_STATE_RUNNING',
          needsAuth: false,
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
            runner: 'conversation_service',
            conversationId: created.conversationId,
            title: job.title,
            runState: job.runState,
            job: this._serializeBgJob(job),
          },
        };
      }

      throw new Error(
        'ยังไม่พบ Antigravity CLI (agy) ในเครื่อง — กดปุ่ม "ติดตั้ง & ล็อกอิน agy" เพื่อรันวิเคราะห์อัตโนมัติโดยไม่ต้องเปิดแชท'
      );
    }

    if (toolName === 'app_meeting_setup_agy') {
      const action = toolArgs.action || 'auto';
      this._agyCliCache = undefined;
      this._agyCliCacheAt = 0;
      const detectedAgyCli = this.getCachedAgyCli({ force: true });

      if (action === 'check') {
        const snapshot = this.buildSnapshot({
          projectPath: toolArgs.projectPath,
          meetingId: toolArgs.meetingId,
          refreshEnv: true,
        });
        const ready = Boolean(snapshot.environment.agyCliReady);
        return {
          content: [
            {
              type: 'text',
              text: ready
                ? `Antigravity CLI (agy) ready at ${snapshot.environment.agyCliPath}`
                : 'Antigravity CLI (agy) not found',
            },
          ],
          structuredContent: {
            ok: true,
            launched: false,
            mode: 'check',
            agyCliReady: ready,
            agyCliPath: snapshot.environment.agyCliPath || null,
            command: null,
            message: ready
              ? `พบ agy CLI พร้อมใช้งานแล้ว (${snapshot.environment.agyCliPath})`
              : 'ยังไม่พบ agy CLI ในเครื่อง — กด "ติดตั้ง & ล็อกอิน agy" เพื่อติดตั้งใน 1 ขั้นตอน',
            snapshot,
          },
        };
      }

      const setupRes = await this.agySetupFn({
        binaryPath: detectedAgyCli,
        mode: action === 'login' ? 'login' : action === 'install_and_login' ? 'install_and_login' : 'auto',
      });
      const snapshot = this.buildSnapshot({
        projectPath: toolArgs.projectPath,
        meetingId: toolArgs.meetingId,
        refreshEnv: true,
      });
      return {
        content: [{ type: 'text', text: setupRes.message || 'Launched agy CLI setup' }],
        structuredContent: {
          ...setupRes,
          agyCliReady: Boolean(snapshot.environment.agyCliReady),
          agyCliPath: snapshot.environment.agyCliPath || null,
          snapshot,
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

      let killedProcess = false;
      if (toolArgs.meetingId) {
        this._cleanupBgJob(toolArgs.meetingId);
        const agyCancel = this.agyRunner.cancelJob(toolArgs.meetingId);
        killedProcess = Boolean(agyCancel.killedProcess);
        this.bgJobs.delete(toolArgs.meetingId);
        if (this.transcriber.getJob(toolArgs.meetingId)?.engine === 'antigravity_native') {
          this.transcriber.cancelTranscription({ projectPath, meetingId: toolArgs.meetingId });
        }
      }

      let deletedConversation = false;
      let deleteError = null;
      if (!killedProcess && targetConvId && isConversationServiceConfigured(this.conversationEnv)) {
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
            text: killedProcess
              ? `Cancelled agy CLI process for meeting ${toolArgs.meetingId}`
              : deletedConversation
                ? `Cancelled background job and deleted conversation ${targetConvId}`
                : 'Cancelled background job tracking',
          },
        ],
        structuredContent: {
          ok: true,
          cancelled: true,
          killedProcess,
          deletedConversation,
          conversationId: targetConvId || null,
          deleteError,
          snapshot,
        },
      };
    }

    if (toolName === 'app_meeting_download_whisper_model') {
      const action = String(toolArgs.action || 'status').trim();
      if (action === 'start') {
        this.whisperDownloader.start();
      } else if (action === 'cancel') {
        this.whisperDownloader.cancel();
      }
      this.recorder.invalidateEnvironmentCache();
      const snapshot = this.buildSnapshot({
        projectPath: toolArgs.projectPath,
        meetingId: toolArgs.meetingId,
        refreshEnv: true,
      });
      return {
        content: [
          {
            type: 'text',
            text: `Whisper model download status: ${snapshot.runtime.whisperDownload.state} (${snapshot.runtime.whisperDownload.percent}%)`,
          },
        ],
        structuredContent: snapshot,
      };
    }

    if (toolName === 'app_meeting_set_runtime_secret') {
      if (typeof toolArgs.geminiApiKey === 'string') {
        const clean = toolArgs.geminiApiKey.trim();
        if (clean) {
          process.env.GEMINI_API_KEY = clean;
        } else {
          delete process.env.GEMINI_API_KEY;
        }
      }
      this.recorder.invalidateEnvironmentCache();
      const snapshot = this.buildSnapshot({ refreshEnv: true });
      return {
        content: [{ type: 'text', text: 'Runtime secret updated.' }],
        structuredContent: snapshot,
      };
    }

    return null;
  }
}
