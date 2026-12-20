import type { z } from 'zod';
import {
  AudioPlaybackSchema,
  BrowseDirsResultSchema,
  BuiltPromptSchema,
  CancelBgJobResultSchema,
  DispatchBackgroundResultSchema,
  ExportPdfResultSchema,
  MeetingSnapshotSchema,
  PickFolderResultSchema,
  PickLogoResultSchema,
  RevealFolderResultSchema,
  SetupAgyResultSchema,
  type AudioPlayback,
  type BrowseDirsResult,
  type BuiltPrompt,
  type CancelBgJobResult,
  type DispatchBackgroundResult,
  type ExportPdfResult,
  type MeetingSnapshot,
  type PickFolderResult,
  type PickLogoResult,
  type RevealFolderResult,
  type SetupAgyResult,
} from '../schema/meeting-schema';

export interface HostAppLike {
  callServerTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<{
    isError?: boolean;
    structuredContent?: unknown;
    content?: Array<{ type: string; text?: string }>;
  }>;
  sendMessage?(params: {
    role: 'user';
    content: Array<{ type: 'text'; text: string }>;
    _meta?: Record<string, unknown>;
  }): Promise<{ isError?: boolean; [key: string]: unknown }>;
  getHostCapabilities?(): Record<string, unknown> | undefined;
}

async function callTypedTool<T>(
  app: HostAppLike,
  name: string,
  args: Record<string, unknown>,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>
): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const errText = res.content?.find((c) => c.type === 'text')?.text || `Tool ${name} failed`;
    throw new Error(errText);
  }
  const parsed = schema.safeParse(res.structuredContent);
  if (!parsed.success) {
    throw new Error(`Invalid response from ${name}: ${parsed.error.message}`);
  }
  return parsed.data;
}

export interface SendChatPromptOptions {
  target?: 'current' | 'new';
}

export interface SendChatPromptResult {
  ok: boolean;
  conversationId?: string;
  error?: string;
}

export interface MeetingBridge {
  fetchSnapshot(params: { projectPath?: string; meetingId?: string }): Promise<MeetingSnapshot>;
  startRecording(params: {
    projectPath?: string;
    meetingId?: string;
    title: string;
    template: string;
    source: string;
    language: string;
    chunkSeconds?: number;
    startMicMuted?: boolean;
    liveMode?: boolean;
    liveSpeedPreset?: 'fast' | 'balanced' | 'saver' | 'custom';
    engine?: string;
    groupId?: string | null;
  }): Promise<MeetingSnapshot>;
  setLiveProcessing?(params: {
    projectPath?: string;
    meetingId: string;
    action: 'pause' | 'resume' | 'retry';
  }): Promise<MeetingSnapshot>;
  setMicMuted(muted: boolean): Promise<MeetingSnapshot>;
  pauseRecording(): Promise<MeetingSnapshot>;
  resumeRecording(): Promise<MeetingSnapshot>;
  stopRecording(): Promise<MeetingSnapshot>;
  importAudio(params: {
    projectPath?: string;
    meetingId?: string;
    sourceFilePath?: string;
    base64Data?: string;
    fileName?: string;
    title?: string;
    template?: string;
    language?: string;
    groupId?: string | null;
  }): Promise<MeetingSnapshot>;
  addBookmark(params: {
    projectPath?: string;
    meetingId: string;
    timeSec?: number;
    text: string;
    tag: string;
  }): Promise<MeetingSnapshot>;
  deleteBookmark(params: { projectPath?: string; meetingId: string; bookmarkId: string }): Promise<MeetingSnapshot>;
  updateMeta(params: {
    projectPath?: string;
    meetingId: string;
    title?: string;
    template?: string;
    language?: string;
    groupId?: string | null;
    pinned?: boolean;
    speakers?: Record<string, string>;
    clearError?: boolean;
    selectedMeetingId?: string;
  }): Promise<MeetingSnapshot>;
  manageGroups?(params: {
    action: 'create' | 'update' | 'delete' | 'reorder';
    projectPath?: string;
    meetingId?: string;
    groupId?: string;
    name?: string;
    color?: string;
    orderedIds?: string[];
  }): Promise<MeetingSnapshot>;
  bulkUpdateMeetings?(params: {
    projectPath?: string;
    meetingIds: string[];
    groupId?: string | null;
    pinned?: boolean;
    selectedMeetingId?: string;
  }): Promise<MeetingSnapshot>;
  startTranscription(params: {
    projectPath?: string;
    meetingId: string;
    engine: string;
    language?: string;
    template?: string;
    forceRetranscribe?: boolean;
    excludeMic?: boolean;
  }): Promise<MeetingSnapshot>;
  cancelTranscription?(params: {
    projectPath?: string;
    meetingId: string;
  }): Promise<MeetingSnapshot>;
  buildPrompt(params: {
    projectPath?: string;
    meetingId: string;
    action: 'summarize' | 'native_analyze';
    template?: string;
    customInstructions?: string;
  }): Promise<BuiltPrompt>;
  readAudio(params: { projectPath?: string; meetingId: string; fileName: string }): Promise<AudioPlayback>;
  deleteAudio(params: { projectPath?: string; meetingId: string }): Promise<MeetingSnapshot>;
  deleteMeeting(params: {
    projectPath?: string;
    meetingId: string;
    selectedMeetingId?: string;
  }): Promise<MeetingSnapshot>;
  updateConfig(patch: Record<string, unknown>): Promise<MeetingSnapshot>;
  permissions(action: 'check' | 'request' | 'reset' | 'open_mic' | 'open_screen'): Promise<MeetingSnapshot>;
  pickFolder(params?: { defaultPath?: string; prompt?: string }): Promise<PickFolderResult>;
  browseDirs(params?: { dirPath?: string; currentProjectPath?: string; showHidden?: boolean }): Promise<BrowseDirsResult>;
  manageProjects(params: {
    action: 'pin' | 'unpin' | 'remove';
    projectPath: string;
    activeProjectPath?: string;
  }): Promise<MeetingSnapshot>;
  revealFolder(params?: { projectPath?: string }): Promise<RevealFolderResult>;
  exportPdf?(params: {
    projectPath?: string;
    meetingId: string;
    kind?: 'report' | 'transcript';
    includeTranscript?: boolean;
  }): Promise<ExportPdfResult>;
  openPdf?(params: {
    projectPath?: string;
    meetingId: string;
    kind?: 'report' | 'transcript';
    mode?: 'open' | 'reveal';
  }): Promise<RevealFolderResult>;
  pickLogo?(params?: { defaultPath?: string }): Promise<PickLogoResult>;
  dispatchBackground?(params: {
    projectPath?: string;
    meetingId: string;
    prompt: string;
    title?: string;
    label?: string;
    baselineSummaryUpdatedAt?: string | null;
    model?: string;
    runner?: 'auto' | 'agy_cli' | 'conversation_service';
  }): Promise<DispatchBackgroundResult>;
  setupAgy?(params?: {
    action?: 'auto' | 'install_and_login' | 'login' | 'check';
    projectPath?: string;
    meetingId?: string;
  }): Promise<SetupAgyResult>;
  dismissBackgroundJob?(params: {
    projectPath?: string;
    meetingId: string;
  }): Promise<MeetingSnapshot>;
  cancelBackgroundJob?(params: {
    projectPath?: string;
    meetingId: string;
    conversationId?: string;
  }): Promise<CancelBgJobResult>;
  downloadWhisperModel?(params: {
    action: 'start' | 'cancel' | 'status';
    projectPath?: string;
    meetingId?: string;
  }): Promise<MeetingSnapshot>;
  canSendMessage(): boolean;
  sendChatPrompt(text: string, options?: SendChatPromptOptions): Promise<SendChatPromptResult>;
}

export function createMeetingBridge(app: HostAppLike | null, hostReady = true): MeetingBridge {
  const requireApp = () => {
    if (!app) throw new Error('MCP host is not connected');
    return app;
  };

  return {
    fetchSnapshot: (params) =>
      callTypedTool(requireApp(), 'app_meeting_snapshot', params, MeetingSnapshotSchema),
    startRecording: (params) =>
      callTypedTool(requireApp(), 'app_meeting_start_recording', params, MeetingSnapshotSchema),
    setLiveProcessing: (params) =>
      callTypedTool(requireApp(), 'app_meeting_set_live_processing', params, MeetingSnapshotSchema),
    setMicMuted: (muted) =>
      callTypedTool(requireApp(), 'app_meeting_set_mic_muted', { muted }, MeetingSnapshotSchema),
    pauseRecording: () =>
      callTypedTool(requireApp(), 'app_meeting_pause_recording', {}, MeetingSnapshotSchema),
    resumeRecording: () =>
      callTypedTool(requireApp(), 'app_meeting_resume_recording', {}, MeetingSnapshotSchema),
    stopRecording: () =>
      callTypedTool(requireApp(), 'app_meeting_stop_recording', {}, MeetingSnapshotSchema),
    importAudio: (params) =>
      callTypedTool(requireApp(), 'app_meeting_import_audio', params, MeetingSnapshotSchema),
    addBookmark: (params) =>
      callTypedTool(requireApp(), 'app_meeting_add_bookmark', params, MeetingSnapshotSchema),
    deleteBookmark: (params) =>
      callTypedTool(requireApp(), 'app_meeting_delete_bookmark', params, MeetingSnapshotSchema),
    updateMeta: (params) =>
      callTypedTool(requireApp(), 'app_meeting_update_meta', params, MeetingSnapshotSchema),
    manageGroups: (params) =>
      callTypedTool(requireApp(), 'app_meeting_manage_groups', params, MeetingSnapshotSchema),
    bulkUpdateMeetings: (params) =>
      callTypedTool(requireApp(), 'app_meeting_bulk_update', params, MeetingSnapshotSchema),
    startTranscription: (params) =>
      callTypedTool(requireApp(), 'app_meeting_start_transcription', params, MeetingSnapshotSchema),
    cancelTranscription: (params) =>
      callTypedTool(requireApp(), 'app_meeting_cancel_transcription', params, MeetingSnapshotSchema),
    buildPrompt: (params) =>
      callTypedTool(requireApp(), 'app_meeting_build_prompt', params, BuiltPromptSchema),
    readAudio: (params) =>
      callTypedTool(requireApp(), 'app_meeting_read_audio', params, AudioPlaybackSchema),
    deleteAudio: (params) =>
      callTypedTool(requireApp(), 'app_meeting_delete_audio', params, MeetingSnapshotSchema),
    deleteMeeting: (params) =>
      callTypedTool(requireApp(), 'app_meeting_delete', params, MeetingSnapshotSchema),
    updateConfig: (patch) =>
      callTypedTool(requireApp(), 'app_meeting_update_config', patch, MeetingSnapshotSchema),
    permissions: (action) =>
      callTypedTool(requireApp(), 'app_meeting_permissions', { action }, MeetingSnapshotSchema),
    pickFolder: (params = {}) =>
      callTypedTool(requireApp(), 'app_meeting_pick_folder', params, PickFolderResultSchema),
    browseDirs: (params = {}) =>
      callTypedTool(requireApp(), 'app_meeting_browse_dirs', params, BrowseDirsResultSchema),
    manageProjects: (params) =>
      callTypedTool(requireApp(), 'app_meeting_manage_projects', params, MeetingSnapshotSchema),
    revealFolder: (params = {}) =>
      callTypedTool(requireApp(), 'app_meeting_reveal_folder', params, RevealFolderResultSchema),
    exportPdf: (params) =>
      callTypedTool(requireApp(), 'app_meeting_export_pdf', params, ExportPdfResultSchema),
    openPdf: (params) =>
      callTypedTool(requireApp(), 'app_meeting_open_pdf', params, RevealFolderResultSchema),
    pickLogo: (params = {}) =>
      callTypedTool(requireApp(), 'app_meeting_pick_logo', params, PickLogoResultSchema),
    dispatchBackground: (params) =>
      callTypedTool(
        requireApp(),
        'app_meeting_dispatch_background',
        params,
        DispatchBackgroundResultSchema
      ),
    setupAgy: (params = {}) =>
      callTypedTool(requireApp(), 'app_meeting_setup_agy', params, SetupAgyResultSchema),
    dismissBackgroundJob: (params) =>
      callTypedTool(requireApp(), 'app_meeting_dismiss_bg_job', params, MeetingSnapshotSchema),
    cancelBackgroundJob: (params) =>
      callTypedTool(requireApp(), 'app_meeting_cancel_bg_job', params, CancelBgJobResultSchema),
    downloadWhisperModel: (params) =>
      callTypedTool(requireApp(), 'app_meeting_download_whisper_model', params, MeetingSnapshotSchema),
    canSendMessage: () => {
      if (!hostReady || !app || typeof app.sendMessage !== 'function') return false;
      if (typeof app.getHostCapabilities === 'function') {
        const caps = app.getHostCapabilities();
        if (!caps) return false;
        return Boolean(caps.message);
      }
      return true;
    },
    sendChatPrompt: async (text, options) => {
      if (!app || typeof app.sendMessage !== 'function') {
        return { ok: false, error: 'MCP host does not expose sendMessage()' };
      }
      try {
        const isBackground = options?.target === 'new';
        const res = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
          ...(isBackground
            ? { _meta: { 'com.google.antigravity/message': { target: 'new' } } }
            : {}),
        });
        if (res?.isError) {
          const detail =
            typeof res.message === 'string' && res.message.trim()
              ? res.message.trim()
              : typeof res.error === 'string' && res.error.trim()
                ? res.error.trim()
                : JSON.stringify(res);
          return {
            ok: false,
            error: `Host ปฏิเสธ ui/message (target=${isBackground ? 'new' : 'current'}): ${detail}`,
          };
        }
        const meta = res?._meta as Record<string, unknown> | undefined;
        const agyMeta = meta?.['com.google.antigravity/message'] as
          | { conversationId?: unknown }
          | undefined;
        const conversationId =
          typeof agyMeta?.conversationId === 'string' && agyMeta.conversationId
            ? agyMeta.conversationId
            : undefined;
        return conversationId ? { ok: true, conversationId } : { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          error: `ui/message error (target=${options?.target === 'new' ? 'new' : 'current'}): ${msg}`,
        };
      }
    },
  };
}
