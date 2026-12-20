import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  FilePdfIcon,
  FolderOpenIcon,
  PencilIcon,
  SearchIcon,
  UsersIcon,
} from './Icons';
import { MarkdownView } from './MarkdownView';
import type { MeetingItem } from '../schema/meeting-schema';

const SPEAKER_COLOR_PALETTE = [
  'blue',
  'emerald',
  'amber',
  'violet',
  'teal',
  'rose',
  'slate',
  'neutral',
] as const;

type SpeakerColor = (typeof SPEAKER_COLOR_PALETTE)[number];

interface ActiveSpeakerInfo {
  key: string;
  label: string;
  count: number | null;
  color: SpeakerColor;
}

export interface TranscriptViewProps {
  meeting: MeetingItem;
  busyAction: string | null;
  highlightedSegmentSec: number | null;
  transcriptQuery: string;
  onTranscriptQueryChange: (next: string) => void;
  onSaveSpeakers: (speakers: Record<string, string>) => Promise<boolean>;
  onCopyText: (text: string, toastMessage: string) => void;
  onExportTranscriptPdf?: (meeting: MeetingItem) => void;
  onOpenTranscriptPdf?: (meeting: MeetingItem, mode: 'open' | 'reveal') => void;
  platform?: string;
  formatTime: (sec: number) => string;
  formatDateTime: (iso?: string) => string;
  formatSourceLabel: (source?: string) => string;
}

export function TranscriptView({
  meeting,
  busyAction,
  highlightedSegmentSec,
  transcriptQuery,
  onTranscriptQueryChange,
  onSaveSpeakers,
  onCopyText,
  onExportTranscriptPdf,
  onOpenTranscriptPdf,
  platform = 'darwin',
  formatTime,
  formatDateTime,
  formatSourceLabel,
}: TranscriptViewProps) {
  const [selectedSpeakers, setSelectedSpeakers] = useState<string[]>([]);
  const [manageOpen, setManageOpen] = useState(false);
  const [speakerDraft, setSpeakerDraft] = useState<Record<string, string>>(meeting.speakers || {});
  const [copiedTx, setCopiedTx] = useState(false);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  const segments = useMemo(() => meeting.transcriptSegments || [], [meeting.transcriptSegments]);
  const hasRawMarkdown = Boolean(meeting.transcriptMarkdown && meeting.transcriptMarkdown.trim());
  const hasTranscriptContent = segments.length > 0 || hasRawMarkdown;

  // Reset local filter/panel state when switching meetings
  useEffect(() => {
    setSelectedSpeakers([]);
    setManageOpen(false);
    setCopiedTx(false);
  }, [meeting.id]);

  // Keep draft synchronized with saved speakers
  useEffect(() => {
    setSpeakerDraft(meeting.speakers || {});
  }, [meeting.id, meeting.speakers]);

  // Auto-focus first input when Manage Speakers panel opens
  useEffect(() => {
    if (manageOpen) {
      firstInputRef.current?.focus();
    }
  }, [manageOpen]);

  // Clear speaker filter automatically when user jumps to a timestamp from Summary tab
  useEffect(() => {
    if (highlightedSegmentSec !== null) {
      setSelectedSpeakers([]);
    }
  }, [highlightedSegmentSec]);

  // Only list speakers who actually appear in transcript segments (hide unused defaults like Speaker)
  const activeSpeakers = useMemo<ActiveSpeakerInfo[]>(() => {
    const speakersMap = meeting.speakers || {};
    if (segments.length > 0) {
      const counts = new Map<string, number>();
      const order: string[] = [];
      for (const seg of segments) {
        const key = (seg.speakerKey || 'Speaker').trim() || 'Speaker';
        if (!counts.has(key)) {
          order.push(key);
          counts.set(key, 0);
        }
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      return order.map((key, idx) => ({
        key,
        label: (speakersMap[key] || key).trim() || key,
        count: counts.get(key) || 0,
        color: SPEAKER_COLOR_PALETTE[idx % SPEAKER_COLOR_PALETTE.length],
      }));
    }

    // Fallback for raw markdown transcripts with no structured segments
    return Object.entries(speakersMap).map(([key, label], idx) => ({
      key,
      label: (label || key).trim() || key,
      count: null,
      color: SPEAKER_COLOR_PALETTE[idx % SPEAKER_COLOR_PALETTE.length],
    }));
  }, [meeting.speakers, segments]);

  const speakerColorByKey = useMemo(() => {
    const map = new Map<string, SpeakerColor>();
    for (const sp of activeSpeakers) {
      map.set(sp.key, sp.color);
    }
    return map;
  }, [activeSpeakers]);

  const isDirty = useMemo(() => {
    const saved = meeting.speakers || {};
    return activeSpeakers.some((sp) => {
      const currentSaved = (saved[sp.key] || sp.key).trim() || sp.key;
      const draftVal = (speakerDraft[sp.key] ?? currentSaved).trim() || sp.key;
      return draftVal !== currentSaved;
    });
  }, [activeSpeakers, meeting.speakers, speakerDraft]);

  const filteredSegments = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    const speakerFilter = selectedSpeakers.length > 0 ? new Set(selectedSpeakers) : null;
    if (!q && !speakerFilter) return segments;
    return segments.filter((seg) => {
      const key = (seg.speakerKey || 'Speaker').trim() || 'Speaker';
      if (speakerFilter && !speakerFilter.has(key)) return false;
      if (!q) return true;
      const displayLabel = (meeting.speakers?.[key] || key).toLowerCase();
      return seg.text.toLowerCase().includes(q) || displayLabel.includes(q);
    });
  }, [segments, transcriptQuery, selectedSpeakers, meeting.speakers]);

  const sessionMap = useMemo(() => {
    const map = new Map<number, NonNullable<MeetingItem['sessions']>[number]>();
    for (const s of meeting.sessions || []) {
      map.set(s.sessionIndex, s);
    }
    return map;
  }, [meeting.sessions]);

  const segmentGroups = useMemo(() => {
    const groups: Array<{ sessionIndex: number; segments: typeof filteredSegments }> = [];
    for (const seg of filteredSegments) {
      const sIdx = seg.sessionIndex || 1;
      const last = groups.at(-1);
      if (last && last.sessionIndex === sIdx) {
        last.segments.push(seg);
      } else {
        groups.push({ sessionIndex: sIdx, segments: [seg] });
      }
    }
    return groups;
  }, [filteredSegments]);

  const isMultiRound = (meeting.sessions?.length || 0) > 1 || segmentGroups.length > 1;
  const hasActiveFilters = selectedSpeakers.length > 0 || transcriptQuery.trim().length > 0;

  const toggleSpeakerFilter = (key: string) => {
    setSelectedSpeakers((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleResetDraft = () => {
    setSpeakerDraft(meeting.speakers || {});
  };

  const handleCancelManage = () => {
    setSpeakerDraft(meeting.speakers || {});
    setManageOpen(false);
  };

  const handleSubmitSpeakers = async () => {
    if (!isDirty || busyAction) return;
    const payload: Record<string, string> = { ...(meeting.speakers || {}) };
    for (const sp of activeSpeakers) {
      const raw = speakerDraft[sp.key];
      const normalized = typeof raw === 'string' && raw.trim() ? raw.trim() : sp.key;
      payload[sp.key] = normalized;
    }
    const ok = await onSaveSpeakers(payload);
    if (ok) {
      setManageOpen(false);
    }
  };

  const buildCopyableMarkdown = (): string => {
    if (hasRawMarkdown) {
      return meeting.transcriptMarkdown || '';
    }
    const speakersMap = meeting.speakers || {};
    const lines = [`# Transcript: ${meeting.title}`, ''];
    for (const seg of segments) {
      const label = speakersMap[seg.speakerKey] || seg.speakerKey || 'Speaker';
      lines.push(`- **[${formatTime(seg.startSec)} – ${formatTime(seg.endSec)}] ${label}:** ${seg.text}`);
    }
    return lines.join('\n');
  };

  const handleCopyTranscript = () => {
    const md = buildCopyableMarkdown();
    if (!md.trim()) return;
    onCopyText(md, 'คัดลอกบทสนทนาแล้ว');
    setCopiedTx(true);
    window.setTimeout(() => setCopiedTx(false), 1800);
  };

  if (!hasTranscriptContent) {
    return (
      <div className="ms-quiet-empty">
        ยังไม่มีบทสนทนา — กดถอดเสียงในแท็บสรุปประชุมก่อน
      </div>
    );
  }

  const isExportingTxPdf = busyAction === 'export_transcript_pdf';
  const isSavingSpeakers = busyAction === 'speakers';
  const staleBadgeText =
    meeting.transcriptPdfStaleReason === 'speakers'
      ? 'ชื่อผู้พูดอัปเดตใหม่'
      : 'บทสนทนาอัปเดตใหม่';

  return (
    <div className="ms-tx-root">
      {/* Transcript Report Export & Copy Bar */}
      <div className="ms-pdf-bar" aria-label="รายงาน PDF บทสนทนา">
        <div className="ms-pdf-bar-info">
          <FilePdfIcon size={14} />
          <span className="ms-pdf-bar-title">
            {meeting.hasTranscriptPdf ? 'รายงานบทสนทนา (transcript.pdf)' : 'รายงาน PDF บทสนทนา'}
          </span>
          {meeting.hasTranscriptPdf && meeting.transcriptPdfStale && (
            <span className="ms-pdf-badge warn">{staleBadgeText}</span>
          )}
          {meeting.hasTranscriptPdf && !meeting.transcriptPdfStale && meeting.transcriptPdfUpdatedAt && (
            <span className="ms-summary-meta-item">
              {formatDateTime(meeting.transcriptPdfUpdatedAt)}
              {segments.length > 0 ? ` · ${segments.length} ช่วง` : ''}
            </span>
          )}
          {!meeting.hasTranscriptPdf && !meeting.transcriptPdfError && (
            <span className="ms-summary-meta-item">
              พร้อมสร้างเอกสาร A4{segments.length > 0 ? ` · ${segments.length} ช่วง` : ''}
            </span>
          )}
        </div>

        <div className="ms-pdf-bar-actions">
          <button
            type="button"
            className="ms-btn sm"
            onClick={handleCopyTranscript}
          >
            {copiedTx ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
            {copiedTx ? 'คัดลอกแล้ว' : 'คัดลอก'}
          </button>

          {onExportTranscriptPdf && (
            <button
              type="button"
              className={`ms-btn sm ${!meeting.hasTranscriptPdf || meeting.transcriptPdfStale ? 'primary' : ''}`}
              disabled={Boolean(busyAction)}
              onClick={() => onExportTranscriptPdf(meeting)}
            >
              <FilePdfIcon size={12} />
              {isExportingTxPdf
                ? 'กำลังสร้าง PDF...'
                : meeting.hasTranscriptPdf
                  ? 'อัปเดต PDF'
                  : 'ส่งออก PDF'}
            </button>
          )}

          {meeting.hasTranscriptPdf && onOpenTranscriptPdf && (
            <>
              <button
                type="button"
                className="ms-btn sm"
                disabled={Boolean(busyAction)}
                onClick={() => onOpenTranscriptPdf(meeting, 'open')}
              >
                <ArrowUpRightIcon size={12} />
                เปิด PDF
              </button>
              <button
                type="button"
                className="ms-btn sm"
                disabled={Boolean(busyAction)}
                onClick={() => onOpenTranscriptPdf(meeting, 'reveal')}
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

        {meeting.transcriptPdfError && (
          <div className="ms-pdf-bar-error" role="alert">
            <AlertIcon size={12} />
            <span>{meeting.transcriptPdfError}</span>
          </div>
        )}
      </div>

      {/* Speaker Filter Bar & Search Controls */}
      {(segments.length > 0 || activeSpeakers.length > 0) && (
      <section className="ms-tx-toolbar" aria-label="ผู้พูดและการค้นหาบทสนทนา">
        <div className="ms-tx-toolbar-head">
          <div className="ms-tx-speakers-meta">
            <UsersIcon size={13} />
            <span className="ms-tx-speakers-title">ผู้พูด {activeSpeakers.length} คน</span>
            {hasActiveFilters && segments.length > 0 && (
              <>
                <span className="ms-tx-filter-count">
                  แสดง {filteredSegments.length}/{segments.length} ช่วง
                </span>
                <button
                  type="button"
                  className="ms-link-btn"
                  onClick={() => {
                    setSelectedSpeakers([]);
                    onTranscriptQueryChange('');
                  }}
                >
                  แสดงทั้งหมด
                </button>
              </>
            )}
          </div>

          <div className="ms-tx-toolbar-controls">
            {activeSpeakers.length > 0 && (
              <button
                type="button"
                className={`ms-btn sm ${manageOpen ? 'active-subtle' : ''}`}
                aria-expanded={manageOpen}
                onClick={() => setManageOpen((v) => !v)}
              >
                <PencilIcon size={12} />
                จัดการชื่อ
              </button>
            )}

            {segments.length > 0 && (
              <div className="ms-search-box ms-tx-search">
                <span className="ms-search-icon">
                  <SearchIcon size={12} />
                </span>
                <input
                  aria-label="ค้นหาคำพูดหรือชื่อผู้พูด"
                  className="ms-search-input"
                  value={transcriptQuery}
                  onChange={(e) => onTranscriptQueryChange(e.target.value)}
                  placeholder="ค้นหาคำพูด..."
                />
                {transcriptQuery && (
                  <button
                    type="button"
                    className="ms-tx-search-clear"
                    aria-label="ล้างคำค้นหา"
                    onClick={() => onTranscriptQueryChange('')}
                  >
                    <CloseIcon size={11} />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Click-to-Filter Speaker Chips (active speakers only, full Thai names) */}
        {activeSpeakers.length > 0 && segments.length > 0 && (
          <div className="ms-speaker-chips" role="group" aria-label="กรองตามผู้พูด">
            {activeSpeakers.map((sp) => {
              const isSelected = selectedSpeakers.includes(sp.key);
              return (
                <button
                  key={sp.key}
                  type="button"
                  aria-pressed={isSelected}
                  className={`ms-speaker-chip ${isSelected ? 'active' : ''}`}
                  onClick={() => toggleSpeakerFilter(sp.key)}
                >
                  <span className={`ms-speaker-dot color-${sp.color}`} aria-hidden="true" />
                  <span className="ms-speaker-chip-name">{sp.label}</span>
                  {sp.count !== null && (
                    <span className="ms-speaker-chip-count">{sp.count}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Expandable Full-Width Speaker Rename Panel */}
        {manageOpen && activeSpeakers.length > 0 && (
          <div
            className="ms-speaker-manager"
            role="region"
            aria-label="จัดการรายชื่อผู้พูด"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                handleCancelManage();
              }
            }}
          >
            <div className="ms-speaker-mgr-head">
              <div>
                <div className="ms-speaker-mgr-title">จัดการรายชื่อผู้พูด</div>
                <div className="ms-speaker-mgr-sub">
                  แก้ชื่อแสดงผลได้หลายคนพร้อมกัน — บันทึกแล้วจะอัปเดตบทสนทนาและ transcript.md ทันที
                </div>
              </div>
              <button
                type="button"
                className="ms-icon-btn"
                aria-label="ปิดแผงจัดการชื่อผู้พูด"
                onClick={handleCancelManage}
              >
                <CloseIcon size={13} />
              </button>
            </div>

            <div className="ms-speaker-mgr-list">
              {activeSpeakers.map((sp, idx) => (
                <div key={sp.key} className="ms-speaker-mgr-row">
                  <div className="ms-speaker-mgr-meta">
                    <span className={`ms-speaker-dot color-${sp.color}`} aria-hidden="true" />
                    <span className="ms-speaker-mgr-key">{sp.key}</span>
                    {sp.count !== null && (
                      <span className="ms-speaker-mgr-count">{sp.count} ช่วง</span>
                    )}
                  </div>
                  <input
                    ref={idx === 0 ? firstInputRef : undefined}
                    type="text"
                    className="ms-input ms-speaker-mgr-input"
                    aria-label={`ชื่อผู้พูดสำหรับ ${sp.key}`}
                    value={speakerDraft[sp.key] ?? sp.label}
                    placeholder={sp.key}
                    disabled={isSavingSpeakers}
                    onChange={(e) =>
                      setSpeakerDraft((prev) => ({ ...prev, [sp.key]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && isDirty && !busyAction) {
                        e.preventDefault();
                        void handleSubmitSpeakers();
                      }
                    }}
                  />
                </div>
              ))}
            </div>

            <div className="ms-speaker-mgr-foot">
              <div className="ms-speaker-mgr-status">
                {isDirty ? (
                  <>
                    <span>มีการแก้ไขยังไม่ได้บันทึก</span>
                    <button
                      type="button"
                      className="ms-link-btn"
                      disabled={isSavingSpeakers}
                      onClick={handleResetDraft}
                    >
                      คืนค่าเดิม
                    </button>
                  </>
                ) : (
                  <span>พิมพ์ชื่อใหม่แล้วกด Enter หรือปุ่มบันทึก</span>
                )}
              </div>
              <div className="ms-speaker-mgr-actions">
                <button
                  type="button"
                  className="ms-btn sm"
                  disabled={isSavingSpeakers}
                  onClick={handleCancelManage}
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className="ms-btn sm primary"
                  disabled={!isDirty || Boolean(busyAction)}
                  onClick={() => void handleSubmitSpeakers()}
                >
                  {isSavingSpeakers ? 'กำลังบันทึก...' : 'บันทึกชื่อผู้พูด'}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Dialogue Stream OR Filtered Empty State OR Raw Markdown Fallback */}
      {segments.length > 0 ? (
        filteredSegments.length > 0 ? (
          <div className="ms-dialogue">
            {segmentGroups.map((group) => {
              const sess = sessionMap.get(group.sessionIndex);
              return (
                <div key={`tx-round-${group.sessionIndex}`} className="ms-round-group">
                  {isMultiRound && (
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
                  )}
                  {group.segments.map((seg, idx) => {
                    const key = (seg.speakerKey || 'Speaker').trim() || 'Speaker';
                    const color = speakerColorByKey.get(key) || 'neutral';
                    const displayName = (meeting.speakers?.[key] || key).trim() || key;
                    return (
                      <div
                        key={`${group.sessionIndex}-${seg.startSec}-${idx}`}
                        data-segment-sec={seg.startSec}
                        className={`ms-utterance ${
                          highlightedSegmentSec === seg.startSec ? 'highlighted' : ''
                        }`}
                      >
                        <span className="ms-ts">{formatTime(seg.startSec)}</span>
                        <div>
                          <div className="ms-utterance-who">
                            <span className={`ms-speaker-dot color-${color}`} aria-hidden="true" />
                            <span>{displayName}</span>
                          </div>
                          <div className="ms-utterance-text">{seg.text}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="ms-tx-empty-filter" role="status">
            <div className="ms-tx-empty-filter-text">
              ไม่พบคำพูดที่ตรงกับเงื่อนไขการกรอง
            </div>
            <button
              type="button"
              className="ms-btn sm"
              onClick={() => {
                setSelectedSpeakers([]);
                onTranscriptQueryChange('');
              }}
            >
              ล้างตัวกรองทั้งหมด
            </button>
          </div>
        )
      ) : (
        <div className="ms-editorial">
          <MarkdownView content={meeting.transcriptMarkdown || ''} />
        </div>
      )}
    </div>
  );
}
