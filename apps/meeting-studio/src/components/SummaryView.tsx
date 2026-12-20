import { useEffect, useRef, useState } from 'react';
import {
  AlertIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  FilePdfIcon,
  FolderOpenIcon,
  RefreshIcon,
} from './Icons';
import { MarkdownView } from './MarkdownView';
import type {
  BackgroundJobLog,
  LivePipelineStatus,
  MeetingItem,
  MeetingSnapshot,
  TranscriptionJob,
} from '../schema/meeting-schema';

export interface BgAgentJobState {
  meetingId: string;
  label: string;
  title?: string;
  runner?: 'agy_cli' | 'conversation_service';
  progressMessage?: string | null;
  logs?: BackgroundJobLog[];
  baselineSummaryUpdatedAt: string | null;
  conversationId?: string;
  target?: 'current' | 'new';
  startedAt: number;
  status?: 'running' | 'stopped';
  needsAuth?: boolean;
  error?: string | null;
}

export interface SummaryViewProps {
  meeting: MeetingItem;
  templates: MeetingSnapshot['templates'];
  transcriptionJob: TranscriptionJob | null | undefined;
  bgAgentJob: BgAgentJobState | null;
  livePipeline?: LivePipelineStatus | null;
  canAutoDispatchBackground?: boolean;
  agyCliReady?: boolean;
  agySetupPending?: boolean;
  selectedEngine: string;
  summaryTemplate: string;
  showReanalyze: boolean;
  excludeMicOnTranscribe: boolean;
  hasSystemAudioTrack: boolean;
  busyAction: string | null;
  isTranscribing: boolean;
  generatedPrompt: string | null;
  onSelectEngine: (engine: string) => void;
  onSelectTemplate: (template: string) => void;
  onToggleReanalyze: () => void;
  onExcludeMicChange: (next: boolean) => void;
  onStartTranscription: (meeting: MeetingItem, forceRetranscribe: boolean) => void;
  onCancelTranscription?: (meeting: MeetingItem) => void;
  onBuildPrompt: (
    meeting: MeetingItem,
    action: 'summarize' | 'native_analyze',
    label: string
  ) => void;
  onDismissBgJob: () => void;
  onDismissError?: () => void;
  onCancelBgJob?: () => void;
  onRetryInBackground?: () => void;
  onSetupAgy?: (action: 'auto' | 'login' | 'check') => void;
  onJumpToTimestamp: (seconds: number) => void;
  onCopyText: (text: string, toastMessage: string) => void;
  onExportPdf?: (meeting: MeetingItem, includeTranscript: boolean) => void;
  onOpenPdf?: (meeting: MeetingItem, mode: 'open' | 'reveal') => void;
  platform?: string;
  formatDateTime: (iso?: string) => string;
  formatTime: (sec: number) => string;
}

const ENGINE_OPTIONS = [
  {
    id: 'antigravity_native',
    label: 'Antigravity Native',
    hint: 'วิเคราะห์ไฟล์เสียงและสร้างเอกสารสรุปจบในขั้นตอนเดียว',
  },
  {
    id: 'local_whisper',
    label: 'Offline Whisper',
    hint: 'ถอดเสียงออฟไลน์บนเครื่อง (ส่วนตัว 100%) แล้วสรุปในขั้นถัดไป',
  },
  {
    id: 'gemini_api',
    label: 'Gemini API',
    hint: 'ถอดเสียงผ่าน Gemini API แล้วสรุปในขั้นถัดไป',
  },
] as const;

function formatEngineLabel(engine?: string | null): string | null {
  if (!engine) return null;
  const found = ENGINE_OPTIONS.find((e) => e.id === engine);
  return found ? found.label : engine;
}

function getEngineHint(engine: string): string {
  return ENGINE_OPTIONS.find((e) => e.id === engine)?.hint || '';
}

function normalizePriorityTone(priority?: string): 'high' | 'normal' | null {
  if (!priority) return null;
  const p = priority.trim().toLowerCase();
  if (p === 'high' || p === 'urgent' || p === 'p0' || p === 'p1' || p === 'สูง') return 'high';
  return 'normal';
}

function formatLogTime(iso?: string): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(11, 19) || '--:--:--';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function SummaryView({
  meeting,
  templates,
  transcriptionJob,
  bgAgentJob,
  livePipeline = null,
  canAutoDispatchBackground = true,
  agyCliReady = false,
  agySetupPending = false,
  selectedEngine,
  summaryTemplate,
  showReanalyze,
  excludeMicOnTranscribe,
  hasSystemAudioTrack,
  busyAction,
  isTranscribing,
  generatedPrompt,
  onSelectEngine,
  onSelectTemplate,
  onToggleReanalyze,
  onExcludeMicChange,
  onStartTranscription,
  onCancelTranscription,
  onBuildPrompt,
  onDismissBgJob,
  onDismissError,
  onCancelBgJob,
  onRetryInBackground,
  onSetupAgy,
  onJumpToTimestamp,
  onCopyText,
  onExportPdf,
  onOpenPdf,
  platform = 'darwin',
  formatDateTime,
  formatTime,
}: SummaryViewProps) {
  const [copiedKey, setCopiedKey] = useState<'summary' | 'actions' | 'prompt' | 'bglog' | null>(null);
  const [checkedActions, setCheckedActions] = useState<Record<number, boolean>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [showBgLogs, setShowBgLogs] = useState(false);
  const [includeTranscriptInPdf, setIncludeTranscriptInPdf] = useState(false);
  const bgLogListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCheckedActions({});
    setCopiedKey(null);
    setAdvancedOpen(false);
    setShowBgLogs(false);
    setIncludeTranscriptInPdf(Boolean(meeting.pdfReportIncludesTranscript));
  }, [meeting.id, meeting.pdfReportIncludesTranscript]);

  useEffect(() => {
    setShowBgLogs(false);
  }, [bgAgentJob?.startedAt]);

  const bgLogs = bgAgentJob?.logs ?? [];

  useEffect(() => {
    if (!showBgLogs || !bgLogListRef.current) return;
    bgLogListRef.current.scrollTop = bgLogListRef.current.scrollHeight;
  }, [showBgLogs, bgLogs.length]);

  const handleCopy = (
    key: 'summary' | 'actions' | 'prompt' | 'bglog',
    text: string,
    toastMsg: string
  ) => {
    onCopyText(text, toastMsg);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const activeTemplateLabel =
    templates.find((t) => t.id === meeting.template)?.label.split(' (')[0] || meeting.template;
  const savedEngineLabel = formatEngineLabel(meeting.analysisEngine);
  const currentEngineLabel = formatEngineLabel(selectedEngine) || selectedEngine;
  const isBgForThisMeeting = Boolean(bgAgentJob && bgAgentJob.meetingId === meeting.id);
  const isBgRunningForThisMeeting = isBgForThisMeeting && bgAgentJob?.status !== 'stopped';
  const activeJob =
    transcriptionJob && transcriptionJob.meetingId === meeting.id ? transcriptionJob : null;
  const inlineError =
    activeJob?.status === 'error'
      ? activeJob.error || activeJob.message || 'เกิดข้อผิดพลาดระหว่างถอดเสียง'
      : meeting.lastError || null;

  const isOneStepNative = selectedEngine === 'antigravity_native';
  const needsTranscriptionFirst =
    !meeting.hasTranscript || meeting.hasPendingAudio || isOneStepNative;
  const showTemplateSelect =
    isOneStepNative || (meeting.hasTranscript && !meeting.hasPendingAudio);
  const actionUsesAntigravity =
    isOneStepNative || (meeting.hasTranscript && !meeting.hasPendingAudio);
  const showGlobalSidebarHint = canAutoDispatchBackground === false && actionUsesAntigravity;

  const primaryCtaLabel = (() => {
    if (needsTranscriptionFirst) {
      if (meeting.hasPendingAudio && meeting.hasTranscript) {
        return isOneStepNative
          ? 'วิเคราะห์รอบใหม่และอัปเดตสรุป'
          : `ถอดเสียงรอบใหม่ (${meeting.untranscribedChunkCount})`;
      }
      return isOneStepNative ? 'วิเคราะห์และสรุป' : 'ถอดเสียง';
    }
    return meeting.hasSummary ? 'อัปเดตสรุปประชุม' : 'สรุปประชุม';
  })();

  const primaryCtaDisabled = needsTranscriptionFirst
    ? Boolean(busyAction) || isTranscribing || isBgRunningForThisMeeting || !meeting.hasAudioFiles
    : Boolean(busyAction) || isBgRunningForThisMeeting;

  const handlePrimaryAction = () => {
    if (needsTranscriptionFirst) {
      onStartTranscription(meeting, false);
    } else {
      onBuildPrompt(
        meeting,
        'summarize',
        meeting.hasSummary ? 'อัปเดตสรุปประชุม' : 'สรุปประชุม'
      );
    }
  };

  const completedActionCount = meeting.actionItems.reduce(
    (acc, _, idx) => acc + (checkedActions[idx] ? 1 : 0),
    0
  );

  const actionItemsMarkdown = meeting.actionItems
    .map((item) => {
      const meta = [item.owner || 'TBD', item.dueDate, item.priority].filter(Boolean).join(' · ');
      return `- [ ] ${item.title}${meta ? ` (${meta})` : ''}`;
    })
    .join('\n');

  const progressInsideActionBar = meeting.hasSummary && (meeting.hasPendingAudio || showReanalyze);
  const progressInsideEmptyStage = !meeting.summaryMarkdown;
  const showStandaloneProgress =
    Boolean(activeJob && activeJob.status === 'running') &&
    !progressInsideActionBar &&
    !progressInsideEmptyStage;

  const bgLogsText = bgLogs
    .map(
      (entry) =>
        `[${formatLogTime(entry.ts)}] [${entry.level.toUpperCase()}] ${entry.message}${entry.detail ? ` — ${entry.detail}` : ''}`
    )
    .join('\n');

  const canToggleBgLogs = Boolean(
    isBgForThisMeeting && bgAgentJob && (bgLogs.length > 0 || bgAgentJob.runner === 'agy_cli')
  );

  const renderBgLogPanel = () => {
    if (!showBgLogs) return null;
    return (
      <div className="ms-bg-log-panel" aria-label="บันทึกความคืบหน้า Antigravity CLI">
        <div className="ms-bg-log-head">
          <span className="ms-bg-log-title">
            บันทึกความคืบหน้า ({bgLogs.length})
          </span>
          {bgLogs.length > 0 && (
            <button
              type="button"
              className="ms-link-btn"
              onClick={() => handleCopy('bglog', bgLogsText, 'คัดลอก Log แล้ว')}
            >
              {copiedKey === 'bglog' ? 'คัดลอกแล้ว' : 'คัดลอก Log'}
            </button>
          )}
        </div>
        <div ref={bgLogListRef} className="ms-bg-log-list">
          {bgLogs.length === 0 ? (
            <div className="ms-bg-log-empty">กำลังรอข้อมูลความคืบหน้าจาก agy CLI...</div>
          ) : (
            bgLogs.map((entry, idx) => (
              <div key={`${entry.ts}-${idx}`} className={`ms-bg-log-row level-${entry.level}`}>
                <span className="ms-bg-log-ts">{formatLogTime(entry.ts)}</span>
                <span className={`ms-bg-log-dot level-${entry.level}`} aria-hidden="true" />
                <span className="ms-bg-log-msg">
                  {entry.message}
                  {entry.detail && <span className="ms-bg-log-detail"> · {entry.detail}</span>}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    );
  };

  const renderAgySetupNotice = (centered = false) => (
    <div
      className={`ms-agy-setup-note ${centered ? 'centered' : ''}`}
      role="note"
    >
      <p className="ms-sidebar-hint" style={{ margin: 0 }}>
        {agySetupPending
          ? 'กำลังรอการติดตั้งและล็อกอิน agy CLI ใน Terminal — เมื่อเสร็จแล้วแอปจะตรวจจับอัตโนมัติ หรือกดตรวจสอบสถานะด้านล่าง'
          : 'ติดตั้ง agy CLI ครั้งเดียวเพื่อสั่งวิเคราะห์และสรุปจากหน้านี้ได้ทันทีโดยไม่ต้องเปิดแชท (หรือกดปุ่มหลักเพื่อคัดลอก Prompt สำรอง)'}
      </p>
      {onSetupAgy && (
        <div className="ms-agy-setup-actions">
          <button
            type="button"
            className="ms-btn sm primary"
            disabled={busyAction === 'setup_agy'}
            onClick={() => onSetupAgy(agyCliReady ? 'login' : 'auto')}
          >
            {busyAction === 'setup_agy'
              ? 'กำลังเปิด Terminal...'
              : agyCliReady
                ? 'ล็อกอิน agy'
                : 'ติดตั้ง & ล็อกอิน agy'}
          </button>
          <button
            type="button"
            className="ms-btn sm"
            disabled={busyAction === 'setup_agy'}
            onClick={() => onSetupAgy('check')}
          >
            ตรวจสอบสถานะ
          </button>
        </div>
      )}
    </div>
  );

  const renderProgress = (standalone = false) => {
    if (!activeJob || (isBgForThisMeeting && activeJob.status === 'ready_for_agent')) {
      return null;
    }
    const isRunningJob = activeJob.status === 'running';
    const isCancelling = busyAction === 'cancel_transcribe';
    return (
      <div
        className={`ms-progress ${standalone ? 'ms-progress-standalone' : ''}`}
        role="status"
        aria-label="สถานะการถอดเสียง"
      >
        <div className="ms-progress-head">
          <span className="ms-progress-label">{activeJob.message}</span>
          <span className="ms-progress-head-right">
            <span className="ms-ts">{activeJob.percent}%</span>
            {isRunningJob && onCancelTranscription && (
              <button
                type="button"
                className="ms-link-btn ms-cancel-link-btn"
                disabled={isCancelling}
                onClick={() => onCancelTranscription(meeting)}
              >
                {isCancelling ? 'กำลังยกเลิก...' : 'ยกเลิก'}
              </button>
            )}
          </span>
        </div>
        <div className="ms-progress-track">
          <div className="ms-progress-fill" style={{ width: `${activeJob.percent}%` }} />
        </div>
      </div>
    );
  };

  const renderAdvancedPanel = (includeForceRetranscribe: boolean) => (
    <div className="ms-advanced-panel">
      <div className="ms-advanced-field">
        <span className="ms-advanced-label">โหมดประมวลผล</span>
        <div className="ms-segmented" role="radiogroup" aria-label="โหมดถอดเสียง">
          {ENGINE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={selectedEngine === opt.id}
              className={`ms-seg-btn ${selectedEngine === opt.id ? 'active' : ''}`}
              onClick={() => onSelectEngine(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="ms-advanced-hint">{getEngineHint(selectedEngine)}</p>
      </div>

      {(hasSystemAudioTrack || includeForceRetranscribe) && (
        <div className="ms-action-bar-footer">
          {hasSystemAudioTrack ? (
            <label className="ms-inline-check">
              <input
                type="checkbox"
                checked={excludeMicOnTranscribe}
                onChange={(e) => onExcludeMicChange(e.target.checked)}
              />
              <span>ไม่รวมเสียงไมค์ (ใช้เฉพาะเสียงระบบ)</span>
            </label>
          ) : (
            <span />
          )}
          {includeForceRetranscribe && meeting.hasTranscript && meeting.hasAudioFiles && (
            <button
              type="button"
              className="ms-link-btn"
              disabled={Boolean(busyAction) || isTranscribing}
              onClick={() => onStartTranscription(meeting, true)}
            >
              ถอดเสียงใหม่ทั้งหมดทุกรอบ
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="ms-summary-root">
      {/* Inline error notice when transcription or analysis failed */}
      {inlineError && (
        <div className="ms-summary-error" role="alert">
          <AlertIcon size={14} />
          <span className="ms-summary-error-text">{inlineError}</span>
          {onDismissError && (
            <button
              type="button"
              className="ms-link-btn ms-summary-error-dismiss"
              disabled={busyAction === 'dismiss_error'}
              onClick={onDismissError}
            >
              ซ่อน
            </button>
          )}
        </div>
      )}

      {/* Stale-summary nudge when new transcript was appended after previous summary */}
      {meeting.hasSummary && !meeting.hasPendingAudio && meeting.summaryStale && (
        <div className="ms-stale-notice" role="status">
          <span className="ms-stale-notice-copy">
            <span className="ms-status-dot warn" aria-hidden="true" />
            <span>มีบทสนทนารอบใหม่เพิ่มเข้ามา — อัปเดตสรุปประชุมเพื่อให้ครอบคลุมทุกรอบ</span>
          </span>
          <button
            type="button"
            className="ms-btn sm primary"
            disabled={Boolean(busyAction) || isBgRunningForThisMeeting}
            onClick={() => onBuildPrompt(meeting, 'summarize', 'อัปเดตสรุปประชุม')}
          >
            อัปเดตสรุปประชุม
          </button>
        </div>
      )}

      {/* Summary Meta & Quick Utility Bar (visible when summary exists) */}
      {meeting.hasSummary && (
        <div className="ms-summary-bar" aria-label="เครื่องมือเอกสารสรุป">
          <div className="ms-summary-meta">
            <span className="ms-summary-meta-pill">{activeTemplateLabel}</span>
            {savedEngineLabel && <span className="ms-summary-meta-item">{savedEngineLabel}</span>}
            {meeting.summaryUpdatedAt && (
              <span className="ms-summary-meta-item">
                อัปเดต {formatDateTime(meeting.summaryUpdatedAt)}
              </span>
            )}
          </div>

          <div className="ms-summary-tools">
            {meeting.summaryMarkdown && (
              <button
                type="button"
                className="ms-btn sm"
                onClick={() =>
                  handleCopy('summary', meeting.summaryMarkdown || '', 'คัดลอกสรุปประชุมแล้ว')
                }
              >
                {copiedKey === 'summary' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                {copiedKey === 'summary' ? 'คัดลอกแล้ว' : 'คัดลอก'}
              </button>
            )}
            <button
              type="button"
              className={`ms-btn sm ${showReanalyze ? 'active-subtle' : ''}`}
              aria-expanded={showReanalyze}
              onClick={onToggleReanalyze}
            >
              <RefreshIcon size={12} />
              {showReanalyze ? 'ซ่อนตัวเลือกวิเคราะห์' : 'วิเคราะห์ / สรุปใหม่'}
            </button>
          </div>
        </div>
      )}

      {/* PDF Report Export & Quick Open Bar */}
      {meeting.hasSummary && onExportPdf && (() => {
        const currentPdfModeIncludesTx = Boolean(meeting.pdfReportIncludesTranscript);
        const modeMismatch = Boolean(
          meeting.hasPdfReport && includeTranscriptInPdf !== currentPdfModeIncludesTx
        );
        const needsPdfUpdate = !meeting.hasPdfReport || Boolean(meeting.pdfReportStale) || modeMismatch;
        const staleBadge =
          meeting.hasPdfReport && meeting.pdfReportStale
            ? meeting.pdfReportStaleReason === 'speakers'
              ? 'ชื่อผู้พูดอัปเดตใหม่'
              : 'สรุปอัปเดตใหม่'
            : modeMismatch
              ? 'สลับโหมดแล้ว — กดอัปเดต'
              : null;

        return (
          <div className="ms-pdf-bar" aria-label="รายงาน PDF การประชุม">
            <div className="ms-pdf-bar-row">
              <div className="ms-pdf-bar-info">
                <FilePdfIcon size={14} />
                <span className="ms-pdf-bar-title">
                  {meeting.hasPdfReport ? 'รายงาน PDF (report.pdf)' : 'รายงาน PDF'}
                </span>
                {staleBadge && <span className="ms-pdf-badge warn">{staleBadge}</span>}
                {meeting.hasPdfReport && !staleBadge && meeting.pdfReportUpdatedAt && (
                  <span className="ms-summary-meta-item">
                    {formatDateTime(meeting.pdfReportUpdatedAt)}
                    {' · '}
                    {currentPdfModeIncludesTx ? 'สรุป + บทสนทนา' : 'เฉพาะสรุป'}
                  </span>
                )}
                {!meeting.hasPdfReport && !meeting.pdfReportError && (
                  <span className="ms-summary-meta-item">พร้อมสร้างเอกสาร A4</span>
                )}
              </div>

              <div className="ms-pdf-bar-actions">
                <div
                  className="ms-segmented ms-pdf-mode-seg"
                  role="radiogroup"
                  aria-label="ขอบเขตเนื้อหารายงาน PDF"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!includeTranscriptInPdf}
                    className={`ms-seg-btn ${!includeTranscriptInPdf ? 'active' : ''}`}
                    disabled={busyAction === 'export_pdf'}
                    onClick={() => setIncludeTranscriptInPdf(false)}
                  >
                    เฉพาะสรุป
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={includeTranscriptInPdf}
                    className={`ms-seg-btn ${includeTranscriptInPdf ? 'active' : ''}`}
                    disabled={!meeting.hasTranscript || busyAction === 'export_pdf'}
                    title={!meeting.hasTranscript ? 'ต้องมีบทสนทนาก่อนจึงจะแนบได้' : undefined}
                    onClick={() => setIncludeTranscriptInPdf(true)}
                  >
                    สรุป + บทสนทนา
                  </button>
                </div>

                <button
                  type="button"
                  className={`ms-btn sm ${needsPdfUpdate ? 'primary' : ''}`}
                  disabled={Boolean(busyAction)}
                  onClick={() => onExportPdf(meeting, includeTranscriptInPdf)}
                >
                  <FilePdfIcon size={12} />
                  {busyAction === 'export_pdf'
                    ? 'กำลังสร้าง PDF...'
                    : meeting.hasPdfReport
                      ? 'อัปเดต PDF'
                      : 'ส่งออก PDF'}
                </button>

                {meeting.hasPdfReport && onOpenPdf && (
                  <>
                    <button
                      type="button"
                      className="ms-btn sm"
                      disabled={Boolean(busyAction)}
                      onClick={() => onOpenPdf(meeting, 'open')}
                    >
                      <ArrowUpRightIcon size={12} />
                      เปิด PDF
                    </button>
                    <button
                      type="button"
                      className="ms-btn sm"
                      disabled={Boolean(busyAction)}
                      onClick={() => onOpenPdf(meeting, 'reveal')}
                    >
                      <FolderOpenIcon size={12} />
                      {platform === 'win32'
                        ? 'แสดงใน Explorer'
                        : platform === 'darwin'
                          ? 'แสดงใน Finder'
                          : 'แสดงในโฟลเดอร์'}
                    </button>
                  </>
                )}
              </div>
            </div>

            {meeting.pdfReportError && (
              <div className="ms-pdf-bar-error" role="alert">
                <AlertIcon size={12} />
                <span>{meeting.pdfReportError}</span>
              </div>
            )}
          </div>
        );
      })()}

      {/* LIVE FINALIZING / LIVE DRAFT BANNER */}
      {livePipeline &&
        livePipeline.meetingId === meeting.id &&
        livePipeline.status === 'finalizing' &&
        !isBgRunningForThisMeeting && (
          <div className="ms-live-draft-banner finalizing" role="status" aria-live="polite">
            <span className="ms-status-dot live" aria-hidden="true" />
            <span>
              {livePipeline.progressMessage ||
                'กำลังเก็บตกช่วงเสียงสุดท้ายและเรียบเรียงสรุปฉบับสมบูรณ์...'}
            </span>
          </div>
        )}

      {meeting.hasSummary &&
        meeting.summaryStage === 'live_draft' &&
        !isBgRunningForThisMeeting &&
        livePipeline?.status !== 'finalizing' && (
          <div className="ms-live-draft-banner" role="status">
            <div className="ms-live-draft-copy">
              <span className="ms-live-badge">LIVE DRAFT</span>
              <span>
                สรุปนี้เป็นฉบับร่างที่อัปเดตสดระหว่างอัด — สามารถเรียบเรียงเป็น MOM ฉบับสมบูรณ์และสร้าง PDF ได้ทันที
              </span>
            </div>
            <button
              type="button"
              className="ms-btn sm primary"
              disabled={Boolean(busyAction)}
              onClick={() =>
                onBuildPrompt(
                  meeting,
                  meeting.hasTranscript ? 'summarize' : 'native_analyze',
                  'เรียบเรียงสรุปฉบับสมบูรณ์ (Final Polish)'
                )
              }
            >
              เรียบเรียงฉบับสมบูรณ์ &amp; สร้าง PDF
            </button>
          </div>
        )}

      {/* COMPACT BAR: Only when summary already exists AND (pending new audio OR user opened re-analyze) */}
      {meeting.hasSummary && (meeting.hasPendingAudio || showReanalyze) && (
        <section className="ms-action-bar" aria-label="ตั้งค่าการถอดเสียงและสรุปประชุม">
          {meeting.hasPendingAudio && meeting.hasTranscript && (
            <div className="ms-action-bar-hint">
              <span className="ms-status-dot warn" aria-hidden="true" />
              <span>
                มีเสียงบันทึกรอบใหม่ที่ยังไม่ได้ถอดเสียง ({meeting.untranscribedChunkCount} ไฟล์) —
                จะถอดเฉพาะรอบใหม่มาต่อท้ายบทสนทนาเดิม
              </span>
            </div>
          )}

          {/* Re-analyze opens expanded immediately; pending-audio alone stays 1-click with optional toggle */}
          {showReanalyze ? (
            <>
              {renderAdvancedPanel(true)}
              <div className="ms-action-bar-submit">
                {showTemplateSelect ? (
                  <select
                    aria-label="Template สรุปประชุม"
                    className="ms-select ms-template-select"
                    value={summaryTemplate}
                    onChange={(e) => onSelectTemplate(e.target.value)}
                  >
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label.split(' (')[0]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="ms-action-bar-engine-note">
                    ใช้ {currentEngineLabel}
                  </span>
                )}
                <button
                  type="button"
                  className="ms-btn primary"
                  disabled={primaryCtaDisabled}
                  onClick={handlePrimaryAction}
                >
                  {primaryCtaLabel}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="ms-action-bar-submit">
                <button
                  type="button"
                  className="ms-advanced-trigger"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((v) => !v)}
                >
                  <span>{currentEngineLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>ตั้งค่าเพิ่มเติม</span>
                  <ChevronDownIcon
                    size={13}
                    className={`ms-advanced-caret ${advancedOpen ? 'open' : ''}`}
                  />
                </button>
                <div className="ms-action-bar-controls">
                  {showTemplateSelect && (
                    <select
                      aria-label="Template สรุปประชุม"
                      className="ms-select ms-template-select"
                      value={summaryTemplate}
                      onChange={(e) => onSelectTemplate(e.target.value)}
                    >
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label.split(' (')[0]}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="ms-btn primary"
                    disabled={primaryCtaDisabled}
                    onClick={handlePrimaryAction}
                  >
                    {primaryCtaLabel}
                  </button>
                </div>
              </div>
              {advancedOpen && renderAdvancedPanel(false)}
            </>
          )}

          {showGlobalSidebarHint && renderAgySetupNotice(false)}

          {renderProgress()}
        </section>
      )}

      {/* Standalone running transcription progress (remains visible even when re-analyze panel is collapsed) */}
      {showStandaloneProgress && renderProgress(true)}

      {/* Background Agent Status */}
      {isBgForThisMeeting && bgAgentJob && (
        bgAgentJob.status === 'stopped' ? (
          <div
            className="ms-summary-error ms-bg-agent-stopped"
            role="alert"
            aria-label="สถานะ Background Agent"
          >
            <div className="ms-bg-agent-stopped-row">
              <AlertIcon size={14} />
              <span className="ms-bg-agent-stopped-text">
                {bgAgentJob.error ||
                  `แชท Background${bgAgentJob.title ? ` "${bgAgentJob.title}"` : ''} หยุดทำงานโดยยังไม่ได้บันทึกสรุป — ลองเปิดดูแชทในแถบซ้ายหรือกดลองใหม่`}
              </span>
              <span className="ms-bg-agent-stopped-actions">
                {canToggleBgLogs && (
                  <button
                    type="button"
                    className="ms-link-btn"
                    aria-expanded={showBgLogs}
                    onClick={() => setShowBgLogs((v) => !v)}
                  >
                    {showBgLogs ? 'ซ่อน Log' : `ดู Log${bgLogs.length > 0 ? ` (${bgLogs.length})` : ''}`}
                  </button>
                )}
                {bgAgentJob.needsAuth && onSetupAgy && (
                  <button
                    type="button"
                    className="ms-btn sm primary"
                    disabled={busyAction === 'setup_agy'}
                    onClick={() => onSetupAgy('login')}
                  >
                    ล็อกอิน agy
                  </button>
                )}
                <button type="button" className="ms-link-btn" onClick={onDismissBgJob}>
                  ซ่อน
                </button>
              </span>
            </div>
            {renderBgLogPanel()}
          </div>
        ) : (
          <div
            className="ms-progress ms-bg-agent-status"
            role="status"
            aria-label="สถานะ Background Agent"
          >
            <div className="ms-progress-head">
              <span className="ms-bg-agent-copy">
                <span className="ms-status-dot live" aria-hidden="true" />
                <span>
                  {bgAgentJob.runner === 'agy_cli'
                    ? bgAgentJob.progressMessage ||
                      'กำลังวิเคราะห์และสรุปผ่าน agy CLI — หน้าจอจะอัปเดตอัตโนมัติเมื่อเสร็จ'
                    : bgAgentJob.target === 'current'
                      ? 'กำลังวิเคราะห์และสรุปในแชทปัจจุบัน — หน้าจอจะอัปเดตอัตโนมัติเมื่อเสร็จ'
                      : bgAgentJob.title
                        ? `กำลังวิเคราะห์และสรุปในแชท "${bgAgentJob.title}" — หน้าจอจะอัปเดตอัตโนมัติเมื่อเสร็จ`
                        : 'กำลังวิเคราะห์และสรุปใน Background — หน้าจอจะอัปเดตอัตโนมัติเมื่อเสร็จ'}
                </span>
              </span>
              <span className="ms-bg-agent-head-actions">
                {canToggleBgLogs && (
                  <button
                    type="button"
                    className="ms-link-btn"
                    aria-expanded={showBgLogs}
                    onClick={() => setShowBgLogs((v) => !v)}
                  >
                    {showBgLogs ? 'ซ่อน Log' : `ดู Log${bgLogs.length > 0 ? ` (${bgLogs.length})` : ''}`}
                  </button>
                )}
                <button
                  type="button"
                  className="ms-link-btn ms-cancel-link-btn"
                  disabled={busyAction === 'cancel_bg_job'}
                  onClick={onCancelBgJob || onDismissBgJob}
                >
                  {busyAction === 'cancel_bg_job' ? 'กำลังยกเลิก...' : 'ยกเลิก'}
                </button>
              </span>
            </div>
            <div className="ms-progress-track">
              <div className="ms-progress-fill indeterminate" />
            </div>
            {renderBgLogPanel()}
          </div>
        )
      )}

      {/* Editorial Summary Document OR Unified Granola-style 1-Click Empty Stage */}
      {meeting.summaryMarkdown ? (
        <article className="ms-editorial">
          <MarkdownView
            content={meeting.summaryMarkdown}
            suppressTitleMatch={meeting.title}
            onTimestampClick={(sec) => onJumpToTimestamp(sec)}
          />
        </article>
      ) : (
        <section className="ms-empty-stage" aria-label="เริ่มต้นสร้างสรุปประชุม">
          <div className="ms-empty-eyebrow">
            <span
              className={`ms-status-dot ${
                meeting.hasTranscript ? 'done' : meeting.hasAudioFiles ? 'ready' : ''
              }`}
              aria-hidden="true"
            />
            <span>
              {meeting.hasTranscript
                ? 'ถอดเสียงเสร็จแล้ว · พร้อมสรุปประชุม'
                : meeting.hasAudioFiles
                  ? isOneStepNative
                    ? `พร้อมวิเคราะห์และสรุป · ${formatTime(meeting.durationSec)}`
                    : `พร้อมถอดเสียง · ${formatTime(meeting.durationSec)}`
                  : 'ยังไม่มีไฟล์เสียงในประชุมนี้'}
            </span>
          </div>

          <h3 className="ms-empty-headline">
            {meeting.hasTranscript
              ? 'สร้างเอกสารสรุปจากการประชุมนี้'
              : !meeting.hasAudioFiles
                ? 'อัดเสียงหรือนำเข้าไฟล์เสียงก่อนเริ่มสรุป'
                : isOneStepNative
                  ? 'วิเคราะห์เสียงและสรุปประชุมในขั้นตอนเดียว'
                  : 'ถอดเสียงเพื่อเริ่มสร้างสรุปประชุม'}
          </h3>

          <div className="ms-empty-action-row">
            {showTemplateSelect && (
              <select
                aria-label="Template สรุปประชุม"
                className="ms-select ms-template-select"
                value={summaryTemplate}
                onChange={(e) => onSelectTemplate(e.target.value)}
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label.split(' (')[0]}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              className="ms-btn primary lg"
              disabled={primaryCtaDisabled}
              onClick={handlePrimaryAction}
            >
              {primaryCtaLabel}
            </button>
          </div>

          {showGlobalSidebarHint && renderAgySetupNotice(true)}

          <div className="ms-empty-footer">
            <button
              type="button"
              className="ms-advanced-trigger"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              <span>{currentEngineLabel}</span>
              <span aria-hidden="true">·</span>
              <span>ตั้งค่าเพิ่มเติม</span>
              <ChevronDownIcon
                size={13}
                className={`ms-advanced-caret ${advancedOpen ? 'open' : ''}`}
              />
            </button>
          </div>

          {advancedOpen && renderAdvancedPanel(false)}
          {renderProgress()}
        </section>
      )}

      {/* Action Items (Structured, Checkable for Review, Copyable) */}
      {meeting.actionItems.length > 0 && (
        <section className="ms-section-block" aria-label="Action Items">
          <div className="ms-section-head">
            <div className="ms-section-head-left">
              <h3 className="ms-section-title">Action Items</h3>
              <span className="ms-section-count">
                {completedActionCount > 0
                  ? `${completedActionCount}/${meeting.actionItems.length}`
                  : `${meeting.actionItems.length} รายการ`}
              </span>
            </div>
            <button
              type="button"
              className="ms-btn sm"
              onClick={() => handleCopy('actions', actionItemsMarkdown, 'คัดลอก Action Items แล้ว')}
            >
              {copiedKey === 'actions' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
              {copiedKey === 'actions' ? 'คัดลอกแล้ว' : 'คัดลอกรายการ'}
            </button>
          </div>

          <ul className="ms-action-list">
            {meeting.actionItems.map((item, idx) => {
              const checked = Boolean(checkedActions[idx]);
              const priorityTone = normalizePriorityTone(item.priority);
              return (
                <li
                  key={`${item.title}-${idx}`}
                  className={`ms-action-item-row ${checked ? 'checked' : ''}`}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    aria-label={`ทำเครื่องหมาย "${item.title}"`}
                    className={`ms-action-checkbox ${checked ? 'checked' : ''}`}
                    onClick={() =>
                      setCheckedActions((prev) => ({ ...prev, [idx]: !prev[idx] }))
                    }
                  >
                    {checked && <CheckIcon size={10} />}
                  </button>

                  <div className="ms-action-item-main">
                    <span className="ms-action-item-title">{item.title}</span>
                    <div className="ms-action-item-meta">
                      {priorityTone && (
                        <span className={`ms-priority-pill ${priorityTone}`}>
                          {item.priority}
                        </span>
                      )}
                      <span className="ms-action-owner">{item.owner || 'TBD'}</span>
                      {item.dueDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="ms-ts">{item.dueDate}</span>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {generatedPrompt && (
        <div className="ms-prompt-preview">
          <div className="ms-prompt-preview-head">
            <span className="ms-prompt-preview-title">Prompt สำหรับ Agent</span>
            <div className="ms-prompt-preview-actions">
              {onRetryInBackground && (
                <button
                  type="button"
                  className="ms-btn sm primary"
                  disabled={Boolean(busyAction)}
                  onClick={onRetryInBackground}
                >
                  ลองส่งเข้าแชทใหม่ (Background)
                </button>
              )}
              <button
                type="button"
                className="ms-btn sm"
                onClick={() => handleCopy('prompt', generatedPrompt, 'คัดลอกแล้ว')}
              >
                {copiedKey === 'prompt' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                {copiedKey === 'prompt' ? 'คัดลอกแล้ว' : 'คัดลอก'}
              </button>
            </div>
          </div>
          <pre className="ms-prompt-pre">{generatedPrompt}</pre>
        </div>
      )}
    </div>
  );
}
