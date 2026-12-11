import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDemoSnapshot } from '../demo-fixture';
import type { MeetingGroup, MeetingItem } from '../schema/meeting-schema';
import { MeetingSidebar, type MeetingSidebarProps } from './MeetingSidebar';

function createBaseProps(overrides: Partial<MeetingSidebarProps> = {}): MeetingSidebarProps {
  const snap = buildDemoSnapshot('default');
  return {
    open: true,
    projectPath: snap.projectPath,
    groups: snap.groups,
    meetings: snap.meetings,
    selectedMeetingId: snap.meetings[0]?.id || null,
    stageMode: 'meeting',
    busyAction: null,
    onSelectMeeting: vi.fn(),
    onNewMeeting: vi.fn(),
    onRenameMeeting: vi.fn(),
    onMoveMeeting: vi.fn(),
    onTogglePinMeeting: vi.fn(),
    onDeleteMeeting: vi.fn(),
    onCreateGroup: vi.fn(),
    onUpdateGroup: vi.fn(),
    onDeleteGroup: vi.fn(),
    onReorderGroups: vi.fn(),
    onBulkUpdate: vi.fn(),
    formatDate: (iso) => iso.slice(0, 10),
    formatTime: (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`,
    ...overrides,
  };
}

describe('MeetingSidebar', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders Pinned exclusively at top without duplicating inside its group, Ungrouped below Pinned, and Named Groups', () => {
    const base = buildDemoSnapshot('default');
    const pinnedFirst: MeetingItem[] = base.meetings.map((m, idx) =>
      idx === 0 ? { ...m, pinned: true } : m
    );
    const props = createBaseProps({ meetings: pinnedFirst });
    render(<MeetingSidebar {...props} />);

    const pinnedSection = screen.getByRole('region', { name: 'ปักหมุด' });
    expect(within(pinnedSection).getByText(/Sprint 14 Planning/)).toBeInTheDocument();
    // Group badge shown inside pinned item
    expect(within(pinnedSection).getByText('Sprint & Planning')).toBeInTheDocument();

    // Not duplicated inside its named group
    const sprintGroup = screen.getByRole('region', { name: 'กลุ่ม Sprint & Planning' });
    expect(within(sprintGroup).queryByText(/Sprint 14 Planning/)).not.toBeInTheDocument();
    expect(within(sprintGroup).getByText('ลากการประชุมมาวางที่นี่')).toBeInTheDocument();

    // Ungrouped inbox section shows the ungrouped meeting
    const ungroupedSection = screen.getByRole('region', { name: 'ยังไม่จัดกลุ่ม' });
    expect(within(ungroupedSection).getByText(/Technical Review/)).toBeInTheDocument();
  });

  it('hides the Ungrouped section header when a project has no groups and no pinned items', () => {
    const base = buildDemoSnapshot('default');
    const ungroupedAll = base.meetings.map((m) => ({ ...m, groupId: null, pinned: false }));
    const props = createBaseProps({ groups: [], meetings: ungroupedAll });
    render(<MeetingSidebar {...props} />);

    expect(screen.queryByRole('region', { name: 'ยังไม่จัดกลุ่ม' })).not.toBeInTheDocument();
    expect(screen.getByText(/Sprint 14 Planning/)).toBeInTheDocument();
    expect(screen.getByText(/Technical Review/)).toBeInTheDocument();
  });

  it('creates a new group inline with selected color, edits a group, and confirms safe delete when non-empty', () => {
    const props = createBaseProps();
    render(<MeetingSidebar {...props} />);

    // Create group
    fireEvent.click(screen.getByRole('button', { name: 'สร้างกลุ่มใหม่' }));
    const nameInput = screen.getByRole('textbox', { name: 'ชื่อกลุ่มใหม่' });
    fireEvent.change(nameInput, { target: { value: 'ลูกค้าองค์กร' } });
    fireEvent.click(screen.getByRole('radio', { name: 'ม่วง' }));
    fireEvent.click(screen.getByRole('button', { name: 'สร้างกลุ่ม' }));
    expect(props.onCreateGroup).toHaveBeenCalledWith('ลูกค้าองค์กร', 'violet');

    // Edit existing group
    fireEvent.click(screen.getByRole('button', { name: 'จัดการกลุ่ม ลูกค้า GIS' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'แก้ไขชื่อและสี' }));
    const editInput = screen.getByRole('textbox', { name: 'แก้ไขชื่อกลุ่ม' });
    fireEvent.change(editInput, { target: { value: 'ลูกค้า GIS 2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(props.onUpdateGroup).toHaveBeenCalledWith('grp-client', {
      name: 'ลูกค้า GIS 2026',
      color: 'emerald',
    });

    // Delete non-empty group asks confirmation first
    fireEvent.click(screen.getByRole('button', { name: 'จัดการกลุ่ม Sprint & Planning' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ลบกลุ่ม' }));
    expect(props.onDeleteGroup).not.toHaveBeenCalled();
    expect(screen.getByText(/จะถูกย้ายกลับไป "ยังไม่จัดกลุ่ม"/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบกลุ่ม' }));
    expect(props.onDeleteGroup).toHaveBeenCalledWith('grp-sprint');
  });

  it('supports search by group name, clear button, status filter, and timeline view toggle', () => {
    const nowIso = new Date().toISOString();
    const base = buildDemoSnapshot('default');
    const meetings: MeetingItem[] = [
      { ...base.meetings[0], createdAt: nowIso }, // summarized, grp-sprint
      { ...base.meetings[1], createdAt: '2025-01-10T09:00:00.000Z' }, // pending, grp-client
      { ...base.meetings[2], createdAt: '2025-01-05T09:00:00.000Z' }, // pending, ungrouped
    ];
    const props = createBaseProps({ meetings });
    render(<MeetingSidebar {...props} />);

    // Search by group name "ลูกค้า GIS"
    const search = screen.getByRole('textbox', { name: 'ค้นหาการประชุม' });
    fireEvent.change(search, { target: { value: 'ลูกค้า GIS' } });
    expect(screen.getByText(/Client Discovery/)).toBeInTheDocument();
    expect(screen.queryByText(/Sprint 14 Planning/)).not.toBeInTheDocument();

    // Clear search
    fireEvent.click(screen.getByRole('button', { name: 'ล้างคำค้นหา' }));
    expect(screen.getByText(/Sprint 14 Planning/)).toBeInTheDocument();

    // Filter by status = summarized
    fireEvent.change(screen.getByLabelText('กรองตามสถานะ'), { target: { value: 'summarized' } });
    expect(screen.getByText(/Sprint 14 Planning/)).toBeInTheDocument();
    expect(screen.queryByText(/Technical Review/)).not.toBeInTheDocument();

    // Reset filter and toggle timeline view
    fireEvent.change(screen.getByLabelText('กรองตามสถานะ'), { target: { value: 'all' } });
    fireEvent.click(screen.getByRole('button', { name: 'สลับดูตามช่วงเวลา' }));
    expect(screen.getByRole('region', { name: 'วันนี้' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'เก่ากว่านี้' })).toBeInTheDocument();
  });

  it('supports meeting context menu (pin, move, inline rename, 2-step delete) and bulk move mode', () => {
    const props = createBaseProps();
    render(<MeetingSidebar {...props} />);

    // Open menu on meeting #3 (Technical Review, ungrouped)
    fireEvent.click(screen.getByRole('button', { name: /จัดการการประชุม Technical Review/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ปักหมุดไว้บนสุด' }));
    expect(props.onTogglePinMeeting).toHaveBeenCalledWith(props.meetings[2].id, true);

    // Open menu and move to grp-sprint
    fireEvent.click(screen.getByRole('button', { name: /จัดการการประชุม Technical Review/ }));
    const menu = screen.getByRole('menu', { name: /เมนู Technical Review/ });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Sprint & Planning' }));
    expect(props.onMoveMeeting).toHaveBeenCalledWith(props.meetings[2].id, 'grp-sprint');

    // Open menu and trigger 2-step delete
    fireEvent.click(screen.getByRole('button', { name: /จัดการการประชุม Technical Review/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ลบประชุมนี้' }));
    expect(props.onDeleteMeeting).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันลบ' }));
    expect(props.onDeleteMeeting).toHaveBeenCalledWith(props.meetings[2].id);

    // Bulk mode: select 2 meetings and move them to grp-client
    fireEvent.click(screen.getByRole('button', { name: 'เลือกหลายรายการ' }));
    fireEvent.click(screen.getByRole('button', { name: /Sprint 14 Planning/ }));
    fireEvent.click(screen.getByRole('button', { name: /Technical Review/ }));
    fireEvent.change(screen.getByLabelText('กลุ่มปลายทางสำหรับย้ายหลายรายการ'), {
      target: { value: 'grp-client' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'ย้าย' }));
    expect(props.onBulkUpdate).toHaveBeenCalledWith(
      [props.meetings[0].id, props.meetings[2].id],
      { groupId: 'grp-client' }
    );
  });

  it('supports drag-and-drop meeting move and group reorder', () => {
    const groups: MeetingGroup[] = [
      { id: 'grp-1', name: 'กลุ่มหนึ่ง', color: 'blue', order: 0 },
      { id: 'grp-2', name: 'กลุ่มสอง', color: 'rose', order: 1 },
    ];
    const base = buildDemoSnapshot('default');
    const meetings: MeetingItem[] = [
      { ...base.meetings[0], groupId: 'grp-1' },
      { ...base.meetings[1], groupId: null },
    ];
    const props = createBaseProps({ groups, meetings });
    render(<MeetingSidebar {...props} />);

    const store = new Map<string, string>();
    const makeDataTransfer = () => ({
      effectAllowed: 'move',
      dropEffect: 'move',
      types: [...store.keys()],
      setData: (k: string, v: string) => store.set(k, v),
      getData: (k: string) => store.get(k) || '',
    });

    // Drag ungrouped meeting onto group 2
    const meetingItem = screen.getByText(/Client Discovery/).closest('[draggable="true"]')!;
    const group2Section = screen.getByRole('region', { name: 'กลุ่ม กลุ่มสอง' });
    fireEvent.dragStart(meetingItem, { dataTransfer: makeDataTransfer() });
    fireEvent.dragOver(group2Section, { dataTransfer: makeDataTransfer() });
    fireEvent.drop(group2Section, { dataTransfer: makeDataTransfer() });
    expect(props.onMoveMeeting).toHaveBeenCalledWith(meetings[1].id, 'grp-2');

    // Drag group 1 header onto group 2 section to reorder
    store.clear();
    const group1Header = screen
      .getByRole('region', { name: 'กลุ่ม กลุ่มหนึ่ง' })
      .querySelector('[draggable="true"]')!;
    fireEvent.dragStart(group1Header, { dataTransfer: makeDataTransfer() });
    fireEvent.dragOver(group2Section, { dataTransfer: makeDataTransfer() });
    fireEvent.drop(group2Section, { dataTransfer: makeDataTransfer() });
    expect(props.onReorderGroups).toHaveBeenCalledWith(['grp-2', 'grp-1']);
  });
});
