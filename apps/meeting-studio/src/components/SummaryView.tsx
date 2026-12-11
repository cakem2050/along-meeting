import { useEffect, useState } from 'react';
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
  MeetingItem,
  MeetingSnapshot,
  TranscriptionJob,
} from '../schema/meeting-schema';

export interface BgAgentJobState {
  meetingId: string;
  label: string;
  title?: string;
  baselineSummaryUpdatedAt: string | null;
  conversationId?: string;
  target?: 'current' | 'new';
  startedAt: number;
  status?: 'running' | 'stopped';
  error?: string | null;
}

export interface SummaryViewProps {
  meeting: MeetingItem;
  templates: MeetingSnapshot['templates'];
  transcriptionJob: TranscriptionJob | null | undefined;
  bgAgentJob: BgAgentJobState | null;
  canAutoDispatchBackground?: boolean;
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
  onJumpToTimestamp: (seconds: number) => void;
  onCopyText: (text: string, toastMessage: string) => void;
  onExportPdf?: (meeting: MeetingItem, includeTranscript: boolean) => void;
  onOpenPdf?: (meeting: MeetingItem, mode: 'open' | 'reveal') => void;
  formatDateTime: (iso?: string) => string;
  formatTime: (sec: number) => string;
}

const ENGINE_OPTIONS = [
  {
    id: 'local_whisper',
    label: 'Offline Whisper',
    hint: 'ถอดเสียงออฟไลน์บนเครื่อง (ส่วนตัว 100%) แล้วสรุปในขั้นถัดไป',
  },
  {
    id: 'antigravity_native',
    label: 'Antigravity Native',
    hint: 'วิเคราะห์ไฟล์เสียงและสร้างเอกสารสรุปจบในขั้นตอนเดียว',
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

export function SummaryView({
  meeting,
  templates,
  transcriptionJob,
  bgAgentJob,
  canAutoDispatchBackground = true,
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
  onJumpToTimestamp,
  onCopyText,
  onExportPdf,
  onOpenPdf,
  formatDateTime,
  formatTime,
}: SummaryViewProps) {
  const [copiedKey, setCopiedKey] = useState<'summary' | 'actions' | 'prompt' | null>(null);
  const [checkedActions, setCheckedActions] = useState<Record<number, boolean>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [includeTranscriptInPdf, setIncludeTranscriptInPdf] = useState(false);

  useEffect(() => {
    setCheckedActions({});
    setCopiedKey(null);
    setAdvancedOpen(false);
    setIncludeTranscriptInPdf(Boolean(meeting.pdfReportIncludesTranscript));
  }, [meeting.id, meeting.pdfReportIncludesTranscript]);

  const handleCopy = (key: 'summary' | 'actions' | 'prompt', text: string, toastMsg: string) => {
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
      {meeting.hasSummary && onExportPdf && (
        <div className="ms-pdf-bar" aria-label="รายงาน PDF การประชุม">
          <div className="ms-pdf-bar-info">
            <FilePdfIcon size={14} />
            <span className="ms-pdf-bar-title">
              {meeting.hasPdfReport ? 'รายงาน PDF (report.pdf)' : 'รายงาน PDF'}
            </span>
            {meeting.hasPdfReport && meeting.pdfReportStale && (
              <span className="ms-pdf-badge warn">สรุปอัปเดตใหม่</span>
            )}
            {meeting.hasPdfReport && !meeting.pdfReportStale && meeting.pdfReportUpdatedAt && (
              <span className="ms-summary-meta-item">
                {formatDateTime(meeting.pdfReportUpdatedAt)}
                {meeting.pdfReportIncludesTranscript ? ' · แนบ Transcript' : ''}
              </span>
            )}
            {!meeting.hasPdfReport && !meeting.pdfReportError && (
              <span className="ms-summary-meta-item">พร้อมสร้างเอกสาร A4</span>
            )}
          </div>

          <div className="ms-pdf-bar-actions">
            {meeting.hasTranscript && (
              <label className="ms-inline-check ms-pdf-check">
                <input
                  type="checkbox"
                  checked={includeTranscriptInPdf}
                  disabled={busyAction === 'export_pdf'}
                  onChange={(e) => setIncludeTranscriptInPdf(e.target.checked)}
                />
                <span>แนบ Transcript</span>
              </label>
            )}

            <button
              type="button"
              className={`ms-btn sm ${!meeting.hasPdfReport || meeting.pdfReportStale ? 'primary' : ''}`}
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
                  แสดงใน Finder
                </button>
              </>
            )}
          </div>

          {meeting.pdfReportError && (
            <div className="ms-pdf-bar-error" role="alert">
              <AlertIcon size={12} />
              <span>{meeting.pdfReportError}</span>
            </div>
          )}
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

          {showGlobalSidebarHint && (
            <p className="ms-sidebar-hint" role="note">
              เปิดจากแถบซ้ายยังไม่รองรับสั่ง Antigravity อัตโนมัติ — กดปุ่มเพื่อคัดลอก Prompt
              ไปวางในแชท หรือเปิดผ่าน Side Pane (+) ในหน้าแชทเพื่อส่งเข้าแชทปัจจุบันอัตโนมัติ
            </p>
          )}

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
            <AlertIcon size={14} />
            <span className="ms-bg-agent-stopped-text">
              {bgAgentJob.error ||
                `แชท Background${bgAgentJob.title ? ` "${bgAgentJob.title}"` : ''} หยุดทำงานโดยยังไม่ได้บันทึกสรุป — ลองเปิดดูแชทในแถบซ้ายหรือกดลองใหม่`}
            </span>
            <button type="button" className="ms-link-btn" onClick={onDismissBgJob}>
              ซ่อน
            </button>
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
                  {bgAgentJob.target === 'current'
                    ? 'กำลังวิเคราะห์และสรุปในแชทปัจจุบัน — หน้าจอจะอัปเดตอัตโนมัติเมื่อเสร็จ'
                    : bgAgentJob.title
                      ? `กำลังวิเคราะห์และสรุปในแชท "${bgAgentJob.title}" — หน้าจอจะอัปเดตอัตโนมัติเมื่อเสร็จ`
                      : 'กำลังวิเคราะห์และสรุปใน Background — หน้าจอจะอัปเดตอัตโนมัติเมื่อเสร็จ'}
                </span>
              </span>
              <button
                type="button"
                className="ms-link-btn ms-cancel-link-btn"
                disabled={busyAction === 'cancel_bg_job'}
                onClick={onCancelBgJob || onDismissBgJob}
              >
                {busyAction === 'cancel_bg_job' ? 'กำลังยกเลิก...' : 'ยกเลิก'}
              </button>
            </div>
            <div className="ms-progress-track">
              <div className="ms-progress-fill indeterminate" />
            </div>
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

          {showGlobalSidebarHint && (
            <p className="ms-sidebar-hint ms-sidebar-hint-centered" role="note">
              เปิดจากแถบซ้ายยังไม่รองรับสั่ง Antigravity อัตโนมัติ — กดปุ่มเพื่อคัดลอก Prompt
              ไปวางในแชท หรือเปิดผ่าน Side Pane (+) ในหน้าแชทเพื่อส่งเข้าแชทปัจจุบันอัตโนมัติ
            </p>
          )}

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
