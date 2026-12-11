import { useEffect, useRef, useState } from 'react';
import type { Bookmark, MeetingGroup, RecordingStatus } from '../schema/meeting-schema';
import { EditableTitle } from './EditableTitle';
import {
  FileTextIcon,
  FolderIcon,
  MicIcon,
  MicOffIcon,
  PauseIcon,
  PlayIcon,
  StopSquareIcon,
  TrashIcon,
  UploadIcon,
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
  template: string;
  language: string;
  groupId?: string | null;
  onTitleChange: (val: string) => void;
  onRenameRecording?: (nextTitle: string) => Promise<void> | void;
  onCancelAppend?: () => void;
  onSourceChange: (val: string) => void;
  onStartMicMutedChange: (val: boolean) => void;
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
  template,
  language,
  groupId = null,
  onTitleChange,
  onRenameRecording,
  onCancelAppend,
  onSourceChange,
  onStartMicMutedChange,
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
  const [waveHistory, setWaveHistory] = useState<number[]>(() => Array(20).fill(0.12));
  const fileRef = useRef<HTMLInputElement | null>(null);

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

            {bookmarks.length > 0 && (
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
