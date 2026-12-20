import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from './App';
import type { MeetingBridge } from './bridge/meeting-bridge';
import { buildDemoSnapshot } from './demo-fixture';
import type { MeetingSnapshot } from './schema/meeting-schema';

function makeMockBridge(snap: MeetingSnapshot): MeetingBridge {
  return {
    fetchSnapshot: vi.fn().mockResolvedValue(snap),
    startRecording: vi.fn().mockResolvedValue(snap),
    setMicMuted: vi.fn().mockResolvedValue(snap),
    pauseRecording: vi.fn().mockResolvedValue(snap),
    resumeRecording: vi.fn().mockResolvedValue(snap),
    stopRecording: vi.fn().mockResolvedValue(snap),
    importAudio: vi.fn().mockResolvedValue(snap),
    addBookmark: vi.fn().mockResolvedValue(snap),
    deleteBookmark: vi.fn().mockResolvedValue(snap),
    updateMeta: vi.fn().mockResolvedValue(snap),
    manageGroups: vi.fn().mockResolvedValue(snap),
    bulkUpdateMeetings: vi.fn().mockResolvedValue(snap),
    startTranscription: vi.fn().mockResolvedValue(snap),
    buildPrompt: vi.fn().mockResolvedValue({
      action: 'summarize',
      meetingId: snap.selectedMeeting?.id || 'empty',
      prompt: 'Summarize meeting transcript',
    }),
    readAudio: vi.fn().mockResolvedValue({
      fileName: 'chunk-001-mix.m4a',
      mimeType: 'audio/mp4',
      sizeBytes: 1024,
      dataUrl: 'data:audio/mp4;base64,AAAA',
    }),
    deleteAudio: vi.fn().mockResolvedValue(snap),
    deleteMeeting: vi.fn().mockResolvedValue(snap),
    updateConfig: vi.fn().mockResolvedValue(snap),
    permissions: vi.fn().mockResolvedValue(snap),
    pickFolder: vi.fn().mockResolvedValue({ status: 'cancelled', path: null, message: null }),
    browseDirs: vi.fn().mockResolvedValue({
      ok: true,
      currentPath: snap.projectPath,
      parentPath: '/Users/sukapat/Documents/Jobs',
      breadcrumbs: [
        { label: '/', path: '/' },
        { label: 'Jobs', path: '/Users/sukapat/Documents/Jobs' },
      ],
      shortcuts: [{ id: 'home', label: 'Home', path: '/Users/sukapat' }],
      entries: [
        {
          name: 'along-meeting',
          path: '/Users/sukapat/Documents/Jobs/along-meeting',
          isHidden: false,
          isCurrentProject: false,
          hasMeetings: true,
          meetingCount: 2,
        },
      ],
      truncated: false,
      currentMeetingCount: snap.meetings.length,
      errorMessage: null,
    }),
    manageProjects: vi.fn().mockResolvedValue(snap),
    revealFolder: vi.fn().mockResolvedValue({
      ok: true,
      openedPath: snap.projectPath,
      message: null,
    }),
    canSendMessage: vi.fn().mockReturnValue(true),
    sendChatPrompt: vi.fn().mockImplementation(async (_text, opts?: { target?: 'current' | 'new' }) =>
      opts?.target === 'new' ? { ok: true, conversationId: 'conv-bg-1' } : { ok: true }
    ),
  };
}

describe('Along Meeting UI (Distilled Editorial)', () => {
  it('renders editorial summary and action items without handoff footer', () => {
    const snap = buildDemoSnapshot('default');
    const bridge = makeMockBridge(snap);
    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    expect(screen.getByText('Along Meeting')).toBeInTheDocument();
    expect(screen.getAllByText(/Sprint 14 Planning/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ออกแบบ OpenAPI 3.1/).length).toBeGreaterThan(0);
    expect(screen.queryByText('ส่งต่อ (พรีวิวก่อนบันทึกจริง)')).not.toBeInTheDocument();
    expect(screen.queryByText('สร้าง Task ใน PM / ClickUp')).not.toBeInTheDocument();
  });

  it('switches cleanly between Transcript dialogue timeline and Bookmarks tabs', () => {
    const snap = buildDemoSnapshot('default');
    const bridge = makeMockBridge(snap);
    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    fireEvent.click(screen.getByRole('tab', { name: /โน้ต/i }));
    expect(screen.getByText(/ยืนยันใช้ GeoJSON RFC 7946/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /บทสนทนา/i }));
    expect(screen.getByText(/สวัสดีครับ วันนี้สรุป Scope ของ Sprint 14/)).toBeInTheDocument();
  });

  it('renders inline sticky live recording strip and open scratchpad when recording', () => {
    const snap = buildDemoSnapshot('recording');
    const bridge = makeMockBridge(snap);
    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    expect(screen.getByRole('region', { name: 'แผงควบคุมการอัดเสียง' })).toBeInTheDocument();
    expect(screen.getByText('หยุด')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/พิมพ์โน้ตสำคัญ/)).toBeInTheDocument();
  });

  it('renders inline record strip and drag-and-drop audio zone on empty workspace', () => {
    const snap = buildDemoSnapshot('empty');
    const bridge = makeMockBridge(snap);
    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    expect(screen.getByRole('region', { name: 'เริ่มบันทึกหรือนำเข้าเสียง' })).toBeInTheDocument();
    expect(screen.getByText(/ลากไฟล์เสียง/)).toBeInTheDocument();
  });

  it('renames meeting inline on review screen via click + Enter, and cancels on Escape or empty input', async () => {
    const snap = buildDemoSnapshot('default');
    const updatedSnap: MeetingSnapshot = {
      ...snap,
      meetings: snap.meetings.map((m, idx) =>
        idx === 0 ? { ...m, title: 'Sprint 14 Final Review' } : m
      ),
      selectedMeeting: snap.selectedMeeting
        ? { ...snap.selectedMeeting, title: 'Sprint 14 Final Review' }
        : null,
    };
    const bridge = makeMockBridge(snap);
    bridge.updateMeta = vi.fn().mockResolvedValue(updatedSnap);

    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    // Click heading button -> cancel with Escape (should not call updateMeta)
    const editBtn = screen.getByRole('button', { name: /แก้ไขชื่อการประชุม/ });
    fireEvent.click(editBtn);
    const inputEsc = screen.getByRole('textbox', { name: 'แก้ไขชื่อการประชุม' });
    fireEvent.change(inputEsc, { target: { value: 'Unsaved Draft' } });
    fireEvent.keyDown(inputEsc, { key: 'Escape' });
    expect(bridge.updateMeta).not.toHaveBeenCalled();

    // Click heading button -> blank input + blur (should revert without calling updateMeta)
    fireEvent.click(screen.getByRole('button', { name: /แก้ไขชื่อการประชุม/ }));
    const inputBlank = screen.getByRole('textbox', { name: 'แก้ไขชื่อการประชุม' });
    fireEvent.change(inputBlank, { target: { value: '   ' } });
    fireEvent.blur(inputBlank);
    expect(bridge.updateMeta).not.toHaveBeenCalled();

    // Click heading button -> type new title + Enter (should save and update UI)
    fireEvent.click(screen.getByRole('button', { name: /แก้ไขชื่อการประชุม/ }));
    const inputSave = screen.getByRole('textbox', { name: 'แก้ไขชื่อการประชุม' });
    fireEvent.change(inputSave, { target: { value: '  Sprint 14 Final Review  ' } });
    fireEvent.keyDown(inputSave, { key: 'Enter' });

    await waitFor(() => {
      expect(bridge.updateMeta).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: snap.selectedMeeting?.id,
        title: 'Sprint 14 Final Review',
      });
    });
    expect(screen.getAllByText('Sprint 14 Final Review').length).toBeGreaterThan(0);
    expect(screen.getByText('เปลี่ยนชื่อการประชุมแล้ว')).toBeInTheDocument();
  });

  it('renames active recording title inline on live recording screen via blur', async () => {
    const snap = buildDemoSnapshot('recording');
    const updatedSnap: MeetingSnapshot = {
      ...snap,
      recording: { ...snap.recording, title: 'Live Discovery — อัปเดตชื่อ' },
    };
    const bridge = makeMockBridge(snap);
    bridge.updateMeta = vi.fn().mockResolvedValue(updatedSnap);

    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    const editBtn = screen.getByRole('button', { name: /แก้ไขชื่อการประชุม/ });
    fireEvent.click(editBtn);
    const input = screen.getByRole('textbox', { name: 'แก้ไขชื่อการประชุม' });
    fireEvent.change(input, { target: { value: 'Live Discovery — อัปเดตชื่อ' } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(bridge.updateMeta).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: snap.recording.meetingId,
        title: 'Live Discovery — อัปเดตชื่อ',
      });
    });
    expect(screen.getByText('Live Discovery — อัปเดตชื่อ')).toBeInTheDocument();
  });

  it('opens append-recording prep mode for Round 2, allows cancelling, and starts recording with existing meetingId', async () => {
    const snap = buildDemoSnapshot('default');
    const bridge = makeMockBridge(snap);
    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    // Enter append-recording prep mode from Meeting Review
    fireEvent.click(screen.getByRole('button', { name: 'อัดเสียงเพิ่ม' }));
    expect(screen.getByText('อัดเสียงเพิ่ม · รอบที่ 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'เริ่มอัดรอบที่ 2' })).toBeInTheDocument();

    // Cancel returns to Meeting Review
    fireEvent.click(screen.getByRole('button', { name: 'กลับไปหน้าประชุม' }));
    expect(screen.getByRole('tab', { name: 'สรุปประชุม' })).toBeInTheDocument();

    // Enter again, change source to mic, and start Round 2 recording
    fireEvent.click(screen.getByRole('button', { name: 'อัดเสียงเพิ่ม' }));
    fireEvent.change(screen.getByLabelText('แหล่งเสียง'), { target: { value: 'mic' } });
    fireEvent.click(screen.getByRole('button', { name: 'เริ่มอัดรอบที่ 2' }));

    await waitFor(() => {
      expect(bridge.startRecording).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: snap.selectedMeeting?.id,
          source: 'mic',
        })
      );
    });
  });

  it('renders round dividers in Transcript & Audio tabs, incremental CTA, stale summary banner, and audio-tab import append', async () => {
    const base = buildDemoSnapshot('default');
    const baseSelected = base.selectedMeeting!;
    const multiMeeting = {
      ...baseSelected,
      sessions: [
        ...baseSelected.sessions,
        {
          sessionIndex: 2,
          source: 'mic',
          recordedAt: '2026-12-03T14:30:00.000Z',
          durationSec: 180,
        },
      ],
      chunks: [
        ...baseSelected.chunks,
        {
          chunkIndex: 2,
          sessionIndex: 2,
          recordedAt: '2026-12-03T14:30:00.000Z',
          startSec: 0,
          endSec: 180,
          durationSec: 180,
          mixFile: 'chunk-002-mix.m4a',
          mixExists: true,
        },
      ],
      untranscribedChunkIndices: [2],
      untranscribedChunkCount: 1,
      hasPendingAudio: true,
      summaryStale: true,
      transcriptSegments: [
        ...(baseSelected.transcriptSegments || []),
        {
          sessionIndex: 2,
          chunkIndex: 2,
          startSec: 5,
          endSec: 20,
          speakerKey: 'Me',
          text: 'อัปเดตเพิ่มเติมในรอบที่สองเรื่องประสิทธิภาพ API',
        },
      ],
    };

    const pendingSnap: MeetingSnapshot = {
      ...base,
      config: { ...base.config, defaultEngine: 'local_whisper' },
      meetings: [multiMeeting, ...base.meetings.slice(1)],
      selectedMeeting: multiMeeting,
    };
    const bridge = makeMockBridge(pendingSnap);
    const { rerender } = render(<App initialSnapshot={pendingSnap} injectedBridge={bridge} />);

    // Summary tab shows incremental transcribe CTA when hasPendingAudio is true
    expect(screen.getByText(/มีเสียงบันทึกรอบใหม่ที่ยังไม่ได้ถอดเสียง/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ถอดเสียงรอบใหม่ (1)' }));
    await waitFor(() => {
      expect(bridge.startTranscription).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: multiMeeting.id,
        })
      );
    });

    // Transcript tab shows round dividers รอบที่ 1 and รอบที่ 2
    fireEvent.click(screen.getByRole('tab', { name: /บทสนทนา/i }));
    expect(screen.getByText('รอบที่ 1')).toBeInTheDocument();
    expect(screen.getByText('รอบที่ 2')).toBeInTheDocument();
    expect(screen.getByText(/อัปเดตเพิ่มเติมในรอบที่สอง/)).toBeInTheDocument();

    // Audio tab groups chunks by round and supports path import into the same meeting
    fireEvent.click(screen.getByRole('tab', { name: /ไฟล์เสียง/i }));
    expect(screen.getByText('รอบที่ 1')).toBeInTheDocument();
    expect(screen.getByText('รอบที่ 2')).toBeInTheDocument();
    expect(screen.getByText('รอถอดเสียง')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Path' }));
    const pathInput = screen.getByLabelText('Path ไฟล์เสียงเพิ่มเติม');
    fireEvent.change(pathInput, { target: { value: '/tmp/part3.m4a' } });
    fireEvent.click(screen.getByRole('button', { name: 'นำเข้า' }));
    await waitFor(() => {
      expect(bridge.importAudio).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: multiMeeting.id,
          sourceFilePath: '/tmp/part3.m4a',
        })
      );
    });

    // Once transcribed (hasPendingAudio = false, summaryStale = true), Summary tab shows stale banner
    const staleSnap: MeetingSnapshot = {
      ...pendingSnap,
      selectedMeeting: {
        ...multiMeeting,
        untranscribedChunkIndices: [],
        untranscribedChunkCount: 0,
        hasPendingAudio: false,
        summaryStale: true,
      },
    };
    rerender(<App initialSnapshot={staleSnap} injectedBridge={bridge} />);
    fireEvent.click(screen.getByRole('tab', { name: 'สรุปประชุม' }));
    expect(screen.getByText(/มีบทสนทนารอบใหม่เพิ่มเข้ามา/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'อัปเดตสรุปประชุม' }));
    await waitFor(() => {
      expect(bridge.buildPrompt).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: multiMeeting.id,
          action: 'summarize',
        })
      );
    });
  });

  it('supports startMicMuted toggle before recording, live mic mute toggle during recording, and excludeMic during re-transcription', async () => {
    // 1. Pre-recording startMicMuted switch on empty workspace
    const emptySnap = buildDemoSnapshot('empty');
    const emptyBridge = makeMockBridge(emptySnap);
    const { unmount } = render(<App initialSnapshot={emptySnap} injectedBridge={emptyBridge} />);

    const startMutedSwitch = screen.getByRole('switch', { name: 'เริ่มแบบปิดไมค์ไว้ก่อน' });
    fireEvent.click(startMutedSwitch);
    expect(startMutedSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'อัดเสียงประชุม' }));
    await waitFor(() => {
      expect(emptyBridge.startRecording).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'both',
          startMicMuted: true,
        })
      );
    });
    unmount();

    // 2. Live recording mute button toggles bridge.setMicMuted
    const recSnap = buildDemoSnapshot('recording');
    const recMutedSnap: MeetingSnapshot = {
      ...recSnap,
      recording: { ...recSnap.recording, micMuted: true, micLevel: 0, micDb: -90 },
    };
    const recBridge = makeMockBridge(recSnap);
    recBridge.setMicMuted = vi.fn().mockResolvedValue(recMutedSnap);
    const recRender = render(<App initialSnapshot={recSnap} injectedBridge={recBridge} />);

    fireEvent.click(screen.getByRole('button', { name: 'ปิดไมค์' }));
    await waitFor(() => {
      expect(recBridge.setMicMuted).toHaveBeenCalledWith(true);
    });
    expect(screen.getByRole('button', { name: 'ไมค์ปิดอยู่' })).toBeInTheDocument();
    expect(screen.getByText(/Mic ปิดอยู่/)).toBeInTheDocument();
    recRender.unmount();

    // 3. Re-transcribe with excludeMic checked
    const reviewSnap = buildDemoSnapshot('default');
    const reviewBridge = makeMockBridge(reviewSnap);
    render(<App initialSnapshot={reviewSnap} injectedBridge={reviewBridge} />);

    fireEvent.click(screen.getByRole('button', { name: 'วิเคราะห์ / สรุปใหม่' }));
    const excludeMicCheckbox = screen.getByLabelText('ไม่รวมเสียงไมค์ (ใช้เฉพาะเสียงระบบ)');
    fireEvent.click(excludeMicCheckbox);
    fireEvent.click(screen.getByRole('button', { name: 'ถอดเสียงใหม่ทั้งหมดทุกรอบ' }));
    await waitFor(() => {
      expect(reviewBridge.startTranscription).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: reviewSnap.selectedMeeting?.id,
          forceRetranscribe: true,
          excludeMic: true,
        })
      );
    });
  });

  it('opens Project Switcher popover, switches recent projects, supports pin/remove, native fallback, and recording guard', async () => {
    const snap = buildDemoSnapshot('default');
    snap.recentProjects = [
      ...snap.recentProjects,
      {
        path: '/Users/sukapat/Documents/Jobs/deleted-project',
        name: 'deleted-project',
        lastOpenedAt: '2026-12-01T10:00:00.000Z',
        pinned: false,
        exists: false,
        meetingCount: 0,
        isCurrent: false,
      },
    ];
    const bridge = makeMockBridge(snap);
    bridge.pickFolder = vi.fn().mockResolvedValue({
      status: 'unsupported',
      path: null,
      message: 'Finder unavailable',
    });

    const firstRender = render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    // Open Project Switcher pill
    fireEvent.click(screen.getByRole('button', { name: /เปลี่ยนโปรเจกต์/ }));
    expect(screen.getByRole('dialog', { name: 'สลับโปรเจกต์และเปิดโฟลเดอร์' })).toBeInTheDocument();
    expect(screen.getByText('ไม่พบโฟลเดอร์')).toBeInTheDocument();

    // Pin a recent project
    fireEvent.click(screen.getByRole('button', { name: 'ปักหมุด along-meeting' }));
    await waitFor(() => {
      expect(bridge.manageProjects).toHaveBeenCalledWith({
        action: 'pin',
        projectPath: '/Users/sukapat/Documents/Jobs/along-meeting',
        activeProjectPath: snap.projectPath,
      });
    });

    // Click "เปิดโฟลเดอร์…" -> unsupported falls back to in-app directory browser
    fireEvent.click(screen.getByRole('button', { name: /เปิดโฟลเดอร์/ }));
    await waitFor(() => {
      expect(bridge.pickFolder).toHaveBeenCalled();
      expect(bridge.browseDirs).toHaveBeenCalled();
    });
    expect(screen.getByRole('button', { name: /เลือกโฟลเดอร์นี้/ })).toBeInTheDocument();
    firstRender.unmount();

    // Recording guard shows notice and disables folder picker while recording
    const recSnap = buildDemoSnapshot('recording');
    const recBridge = makeMockBridge(recSnap);
    render(<App initialSnapshot={recSnap} injectedBridge={recBridge} />);
    fireEvent.click(screen.getByRole('button', { name: /เปลี่ยนโปรเจกต์/ }));
    expect(screen.getByText(/กำลังอัดเสียงอยู่ — หยุดการอัดก่อนเปลี่ยนโปรเจกต์/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /เปิดโฟลเดอร์/ })).toBeDisabled();
  });

  it('runs Antigravity Native "วิเคราะห์และสรุป" in the current chat, hides raw prompt box, and auto-polls until summary updates', async () => {
    const base = buildDemoSnapshot('default');
    const pendingMeeting = {
      ...base.selectedMeeting!,
      hasSummary: false,
      summaryMarkdown: '',
      summaryUpdatedAt: null,
      hasTranscript: false,
      transcriptMarkdown: '',
    };
    const snap: MeetingSnapshot = {
      ...base,
      config: { ...base.config, defaultEngine: 'antigravity_native' },
      meetings: [pendingMeeting, ...base.meetings.slice(1)],
      selectedMeeting: pendingMeeting,
    };
    const readySnap: MeetingSnapshot = {
      ...snap,
      transcriptionJob: {
        meetingId: pendingMeeting.id,
        engine: 'antigravity_native',
        status: 'ready_for_agent',
        percent: 100,
        message: 'พร้อมส่งไฟล์เสียงให้ Antigravity Agent',
        agentPrompt: 'Analyze audio and summarize in background',
      },
    };
    const finishedMeeting = {
      ...pendingMeeting,
      hasSummary: true,
      summaryMarkdown: '# สรุปจาก Background Agent\n\n- อนุมัติแผนใหม่เรียบร้อย',
      summaryUpdatedAt: '2026-12-04T21:10:00.000Z',
      hasTranscript: true,
    };
    const finishedSnap: MeetingSnapshot = {
      ...snap,
      meetings: [finishedMeeting, ...base.meetings.slice(1)],
      selectedMeeting: finishedMeeting,
      transcriptionJob: null,
    };

    const bridge = makeMockBridge(snap);
    bridge.startTranscription = vi.fn().mockResolvedValue(readySnap);
    bridge.fetchSnapshot = vi.fn().mockResolvedValue(finishedSnap);

    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    // Select a different template before clicking วิเคราะห์และสรุป
    fireEvent.change(screen.getByLabelText('Template สรุปประชุม'), {
      target: { value: 'tech_review' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'วิเคราะห์และสรุป' }));

    await waitFor(() => {
      expect(bridge.startTranscription).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: pendingMeeting.id,
          engine: 'antigravity_native',
          template: 'tech_review',
        })
      );
      expect(bridge.sendChatPrompt).toHaveBeenCalledWith(
        'Analyze audio and summarize in background',
        { target: 'current' }
      );
    });

    // Status bar indicates current chat and raw prompt preview stays hidden
    expect(screen.getByRole('status', { name: 'สถานะ Background Agent' })).toHaveTextContent(
      /กำลังวิเคราะห์และสรุปในแชทปัจจุบัน/
    );
    expect(screen.queryByText('Prompt สำหรับ Agent')).not.toBeInTheDocument();

    // Background polling should eventually pick up the saved summary and clear the banner
    await waitFor(
      () => {
        expect(bridge.fetchSnapshot).toHaveBeenCalled();
        expect(screen.getByText(/อนุมัติแผนใหม่เรียบร้อย/)).toBeInTheDocument();
      },
      { timeout: 4000 }
    );
    expect(screen.queryByRole('status', { name: 'สถานะ Background Agent' })).not.toBeInTheDocument();
  });

  it('dispatches "สรุปประชุม" to current chat, cancels tracking without deleting current chat, and falls back cleanly in Global View', async () => {
    const base = buildDemoSnapshot('default');
    const transcriptOnly = {
      ...base.selectedMeeting!,
      hasSummary: false,
      summaryMarkdown: '',
      summaryUpdatedAt: null,
      hasTranscript: true,
      hasPendingAudio: false,
    };
    const snap: MeetingSnapshot = {
      ...base,
      config: { ...base.config, defaultEngine: 'local_whisper' },
      meetings: [transcriptOnly, ...base.meetings.slice(1)],
      selectedMeeting: transcriptOnly,
    };
    const bridge = makeMockBridge(snap);
    bridge.buildPrompt = vi.fn().mockResolvedValue({
      action: 'summarize',
      meetingId: transcriptOnly.id,
      prompt: 'Summarize meeting from transcript',
    });
    bridge.cancelBackgroundJob = vi.fn();

    const first = render(<App initialSnapshot={snap} injectedBridge={bridge} />);
    fireEvent.click(screen.getByRole('button', { name: 'สรุปประชุม' }));
    await waitFor(() => {
      expect(bridge.sendChatPrompt).toHaveBeenCalledWith('Summarize meeting from transcript', {
        target: 'current',
      });
    });
    const statusBar = screen.getByRole('status', { name: 'สถานะ Background Agent' });
    expect(statusBar).toHaveTextContent(/กำลังวิเคราะห์และสรุปในแชทปัจจุบัน/);

    // Clicking ยกเลิก in current-chat mode stops tracking without calling cancelBackgroundJob (never deletes current chat)
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'สถานะ Background Agent' })).not.toBeInTheDocument();
      expect(
        screen.getByText('หยุดติดตามแล้ว — หาก Agent ยังทำงานในแชท สามารถกดหยุดได้ที่หน้าต่างแชท')
      ).toBeInTheDocument();
    });
    expect(bridge.cancelBackgroundJob).not.toHaveBeenCalled();
    first.unmount();

    // Global Sidebar View fallback (canSendMessage === false)
    const globalBridge = makeMockBridge(snap);
    globalBridge.canSendMessage = vi.fn().mockReturnValue(false);
    globalBridge.buildPrompt = bridge.buildPrompt;

    render(<App initialSnapshot={snap} injectedBridge={globalBridge} />);
    fireEvent.click(screen.getByRole('button', { name: 'สรุปประชุม' }));
    await waitFor(() => {
      expect(screen.getByText('Prompt สำหรับ Agent')).toBeInTheDocument();
    });
    expect(globalBridge.sendChatPrompt).not.toHaveBeenCalled();
    expect(screen.queryByRole('status', { name: 'สถานะ Background Agent' })).not.toBeInTheDocument();
  });

  it('supports Summary Utility Bar copy, interactive timestamp jump to Transcript, Action Item check toggle, and guided empty pipeline state', async () => {
    const base = buildDemoSnapshot('default');
    const snap: MeetingSnapshot = {
      ...base,
      config: { ...base.config, defaultEngine: 'local_whisper' },
    };
    const bridge = makeMockBridge(snap);
    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    // Summary Utility Bar shows template & engine metadata and suppresses duplicate leading H1
    expect(screen.getByLabelText('เครื่องมือเอกสารสรุป')).toBeInTheDocument();
    expect(screen.queryByText(/สรุปการประชุม: Sprint 14 Planning/)).not.toBeInTheDocument();

    // Checking an Action Item updates counter from "3 รายการ" to "1/3"
    expect(screen.getByText('3 รายการ')).toBeInTheDocument();
    const firstCheck = screen.getByRole('checkbox', {
      name: /ออกแบบ OpenAPI 3.1 สำหรับ Layer Export/,
    });
    fireEvent.click(firstCheck);
    expect(firstCheck).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('1/3')).toBeInTheDocument();

    // Clicking [01:30] timestamp chip jumps to Transcript tab
    fireEvent.click(screen.getByRole('button', { name: '01:30' }));
    expect(screen.getByRole('tab', { name: /บทสนทนา/i })).toHaveAttribute('aria-selected', 'true');

    // Switching to an unsummarized meeting (hasTranscript=true, Whisper) shows unified 1-click stage with Template & collapsed advanced settings
    const unsummarized = snap.meetings[1];
    bridge.fetchSnapshot = vi.fn().mockResolvedValue({
      ...snap,
      selectedMeeting: unsummarized,
    });
    fireEvent.click(screen.getByText(/Client Discovery — ระบบตรวจสอบแนวเขต/));
    await waitFor(() => {
      fireEvent.click(screen.getByRole('tab', { name: 'สรุปประชุม' }));
      expect(screen.getByRole('region', { name: 'เริ่มต้นสร้างสรุปประชุม' })).toBeInTheDocument();
      expect(screen.getByText(/ถอดเสียงเสร็จแล้ว · พร้อมสรุปประชุม/)).toBeInTheDocument();
      expect(screen.getByLabelText('Template สรุปประชุม')).toBeInTheDocument();
      expect(screen.queryByRole('radiogroup', { name: 'โหมดถอดเสียง' })).not.toBeInTheDocument();
    });

    // Expanding "ตั้งค่าเพิ่มเติม" reveals engine switcher
    fireEvent.click(screen.getByRole('button', { name: /ตั้งค่าเพิ่มเติม/ }));
    expect(screen.getByRole('radiogroup', { name: 'โหมดถอดเสียง' })).toBeInTheDocument();

    // Switching to a recorded-only meeting (hasTranscript=false, Whisper) hides Template until needed
    const recordedOnly = snap.meetings[2];
    bridge.fetchSnapshot = vi.fn().mockResolvedValue({
      ...snap,
      selectedMeeting: recordedOnly,
    });
    fireEvent.click(screen.getByText(/Technical Review — OpenAPI 3.1 & Auth/));
    await waitFor(() => {
      expect(screen.getByText(/พร้อมถอดเสียง/)).toBeInTheDocument();
      expect(screen.queryByLabelText('Template สรุปประชุม')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'ถอดเสียง' })).toBeInTheDocument();
    });
  });

  it('supports PDF report export with transcript toggle, quick open/reveal actions, and PDF branding in Settings', async () => {
    const snap = buildDemoSnapshot('default');
    const updatedSnap = buildDemoSnapshot('default');
    if (updatedSnap.selectedMeeting) {
      updatedSnap.selectedMeeting = {
        ...updatedSnap.selectedMeeting,
        hasPdfReport: true,
        pdfReportPath: '/tmp/along-meeting-test/docs/meetings/2026-04-08-sprint-planning-a1b2c3/report.pdf',
        pdfReportUpdatedAt: '2026-12-04T10:05:00.000Z',
        pdfReportIncludesTranscript: true,
      };
    }

    const exportPdf = vi.fn().mockResolvedValue({
      pdfPath: '/tmp/along-meeting-test/docs/meetings/2026-04-08-sprint-planning-a1b2c3/report.pdf',
      sizeBytes: 42000,
      updatedAt: '2026-12-04T10:05:00.000Z',
      includeTranscript: true,
      pdfEngine: 'builtin-pdfmake',
      engineName: 'Built-in PDF Engine (pdfmake)',
      warnings: [],
      snapshot: updatedSnap,
    });
    const openPdf = vi.fn().mockResolvedValue({
      ok: true,
      openedPath: '/tmp/along-meeting-test/docs/meetings/2026-04-08-sprint-planning-a1b2c3/report.pdf',
      message: null,
    });
    const bridge = makeMockBridge(snap);
    bridge.exportPdf = exportPdf;
    bridge.openPdf = openPdf;

    render(<App initialSnapshot={snap} injectedBridge={bridge} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /ส่งออก PDF/ })).toBeInTheDocument();
    });

    // Switch PDF mode to "สรุป + บทสนทนา" and click Export PDF
    const withTxRadio = screen.getByRole('radio', { name: 'สรุป + บทสนทนา' });
    fireEvent.click(withTxRadio);
    fireEvent.click(screen.getByRole('button', { name: /ส่งออก PDF/ }));

    await waitFor(() => {
      expect(exportPdf).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: snap.selectedMeeting!.id,
        kind: 'report',
        includeTranscript: true,
      });
      expect(screen.getByRole('button', { name: /เปิด PDF/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /แสดงใน Finder/ })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /เปิด PDF/ }));
    fireEvent.click(screen.getByRole('button', { name: /แสดงใน Finder/ }));
    await waitFor(() => {
      expect(openPdf).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: snap.selectedMeeting!.id,
        kind: 'report',
        mode: 'open',
      });
      expect(openPdf).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: snap.selectedMeeting!.id,
        kind: 'report',
        mode: 'reveal',
      });
    });

    // Open SettingsModal, switch to PDF Branding tab, and update PDF branding
    fireEvent.click(screen.getByRole('button', { name: 'ตั้งค่า' }));
    fireEvent.click(await screen.findByRole('tab', { name: /รายงาน PDF/ }));
    const orgInput = await screen.findByLabelText(/ชื่อองค์กร \/ ทีม/);
    fireEvent.change(orgInput, { target: { value: 'One Geo Survey' } });
    fireEvent.change(screen.getByLabelText(/ข้อความท้ายกระดาษ/), {
      target: { value: 'Confidential' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

    await waitFor(() => {
      expect(bridge.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          pdfOrgName: 'One Geo Survey',
          pdfFooterText: 'Confidential',
        })
      );
    });
  });

  it('optimistically flips pause/resume buttons immediately and rolls back on failure', async () => {
    const snap = buildDemoSnapshot('recording');
    const pausedSnap: MeetingSnapshot = {
      ...snap,
      recording: { ...snap.recording, state: 'paused' },
    };

    let resolvePause!: (v: MeetingSnapshot) => void;
    let rejectResume!: (err: Error) => void;

    const bridge = makeMockBridge(snap);
    bridge.pauseRecording = vi.fn(
      () =>
        new Promise<MeetingSnapshot>((resolve) => {
          resolvePause = resolve;
        })
    );
    bridge.resumeRecording = vi.fn(
      () =>
        new Promise<MeetingSnapshot>((_resolve, reject) => {
          rejectResume = reject;
        })
    );

    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    // Click Pause -> UI flips immediately to Resume ("อัดต่อ") BEFORE promise resolves
    fireEvent.click(screen.getByRole('button', { name: 'พัก' }));
    expect(screen.getByRole('button', { name: 'อัดต่อ' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'อัดต่อ' })).not.toBeDisabled();

    resolvePause(pausedSnap);
    await waitFor(() => {
      expect(bridge.pauseRecording).toHaveBeenCalledTimes(1);
    });

    // Click Resume -> UI flips immediately to Pause ("พัก"), then rolls back when rejected
    fireEvent.click(screen.getByRole('button', { name: 'อัดต่อ' }));
    expect(screen.getByRole('button', { name: 'พัก' })).toBeInTheDocument();

    rejectResume(new Error('Resume failed'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'อัดต่อ' })).toBeInTheDocument();
      expect(screen.getByText('Resume failed')).toBeInTheDocument();
    });
  });

  it('shows proactive fallback hint in Global View when ConversationService is unavailable, and dispatches via ConversationService when ready', async () => {
    const base = buildDemoSnapshot('default');
    const unsummarized = base.meetings[1];
    const snapUnavailable: MeetingSnapshot = {
      ...base,
      environment: { ...base.environment, agyCliReady: false, conversationServiceReady: false },
      selectedMeeting: unsummarized,
    };

    // 1. Side Pane (canSendMessage === true): NO fallback note
    const sidePaneBridge = makeMockBridge(snapUnavailable);
    const sideView = render(<App initialSnapshot={snapUnavailable} injectedBridge={sidePaneBridge} />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    sideView.unmount();

    // 2. Global Sidebar View without agy CLI / ConversationService: shows proactive 1-click agy setup note BEFORE clicking
    const globalUnavailableBridge = makeMockBridge(snapUnavailable);
    globalUnavailableBridge.canSendMessage = vi.fn().mockReturnValue(false);
    const globalUnavailableView = render(
      <App initialSnapshot={snapUnavailable} injectedBridge={globalUnavailableBridge} />
    );
    expect(screen.getByRole('note')).toHaveTextContent(/ติดตั้ง agy CLI ครั้งเดียว/);
    globalUnavailableView.unmount();

    // 3. Global Sidebar View WITH ConversationService ready (and agyCliReady=false): no fallback note, dispatches background chat, and surfaces stopped status
    const snapReady: MeetingSnapshot = {
      ...base,
      environment: { ...base.environment, agyCliReady: false, conversationServiceReady: true },
      config: { ...base.config, defaultEngine: 'local_whisper', antigravityModel: 'pro' },
      selectedMeeting: unsummarized,
    };
    const globalReadyBridge = makeMockBridge(snapReady);
    globalReadyBridge.canSendMessage = vi.fn().mockReturnValue(false);
    globalReadyBridge.dispatchBackground = vi.fn().mockResolvedValue({
      ok: true,
      conversationId: 'conv-sidebar-1',
      title: `สรุปประชุม: ${unsummarized.title}`,
      runState: 'RUN_STATE_RUNNING',
    });
    globalReadyBridge.dismissBackgroundJob = vi.fn().mockResolvedValue(snapReady);

    render(<App initialSnapshot={snapReady} injectedBridge={globalReadyBridge} />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'สรุปประชุม' }));
    await waitFor(() => {
      expect(globalReadyBridge.dispatchBackground).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: unsummarized.id,
          title: `สรุปประชุม: ${unsummarized.title}`,
        })
      );
    });
    expect(globalReadyBridge.sendChatPrompt).not.toHaveBeenCalled();
    expect(screen.getByRole('status', { name: 'สถานะ Background Agent' })).toHaveTextContent(
      `สรุปประชุม: ${unsummarized.title}`
    );

    // Settings modal supports switching antigravityModel to flash
    fireEvent.click(screen.getByRole('button', { name: 'ตั้งค่า' }));
    const flashBtn = await screen.findByRole('radio', { name: 'Flash' });
    fireEvent.click(flashBtn);
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => {
      expect(globalReadyBridge.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({ antigravityModel: 'flash' })
      );
    });
  });

  it('displays stopped Background Agent alert when server reports RUN_STATE_IDLE failure and dismisses cleanly', async () => {
    const base = buildDemoSnapshot('default');
    const unsummarized = base.meetings[1];
    const snapStopped: MeetingSnapshot = {
      ...base,
      environment: { ...base.environment, conversationServiceReady: true },
      selectedMeeting: unsummarized,
      backgroundAgentJob: {
        meetingId: unsummarized.id,
        conversationId: 'conv-stopped-1',
        title: `สรุปประชุม: ${unsummarized.title}`,
        label: 'สรุปประชุม',
        baselineSummaryUpdatedAt: null,
        startedAt: Date.now() - 15_000,
        status: 'stopped',
        runState: 'RUN_STATE_IDLE',
        error: `แชท Background "สรุปประชุม: ${unsummarized.title}" หยุดทำงานโดยยังไม่ได้บันทึกสรุป`,
      },
    };
    const snapCleared: MeetingSnapshot = {
      ...snapStopped,
      backgroundAgentJob: null,
    };
    const bridge = makeMockBridge(snapStopped);
    bridge.dismissBackgroundJob = vi.fn().mockResolvedValue(snapCleared);

    render(<App initialSnapshot={snapStopped} injectedBridge={bridge} />);
    const alert = screen.getByRole('alert', { name: 'สถานะ Background Agent' });
    expect(alert).toHaveTextContent(/หยุดทำงานโดยยังไม่ได้บันทึกสรุป/);

    fireEvent.click(screen.getByRole('button', { name: 'ซ่อน' }));
    await waitFor(() => {
      expect(bridge.dismissBackgroundJob).toHaveBeenCalledWith({
        projectPath: snapStopped.projectPath,
        meetingId: unsummarized.id,
      });
      expect(screen.queryByRole('alert', { name: 'สถานะ Background Agent' })).not.toBeInTheDocument();
    });
  });

  it('plays continuously from a selected chunk in the Audio tab through subsequent chunks', async () => {
    const playSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'play')
      .mockImplementation(() => Promise.resolve());
    const pauseSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    const loadSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, 'load')
      .mockImplementation(() => undefined);

    try {
      const base = buildDemoSnapshot('default');
      const selected = base.selectedMeeting!;
      const multiSnap: MeetingSnapshot = {
        ...base,
        selectedMeeting: {
          ...selected,
          durationSec: 600,
          chunks: [
            {
              chunkIndex: 1,
              sessionIndex: 1,
              startSec: 0,
              endSec: 300,
              durationSec: 300,
              mixFile: 'chunk-001-mix.m4a',
              mixExists: true,
            },
            {
              chunkIndex: 2,
              sessionIndex: 1,
              startSec: 300,
              endSec: 480,
              durationSec: 180,
              mixFile: 'chunk-002-mix.m4a',
              mixExists: true,
            },
            {
              chunkIndex: 3,
              sessionIndex: 1,
              startSec: 480,
              endSec: 600,
              durationSec: 120,
              mixFile: 'chunk-003-mix.m4a',
              mixExists: true,
            },
          ],
        },
      };
      const bridge = makeMockBridge(multiSnap);
      bridge.readAudio = vi.fn().mockImplementation(async ({ fileName }: { fileName: string }) => ({
        fileName,
        mimeType: 'audio/mp4',
        sizeBytes: 1024,
        dataUrl: 'data:audio/mp4;base64,AAAA',
      }));

      const { container } = render(<App initialSnapshot={multiSnap} injectedBridge={bridge} />);

      // Open Audio tab and click Play on Chunk #2
      fireEvent.click(screen.getByRole('tab', { name: /ไฟล์เสียง/ }));
      const playButtons = screen.getAllByRole('button', { name: 'เล่น' });
      expect(playButtons).toHaveLength(3);
      fireEvent.click(playButtons[1]);

      await waitFor(() => {
        expect(bridge.readAudio).toHaveBeenCalledWith(
          expect.objectContaining({ fileName: 'chunk-002-mix.m4a' })
        );
        expect(screen.getByText('Chunk 2/3')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'กำลังเล่น' })).toBeInTheDocument();
      });

      // Ending Chunk #2 automatically advances to Chunk #3
      fireEvent.ended(container.querySelector('audio')!);
      await waitFor(() => {
        expect(bridge.readAudio).toHaveBeenCalledWith(
          expect.objectContaining({ fileName: 'chunk-003-mix.m4a' })
        );
        expect(screen.getByText('Chunk 3/3')).toBeInTheDocument();
      });
    } finally {
      playSpy.mockRestore();
      pauseSpy.mockRestore();
      loadSpy.mockRestore();
    }
  });

  it('cancels an active Whisper/Gemini transcription in 1 click from the progress bar (including standalone bar when summary exists)', async () => {
    const base = buildDemoSnapshot('default');
    const selected = base.selectedMeeting!;
    const runningSnap: MeetingSnapshot = {
      ...base,
      selectedMeeting: {
        ...selected,
        status: 'transcribing',
      },
      transcriptionJob: {
        meetingId: selected.id,
        engine: 'local_whisper',
        status: 'running',
        percent: 42,
        currentStep: 1,
        totalSteps: 2,
        message: 'กำลังถอดเสียง รอบที่ 1 · Chunk #1 (Mic) (1/2)...',
        error: null,
      },
    };
    const cancelledSnap: MeetingSnapshot = {
      ...base,
      selectedMeeting: {
        ...selected,
        status: 'summarized',
        lastError: null,
      },
      transcriptionJob: null,
    };

    let resolveCancel!: (v: MeetingSnapshot) => void;
    const bridge = makeMockBridge(runningSnap);
    bridge.cancelTranscription = vi.fn().mockImplementation(
      () =>
        new Promise<MeetingSnapshot>((resolve) => {
          resolveCancel = resolve;
        })
    );

    render(<App initialSnapshot={runningSnap} injectedBridge={bridge} />);

    // Progress bar is visible even though selected meeting already has a summary and re-analyze panel is collapsed
    const statusBar = screen.getByRole('status', { name: 'สถานะการถอดเสียง' });
    expect(statusBar).toHaveTextContent('42%');

    const cancelBtn = screen.getByRole('button', { name: 'ยกเลิก' });
    fireEvent.click(cancelBtn);

    // Immediately transitions to disabled "กำลังยกเลิก..."
    expect(screen.getByRole('button', { name: 'กำลังยกเลิก...' })).toBeDisabled();
    expect(bridge.cancelTranscription).toHaveBeenCalledWith({
      projectPath: runningSnap.projectPath,
      meetingId: selected.id,
    });

    resolveCancel(cancelledSnap);
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'สถานะการถอดเสียง' })).not.toBeInTheDocument();
      expect(screen.getByText('ยกเลิกการถอดเสียงแล้ว')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('cancels a running Background Agent job, passes conversationId, and shows appropriate toast for delete vs fallback', async () => {
    const base = buildDemoSnapshot('default');
    const unsummarized = base.meetings[1];
    const runningBgSnap: MeetingSnapshot = {
      ...base,
      environment: { ...base.environment, conversationServiceReady: true },
      selectedMeeting: unsummarized,
      backgroundAgentJob: {
        meetingId: unsummarized.id,
        conversationId: 'conv-live-77',
        title: `สรุปประชุม: ${unsummarized.title}`,
        label: 'วิเคราะห์และสรุป',
        baselineSummaryUpdatedAt: null,
        startedAt: Date.now() - 3000,
        status: 'running',
        runState: 'RUN_STATE_RUNNING',
        error: null,
      },
    };
    const clearedSnap: MeetingSnapshot = {
      ...runningBgSnap,
      backgroundAgentJob: null,
    };

    // Case 1: DeleteConversation succeeds
    const bridge1 = makeMockBridge(runningBgSnap);
    bridge1.cancelBackgroundJob = vi.fn().mockResolvedValue({
      ok: true,
      cancelled: true,
      deletedConversation: true,
      conversationId: 'conv-live-77',
      deleteError: null,
      snapshot: clearedSnap,
    });

    const view1 = render(<App initialSnapshot={runningBgSnap} injectedBridge={bridge1} />);
    expect(screen.getByRole('status', { name: 'สถานะ Background Agent' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));

    await waitFor(() => {
      expect(bridge1.cancelBackgroundJob).toHaveBeenCalledWith({
        projectPath: runningBgSnap.projectPath,
        meetingId: unsummarized.id,
        conversationId: 'conv-live-77',
      });
      expect(screen.queryByRole('status', { name: 'สถานะ Background Agent' })).not.toBeInTheDocument();
      expect(screen.getByText('ยกเลิกการวิเคราะห์และลบแชท Background แล้ว')).toBeInTheDocument();
    });
    view1.unmount();

    // Case 2: DeleteConversation unavailable -> fallback toast
    const bridge2 = makeMockBridge(runningBgSnap);
    bridge2.cancelBackgroundJob = vi.fn().mockResolvedValue({
      ok: true,
      cancelled: true,
      deletedConversation: false,
      conversationId: 'conv-live-77',
      deleteError: null,
      snapshot: clearedSnap,
    });

    render(<App initialSnapshot={runningBgSnap} injectedBridge={bridge2} />);
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));

    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'สถานะ Background Agent' })).not.toBeInTheDocument();
      expect(
        screen.getByText(
          'หยุดติดตามแล้ว — หากแชท Background ยังทำงานอยู่ สามารถกดหยุดเองได้ที่แถบซ้าย'
        )
      ).toBeInTheDocument();
    });
  });

  it('auto-falls back to a new background chat when current-chat sendMessage fails, and surfaces real error if both fail', async () => {
    const base = buildDemoSnapshot('default');
    const transcriptOnly = {
      ...base.selectedMeeting!,
      hasSummary: false,
      summaryMarkdown: '',
      summaryUpdatedAt: null,
      hasTranscript: true,
      hasPendingAudio: false,
    };
    const snap: MeetingSnapshot = {
      ...base,
      environment: { ...base.environment, agyCliReady: false },
      config: { ...base.config, defaultEngine: 'local_whisper' },
      meetings: [transcriptOnly, ...base.meetings.slice(1)],
      selectedMeeting: transcriptOnly,
    };

    // Case 1: target=current fails -> automatically falls back to target=new without manual retry click
    const bridge = makeMockBridge(snap);
    bridge.buildPrompt = vi.fn().mockResolvedValue({
      action: 'summarize',
      meetingId: transcriptOnly.id,
      prompt: 'Summarize meeting from transcript',
    });
    bridge.sendChatPrompt = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: 'Host ปฏิเสธ ui/message (target=current): active turn in progress',
      })
      .mockResolvedValueOnce({
        ok: true,
        conversationId: 'conv-auto-bg-1',
      });

    const view1 = render(<App initialSnapshot={snap} injectedBridge={bridge} />);
    fireEvent.click(screen.getByRole('button', { name: 'สรุปประชุม' }));

    await waitFor(() => {
      expect(bridge.sendChatPrompt).toHaveBeenNthCalledWith(1, 'Summarize meeting from transcript', {
        target: 'current',
      });
      expect(bridge.sendChatPrompt).toHaveBeenNthCalledWith(2, 'Summarize meeting from transcript', {
        target: 'new',
      });
      expect(screen.getByRole('status', { name: 'สถานะ Background Agent' })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    view1.unmount();

    // Case 2: Both target=current and target=new fail -> surfaces error and keeps retry/prompt fallback
    const failBridge = makeMockBridge(snap);
    failBridge.buildPrompt = bridge.buildPrompt;
    failBridge.sendChatPrompt = vi.fn().mockResolvedValue({
      ok: false,
      error: 'Host ปฏิเสธ ui/message (target=current): active turn in progress',
    });

    render(<App initialSnapshot={snap} injectedBridge={failBridge} />);
    fireEvent.click(screen.getByRole('button', { name: 'สรุปประชุม' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /ส่งคำสั่งเข้าแชทไม่สำเร็จ: Host ปฏิเสธ ui\/message \(target=current\): active turn in progress/
      );
      expect(screen.getByText('Prompt สำหรับ Agent')).toBeInTheDocument();
    });
  });

  it('dispatches directly via agy CLI in Global View (and Side Pane) with live progress, auth recovery button, and 1-click setup when missing', async () => {
    const base = buildDemoSnapshot('default');
    const pendingMeeting = {
      ...base.selectedMeeting!,
      hasSummary: false,
      summaryMarkdown: '',
      summaryUpdatedAt: null,
      hasTranscript: false,
      hasAudioFiles: true,
    };

    // Case 1: agyCliReady === true in Global View (canSendMessage === false)
    const readySnap: MeetingSnapshot = {
      ...base,
      environment: { ...base.environment, agyCliReady: true, agyCliPath: '/Users/me/.local/bin/agy' },
      config: { ...base.config, defaultEngine: 'antigravity_native' },
      meetings: [pendingMeeting, ...base.meetings.slice(1)],
      selectedMeeting: pendingMeeting,
    };
    const bridge = makeMockBridge(readySnap);
    bridge.canSendMessage = vi.fn().mockReturnValue(false);
    bridge.startTranscription = vi.fn().mockResolvedValue({
      ...readySnap,
      transcriptionJob: {
        meetingId: pendingMeeting.id,
        engine: 'antigravity_native',
        status: 'ready_for_agent',
        percent: 100,
        message: 'พร้อมส่ง',
        agentPrompt: 'Analyze audio via agy',
      },
    });
    bridge.dispatchBackground = vi.fn().mockResolvedValue({
      ok: true,
      runner: 'agy_cli',
      title: `สรุปประชุม: ${pendingMeeting.title}`,
      runState: 'RUN_STATE_RUNNING',
      job: {
        meetingId: pendingMeeting.id,
        runner: 'agy_cli',
        label: 'วิเคราะห์และสรุปด้วย Antigravity Native',
        progressMessage: 'กำลังฟังไฟล์เสียง Chunk #1...',
        logs: [
          {
            ts: '2026-12-11T09:45:00.000Z',
            level: 'info',
            message: 'เริ่มรัน Antigravity CLI (agy)...',
            detail: 'model: ค่าเริ่มต้นของ agy',
          },
          {
            ts: '2026-12-11T09:45:03.000Z',
            level: 'step',
            message: 'กำลังฟังไฟล์เสียง Chunk #1...',
            detail: 'chunk-001-mix.m4a',
          },
        ],
        baselineSummaryUpdatedAt: null,
        startedAt: Date.now(),
        status: 'running',
      },
    });
    bridge.cancelBackgroundJob = vi.fn().mockResolvedValue({
      ok: true,
      cancelled: true,
      killedProcess: true,
      deletedConversation: false,
      snapshot: { ...readySnap, backgroundAgentJob: null },
    });

    const view1 = render(<App initialSnapshot={readySnap} injectedBridge={bridge} />);
    fireEvent.click(screen.getByRole('button', { name: 'วิเคราะห์และสรุป' }));

    await waitFor(() => {
      expect(bridge.dispatchBackground).toHaveBeenCalledWith(
        expect.objectContaining({
          meetingId: pendingMeeting.id,
          prompt: 'Analyze audio via agy',
          runner: 'agy_cli',
        })
      );
      expect(screen.getByRole('status', { name: 'สถานะ Background Agent' })).toHaveTextContent(
        'กำลังฟังไฟล์เสียง Chunk #1...'
      );
    });
    expect(bridge.sendChatPrompt).not.toHaveBeenCalled();

    // Progress log panel is collapsed by default and toggles open/closed cleanly
    expect(screen.queryByLabelText('บันทึกความคืบหน้า Antigravity CLI')).not.toBeInTheDocument();
    const toggleLogBtn = screen.getByRole('button', { name: 'ดู Log (2)' });
    fireEvent.click(toggleLogBtn);
    expect(screen.getByLabelText('บันทึกความคืบหน้า Antigravity CLI')).toHaveTextContent(
      /เริ่มรัน Antigravity CLI \(agy\)/
    );
    expect(screen.getByLabelText('บันทึกความคืบหน้า Antigravity CLI')).toHaveTextContent(
      /chunk-001-mix\.m4a/
    );
    expect(screen.getByRole('button', { name: 'คัดลอก Log' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ซ่อน Log' }));
    expect(screen.queryByLabelText('บันทึกความคืบหน้า Antigravity CLI')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    await waitFor(() => {
      expect(screen.getByText('ยกเลิกการทำงานของ agy CLI แล้ว')).toBeInTheDocument();
    });
    view1.unmount();

    // Case 2: agyCliReady === false in Global View -> shows 1-click "ติดตั้ง & ล็อกอิน agy" button
    const notInstalledSnap: MeetingSnapshot = {
      ...readySnap,
      environment: { ...readySnap.environment, agyCliReady: false, agyCliPath: null },
    };
    const setupBridge = makeMockBridge(notInstalledSnap);
    setupBridge.canSendMessage = vi.fn().mockReturnValue(false);
    setupBridge.setupAgy = vi.fn().mockResolvedValue({
      ok: true,
      launched: true,
      mode: 'install_and_login',
      agyCliReady: false,
      agyCliPath: null,
      command: 'curl -fsSL https://antigravity.google/cli/install.sh | bash && agy',
      message: 'เปิด Terminal เพื่อติดตั้งและล็อกอิน agy CLI แล้ว',
      snapshot: notInstalledSnap,
    });

    const view2 = render(<App initialSnapshot={notInstalledSnap} injectedBridge={setupBridge} />);
    const installBtn = screen.getByRole('button', { name: 'ติดตั้ง & ล็อกอิน agy' });
    fireEvent.click(installBtn);

    await waitFor(() => {
      expect(setupBridge.setupAgy).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'auto' })
      );
      expect(
        screen.getByText('เปิด Terminal เพื่อติดตั้งและล็อกอิน agy CLI แล้ว')
      ).toBeInTheDocument();
    });
    view2.unmount();

    // Case 3: agy CLI stopped with needsAuth === true -> shows 1-click "ล็อกอิน agy" button and preserved log toggle in error banner
    const needsAuthSnap: MeetingSnapshot = {
      ...readySnap,
      backgroundAgentJob: {
        meetingId: pendingMeeting.id,
        runner: 'agy_cli',
        label: 'วิเคราะห์และสรุป',
        logs: [
          {
            ts: '2026-12-11T09:46:00.000Z',
            level: 'error',
            message: 'Authentication required. Please run agy login.',
          },
        ],
        startedAt: Date.now() - 2000,
        status: 'stopped',
        needsAuth: true,
        error: 'Antigravity CLI (agy) ยังไม่ได้ล็อกอิน — กดปุ่ม "ล็อกอิน agy" เพื่อเข้าสู่ระบบครั้งเดียว แล้วลองใหม่',
      },
    };
    const authBridge = makeMockBridge(needsAuthSnap);
    authBridge.setupAgy = vi.fn().mockResolvedValue({
      ok: true,
      launched: true,
      mode: 'login',
      agyCliReady: true,
      agyCliPath: '/Users/me/.local/bin/agy',
      command: 'agy',
      message: 'เปิด Terminal เพื่อล็อกอิน agy CLI แล้ว',
      snapshot: needsAuthSnap,
    });

    render(<App initialSnapshot={needsAuthSnap} injectedBridge={authBridge} />);
    fireEvent.click(screen.getByRole('button', { name: 'ดู Log (1)' }));
    expect(screen.getByLabelText('บันทึกความคืบหน้า Antigravity CLI')).toHaveTextContent(
      /Authentication required/
    );
    const loginBtn = screen.getByRole('button', { name: 'ล็อกอิน agy' });
    fireEvent.click(loginBtn);
    await waitFor(() => {
      expect(authBridge.setupAgy).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'login' })
      );
    });
  });

  it('allows dismissing a stale meeting.lastError banner in SummaryView via updateMeta(clearError: true)', async () => {
    const base = buildDemoSnapshot('default');
    const selected = base.selectedMeeting!;
    const withErrorSnap: MeetingSnapshot = {
      ...base,
      selectedMeeting: {
        ...selected,
        lastError: 'com.apple.coreaudio.avfaudio: Failed to create tap due to format mismatch',
      },
    };
    const clearedSnap: MeetingSnapshot = {
      ...base,
      selectedMeeting: {
        ...selected,
        lastError: null,
      },
    };

    const bridge = makeMockBridge(withErrorSnap);
    bridge.updateMeta = vi.fn().mockResolvedValue(clearedSnap);

    render(<App initialSnapshot={withErrorSnap} injectedBridge={bridge} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Failed to create tap due to format mismatch');

    const dismissBtn = screen.getByRole('button', { name: 'ซ่อน' });
    fireEvent.click(dismissBtn);

    await waitFor(() => {
      expect(bridge.updateMeta).toHaveBeenCalledWith({
        projectPath: withErrorSnap.projectPath,
        meetingId: selected.id,
        clearError: true,
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('supports Windows live recording, System Tray tip, and Windows mic privacy banner', async () => {
    const base = buildDemoSnapshot('empty');
    const winDeniedSnap: MeetingSnapshot = {
      ...base,
      selectedMeeting: null,
      meetings: [],
      environment: {
        ...base.environment,
        platform: 'win32',
        arch: 'x64',
        liveRecordingSupported: true,
        nativeRecorderReady: true,
        permissions: {
          platform: 'win32',
          arch: 'x64',
          micPermission: 'denied',
          screenPermission: true,
          devices: [],
        },
      },
    };
    const bridge = makeMockBridge(winDeniedSnap);
    const view1 = render(<App initialSnapshot={winDeniedSnap} injectedBridge={bridge} />);

    const recordBtn = screen.getByRole('button', { name: /อัดเสียงประชุม/ });
    expect(recordBtn).not.toBeDisabled();
    expect(screen.getByText(/Windows ปิดสิทธิ์ไมโครโฟนสำหรับแอปเดสก์ท็อป/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'เปิด Windows Privacy Settings' }));
    await waitFor(() => {
      expect(bridge.permissions).toHaveBeenCalledWith('open_mic');
    });
    view1.unmount();

    const winRecBase = buildDemoSnapshot('recording');
    const winRecSnap: MeetingSnapshot = {
      ...winRecBase,
      environment: {
        ...winRecBase.environment,
        platform: 'win32',
        arch: 'x64',
        liveRecordingSupported: true,
        nativeRecorderReady: true,
      },
    };
    const recBridge = makeMockBridge(winRecSnap);
    render(<App initialSnapshot={winRecSnap} injectedBridge={recBridge} />);
    expect(screen.getByText(/Windows System Tray/)).toBeInTheDocument();
  });

  it('changes meeting group and pin from detail header, and pre-selects group when starting a new meeting from group + button', async () => {
    const snap = buildDemoSnapshot('default');
    const bridge = makeMockBridge(snap);
    render(<App initialSnapshot={snap} injectedBridge={bridge} />);

    // Change group in detail header
    const groupSelect = screen.getByLabelText('กลุ่มของการประชุมนี้');
    fireEvent.change(groupSelect, { target: { value: 'grp-client' } });
    await waitFor(() => {
      expect(bridge.updateMeta).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: snap.selectedMeeting?.id,
        groupId: 'grp-client',
      });
    });

    // Wait for busyAction to settle before clicking pin button
    const pinBtn = screen.getByRole('button', { name: 'ปักหมุดการประชุมนี้' });
    await waitFor(() => {
      expect(pinBtn).not.toBeDisabled();
    });

    // Toggle pin in detail header
    fireEvent.click(pinBtn);
    await waitFor(() => {
      expect(bridge.updateMeta).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: snap.selectedMeeting?.id,
        pinned: true,
      });
    });

    // Click "+" on group "ลูกค้า GIS" -> opens LiveConsole with group pre-selected
    fireEvent.click(screen.getByRole('button', { name: 'อัดประชุมใหม่ในกลุ่ม ลูกค้า GIS' }));
    const liveGroupSelect = screen.getByLabelText('กลุ่มการประชุม') as HTMLSelectElement;
    expect(liveGroupSelect.value).toBe('grp-client');

    // Start recording passes groupId
    fireEvent.click(screen.getByRole('button', { name: /อัดเสียงประชุม/ }));
    await waitFor(() => {
      expect(bridge.startRecording).toHaveBeenCalledWith(
        expect.objectContaining({
          groupId: 'grp-client',
        })
      );
    });
  });

  it('uses Windows Explorer labels and toast when running on win32', async () => {
    const baseSnap = buildDemoSnapshot();
    const winSnap: MeetingSnapshot = {
      ...baseSnap,
      environment: {
        ...baseSnap.environment,
        platform: 'win32',
      },
      selectedMeeting: baseSnap.selectedMeeting
        ? {
            ...baseSnap.selectedMeeting,
            hasPdfReport: true,
            pdfReportPath: 'C:\\Users\\Demo\\docs\\meetings\\m1\\report.pdf',
          }
        : null,
    };
    const openPdf = vi.fn().mockResolvedValue({
      ok: true,
      openedPath: 'C:\\Users\\Demo\\docs\\meetings\\m1\\report.pdf',
      message: null,
    });
    const revealFolder = vi.fn().mockResolvedValue({
      ok: true,
      openedPath: 'C:\\Users\\Demo\\docs\\meetings',
      message: null,
    });
    const bridge = makeMockBridge(winSnap);
    bridge.openPdf = openPdf;
    bridge.revealFolder = revealFolder;

    render(<App initialSnapshot={winSnap} injectedBridge={bridge} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /แสดงใน Explorer/ })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /แสดงใน Finder/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /แสดงใน Explorer/ }));
    await waitFor(() => {
      expect(openPdf).toHaveBeenCalledWith({
        projectPath: winSnap.projectPath,
        meetingId: winSnap.selectedMeeting!.id,
        kind: 'report',
        mode: 'reveal',
      });
    });

    // Open ProjectSwitcher popover -> should show "Explorer" button and Windows toast
    fireEvent.click(screen.getByRole('button', { name: /เปลี่ยนโปรเจกต์/ }));
    const explorerBtn = await screen.findByRole('button', { name: 'Explorer' });
    fireEvent.click(explorerBtn);
    await waitFor(() => {
      expect(revealFolder).toHaveBeenCalledWith({ projectPath: winSnap.projectPath });
      expect(screen.getByText('เปิดโฟลเดอร์ใน Explorer แล้ว')).toBeInTheDocument();
    });
  });

  it('filters transcript by active speakers, hides unused default speakers, renames speakers in Manage panel, and exports standalone transcript.pdf', async () => {
    const snap = buildDemoSnapshot('default');
    const selected = snap.selectedMeeting!;
    const renamedSnap: MeetingSnapshot = {
      ...snap,
      selectedMeeting: {
        ...selected,
        speakers: {
          ...selected.speakers,
          Me: 'สุกภัทร (Tech Lead)',
        },
        speakersUpdatedAt: '2026-12-17T10:00:00.000Z',
        hasTranscriptPdf: true,
        transcriptPdfUpdatedAt: '2026-12-17T09:50:00.000Z',
        transcriptPdfStale: true,
        transcriptPdfStaleReason: 'speakers',
      },
    };
    const exportedTxSnap: MeetingSnapshot = {
      ...renamedSnap,
      selectedMeeting: {
        ...renamedSnap.selectedMeeting!,
        hasTranscriptPdf: true,
        transcriptPdfUpdatedAt: '2026-12-17T10:05:00.000Z',
        transcriptPdfStale: false,
        transcriptPdfStaleReason: null,
        transcriptPdfPath: `${snap.projectPath}/docs/meetings/${selected.id}/transcript.pdf`,
      },
    };

    const bridge = makeMockBridge(snap);
    bridge.updateMeta = vi.fn().mockResolvedValue(renamedSnap);
    bridge.exportPdf = vi.fn().mockResolvedValue({
      pdfPath: `${snap.projectPath}/docs/meetings/${selected.id}/transcript.pdf`,
      kind: 'transcript',
      sizeBytes: 31200,
      updatedAt: '2026-12-17T10:05:00.000Z',
      includeTranscript: true,
      snapshot: exportedTxSnap,
    });
    bridge.openPdf = vi.fn().mockResolvedValue({
      ok: true,
      openedPath: `${snap.projectPath}/docs/meetings/${selected.id}/transcript.pdf`,
      message: null,
    });

    render(<App initialSnapshot={snap} injectedBridge={bridge} />);
    fireEvent.click(screen.getByRole('tab', { name: /บทสนทนา/i }));

    // Active speakers only (3 speakers in demo fixture; unused default 'Speaker' key is hidden)
    expect(screen.getByText('ผู้พูด 3 คน')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Speaker$/i })).not.toBeInTheDocument();

    // Filter by Speaker 2 (คุณนก)
    const nokChip = screen.getByRole('button', { name: /คุณนก \(Backend Engineer\)/ });
    fireEvent.click(nokChip);
    expect(nokChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('แสดง 1/5 ช่วง')).toBeInTheDocument();
    expect(screen.getByText(/GiST Index/)).toBeInTheDocument();
    expect(screen.queryByText(/สวัสดีครับ วันนี้สรุป Scope/)).not.toBeInTheDocument();

    // Search non-matching text -> filtered empty state with 1-click reset
    const searchInput = screen.getByLabelText('ค้นหาคำพูดหรือชื่อผู้พูด');
    fireEvent.change(searchInput, { target: { value: 'คำที่ไม่มีอยู่จริง' } });
    expect(screen.getByText('ไม่พบคำพูดที่ตรงกับเงื่อนไขการกรอง')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองทั้งหมด' }));
    expect(screen.getByText(/สวัสดีครับ วันนี้สรุป Scope/)).toBeInTheDocument();

    // Open Manage Speakers panel -> rename Me -> save
    fireEvent.click(screen.getByRole('button', { name: /จัดการชื่อ/ }));
    const meInput = screen.getByLabelText('ชื่อผู้พูดสำหรับ Me');
    fireEvent.change(meInput, { target: { value: 'สุกภัทร (Tech Lead)' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกชื่อผู้พูด' }));

    await waitFor(() => {
      expect(bridge.updateMeta).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: selected.id,
        speakers: expect.objectContaining({ Me: 'สุกภัทร (Tech Lead)' }),
      });
      expect(screen.getByText('ชื่อผู้พูดอัปเดตใหม่')).toBeInTheDocument();
    });

    // Export standalone transcript.pdf -> opens & reveals transcript.pdf
    fireEvent.click(screen.getByRole('button', { name: /อัปเดต PDF/ }));
    await waitFor(() => {
      expect(bridge.exportPdf).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: selected.id,
        kind: 'transcript',
      });
      expect(screen.getByRole('button', { name: /เปิด PDF/ })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /เปิด PDF/ }));
    await waitFor(() => {
      expect(bridge.openPdf).toHaveBeenCalledWith({
        projectPath: snap.projectPath,
        meetingId: selected.id,
        kind: 'transcript',
        mode: 'open',
      });
    });
  });

  it('shows mode mismatch badge when switching Summary PDF mode and disables summary+transcript when no transcript exists', () => {
    const base = buildDemoSnapshot('default');
    const exportedSummaryOnly: MeetingSnapshot = {
      ...base,
      selectedMeeting: {
        ...base.selectedMeeting!,
        hasPdfReport: true,
        pdfReportIncludesTranscript: false,
        pdfReportUpdatedAt: '2026-12-17T09:00:00.000Z',
        pdfReportStale: false,
      },
    };
    const bridge = makeMockBridge(exportedSummaryOnly);
    const view1 = render(<App initialSnapshot={exportedSummaryOnly} injectedBridge={bridge} />);

    expect(screen.getByRole('radio', { name: 'เฉพาะสรุป' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: 'สรุป + บทสนทนา' }));
    expect(screen.getByText('สลับโหมดแล้ว — กดอัปเดต')).toBeInTheDocument();
    view1.unmount();

    // Summary without transcript -> disables "สรุป + บทสนทนา"
    const noTxSnap: MeetingSnapshot = {
      ...base,
      selectedMeeting: {
        ...base.selectedMeeting!,
        hasTranscript: false,
        transcriptSegments: [],
        transcriptMarkdown: '',
      },
    };
    render(<App initialSnapshot={noTxSnap} injectedBridge={makeMockBridge(noTxSnap)} />);
    expect(screen.getByRole('radio', { name: 'สรุป + บทสนทนา' })).toBeDisabled();
  });

  it('supports Live Incremental mode toggle before recording, 3-tab LiveConsole during recording, pause/resume control, and Live Draft polish CTA', async () => {
    // 1. Toggle pill "สรุปสดระหว่างอัด" passes liveMode: true into startRecording
    const emptySnap = buildDemoSnapshot('empty');
    const prepBridge = makeMockBridge(emptySnap);
    const view1 = render(<App initialSnapshot={emptySnap} injectedBridge={prepBridge} />);

    const liveSwitch = screen.getByRole('switch', { name: /สรุปสดระหว่างอัด/ });
    expect(liveSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByLabelText('ความเร็วสรุปสด')).not.toBeInTheDocument();
    fireEvent.click(liveSwitch);
    expect(liveSwitch).toHaveAttribute('aria-checked', 'true');

    const presetSelect = screen.getByLabelText('ความเร็วสรุปสด');
    fireEvent.change(presetSelect, { target: { value: 'balanced' } });

    fireEvent.click(screen.getByRole('button', { name: /อัดเสียงประชุม/ }));
    await waitFor(() => {
      expect(prepBridge.startRecording).toHaveBeenCalledWith(
        expect.objectContaining({
          liveMode: true,
          liveSpeedPreset: 'balanced',
        })
      );
    });
    view1.unmount();

    // 2. Active live recording renders Live status bar (with updated clock + countdown) + 3 tabs + Pause Live button
    const recBase = buildDemoSnapshot('recording');
    const activeMeeting = {
      ...recBase.meetings[0],
      summaryStage: 'live_draft' as const,
      summaryMarkdown: '# สรุปสด\n\n- ประเด็นทดสอบ Live Incremental',
      transcriptSegments: [
        { startSec: 12, endSec: 25, speakerKey: 'Me', text: 'ข้อความสดช่วงแรก', sessionIndex: 1 },
      ],
    };
    const liveRecSnap: MeetingSnapshot = {
      ...recBase,
      recording: {
        ...recBase.recording,
        isRecording: true,
        state: 'recording',
        elapsedSec: 75,
        liveMode: true,
        meetingId: activeMeeting.id,
      },
      meetings: [activeMeeting, ...recBase.meetings.slice(1)],
      selectedMeeting: activeMeeting,
      livePipeline: {
        meetingId: activeMeeting.id,
        enabled: true,
        paused: false,
        userPaused: false,
        status: 'listening',
        sttEngine: 'local_whisper',
        summaryEngine: 'agy_cli',
        liveSpeedPreset: 'fast',
        liveChunkSeconds: 60,
        summaryEveryChunks: 2,
        pendingChunkCount: 0,
        processedChunks: 2,
        skippedSilentChunks: 1,
        lastSummaryAt: '2026-12-20T10:30:15.000Z',
        progressMessage: 'กำลังรอครบช่วงเสียง (60 วิ/รอบ)...',
        logs: [],
      },
    };
    const liveBridge = makeMockBridge(liveRecSnap);
    liveBridge.setLiveProcessing = vi.fn().mockResolvedValue(liveRecSnap);
    const view2 = render(<App initialSnapshot={liveRecSnap} injectedBridge={liveBridge} />);

    expect(screen.getByText(/ประเด็นทดสอบ Live Incremental/)).toBeInTheDocument();
    expect(screen.getByText(/ประมวลผลแล้ว 2 ช่วง/)).toBeInTheDocument();
    expect(screen.getByText(/รอบถัดไป ~45 วิ/)).toBeInTheDocument();
    expect(screen.getByText(/อัปเดต \d{2}:\d{2}:\d{2}/)).toBeInTheDocument();

    // Switch to live transcript tab
    fireEvent.click(screen.getByRole('tab', { name: /บทสนทนาสด/ }));
    expect(screen.getByText('ข้อความสดช่วงแรก')).toBeInTheDocument();

    // Pause live processing mid-meeting
    fireEvent.click(screen.getByRole('button', { name: /พักสรุปสด/ }));
    await waitFor(() => {
      expect(liveBridge.setLiveProcessing).toHaveBeenCalledWith({
        projectPath: liveRecSnap.projectPath,
        meetingId: activeMeeting.id,
        action: 'pause',
      });
    });
    view2.unmount();

    // 3. Post-recording SummaryView shows LIVE DRAFT banner + 1-click Final Polish button
    const draftBase = buildDemoSnapshot('default');
    const draftSnap: MeetingSnapshot = {
      ...draftBase,
      selectedMeeting: {
        ...draftBase.selectedMeeting!,
        summaryStage: 'live_draft',
        hasPdfReport: false,
      },
    };
    const draftBridge = makeMockBridge(draftSnap);
    render(<App initialSnapshot={draftSnap} injectedBridge={draftBridge} />);
    expect(screen.getByText('LIVE DRAFT')).toBeInTheDocument();
    const polishBtn = screen.getByRole('button', { name: /เรียบเรียงฉบับสมบูรณ์/ });
    expect(polishBtn).toBeInTheDocument();
  });

  it('keeps live Draft and livePipeline visible across 500ms polls after starting a new live recording from an older meeting', async () => {
    const initialSnap = buildDemoSnapshot('default');
    const oldMeetingId = initialSnap.selectedMeeting!.id;
    const newRecMeeting = {
      ...initialSnap.meetings[0],
      id: '2026-12-20_brand-new-live',
      title: 'Brand New Live Session',
      status: 'recording',
      summaryStage: 'live_draft' as const,
      summaryMarkdown: '# สรุปสดใหม่\n\n- เนื้อหาสดต้องไม่หายตอน poll',
      transcriptSegments: [
        { startSec: 5, endSec: 15, speakerKey: 'Me', text: 'บทสนทนาสดใหม่', sessionIndex: 1 },
      ],
    };
    const recordingSnap: MeetingSnapshot = {
      ...initialSnap,
      recording: {
        ...initialSnap.recording,
        isRecording: true,
        state: 'recording',
        meetingId: newRecMeeting.id,
        title: newRecMeeting.title,
        source: 'both',
        micMuted: false,
        liveMode: true,
        elapsedSec: 65,
      },
      meetings: [newRecMeeting, ...initialSnap.meetings],
      selectedMeeting: newRecMeeting,
      livePipeline: {
        meetingId: newRecMeeting.id,
        enabled: true,
        paused: false,
        userPaused: false,
        status: 'listening',
        sttEngine: 'antigravity_native',
        summaryEngine: 'agy_cli',
        liveChunkSeconds: 180,
        summaryEveryChunks: 1,
        pendingChunkCount: 0,
        processedChunks: 1,
        skippedSilentChunks: 0,
        progressMessage: 'กำลังรอครบช่วงเสียง (180 วิ/รอบ)...',
        logs: [],
      },
    };

    const bridge = makeMockBridge(initialSnap);
    bridge.startRecording = vi.fn().mockResolvedValue(recordingSnap);
    bridge.fetchSnapshot = vi.fn().mockImplementation(async (params) => {
      // Simulate server returning old meeting if stale meetingId were sent
      if (params?.meetingId && params.meetingId !== newRecMeeting.id) {
        return {
          ...recordingSnap,
          selectedMeeting: initialSnap.selectedMeeting,
          livePipeline: null,
        };
      }
      return recordingSnap;
    });

    render(<App initialSnapshot={initialSnap} injectedBridge={bridge} />);
    expect(oldMeetingId).not.toBe(newRecMeeting.id);

    // Click header "อัดประชุมใหม่" -> enable Live -> click "อัดเสียงประชุม"
    fireEvent.click(screen.getAllByRole('button', { name: 'อัดประชุมใหม่' })[0]);
    fireEvent.click(screen.getByRole('switch', { name: /สรุปสดระหว่างอัด/ }));
    fireEvent.click(screen.getByRole('button', { name: /อัดเสียงประชุม/ }));

    await waitFor(() => {
      expect(screen.getByText(/เนื้อหาสดต้องไม่หายตอน poll/)).toBeInTheDocument();
    });

    // Wait for at least one 500ms poll tick and confirm it requested newRecMeeting.id (not oldMeetingId) and kept Live Draft visible
    await waitFor(
      () => {
        expect(bridge.fetchSnapshot).toHaveBeenCalledWith(
          expect.objectContaining({ meetingId: newRecMeeting.id })
        );
      },
      { timeout: 2000 }
    );
    expect(screen.getByText(/เนื้อหาสดต้องไม่หายตอน poll/)).toBeInTheDocument();
    expect(screen.getByText(/ประมวลผลแล้ว 1 ช่วง/)).toBeInTheDocument();
  });
});
