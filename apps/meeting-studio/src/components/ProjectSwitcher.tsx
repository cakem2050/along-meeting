import { useEffect, useRef, useState } from 'react';
import type { BrowseDirsResult, RecentProject } from '../schema/meeting-schema';
import {
  AlertIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  FolderIcon,
  FolderOpenIcon,
  PinIcon,
} from './Icons';

interface ProjectSwitcherProps {
  projectPath: string;
  recentProjects: RecentProject[];
  platform?: string;
  isRecording: boolean;
  busy: boolean;
  onSelectProject: (projectPath: string) => Promise<boolean>;
  onPickNativeFolder: () => Promise<{ status: string; message?: string | null }>;
  onBrowseDirs: (dirPath?: string) => Promise<BrowseDirsResult | null>;
  onManageProject: (action: 'pin' | 'unpin' | 'remove', projectPath: string) => Promise<void>;
  onRevealFolder: (projectPath?: string) => Promise<void>;
}

function projectDisplayName(fullPath: string): string {
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || fullPath || 'Workspace';
}

function abbreviatePath(fullPath: string): string {
  const normalized = fullPath.replace(/^\/Users\/[^/]+/, '~').replace(/^C:\\Users\\[^\\]+/i, '~');
  if (normalized.length <= 42) return normalized;
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 3) return normalized;
  return `${parts[0]}/…/${parts.slice(-2).join('/')}`;
}

export function ProjectSwitcher({
  projectPath,
  recentProjects,
  platform = 'darwin',
  isRecording,
  busy,
  onSelectProject,
  onPickNativeFolder,
  onBrowseDirs,
  onManageProject,
  onRevealFolder,
}: ProjectSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [manualPath, setManualPath] = useState(projectPath);
  const [browseMode, setBrowseMode] = useState(false);
  const [browseData, setBrowseData] = useState<BrowseDirsResult | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [pickerNotice, setPickerNotice] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setManualPath(projectPath);
  }, [projectPath]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const loadBrowse = async (dirPath?: string) => {
    setBrowseLoading(true);
    setPickerNotice(null);
    try {
      const res = await onBrowseDirs(dirPath || projectPath);
      if (res) {
        setBrowseData(res);
        setBrowseMode(true);
      }
    } finally {
      setBrowseLoading(false);
    }
  };

  const handleNativePick = async () => {
    if (isRecording || busy) return;
    setPickerNotice(null);
    const res = await onPickNativeFolder();
    if (res.status === 'picked') {
      setOpen(false);
      setBrowseMode(false);
    } else if (res.status === 'unsupported') {
      const pickerFallback =
        platform === 'win32'
          ? 'ไม่สามารถเปิดหน้าต่าง Explorer ได้ — สลับไปยังตัวเลือกโฟลเดอร์ในแอป'
          : platform === 'darwin'
            ? 'ไม่สามารถเปิดหน้าต่าง Finder ได้ — สลับไปยังตัวเลือกโฟลเดอร์ในแอป'
            : 'ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ได้ — สลับไปยังตัวเลือกโฟลเดอร์ในแอป';
      setPickerNotice(res.message || pickerFallback);
      await loadBrowse(projectPath);
    } else if (res.status === 'error' && res.message) {
      setPickerNotice(res.message);
    }
  };

  const handleSelect = async (targetPath: string) => {
    if (isRecording || busy) return;
    const ok = await onSelectProject(targetPath);
    if (ok) {
      setOpen(false);
      setBrowseMode(false);
      setPickerNotice(null);
    }
  };

  const currentName = projectDisplayName(projectPath);

  return (
    <div className="ms-project-switcher" ref={containerRef}>
      <button
        type="button"
        className={`ms-project-pill ${open ? 'open' : ''}`}
        title={projectPath || 'เลือกโปรเจกต์'}
        aria-label={`เปลี่ยนโปรเจกต์ (ปัจจุบัน: ${currentName})`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen((v) => !v);
          setPickerNotice(null);
        }}
      >
        <FolderIcon size={13} />
        <span className="ms-project-pill-name">{currentName}</span>
        <ChevronDownIcon size={12} className="ms-project-pill-caret" />
      </button>

      {open && (
        <div className="ms-project-popover" role="dialog" aria-label="สลับโปรเจกต์และเปิดโฟลเดอร์">
          {isRecording && (
            <div className="ms-project-guard" role="status">
              <AlertIcon size={13} />
              <span>กำลังอัดเสียงอยู่ — หยุดการอัดก่อนเปลี่ยนโปรเจกต์</span>
            </div>
          )}

          {/* Action Bar */}
          <div className="ms-project-actions">
            <button
              type="button"
              className="ms-btn sm primary"
              style={{ flex: 1 }}
              disabled={isRecording || busy}
              onClick={() => void handleNativePick()}
            >
              <FolderOpenIcon size={13} />
              เปิดโฟลเดอร์…
            </button>
            <button
              type="button"
              className="ms-btn sm"
              disabled={busy}
              title={
                platform === 'win32'
                  ? 'เปิดโฟลเดอร์ประชุมใน Explorer'
                  : platform === 'darwin'
                    ? 'เปิดโฟลเดอร์ประชุมใน Finder'
                    : 'เปิดโฟลเดอร์ประชุม'
              }
              onClick={() => {
                void onRevealFolder(projectPath);
              }}
            >
              <ArrowUpRightIcon size={13} />
              {platform === 'win32' ? 'Explorer' : platform === 'darwin' ? 'Finder' : 'โฟลเดอร์'}
            </button>
            <button
              type="button"
              className={`ms-btn sm ${browseMode ? 'active' : ''}`}
              disabled={isRecording || busy || browseLoading}
              title="เรียกดูโฟลเดอร์ในแอป"
              onClick={() => {
                if (browseMode) {
                  setBrowseMode(false);
                } else {
                  void loadBrowse(projectPath);
                }
              }}
            >
              {browseMode ? 'รายการล่าสุด' : 'เรียกดูในแอป'}
            </button>
          </div>

          {pickerNotice && <div className="ms-project-notice">{pickerNotice}</div>}

          {!browseMode ? (
            <>
              {/* Recent & Pinned Projects */}
              <div className="ms-project-section-head">
                <span>โปรเจกต์ที่เคยเปิด ({recentProjects.length})</span>
              </div>

              {recentProjects.length === 0 ? (
                <div className="ms-project-empty">
                  ยังไม่มีประวัติโปรเจกต์ — กด “เปิดโฟลเดอร์…” เพื่อเริ่มต้น
                </div>
              ) : (
                <ul className="ms-project-list">
                  {recentProjects.map((proj) => {
                    const disabled = isRecording || busy || !proj.exists;
                    return (
                      <li
                        key={proj.path}
                        className={`ms-project-item ${proj.isCurrent ? 'current' : ''} ${!proj.exists ? 'missing' : ''}`}
                      >
                        <button
                          type="button"
                          className="ms-project-item-main"
                          disabled={disabled}
                          title={proj.path}
                          onClick={() => void handleSelect(proj.path)}
                        >
                          <div className="ms-project-item-top">
                            <span className="ms-project-item-name">
                              {proj.isCurrent && <CheckIcon size={12} className="ms-project-check" />}
                              {proj.name}
                            </span>
                            {proj.exists ? (
                              <span className="ms-project-count">
                                {proj.meetingCount > 0 ? `${proj.meetingCount} ประชุม` : 'ว่าง'}
                              </span>
                            ) : (
                              <span className="ms-project-missing-badge">ไม่พบโฟลเดอร์</span>
                            )}
                          </div>
                          <div className="ms-project-item-path">{abbreviatePath(proj.path)}</div>
                        </button>

                        <div className="ms-project-item-ops">
                          <button
                            type="button"
                            className={`ms-icon-btn sm ${proj.pinned ? 'pinned' : ''}`}
                            aria-label={proj.pinned ? `เลิกปักหมุด ${proj.name}` : `ปักหมุด ${proj.name}`}
                            title={proj.pinned ? 'เลิกปักหมุด' : 'ปักหมุดไว้ด้านบน'}
                            disabled={busy}
                            onClick={() =>
                              void onManageProject(proj.pinned ? 'unpin' : 'pin', proj.path)
                            }
                          >
                            <PinIcon size={12} filled={proj.pinned} />
                          </button>
                          <button
                            type="button"
                            className="ms-icon-btn sm"
                            aria-label={`ลบ ${proj.name} ออกจากรายการ`}
                            title="ลบออกจากรายการล่าสุด"
                            disabled={busy}
                            onClick={() => void onManageProject('remove', proj.path)}
                          >
                            <CloseIcon size={12} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Manual Path Input */}
              <form
                className="ms-project-manual"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = manualPath.trim();
                  if (trimmed) void handleSelect(trimmed);
                }}
              >
                <input
                  aria-label="Workspace path"
                  className="ms-input mono"
                  placeholder="~/Documents/my-project"
                  value={manualPath}
                  disabled={isRecording || busy}
                  onChange={(e) => setManualPath(e.target.value)}
                />
                <button
                  type="submit"
                  className="ms-btn sm"
                  disabled={isRecording || busy || !manualPath.trim()}
                >
                  โหลด
                </button>
              </form>
            </>
          ) : (
            /* In-App Directory Browser Fallback */
            <div className="ms-dir-browser">
              {browseData && (
                <>
                  <div className="ms-dir-shortcuts">
                    {browseData.shortcuts.map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        className="ms-dir-chip"
                        disabled={browseLoading}
                        onClick={() => void loadBrowse(sc.path)}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>
                  <div className="ms-dir-current mono" title={browseData.currentPath}>
                    {abbreviatePath(browseData.currentPath)}
                  </div>
                  {browseData.errorMessage && (
                    <div className="ms-project-notice">{browseData.errorMessage}</div>
                  )}
                  <ul className="ms-dir-list">
                    {browseData.entries.length === 0 ? (
                      <li className="ms-project-empty">ไม่มีโฟลเดอร์ย่อย</li>
                    ) : (
                      browseData.entries.map((entry) => (
                        <li key={entry.path} className="ms-dir-row">
                          <button
                            type="button"
                            className="ms-dir-entry"
                            disabled={browseLoading}
                            onClick={() => void loadBrowse(entry.path)}
                          >
                            <FolderIcon size={13} />
                            <span className="ms-dir-name">{entry.name}</span>
                            {entry.hasMeetings && (
                              <span className="ms-project-count">{entry.meetingCount} ประชุม</span>
                            )}
                          </button>
                        </li>
                      ))
                    )}
                  </ul>
                  <div className="ms-dir-footer">
                    <button
                      type="button"
                      className="ms-btn sm primary"
                      style={{ width: '100%' }}
                      disabled={isRecording || busy || !browseData.ok}
                      onClick={() => void handleSelect(browseData.currentPath)}
                    >
                      เลือกโฟลเดอร์นี้ ({projectDisplayName(browseData.currentPath)})
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
