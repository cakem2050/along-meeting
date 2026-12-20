import { useEffect, useRef, useState } from 'react';
import type {
  Bookmark,
  LivePipelineStatus,
  MeetingGroup,
  MeetingItem,
  RecordingStatus,
} from '../schema/meeting-schema';
import { EditableTitle } from './EditableTitle';
import { MarkdownView } from './MarkdownView';
import {
  AlertIcon,
  FileTextIcon,
  FolderIcon,
  MicIcon,
  MicOffIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  StopSquareIcon,
  TrashIcon,
  UploadIcon,
  WaveformIcon,
} from './Icons';

interface TemplateOpt {
  id: string;
  label: string;
  description: string;
}

interface AppendTarget {
  meetingId: string;
  title: string;
  nextSessionIndex: number;
}

interface LiveConsoleProps {
  recording: RecordingStatus;
  appendTarget?: AppendTarget | null;
  platform?: string;
  liveRecordingSupported: boolean;
  needsAudioPermissions: boolean;
  micPermission: string;
  screenPermission: boolean;
  templates: TemplateOpt[];
  groups?: MeetingGroup[];
  bookmarks: Bookmark[];
  busyAction: string | null;
  title: string;
  source: string;
  startMicMuted: boolean;
  liveMode?: boolean;
  liveSpeedPreset?: 'fast' | 'balanced' | 'saver' | 'custom';
  liveModeHint?: string;
  livePipeline?: LivePipelineStatus | null;
  activeMeeting?: MeetingItem | null;
  template: string;
  language: string;
  groupId?: string | null;
  onTitleChange: (val: string) => void;
  onRenameRecording?: (nextTitle: string) => Promise<void> | void;
  onCancelAppend?: () => void;
  onSourceChange: (val: string) => void;
  onStartMicMutedChange: (val: boolean) => void;
  onLiveModeChange?: (val: boolean) => void;
  onLiveSpeedPresetChange?: (preset: 'fast' | 'balanced' | 'saver') => void;
  onSetLiveProcessing?: (action: 'pause' | 'resume' | 'retry') => void;
  onSetupAgy?: (action: 'auto' | 'login' | 'check') => void;
  onToggleMicMuted: (muted: boolean) => void;
  onTemplateChange: (val: string) => void;
  onLanguageChange: (val: string) => void;
  onGroupChange?: (val: string | null) => void;
  onStartRecording: () => void;
  onPauseRecording: () => void;
  onResumeRecording: () => void;
  onStopRecording: () => void;
  onUploadFile: (file: File) => void;
  onImportPath: (filePath: string) => void;
  onAddBookmark: (tag: string, text: string) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
  onRequestPermissions: () => void;
  onOpenSettingsPane: (pane: 'open_mic' | 'open_screen') => void;
  formatTime: (sec: number) => string;
}

const NOTE_TAGS = [
  { id: 'note', label: 'โน้ต' },
  { id: 'decision', label: 'มติ' },
  { id: 'action', label: 'งานต่อ' },
  { id: 'requirement', label: 'Requirement' },
  { id: 'question', label: 'คำถาม' },
];

function todayLabel(): string {
  try {
    return new Intl.DateTimeFormat('th-TH', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function LiveConsole({
  recording,
  appendTarget = null,
  platform = 'darwin',
  liveRecordingSupported,
  needsAudioPermissions,
  micPermission,
  screenPermission,
  templates,
  groups = [],
  bookmarks,
  busyAction,
  title,
  source,
  startMicMuted,
  liveMode = false,
  liveSpeedPreset = 'fast',
  liveModeHint = '',
  livePipeline = null,
  activeMeeting = null,
  template,
  language,
  groupId = null,
  onTitleChange,
  onRenameRecording,
  onCancelAppend,
  onSourceChange,
  onStartMicMutedChange,
  onLiveModeChange,
  onLiveSpeedPresetChange,
  onSetLiveProcessing,
  onSetupAgy,
  onToggleMicMuted,
  onTemplateChange,
  onLanguageChange,
  onGroupChange,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onStopRecording,
  onUploadFile,
  onImportPath,
  onAddBookmark,
  onDeleteBookmark,
  onRequestPermissions,
  onOpenSettingsPane,
  formatTime,
}: LiveConsoleProps) {
  const [noteTag, setNoteTag] = useState('note');
  const [noteText, setNoteText] = useState('');
  const [showPathImport, setShowPathImport] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [liveTab, setLiveTab] = useState<'summary' | 'transcript' | 'bookmarks'>('summary');
  const [waveHistory, setWaveHistory] = useState<number[]>(() => Array(20).fill(0.12));
  const fileRef = useRef<HTMLInputElement | null>(null);

  const isLiveActive = Boolean(recording.isRecording && (recording.liveMode || livePipeline?.enabled));
  const liveSegments = activeMeeting?.transcriptSegments || [];
  const liveSummaryMd = activeMeeting?.summaryMarkdown || '';
  const liveSpeakers = activeMeeting?.speakers || {};
  const liveChunkSec = livePipeline?.liveChunkSeconds || 60;
  const nextChunkEtaSec =
    isLiveActive &&
    recording.state === 'recording' &&
    !livePipeline?.paused &&
    liveChunkSec > 0
      ? Math.max(1, liveChunkSec - (Math.floor(recording.elapsedSec || 0) % liveChunkSec))
      : null;
  const lastLiveUpdateIso = livePipeline?.lastSummaryAt || livePipeline?.lastTranscriptAt || null;
  const lastLiveUpdateClock = (() => {
    if (!lastLiveUpdateIso) return null;
    const d = new Date(lastLiveUpdateIso);
    if (Number.isNaN(d.getTime())) return null;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  })();

  useEffect(() => {
    if (livePipeline?.degradedReason && !liveSummaryMd && liveTab === 'summary') {
      setLiveTab('transcript');
    }
  }, [livePipeline?.degradedReason, liveSummaryMd, liveTab]);

  useEffect(() => {
    if (!recording.isRecording) return;
    const combined = Math.max(recording.micLevel, recording.systemLevel);
    setWaveHistory((prev) => [...prev.slice(1), Math.max(0.1, Math.min(1, combined))]);
  }, [recording.isRecording, recording.elapsedSec, recording.micLevel, recording.systemLevel]);

  const submitNote = () => {
    const clean = noteText.trim();
    if (!clean || !recording.isRecording) return;
    onAddBookmark(noteTag, clean);
    setNoteText('');
  };

  const activeRound = recording.sessionIndex || 1;
  const isAppendPrep = !recording.isRecording && Boolean(appendTarget);

  return (
    <div className="ms-canvas">
      <div className="ms-date-line">
        <span>{todayLabel()}</span>
        {recording.isRecording && (
          <>
            <span>·</span>
            <span className="ms-round-badge">รอบที่ {activeRound}</span>
            <span>·</span>
            <span>Chunk #{recording.chunkIndex}</span>
            <span>·</span>
            <span>{recording.state === 'paused' ? 'พักชั่วคราว' : 'กำลังบันทึกเสียงลงเครื่อง'}</span>
          </>
        )}
        {isAppendPrep && appendTarget && (
          <>
            <span>·</span>
            <span className="ms-round-badge">อัดเสียงเพิ่ม · รอบที่ {appendTarget.nextSessionIndex}</span>
          </>
        )}
      </div>

      {recording.isRecording ? (
        <EditableTitle
          key={recording.meetingId || 'live-recording'}
          value={recording.title || 'การประชุมปัจจุบัน'}
          disabled={Boolean(busyAction) || !recording.meetingId}
          onSave={(nextTitle) => onRenameRecording?.(nextTitle)}
        />
      ) : isAppendPrep && appendTarget ? (
        <EditableTitle
          key={appendTarget.meetingId}
          value={appendTarget.title}
          disabled={Boolean(busyAction)}
          onSave={(nextTitle) => onRenameRecording?.(nextTitle)}
        />
      ) : (
        <input
          aria-label="ชื่อการประชุม"
          className="ms-hero-title-input"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="ชื่อการประชุม..."
        />
      )}

      {/* Whisper-quiet inline property pills */}
      {!recording.isRecording && (
        <div className="ms-prop-row">
          <label className="ms-prop-pill" title="แหล่งเสียง">
            <MicIcon size={13} />
            <select
              aria-label="แหล่งเสียง"
              className="ms-inline-select"
              value={source}
              onChange={(e) => onSourceChange(e.target.value)}
            >
              <option value="both">System + Mic</option>
              <option value="mic">Mic อย่างเดียว</option>
              <option value="system">System อย่างเดียว</option>
            </select>
          </label>

          {(source === 'both' || source === 'mic') && (
            <button
              type="button"
              role="switch"
              aria-checked={startMicMuted}
              className={`ms-prop-pill ms-toggle-pill ${startMicMuted ? 'active' : ''}`}
              title="เริ่มอัดเสียงโดยปิดแชนแนลไมค์ไว้ก่อน (ค่อยกดเปิดไมค์เมื่อจะพูด)"
              onClick={() => onStartMicMutedChange(!startMicMuted)}
            >
              <MicOffIcon size={13} />
              <span>เริ่มแบบปิดไมค์ไว้ก่อน</span>
            </button>
          )}

          {onLiveModeChange && (
            <button
              type="button"
              role="switch"
              aria-checked={liveMode}
              className={`ms-prop-pill ms-toggle-pill ${liveMode ? 'active' : ''}`}
              title={
                liveModeHint ||
                'ถอดเสียงและอัปเดตสรุปประชุมสดอัตโนมัติระหว่างอัด (Live Incremental)'
              }
              onClick={() => onLiveModeChange(!liveMode)}
            >
              <WaveformIcon size={13} />
              <span>สรุปสดระหว่างอัด</span>
            </button>
          )}

          {liveMode && onLiveSpeedPresetChange && (
            <label className="ms-prop-pill" title={liveModeHint || 'ความเร็วการอัปเดตสรุปสด'}>
              <select
                aria-label="ความเร็วสรุปสด"
                className="ms-inline-select"
                value={liveSpeedPreset === 'custom' ? 'fast' : liveSpeedPreset}
                onChange={(e) =>
                  onLiveSpeedPresetChange(e.target.value as 'fast' | 'balanced' | 'saver')
                }
              >
                <option value="fast">เร็ว (60s / 30s)</option>
                <option value="balanced">สมดุล (120s / 60s)</option>
                <option value="saver">ประหยัดโควต้า (180s)</option>
              </select>
            </label>
          )}

          {!isAppendPrep && (
            <>
              <label className="ms-prop-pill" title="Template สรุปประชุม">
                <FileTextIcon size={13} />
                <select
                  aria-label="Template สรุปประชุม"
                  className="ms-inline-select"
                  value={template}
                  onChange={(e) => onTemplateChange(e.target.value)}
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label.split(' (')[0]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="ms-prop-pill" title="ภาษาหลัก">
                <select
                  aria-label="ภาษาหลัก"
                  className="ms-inline-select"
                  value={language}
                  onChange={(e) => onLanguageChange(e.target.value)}
                >
                  <option value="th">ไทย + EN</option>
                  <option value="auto">Auto</option>
                  <option value="en">English</option>
                </select>
              </label>

              {groups.length > 0 && onGroupChange && (
                <label className="ms-prop-pill" title="กลุ่มการประชุม">
                  <FolderIcon size={13} />
                  <select
                    aria-label="กลุ่มการประชุม"
                    className="ms-inline-select"
                    value={groupId || ''}
                    onChange={(e) => onGroupChange(e.target.value ? e.target.value : null)}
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
            </>
          )}
        </div>
      )}

      {/* Inline Sticky Studio Strip (Never obscured by Antigravity bottom chat bar) */}
      <div className="ms-studio-strip-wrap">
        {recording.isRecording ? (
          <>
          <div className="ms-studio-strip live" role="region" aria-label="แผงควบคุมการอัดเสียง">
            <div className="ms-strip-left">
              <span className={`ms-rec-dot ${recording.state === 'recording' ? 'live' : ''}`} />
              <span className="ms-dock-clock">{formatTime(recording.elapsedSec)}</span>

              <div className="ms-wave" aria-hidden="true">
                {waveHistory.map((lvl, idx) => (
                  <span
                    key={idx}
                    className={`ms-wave-bar ${lvl > 0.78 ? 'hot' : ''}`}
                    style={{ height: `${Math.max(4, Math.round(lvl * 20))}px` }}
                  />
                ))}
              </div>

              <span className="ms-dock-channels">
                {recording.source === 'system'
                  ? `Sys ${Math.round(recording.systemDb)}dB`
                  : recording.micMuted
                    ? `Mic ปิดอยู่ · Sys ${Math.round(recording.systemDb)}dB`
                    : `Mic ${Math.round(recording.micDb)}dB · Sys ${Math.round(recording.systemDb)}dB`}
              </span>
            </div>

            <div className="ms-strip-right">
              {(recording.source === 'both' || recording.source === 'mic') && (
                <button
                  type="button"
                  className={`ms-btn-pill ${recording.micMuted ? 'muted-mic' : 'ghost'}`}
                  aria-pressed={Boolean(recording.micMuted)}
                  disabled={Boolean(busyAction)}
                  title={
                    recording.micMuted
                      ? 'ไมค์ปิดอยู่ — คลิกเพื่อเปิดรับเสียงไมค์'
                      : 'คลิกเพื่อปิดรับเสียงไมค์ชั่วคราว (เสียงระบบยังอัดต่อ)'
                  }
                  onClick={() => onToggleMicMuted(!recording.micMuted)}
                >
                  {recording.micMuted ? <MicOffIcon size={13} /> : <MicIcon size={13} />}
                  {recording.micMuted ? 'ไมค์ปิดอยู่' : 'ปิดไมค์'}
                </button>
              )}

              {recording.state === 'paused' ? (
                <button
                  type="button"
                  className="ms-btn-pill ghost"
                  disabled={Boolean(busyAction)}
                  onClick={onResumeRecording}
                >
                  <PlayIcon size={13} />
                  อัดต่อ
                </button>
              ) : (
                <button
                  type="button"
                  className="ms-btn-pill ghost"
                  disabled={Boolean(busyAction)}
                  onClick={onPauseRecording}
                >
                  <PauseIcon size={13} />
                  พัก
                </button>
              )}

              <button
                type="button"
                className="ms-btn-pill stop"
                disabled={Boolean(busyAction)}
                onClick={onStopRecording}
              >
                <StopSquareIcon size={12} />
                หยุด
              </button>
            </div>
          </div>
          {(recording.source === 'both' || recording.source === 'mic') && (
            <div className="ms-menubar-tip">
              {platform === 'win32'
                ? 'สลับปิด/เปิดไมค์ได้ทันทีจากปุ่มด้านบน หรือคลิกซ้ายที่ไอคอน Along Meeting บน Windows System Tray (มุมขวาล่าง)'
                : 'สลับปิด/เปิดไมค์ได้ทันทีจากปุ่มด้านบน หรือคลิกซ้ายที่ไอคอน Along Meeting บน macOS Menu Bar'}
            </div>
          )}
          </>
        ) : (
          <div className="ms-studio-strip" role="region" aria-label={isAppendPrep ? 'อัดเสียงเพิ่มในประชุมนี้' : 'เริ่มบันทึกหรือนำเข้าเสียง'}>
            <div className="ms-strip-left">
              <button
                type="button"
                className="ms-btn-pill primary"
                disabled={Boolean(busyAction) || !liveRecordingSupported}
                onClick={onStartRecording}
              >
                <span className="ms-rec-dot" />
                {isAppendPrep && appendTarget
                  ? `เริ่มอัดรอบที่ ${appendTarget.nextSessionIndex}`
                  : 'อัดเสียงประชุม'}
              </button>

              <input
                ref={fileRef}
                type="file"
                accept=".m4a,.mp3,.wav,.ogg,.webm,.flac,.aac"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadFile(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="ms-btn-pill ghost"
                disabled={Boolean(busyAction)}
                onClick={() => fileRef.current?.click()}
              >
                <UploadIcon size={13} />
                {isAppendPrep ? 'นำเข้าไฟล์เพิ่ม' : 'นำเข้าไฟล์'}
              </button>
            </div>

            <div className="ms-strip-right">
              {isAppendPrep && onCancelAppend && (
                <button
                  type="button"
                  className="ms-btn-pill ghost"
                  disabled={Boolean(busyAction)}
                  onClick={onCancelAppend}
                >
                  กลับไปหน้าประชุม
                </button>
              )}
              <button
                type="button"
                className="ms-btn-pill ghost"
                onClick={() => setShowPathImport((v) => !v)}
              >
                <FolderIcon size={13} />
                Path
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Quiet inline audio permissions nudge ONLY when needed */}
      {needsAudioPermissions && !recording.isRecording && (
        <div className="ms-perm-whisper">
          {platform === 'win32' ? (
            <>
              <span>Windows ปิดสิทธิ์ไมโครโฟนสำหรับแอปเดสก์ท็อป กรุณาเปิดสิทธิ์ Microphone ก่อนอัดเสียงจากไมค์</span>
              <span style={{ display: 'inline-flex', gap: 8 }}>
                <button
                  type="button"
                  className="ms-link-btn"
                  onClick={() => onOpenSettingsPane('open_mic')}
                >
                  เปิด Windows Privacy Settings
                </button>
              </span>
            </>
          ) : (
            <>
              <span>
                ต้องอนุญาตสิทธิ์ macOS (
                {micPermission !== 'authorized' ? 'Microphone' : ''}
                {micPermission !== 'authorized' && !screenPermission ? ' และ ' : ''}
                {!screenPermission ? 'System Audio' : ''}) ก่อนอัดเสียงสด
              </span>
              <span style={{ display: 'inline-flex', gap: 8 }}>
                <button type="button" className="ms-link-btn" onClick={onRequestPermissions}>
                  ขอสิทธิ์
                </button>
                <button
                  type="button"
                  className="ms-link-btn"
                  onClick={() =>
                    onOpenSettingsPane(micPermission !== 'authorized' ? 'open_mic' : 'open_screen')
                  }
                >
                  เปิด System Settings
                </button>
              </span>
            </>
          )}
        </div>
      )}

      {/* Optional Path Import Bar */}
      {showPathImport && !recording.isRecording && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <input
            className="ms-input mono"
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && pathDraft.trim()) {
                onImportPath(pathDraft.trim());
                setPathDraft('');
                setShowPathImport(false);
              }
            }}
            placeholder="/Users/.../meeting.m4a"
          />
          <button
            type="button"
            className="ms-btn primary"
            disabled={!pathDraft.trim() || Boolean(busyAction)}
            onClick={() => {
              if (!pathDraft.trim()) return;
              onImportPath(pathDraft.trim());
              setPathDraft('');
              setShowPathImport(false);
            }}
          >
            นำเข้า
          </button>
        </div>
      )}

      {/* Open Live Notes Area OR Functional Drag-and-Drop Audio Zone */}
      <div className="ms-notes-canvas">
        {recording.isRecording ? (
          <>
            <div className="ms-note-composer">
              <textarea
                rows={2}
                className="ms-note-input"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submitNote();
                  }
                }}
                placeholder={`พิมพ์โน้ตสำคัญ ณ ${formatTime(recording.elapsedSec)} แล้วกด Enter เพื่อปักหมุด...`}
              />
              <div className="ms-note-toolbar">
                <div className="ms-tag-row" role="radiogroup" aria-label="หมวดโน้ต">
                  {NOTE_TAGS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`ms-tag-pill ${noteTag === t.id ? 'active' : ''}`}
                      onClick={() => setNoteTag(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="ms-btn sm primary"
                  disabled={!noteText.trim() || Boolean(busyAction)}
                  onClick={submitNote}
                >
                  ปักหมุด {formatTime(recording.elapsedSec)}
                </button>
              </div>
            </div>

            {isLiveActive && (
              <div className="ms-live-panel">
                <div className="ms-live-status-bar" role="status" aria-live="polite">
                  <div className="ms-live-status-left">
                    <span
                      className={`ms-status-dot ${
                        livePipeline?.status === 'paused_error'
                          ? 'err'
                          : livePipeline?.status === 'paused' || livePipeline?.status === 'degraded_transcript_only'
                            ? 'warn'
                            : 'live'
                      }`}
                    />
                    <span className="ms-live-status-text">
                      {livePipeline?.progressMessage || 'กำลังรอครบช่วงเสียงเพื่อสรุปสด...'}
                    </span>
                    {livePipeline && livePipeline.processedChunks > 0 && (
                      <span className="ms-live-chip">
                        ประมวลผลแล้ว {livePipeline.processedChunks} ช่วง
                      </span>
                    )}
                    {lastLiveUpdateClock && (
                      <span className="ms-live-chip">
                        อัปเดต {lastLiveUpdateClock}
                      </span>
                    )}
                    {nextChunkEtaSec !== null &&
                      (livePipeline?.status === 'listening' ||
                        livePipeline?.status === 'degraded_transcript_only') && (
                        <span className="ms-live-chip">
                          รอบถัดไป ~{nextChunkEtaSec} วิ
                        </span>
                      )}
                    {livePipeline && livePipeline.pendingChunkCount > 0 && (
                      <span className="ms-live-chip">
                        รอคิว {livePipeline.pendingChunkCount}
                      </span>
                    )}
                  </div>
                  <div className="ms-live-status-actions">
                    {livePipeline?.needsAuth && onSetupAgy && (
                      <button
                        type="button"
                        className="ms-btn sm primary"
                        disabled={Boolean(busyAction)}
                        onClick={() => onSetupAgy('login')}
                      >
                        ล็อกอิน agy
                      </button>
                    )}
                    {onSetLiveProcessing && livePipeline && (
                      livePipeline.status === 'paused_error' ? (
                        <button
                          type="button"
                          className="ms-btn sm"
                          disabled={Boolean(busyAction)}
                          onClick={() => onSetLiveProcessing('retry')}
                        >
                          <RefreshIcon size={12} />
                          ลองใหม่
                        </button>
                      ) : livePipeline.paused ? (
                        <button
                          type="button"
                          className="ms-btn sm primary"
                          disabled={Boolean(busyAction)}
                          onClick={() => onSetLiveProcessing('resume')}
                        >
                          <PlayIcon size={12} />
                          เปิดสรุปสดต่อ
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="ms-btn sm"
                          disabled={Boolean(busyAction)}
                          onClick={() => onSetLiveProcessing('pause')}
                        >
                          <PauseIcon size={12} />
                          พักสรุปสด
                        </button>
                      )
                    )}
                  </div>
                </div>

                {livePipeline?.degradedReason && (
                  <div className="ms-live-degraded-note">
                    <AlertIcon size={12} />
                    <span>{livePipeline.degradedReason}</span>
                  </div>
                )}

                <div className="ms-live-tabs" role="tablist" aria-label="มุมมองระหว่างอัดเสียงสด">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={liveTab === 'summary'}
                    className={`ms-live-tab ${liveTab === 'summary' ? 'active' : ''}`}
                    onClick={() => setLiveTab('summary')}
                  >
                    สรุปสด (Live)
                    {liveSummaryMd && <span className="ms-live-badge">DRAFT</span>}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={liveTab === 'transcript'}
                    className={`ms-live-tab ${liveTab === 'transcript' ? 'active' : ''}`}
                    onClick={() => setLiveTab('transcript')}
                  >
                    บทสนทนาสด
                    {liveSegments.length > 0 && (
                      <span className="ms-live-count">{liveSegments.length}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={liveTab === 'bookmarks'}
                    className={`ms-live-tab ${liveTab === 'bookmarks' ? 'active' : ''}`}
                    onClick={() => setLiveTab('bookmarks')}
                  >
                    โน้ต / บุ๊กมาร์ก
                    {bookmarks.length > 0 && (
                      <span className="ms-live-count">{bookmarks.length}</span>
                    )}
                  </button>
                </div>

                <div className="ms-live-tab-body">
                  {liveTab === 'summary' && (
                    liveSummaryMd ? (
                      <div className="ms-live-summary-card">
                        <div className="ms-live-summary-meta">
                          <span className="ms-live-badge">LIVE DRAFT</span>
                          <span>
                            อัปเดตอัตโนมัติระหว่างอัด — จะเรียบเรียงฉบับสมบูรณ์และสร้าง PDF หลังกดหยุด
                          </span>
                        </div>
                        <MarkdownView content={liveSummaryMd} />
                      </div>
                    ) : (
                      <div className="ms-live-empty">
                        {livePipeline?.degradedReason
                          ? 'โหมดนี้ทำงานเฉพาะบทสนทนาสด — สลับไปแท็บ "บทสนทนาสด" เพื่อดูข้อความไหลตามเวลาจริง'
                          : `กำลังรอครบช่วงเสียงแรก (${livePipeline?.liveChunkSeconds || 60} วิ) เพื่อสร้างสรุปสด (Live Draft)...`}
                      </div>
                    )
                  )}

                  {liveTab === 'transcript' && (
                    liveSegments.length > 0 ? (
                      <div className="ms-live-transcript-list">
                        {liveSegments.map((seg, idx) => {
                          const label = liveSpeakers[seg.speakerKey] || seg.speakerKey;
                          return (
                            <div key={`${seg.sessionIndex}-${seg.startSec}-${idx}`} className="ms-live-seg-row">
                              <span className="ms-ts">{formatTime(seg.startSec)}</span>
                              <span className="ms-live-speaker">{label}</span>
                              <span className="ms-live-seg-text">{seg.text}</span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="ms-live-empty">
                        ยังไม่มีบทสนทนาที่ถอดแล้ว — ข้อความจะปรากฏอัตโนมัติทันทีที่จบช่วงเสียงแรก
                      </div>
                    )
                  )}

                  {liveTab === 'bookmarks' && (
                    bookmarks.length > 0 ? (
                      <div className="ms-timeline">
                        {bookmarks.map((bm) => (
                          <div key={bm.id} className="ms-timeline-row">
                            <span className="ms-ts">{bm.timestamp}</span>
                            <div className="ms-timeline-body">
                              <span className="ms-tag-text">{bm.tag}</span>
                              {bm.text}
                            </div>
                            <button
                              type="button"
                              className="ms-icon-btn"
                              aria-label="ลบโน้ต"
                              onClick={() => onDeleteBookmark(bm.id)}
                            >
                              <TrashIcon size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="ms-live-empty">
                        ยังไม่มีโน้ตหรือบุ๊กมาร์ก — พิมพ์ด้านบนแล้วกด Enter เพื่อปักหมุดได้ทันที
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {!isLiveActive && bookmarks.length > 0 && (
              <div className="ms-timeline">
                {bookmarks.map((bm) => (
                  <div key={bm.id} className="ms-timeline-row">
                    <span className="ms-ts">{bm.timestamp}</span>
                    <div className="ms-timeline-body">
                      <span className="ms-tag-text">{bm.tag}</span>
                      {bm.text}
                    </div>
                    <button
                      type="button"
                      className="ms-icon-btn"
                      aria-label="ลบโน้ต"
                      onClick={() => onDeleteBookmark(bm.id)}
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div
            className={`ms-dropzone ${isDragging ? 'dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) onUploadFile(file);
            }}
          >
            <div className="ms-dropzone-copy">
              <UploadIcon size={15} />
              <span>
                {isDragging
                  ? 'ปล่อยไฟล์เสียงเพื่อนำเข้าทันที'
                  : isAppendPrep && appendTarget
                    ? `ลากไฟล์เสียง (.m4a, .mp3, .wav) มาวางที่นี่เพื่อเพิ่มเป็นรอบที่ ${appendTarget.nextSessionIndex}`
                    : 'ลากไฟล์เสียง (.m4a, .mp3, .wav) มาวางที่นี่เพื่อถอดเสียงและสรุป'}
              </span>
            </div>
            <button
              type="button"
              className="ms-btn sm"
              disabled={Boolean(busyAction)}
              onClick={() => fileRef.current?.click()}
            >
              เลือกไฟล์
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
