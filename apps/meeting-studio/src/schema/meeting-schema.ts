import { z } from 'zod';

export const MeetingSessionSchema = z.object({
  sessionIndex: z.number(),
  source: z.string().default('both'),
  recordedAt: z.string(),
  durationSec: z.number().default(0),
});

export const AudioChunkSchema = z.object({
  chunkIndex: z.number(),
  sessionIndex: z.number().default(1),
  recordedAt: z.string().optional(),
  startSec: z.number().default(0),
  endSec: z.number().default(0),
  durationSec: z.number().default(0),
  micFile: z.string().nullable().optional(),
  systemFile: z.string().nullable().optional(),
  mixFile: z.string().nullable().optional(),
  importFile: z.string().nullable().optional(),
  whisperWavFile: z.string().nullable().optional(),
  micHasSpeech: z.boolean().optional(),
  systemHasSpeech: z.boolean().optional(),
  micExists: z.boolean().optional(),
  systemExists: z.boolean().optional(),
  mixExists: z.boolean().optional(),
  importExists: z.boolean().optional(),
});

export const BookmarkSchema = z.object({
  id: z.string(),
  sessionIndex: z.number().optional(),
  timeSec: z.number(),
  timestamp: z.string(),
  tag: z.string(),
  text: z.string(),
  createdAt: z.string().optional(),
});

export const ActionItemSchema = z.object({
  title: z.string(),
  owner: z.string().optional(),
  dueDate: z.string().optional(),
  priority: z.string().optional(),
  timestamp: z.string().optional(),
});

export const TranscriptSegmentSchema = z.object({
  startSec: z.number().default(0),
  endSec: z.number().default(0),
  speakerKey: z.string().default('Speaker'),
  text: z.string().default(''),
  sessionIndex: z.number().default(1),
  chunkIndex: z.number().optional(),
});

export const GroupColorSchema = z
  .enum(['neutral', 'slate', 'blue', 'emerald', 'amber', 'rose', 'violet', 'teal'])
  .catch('neutral');

export const MeetingGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: GroupColorSchema.default('neutral'),
  order: z.number().default(0),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const MeetingItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  template: z.string(),
  source: z.string(),
  language: z.string().default('th'),
  groupId: z.string().nullable().optional().default(null),
  pinned: z.boolean().optional().default(false),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  durationSec: z.number().default(0),
  sessions: z.array(MeetingSessionSchema).default([]),
  chunks: z.array(AudioChunkSchema).default([]),
  speakers: z.record(z.string()).default({}),
  analysisEngine: z.string().nullable().optional(),
  actionItems: z.array(ActionItemSchema).default([]),
  decisions: z.array(z.string()).default([]),
  hasAudioFiles: z.boolean().default(false),
  audioTotalBytes: z.number().default(0),
  bookmarks: z.array(BookmarkSchema).default([]),
  hasTranscript: z.boolean().default(false),
  hasSummary: z.boolean().default(false),
  summaryStage: z.enum(['live_draft', 'final']).nullable().optional(),
  hasPdfReport: z.boolean().optional(),
  hasTranscriptPdf: z.boolean().optional(),
  transcribedChunkIndices: z.array(z.number()).default([]),
  untranscribedChunkIndices: z.array(z.number()).default([]),
  untranscribedChunkCount: z.number().default(0),
  hasPendingAudio: z.boolean().default(false),
  summaryStale: z.boolean().default(false),
  pdfReportStale: z.boolean().optional(),
  pdfReportStaleReason: z.enum(['summary', 'speakers']).nullable().optional(),
  transcriptPdfStale: z.boolean().optional(),
  transcriptPdfStaleReason: z.enum(['transcript', 'speakers']).nullable().optional(),
  audioUpdatedAt: z.string().nullable().optional(),
  transcriptUpdatedAt: z.string().nullable().optional(),
  summaryUpdatedAt: z.string().nullable().optional(),
  speakersUpdatedAt: z.string().nullable().optional(),
  pdfReportUpdatedAt: z.string().nullable().optional(),
  pdfReportIncludesTranscript: z.boolean().optional(),
  pdfReportError: z.string().nullable().optional(),
  transcriptPdfUpdatedAt: z.string().nullable().optional(),
  transcriptPdfError: z.string().nullable().optional(),
  transcriptPath: z.string().nullable().optional(),
  summaryPath: z.string().nullable().optional(),
  pdfReportPath: z.string().nullable().optional(),
  transcriptPdfPath: z.string().nullable().optional(),
  transcriptMarkdown: z.string().optional(),
  summaryMarkdown: z.string().optional(),
  transcriptSegments: z.array(TranscriptSegmentSchema).optional(),
  lastError: z.string().nullable().optional(),
});

export const RecordingStatusSchema = z.object({
  isRecording: z.boolean(),
  state: z.string(),
  meetingId: z.string().nullable(),
  projectPath: z.string().nullable(),
  title: z.string().nullable().optional(),
  source: z.string().nullable(),
  sessionIndex: z.number().nullable().optional(),
  micMuted: z.boolean().default(false),
  liveMode: z.boolean().optional().default(false),
  elapsedSec: z.number(),
  micLevel: z.number(),
  micDb: z.number(),
  systemLevel: z.number(),
  systemDb: z.number(),
  chunkIndex: z.number(),
  chunksRecorded: z.number(),
  lastError: z.string().nullable(),
});

export const TranscriptionJobSchema = z.object({
  meetingId: z.string(),
  engine: z.string(),
  status: z.string(),
  percent: z.number().default(0),
  currentStep: z.number().optional(),
  totalSteps: z.number().optional(),
  message: z.string().default(''),
  error: z.string().nullable().optional(),
  agentPrompt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const BackgroundJobLogSchema = z.object({
  ts: z.string(),
  level: z.enum(['info', 'step', 'warn', 'error']).default('info'),
  message: z.string(),
  detail: z.string().nullable().optional(),
});

export const BackgroundAgentJobSchema = z.object({
  meetingId: z.string(),
  conversationId: z.string().optional(),
  runner: z.enum(['agy_cli', 'conversation_service']).optional(),
  title: z.string().optional(),
  label: z.string().default('วิเคราะห์และสรุปประชุม'),
  progressMessage: z.string().nullable().optional(),
  logs: z.array(BackgroundJobLogSchema).default([]).optional(),
  baselineSummaryUpdatedAt: z.string().nullable().optional(),
  startedAt: z.number(),
  status: z.enum(['running', 'stopped']).default('running'),
  runState: z.string().optional(),
  needsAuth: z.boolean().optional(),
  error: z.string().nullable().optional(),
});

export const LivePipelineStatusSchema = z.object({
  meetingId: z.string(),
  enabled: z.boolean().default(true),
  paused: z.boolean().default(false),
  userPaused: z.boolean().default(false),
  status: z.string().default('listening'),
  sttEngine: z.string().nullable().optional(),
  summaryEngine: z.string().nullable().optional(),
  liveSpeedPreset: z.string().optional(),
  liveModel: z.string().nullable().optional(),
  liveChunkSeconds: z.number().default(60),
  summaryEveryChunks: z.number().default(2),
  pendingChunkCount: z.number().default(0),
  processedChunks: z.number().default(0),
  skippedSilentChunks: z.number().default(0),
  currentChunkIndex: z.number().nullable().optional(),
  progressMessage: z.string().nullable().optional(),
  lastTranscriptAt: z.string().nullable().optional(),
  lastSummaryAt: z.string().nullable().optional(),
  cooldownUntil: z.number().nullable().optional(),
  degradedReason: z.string().nullable().optional(),
  needsAuth: z.boolean().optional(),
  lastError: z.string().nullable().optional(),
  logs: z.array(BackgroundJobLogSchema).default([]).optional(),
});

export const DispatchBackgroundResultSchema = z.object({
  ok: z.boolean(),
  runner: z.string().optional(),
  conversationId: z.string().optional(),
  title: z.string().optional(),
  runState: z.string().optional(),
  job: BackgroundAgentJobSchema.optional(),
});

export const EnvironmentSchema = z.object({
  platform: z.string(),
  arch: z.string(),
  liveRecordingSupported: z.boolean(),
  nativeRecorderReady: z.boolean(),
  nativeRecorderPath: z.string().optional(),
  permissions: z.object({
    platform: z.string().optional(),
    arch: z.string().optional(),
    micPermission: z.string().default('unknown'),
    screenPermission: z.boolean().default(false),
    devices: z.array(z.object({ id: z.string(), name: z.string(), isConnected: z.boolean().optional() })).default([]),
  }),
  whisperReady: z.boolean(),
  whisperBinaryPath: z.string().nullable().optional(),
  whisperModelPath: z.string().nullable().optional(),
  pdfReady: z.boolean().optional(),
  pdfEngine: z.string().optional(),
  pdfBrowserPath: z.string().nullable().optional(),
  agyCliReady: z.boolean().optional(),
  agyCliPath: z.string().nullable().optional(),
  conversationServiceReady: z.boolean().optional(),
});

export const MeetingConfigUiSchema = z.object({
  defaultEngine: z.string(),
  defaultSource: z.string(),
  defaultTemplate: z.string(),
  defaultLanguage: z.string(),
  chunkSeconds: z.number(),
  liveModeEnabled: z.boolean().optional().default(false),
  liveSpeedPreset: z.enum(['fast', 'balanced', 'saver', 'custom']).optional().default('fast'),
  liveChunkSecondsFast: z.number().optional().default(30),
  liveChunkSecondsNative: z.number().optional().default(60),
  liveSummaryEveryChunks: z.number().optional().default(2),
  liveAutoFinalPolish: z.boolean().optional().default(true),
  whisperBinaryPath: z.string(),
  whisperModelPath: z.string(),
  agyCliPath: z.string().optional(),
  agyCliModel: z.string().optional(),
  liveAgyCliModel: z.string().optional(),
  detectedWhisperBinary: z.string().nullable().optional(),
  detectedWhisperModel: z.string().nullable().optional(),
  detectedAgyCli: z.string().nullable().optional(),
  hasGeminiApiKey: z.boolean(),
  geminiApiKeyMasked: z.string(),
  geminiModel: z.string(),
  antigravityModel: z.string().optional(),
  pdfOrgName: z.string().optional(),
  pdfLogoPath: z.string().optional(),
  pdfFooterText: z.string().optional(),
  pdfEngine: z.string().optional(),
  pdfEngineName: z.string().optional(),
  detectedPdfBrowser: z.string().nullable().optional(),
});

export const TemplateInfoSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
});

export const RecentProjectSchema = z.object({
  path: z.string(),
  name: z.string(),
  lastOpenedAt: z.string(),
  pinned: z.boolean().default(false),
  exists: z.boolean().default(true),
  meetingCount: z.number().default(0),
  isCurrent: z.boolean().default(false),
});

export const WhisperDownloadStatusSchema = z.object({
  state: z.enum(['idle', 'downloading', 'verifying', 'ready', 'error', 'cancelled']).default('idle'),
  modelFileName: z.string().optional(),
  targetPath: z.string().optional(),
  downloadedBytes: z.number().default(0),
  totalBytes: z.number().default(0),
  percent: z.number().default(0),
  speedBps: z.number().default(0),
  error: z.string().nullable().optional(),
  updatedAt: z.string().optional(),
});

export const RuntimeInfoSchema = z.object({
  mode: z.enum(['mcp', 'standalone']).default('mcp'),
  defaultLibraryPath: z.string().nullable().optional(),
  keychainManaged: z.boolean().default(false),
  whisperDownload: WhisperDownloadStatusSchema.optional(),
});

export const MeetingSnapshotSchema = z.object({
  projectPath: z.string(),
  generatedAt: z.string(),
  runtime: RuntimeInfoSchema.optional(),
  environment: EnvironmentSchema,
  config: MeetingConfigUiSchema,
  templates: z.array(TemplateInfoSchema),
  recording: RecordingStatusSchema,
  transcriptionJob: TranscriptionJobSchema.nullable().optional(),
  backgroundAgentJob: BackgroundAgentJobSchema.nullable().optional(),
  livePipeline: LivePipelineStatusSchema.nullable().optional(),
  groups: z.array(MeetingGroupSchema).default([]),
  meetings: z.array(MeetingItemSchema),
  selectedMeeting: MeetingItemSchema.nullable(),
  recentProjects: z.array(RecentProjectSchema).default([]),
});

export const PickFolderResultSchema = z.object({
  status: z.enum(['picked', 'cancelled', 'unsupported', 'error']),
  path: z.string().nullable(),
  message: z.string().nullable(),
  snapshot: MeetingSnapshotSchema.optional(),
});

export const BrowseDirEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  isHidden: z.boolean(),
  isCurrentProject: z.boolean(),
  hasMeetings: z.boolean(),
  meetingCount: z.number(),
});

export const BrowseDirsResultSchema = z.object({
  ok: z.boolean(),
  currentPath: z.string(),
  parentPath: z.string().nullable(),
  breadcrumbs: z.array(z.object({ label: z.string(), path: z.string() })),
  shortcuts: z.array(z.object({ id: z.string(), label: z.string(), path: z.string() })),
  entries: z.array(BrowseDirEntrySchema),
  truncated: z.boolean(),
  currentMeetingCount: z.number(),
  errorMessage: z.string().nullable(),
});

export const RevealFolderResultSchema = z.object({
  ok: z.boolean(),
  openedPath: z.string().nullable(),
  message: z.string().nullable(),
});

export const BuiltPromptSchema = z.object({
  action: z.string(),
  meetingId: z.string(),
  prompt: z.string(),
});

export const AudioPlaybackSchema = z.object({
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  dataUrl: z.string(),
});

export const ExportPdfResultSchema = z.object({
  pdfPath: z.string(),
  kind: z.enum(['report', 'transcript']).optional(),
  sizeBytes: z.number(),
  updatedAt: z.string(),
  includeTranscript: z.boolean(),
  pdfEngine: z.string().optional(),
  engineName: z.string().optional(),
  warnings: z.array(z.string()).optional(),
  browserName: z.string().nullable().optional(),
  snapshot: MeetingSnapshotSchema,
});

export const PickLogoResultSchema = z.object({
  status: z.enum(['picked', 'cancelled', 'unsupported', 'error']),
  path: z.string().nullable(),
  message: z.string().nullable(),
});

export const CancelBgJobResultSchema = z.object({
  ok: z.boolean(),
  cancelled: z.boolean(),
  killedProcess: z.boolean().optional(),
  deletedConversation: z.boolean(),
  conversationId: z.string().nullable().optional(),
  deleteError: z.string().nullable().optional(),
  snapshot: MeetingSnapshotSchema,
});

export const SetupAgyResultSchema = z.object({
  ok: z.boolean(),
  launched: z.boolean(),
  mode: z.string(),
  agyCliReady: z.boolean(),
  agyCliPath: z.string().nullable().optional(),
  command: z.string().nullable().optional(),
  message: z.string().nullable().optional(),
  snapshot: MeetingSnapshotSchema,
});

export type MeetingSession = z.infer<typeof MeetingSessionSchema>;
export type AudioChunk = z.infer<typeof AudioChunkSchema>;
export type Bookmark = z.infer<typeof BookmarkSchema>;
export type ActionItem = z.infer<typeof ActionItemSchema>;
export type GroupColor = z.infer<typeof GroupColorSchema>;
export type MeetingGroup = z.infer<typeof MeetingGroupSchema>;
export type MeetingItem = z.infer<typeof MeetingItemSchema>;
export type RecordingStatus = z.infer<typeof RecordingStatusSchema>;
export type TranscriptionJob = z.infer<typeof TranscriptionJobSchema>;
export type BackgroundJobLog = z.infer<typeof BackgroundJobLogSchema>;
export type BackgroundAgentJob = z.infer<typeof BackgroundAgentJobSchema>;
export type LivePipelineStatus = z.infer<typeof LivePipelineStatusSchema>;
export type DispatchBackgroundResult = z.infer<typeof DispatchBackgroundResultSchema>;
export type RecentProject = z.infer<typeof RecentProjectSchema>;
export type PickFolderResult = z.infer<typeof PickFolderResultSchema>;
export type BrowseDirsResult = z.infer<typeof BrowseDirsResultSchema>;
export type RevealFolderResult = z.infer<typeof RevealFolderResultSchema>;
export type MeetingSnapshot = z.infer<typeof MeetingSnapshotSchema>;
export type BuiltPrompt = z.infer<typeof BuiltPromptSchema>;
export type AudioPlayback = z.infer<typeof AudioPlaybackSchema>;
export type ExportPdfResult = z.infer<typeof ExportPdfResultSchema>;
export type PickLogoResult = z.infer<typeof PickLogoResultSchema>;
export type CancelBgJobResult = z.infer<typeof CancelBgJobResultSchema>;
export type SetupAgyResult = z.infer<typeof SetupAgyResultSchema>;
