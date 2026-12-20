import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  FileTextIcon,
  MicIcon,
  WaveformIcon,
} from './Icons';

export interface SettingsDraft {
  defaultEngine: string;
  defaultSource: string;
  defaultTemplate: string;
  defaultLanguage: string;
  chunkSeconds: number;
  liveSpeedPreset: 'fast' | 'balanced' | 'saver' | 'custom';
  liveChunkSecondsFast: number;
  liveChunkSecondsNative: number;
  liveSummaryEveryChunks: number;
  liveAutoFinalPolish: boolean;
  whisperBinaryPath: string;
  whisperModelPath: string;
  agyCliPath: string;
  agyCliModel: string;
  liveAgyCliModel: string;
  geminiApiKey: string;
  geminiModel: string;
  antigravityModel: string;
  pdfOrgName: string;
  pdfLogoPath: string;
  pdfFooterText: string;
}

interface WhisperDownloadInfo {
  state: 'idle' | 'downloading' | 'verifying' | 'ready' | 'error' | 'cancelled';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  error?: string | null;
}

type SettingsTabId = 'ai' | 'audio' | 'live' | 'pdf';

interface SettingsModalProps {
  draft: SettingsDraft;
  platform: string;
  micPermission: string;
  screenPermission: boolean;
  detectedWhisperBinary?: string | null;
  detectedWhisperModel?: string | null;
  detectedAgyCli?: string | null;
  pdfEngineName?: string | null;
  detectedPdfBrowser?: string | null;
  keychainManaged?: boolean;
  whisperDownload?: WhisperDownloadInfo | null;
  busy: boolean;
  onChange: (next: SettingsDraft) => void;
  onPermissions: (action: 'request' | 'reset' | 'open_mic' | 'open_screen') => void;
  onSetupAgy?: (action: 'auto' | 'login' | 'check') => void;
  onDownloadWhisperModel?: (action: 'start' | 'cancel') => void;
  onPickLogo?: () => void;
  onSave: () => void;
  onCancel: () => void;
}

const LIVE_PRESET_VALUES: Record<
  'fast' | 'balanced' | 'saver',
  { liveChunkSecondsFast: number; liveChunkSecondsNative: number; liveSummaryEveryChunks: number; desc: string }
> = {
  fast: {
    liveChunkSecondsFast: 30,
    liveChunkSecondsNative: 60,
    liveSummaryEveryChunks: 2,
    desc: 'agy 60 วิ · Whisper/Gemini 30 วิ · อัปเดตสรุปทุก 2 ช่วง (แนะนำ)',
  },
  balanced: {
    liveChunkSecondsFast: 60,
    liveChunkSecondsNative: 120,
    liveSummaryEveryChunks: 2,
    desc: 'agy 120 วิ · Whisper/Gemini 60 วิ · อัปเดตสรุปทุก 2 ช่วง',
  },
  saver: {
    liveChunkSecondsFast: 60,
    liveChunkSecondsNative: 180,
    liveSummaryEveryChunks: 3,
    desc: 'agy 180 วิ · Whisper/Gemini 60 วิ · อัปเดตสรุปทุก 3 ช่วง (ประหยัดโควตา)',
  },
};

const CHUNK_PRESETS = [
  { sec: 180, label: '3 นาที' },
  { sec: 300, label: '5 นาที' },
  { sec: 600, label: '10 นาที' },
];

function abbreviatePath(raw?: string | null): string {
  if (!raw) return '';
  return raw.replace(/^\/Users\/[^/]+/, '~').replace(/^C:\\Users\\[^\\]+/i, '~');
}

export function SettingsModal({
  draft,
  platform,
  micPermission,
  screenPermission,
  detectedWhisperBinary,
  detectedWhisperModel,
  detectedAgyCli,
  pdfEngineName,
  detectedPdfBrowser,
  keychainManaged = false,
  whisperDownload = null,
  busy,
  onChange,
  onPermissions,
  onSetupAgy,
  onDownloadWhisperModel,
  onPickLogo,
  onSave,
  onCancel,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('ai');
  const [advancedAiOpen, setAdvancedAiOpen] = useState(false);
  const [customChunkMode, setCustomChunkMode] = useState(
    !CHUNK_PRESETS.some((p) => p.sec === draft.chunkSeconds)
  );
  const initialDraftJsonRef = useRef<string>(JSON.stringify(draft));

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== initialDraftJsonRef.current,
    [draft]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const navItems: Array<{ id: SettingsTabId; label: string; subtitle: string }> = [
    {
      id: 'audio',
      label: 'เสียงและสิทธิ์',
      subtitle: 'จัดการสิทธิ์อัดเสียงระบบ ไมโครโฟน และขนาดช่วงไฟล์เสียง',
    },
    {
      id: 'ai',
      label: 'AI & ถอดเสียง',
      subtitle: 'เลือกโหมดถอดเสียงหลักและตั้งค่าเอนจินสรุปการประชุม',
    },
    {
      id: 'live',
      label: 'สรุปสด (Live)',
      subtitle: 'ปรับจังหวะการถอดเสียงและสร้างร่างสรุปแบบเรียลไทม์ระหว่างอัด',
    },
    {
      id: 'pdf',
      label: 'รายงาน PDF',
      subtitle: 'ปรับแต่งชื่อองค์กร โลโก้ และข้อความท้ายกระดาษสำหรับเอกสาร A4',
    },
  ];

  const activeNavMeta = navItems.find((n) => n.id === activeTab) || navItems[1];
  const micOk = micPermission === 'authorized';
  const isDownloadingWhisper =
    whisperDownload?.state === 'downloading' || whisperDownload?.state === 'verifying';

  return (
    <div
      className="ms-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="ตั้งค่า Along Meeting"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="ms-settings-dialog">
        {/* Left Navigation Sidebar (collapses to top tabs on narrow Side Pane) */}
        <aside className="ms-settings-nav" aria-label="หมวดการตั้งค่า">
          <div className="ms-settings-nav-title">ตั้งค่า</div>
          <nav className="ms-settings-nav-list" role="tablist">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`ms-settings-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`ms-settings-panel-${item.id}`}
                  className={`ms-settings-nav-item ${active ? 'active' : ''}`}
                  onClick={() => setActiveTab(item.id)}
                >
                  {item.id === 'audio' && <MicIcon size={14} />}
                  {item.id === 'ai' && <WaveformIcon size={14} />}
                  {item.id === 'live' && <ClockIcon size={14} />}
                  {item.id === 'pdf' && <FileTextIcon size={14} />}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Main Content Pane */}
        <div className="ms-settings-main">
          <header className="ms-settings-head">
            <div className="ms-settings-head-copy">
              <h2 className="ms-settings-head-title">{activeNavMeta.label}</h2>
              <p className="ms-settings-head-sub">{activeNavMeta.subtitle}</p>
            </div>
            <button
              type="button"
              className="ms-icon-btn"
              aria-label="ปิดหน้าต่างตั้งค่า"
              onClick={onCancel}
            >
              <CloseIcon size={15} />
            </button>
          </header>

          <div
            className="ms-settings-body"
            role="tabpanel"
            id={`ms-settings-panel-${activeTab}`}
            aria-labelledby={`ms-settings-tab-${activeTab}`}
          >
            {/* TAB 1: AI & ENGINES */}
            {activeTab === 'ai' && (
              <>
                <div className="ms-settings-block">
                  <div className="ms-settings-label-row">
                    <span className="ms-settings-label" id="cfg-engine-label">
                      โหมดถอดเสียงเริ่มต้น
                    </span>
                  </div>
                  <div
                    className="ms-settings-seg-bar"
                    role="radiogroup"
                    aria-labelledby="cfg-engine-label"
                  >
                    {[
                      { id: 'antigravity_native', label: 'Antigravity Native' },
                      { id: 'local_whisper', label: 'Offline Whisper' },
                      { id: 'gemini_api', label: 'Gemini API' },
                    ].map((eng) => {
                      const active = draft.defaultEngine === eng.id;
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`ms-settings-seg-btn ${active ? 'active' : ''}`}
                          onClick={() => onChange({ ...draft, defaultEngine: eng.id })}
                        >
                          {eng.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Contextual Panel for Antigravity Native */}
                {draft.defaultEngine === 'antigravity_native' && (
                  <>
                    <div className="ms-settings-row ms-settings-row--inline-narrow">
                      <div className="ms-settings-row-copy">
                        <div className="ms-settings-row-title">โมเดล Antigravity</div>
                        <div className="ms-settings-row-desc">
                          ใช้สำหรับวิเคราะห์และสรุปอัตโนมัติใน 1 คลิกโดยไม่ต้องเปิดแชท
                        </div>
                      </div>
                      <div className="ms-settings-seg-compact" role="radiogroup" aria-label="โมเดล Antigravity">
                        {[
                          { id: 'pro', label: 'Pro' },
                          { id: 'flash', label: 'Flash' },
                        ].map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            role="radio"
                            aria-checked={draft.antigravityModel === m.id}
                            className={`ms-settings-seg-btn ${draft.antigravityModel === m.id ? 'active' : ''}`}
                            onClick={() => onChange({ ...draft, antigravityModel: m.id })}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="ms-divider" />

                    <div className="ms-settings-row">
                      <div className="ms-settings-row-copy">
                        <div className="ms-settings-status-title">
                          <span
                            className={`ms-status-dot ${detectedAgyCli ? 'ok' : 'warn'}`}
                            aria-hidden="true"
                          />
                          <span>
                            {detectedAgyCli ? 'เชื่อมต่อ agy CLI แล้ว' : 'ยังไม่พบ agy CLI บนเครื่อง'}
                          </span>
                        </div>
                        <div className="ms-settings-row-desc mono">
                          {detectedAgyCli
                            ? abbreviatePath(detectedAgyCli)
                            : 'ติดตั้งและล็อกอิน 1 ครั้งเพื่อรันวิเคราะห์แบบไร้แชท'}
                        </div>
                      </div>
                      {onSetupAgy && (
                        <div className="ms-settings-row-actions">
                          <button
                            type="button"
                            className="ms-btn sm"
                            disabled={busy}
                            onClick={() => onSetupAgy(detectedAgyCli ? 'login' : 'auto')}
                          >
                            {detectedAgyCli ? 'ล็อกอิน' : 'ติดตั้ง & ล็อกอิน'}
                          </button>
                          <button
                            type="button"
                            className="ms-btn sm"
                            disabled={busy}
                            onClick={() => onSetupAgy('check')}
                          >
                            ตรวจสอบ
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}

                {/* Contextual Panel for Offline Whisper */}
                {draft.defaultEngine === 'local_whisper' && (
                  <>
                    <div className="ms-settings-row">
                      <div className="ms-settings-row-copy">
                        <div className="ms-settings-status-title">
                          <span
                            className={`ms-status-dot ${detectedWhisperBinary ? 'ok' : 'warn'}`}
                            aria-hidden="true"
                          />
                          <span>
                            {detectedWhisperBinary
                              ? 'Whisper CLI พร้อมใช้งาน'
                              : 'ยังไม่พบ Whisper CLI'}
                          </span>
                        </div>
                        <div className="ms-settings-row-desc mono">
                          {detectedWhisperBinary
                            ? abbreviatePath(detectedWhisperBinary)
                            : 'รัน npm run setup หรือกำหนด path ในส่วนขั้นสูง'}
                        </div>
                      </div>
                    </div>

                    <div className="ms-divider" />

                    <div className="ms-settings-block">
                      <div className="ms-settings-row">
                        <div className="ms-settings-row-copy">
                          <div className="ms-settings-status-title">
                            <span
                              className={`ms-status-dot ${detectedWhisperModel ? 'ok' : 'warn'}`}
                              aria-hidden="true"
                            />
                            <span>
                              {detectedWhisperModel
                                ? 'โมเดล Offline พร้อมใช้งาน'
                                : 'ยังไม่ได้ดาวน์โหลดโมเดล Whisper'}
                            </span>
                          </div>
                          <div className="ms-settings-row-desc">
                            {detectedWhisperModel
                              ? 'ggml-large-v3-turbo-q5_0.bin · ประมวลผลบนเครื่อง 100%'
                              : whisperDownload?.state === 'error' && whisperDownload.error
                                ? `ดาวน์โหลดไม่สำเร็จ: ${whisperDownload.error}`
                                : 'ggml-large-v3-turbo-q5_0.bin (~574 MB · ถอดเสียงออฟไลน์)'}
                          </div>
                        </div>
                        {onDownloadWhisperModel && !detectedWhisperModel && (
                          <div className="ms-settings-row-actions">
                            {isDownloadingWhisper ? (
                              <button
                                type="button"
                                className="ms-btn sm"
                                onClick={() => onDownloadWhisperModel('cancel')}
                              >
                                ยกเลิก
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="ms-btn sm"
                                disabled={busy}
                                onClick={() => onDownloadWhisperModel('start')}
                              >
                                ดาวน์โหลดโมเดล
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {isDownloadingWhisper && whisperDownload && (
                        <div className="ms-download-row">
                          <div className="ms-download-meta">
                            <span>
                              {whisperDownload.state === 'verifying'
                                ? 'กำลังตรวจสอบไฟล์โมเดล...'
                                : `กำลังดาวน์โหลด ${whisperDownload.percent}%`}
                            </span>
                          </div>
                          <div
                            className="ms-download-track"
                            role="progressbar"
                            aria-valuenow={whisperDownload.percent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <div
                              className="ms-download-fill"
                              style={{
                                width: `${Math.max(2, Math.min(100, whisperDownload.percent))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="ms-divider" />

                    <div className="ms-settings-row ms-settings-row--inline-narrow">
                      <div className="ms-settings-row-copy">
                        <div className="ms-settings-row-title">โมเดล Antigravity สำหรับสรุป</div>
                        <div className="ms-settings-row-desc">
                          ใช้สรุปข้อความหลังถอดเสียงด้วย Whisper เสร็จสิ้น
                        </div>
                      </div>
                      <div
                        className="ms-settings-seg-compact"
                        role="radiogroup"
                        aria-label="โมเดล Antigravity"
                      >
                        {[
                          { id: 'pro', label: 'Pro' },
                          { id: 'flash', label: 'Flash' },
                        ].map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            role="radio"
                            aria-checked={draft.antigravityModel === m.id}
                            className={`ms-settings-seg-btn ${draft.antigravityModel === m.id ? 'active' : ''}`}
                            onClick={() => onChange({ ...draft, antigravityModel: m.id })}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {/* Contextual Panel for Gemini API */}
                {draft.defaultEngine === 'gemini_api' && (
                  <>
                    <div className="ms-settings-block">
                      <label className="ms-settings-label" htmlFor="cfg-gkey">
                        Gemini API Key
                        <span className="ms-settings-inline-hint">
                          {keychainManaged
                            ? 'จัดเก็บใน macOS Keychain'
                            : 'ใช้สำหรับถอดเสียงและสรุปผ่าน Gemini'}
                        </span>
                      </label>
                      <input
                        id="cfg-gkey"
                        type="password"
                        className="ms-input"
                        value={draft.geminiApiKey}
                        onChange={(e) => onChange({ ...draft, geminiApiKey: e.target.value })}
                        placeholder="วาง API Key (AIza...)"
                      />
                    </div>

                    <div className="ms-settings-row">
                      <div className="ms-settings-row-copy">
                        <label className="ms-settings-row-title" htmlFor="cfg-gmodel">
                          โมเดล Gemini
                        </label>
                        <div className="ms-settings-row-desc">
                          แนะนำ gemini-2.5-flash สำหรับความเร็วและคุณภาพภาษาไทย
                        </div>
                      </div>
                      <select
                        id="cfg-gmodel"
                        className="ms-select ms-settings-compact-select"
                        value={draft.geminiModel}
                        onChange={(e) => onChange({ ...draft, geminiModel: e.target.value })}
                      >
                        <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                        <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                        <option value="gemini-2.0-flash">gemini-2.0-flash</option>
                      </select>
                    </div>
                  </>
                )}

                <div className="ms-divider" />

                {/* Progressive Disclosure: Advanced Paths & Overrides */}
                <div className="ms-settings-disclosure">
                  <button
                    type="button"
                    className="ms-settings-disclosure-btn"
                    aria-expanded={advancedAiOpen}
                    onClick={() => setAdvancedAiOpen((v) => !v)}
                  >
                    <ChevronRightIcon
                      size={13}
                      className={`ms-settings-disclosure-caret ${advancedAiOpen ? 'open' : ''}`}
                    />
                    <span className="ms-settings-disclosure-title">ขั้นสูง</span>
                    <span className="ms-settings-disclosure-sub">
                      — Path ไบนารี, ชื่อโมเดล agy และ API Key
                    </span>
                  </button>

                  {advancedAiOpen && (
                    <div className="ms-settings-disclosure-body">
                      <div className="ms-settings-field-grid">
                        <div className="ms-field">
                          <label className="ms-field-label" htmlFor="cfg-agy-cli">
                            Path ของ agy CLI
                          </label>
                          <input
                            id="cfg-agy-cli"
                            className="ms-input"
                            value={draft.agyCliPath}
                            onChange={(e) => onChange({ ...draft, agyCliPath: e.target.value })}
                            placeholder={
                              platform === 'win32'
                                ? 'ตรวจจับอัตโนมัติ (agy.exe)'
                                : 'ตรวจจับอัตโนมัติ (~/.local/bin/agy)'
                            }
                          />
                        </div>
                        <div className="ms-field">
                          <label className="ms-field-label" htmlFor="cfg-agy-cli-model">
                            ระบุชื่อโมเดล agy CLI เอง
                          </label>
                          <input
                            id="cfg-agy-cli-model"
                            className="ms-input"
                            value={draft.agyCliModel}
                            onChange={(e) => onChange({ ...draft, agyCliModel: e.target.value })}
                            placeholder="เว้นว่างเพื่อใช้ค่าเริ่มต้นของ agy"
                          />
                        </div>
                      </div>

                      <div className="ms-settings-field-grid">
                        <div className="ms-field">
                          <label className="ms-field-label" htmlFor="cfg-wbin">
                            Path ของ Whisper CLI
                          </label>
                          <input
                            id="cfg-wbin"
                            className="ms-input"
                            value={draft.whisperBinaryPath}
                            onChange={(e) =>
                              onChange({ ...draft, whisperBinaryPath: e.target.value })
                            }
                            placeholder="ตรวจจับอัตโนมัติ"
                          />
                        </div>
                        <div className="ms-field">
                          <label className="ms-field-label" htmlFor="cfg-wmodel">
                            Path ของโมเดล Whisper
                          </label>
                          <input
                            id="cfg-wmodel"
                            className="ms-input"
                            value={draft.whisperModelPath}
                            onChange={(e) =>
                              onChange({ ...draft, whisperModelPath: e.target.value })
                            }
                            placeholder="ตรวจจับอัตโนมัติ (large-v3-turbo)"
                          />
                        </div>
                      </div>

                      {draft.defaultEngine !== 'gemini_api' && (
                        <div className="ms-field">
                          <label className="ms-field-label" htmlFor="cfg-gkey-adv">
                            Gemini API Key{' '}
                            <span className="ms-field-hint">
                              {keychainManaged
                                ? '(จัดเก็บใน macOS Keychain)'
                                : '(ไม่บังคับ — ใช้สรุปร่วมกับ Offline Whisper ได้)'}
                            </span>
                          </label>
                          <input
                            id="cfg-gkey-adv"
                            type="password"
                            className="ms-input"
                            value={draft.geminiApiKey}
                            onChange={(e) => onChange({ ...draft, geminiApiKey: e.target.value })}
                            placeholder="วาง API Key (AIza...)"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* TAB 2: AUDIO & PERMISSIONS */}
            {activeTab === 'audio' && (
              <>
                {platform === 'darwin' && (
                  <>
                    <div className="ms-settings-row">
                      <div className="ms-settings-row-copy">
                        <div className="ms-settings-status-title">
                          <span
                            className={`ms-status-dot ${micOk ? 'ok' : 'warn'}`}
                            aria-hidden="true"
                          />
                          <span>ไมโครโฟน (Microphone)</span>
                        </div>
                        <div className="ms-settings-row-desc">
                          {micOk ? 'อนุญาตแล้ว — พร้อมบันทึกเสียงของคุณ' : `สถานะปัจจุบัน: ${micPermission}`}
                        </div>
                      </div>
                      <div className="ms-settings-row-actions">
                        <button
                          type="button"
                          className="ms-btn sm"
                          onClick={() => onPermissions('request')}
                        >
                          {micOk ? 'ขอสิทธิ์ใหม่' : 'ขอสิทธิ์'}
                        </button>
                        <button
                          type="button"
                          className="ms-btn sm"
                          onClick={() => onPermissions('open_mic')}
                        >
                          เปิดตั้งค่า
                        </button>
                      </div>
                    </div>

                    <div className="ms-divider" />

                    <div className="ms-settings-row">
                      <div className="ms-settings-row-copy">
                        <div className="ms-settings-status-title">
                          <span
                            className={`ms-status-dot ${screenPermission ? 'ok' : 'warn'}`}
                            aria-hidden="true"
                          />
                          <span>เสียงระบบ (Screen &amp; System Audio)</span>
                        </div>
                        <div className="ms-settings-row-desc">
                          {screenPermission
                            ? 'อนุญาตแล้ว — จับเสียง Zoom / Meet / Teams ได้ทันที'
                            : 'จำเป็นสำหรับอัดเสียงผู้ร่วมประชุมโดยไม่ลงไดรเวอร์เสริม'}
                        </div>
                      </div>
                      <div className="ms-settings-row-actions">
                        <button
                          type="button"
                          className="ms-btn sm"
                          onClick={() => onPermissions('reset')}
                          title="ล้างสิทธิ์เก่าที่ค้างอยู่แล้วขอใหม่"
                        >
                          รีเซ็ต
                        </button>
                        <button
                          type="button"
                          className="ms-btn sm"
                          onClick={() => onPermissions('open_screen')}
                        >
                          เปิดตั้งค่า
                        </button>
                      </div>
                    </div>

                    <div className="ms-divider" />
                  </>
                )}

                {platform === 'win32' && (
                  <>
                    <div className="ms-settings-row">
                      <div className="ms-settings-row-copy">
                        <div className="ms-settings-status-title">
                          <span
                            className={`ms-status-dot ${micOk && screenPermission ? 'ok' : 'warn'}`}
                            aria-hidden="true"
                          />
                          <span>Windows Audio (WASAPI Loopback)</span>
                        </div>
                        <div className="ms-settings-row-desc">
                          Mic: {micPermission} · System Audio:{' '}
                          {screenPermission ? 'พร้อมใช้งาน' : 'ไม่พบอุปกรณ์เสียงออก'}
                        </div>
                      </div>
                      <div className="ms-settings-row-actions">
                        <button
                          type="button"
                          className="ms-btn sm"
                          onClick={() => onPermissions('open_mic')}
                        >
                          Mic Privacy
                        </button>
                        <button
                          type="button"
                          className="ms-btn sm"
                          onClick={() => onPermissions('open_screen')}
                        >
                          Sound Settings
                        </button>
                      </div>
                    </div>
                    <div className="ms-divider" />
                  </>
                )}

                <div className="ms-settings-block">
                  <div className="ms-settings-row">
                    <div className="ms-settings-row-copy">
                      <div className="ms-settings-row-title">ขนาดช่วงไฟล์เสียง (Chunk)</div>
                      <div className="ms-settings-row-desc">
                        แบ่งไฟล์เป็นช่วง ป้องกันไฟล์เสียเมื่อประชุมนาน
                      </div>
                    </div>
                    <div className="ms-settings-seg-compact" role="radiogroup" aria-label="ขนาดช่วงไฟล์เสียง">
                      {CHUNK_PRESETS.map((p) => {
                        const active = !customChunkMode && draft.chunkSeconds === p.sec;
                        return (
                          <button
                            key={p.sec}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`ms-settings-seg-btn ${active ? 'active' : ''}`}
                            onClick={() => {
                              setCustomChunkMode(false);
                              onChange({ ...draft, chunkSeconds: p.sec });
                            }}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={customChunkMode}
                        className={`ms-settings-seg-btn ${customChunkMode ? 'active' : ''}`}
                        onClick={() => setCustomChunkMode(true)}
                      >
                        กำหนดเอง
                      </button>
                    </div>
                  </div>

                  {customChunkMode && (
                    <div className="ms-settings-inline-custom">
                      <label className="ms-field-hint" htmlFor="cfg-chunk">
                        ความยาวต่อช่วง (30–1800 วินาที)
                      </label>
                      <input
                        id="cfg-chunk"
                        type="number"
                        min={30}
                        max={1800}
                        className="ms-input mono ms-settings-num-input"
                        value={draft.chunkSeconds}
                        onChange={(e) =>
                          onChange({ ...draft, chunkSeconds: Number(e.target.value) || 300 })
                        }
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            {/* TAB 3: LIVE MODE */}
            {activeTab === 'live' && (
              <>
                <div className="ms-settings-block">
                  <span className="ms-settings-label" id="cfg-live-preset-label">
                    ความเร็วการอัปเดตสรุปสด
                  </span>
                  <div
                    className="ms-settings-seg-bar"
                    role="radiogroup"
                    aria-labelledby="cfg-live-preset-label"
                  >
                    {(
                      [
                        { id: 'fast', label: 'เร็ว' },
                        { id: 'balanced', label: 'สมดุล' },
                        { id: 'saver', label: 'ประหยัดโควตา' },
                        { id: 'custom', label: 'กำหนดเอง' },
                      ] as const
                    ).map((opt) => {
                      const active = draft.liveSpeedPreset === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`ms-settings-seg-btn ${active ? 'active' : ''}`}
                          onClick={() => {
                            if (opt.id === 'custom') {
                              onChange({ ...draft, liveSpeedPreset: 'custom' });
                            } else {
                              const vals = LIVE_PRESET_VALUES[opt.id];
                              onChange({
                                ...draft,
                                liveSpeedPreset: opt.id,
                                liveChunkSecondsFast: vals.liveChunkSecondsFast,
                                liveChunkSecondsNative: vals.liveChunkSecondsNative,
                                liveSummaryEveryChunks: vals.liveSummaryEveryChunks,
                              });
                            }
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="ms-settings-row-desc">
                    {draft.liveSpeedPreset === 'custom'
                      ? `กำหนดเอง · Whisper/Gemini ${draft.liveChunkSecondsFast} วิ · agy ${draft.liveChunkSecondsNative} วิ · สรุปทุก ${draft.liveSummaryEveryChunks} ช่วง`
                      : LIVE_PRESET_VALUES[draft.liveSpeedPreset].desc}
                  </p>
                </div>

                {draft.liveSpeedPreset === 'custom' && (
                  <div className="ms-live-cfg-grid">
                    <div>
                      <label className="ms-field-hint" htmlFor="cfg-live-fast">
                        Whisper / Gemini (วินาที)
                      </label>
                      <input
                        id="cfg-live-fast"
                        type="number"
                        min={15}
                        max={300}
                        className="ms-input mono"
                        value={draft.liveChunkSecondsFast}
                        onChange={(e) =>
                          onChange({
                            ...draft,
                            liveSpeedPreset: 'custom',
                            liveChunkSecondsFast: Number(e.target.value) || 30,
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className="ms-field-hint" htmlFor="cfg-live-native">
                        Antigravity Native (วินาที)
                      </label>
                      <input
                        id="cfg-live-native"
                        type="number"
                        min={30}
                        max={600}
                        className="ms-input mono"
                        value={draft.liveChunkSecondsNative}
                        onChange={(e) =>
                          onChange({
                            ...draft,
                            liveSpeedPreset: 'custom',
                            liveChunkSecondsNative: Number(e.target.value) || 60,
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className="ms-field-hint" htmlFor="cfg-live-every">
                        สรุปทุกกี่ช่วง
                      </label>
                      <input
                        id="cfg-live-every"
                        type="number"
                        min={1}
                        max={10}
                        className="ms-input mono"
                        value={draft.liveSummaryEveryChunks}
                        onChange={(e) =>
                          onChange({
                            ...draft,
                            liveSpeedPreset: 'custom',
                            liveSummaryEveryChunks: Number(e.target.value) || 2,
                          })
                        }
                      />
                    </div>
                  </div>
                )}

                <div className="ms-divider" />

                <div className="ms-settings-row ms-settings-row--inline-narrow">
                  <div className="ms-settings-row-copy">
                    <div className="ms-settings-row-title">
                      เรียบเรียงสรุปฉบับสมบูรณ์อัตโนมัติ (Final Polish)
                    </div>
                    <div className="ms-settings-row-desc">
                      ปรับแต่งเอกสาร MOM และสร้างรายงาน PDF ทันทีหลังกดหยุดอัดเสียง
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.liveAutoFinalPolish}
                    aria-label="เรียบเรียงสรุปฉบับสมบูรณ์อัตโนมัติ"
                    className={`ms-switch ${draft.liveAutoFinalPolish ? 'on' : ''}`}
                    onClick={() =>
                      onChange({ ...draft, liveAutoFinalPolish: !draft.liveAutoFinalPolish })
                    }
                  >
                    <span className="ms-switch-thumb" />
                  </button>
                </div>

                <div className="ms-divider" />

                <div className="ms-field">
                  <label className="ms-field-label" htmlFor="cfg-live-agy-model">
                    โมเดล agy สำหรับ Live Draft{' '}
                    <span className="ms-field-hint">(ไม่บังคับ — แนะนำรุ่นเร็ว)</span>
                  </label>
                  <input
                    id="cfg-live-agy-model"
                    className="ms-input"
                    value={draft.liveAgyCliModel}
                    onChange={(e) => onChange({ ...draft, liveAgyCliModel: e.target.value })}
                    placeholder="เว้นว่างเพื่อใช้โมเดลเดียวกับ agy หลัก"
                  />
                </div>
              </>
            )}

            {/* TAB 4: PDF BRANDING */}
            {activeTab === 'pdf' && (
              <>
                <div className="ms-pdf-mini-preview" aria-label="ตัวอย่างหัวรายงาน PDF">
                  <div className="ms-pdf-mini-head">
                    <span className="ms-pdf-mini-org">
                      {draft.pdfOrgName.trim() || 'Along Meeting'}
                    </span>
                    <span className="ms-pdf-mini-engine">
                      {pdfEngineName || detectedPdfBrowser || 'Built-in PDF Engine'}
                    </span>
                  </div>
                  <div className="ms-pdf-mini-foot">
                    <span>
                      {draft.pdfFooterText.trim() || 'Generated by Along Meeting · Executive A4 PDF'}
                    </span>
                    {draft.pdfLogoPath.trim() && (
                      <span className="mono">{draft.pdfLogoPath.split(/[\\/]/).pop()}</span>
                    )}
                  </div>
                </div>

                <div className="ms-field">
                  <label className="ms-field-label" htmlFor="cfg-pdf-org">
                    ชื่อองค์กร / ทีม
                  </label>
                  <input
                    id="cfg-pdf-org"
                    className="ms-input"
                    value={draft.pdfOrgName}
                    onChange={(e) => onChange({ ...draft, pdfOrgName: e.target.value })}
                    placeholder="เช่น One Geo Survey Co., Ltd. (ไม่บังคับ)"
                  />
                </div>

                <div className="ms-field">
                  <label className="ms-field-label" htmlFor="cfg-pdf-logo">
                    โลโก้องค์กร{' '}
                    <span className="ms-field-hint">(PNG, JPG, SVG ไม่เกิน 2 MB)</span>
                  </label>
                  <div className="ms-settings-input-row">
                    <input
                      id="cfg-pdf-logo"
                      className="ms-input mono"
                      value={draft.pdfLogoPath}
                      onChange={(e) => onChange({ ...draft, pdfLogoPath: e.target.value })}
                      placeholder="/path/to/logo.png"
                    />
                    {onPickLogo && (
                      <button
                        type="button"
                        className="ms-btn sm"
                        disabled={busy}
                        onClick={onPickLogo}
                      >
                        เลือกไฟล์
                      </button>
                    )}
                    {draft.pdfLogoPath && (
                      <button
                        type="button"
                        className="ms-btn sm"
                        disabled={busy}
                        onClick={() => onChange({ ...draft, pdfLogoPath: '' })}
                      >
                        ล้าง
                      </button>
                    )}
                  </div>
                </div>

                <div className="ms-field">
                  <label className="ms-field-label" htmlFor="cfg-pdf-footer">
                    ข้อความท้ายกระดาษ
                  </label>
                  <input
                    id="cfg-pdf-footer"
                    className="ms-input"
                    value={draft.pdfFooterText}
                    onChange={(e) => onChange({ ...draft, pdfFooterText: e.target.value })}
                    placeholder="เช่น Confidential — Internal Use Only"
                  />
                </div>
              </>
            )}
          </div>

          <footer className="ms-settings-foot">
            <div className="ms-settings-foot-status">
              {isDirty && (
                <>
                  <span className="ms-status-dot warn" aria-hidden="true" />
                  <span>มีการเปลี่ยนแปลงที่ยังไม่บันทึก</span>
                </>
              )}
            </div>
            <div className="ms-settings-foot-actions">
              <button type="button" className="ms-btn" onClick={onCancel}>
                ยกเลิก
              </button>
              <button type="button" className="ms-btn primary" disabled={busy} onClick={onSave}>
                บันทึก
              </button>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
