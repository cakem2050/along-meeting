import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  createHttpHostApp,
  getDesktopHostConfig,
  postNativeDesktopMessage,
  subscribeDesktopEvents,
} from './bridge/http-host-adapter';
import { createMeetingBridge, type HostAppLike, type MeetingBridge } from './bridge/meeting-bridge';
import {
  CheckIcon,
  FolderIcon,
  MicIcon,
  PauseIcon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  SettingsIcon,
  SidebarIcon,
  TrashIcon,
  UploadIcon,
  WaveformIcon,
} from './components/Icons';
import { resolvePrimaryAudioFile } from './audio/playlist';
import { EditableTitle } from './components/EditableTitle';
import { LiveConsole } from './components/LiveConsole';
import { MeetingSidebar } from './components/MeetingSidebar';
import { ProjectSwitcher } from './components/ProjectSwitcher';
import { SettingsModal, type SettingsDraft } from './components/SettingsModal';
import { SummaryView, type BgAgentJobState } from './components/SummaryView';
import { TranscriptView } from './components/TranscriptView';
import {
  UnifiedAudioPlayer,
  type ActiveAudioChunkState,
  type ChunkPlayRequest,
} from './components/UnifiedAudioPlayer';
import { buildDemoSnapshot, createDemoBridge } from './demo-fixture';
import {
  MeetingSnapshotSchema,
  type GroupColor,
  type MeetingItem,
  type MeetingSnapshot,
} from './schema/meeting-schema';

type DetailTab = 'summary' | 'transcript' | 'bookmarks' | 'audio';
type StageMode = 'meeting' | 'new_session';

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  return String(iso || '').slice(0, 10);
}

function formatDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
  try {
    return new Intl.DateTimeFormat('th-TH', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return String(iso).slice(0, 16).replace('T', ' ');
  }
}

function formatSourceLabel(source?: string): string {
  if (source === 'both') return 'System + Mic';
  if (source === 'import') return 'Imported';
  if (source === 'mic') return 'Mic';
  if (source === 'system') return 'System';
  return source || 'Audio';
}

function resolveUrlDemoMode(): 'default' | 'recording' | 'empty' | 'analyzing' | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const demo = params.get('demo');
  if (demo === '1' || demo === 'default') return 'default';
  if (demo === 'recording') return 'recording';
  if (demo === 'empty') return 'empty';
  if (demo === 'analyzing') return 'analyzing';
  return null;
}

export interface MeetingStudioProps {
  initialSnapshot?: MeetingSnapshot | null;
  injectedBridge?: MeetingBridge | null;
}

export default function App({ initialSnapshot = null, injectedBridge = null }: MeetingStudioProps) {
  const demoMode = useMemo(() => (injectedBridge || initialSnapshot ? null : resolveUrlDemoMode()), [
    injectedBridge,
    initialSnapshot,
  ]);
  const demoSeed = useMemo(() => (demoMode ? buildDemoSnapshot(demoMode) : null), [demoMode]);
  const demoBridge = useMemo(() => (demoSeed ? createDemoBridge(demoSeed) : null), [demoSeed]);

  const effectiveInitial = initialSnapshot || demoSeed;
  const effectiveInjectedBridge = injectedBridge || demoBridge;

  const [snapshot, setSnapshot] = useState<MeetingSnapshot | null>(effectiveInitial);
  const [loading, setLoading] = useState(!effectiveInitial);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [hostReady, setHostReady] = useState(Boolean(effectiveInjectedBridge));

  // Keep sidebar open by default on wide viewports (Full-Page) for visual balance; collapsed on narrow Side Pane
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.innerWidth > 720;
  });
  const [stageMode, setStageMode] = useState<StageMode>(
    effectiveInitial?.selectedMeeting && !effectiveInitial?.recording.isRecording
      ? 'meeting'
      : 'new_session'
  );
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(
    effectiveInitial?.selectedMeeting?.id || null
  );
  const [detailTab, setDetailTab] = useState<DetailTab>('summary');
  const [showReanalyze, setShowReanalyze] = useState(false);
  const [appendTargetId, setAppendTargetId] = useState<string | null>(null);
  const [showAudioTabPath, setShowAudioTabPath] = useState(false);
  const [audioTabPathDraft, setAudioTabPathDraft] = useState('');
  const audioTabFileRef = useRef<HTMLInputElement | null>(null);

  // Capture session state
  const [newTitle, setNewTitle] = useState('');
  const [recSource, setRecSource] = useState(effectiveInitial?.config.defaultSource || 'both');
  const [startMicMuted, setStartMicMuted] = useState(false);
  const [liveMode, setLiveMode] = useState(Boolean(effectiveInitial?.config.liveModeEnabled));
  const [liveSpeedPreset, setLiveSpeedPreset] = useState<'fast' | 'balanced' | 'saver' | 'custom'>(
    effectiveInitial?.config.liveSpeedPreset || 'fast'
  );
  const [recTemplate, setRecTemplate] = useState(effectiveInitial?.config.defaultTemplate || 'general_mom');
  const [recLanguage, setRecLanguage] = useState(effectiveInitial?.config.defaultLanguage || 'th');
  const [recGroupId, setRecGroupId] = useState<string | null>(null);
  const [excludeMicOnTranscribe, setExcludeMicOnTranscribe] = useState(false);

  // Analysis & review state
  const [selectedEngine, setSelectedEngine] = useState(
    effectiveInitial?.config.defaultEngine || 'antigravity_native'
  );
  const [summaryTemplate, setSummaryTemplate] = useState(
    effectiveInitial?.selectedMeeting?.template || 'general_mom'
  );
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [bmText, setBmText] = useState('');
  const [bmTag, setBmTag] = useState('note');
  const [generatedPrompt, setGeneratedPrompt] = useState<string | null>(null);
  const [failedCurrentDispatch, setFailedCurrentDispatch] = useState<{
    prompt: string;
    label: string;
    meeting: MeetingItem;
  } | null>(null);
  const [highlightedSegmentSec, setHighlightedSegmentSec] = useState<number | null>(null);
  const [bgAgentJob, setBgAgentJob] = useState<BgAgentJobState | null>(null);
  const [awaitingAgySetup, setAwaitingAgySetup] = useState(false);
  const [chunkPlayRequest, setChunkPlayRequest] = useState<ChunkPlayRequest | null>(null);
  const [activeAudioChunk, setActiveAudioChunk] = useState<ActiveAudioChunkState>({
    chunkIndex: null,
    fileName: null,
    isPlaying: false,
    isLoading: false,
  });
  const chunkPlaySeqRef = useRef(0);
  const [confirmAction, setConfirmAction] = useState<'audio' | 'meeting' | null>(null);

  // Settings Modal
  const [showSettings, setShowSettings] = useState(false);
  const [cfgDraft, setCfgDraft] = useState<SettingsDraft>({
    defaultEngine: 'antigravity_native',
    defaultSource: 'both',
    defaultTemplate: 'general_mom',
    defaultLanguage: 'th',
    chunkSeconds: 300,
    liveSpeedPreset: 'fast',
    liveChunkSecondsFast: 30,
    liveChunkSecondsNative: 60,
    liveSummaryEveryChunks: 2,
    liveAutoFinalPolish: true,
    whisperBinaryPath: '',
    whisperModelPath: '',
    agyCliPath: '',
    agyCliModel: '',
    liveAgyCliModel: '',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    antigravityModel: 'pro',
    pdfOrgName: '',
    pdfLogoPath: '',
    pdfFooterText: '',
  });

  const appRef = useRef<HostAppLike | null>(null);
  const snapshotSeqRef = useRef(0);
  const pollInFlightRef = useRef(false);
  const bridge = useMemo(
    () => effectiveInjectedBridge || createMeetingBridge(appRef.current, hostReady),
    [effectiveInjectedBridge, hostReady]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const applySnapshot = useCallback((next: MeetingSnapshot) => {
    setSnapshot(next);
    if (next.recording.isRecording) {
      setStageMode('new_session');
      if (next.recording.meetingId) {
        setSelectedMeetingId(next.recording.meetingId);
      }
    } else if (next.selectedMeeting) {
      setSelectedMeetingId(next.selectedMeeting.id);
      setSummaryTemplate(next.selectedMeeting.template || 'general_mom');
    }
    setLoading(false);
  }, []);

  const desktopHostConfig = useMemo(
    () => (effectiveInjectedBridge ? null : getDesktopHostConfig()),
    [effectiveInjectedBridge]
  );
  const isMacosStandalone = Boolean(desktopHostConfig && desktopHostConfig.platform === 'macos');

  // Connect Desktop Local HTTP Host OR MCP App SDK
  useEffect(() => {
    if (effectiveInjectedBridge) {
      if (effectiveInitial) applySnapshot(effectiveInitial);
      return;
    }

    if (desktopHostConfig) {
      let cancelled = false;
      const applySystemTheme = (explicitTheme?: 'dark' | 'light') => {
        const dark =
          explicitTheme !== undefined
            ? explicitTheme === 'dark'
            : typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
        const resolved = dark ? 'dark' : 'light';
        applyDocumentTheme(resolved);
        document.documentElement.setAttribute('data-theme', resolved);
      };

      applySystemTheme(desktopHostConfig.theme);
      window.__ALONG_SET_THEME__ = (t) => applySystemTheme(t);

      const mql = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : null;
      const onMediaChange = (ev: MediaQueryListEvent) => applySystemTheme(ev.matches ? 'dark' : 'light');
      mql?.addEventListener?.('change', onMediaChange);

      const httpHost = createHttpHostApp(desktopHostConfig);
      appRef.current = httpHost;
      setHostReady(true);
      const initialBridge = createMeetingBridge(httpHost, true);

      const refreshFromDesktop = (opts?: { projectPath?: string; meetingId?: string }) => {
        void initialBridge
          .fetchSnapshot({
            ...(opts?.projectPath ? { projectPath: opts.projectPath } : {}),
            ...(opts?.meetingId ? { meetingId: opts.meetingId } : {}),
          })
          .then((snap) => {
            if (cancelled) return;
            applySnapshot(snap);
            if (!opts?.meetingId) {
              setRecSource(snap.config.defaultSource);
              setRecTemplate(snap.config.defaultTemplate);
              setRecLanguage(snap.config.defaultLanguage);
              setSelectedEngine(snap.config.defaultEngine);
              setLiveMode(Boolean(snap.config.liveModeEnabled));
              setLiveSpeedPreset(snap.config.liveSpeedPreset || 'fast');
              setStageMode(snap.selectedMeeting && !snap.recording.isRecording ? 'meeting' : 'new_session');
              if (window.innerWidth > 720 && snap.meetings.length > 0) {
                setSidebarOpen(true);
              }
            } else {
              setStageMode('meeting');
            }
          })
          .catch((err) => {
            if (!cancelled) {
              setErrorMsg(err instanceof Error ? err.message : String(err));
              setLoading(false);
            }
          });
      };

      refreshFromDesktop();

      const unsubscribe = subscribeDesktopEvents(desktopHostConfig, (ev) => {
        if (cancelled) return;
        if (ev.event === 'focus_meeting') {
          const projectPath = typeof ev.data.projectPath === 'string' ? ev.data.projectPath : undefined;
          const meetingId = typeof ev.data.meetingId === 'string' ? ev.data.meetingId : undefined;
          refreshFromDesktop({ projectPath, meetingId });
          return;
        }
        if (ev.event === 'state_changed' || ev.event === 'whisper_download_progress') {
          refreshFromDesktop();
        }
      });

      return () => {
        cancelled = true;
        unsubscribe();
        mql?.removeEventListener?.('change', onMediaChange);
        delete window.__ALONG_SET_THEME__;
      };
    }

    const mcpApp = new McpApp({ name: 'Along Meeting', version: __ALONG_MEETING_VERSION__ }, {});
    appRef.current = mcpApp as unknown as HostAppLike;

    mcpApp.ontoolinput = () => setLoading(true);
    mcpApp.ontoolresult = (result) => {
      const parsed = MeetingSnapshotSchema.safeParse(result.structuredContent);
      if (parsed.success) {
        applySnapshot(parsed.data);
        setRecSource(parsed.data.config.defaultSource);
        setRecTemplate(parsed.data.config.defaultTemplate);
        setRecLanguage(parsed.data.config.defaultLanguage);
        setSelectedEngine(parsed.data.config.defaultEngine);
        setLiveMode(Boolean(parsed.data.config.liveModeEnabled));
        setLiveSpeedPreset(parsed.data.config.liveSpeedPreset || 'fast');
        setStageMode(parsed.data.selectedMeeting && !parsed.data.recording.isRecording ? 'meeting' : 'new_session');
        if (window.innerWidth > 720 && parsed.data.meetings.length > 0) {
          setSidebarOpen(true);
        }
      }
    };
    mcpApp.onhostcontextchanged = (ctx) => {
      if (ctx.theme) {
        applyDocumentTheme(ctx.theme);
        document.documentElement.setAttribute('data-theme', ctx.theme);
      }
      if (ctx.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }
    };

    let cancelled = false;
    mcpApp
      .connect()
      .then(async () => {
        if (cancelled) return;
        const ctx = mcpApp.getHostContext();
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          document.documentElement.setAttribute('data-theme', ctx.theme);
        }
        if (ctx?.styles?.variables) {
          applyHostStyleVariables(ctx.styles.variables);
        }
        setHostReady(true);
        const initialBridge = createMeetingBridge(mcpApp as unknown as HostAppLike, true);
        try {
          const snap = await initialBridge.fetchSnapshot({});
          if (!cancelled) {
            applySnapshot(snap);
            setRecSource(snap.config.defaultSource);
            setRecTemplate(snap.config.defaultTemplate);
            setRecLanguage(snap.config.defaultLanguage);
            setSelectedEngine(snap.config.defaultEngine);
            setLiveMode(Boolean(snap.config.liveModeEnabled));
            setLiveSpeedPreset(snap.config.liveSpeedPreset || 'fast');
            setStageMode(snap.selectedMeeting && !snap.recording.isRecording ? 'meeting' : 'new_session');
            if (window.innerWidth > 720 && snap.meetings.length > 0) {
              setSidebarOpen(true);
            }
          }
        } catch (err) {
          if (!cancelled) {
            setErrorMsg(err instanceof Error ? err.message : String(err));
            setLoading(false);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveInjectedBridge, effectiveInitial, desktopHostConfig, applySnapshot]);

  const isRecording = Boolean(snapshot?.recording.isRecording);
  const isTranscribing = snapshot?.transcriptionJob?.status === 'running';
  const serverBgJob: BgAgentJobState | null = snapshot?.backgroundAgentJob
    ? {
        meetingId: snapshot.backgroundAgentJob.meetingId,
        label: snapshot.backgroundAgentJob.label,
        title: snapshot.backgroundAgentJob.title,
        runner: snapshot.backgroundAgentJob.runner,
        progressMessage: snapshot.backgroundAgentJob.progressMessage ?? null,
        logs: snapshot.backgroundAgentJob.logs ?? [],
        baselineSummaryUpdatedAt: snapshot.backgroundAgentJob.baselineSummaryUpdatedAt ?? null,
        conversationId: snapshot.backgroundAgentJob.conversationId,
        target: 'new',
        startedAt: snapshot.backgroundAgentJob.startedAt,
        status: snapshot.backgroundAgentJob.status,
        needsAuth: Boolean(snapshot.backgroundAgentJob.needsAuth),
        error: snapshot.backgroundAgentJob.error ?? null,
      }
    : null;
  const effectiveBgAgentJob = bgAgentJob || serverBgJob;
  const hasRunningBgAgentJob = Boolean(
    effectiveBgAgentJob && effectiveBgAgentJob.status !== 'stopped'
  );
  const hasActiveLivePipeline = Boolean(
    snapshot?.livePipeline &&
      snapshot.livePipeline.enabled &&
      snapshot.livePipeline.status !== 'paused_error'
  );
  const agyCliReady = Boolean(snapshot?.environment.agyCliReady);
  const canAutoDispatchBackground =
    agyCliReady ||
    bridge.canSendMessage() ||
    Boolean(snapshot?.environment.conversationServiceReady);

  useEffect(() => {
    if (
      !hostReady ||
      demoMode ||
      (!isRecording && !isTranscribing && !hasRunningBgAgentJob && !hasActiveLivePipeline)
    ) {
      return;
    }
    const intervalMs = isRecording ? 500 : isTranscribing ? 1200 : 1600;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (pollInFlightRef.current || cancelled) return;
      pollInFlightRef.current = true;
      const seqBefore = snapshotSeqRef.current;
      try {
        const pollMeetingId =
          (isRecording && snapshot?.recording.meetingId) ||
          selectedMeetingId ||
          effectiveBgAgentJob?.meetingId ||
          undefined;
        const next = await bridge.fetchSnapshot({
          projectPath: snapshot?.projectPath,
          meetingId: pollMeetingId,
        });
        if (cancelled || snapshotSeqRef.current !== seqBefore) return;
        setSnapshot(next);
        if (effectiveBgAgentJob) {
          const tracked =
            next.selectedMeeting?.id === effectiveBgAgentJob.meetingId
              ? next.selectedMeeting
              : next.meetings.find((m) => m.id === effectiveBgAgentJob.meetingId);
          const nextUpdatedAt = tracked?.summaryUpdatedAt || null;
          if (nextUpdatedAt && nextUpdatedAt !== effectiveBgAgentJob.baselineSummaryUpdatedAt) {
            setBgAgentJob(null);
            setShowReanalyze(false);
            showToast('วิเคราะห์และสรุปประชุมเสร็จแล้ว');
          } else if (
            next.backgroundAgentJob &&
            next.backgroundAgentJob.meetingId === effectiveBgAgentJob.meetingId
          ) {
            setBgAgentJob({
              meetingId: next.backgroundAgentJob.meetingId,
              label: next.backgroundAgentJob.label,
              title: next.backgroundAgentJob.title,
              runner: next.backgroundAgentJob.runner,
              progressMessage: next.backgroundAgentJob.progressMessage ?? null,
              logs: next.backgroundAgentJob.logs ?? [],
              baselineSummaryUpdatedAt:
                next.backgroundAgentJob.baselineSummaryUpdatedAt ??
                effectiveBgAgentJob.baselineSummaryUpdatedAt,
              conversationId: next.backgroundAgentJob.conversationId,
              target: effectiveBgAgentJob.target || 'new',
              startedAt: next.backgroundAgentJob.startedAt,
              status: next.backgroundAgentJob.status,
              needsAuth: Boolean(next.backgroundAgentJob.needsAuth),
              error: next.backgroundAgentJob.error ?? null,
            });
          } else if (Date.now() - effectiveBgAgentJob.startedAt > 10 * 60 * 1000) {
            setBgAgentJob(null);
          }
        }
      } catch {
        // transient poll error ignored
      } finally {
        pollInFlightRef.current = false;
      }
    }, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    hostReady,
    demoMode,
    isRecording,
    isTranscribing,
    hasRunningBgAgentJob,
    hasActiveLivePipeline,
    effectiveBgAgentJob,
    bridge,
    snapshot?.projectPath,
    snapshot?.recording.meetingId,
    selectedMeetingId,
    showToast,
  ]);

  useEffect(() => {
    if (!awaitingAgySetup || agyCliReady || !hostReady || demoMode || !bridge.setupAgy) return;
    let cancelled = false;
    const startedAt = Date.now();
    const timer = setInterval(async () => {
      if (cancelled) return;
      if (Date.now() - startedAt > 3 * 60 * 1000) {
        setAwaitingAgySetup(false);
        return;
      }
      try {
        const res = await bridge.setupAgy!({
          action: 'check',
          projectPath: snapshot?.projectPath,
          meetingId: selectedMeetingId || undefined,
        });
        if (cancelled) return;
        if (res.agyCliReady) {
          setSnapshot(res.snapshot);
          setAwaitingAgySetup(false);
          showToast('พบ agy CLI พร้อมใช้งานแล้ว — กดวิเคราะห์และสรุปได้ทันที');
        }
      } catch {
        // ignore transient poll errors
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    awaitingAgySetup,
    agyCliReady,
    hostReady,
    demoMode,
    bridge,
    snapshot?.projectPath,
    snapshot?.recording.meetingId,
    selectedMeetingId,
    showToast,
  ]);

  const runAction = async (label: string, fn: () => Promise<MeetingSnapshot>) => {
    const seq = ++snapshotSeqRef.current;
    setBusyAction(label);
    setErrorMsg(null);
    try {
      const next = await fn();
      if (snapshotSeqRef.current === seq) {
        applySnapshot(next);
      }
      return next;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const runRecordingControl = async (
    optimisticPatch: Partial<MeetingSnapshot['recording']>,
    fn: () => Promise<MeetingSnapshot>
  ) => {
    const seq = ++snapshotSeqRef.current;
    const previousRecording = snapshot?.recording;
    setErrorMsg(null);
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            recording: {
              ...prev.recording,
              ...optimisticPatch,
            },
          }
        : prev
    );
    try {
      const next = await fn();
      if (snapshotSeqRef.current === seq) {
        applySnapshot(next);
      }
      return next;
    } catch (err) {
      if (snapshotSeqRef.current === seq && previousRecording) {
        setSnapshot((prev) => (prev ? { ...prev, recording: previousRecording } : prev));
      }
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return null;
    }
  };

  const handleSelectMeeting = async (id: string) => {
    setSelectedMeetingId(id);
    setAppendTargetId(null);
    setStageMode('meeting');
    setShowReanalyze(false);
    setShowAudioTabPath(false);
    setExcludeMicOnTranscribe(false);
    setChunkPlayRequest(null);
    setGeneratedPrompt(null);
    setFailedCurrentDispatch(null);
    setHighlightedSegmentSec(null);
    setConfirmAction(null);
    if (window.innerWidth <= 720) setSidebarOpen(false);
    await runAction('load', () =>
      bridge.fetchSnapshot({ projectPath: snapshot?.projectPath, meetingId: id })
    );
  };

  const handleNewMeeting = (groupId?: string | null) => {
    setAppendTargetId(null);
    setRecGroupId(groupId ?? null);
    setStageMode('new_session');
    if (window.innerWidth <= 720) setSidebarOpen(false);
  };

  const handleOpenAppendRecording = (meeting: MeetingItem) => {
    setAppendTargetId(meeting.id);
    setRecSource(
      meeting.source === 'mic' || meeting.source === 'system' || meeting.source === 'both'
        ? meeting.source
        : snapshot?.config.defaultSource || 'both'
    );
    setStageMode('new_session');
  };

  const handleStartRecording = async () => {
    const fallbackTitle = `Meeting ${new Date().toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
    const targetId = appendTargetId || undefined;
    const res = await runAction('record', () =>
      bridge.startRecording({
        projectPath: snapshot?.projectPath,
        ...(targetId ? { meetingId: targetId } : {}),
        title: newTitle.trim() || fallbackTitle,
        template: recTemplate,
        source: recSource,
        language: recLanguage,
        ...(!targetId && recGroupId ? { groupId: recGroupId } : {}),
        ...(startMicMuted && (recSource === 'both' || recSource === 'mic')
          ? { startMicMuted: true }
          : {}),
        liveMode,
        ...(liveMode ? { liveSpeedPreset } : {}),
        engine: selectedEngine,
      })
    );
    if (res) {
      setNewTitle('');
      setRecGroupId(null);
      setAppendTargetId(null);
      setStageMode('new_session');
    }
  };

  const handleSetLiveProcessing = async (action: 'pause' | 'resume' | 'retry') => {
    const meetingId = snapshot?.recording.meetingId || selected?.id;
    if (!meetingId || !bridge.setLiveProcessing) return;
    const res = await runAction('live_ctrl', () =>
      bridge.setLiveProcessing!({
        projectPath: snapshot?.projectPath,
        meetingId,
        action,
      })
    );
    if (res) {
      showToast(
        action === 'pause'
          ? 'พักการสรุปสดชั่วคราวแล้ว (ยังอัดเสียงต่อปกติ)'
          : action === 'retry'
            ? 'กำลังลองรันสรุปสดใหม่...'
            : 'เปิดการสรุปสดต่อแล้ว'
      );
    }
  };

  const handleStopRecording = async () => {
    const res = await runAction('stop', () => bridge.stopRecording());
    if (res?.selectedMeeting) {
      setAppendTargetId(null);
      setStageMode('meeting');
      setDetailTab('summary');
      showToast('บันทึกเสียงเรียบร้อยแล้ว');
    }
  };

  const handleUploadFile = async (file: File, targetMeetingId?: string) => {
    setBusyAction('import');
    setErrorMsg(null);
    const effectiveMeetingId = targetMeetingId || appendTargetId || undefined;
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์เสียงได้'));
        reader.readAsDataURL(file);
      });
      const next = await bridge.importAudio({
        projectPath: snapshot?.projectPath,
        ...(effectiveMeetingId ? { meetingId: effectiveMeetingId } : {}),
        base64Data: base64,
        fileName: file.name,
        title: effectiveMeetingId ? undefined : newTitle.trim() || undefined,
        template: recTemplate,
        language: recLanguage,
        ...(!effectiveMeetingId && recGroupId ? { groupId: recGroupId } : {}),
      });
      applySnapshot(next);
      setNewTitle('');
      setRecGroupId(null);
      setAppendTargetId(null);
      setStageMode('meeting');
      if (window.innerWidth <= 720) setSidebarOpen(false);
      showToast(effectiveMeetingId ? `เพิ่มเสียงรอบใหม่จาก ${file.name} แล้ว` : `นำเข้า ${file.name} แล้ว`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportPath = async (sourceFilePath: string, targetMeetingId?: string) => {
    const effectiveMeetingId = targetMeetingId || appendTargetId || undefined;
    const next = await runAction('import', () =>
      bridge.importAudio({
        projectPath: snapshot?.projectPath,
        ...(effectiveMeetingId ? { meetingId: effectiveMeetingId } : {}),
        sourceFilePath,
        title: effectiveMeetingId ? undefined : newTitle.trim() || undefined,
        template: recTemplate,
        language: recLanguage,
        ...(!effectiveMeetingId && recGroupId ? { groupId: recGroupId } : {}),
      })
    );
    if (next) {
      setNewTitle('');
      setRecGroupId(null);
      setAppendTargetId(null);
      setStageMode('meeting');
      showToast(effectiveMeetingId ? 'เพิ่มไฟล์เสียงรอบใหม่แล้ว' : 'นำเข้าไฟล์เสียงแล้ว');
    }
  };

  const handleAddBookmark = async (tag: string, text: string) => {
    const targetId = snapshot?.recording.meetingId || selectedMeetingId;
    if (!targetId || !text.trim()) return;
    const next = await runAction('bookmark', () =>
      bridge.addBookmark({
        projectPath: snapshot?.projectPath,
        meetingId: targetId,
        text: text.trim(),
        tag,
      })
    );
    if (next) showToast('ปักหมุดโน้ตแล้ว');
  };

  const handleDeleteBookmark = async (bookmarkId: string) => {
    const targetId = snapshot?.recording.meetingId || selectedMeetingId;
    if (!targetId) return;
    await runAction('del-bm', () =>
      bridge.deleteBookmark({
        projectPath: snapshot?.projectPath,
        meetingId: targetId,
        bookmarkId,
      })
    );
  };

  const handleRenameMeeting = async (meetingId: string, nextTitle: string) => {
    const clean = nextTitle.trim();
    if (!meetingId || !clean) return;
    const preserveSelected =
      snapshot?.selectedMeeting && snapshot.selectedMeeting.id !== meetingId
        ? snapshot.selectedMeeting.id
        : undefined;
    const ok = await runAction('rename', () =>
      bridge.updateMeta({
        projectPath: snapshot?.projectPath,
        meetingId,
        title: clean,
        ...(preserveSelected ? { selectedMeetingId: preserveSelected } : {}),
      })
    );
    if (ok) showToast('เปลี่ยนชื่อการประชุมแล้ว');
  };

  const handleMoveMeeting = async (meetingId: string, groupId: string | null) => {
    const preserveSelected =
      snapshot?.selectedMeeting && snapshot.selectedMeeting.id !== meetingId
        ? snapshot.selectedMeeting.id
        : undefined;
    const ok = await runAction('move_group', () =>
      bridge.updateMeta({
        projectPath: snapshot?.projectPath,
        meetingId,
        groupId,
        ...(preserveSelected ? { selectedMeetingId: preserveSelected } : {}),
      })
    );
    if (ok) {
      const targetName = groupId
        ? ok.groups.find((g) => g.id === groupId)?.name
        : null;
      showToast(targetName ? `ย้ายเข้ากลุ่ม "${targetName}" แล้ว` : 'ย้ายไป "ยังไม่จัดกลุ่ม" แล้ว');
    }
  };

  const handleTogglePinMeeting = async (meetingId: string, pinned: boolean) => {
    const preserveSelected =
      snapshot?.selectedMeeting && snapshot.selectedMeeting.id !== meetingId
        ? snapshot.selectedMeeting.id
        : undefined;
    const ok = await runAction('pin_meeting', () =>
      bridge.updateMeta({
        projectPath: snapshot?.projectPath,
        meetingId,
        pinned,
        ...(preserveSelected ? { selectedMeetingId: preserveSelected } : {}),
      })
    );
    if (ok) showToast(pinned ? 'ปักหมุดการประชุมแล้ว' : 'ถอนหมุดการประชุมแล้ว');
  };

  const handleDeleteMeetingById = async (meetingId: string) => {
    const preserveSelected =
      snapshot?.selectedMeeting && snapshot.selectedMeeting.id !== meetingId
        ? snapshot.selectedMeeting.id
        : undefined;
    const ok = await runAction('del-meeting', () =>
      bridge.deleteMeeting({
        projectPath: snapshot?.projectPath,
        meetingId,
        ...(preserveSelected ? { selectedMeetingId: preserveSelected } : {}),
      })
    );
    if (ok) {
      if (!preserveSelected) {
        setChunkPlayRequest(null);
        setConfirmAction(null);
      }
      showToast('ลบการประชุมแล้ว');
    }
  };

  const handleCreateGroup = async (name: string, color: GroupColor) => {
    if (!bridge.manageGroups) return;
    const ok = await runAction('group_create', () =>
      bridge.manageGroups!({
        action: 'create',
        projectPath: snapshot?.projectPath,
        meetingId: selectedMeetingId || undefined,
        name,
        color,
      })
    );
    if (ok) showToast(`สร้างกลุ่ม "${name}" แล้ว`);
  };

  const handleUpdateGroup = async (
    groupId: string,
    patch: { name?: string; color?: GroupColor }
  ) => {
    if (!bridge.manageGroups) return;
    const ok = await runAction('group_update', () =>
      bridge.manageGroups!({
        action: 'update',
        projectPath: snapshot?.projectPath,
        meetingId: selectedMeetingId || undefined,
        groupId,
        ...patch,
      })
    );
    if (ok) showToast('อัปเดตกลุ่มแล้ว');
  };

  const handleDeleteGroup = async (groupId: string) => {
    if (!bridge.manageGroups) return;
    const ok = await runAction('group_delete', () =>
      bridge.manageGroups!({
        action: 'delete',
        projectPath: snapshot?.projectPath,
        meetingId: selectedMeetingId || undefined,
        groupId,
      })
    );
    if (ok) {
      if (recGroupId === groupId) setRecGroupId(null);
      showToast('ลบกลุ่มแล้ว (การประชุมถูกย้ายไปยังไม่จัดกลุ่ม)');
    }
  };

  const handleReorderGroups = async (orderedIds: string[]) => {
    if (!bridge.manageGroups) return;
    await runAction('group_reorder', () =>
      bridge.manageGroups!({
        action: 'reorder',
        projectPath: snapshot?.projectPath,
        meetingId: selectedMeetingId || undefined,
        orderedIds,
      })
    );
  };

  const handleBulkUpdate = async (
    meetingIds: string[],
    patch: { groupId?: string | null; pinned?: boolean }
  ) => {
    if (!bridge.bulkUpdateMeetings || meetingIds.length === 0) return;
    const ok = await runAction('bulk_update', () =>
      bridge.bulkUpdateMeetings!({
        projectPath: snapshot?.projectPath,
        meetingIds,
        ...patch,
        selectedMeetingId: selectedMeetingId || undefined,
      })
    );
    if (ok) {
      if (patch.groupId !== undefined) {
        const grpName = patch.groupId
          ? ok.groups.find((g) => g.id === patch.groupId)?.name
          : null;
        showToast(
          grpName
            ? `ย้าย ${meetingIds.length} รายการเข้ากลุ่ม "${grpName}" แล้ว`
            : `ย้าย ${meetingIds.length} รายการไปยังไม่จัดกลุ่มแล้ว`
        );
      } else if (typeof patch.pinned === 'boolean') {
        showToast(
          patch.pinned
            ? `ปักหมุด ${meetingIds.length} รายการแล้ว`
            : `ถอนหมุด ${meetingIds.length} รายการแล้ว`
        );
      }
    }
  };

  const handleSetupAgy = async (action: 'auto' | 'login' | 'check' = 'auto') => {
    if (!bridge.setupAgy) return;
    setBusyAction('setup_agy');
    setErrorMsg(null);
    try {
      const res = await bridge.setupAgy({
        action,
        projectPath: snapshot?.projectPath,
        meetingId: selectedMeetingId || undefined,
      });
      setSnapshot(res.snapshot);
      if (res.agyCliReady && action === 'check') {
        setAwaitingAgySetup(false);
      } else if (res.launched && !res.agyCliReady) {
        setAwaitingAgySetup(true);
      }
      if (!res.launched && res.command) {
        try {
          await navigator.clipboard.writeText(res.command);
          showToast('คัดลอกคำสั่งติดตั้ง agy CLI แล้ว — วางใน Terminal ได้เลย');
          return;
        } catch {
          // fall through to message toast
        }
      }
      showToast(res.message || (res.agyCliReady ? 'agy CLI พร้อมใช้งานแล้ว' : 'ดำเนินการแล้ว'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const dispatchPrompt = async (
    promptText: string,
    label: string,
    options?: {
      target?: 'current' | 'new';
      meeting?: MeetingItem;
    }
  ) => {
    const target = options?.target ?? 'current';

    // 1. Primary runner: agy CLI works identically in both Global View & Side Pane without touching chat
    if (options?.meeting && agyCliReady && bridge.dispatchBackground) {
      try {
        const res = await bridge.dispatchBackground({
          projectPath: snapshot?.projectPath,
          meetingId: options.meeting.id,
          prompt: promptText,
          title: `สรุปประชุม: ${options.meeting.title}`,
          label,
          baselineSummaryUpdatedAt: options.meeting.summaryUpdatedAt || null,
          runner: 'agy_cli',
        });
        if (res.ok) {
          setFailedCurrentDispatch(null);
          setErrorMsg(null);
          setGeneratedPrompt(null);
          setBgAgentJob({
            meetingId: options.meeting.id,
            label,
            title: res.title || `สรุปประชุม: ${options.meeting.title}`,
            runner: 'agy_cli',
            progressMessage:
              res.job?.progressMessage || 'กำลังเชื่อมต่อ Antigravity CLI (agy)...',
            logs: res.job?.logs ?? [],
            baselineSummaryUpdatedAt: options.meeting.summaryUpdatedAt || null,
            target: 'new',
            startedAt: res.job?.startedAt || Date.now(),
            status: 'running',
            needsAuth: false,
            error: null,
          });
          showToast(`${label} — กำลังรันผ่าน agy CLI`);
          return;
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    }

    // 2. Fallback in Side Pane: send to current chat, auto-fallback to new background chat on failure
    if (bridge.canSendMessage()) {
      const res = await bridge.sendChatPrompt(promptText, { target });
      if (res.ok) {
        setFailedCurrentDispatch(null);
        setErrorMsg(null);
        if (options?.meeting) {
          setGeneratedPrompt(null);
          setBgAgentJob({
            meetingId: options.meeting.id,
            label,
            baselineSummaryUpdatedAt: options.meeting.summaryUpdatedAt || null,
            conversationId: target === 'new' ? res.conversationId : undefined,
            target,
            startedAt: Date.now(),
            status: 'running',
            error: null,
          });
          showToast(
            target === 'current'
              ? `${label} — ส่งเข้าแชทปัจจุบันแล้ว`
              : `${label} — กำลังรันใน Background`
          );
        } else {
          setGeneratedPrompt(promptText);
          showToast(`${label} — ส่งเข้าแชทแล้ว`);
        }
        return;
      }

      if (target === 'current' && options?.meeting) {
        const bgRes = await bridge.sendChatPrompt(promptText, { target: 'new' });
        if (bgRes.ok) {
          setFailedCurrentDispatch(null);
          setErrorMsg(null);
          setGeneratedPrompt(null);
          setBgAgentJob({
            meetingId: options.meeting.id,
            label,
            baselineSummaryUpdatedAt: options.meeting.summaryUpdatedAt || null,
            conversationId: bgRes.conversationId,
            target: 'new',
            startedAt: Date.now(),
            status: 'running',
            error: null,
          });
          showToast(`${label} — ส่งเข้าแชท Background อัตโนมัติแล้ว`);
          return;
        }
      }

      const detail = res.error || `Host ปฏิเสธ ui/message (target=${target})`;
      setErrorMsg(`ส่งคำสั่งเข้าแชทไม่สำเร็จ: ${detail}`);
      setGeneratedPrompt(promptText);
      if (target === 'current' && options?.meeting) {
        setFailedCurrentDispatch({
          prompt: promptText,
          label,
          meeting: options.meeting,
        });
      } else {
        setFailedCurrentDispatch(null);
      }
      try {
        await navigator.clipboard.writeText(promptText);
        showToast(
          target === 'current'
            ? 'ส่งเข้าแชทไม่สำเร็จ — คัดลอก Prompt สำรองไว้แล้ว'
            : 'ส่งเข้าแชท Background ไม่สำเร็จ — คัดลอก Prompt สำรองไว้แล้ว'
        );
      } catch {
        showToast('ส่งคำสั่งเข้าแชทไม่สำเร็จ — ดูรายละเอียดด้านบน');
      }
      return;
    }

    // 3. Passive fallback: ConversationService (if Antigravity injects LS env into MCP server)
    if (
      options?.meeting &&
      snapshot?.environment.conversationServiceReady &&
      bridge.dispatchBackground
    ) {
      try {
        const res = await bridge.dispatchBackground({
          projectPath: snapshot?.projectPath,
          meetingId: options.meeting.id,
          prompt: promptText,
          title: `สรุปประชุม: ${options.meeting.title}`,
          label,
          baselineSummaryUpdatedAt: options.meeting.summaryUpdatedAt || null,
          runner: 'conversation_service',
        });
        if (res.ok) {
          setFailedCurrentDispatch(null);
          setGeneratedPrompt(null);
          setBgAgentJob({
            meetingId: options.meeting.id,
            label,
            title: res.title || `สรุปประชุม: ${options.meeting.title}`,
            runner: 'conversation_service',
            baselineSummaryUpdatedAt: options.meeting.summaryUpdatedAt || null,
            conversationId: res.conversationId,
            target: 'new',
            startedAt: res.job?.startedAt || Date.now(),
            status: 'running',
            error: null,
          });
          showToast(`${label} — สร้างแชท Background แล้ว`);
          return;
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    }

    // 4. Global View without agy CLI: copy prompt fallback + guide user to 1-click agy setup
    setFailedCurrentDispatch(null);
    setGeneratedPrompt(promptText);
    try {
      await navigator.clipboard.writeText(promptText);
      showToast('คัดลอก Prompt แล้ว — กด "ติดตั้ง & ล็อกอิน agy" เพื่อรันอัตโนมัติโดยไม่ต้องเปิดแชท');
    } catch {
      showToast('สร้าง Prompt พร้อมแล้ว');
    }
  };

  const handleStartTranscription = async (meeting: MeetingItem, forceRetranscribe = false) => {
    const next = await runAction('transcribe', () =>
      bridge.startTranscription({
        projectPath: snapshot?.projectPath,
        meetingId: meeting.id,
        engine: selectedEngine,
        language: meeting.language,
        template: summaryTemplate,
        ...(forceRetranscribe ? { forceRetranscribe: true } : {}),
        ...(excludeMicOnTranscribe ? { excludeMic: true } : {}),
      })
    );
    if (next?.transcriptionJob?.status === 'ready_for_agent' && next.transcriptionJob.agentPrompt) {
      await dispatchPrompt(next.transcriptionJob.agentPrompt, 'วิเคราะห์และสรุปด้วย Antigravity Native', {
        target: 'current',
        meeting,
      });
    } else if (next) {
      showToast(forceRetranscribe ? 'กำลังถอดเสียงใหม่ทั้งหมด...' : 'กำลังถอดเสียง...');
    }
  };

  const handleCancelTranscription = async (meeting: MeetingItem) => {
    if (!bridge.cancelTranscription) return;
    const next = await runAction('cancel_transcribe', () =>
      bridge.cancelTranscription!({
        projectPath: snapshot?.projectPath,
        meetingId: meeting.id,
      })
    );
    if (next) {
      showToast('ยกเลิกการถอดเสียงแล้ว');
    }
  };

  const handleCancelBgJob = async () => {
    const job = effectiveBgAgentJob;
    if (!job) return;
    if (job.target === 'current') {
      snapshotSeqRef.current += 1;
      setBgAgentJob(null);
      showToast('หยุดติดตามแล้ว — หาก Agent ยังทำงานในแชท สามารถกดหยุดได้ที่หน้าต่างแชท');
      return;
    }
    const seq = ++snapshotSeqRef.current;
    setBusyAction('cancel_bg_job');
    setErrorMsg(null);
    try {
      if (bridge.cancelBackgroundJob) {
        const res = await bridge.cancelBackgroundJob({
          projectPath: snapshot?.projectPath,
          meetingId: job.meetingId,
          conversationId: job.conversationId,
        });
        setBgAgentJob(null);
        if (snapshotSeqRef.current === seq) {
          applySnapshot(res.snapshot);
        }
        if (res.killedProcess || job.runner === 'agy_cli') {
          showToast('ยกเลิกการทำงานของ agy CLI แล้ว');
        } else if (res.deletedConversation) {
          showToast('ยกเลิกการวิเคราะห์และลบแชท Background แล้ว');
        } else {
          showToast(
            'หยุดติดตามแล้ว — หากแชท Background ยังทำงานอยู่ สามารถกดหยุดเองได้ที่แถบซ้าย'
          );
        }
      } else {
        setBgAgentJob(null);
        if (snapshot?.backgroundAgentJob && bridge.dismissBackgroundJob) {
          const next = await bridge.dismissBackgroundJob({
            projectPath: snapshot?.projectPath,
            meetingId: job.meetingId,
          });
          if (snapshotSeqRef.current === seq) {
            applySnapshot(next);
          }
        }
        showToast(
          'หยุดติดตามแล้ว — หากแชท Background ยังทำงานอยู่ สามารถกดหยุดเองได้ที่แถบซ้าย'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleBuildPrompt = async (
    meeting: MeetingItem,
    action: 'summarize' | 'native_analyze',
    label: string
  ) => {
    setBusyAction(action);
    setErrorMsg(null);
    try {
      const built = await bridge.buildPrompt({
        projectPath: snapshot?.projectPath,
        meetingId: meeting.id,
        action,
        template: summaryTemplate,
      });
      await dispatchPrompt(built.prompt, label, { target: 'current', meeting });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePlayChunk = useCallback((chunkIndex: number) => {
    chunkPlaySeqRef.current += 1;
    setChunkPlayRequest({ chunkIndex, seq: chunkPlaySeqRef.current });
  }, []);

  const openSettings = () => {
    if (snapshot) {
      setCfgDraft({
        defaultEngine: snapshot.config.defaultEngine,
        defaultSource: snapshot.config.defaultSource,
        defaultTemplate: snapshot.config.defaultTemplate,
        defaultLanguage: snapshot.config.defaultLanguage,
        chunkSeconds: snapshot.config.chunkSeconds,
        liveSpeedPreset: snapshot.config.liveSpeedPreset || 'fast',
        liveChunkSecondsFast: snapshot.config.liveChunkSecondsFast ?? 30,
        liveChunkSecondsNative: snapshot.config.liveChunkSecondsNative ?? 60,
        liveSummaryEveryChunks: snapshot.config.liveSummaryEveryChunks ?? 2,
        liveAutoFinalPolish: snapshot.config.liveAutoFinalPolish !== false,
        whisperBinaryPath: snapshot.config.whisperBinaryPath,
        whisperModelPath: snapshot.config.whisperModelPath,
        agyCliPath: snapshot.config.agyCliPath || '',
        agyCliModel: snapshot.config.agyCliModel || '',
        liveAgyCliModel: snapshot.config.liveAgyCliModel || '',
        geminiApiKey: snapshot.config.geminiApiKeyMasked || '',
        geminiModel: snapshot.config.geminiModel,
        antigravityModel: snapshot.config.antigravityModel || 'pro',
        pdfOrgName: snapshot.config.pdfOrgName || '',
        pdfLogoPath: snapshot.config.pdfLogoPath || '',
        pdfFooterText: snapshot.config.pdfFooterText || '',
      });
    }
    setShowSettings(true);
  };

  const handleExportPdf = async (meeting: MeetingItem, includeTranscript: boolean) => {
    if (!bridge.exportPdf) return;
    setBusyAction('export_pdf');
    setErrorMsg(null);
    try {
      const res = await bridge.exportPdf({
        projectPath: snapshot?.projectPath,
        meetingId: meeting.id,
        kind: 'report',
        includeTranscript,
      });
      setSnapshot(res.snapshot);
      const baseMsg = includeTranscript
        ? 'สร้างรายงาน PDF (สรุป + บทสนทนา) แล้ว'
        : 'สร้างรายงาน PDF (เฉพาะสรุปประชุม) แล้ว';
      const warningText = res.warnings && res.warnings.length > 0 ? ` (${res.warnings[0]})` : '';
      showToast(`${baseMsg}${warningText}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportTranscriptPdf = async (meeting: MeetingItem) => {
    if (!bridge.exportPdf) return;
    setBusyAction('export_transcript_pdf');
    setErrorMsg(null);
    try {
      const res = await bridge.exportPdf({
        projectPath: snapshot?.projectPath,
        meetingId: meeting.id,
        kind: 'transcript',
      });
      setSnapshot(res.snapshot);
      const warningText = res.warnings && res.warnings.length > 0 ? ` (${res.warnings[0]})` : '';
      showToast(`สร้างรายงาน PDF บทสนทนาแล้ว${warningText}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPdf = async (
    meeting: MeetingItem,
    mode: 'open' | 'reveal',
    kind: 'report' | 'transcript' = 'report'
  ) => {
    if (!bridge.openPdf) return;
    setErrorMsg(null);
    try {
      await bridge.openPdf({
        projectPath: snapshot?.projectPath,
        meetingId: meeting.id,
        kind,
        mode,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveSpeakers = async (
    meetingId: string,
    speakers: Record<string, string>
  ): Promise<boolean> => {
    const ok = await runAction('speakers', () =>
      bridge.updateMeta({
        projectPath: snapshot?.projectPath,
        meetingId,
        speakers,
      })
    );
    if (ok) {
      showToast('บันทึกชื่อผู้พูดแล้ว');
      return true;
    }
    return false;
  };

  const handlePickLogo = async () => {
    if (!bridge.pickLogo) return;
    setErrorMsg(null);
    try {
      const res = await bridge.pickLogo({
        defaultPath: cfgDraft.pdfLogoPath || snapshot?.projectPath,
      });
      if (res.status === 'picked' && res.path) {
        setCfgDraft((prev) => ({ ...prev, pdfLogoPath: res.path || '' }));
      } else if (res.status !== 'cancelled' && res.message) {
        setErrorMsg(res.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const selected = snapshot?.selectedMeeting || null;
  const groups = useMemo(() => snapshot?.groups || [], [snapshot?.groups]);
  const selectedGroup = useMemo(
    () => (selected?.groupId ? groups.find((g) => g.id === selected.groupId) || null : null),
    [selected?.groupId, groups]
  );
  const env = snapshot?.environment;
  const needsAudioPermissions =
    (env?.platform === 'darwin' &&
      (env.permissions.micPermission !== 'authorized' || !env.permissions.screenPermission)) ||
    (env?.platform === 'win32' && env.permissions.micPermission === 'denied');
  const effectiveDefaultEngine = snapshot?.config.defaultEngine || 'antigravity_native';
  const hasSetupNotice =
    needsAudioPermissions ||
    (effectiveDefaultEngine === 'local_whisper' && !env?.whisperReady) ||
    (effectiveDefaultEngine === 'antigravity_native' && !canAutoDispatchBackground);

  const sessionMap = useMemo(() => {
    const map = new Map<number, NonNullable<MeetingItem['sessions']>[number]>();
    for (const s of selected?.sessions || []) {
      map.set(s.sessionIndex, s);
    }
    return map;
  }, [selected?.sessions]);

  const chunkGroups = useMemo(() => {
    const chunks = selected?.chunks || [];
    const map = new Map<number, typeof chunks>();
    for (const c of chunks) {
      const sIdx = c.sessionIndex || 1;
      const arr = map.get(sIdx) || [];
      arr.push(c);
      map.set(sIdx, arr);
    }
    return [...map.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([sessionIndex, items]) => ({ sessionIndex, chunks: items }));
  }, [selected?.chunks]);

  const appendTargetInfo = useMemo(() => {
    if (!appendTargetId) return null;
    const target =
      (selected?.id === appendTargetId ? selected : null) ||
      snapshot?.meetings.find((m) => m.id === appendTargetId) ||
      null;
    if (!target) return null;
    const maxSession = Math.max(
      target.sessions.reduce((acc, s) => Math.max(acc, s.sessionIndex), 0),
      target.chunks.reduce((acc, c) => Math.max(acc, c.sessionIndex || 1), 0)
    );
    return {
      meetingId: target.id,
      title: target.title,
      nextSessionIndex: maxSession + 1,
    };
  }, [appendTargetId, selected, snapshot?.meetings]);

  const isMultiRound = (selected?.sessions?.length || 0) > 1 || chunkGroups.length > 1;
  const hasSystemAudioTrack = Boolean(selected?.chunks?.some((c) => Boolean(c.systemFile)));

  const handleJumpToTimestamp = useCallback(
    (seconds: number) => {
      setDetailTab('transcript');
      setTranscriptQuery('');
      const segs = selected?.transcriptSegments || [];
      if (segs.length === 0) return;
      let closest = segs[0];
      let bestDiff = Math.abs(segs[0].startSec - seconds);
      for (const seg of segs) {
        const diff = Math.abs(seg.startSec - seconds);
        if (diff < bestDiff) {
          closest = seg;
          bestDiff = diff;
        }
      }
      setHighlightedSegmentSec(closest.startSec);
      window.setTimeout(() => {
        const el = document.querySelector(`[data-segment-sec="${closest.startSec}"]`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 60);
      window.setTimeout(() => {
        setHighlightedSegmentSec((prev) => (prev === closest.startSec ? null : prev));
      }, 3200);
    },
    [selected?.transcriptSegments]
  );

  const handleCopyText = useCallback(
    (text: string, toastMessage: string) => {
      void navigator.clipboard?.writeText(text);
      showToast(toastMessage);
    },
    [showToast]
  );

  if (loading && !snapshot) {
    return (
      <div className={`ms-shell${isMacosStandalone ? ' is-macos-standalone' : ''}`}>
        <header className="ms-header">
          <div className="ms-header-left">
            <span className="ms-header-brand">
              <WaveformIcon size={15} />
              Along Meeting
            </span>
          </div>
        </header>
        <div className="ms-canvas-scroll" aria-busy="true">
          <div className="ms-canvas" style={{ gap: 14 }}>
            <div className="ms-skel" style={{ width: 120, height: 12 }} />
            <div className="ms-skel" style={{ width: '58%', height: 28 }} />
            <div className="ms-skel" style={{ width: '100%', height: 120 }} />
          </div>
        </div>
      </div>
    );
  }

  const handleSelectProject = async (targetPath: string): Promise<boolean> => {
    const next = await runAction('ws', () =>
      bridge.fetchSnapshot({ projectPath: targetPath })
    );
    if (!next) return false;
    setAppendTargetId(null);
    setStageMode(next.selectedMeeting && !next.recording.isRecording ? 'meeting' : 'new_session');
    const name = next.projectPath.split(/[\\/]/).filter(Boolean).pop() || next.projectPath;
    showToast(`สลับไปโปรเจกต์ ${name} แล้ว`);
    return true;
  };

  const handlePickNativeFolder = async () => {
    setBusyAction('ws');
    setErrorMsg(null);
    try {
      const res = await bridge.pickFolder({ defaultPath: snapshot?.projectPath });
      if (res.status === 'picked' && res.snapshot) {
        applySnapshot(res.snapshot);
        setAppendTargetId(null);
        setStageMode(
          res.snapshot.selectedMeeting && !res.snapshot.recording.isRecording
            ? 'meeting'
            : 'new_session'
        );
        const name = res.snapshot.projectPath.split(/[\\/]/).filter(Boolean).pop() || res.snapshot.projectPath;
        showToast(`เปิดโปรเจกต์ ${name} แล้ว`);
      }
      return { status: res.status, message: res.message };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      return { status: 'error', message: msg };
    } finally {
      setBusyAction(null);
    }
  };

  const handleBrowseDirs = async (dirPath?: string) => {
    setErrorMsg(null);
    try {
      return await bridge.browseDirs({
        dirPath: dirPath || snapshot?.projectPath,
        currentProjectPath: snapshot?.projectPath,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return null;
    }
  };

  const handleManageProject = async (action: 'pin' | 'unpin' | 'remove', targetPath: string) => {
    await runAction('ws', () =>
      bridge.manageProjects({
        action,
        projectPath: targetPath,
        activeProjectPath: snapshot?.projectPath,
      })
    );
  };

  const handleRevealFolder = async (targetPath?: string) => {
    setErrorMsg(null);
    try {
      await bridge.revealFolder({ projectPath: targetPath || snapshot?.projectPath });
      showToast(
        env?.platform === 'win32'
          ? 'เปิดโฟลเดอร์ใน Explorer แล้ว'
          : env?.platform === 'darwin'
            ? 'เปิดโฟลเดอร์ใน Finder แล้ว'
            : 'เปิดโฟลเดอร์แล้ว'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={`ms-shell${isMacosStandalone ? ' is-macos-standalone' : ''}`}>
      {/* Ultra-quiet 42px Header */}
      <header className="ms-header">
        <div className="ms-header-left">
          <button
            type="button"
            className="ms-icon-btn"
            aria-label="เปิดหรือซ่อนรายการประชุม"
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <SidebarIcon size={15} />
          </button>

          <span className="ms-header-brand">
            <WaveformIcon size={15} />
            Along Meeting
          </span>

          {stageMode === 'meeting' && selected && (
            <>
              <span className="ms-header-sep">/</span>
              <span className="ms-header-crumb">{selected.title}</span>
            </>
          )}
        </div>

        <div className="ms-header-right">
          {isRecording && (
            <button
              type="button"
              className="ms-rec-chip"
              onClick={() => setStageMode('new_session')}
            >
              <span className="ms-rec-dot live" />
              {formatTime(snapshot?.recording.elapsedSec || 0)}
            </button>
          )}

          {stageMode === 'meeting' && !isRecording && (
            <button
              type="button"
              className="ms-icon-btn"
              title="อัดประชุมใหม่"
              aria-label="อัดประชุมใหม่"
              onClick={() => handleNewMeeting(selected?.groupId ?? null)}
            >
              <PlusIcon size={15} />
            </button>
          )}

          <ProjectSwitcher
            projectPath={snapshot?.projectPath || ''}
            recentProjects={snapshot?.recentProjects || []}
            platform={env?.platform || 'darwin'}
            isRecording={Boolean(isRecording)}
            busy={Boolean(busyAction)}
            onSelectProject={handleSelectProject}
            onPickNativeFolder={handlePickNativeFolder}
            onBrowseDirs={handleBrowseDirs}
            onManageProject={handleManageProject}
            onRevealFolder={handleRevealFolder}
          />

          <button
            type="button"
            className="ms-icon-btn"
            aria-label="ตั้งค่า"
            title={hasSetupNotice ? 'ตั้งค่า (มีรายการแนะนำให้ตรวจสอบ)' : 'ตั้งค่า'}
            onClick={openSettings}
          >
            <SettingsIcon size={14} />
            {hasSetupNotice && <span className="ms-status-indicator" />}
          </button>
        </div>
      </header>

      {/* Error Strip */}
      {errorMsg && (
        <div className="ms-error-strip" role="alert">
          <span>{errorMsg}</span>
          <button type="button" className="ms-btn sm" onClick={() => setErrorMsg(null)}>
            ยกเลิก
          </button>
        </div>
      )}

      {/* Main Split */}
      <div className="ms-main">
        <MeetingSidebar
          open={sidebarOpen}
          projectPath={snapshot?.projectPath || ''}
          groups={groups}
          meetings={snapshot?.meetings || []}
          selectedMeetingId={selected?.id || null}
          stageMode={stageMode}
          busyAction={busyAction}
          onSelectMeeting={(id) => void handleSelectMeeting(id)}
          onNewMeeting={(groupId) => handleNewMeeting(groupId)}
          onRenameMeeting={handleRenameMeeting}
          onMoveMeeting={handleMoveMeeting}
          onTogglePinMeeting={handleTogglePinMeeting}
          onDeleteMeeting={handleDeleteMeetingById}
          onCreateGroup={handleCreateGroup}
          onUpdateGroup={handleUpdateGroup}
          onDeleteGroup={handleDeleteGroup}
          onReorderGroups={handleReorderGroups}
          onBulkUpdate={handleBulkUpdate}
          formatDate={formatDate}
          formatTime={formatTime}
        />

        <main className="ms-canvas-wrap">
          <div className="ms-canvas-scroll">
            {/* Capture / Blank Meeting Page OR Active Recording */}
            {(isRecording || stageMode === 'new_session' || !selected) && snapshot && (
              <LiveConsole
                recording={snapshot.recording}
                appendTarget={appendTargetInfo}
                platform={env?.platform || 'darwin'}
                liveRecordingSupported={Boolean(env?.liveRecordingSupported)}
                needsAudioPermissions={Boolean(needsAudioPermissions)}
                micPermission={env?.permissions.micPermission || 'unknown'}
                screenPermission={Boolean(env?.permissions.screenPermission)}
                templates={snapshot.templates}
                groups={groups}
                bookmarks={
                  isRecording
                    ? snapshot.meetings.find((m) => m.id === snapshot.recording.meetingId)?.bookmarks ||
                      selected?.bookmarks ||
                      []
                    : []
                }
                busyAction={busyAction}
                title={newTitle}
                source={recSource}
                startMicMuted={startMicMuted}
                liveMode={liveMode}
                liveSpeedPreset={liveSpeedPreset}
                liveModeHint={(() => {
                  const pMap = {
                    fast: { fast: 30, native: 60, every: 2 },
                    balanced: { fast: 60, native: 120, every: 2 },
                    saver: { fast: 60, native: 180, every: 3 },
                    custom: {
                      fast: snapshot.config.liveChunkSecondsFast ?? 30,
                      native: snapshot.config.liveChunkSecondsNative ?? 60,
                      every: snapshot.config.liveSummaryEveryChunks ?? 2,
                    },
                  };
                  const spec = pMap[liveSpeedPreset] || pMap.fast;
                  return selectedEngine === 'local_whisper'
                    ? `ถอดเสียงสดด้วย Whisper ทุก ${spec.fast} วิ · สรุปรอบแรกทันทีและอัปเดตทุก ${spec.every} ช่วง`
                    : selectedEngine === 'gemini_api'
                      ? `ถอดเสียงและสรุปสดด้วย Gemini Flash ทุก ${spec.fast} วิ (รอบแรกทันที)`
                      : `ถอดเสียงและสรุปสดด้วย Antigravity Native (agy) ทุก ${spec.native} วิ`;
                })()}
                livePipeline={snapshot.livePipeline ?? null}
                activeMeeting={
                  isRecording
                    ? snapshot.selectedMeeting?.id === snapshot.recording.meetingId
                      ? snapshot.selectedMeeting
                      : snapshot.meetings.find((m) => m.id === snapshot.recording.meetingId) || null
                    : null
                }
                template={recTemplate}
                language={recLanguage}
                groupId={recGroupId}
                onTitleChange={setNewTitle}
                onRenameRecording={(nextTitle) => {
                  const activeId = snapshot.recording.meetingId || appendTargetInfo?.meetingId;
                  if (activeId) return handleRenameMeeting(activeId, nextTitle);
                }}
                onCancelAppend={() => {
                  setAppendTargetId(null);
                  setStageMode('meeting');
                }}
                onSourceChange={setRecSource}
                onStartMicMutedChange={setStartMicMuted}
                onLiveModeChange={setLiveMode}
                onLiveSpeedPresetChange={setLiveSpeedPreset}
                onSetLiveProcessing={(action) => void handleSetLiveProcessing(action)}
                onSetupAgy={(action) => void handleSetupAgy(action)}
                onToggleMicMuted={(muted) =>
                  void runRecordingControl(
                    { micMuted: muted, ...(muted ? { micLevel: 0, micDb: -90 } : {}) },
                    () => bridge.setMicMuted(muted)
                  )
                }
                onTemplateChange={setRecTemplate}
                onLanguageChange={setRecLanguage}
                onGroupChange={setRecGroupId}
                onStartRecording={() => void handleStartRecording()}
                onPauseRecording={() =>
                  void runRecordingControl({ state: 'paused' }, () => bridge.pauseRecording())
                }
                onResumeRecording={() =>
                  void runRecordingControl({ state: 'recording' }, () => bridge.resumeRecording())
                }
                onStopRecording={() => void handleStopRecording()}
                onUploadFile={(f) => void handleUploadFile(f)}
                onImportPath={(p) => void handleImportPath(p)}
                onAddBookmark={(tag, text) => void handleAddBookmark(tag, text)}
                onDeleteBookmark={(id) => void handleDeleteBookmark(id)}
                onRequestPermissions={() => void runAction('perm', () => bridge.permissions('request'))}
                onOpenSettingsPane={(pane) => void runAction('perm', () => bridge.permissions(pane))}
                formatTime={formatTime}
              />
            )}

            {/* Editorial Meeting Review Document */}
            {!isRecording && stageMode === 'meeting' && selected && (
              <div className="ms-canvas">
                <div className="ms-date-line">
                  <span>{formatDate(selected.createdAt)}</span>
                  <span>·</span>
                  <span className="ms-ts">{formatTime(selected.durationSec)}</span>
                  {selected.sessions.length > 1 && (
                    <>
                      <span>·</span>
                      <span className="ms-round-badge">{selected.sessions.length} รอบ</span>
                    </>
                  )}
                  <span>·</span>
                  <span>{formatSourceLabel(selected.source)}</span>

                  <span className="ms-date-line-spacer" />

                  {groups.length > 0 && (
                    <label className="ms-detail-group-pill" title="กลุ่มของการประชุมนี้">
                      <span
                        className={`ms-grp-dot color-${selectedGroup?.color || 'neutral'} ${
                          selectedGroup ? '' : 'muted'
                        }`}
                      />
                      <select
                        aria-label="กลุ่มของการประชุมนี้"
                        className="ms-inline-select"
                        disabled={Boolean(busyAction)}
                        value={selected.groupId || ''}
                        onChange={(e) =>
                          void handleMoveMeeting(
                            selected.id,
                            e.target.value ? e.target.value : null
                          )
                        }
                      >
                        <option value="">ยังไม่จัดกลุ่ม</option>
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <button
                    type="button"
                    className={`ms-detail-pin-btn ${selected.pinned ? 'active' : ''}`}
                    aria-pressed={Boolean(selected.pinned)}
                    aria-label={selected.pinned ? 'ถอนหมุดการประชุมนี้' : 'ปักหมุดการประชุมนี้'}
                    title={selected.pinned ? 'ถอนหมุด' : 'ปักหมุดไว้บนสุด'}
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleTogglePinMeeting(selected.id, !selected.pinned)}
                  >
                    <PinIcon size={12} filled={Boolean(selected.pinned)} />
                    <span>{selected.pinned ? 'ปักหมุดแล้ว' : 'ปักหมุด'}</span>
                  </button>
                </div>

                <EditableTitle
                  key={selected.id}
                  value={selected.title}
                  disabled={Boolean(busyAction)}
                  onSave={(nextTitle) => handleRenameMeeting(selected.id, nextTitle)}
                />

                {/* Unified Continuous Audio Player & Append Recording Strip */}
                <UnifiedAudioPlayer
                  meeting={selected}
                  projectPath={snapshot?.projectPath}
                  readAudio={bridge.readAudio}
                  playRequest={chunkPlayRequest}
                  onActiveChunkChange={setActiveAudioChunk}
                  onNotify={showToast}
                  onError={setErrorMsg}
                  formatTime={formatTime}
                  trailingSlot={
                    <button
                      type="button"
                      className="ms-btn sm ms-append-rec-btn"
                      disabled={Boolean(busyAction)}
                      onClick={() => handleOpenAppendRecording(selected)}
                    >
                      <MicIcon size={12} />
                      อัดเสียงเพิ่ม
                    </button>
                  }
                />

                {/* Minimalist Editorial Tabs */}
                <nav className="ms-tabs" role="tablist" aria-label="มุมมองประชุม">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'summary'}
                    className={`ms-tab ${detailTab === 'summary' ? 'active' : ''}`}
                    onClick={() => setDetailTab('summary')}
                  >
                    สรุปประชุม
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'transcript'}
                    className={`ms-tab ${detailTab === 'transcript' ? 'active' : ''}`}
                    onClick={() => setDetailTab('transcript')}
                  >
                    บทสนทนา
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'bookmarks'}
                    className={`ms-tab ${detailTab === 'bookmarks' ? 'active' : ''}`}
                    onClick={() => setDetailTab('bookmarks')}
                  >
                    โน้ต
                    <span className="ms-tab-num">{selected.bookmarks.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'audio'}
                    className={`ms-tab ${detailTab === 'audio' ? 'active' : ''}`}
                    onClick={() => setDetailTab('audio')}
                  >
                    ไฟล์เสียง
                    <span className="ms-tab-num">{selected.chunks.length}</span>
                  </button>
                </nav>

                {/* TAB 1: SUMMARY & PIPELINE */}
                {detailTab === 'summary' && (
                  <SummaryView
                    meeting={selected}
                    templates={snapshot?.templates || []}
                    transcriptionJob={snapshot?.transcriptionJob}
                    bgAgentJob={effectiveBgAgentJob}
                    livePipeline={snapshot?.livePipeline ?? null}
                    canAutoDispatchBackground={canAutoDispatchBackground}
                    agyCliReady={agyCliReady}
                    agySetupPending={awaitingAgySetup}
                    selectedEngine={selectedEngine}
                    summaryTemplate={summaryTemplate}
                    showReanalyze={showReanalyze}
                    excludeMicOnTranscribe={excludeMicOnTranscribe}
                    hasSystemAudioTrack={hasSystemAudioTrack}
                    busyAction={busyAction}
                    isTranscribing={Boolean(isTranscribing)}
                    generatedPrompt={generatedPrompt}
                    onSelectEngine={setSelectedEngine}
                    onSelectTemplate={setSummaryTemplate}
                    onToggleReanalyze={() => setShowReanalyze((v) => !v)}
                    onExcludeMicChange={setExcludeMicOnTranscribe}
                    onStartTranscription={(m, force) => void handleStartTranscription(m, force)}
                    onCancelTranscription={(m) => void handleCancelTranscription(m)}
                    onBuildPrompt={(m, action, label) => void handleBuildPrompt(m, action, label)}
                    onDismissError={() =>
                      void runAction('dismiss_error', () =>
                        bridge.updateMeta({
                          projectPath: snapshot?.projectPath,
                          meetingId: selected.id,
                          clearError: true,
                        })
                      )
                    }
                    onDismissBgJob={() => {
                      const targetId = effectiveBgAgentJob?.meetingId;
                      setBgAgentJob(null);
                      if (targetId && snapshot?.backgroundAgentJob && bridge.dismissBackgroundJob) {
                        void bridge
                          .dismissBackgroundJob({
                            projectPath: snapshot?.projectPath,
                            meetingId: targetId,
                          })
                          .then((next) => setSnapshot(next))
                          .catch(() => {
                            // ignore dismiss error
                          });
                      }
                    }}
                    onCancelBgJob={() => void handleCancelBgJob()}
                    onSetupAgy={(action) => void handleSetupAgy(action)}
                    onRetryInBackground={
                      failedCurrentDispatch && failedCurrentDispatch.meeting.id === selected.id
                        ? () => {
                            const pending = failedCurrentDispatch;
                            void dispatchPrompt(pending.prompt, pending.label, {
                              target: 'new',
                              meeting: pending.meeting,
                            });
                          }
                        : undefined
                    }
                    onJumpToTimestamp={handleJumpToTimestamp}
                    onCopyText={handleCopyText}
                    onExportPdf={(m, includeTx) => void handleExportPdf(m, includeTx)}
                    onOpenPdf={(m, mode) => void handleOpenPdf(m, mode)}
                    platform={env?.platform || 'darwin'}
                    formatDateTime={formatDateTime}
                    formatTime={formatTime}
                  />
                )}

                {/* TAB 2: TRANSCRIPT & SPEAKERS */}
                {detailTab === 'transcript' && (
                  <TranscriptView
                    meeting={selected}
                    busyAction={busyAction}
                    highlightedSegmentSec={highlightedSegmentSec}
                    transcriptQuery={transcriptQuery}
                    onTranscriptQueryChange={setTranscriptQuery}
                    onSaveSpeakers={(speakers) => handleSaveSpeakers(selected.id, speakers)}
                    onCopyText={handleCopyText}
                    onExportTranscriptPdf={
                      bridge.exportPdf ? (m) => void handleExportTranscriptPdf(m) : undefined
                    }
                    onOpenTranscriptPdf={
                      bridge.openPdf
                        ? (m, mode) => void handleOpenPdf(m, mode, 'transcript')
                        : undefined
                    }
                    platform={env?.platform || 'darwin'}
                    formatTime={formatTime}
                    formatDateTime={formatDateTime}
                    formatSourceLabel={formatSourceLabel}
                  />
                )}

                {/* TAB 3: BOOKMARKS / NOTES */}
                {detailTab === 'bookmarks' && (
                  <div className="ms-notes-canvas">
                    <div className="ms-note-composer">
                      <input
                        className="ms-note-input"
                        value={bmText}
                        onChange={(e) => setBmText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && bmText.trim()) {
                            void handleAddBookmark(bmTag, bmText);
                            setBmText('');
                          }
                        }}
                        placeholder="เพิ่มโน้ตหรือมติสำคัญ แล้วกด Enter..."
                      />
                      <div className="ms-note-toolbar">
                        <div className="ms-tag-row">
                          {['note', 'decision', 'action', 'requirement', 'question'].map((t) => (
                            <button
                              key={t}
                              type="button"
                              className={`ms-tag-pill ${bmTag === t ? 'active' : ''}`}
                              onClick={() => setBmTag(t)}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="ms-btn sm primary"
                          disabled={!bmText.trim() || Boolean(busyAction)}
                          onClick={() => {
                            void handleAddBookmark(bmTag, bmText);
                            setBmText('');
                          }}
                        >
                          บันทึก
                        </button>
                      </div>
                    </div>

                    {selected.bookmarks.length === 0 ? (
                      <div className="ms-quiet-empty">ยังไม่มีโน้ตที่ปักหมุดไว้</div>
                    ) : (
                      <div className="ms-timeline">
                        {selected.bookmarks.map((bm) => (
                          <div key={bm.id} className="ms-timeline-row">
                            <span className="ms-ts">{bm.timestamp}</span>
                            <div className="ms-timeline-body">
                              {isMultiRound && bm.sessionIndex && (
                                <span className="ms-round-badge sm" style={{ marginRight: 6 }}>
                                  รอบ {bm.sessionIndex}
                                </span>
                              )}
                              <span className="ms-tag-text">{bm.tag}</span>
                              {bm.text}
                            </div>
                            <button
                              type="button"
                              className="ms-icon-btn"
                              aria-label="ลบโน้ต"
                              onClick={() => void handleDeleteBookmark(bm.id)}
                            >
                              <TrashIcon size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 4: AUDIO & STORAGE */}
                {detailTab === 'audio' && (
                  <div style={{ marginTop: 14 }}>
                    <div className="ms-audio-toolbar">
                      <input
                        ref={audioTabFileRef}
                        type="file"
                        accept=".m4a,.mp3,.wav,.ogg,.webm,.flac,.aac"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadFile(file, selected.id);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        className="ms-btn sm primary"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleOpenAppendRecording(selected)}
                      >
                        <MicIcon size={12} />
                        อัดเสียงเพิ่ม
                      </button>
                      <button
                        type="button"
                        className="ms-btn sm"
                        disabled={Boolean(busyAction)}
                        onClick={() => audioTabFileRef.current?.click()}
                      >
                        <UploadIcon size={12} />
                        นำเข้าไฟล์เสียงเพิ่ม
                      </button>
                      <button
                        type="button"
                        className="ms-btn sm"
                        disabled={Boolean(busyAction)}
                        onClick={() => setShowAudioTabPath((v) => !v)}
                      >
                        <FolderIcon size={12} />
                        Path
                      </button>
                    </div>

                    {showAudioTabPath && (
                      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                        <input
                          aria-label="Path ไฟล์เสียงเพิ่มเติม"
                          className="ms-input mono"
                          value={audioTabPathDraft}
                          onChange={(e) => setAudioTabPathDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && audioTabPathDraft.trim()) {
                              void handleImportPath(audioTabPathDraft.trim(), selected.id);
                              setAudioTabPathDraft('');
                              setShowAudioTabPath(false);
                            }
                          }}
                          placeholder="/Users/.../part-2.m4a"
                        />
                        <button
                          type="button"
                          className="ms-btn sm primary"
                          disabled={!audioTabPathDraft.trim() || Boolean(busyAction)}
                          onClick={() => {
                            if (!audioTabPathDraft.trim()) return;
                            void handleImportPath(audioTabPathDraft.trim(), selected.id);
                            setAudioTabPathDraft('');
                            setShowAudioTabPath(false);
                          }}
                        >
                          นำเข้า
                        </button>
                      </div>
                    )}

                    {chunkGroups.length === 0 ? (
                      <div className="ms-quiet-empty">ไม่มีไฟล์เสียงแนบอยู่ (คงไฟล์ Markdown ไว้ครบถ้วน)</div>
                    ) : (
                      chunkGroups.map((group) => {
                        const sess = sessionMap.get(group.sessionIndex);
                        return (
                          <div key={`audio-round-${group.sessionIndex}`} className="ms-round-group">
                            <div className="ms-round-divider">
                              <span className="ms-round-divider-title">รอบที่ {group.sessionIndex}</span>
                              {sess?.recordedAt && <span>{formatDateTime(sess.recordedAt)}</span>}
                              {sess?.source && (
                                <>
                                  <span>·</span>
                                  <span>{formatSourceLabel(sess.source)}</span>
                                </>
                              )}
                              {sess && sess.durationSec > 0 && (
                                <>
                                  <span>·</span>
                                  <span className="ms-ts">{formatTime(sess.durationSec)}</span>
                                </>
                              )}
                            </div>

                            {group.chunks.map((c) => {
                              const playable = resolvePrimaryAudioFile(c);
                              const isUntranscribed = selected.untranscribedChunkIndices.includes(c.chunkIndex);
                              const isCurrentChunk = activeAudioChunk.chunkIndex === c.chunkIndex;
                              const isChunkPlaying = isCurrentChunk && activeAudioChunk.isPlaying;
                              const isChunkLoading = isCurrentChunk && activeAudioChunk.isLoading;
                              return (
                                <div key={c.chunkIndex} className="ms-audio-row">
                                  <div>
                                    <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
                                      <span>
                                        Chunk #{c.chunkIndex}{' '}
                                        <span className="ms-ts">
                                          ({formatTime(c.startSec)}–{formatTime(c.endSec)})
                                        </span>
                                      </span>
                                      {isUntranscribed && (
                                        <span className="ms-round-badge sm pending">รอถอดเสียง</span>
                                      )}
                                    </div>
                                    <div style={{ fontSize: 11.5, color: 'var(--ms-ink-3)' }}>
                                      {[c.mixFile, c.micFile, c.systemFile, c.importFile]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  </div>
                                  {playable && selected.hasAudioFiles && (
                                    <button
                                      type="button"
                                      className={`ms-btn sm ${isCurrentChunk ? 'primary' : ''}`}
                                      disabled={Boolean(busyAction)}
                                      onClick={() => handlePlayChunk(c.chunkIndex)}
                                    >
                                      {isChunkPlaying ? <PauseIcon size={11} /> : <PlayIcon size={11} />}
                                      {isChunkLoading
                                        ? 'กำลังโหลด...'
                                        : isChunkPlaying
                                          ? 'กำลังเล่น'
                                          : 'เล่น'}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })
                    )}

                    <div className="ms-section-block" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <span style={{ fontSize: 12, color: 'var(--ms-ink-3)' }}>
                        ขนาดไฟล์เสียง {formatBytes(selected.audioTotalBytes)} · กัน Git อัตโนมัติใน .gitignore
                      </span>
                      <div style={{ display: 'inline-flex', gap: 8 }}>
                        {confirmAction === 'audio' ? (
                          <>
                            <button
                              type="button"
                              className="ms-btn sm danger"
                              onClick={() =>
                                runAction('del-audio', () =>
                                  bridge.deleteAudio({
                                    projectPath: snapshot?.projectPath,
                                    meetingId: selected.id,
                                  })
                                ).then((ok) => {
                                  if (ok) {
                                    setChunkPlayRequest(null);
                                    setConfirmAction(null);
                                    showToast('ลบไฟล์เสียงดิบแล้ว');
                                  }
                                })
                              }
                            >
                              ยืนยันลบเสียง
                            </button>
                            <button type="button" className="ms-btn sm" onClick={() => setConfirmAction(null)}>
                              ยกเลิก
                            </button>
                          </>
                        ) : confirmAction === 'meeting' ? (
                          <>
                            <button
                              type="button"
                              className="ms-btn sm danger"
                              onClick={() =>
                                runAction('del-meeting', () =>
                                  bridge.deleteMeeting({
                                    projectPath: snapshot?.projectPath,
                                    meetingId: selected.id,
                                  })
                                ).then((ok) => {
                                  if (ok) {
                                    setChunkPlayRequest(null);
                                    setConfirmAction(null);
                                    showToast('ลบการประชุมแล้ว');
                                  }
                                })
                              }
                            >
                              ยืนยันลบทั้งหมด
                            </button>
                            <button type="button" className="ms-btn sm" onClick={() => setConfirmAction(null)}>
                              ยกเลิก
                            </button>
                          </>
                        ) : (
                          <>
                            {selected.hasAudioFiles && (
                              <button
                                type="button"
                                className="ms-btn sm danger-text"
                                onClick={() => setConfirmAction('audio')}
                              >
                                ลบเฉพาะไฟล์เสียง
                              </button>
                            )}
                            <button
                              type="button"
                              className="ms-btn sm danger-text"
                              onClick={() => setConfirmAction('meeting')}
                            >
                              ลบประชุมนี้
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      {showSettings && (
        <SettingsModal
          draft={cfgDraft}
          platform={env?.platform || 'darwin'}
          micPermission={env?.permissions.micPermission || 'unknown'}
          screenPermission={Boolean(env?.permissions.screenPermission)}
          detectedWhisperBinary={snapshot?.config.detectedWhisperBinary}
          detectedWhisperModel={snapshot?.config.detectedWhisperModel}
          detectedAgyCli={snapshot?.config.detectedAgyCli || snapshot?.environment.agyCliPath}
          pdfEngineName={snapshot?.config.pdfEngineName}
          detectedPdfBrowser={snapshot?.config.detectedPdfBrowser}
          keychainManaged={Boolean(snapshot?.runtime?.keychainManaged)}
          whisperDownload={snapshot?.runtime?.whisperDownload || null}
          busy={Boolean(busyAction)}
          onChange={setCfgDraft}
          onPermissions={(action) => void runAction('perm', () => bridge.permissions(action))}
          onSetupAgy={(action) => void handleSetupAgy(action)}
          onDownloadWhisperModel={
            bridge.downloadWhisperModel
              ? (action) =>
                  void runAction('whisper-dl', () =>
                    bridge.downloadWhisperModel!({
                      action,
                      projectPath: snapshot?.projectPath,
                      meetingId: selected?.id,
                    })
                  )
              : undefined
          }
          onPickLogo={() => void handlePickLogo()}
          onSave={() => {
            const isKeychain = Boolean(snapshot?.runtime?.keychainManaged);
            const rawKey = cfgDraft.geminiApiKey;
            const nextPatch = { ...cfgDraft };
            if (isKeychain && typeof rawKey === 'string' && !rawKey.includes('••••')) {
              postNativeDesktopMessage({ type: 'save_gemini_key', apiKey: rawKey.trim() });
              nextPatch.geminiApiKey = '••••';
            }
            void runAction('settings', () => bridge.updateConfig(nextPatch)).then((ok) => {
              if (ok) {
                setSelectedEngine(ok.config.defaultEngine);
                setRecSource(ok.config.defaultSource);
                setRecTemplate(ok.config.defaultTemplate);
                setRecLanguage(ok.config.defaultLanguage);
                if (ok.config.liveSpeedPreset) setLiveSpeedPreset(ok.config.liveSpeedPreset);
                setShowSettings(false);
                showToast('บันทึกการตั้งค่าแล้ว');
              }
            });
          }}
          onCancel={() => setShowSettings(false)}
        />
      )}

      {toast && (
        <div className="ms-toast" role="status">
          <CheckIcon size={13} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
