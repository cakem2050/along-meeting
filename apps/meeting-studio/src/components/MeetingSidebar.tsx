import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { GroupColor, MeetingGroup, MeetingItem } from '../schema/meeting-schema';
import {
  CheckIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  FolderIcon,
  FolderPlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from './Icons';

export type SidebarViewMode = 'groups' | 'timeline';
export type SidebarStatusFilter = 'all' | 'pending' | 'summarized';

export const GROUP_COLOR_OPTIONS: ReadonlyArray<{ id: GroupColor; label: string }> = [
  { id: 'neutral', label: 'เทาเรียบ' },
  { id: 'slate', label: 'สเลท' },
  { id: 'blue', label: 'น้ำเงิน' },
  { id: 'emerald', label: 'เขียว' },
  { id: 'amber', label: 'เหลืองอำพัน' },
  { id: 'rose', label: 'แดงกุหลาบ' },
  { id: 'violet', label: 'ม่วง' },
  { id: 'teal', label: 'เขียวน้ำทะเล' },
];

const DEFAULT_SIDEBAR_WIDTH = 264;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 380;
const STORAGE_WIDTH_KEY = 'along-meeting.sidebarWidth';
const STORAGE_VIEW_KEY = 'along-meeting.sidebarViewMode';
const STORAGE_COLLAPSE_PREFIX = 'along-meeting.collapsedSections::';

const MIME_MEETING_ID = 'application/x-along-meeting-id';
const MIME_GROUP_ID = 'application/x-along-group-id';

function safeStorageGet(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage quota/privacy errors
  }
}

function clampWidth(val: number): number {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(val)));
}

function classifyTimeBucket(iso: string, now: Date): 'today' | 'week' | 'month' | 'older' {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'older';
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dtDay = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const diffDays = Math.floor((startOfToday - dtDay) / 86_400_000);
  if (diffDays <= 0) return 'today';
  if (diffDays < 7) return 'week';
  if (dt.getFullYear() === now.getFullYear() && dt.getMonth() === now.getMonth()) return 'month';
  if (diffDays < 30) return 'month';
  return 'older';
}

const TIME_BUCKET_LABELS: Record<'today' | 'week' | 'month' | 'older', string> = {
  today: 'วันนี้',
  week: 'สัปดาห์นี้',
  month: 'เดือนนี้',
  older: 'เก่ากว่านี้',
};

export interface MeetingSidebarProps {
  open: boolean;
  projectPath: string;
  groups: MeetingGroup[];
  meetings: MeetingItem[];
  selectedMeetingId: string | null;
  stageMode: 'meeting' | 'new_session';
  busyAction: string | null;
  onSelectMeeting: (meetingId: string) => void;
  onNewMeeting: (groupId?: string | null) => void;
  onRenameMeeting: (meetingId: string, nextTitle: string) => Promise<void> | void;
  onMoveMeeting: (meetingId: string, groupId: string | null) => Promise<void> | void;
  onTogglePinMeeting: (meetingId: string, pinned: boolean) => Promise<void> | void;
  onDeleteMeeting: (meetingId: string) => Promise<void> | void;
  onCreateGroup: (name: string, color: GroupColor) => Promise<void> | void;
  onUpdateGroup: (groupId: string, patch: { name?: string; color?: GroupColor }) => Promise<void> | void;
  onDeleteGroup: (groupId: string) => Promise<void> | void;
  onReorderGroups: (orderedIds: string[]) => Promise<void> | void;
  onBulkUpdate: (
    meetingIds: string[],
    patch: { groupId?: string | null; pinned?: boolean }
  ) => Promise<void> | void;
  formatDate: (iso: string) => string;
  formatTime: (sec: number) => string;
}

export function MeetingSidebar({
  open,
  projectPath,
  groups,
  meetings,
  selectedMeetingId,
  stageMode,
  busyAction,
  onSelectMeeting,
  onNewMeeting,
  onRenameMeeting,
  onMoveMeeting,
  onTogglePinMeeting,
  onDeleteMeeting,
  onCreateGroup,
  onUpdateGroup,
  onDeleteGroup,
  onReorderGroups,
  onBulkUpdate,
  formatDate,
  formatTime,
}: MeetingSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<SidebarStatusFilter>('all');
  const [viewMode, setViewMode] = useState<SidebarViewMode>(() => {
    const saved = safeStorageGet(STORAGE_VIEW_KEY);
    return saved === 'timeline' ? 'timeline' : 'groups';
  });

  // Resizable width (persisted)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const raw = Number(safeStorageGet(STORAGE_WIDTH_KEY));
    return Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH ? clampWidth(raw) : DEFAULT_SIDEBAR_WIDTH;
  });
  const [isResizing, setIsResizing] = useState(false);

  // Collapsed section keys (persisted per projectPath)
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!projectPath) {
      setCollapsedMap({});
      return;
    }
    const raw = safeStorageGet(`${STORAGE_COLLAPSE_PREFIX}${projectPath}`);
    if (!raw) {
      setCollapsedMap({});
      return;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        setCollapsedMap(parsed as Record<string, boolean>);
      } else {
        setCollapsedMap({});
      }
    } catch {
      setCollapsedMap({});
    }
  }, [projectPath]);

  const toggleSectionCollapse = useCallback(
    (sectionKey: string) => {
      setCollapsedMap((prev) => {
        const next = { ...prev, [sectionKey]: !prev[sectionKey] };
        if (projectPath) {
          safeStorageSet(`${STORAGE_COLLAPSE_PREFIX}${projectPath}`, JSON.stringify(next));
        }
        return next;
      });
    },
    [projectPath]
  );

  // Inline create/edit group states
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState<GroupColor>('neutral');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupColor, setEditGroupColor] = useState<GroupColor>('neutral');
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);

  // Meeting context menu & inline rename states
  const [openMeetingMenuId, setOpenMeetingMenuId] = useState<string | null>(null);
  const [confirmDeleteMeetingId, setConfirmDeleteMeetingId] = useState<string | null>(null);
  const [openGroupMenuId, setOpenGroupMenuId] = useState<string | null>(null);
  const [renamingMeetingId, setRenamingMeetingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Bulk select mode
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkTargetGroup, setBulkTargetGroup] = useState<string>('__choose__');

  // Drag & Drop states
  const [dragMeetingId, setDragMeetingId] = useState<string | null>(null);
  const [dragGroupId, setDragGroupId] = useState<string | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const sidebarRef = useRef<HTMLElement | null>(null);

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!openMeetingMenuId && !openGroupMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.ms-popover-menu') || target?.closest('.ms-menu-trigger')) return;
      setOpenMeetingMenuId(null);
      setOpenGroupMenuId(null);
      setConfirmDeleteMeetingId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMeetingMenuId(null);
        setOpenGroupMenuId(null);
        setConfirmDeleteMeetingId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMeetingMenuId, openGroupMenuId]);

  // Reset bulk selection when project changes
  useEffect(() => {
    setBulkSelectedIds(new Set());
    setBulkMode(false);
    setOpenMeetingMenuId(null);
    setOpenGroupMenuId(null);
    setConfirmDeleteGroupId(null);
    setConfirmDeleteMeetingId(null);
  }, [projectPath]);

  // Resize drag handler
  const handleStartResize = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    setIsResizing(true);

    const handleMove = (ev: MouseEvent) => {
      const next = clampWidth(startWidth + (ev.clientX - startX));
      setSidebarWidth(next);
    };
    const handleUp = (ev: MouseEvent) => {
      const finalWidth = clampWidth(startWidth + (ev.clientX - startX));
      setSidebarWidth(finalWidth);
      safeStorageSet(STORAGE_WIDTH_KEY, String(finalWidth));
      setIsResizing(false);
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
    };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
  };

  const handleToggleViewMode = () => {
    const next: SidebarViewMode = viewMode === 'groups' ? 'timeline' : 'groups';
    setViewMode(next);
    safeStorageSet(STORAGE_VIEW_KEY, next);
  };

  const sortedGroups = useMemo(
    () => [...groups].sort((a, b) => a.order - b.order),
    [groups]
  );

  const groupMap = useMemo(() => {
    const map = new Map<string, MeetingGroup>();
    for (const g of sortedGroups) map.set(g.id, g);
    return map;
  }, [sortedGroups]);

  const isFiltering = Boolean(searchQuery.trim()) || statusFilter !== 'all';

  const filteredMeetings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return meetings.filter((m) => {
      if (statusFilter === 'pending') {
        const needsWork = !m.hasSummary || m.hasPendingAudio || m.summaryStale;
        if (!needsWork) return false;
      } else if (statusFilter === 'summarized') {
        if (!m.hasSummary) return false;
      }
      if (!q) return true;
      if (m.title.toLowerCase().includes(q)) return true;
      if (formatDate(m.createdAt).toLowerCase().includes(q)) return true;
      const grp = m.groupId ? groupMap.get(m.groupId) : undefined;
      if (grp && grp.name.toLowerCase().includes(q)) return true;
      for (const speakerName of Object.values(m.speakers || {})) {
        if (String(speakerName).toLowerCase().includes(q)) return true;
      }
      return false;
    });
  }, [meetings, searchQuery, statusFilter, groupMap, formatDate]);

  // Partition meetings: Pinned (top, exclusive), Ungrouped (below Pinned), Named Groups
  const { pinnedMeetings, ungroupedMeetings, meetingsByGroup, totalGroupCounts } = useMemo(() => {
    const pinned: MeetingItem[] = [];
    const ungrouped: MeetingItem[] = [];
    const byGroup = new Map<string, MeetingItem[]>();
    const totalCounts = new Map<string, number>();

    for (const g of sortedGroups) {
      byGroup.set(g.id, []);
      totalCounts.set(g.id, 0);
    }
    for (const m of meetings) {
      if (m.groupId && totalCounts.has(m.groupId)) {
        totalCounts.set(m.groupId, (totalCounts.get(m.groupId) || 0) + 1);
      }
    }

    for (const m of filteredMeetings) {
      if (m.pinned) {
        pinned.push(m);
        continue;
      }
      if (m.groupId && byGroup.has(m.groupId)) {
        byGroup.get(m.groupId)!.push(m);
      } else {
        ungrouped.push(m);
      }
    }
    return {
      pinnedMeetings: pinned,
      ungroupedMeetings: ungrouped,
      meetingsByGroup: byGroup,
      totalGroupCounts: totalCounts,
    };
  }, [filteredMeetings, meetings, sortedGroups]);

  // Timeline buckets (non-pinned)
  const timelineBuckets = useMemo(() => {
    const now = new Date();
    const order: Array<'today' | 'week' | 'month' | 'older'> = ['today', 'week', 'month', 'older'];
    const map: Record<'today' | 'week' | 'month' | 'older', MeetingItem[]> = {
      today: [],
      week: [],
      month: [],
      older: [],
    };
    for (const m of filteredMeetings) {
      if (m.pinned) continue;
      map[classifyTimeBucket(m.createdAt, now)].push(m);
    }
    return order
      .map((key) => ({ key, label: TIME_BUCKET_LABELS[key], items: map[key] }))
      .filter((b) => b.items.length > 0);
  }, [filteredMeetings]);

  const handleSubmitCreateGroup = async () => {
    const clean = newGroupName.trim();
    if (!clean) return;
    await onCreateGroup(clean, newGroupColor);
    setNewGroupName('');
    setNewGroupColor('neutral');
    setShowCreateGroup(false);
  };

  const handleSubmitEditGroup = async (groupId: string) => {
    const clean = editGroupName.trim();
    if (!clean) return;
    await onUpdateGroup(groupId, { name: clean, color: editGroupColor });
    setEditingGroupId(null);
  };

  const handleCommitInlineRename = async (meeting: MeetingItem) => {
    const clean = renameDraft.trim();
    setRenamingMeetingId(null);
    if (!clean || clean === meeting.title) return;
    await onRenameMeeting(meeting.id, clean);
  };

  // Drag & Drop handlers
  const handleMeetingDragStart = (e: ReactDragEvent<HTMLElement>, meetingId: string) => {
    if (bulkMode || renamingMeetingId) return;
    setDragMeetingId(meetingId);
    setDragGroupId(null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(MIME_MEETING_ID, meetingId);
    e.dataTransfer.setData('text/plain', meetingId);
  };

  const handleGroupDragStart = (e: ReactDragEvent<HTMLElement>, groupId: string) => {
    if (editingGroupId) return;
    setDragGroupId(groupId);
    setDragMeetingId(null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(MIME_GROUP_ID, groupId);
  };

  const handleDragEnd = () => {
    setDragMeetingId(null);
    setDragGroupId(null);
    setDropTargetKey(null);
  };

  const handleSectionDragOver = (e: ReactDragEvent<HTMLElement>, targetKey: string) => {
    const isMeetingDrag = Boolean(dragMeetingId) || e.dataTransfer.types.includes(MIME_MEETING_ID);
    const isGroupDrag = Boolean(dragGroupId) || e.dataTransfer.types.includes(MIME_GROUP_ID);
    if (!isMeetingDrag && !isGroupDrag) return;
    if (isGroupDrag && targetKey === '__ungrouped__') return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropTargetKey !== targetKey) {
      setDropTargetKey(targetKey);
    }
  };

  const handleDropOnUngrouped = async (e: ReactDragEvent<HTMLElement>) => {
    e.preventDefault();
    const droppedMeetingId = dragMeetingId || e.dataTransfer.getData(MIME_MEETING_ID);
    handleDragEnd();
    if (!droppedMeetingId) return;
    const target = meetings.find((m) => m.id === droppedMeetingId);
    if (target && target.groupId !== null) {
      await onMoveMeeting(droppedMeetingId, null);
    }
  };

  const handleDropOnGroup = async (e: ReactDragEvent<HTMLElement>, targetGroupId: string) => {
    e.preventDefault();
    const droppedMeetingId = dragMeetingId || e.dataTransfer.getData(MIME_MEETING_ID);
    const droppedGroupId = dragGroupId || e.dataTransfer.getData(MIME_GROUP_ID);
    handleDragEnd();

    if (droppedMeetingId) {
      const target = meetings.find((m) => m.id === droppedMeetingId);
      if (target && target.groupId !== targetGroupId) {
        await onMoveMeeting(droppedMeetingId, targetGroupId);
      }
      return;
    }

    if (droppedGroupId && droppedGroupId !== targetGroupId) {
      const ids = sortedGroups.map((g) => g.id);
      const fromIdx = ids.indexOf(droppedGroupId);
      const toIdx = ids.indexOf(targetGroupId);
      if (fromIdx !== -1 && toIdx !== -1) {
        const next = [...ids];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        await onReorderGroups(next);
      }
    }
  };

  // Bulk helpers
  const toggleBulkItem = (meetingId: string) => {
    setBulkSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(meetingId)) next.delete(meetingId);
      else next.add(meetingId);
      return next;
    });
  };

  const handleBulkMoveApply = async () => {
    const ids = [...bulkSelectedIds];
    if (ids.length === 0 || bulkTargetGroup === '__choose__') return;
    const groupId = bulkTargetGroup === '__ungrouped__' ? null : bulkTargetGroup;
    await onBulkUpdate(ids, { groupId });
    setBulkSelectedIds(new Set());
    setBulkTargetGroup('__choose__');
    setBulkMode(false);
  };

  const handleBulkPinToggle = async (pinned: boolean) => {
    const ids = [...bulkSelectedIds];
    if (ids.length === 0) return;
    await onBulkUpdate(ids, { pinned });
    setBulkSelectedIds(new Set());
    setBulkMode(false);
  };

  const isSectionCollapsed = (key: string): boolean => {
    if (isFiltering) return false;
    return Boolean(collapsedMap[key]);
  };

  const renderMeetingRow = (m: MeetingItem, opts?: { showGroupBadge?: boolean }) => {
    const isActive = stageMode === 'meeting' && selectedMeetingId === m.id;
    const isMenuOpen = openMeetingMenuId === m.id;
    const isRenaming = renamingMeetingId === m.id;
    const isSelectedBulk = bulkSelectedIds.has(m.id);
    const grp = m.groupId ? groupMap.get(m.groupId) : undefined;
    const dotClass =
      m.status === 'recording'
        ? 'rec'
        : m.hasSummary && !m.hasPendingAudio && !m.summaryStale
          ? 'done'
          : m.hasPendingAudio || m.summaryStale
            ? 'warn'
            : '';

    return (
      <div
        key={m.id}
        className={`ms-list-item-wrap ${isActive ? 'active' : ''} ${
          dragMeetingId === m.id ? 'dragging' : ''
        } ${isMenuOpen ? 'menu-open' : ''}`}
        draggable={!bulkMode && !isRenaming}
        onDragStart={(e) => handleMeetingDragStart(e, m.id)}
        onDragEnd={handleDragEnd}
      >
        {isRenaming ? (
          <div className="ms-list-rename-box">
            <input
              aria-label="เปลี่ยนชื่อการประชุมในแถบซ้าย"
              className="ms-list-rename-input"
              value={renameDraft}
              autoFocus
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCommitInlineRename(m);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setRenamingMeetingId(null);
                }
              }}
              onBlur={() => void handleCommitInlineRename(m)}
            />
          </div>
        ) : (
          <button
            type="button"
            className={`ms-list-item ${isActive ? 'active' : ''} ${bulkMode ? 'bulk' : ''}`}
            onClick={() => {
              if (bulkMode) {
                toggleBulkItem(m.id);
              } else {
                onSelectMeeting(m.id);
              }
            }}
          >
            {bulkMode && (
              <span
                className={`ms-bulk-check ${isSelectedBulk ? 'checked' : ''}`}
                aria-hidden="true"
              >
                {isSelectedBulk && <CheckIcon size={10} />}
              </span>
            )}
            <div className="ms-list-item-body">
              <div className="ms-list-item-title">{m.title}</div>
              <div className="ms-list-item-sub">
                <span className={`ms-list-dot ${dotClass}`} />
                <span>{formatDate(m.createdAt)}</span>
                <span>·</span>
                <span className="ms-ts">{formatTime(m.durationSec)}</span>
                {opts?.showGroupBadge && grp && (
                  <>
                    <span>·</span>
                    <span className="ms-item-group-tag" title={grp.name}>
                      <span className={`ms-grp-dot color-${grp.color}`} />
                      <span className="ms-item-group-tag-name">{grp.name}</span>
                    </span>
                  </>
                )}
              </div>
            </div>
          </button>
        )}

        {!bulkMode && !isRenaming && (
          <button
            type="button"
            className="ms-item-more-btn ms-menu-trigger"
            aria-label={`จัดการการประชุม ${m.title}`}
            aria-expanded={isMenuOpen}
            title="จัดการการประชุม"
            onClick={(e) => {
              e.stopPropagation();
              setOpenGroupMenuId(null);
              setConfirmDeleteMeetingId(null);
              setOpenMeetingMenuId((prev) => (prev === m.id ? null : m.id));
            }}
          >
            <MoreHorizontalIcon size={13} />
          </button>
        )}

        {isMenuOpen && (
          <div className="ms-popover-menu" role="menu" aria-label={`เมนู ${m.title}`}>
            {confirmDeleteMeetingId === m.id ? (
              <div className="ms-menu-confirm">
                <div className="ms-menu-confirm-text">ลบการประชุมและไฟล์ทั้งหมด?</div>
                <div className="ms-menu-confirm-actions">
                  <button
                    type="button"
                    className="ms-btn xs danger"
                    disabled={Boolean(busyAction)}
                    onClick={() => {
                      setOpenMeetingMenuId(null);
                      setConfirmDeleteMeetingId(null);
                      void onDeleteMeeting(m.id);
                    }}
                  >
                    ยืนยันลบ
                  </button>
                  <button
                    type="button"
                    className="ms-btn xs"
                    onClick={() => setConfirmDeleteMeetingId(null)}
                  >
                    ยกเลิก
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="ms-menu-item"
                  onClick={() => {
                    setOpenMeetingMenuId(null);
                    void onTogglePinMeeting(m.id, !m.pinned);
                  }}
                >
                  <PinIcon size={12} filled={m.pinned} />
                  <span>{m.pinned ? 'ถอนหมุด' : 'ปักหมุดไว้บนสุด'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="ms-menu-item"
                  onClick={() => {
                    setOpenMeetingMenuId(null);
                    setRenameDraft(m.title);
                    setRenamingMeetingId(m.id);
                  }}
                >
                  <PencilIcon size={12} />
                  <span>เปลี่ยนชื่อ</span>
                </button>

                <div className="ms-menu-sep" />
                <div className="ms-menu-label">ย้ายไปกลุ่ม</div>
                <button
                  type="button"
                  role="menuitem"
                  className="ms-menu-item"
                  onClick={() => {
                    setOpenMeetingMenuId(null);
                    if (m.groupId !== null) void onMoveMeeting(m.id, null);
                  }}
                >
                  <span className="ms-grp-dot color-neutral muted" />
                  <span className="ms-menu-item-grow">ยังไม่จัดกลุ่ม</span>
                  {!m.groupId && <CheckIcon size={12} />}
                </button>
                {sortedGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    role="menuitem"
                    className="ms-menu-item"
                    onClick={() => {
                      setOpenMeetingMenuId(null);
                      if (m.groupId !== g.id) void onMoveMeeting(m.id, g.id);
                    }}
                  >
                    <span className={`ms-grp-dot color-${g.color}`} />
                    <span className="ms-menu-item-grow">{g.name}</span>
                    {m.groupId === g.id && <CheckIcon size={12} />}
                  </button>
                ))}

                <div className="ms-menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="ms-menu-item danger"
                  onClick={() => setConfirmDeleteMeetingId(m.id)}
                >
                  <TrashIcon size={12} />
                  <span>ลบประชุมนี้</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const showFlatNoGroupList =
    viewMode === 'groups' &&
    sortedGroups.length === 0 &&
    pinnedMeetings.length === 0 &&
    !dragMeetingId;

  const hasVisibleContent =
    filteredMeetings.length > 0 || (viewMode === 'groups' && !isFiltering && sortedGroups.length > 0);

  return (
    <aside
      ref={sidebarRef}
      className={`ms-sidebar ${open ? '' : 'collapsed'} ${isResizing ? 'resizing' : ''}`}
      style={{ width: open ? `${sidebarWidth}px` : undefined }}
      aria-label="คลังประชุม"
    >
      {/* Row 1: Search + New Meeting */}
      <div className="ms-sidebar-top">
        <div className="ms-search-box">
          <span className="ms-search-icon">
            <SearchIcon size={12} />
          </span>
          <input
            aria-label="ค้นหาการประชุม"
            className={`ms-search-input ${searchQuery ? 'has-clear' : ''}`}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาชื่อ กลุ่ม วันที่..."
          />
          {searchQuery && (
            <button
              type="button"
              className="ms-search-clear"
              aria-label="ล้างคำค้นหา"
              onClick={() => setSearchQuery('')}
            >
              <CloseIcon size={11} />
            </button>
          )}
        </div>
        <button
          type="button"
          className="ms-icon-btn"
          title="อัดประชุมใหม่"
          aria-label="อัดประชุมใหม่"
          onClick={() => onNewMeeting(null)}
        >
          <PlusIcon size={15} />
        </button>
      </div>

      {/* Row 2: Compact Filter, View Mode, Bulk Select & New Group */}
      <div className="ms-sidebar-bar">
        <select
          aria-label="กรองตามสถานะ"
          className={`ms-sidebar-filter-select ${statusFilter !== 'all' ? 'active' : ''}`}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as SidebarStatusFilter)}
        >
          <option value="all">ทั้งหมด ({meetings.length})</option>
          <option value="pending">รอสรุป</option>
          <option value="summarized">สรุปแล้ว</option>
        </select>

        <div className="ms-sidebar-bar-actions">
          <button
            type="button"
            className={`ms-mini-icon-btn ${viewMode === 'timeline' ? 'active' : ''}`}
            title={viewMode === 'groups' ? 'สลับดูตามช่วงเวลา' : 'สลับดูตามกลุ่ม'}
            aria-label={viewMode === 'groups' ? 'สลับดูตามช่วงเวลา' : 'สลับดูตามกลุ่ม'}
            onClick={handleToggleViewMode}
          >
            {viewMode === 'groups' ? <ClockIcon size={13} /> : <FolderIcon size={13} />}
          </button>

          <button
            type="button"
            className={`ms-mini-icon-btn ${bulkMode ? 'active' : ''}`}
            title={bulkMode ? 'ออกจากโหมดเลือกหลายรายการ' : 'เลือกหลายรายการเพื่อจัดกลุ่ม'}
            aria-label={bulkMode ? 'ออกจากโหมดเลือกหลายรายการ' : 'เลือกหลายรายการ'}
            disabled={meetings.length === 0}
            onClick={() => {
              setBulkMode((prev) => !prev);
              setBulkSelectedIds(new Set());
              setBulkTargetGroup('__choose__');
              setOpenMeetingMenuId(null);
              setOpenGroupMenuId(null);
            }}
          >
            <CheckSquareIcon size={13} />
          </button>

          <button
            type="button"
            className={`ms-mini-icon-btn ${showCreateGroup ? 'active' : ''}`}
            title="สร้างกลุ่มใหม่"
            aria-label="สร้างกลุ่มใหม่"
            onClick={() => {
              setShowCreateGroup((prev) => !prev);
              setEditingGroupId(null);
              setNewGroupName('');
              setNewGroupColor('neutral');
              if (viewMode !== 'groups') {
                setViewMode('groups');
                safeStorageSet(STORAGE_VIEW_KEY, 'groups');
              }
            }}
          >
            <FolderPlusIcon size={13} />
          </button>
        </div>
      </div>

      {/* Inline New Group Composer */}
      {showCreateGroup && (
        <div className="ms-group-editor" role="region" aria-label="สร้างกลุ่มใหม่">
          <input
            aria-label="ชื่อกลุ่มใหม่"
            className="ms-group-editor-input"
            value={newGroupName}
            autoFocus
            maxLength={80}
            placeholder="ชื่อกลุ่ม เช่น ลูกค้า A, Sprint..."
            onChange={(e) => setNewGroupName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newGroupName.trim()) {
                e.preventDefault();
                void handleSubmitCreateGroup();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setShowCreateGroup(false);
              }
            }}
          />
          <div className="ms-color-picker" role="radiogroup" aria-label="สีกลุ่ม">
            {GROUP_COLOR_OPTIONS.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={newGroupColor === c.id}
                aria-label={c.label}
                title={c.label}
                className={`ms-color-swatch color-${c.id} ${newGroupColor === c.id ? 'selected' : ''}`}
                onClick={() => setNewGroupColor(c.id)}
              />
            ))}
          </div>
          <div className="ms-group-editor-actions">
            <button
              type="button"
              className="ms-btn xs primary"
              disabled={!newGroupName.trim() || Boolean(busyAction)}
              onClick={() => void handleSubmitCreateGroup()}
            >
              สร้างกลุ่ม
            </button>
            <button
              type="button"
              className="ms-btn xs"
              onClick={() => setShowCreateGroup(false)}
            >
              ยกเลิก
            </button>
          </div>
        </div>
      )}

      {/* Bulk Organize Bar */}
      {bulkMode && (
        <div className="ms-bulk-bar" role="region" aria-label="แถบจัดกลุ่มหลายรายการ">
          <div className="ms-bulk-bar-head">
            <span className="ms-bulk-count">เลือกแล้ว {bulkSelectedIds.size} รายการ</span>
            <div className="ms-bulk-head-links">
              <button
                type="button"
                className="ms-link-btn"
                onClick={() => {
                  if (bulkSelectedIds.size === filteredMeetings.length) {
                    setBulkSelectedIds(new Set());
                  } else {
                    setBulkSelectedIds(new Set(filteredMeetings.map((m) => m.id)));
                  }
                }}
              >
                {bulkSelectedIds.size === filteredMeetings.length && filteredMeetings.length > 0
                  ? 'ล้างทั้งหมด'
                  : 'เลือกทั้งหมด'}
              </button>
              <button
                type="button"
                className="ms-link-btn"
                onClick={() => {
                  setBulkMode(false);
                  setBulkSelectedIds(new Set());
                }}
              >
                เสร็จสิ้น
              </button>
            </div>
          </div>

          <div className="ms-bulk-controls">
            <select
              aria-label="กลุ่มปลายทางสำหรับย้ายหลายรายการ"
              className="ms-bulk-select"
              value={bulkTargetGroup}
              onChange={(e) => setBulkTargetGroup(e.target.value)}
            >
              <option value="__choose__">ย้ายไปกลุ่ม...</option>
              <option value="__ungrouped__">ยังไม่จัดกลุ่ม</option>
              {sortedGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ms-btn xs primary"
              disabled={bulkSelectedIds.size === 0 || bulkTargetGroup === '__choose__' || Boolean(busyAction)}
              onClick={() => void handleBulkMoveApply()}
            >
              ย้าย
            </button>
            <button
              type="button"
              className="ms-btn xs"
              title="ปักหมุดรายการที่เลือก"
              disabled={bulkSelectedIds.size === 0 || Boolean(busyAction)}
              onClick={() => void handleBulkPinToggle(true)}
            >
              <PinIcon size={11} />
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Meeting List */}
      <div className="ms-list">
        {!hasVisibleContent ? (
          <div className="ms-list-empty">
            {isFiltering ? (
              <div className="ms-list-empty-stack">
                <span>ไม่พบการประชุมที่ตรงเงื่อนไข</span>
                <button
                  type="button"
                  className="ms-link-btn"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                >
                  ล้างตัวกรอง
                </button>
              </div>
            ) : (
              'ยังไม่มีบันทึกประชุม'
            )}
          </div>
        ) : showFlatNoGroupList ? (
          filteredMeetings.map((m) => renderMeetingRow(m))
        ) : (
          <>
            {/* 1. Pinned Section (Exclusive — never duplicated below) */}
            {pinnedMeetings.length > 0 && (
              <section className="ms-group-section" aria-label="ปักหมุด">
                <div className="ms-group-header-row">
                  <button
                    type="button"
                    className="ms-group-toggle"
                    aria-expanded={!isSectionCollapsed('__pinned__')}
                    onClick={() => toggleSectionCollapse('__pinned__')}
                  >
                    <span className="ms-group-chevron">
                      {isSectionCollapsed('__pinned__') ? (
                        <ChevronRightIcon size={11} />
                      ) : (
                        <ChevronDownIcon size={11} />
                      )}
                    </span>
                    <PinIcon size={11} filled className="ms-pin-section-icon" />
                    <span className="ms-group-name">ปักหมุด</span>
                    <span className="ms-group-count">{pinnedMeetings.length}</span>
                  </button>
                </div>
                {!isSectionCollapsed('__pinned__') && (
                  <div className="ms-group-items">
                    {pinnedMeetings.map((m) => renderMeetingRow(m, { showGroupBadge: true }))}
                  </div>
                )}
              </section>
            )}

            {/* 2. View Mode: Groups */}
            {viewMode === 'groups' && (
              <>
                {/* Ungrouped / Inbox Section (Top, right below Pinned) */}
                {(ungroupedMeetings.length > 0 || (!isFiltering && sortedGroups.length > 0) || Boolean(dragMeetingId)) && (
                  <section
                    className={`ms-group-section ${
                      dropTargetKey === '__ungrouped__' ? 'drop-active' : ''
                    }`}
                    aria-label="ยังไม่จัดกลุ่ม"
                    onDragOver={(e) => handleSectionDragOver(e, '__ungrouped__')}
                    onDragLeave={() => {
                      if (dropTargetKey === '__ungrouped__') setDropTargetKey(null);
                    }}
                    onDrop={(e) => void handleDropOnUngrouped(e)}
                  >
                    <div className="ms-group-header-row">
                      <button
                        type="button"
                        className="ms-group-toggle"
                        aria-expanded={!isSectionCollapsed('__ungrouped__')}
                        onClick={() => toggleSectionCollapse('__ungrouped__')}
                      >
                        <span className="ms-group-chevron">
                          {isSectionCollapsed('__ungrouped__') ? (
                            <ChevronRightIcon size={11} />
                          ) : (
                            <ChevronDownIcon size={11} />
                          )}
                        </span>
                        <span className="ms-grp-dot color-neutral muted" />
                        <span className="ms-group-name">ยังไม่จัดกลุ่ม</span>
                        <span className="ms-group-count">{ungroupedMeetings.length}</span>
                      </button>
                    </div>
                    {!isSectionCollapsed('__ungrouped__') && (
                      <div className="ms-group-items">
                        {ungroupedMeetings.length === 0 ? (
                          <div className="ms-group-empty-hint">
                            {dragMeetingId ? 'วางที่นี่เพื่อนำออกจากกลุ่ม' : 'จัดกลุ่มครบแล้ว'}
                          </div>
                        ) : (
                          ungroupedMeetings.map((m) => renderMeetingRow(m))
                        )}
                      </div>
                    )}
                  </section>
                )}

                {/* Named Groups */}
                {sortedGroups.map((g) => {
                  const items = meetingsByGroup.get(g.id) || [];
                  if (isFiltering && items.length === 0) return null;
                  const collapsed = isSectionCollapsed(g.id);
                  const isGroupMenuOpen = openGroupMenuId === g.id;
                  const isEditing = editingGroupId === g.id;
                  const isConfirmingDelete = confirmDeleteGroupId === g.id;
                  const totalInGroup = totalGroupCounts.get(g.id) || 0;

                  return (
                    <section
                      key={g.id}
                      className={`ms-group-section ${
                        dropTargetKey === g.id ? 'drop-active' : ''
                      } ${dragGroupId === g.id ? 'dragging' : ''}`}
                      aria-label={`กลุ่ม ${g.name}`}
                      onDragOver={(e) => handleSectionDragOver(e, g.id)}
                      onDragLeave={() => {
                        if (dropTargetKey === g.id) setDropTargetKey(null);
                      }}
                      onDrop={(e) => void handleDropOnGroup(e, g.id)}
                    >
                      {isEditing ? (
                        <div className="ms-group-editor inline">
                          <input
                            aria-label="แก้ไขชื่อกลุ่ม"
                            className="ms-group-editor-input"
                            value={editGroupName}
                            autoFocus
                            maxLength={80}
                            onChange={(e) => setEditGroupName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && editGroupName.trim()) {
                                e.preventDefault();
                                void handleSubmitEditGroup(g.id);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingGroupId(null);
                              }
                            }}
                          />
                          <div className="ms-color-picker" role="radiogroup" aria-label="แก้ไขสีกลุ่ม">
                            {GROUP_COLOR_OPTIONS.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                role="radio"
                                aria-checked={editGroupColor === c.id}
                                aria-label={c.label}
                                title={c.label}
                                className={`ms-color-swatch color-${c.id} ${
                                  editGroupColor === c.id ? 'selected' : ''
                                }`}
                                onClick={() => setEditGroupColor(c.id)}
                              />
                            ))}
                          </div>
                          <div className="ms-group-editor-actions">
                            <button
                              type="button"
                              className="ms-btn xs primary"
                              disabled={!editGroupName.trim() || Boolean(busyAction)}
                              onClick={() => void handleSubmitEditGroup(g.id)}
                            >
                              บันทึก
                            </button>
                            <button
                              type="button"
                              className="ms-btn xs"
                              onClick={() => setEditingGroupId(null)}
                            >
                              ยกเลิก
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`ms-group-header-row ${isGroupMenuOpen ? 'menu-open' : ''}`}
                          draggable={!bulkMode}
                          onDragStart={(e) => handleGroupDragStart(e, g.id)}
                          onDragEnd={handleDragEnd}
                        >
                          <button
                            type="button"
                            className="ms-group-toggle"
                            aria-expanded={!collapsed}
                            onClick={() => toggleSectionCollapse(g.id)}
                          >
                            <span className="ms-group-chevron">
                              {collapsed ? (
                                <ChevronRightIcon size={11} />
                              ) : (
                                <ChevronDownIcon size={11} />
                              )}
                            </span>
                            <span className={`ms-grp-dot color-${g.color}`} />
                            <span className="ms-group-name">{g.name}</span>
                            <span className="ms-group-count">{items.length}</span>
                          </button>

                          <div className="ms-group-actions">
                            <button
                              type="button"
                              className="ms-group-action-btn"
                              title={`อัดประชุมใหม่ในกลุ่ม ${g.name}`}
                              aria-label={`อัดประชุมใหม่ในกลุ่ม ${g.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onNewMeeting(g.id);
                              }}
                            >
                              <PlusIcon size={12} />
                            </button>
                            <button
                              type="button"
                              className="ms-group-action-btn ms-menu-trigger"
                              title={`จัดการกลุ่ม ${g.name}`}
                              aria-label={`จัดการกลุ่ม ${g.name}`}
                              aria-expanded={isGroupMenuOpen}
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMeetingMenuId(null);
                                setConfirmDeleteGroupId(null);
                                setOpenGroupMenuId((prev) => (prev === g.id ? null : g.id));
                              }}
                            >
                              <MoreHorizontalIcon size={12} />
                            </button>
                          </div>

                          {isGroupMenuOpen && (
                            <div className="ms-popover-menu" role="menu" aria-label={`เมนูกลุ่ม ${g.name}`}>
                              <button
                                type="button"
                                role="menuitem"
                                className="ms-menu-item"
                                onClick={() => {
                                  setOpenGroupMenuId(null);
                                  onNewMeeting(g.id);
                                }}
                              >
                                <PlusIcon size={12} />
                                <span>อัดประชุมใหม่ในกลุ่มนี้</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                className="ms-menu-item"
                                onClick={() => {
                                  setOpenGroupMenuId(null);
                                  setEditGroupName(g.name);
                                  setEditGroupColor(g.color);
                                  setEditingGroupId(g.id);
                                }}
                              >
                                <PencilIcon size={12} />
                                <span>แก้ไขชื่อและสี</span>
                              </button>
                              <div className="ms-menu-sep" />
                              <button
                                type="button"
                                role="menuitem"
                                className="ms-menu-item danger"
                                onClick={() => {
                                  setOpenGroupMenuId(null);
                                  if (totalInGroup > 0) {
                                    setConfirmDeleteGroupId(g.id);
                                  } else {
                                    void onDeleteGroup(g.id);
                                  }
                                }}
                              >
                                <TrashIcon size={12} />
                                <span>ลบกลุ่ม</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {isConfirmingDelete && (
                        <div className="ms-group-delete-confirm" role="alert">
                          <div className="ms-group-delete-text">
                            ลบกลุ่ม "{g.name}"? ประชุม {totalInGroup} รายการจะถูกย้ายกลับไป "ยังไม่จัดกลุ่ม"
                          </div>
                          <div className="ms-group-editor-actions">
                            <button
                              type="button"
                              className="ms-btn xs danger"
                              disabled={Boolean(busyAction)}
                              onClick={() => {
                                setConfirmDeleteGroupId(null);
                                void onDeleteGroup(g.id);
                              }}
                            >
                              ยืนยันลบกลุ่ม
                            </button>
                            <button
                              type="button"
                              className="ms-btn xs"
                              onClick={() => setConfirmDeleteGroupId(null)}
                            >
                              ยกเลิก
                            </button>
                          </div>
                        </div>
                      )}

                      {!collapsed && (
                        <div className="ms-group-items">
                          {items.length === 0 ? (
                            <div className="ms-group-empty-hint">ลากการประชุมมาวางที่นี่</div>
                          ) : (
                            items.map((m) => renderMeetingRow(m))
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </>
            )}

            {/* 3. View Mode: Timeline */}
            {viewMode === 'timeline' &&
              timelineBuckets.map((bucket) => {
                const sectionKey = `__time_${bucket.key}__`;
                const collapsed = isSectionCollapsed(sectionKey);
                return (
                  <section key={bucket.key} className="ms-group-section" aria-label={bucket.label}>
                    <div className="ms-group-header-row">
                      <button
                        type="button"
                        className="ms-group-toggle"
                        aria-expanded={!collapsed}
                        onClick={() => toggleSectionCollapse(sectionKey)}
                      >
                        <span className="ms-group-chevron">
                          {collapsed ? (
                            <ChevronRightIcon size={11} />
                          ) : (
                            <ChevronDownIcon size={11} />
                          )}
                        </span>
                        <span className="ms-group-name">{bucket.label}</span>
                        <span className="ms-group-count">{bucket.items.length}</span>
                      </button>
                    </div>
                    {!collapsed && (
                      <div className="ms-group-items">
                        {bucket.items.map((m) => renderMeetingRow(m, { showGroupBadge: true }))}
                      </div>
                    )}
                  </section>
                );
              })}
          </>
        )}
      </div>

      {/* Right-Edge Resizable Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="ปรับความกว้างแถบด้านซ้าย"
        title="ลากเพื่อปรับความกว้าง (ดับเบิลคลิกเพื่อรีเซ็ต)"
        className="ms-sidebar-resizer"
        onMouseDown={handleStartResize}
        onDoubleClick={() => {
          setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
          safeStorageSet(STORAGE_WIDTH_KEY, String(DEFAULT_SIDEBAR_WIDTH));
        }}
      />
    </aside>
  );
}
