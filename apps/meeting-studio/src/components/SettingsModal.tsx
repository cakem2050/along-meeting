import { useEffect } from 'react';
import { CloseIcon } from './Icons';

export interface SettingsDraft {
  defaultEngine: string;
  defaultSource: string;
  defaultTemplate: string;
  defaultLanguage: string;
  chunkSeconds: number;
  whisperBinaryPath: string;
  whisperModelPath: string;
  agyCliPath: string;
  agyCliModel: string;
  geminiApiKey: string;
  geminiModel: string;
  antigravityModel: string;
  pdfOrgName: string;
  pdfLogoPath: string;
  pdfFooterText: string;
}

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
  busy: boolean;
  onChange: (next: SettingsDraft) => void;
  onPermissions: (action: 'request' | 'open_mic' | 'open_screen') => void;
  onSetupAgy?: (action: 'auto' | 'login' | 'check') => void;
  onPickLogo?: () => void;
  onSave: () => void;
  onCancel: () => void;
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
  busy,
  onChange,
  onPermissions,
  onSetupAgy,
  onPickLogo,
  onSave,
  onCancel,
}: SettingsModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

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
      <div className="ms-modal">
        <div className="ms-modal-head">
          <h2 className="ms-modal-title">ตั้งค่า</h2>
          <button type="button" className="ms-icon-btn" aria-label="ยกเลิก" onClick={onCancel}>
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="ms-modal-body">
          {platform === 'darwin' && (
            <>
              <div className="ms-field">
                <span className="ms-field-label">สิทธิ์ macOS Audio</span>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--ms-ink-2)' }}>
                  <span>
                    Mic: {micPermission} · System Audio: {screenPermission ? 'อนุญาตแล้ว' : 'ยังไม่อนุญาต'}
                  </span>
                  <span style={{ display: 'inline-flex', gap: 6 }}>
                    <button type="button" className="ms-btn sm" onClick={() => onPermissions('request')}>
                      ขอสิทธิ์
                    </button>
                    <button type="button" className="ms-btn sm" onClick={() => onPermissions('open_screen')}>
                      System Settings
                    </button>
                  </span>
                </div>
              </div>
              <div className="ms-divider" />
            </>
          )}
          {platform === 'win32' && (
            <>
              <div className="ms-field">
                <span className="ms-field-label">สิทธิ์ Windows Audio (WASAPI Loopback)</span>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--ms-ink-2)' }}>
                  <span>
                    Mic: {micPermission} · System Audio: {screenPermission ? 'พร้อมใช้งาน (ไม่ต้องขอสิทธิ์เพิ่ม)' : 'ไม่พบอุปกรณ์เสียงออก'}
                  </span>
                  <span style={{ display: 'inline-flex', gap: 6 }}>
                    <button type="button" className="ms-btn sm" onClick={() => onPermissions('open_mic')}>
                      Microphone Privacy
                    </button>
                    <button type="button" className="ms-btn sm" onClick={() => onPermissions('open_screen')}>
                      Sound Settings
                    </button>
                  </span>
                </div>
              </div>
              <div className="ms-divider" />
            </>
          )}

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-engine">
              โหมดถอดเสียงเริ่มต้น
            </label>
            <select
              id="cfg-engine"
              className="ms-select"
              value={draft.defaultEngine}
              onChange={(e) => onChange({ ...draft, defaultEngine: e.target.value })}
            >
              <option value="antigravity_native">Antigravity Native (ค่าเริ่มต้น — Zero-Config)</option>
              <option value="local_whisper">Local Offline (whisper.cpp)</option>
              <option value="gemini_api">Gemini API (Optional)</option>
            </select>
          </div>

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-agy-model">
              โมเดล Antigravity (agy CLI / Background){' '}
              <span className="ms-field-hint">(ใช้สำหรับรันวิเคราะห์และสรุปอัตโนมัติโดยไม่ต้องเปิดแชท)</span>
            </label>
            <select
              id="cfg-agy-model"
              className="ms-select"
              value={draft.antigravityModel}
              onChange={(e) => onChange({ ...draft, antigravityModel: e.target.value })}
            >
              <option value="pro">Pro (แนะนำ — แม่นยำสูงสุดสำหรับเสียงไทย/อังกฤษ)</option>
              <option value="flash">Flash (เร็วและประหยัดโควต้า)</option>
            </select>
          </div>

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-agy-cli">
              Antigravity CLI (`agy`){' '}
              <span className="ms-field-hint">
                ({detectedAgyCli ? `พร้อมใช้งาน: ${detectedAgyCli}` : 'ยังไม่พบในเครื่อง'})
              </span>
            </label>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                id="cfg-agy-cli"
                className="ms-input mono"
                style={{ flex: 1, minWidth: 160 }}
                value={draft.agyCliPath}
                onChange={(e) => onChange({ ...draft, agyCliPath: e.target.value })}
                placeholder={
                  platform === 'win32'
                    ? 'เว้นว่างเพื่อใช้ Auto-Detect (agy.exe)'
                    : 'เว้นว่างเพื่อใช้ Auto-Detect (~/.local/bin/agy)'
                }
              />
              {onSetupAgy && (
                <>
                  <button
                    type="button"
                    className="ms-btn sm primary"
                    disabled={busy}
                    onClick={() => onSetupAgy(detectedAgyCli ? 'login' : 'auto')}
                  >
                    {detectedAgyCli ? 'ล็อกอิน agy' : 'ติดตั้ง & ล็อกอิน agy'}
                  </button>
                  <button
                    type="button"
                    className="ms-btn sm"
                    disabled={busy}
                    onClick={() => onSetupAgy('check')}
                  >
                    ตรวจสอบ
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-agy-cli-model">
              โมเดล agy CLI{' '}
              <span className="ms-field-hint">(ไม่บังคับ — เว้นว่างเพื่อใช้โมเดลเริ่มต้นของ agy CLI)</span>
            </label>
            <input
              id="cfg-agy-cli-model"
              className="ms-input mono"
              value={draft.agyCliModel}
              onChange={(e) => onChange({ ...draft, agyCliModel: e.target.value })}
              placeholder="เว้นว่าง = ค่าเริ่มต้นของ agy (หรือระบุชื่อเต็ม เช่น Gemini 4 Neon (High))"
            />
          </div>

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-chunk">
              ขนาด Chunk กันไฟล์เสีย (วินาที)
            </label>
            <input
              id="cfg-chunk"
              type="number"
              min={30}
              max={1800}
              className="ms-input mono"
              value={draft.chunkSeconds}
              onChange={(e) =>
                onChange({ ...draft, chunkSeconds: Number(e.target.value) || 300 })
              }
            />
          </div>

          <div className="ms-divider" />

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-wbin">
              Whisper CLI{' '}
              <span className="ms-field-hint">({detectedWhisperBinary || 'ยังไม่พบ — รัน npm run setup'})</span>
            </label>
            <input
              id="cfg-wbin"
              className="ms-input mono"
              value={draft.whisperBinaryPath}
              onChange={(e) => onChange({ ...draft, whisperBinaryPath: e.target.value })}
              placeholder="เว้นว่างเพื่อใช้ Auto-Detect"
            />
          </div>

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-wmodel">
              Whisper Model{' '}
              <span className="ms-field-hint">({detectedWhisperModel ? 'พร้อมใช้งาน' : 'ยังไม่พบโมเดล'})</span>
            </label>
            <input
              id="cfg-wmodel"
              className="ms-input mono"
              value={draft.whisperModelPath}
              onChange={(e) => onChange({ ...draft, whisperModelPath: e.target.value })}
              placeholder="เว้นว่างเพื่อใช้ ggml-large-v3-turbo-q5_0.bin"
            />
          </div>

          <div className="ms-divider" />

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-gkey">
              Gemini API Key <span className="ms-field-hint">(ไม่จำเป็นสำหรับ Offline / Native)</span>
            </label>
            <input
              id="cfg-gkey"
              type="password"
              className="ms-input mono"
              value={draft.geminiApiKey}
              onChange={(e) => onChange({ ...draft, geminiApiKey: e.target.value })}
              placeholder="AIza..."
            />
          </div>

          <div className="ms-divider" />

          <div className="ms-field">
            <label className="ms-field-label" htmlFor="cfg-pdf-org">
              รายงาน PDF — ชื่อองค์กร / ทีม{' '}
              <span className="ms-field-hint">
                (เอนจิน: {pdfEngineName || detectedPdfBrowser || 'Built-in PDF Engine · ไม่ต้องใช้เบราว์เซอร์'})
              </span>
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
              โลโก้องค์กรในหัวรายงาน PDF{' '}
              <span className="ms-field-hint">(PNG, JPG, SVG — ไม่บังคับ)</span>
            </label>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                id="cfg-pdf-logo"
                className="ms-input mono"
                style={{ flex: 1, minWidth: 0 }}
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
                  เลือกไฟล์รูป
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
              ข้อความท้ายกระดาษ PDF <span className="ms-field-hint">(ไม่บังคับ)</span>
            </label>
            <input
              id="cfg-pdf-footer"
              className="ms-input"
              value={draft.pdfFooterText}
              onChange={(e) => onChange({ ...draft, pdfFooterText: e.target.value })}
              placeholder="เช่น Confidential — Internal Use Only"
            />
          </div>
        </div>

        <div className="ms-modal-foot">
          <button type="button" className="ms-btn" onClick={onCancel}>
            ยกเลิก
          </button>
          <button type="button" className="ms-btn primary" disabled={busy} onClick={onSave}>
            บันทึก
          </button>
        </div>
      </div>
    </div>
  );
}
