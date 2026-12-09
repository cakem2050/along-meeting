import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadMeetingConfig, redactMeetingConfigForUi, saveMeetingConfig } from './meeting-config.mjs';
import { MeetingService } from './meeting-service.mjs';
import {
  addBookmark,
  createMeetingSession,
  ensureMeetingsGitignore,
  getMeeting,
  saveSummary,
  saveTranscript,
} from './meeting-store.mjs';
import {
  buildReportHtml,
  detectPdfBrowser,
  generateMeetingPdf,
  markdownToHtml,
} from './pdf-report.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('markdownToHtml converts headings, tables, lists, timestamps, and escapes raw HTML safely', () => {
  const md = [
    '# Title to Strip',
    '',
    '## Executive Summary',
    '',
    '- **[01:15]** สรุปการออกแบบ API พร้อม `<script>alert(1)</script>`',
    '- [x] ตรวจสอบ schema',
    '',
    '| งาน | ผู้รับผิดชอบ |',
    '| :--- | :--- |',
    '| ทำ PDF Export | ทีม Dev |',
  ].join('\n');

  const html = markdownToHtml(md, { stripFirstH1: true });
  assert.ok(!html.includes('Title to Strip'));
  assert.ok(html.includes('<h3>Executive Summary</h3>'));
  assert.ok(html.includes('<span class="ts-pill">01:15</span>'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<table>'));
  assert.ok(html.includes('ทำ PDF Export'));
  assert.ok(html.includes('task-box checked'));
});

test('buildReportHtml renders executive layout, branding, action items, bookmarks, and optional transcript appendix', () => {
  const meeting = {
    id: '2026-12-04-sprint-abc123',
    title: 'Sprint 14 Planning',
    template: 'standup_sprint',
    createdAt: '2026-12-04T09:00:00.000Z',
    summaryUpdatedAt: '2026-12-04T10:00:00.000Z',
    durationSec: 2700,
    speakers: { Me: 'Bank', Participant: 'Alice' },
    summaryMarkdown: '# Sprint 14 Planning\n\n## Sprint Goal\n- ส่งมอบฟีเจอร์ Export PDF',
    decisions: ['ใช้ Headless Browser ในเครื่องสร้าง PDF'],
    actionItems: [
      { title: 'สร้าง pdf-report.mjs', owner: 'Bank', dueDate: '2026-12-05', priority: 'High' },
    ],
    bookmarks: [
      { id: 'bm-1', timeSec: 90, timestamp: '01:30', tag: 'decision', text: 'ยืนยันใช้ A4 Portrait' },
    ],
    transcriptSegments: [
      { startSec: 10, endSec: 20, speakerKey: 'Me', text: 'เริ่มประชุม Sprint 14 ครับ' },
    ],
  };

  const withoutTx = buildReportHtml({
    meeting,
    branding: {
      pdfOrgName: 'One Geo Survey',
      pdfFooterText: 'Confidential — Internal',
    },
    includeTranscript: false,
  });

  assert.ok(withoutTx.includes('One Geo Survey'));
  assert.ok(withoutTx.includes('Confidential — Internal'));
  assert.ok(withoutTx.includes('Sprint 14 Planning'));
  assert.ok(withoutTx.includes('ใช้ Headless Browser ในเครื่องสร้าง PDF'));
  assert.ok(withoutTx.includes('สร้าง pdf-report.mjs'));
  assert.ok(withoutTx.includes('ยืนยันใช้ A4 Portrait'));
  assert.ok(!withoutTx.includes('APPENDIX · FULL TRANSCRIPT'));

  const withTx = buildReportHtml({
    meeting,
    branding: { pdfOrgName: 'One Geo Survey' },
    includeTranscript: true,
  });
  assert.ok(withTx.includes('APPENDIX · FULL TRANSCRIPT'));
  assert.ok(withTx.includes('เริ่มประชุม Sprint 14 ครับ'));
});

test('ensureMeetingsGitignore includes docs/meetings/**/report.pdf and migrates legacy .gitignore', () => {
  const projectDir = makeTempDir('meeting-gi-');
  try {
    // Legacy .gitignore with marker but without report.pdf
    fs.writeFileSync(
      path.join(projectDir, '.gitignore'),
      '# Along Meeting audio artifacts (auto-managed by along-meeting)\ndocs/meetings/**/audio/\n',
      'utf-8'
    );
    const first = ensureMeetingsGitignore(projectDir);
    assert.equal(first.updated, true);
    const content = fs.readFileSync(path.join(projectDir, '.gitignore'), 'utf-8');
    assert.ok(content.includes('docs/meetings/**/report.pdf'));

    const second = ensureMeetingsGitignore(projectDir);
    assert.equal(second.updated, false);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('meeting-config persists and redacts PDF branding settings', () => {
  const dataDir = makeTempDir('meeting-cfg-');
  try {
    saveMeetingConfig(dataDir, {
      pdfOrgName: 'Along Studio',
      pdfLogoPath: '/tmp/logo.png',
      pdfFooterText: 'Internal Only',
    });
    const loaded = loadMeetingConfig(dataDir);
    assert.equal(loaded.pdfOrgName, 'Along Studio');
    assert.equal(loaded.pdfLogoPath, '/tmp/logo.png');
    assert.equal(loaded.pdfFooterText, 'Internal Only');

    const redacted = redactMeetingConfigForUi(loaded, dataDir);
    assert.equal(redacted.pdfOrgName, 'Along Studio');
    assert.equal(redacted.pdfLogoPath, '/tmp/logo.png');
    assert.equal(redacted.pdfFooterText, 'Internal Only');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('generateMeetingPdf creates report.pdf atomically using injected execFileFn and updates metadata', async () => {
  const projectDir = makeTempDir('meeting-pdf-mock-');
  try {
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Architecture Review',
      template: 'tech_review',
    });
    addBookmark(projectDir, session.id, { timeSec: 45, text: 'Check latency', tag: 'note' });
    saveTranscript(projectDir, session.id, {
      engine: 'antigravity_native',
      segments: [{ startSec: 0, endSec: 12, speakerKey: 'Me', text: 'ทดสอบระบบ' }],
    });
    saveSummary(projectDir, session.id, {
      template: 'tech_review',
      markdown: '# Architecture Review\n\n- ตกลงใช้ SQLite + JSON',
      decisions: ['ใช้ JSON atomic write'],
      actionItems: [{ title: 'Benchmark PDF export', owner: 'Me', dueDate: '2026-12-10', priority: 'High' }],
    });

    const fakePdfBytes = Buffer.from(`%PDF-1.4\n${'0'.repeat(256)}\n%%EOF\n`, 'utf-8');
    let capturedArgs = null;
    const res = await generateMeetingPdf({
      projectPath: projectDir,
      meetingId: session.id,
      branding: { pdfOrgName: 'Test Org' },
      includeTranscript: true,
      browserPath: process.execPath, // guaranteed existing executable path for test
      execFileFn: async (_cmd, args) => {
        capturedArgs = args;
        const pdfArg = args.find((a) => a.startsWith('--print-to-pdf='));
        assert.ok(pdfArg);
        const outPath = pdfArg.slice('--print-to-pdf='.length);
        fs.writeFileSync(outPath, fakePdfBytes);
        return { ok: true, stdout: '', stderr: '' };
      },
    });

    assert.ok(capturedArgs.includes('--headless=new'));
    assert.ok(fs.existsSync(res.pdfPath));
    assert.equal(path.basename(res.pdfPath), 'report.pdf');
    assert.equal(res.includeTranscript, true);

    const reloaded = getMeeting(projectDir, session.id, { includeContent: false });
    assert.equal(reloaded.hasPdfReport, true);
    assert.equal(reloaded.pdfReportIncludesTranscript, true);
    assert.equal(reloaded.pdfReportError, null);
    assert.ok(reloaded.pdfReportUpdatedAt);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('MeetingService meeting_save_summary auto-generates real PDF and meeting_export_pdf supports transcript appendix', async () => {
  const browser = detectPdfBrowser();
  if (!browser) {
    // Skip real browser render assertion on CI without Chrome/Brave/Edge
    return;
  }
  const projectDir = makeTempDir('meeting-pdf-real-');
  const dataDir = makeTempDir('meeting-pdf-data-');
  try {
    const service = new MeetingService(dataDir);
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'ประชุมสรุปงาน Q4 — ภาษาไทย',
      template: 'general_mom',
    });
    saveTranscript(projectDir, session.id, {
      engine: 'antigravity_native',
      segments: [
        { startSec: 5, endSec: 15, speakerKey: 'Me', text: 'สรุปแผนงานไตรมาส 4 พร้อมออกรายงาน PDF' },
      ],
    });

    const saveRes = await service.handleToolCall('meeting_save_summary', {
      projectPath: projectDir,
      meetingId: session.id,
      template: 'general_mom',
      markdown: '# สรุปการประชุม Q4\n\n## 1. Executive Summary\n- [00:05] อนุมัติฟีเจอร์ออกรายงาน PDF หลังจบการประชุม',
      decisions: ['เปิดใช้งาน Auto-export PDF หลังสรุปประชุม'],
      actionItems: [
        { title: 'ทดสอบการแสดงผลฟอนต์ภาษาไทยใน PDF', owner: 'ทีม QA', dueDate: '2026-12-06', priority: 'High' },
      ],
    });

    assert.equal(saveRes.structuredContent.hasPdfReport, true);
    assert.ok(fs.existsSync(saveRes.structuredContent.pdfReportPath));
    const pdfHeader = fs.readFileSync(saveRes.structuredContent.pdfReportPath).subarray(0, 5).toString('utf-8');
    assert.equal(pdfHeader, '%PDF-');

    const exportRes = await service.handleToolCall('meeting_export_pdf', {
      projectPath: projectDir,
      meetingId: session.id,
      includeTranscript: true,
    });
    assert.equal(exportRes.structuredContent.includeTranscript, true);
    assert.ok(exportRes.structuredContent.sizeBytes > 1000);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
