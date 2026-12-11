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
  PDF_ENGINE_DISPLAY_NAME,
  PDF_ENGINE_ID,
  buildReportDocDefinition,
  generateMeetingPdf,
  isAsciiOnly,
  loadLogoAsset,
  markdownToPdfNodes,
  parseInlineMarkdownRuns,
  sanitizePdfText,
  segmentThaiText,
} from './pdf-report.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function collectText(node, acc = []) {
  if (typeof node === 'string') {
    acc.push(node);
    return acc;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectText(item, acc);
    return acc;
  }
  if (node && typeof node === 'object') {
    if (node.text !== undefined) collectText(node.text, acc);
    if (node.stack) collectText(node.stack, acc);
    if (node.columns) collectText(node.columns, acc);
    if (node.table?.body) collectText(node.table.body, acc);
  }
  return acc;
}

test('sanitizePdfText replaces common emojis cleanly and strips unsupported pictographs', () => {
  const sanitized = sanitizePdfText('สรุปประชุม ✅ ระวัง ⚠️ ข้อผิดพลาด ❌ และ 🚀🔥');
  assert.ok(sanitized.includes('[OK]'));
  assert.ok(sanitized.includes('[!]'));
  assert.ok(sanitized.includes('[X]'));
  assert.ok(!sanitized.includes('🚀'));
  assert.ok(!sanitized.includes('🔥'));
});

test('segmentThaiText inserts ZWSP at Thai word boundaries while keeping ASCII untouched', () => {
  assert.equal(segmentThaiText('Hello World 123'), 'Hello World 123');
  const segmented = segmentThaiText('ทดสอบการตัดคำภาษาไทยยาวๆโดยไม่มีเว้นวรรค');
  assert.ok(segmented.includes('\u200B'));
  assert.equal(segmented.replace(/\u200B/g, ''), 'ทดสอบการตัดคำภาษาไทยยาวๆโดยไม่มีเว้นวรรค');
});

test('parseInlineMarkdownRuns switches monospace only for ASCII code and falls back to Thai font for Thai code', () => {
  const runs = parseInlineMarkdownRuns(
    'เช็ก `report.pdf` และ `รายงานสรุป.pdf` เวลา [01:15] **สำคัญ** [docs](https://example.com)'
  );
  const asciiCodeRun = runs.find((r) => typeof r === 'object' && r.text?.includes('report.pdf'));
  const thaiCodeRun = runs.find((r) => typeof r === 'object' && r.text?.replace(/\u200B/g, '').includes('รายงานสรุป.pdf'));
  const tsRun = runs.find((r) => typeof r === 'object' && r.text?.includes('01:15'));
  const linkRun = runs.find((r) => typeof r === 'object' && r.link === 'https://example.com');
  const boldRun = runs.find((r) => typeof r === 'object' && r.bold === true);

  assert.equal(isAsciiOnly('report.pdf'), true);
  assert.equal(isAsciiOnly('รายงานสรุป.pdf'), false);
  assert.equal(asciiCodeRun?.font, 'IBMPlexMono');
  assert.equal(thaiCodeRun?.font, 'IBMPlexSansThai');
  assert.equal(tsRun?.font, 'IBMPlexMono');
  assert.equal(linkRun?.decoration, 'underline');
  assert.ok(boldRun?.text?.replace(/\u200B/g, '').includes('สำคัญ'));
});

test('markdownToPdfNodes converts headings, vector checkboxes, tables, quotes, and code blocks', () => {
  const md = [
    '# Title to Strip',
    '',
    '## Executive Summary',
    '',
    '- [x] ตรวจสอบ schema',
    '- [ ] อัปเดตเอกสาร',
    '',
    '> หมายเหตุสำคัญจากที่ประชุม',
    '',
    '| งาน | ผู้รับผิดชอบ |',
    '| :--- | :--- |',
    '| ทำ PDF Export | ทีม Dev |',
    '',
    '```js',
    'const x = 1;',
    '```',
  ].join('\n');

  const nodes = markdownToPdfNodes(md, { stripFirstH1: true });
  const flatText = collectText(nodes).join(' ').replace(/\u200B/g, '');
  assert.ok(!flatText.includes('Title to Strip'));
  assert.ok(flatText.includes('Executive Summary'));
  assert.ok(flatText.includes('ตรวจสอบ schema'));
  assert.ok(flatText.includes('ทำ PDF Export'));
  assert.ok(flatText.includes('หมายเหตุสำคัญจากที่ประชุม'));
  assert.ok(flatText.includes('const x = 1;'));

  // Verify GFM table has repeating headerRows: 1
  const gfmTable = nodes.find((n) => n?.table?.headerRows === 1);
  assert.ok(gfmTable);

  // Verify task list renders vector canvas checkboxes instead of text checkmarks
  const listNode = nodes.find((n) => Array.isArray(n?.stack) && n.stack.some((item) => item?.columns?.[0]?.canvas));
  assert.ok(listNode);
});

test('loadLogoAsset supports PNG/JPG/SVG and returns non-fatal warning for legacy .webp', () => {
  const dir = makeTempDir('meeting-logo-');
  try {
    const webpPath = path.join(dir, 'logo.webp');
    fs.writeFileSync(webpPath, Buffer.from('RIFF0000WEBP'));
    const webpRes = loadLogoAsset(webpPath);
    assert.equal(webpRes.ok, false);
    assert.ok(webpRes.warning && webpRes.warning.includes('.webp'));

    const svgPath = path.join(dir, 'logo.svg');
    fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle r="5"/></svg>');
    const svgRes = loadLogoAsset(svgPath);
    assert.equal(svgRes.ok, true);
    assert.equal(svgRes.kind, 'svg');
    assert.ok(!svgRes.svgText.includes('<script>'));

    const pngPath = path.join(dir, 'logo.png');
    fs.writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const pngRes = loadLogoAsset(pngPath);
    assert.equal(pngRes.ok, true);
    assert.equal(pngRes.kind, 'image');
    assert.ok(pngRes.dataUrl.startsWith('data:image/png;base64,'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildReportDocDefinition renders executive layout, branding, action items, bookmarks, and optional transcript appendix', () => {
  const meeting = {
    id: '2026-12-04-sprint-abc123',
    title: 'Sprint 14 Planning',
    template: 'standup_sprint',
    createdAt: '2026-12-04T09:00:00.000Z',
    summaryUpdatedAt: '2026-12-04T10:00:00.000Z',
    durationSec: 2700,
    speakers: { Me: 'Bank', Participant: 'Alice' },
    summaryMarkdown: '# Sprint 14 Planning\n\n## Sprint Goal\n- ส่งมอบฟีเจอร์ Export PDF ไร้เบราว์เซอร์',
    decisions: ['ใช้ Built-in pdfmake สร้าง PDF ทุกแพลตฟอร์ม'],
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

  const withoutTx = buildReportDocDefinition({
    meeting,
    branding: {
      pdfOrgName: 'One Geo Survey',
      pdfFooterText: 'Confidential — Internal',
    },
    includeTranscript: false,
  });

  const textWithoutTx = collectText(withoutTx.content).join(' ').replace(/\u200B/g, '');
  assert.equal(withoutTx.pageSize, 'A4');
  assert.equal(withoutTx.header(1), null);
  assert.ok(withoutTx.header(2));
  const footerText = collectText(withoutTx.footer(1, 3)).join(' ').replace(/\u200B/g, '');
  assert.ok(footerText.includes('Confidential — Internal'));
  assert.ok(footerText.includes('หน้า 1 / 3'));

  assert.ok(textWithoutTx.includes('ONE GEO SURVEY'));
  assert.ok(textWithoutTx.includes('Sprint 14 Planning'));
  assert.ok(textWithoutTx.includes('ใช้ Built-in pdfmake สร้าง PDF ทุกแพลตฟอร์ม'));
  assert.ok(textWithoutTx.includes('สร้าง pdf-report.mjs'));
  assert.ok(textWithoutTx.includes('ยืนยันใช้ A4 Portrait'));
  assert.ok(!textWithoutTx.includes('APPENDIX · FULL TRANSCRIPT'));

  const withTx = buildReportDocDefinition({
    meeting,
    branding: { pdfOrgName: 'One Geo Survey' },
    includeTranscript: true,
  });
  const textWithTx = collectText(withTx.content).join(' ').replace(/\u200B/g, '');
  assert.ok(textWithTx.includes('APPENDIX · FULL TRANSCRIPT'));
  assert.ok(textWithTx.includes('เริ่มประชุม Sprint 14 ครับ'));
});

test('ensureMeetingsGitignore includes docs/meetings/**/report.pdf and migrates legacy .gitignore', () => {
  const projectDir = makeTempDir('meeting-gi-');
  try {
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

test('generateMeetingPdf creates report.pdf atomically using injected renderPdfFn, handles .webp warning, and retries on broken SVG', async () => {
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
      markdown: '# Architecture Review\n\n- ตกลงใช้ Built-in pdfmake',
      decisions: ['ใช้ JSON atomic write'],
      actionItems: [{ title: 'Benchmark PDF export', owner: 'Me', dueDate: '2026-12-10', priority: 'High' }],
    });

    const webpPath = path.join(projectDir, 'legacy-logo.webp');
    fs.writeFileSync(webpPath, Buffer.from('RIFF0000WEBP'));

    const fakePdfBytes = Buffer.from(`%PDF-1.3\n${'0'.repeat(256)}\n%%EOF\n`, 'utf-8');
    let capturedDocDef = null;
    const res = await generateMeetingPdf({
      projectPath: projectDir,
      meetingId: session.id,
      branding: { pdfOrgName: 'Test Org', pdfLogoPath: webpPath },
      includeTranscript: true,
      renderPdfFn: async (docDef, outPath) => {
        capturedDocDef = docDef;
        fs.writeFileSync(outPath, fakePdfBytes);
      },
    });

    assert.equal(capturedDocDef?.pageSize, 'A4');
    assert.ok(fs.existsSync(res.pdfPath));
    assert.equal(path.basename(res.pdfPath), 'report.pdf');
    assert.equal(res.includeTranscript, true);
    assert.equal(res.pdfEngine, PDF_ENGINE_ID);
    assert.equal(res.engineName, PDF_ENGINE_DISPLAY_NAME);
    assert.equal(res.warnings.length, 1);
    assert.ok(res.warnings[0].includes('.webp'));

    const reloaded = getMeeting(projectDir, session.id, { includeContent: false });
    assert.equal(reloaded.hasPdfReport, true);
    assert.equal(reloaded.pdfReportIncludesTranscript, true);
    assert.equal(reloaded.pdfReportError, null);
    assert.ok(reloaded.pdfReportUpdatedAt);

    // SVG fallback test: first call throws, retry without SVG succeeds
    const svgPath = path.join(projectDir, 'broken.svg');
    fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"><broken/></svg>');
    let renderCalls = 0;
    const svgFallbackRes = await generateMeetingPdf({
      projectPath: projectDir,
      meetingId: session.id,
      branding: { pdfOrgName: 'Test Org', pdfLogoPath: svgPath },
      renderPdfFn: async (_docDef, outPath) => {
        renderCalls += 1;
        if (renderCalls === 1) {
          throw new Error('SVG parse error');
        }
        fs.writeFileSync(outPath, fakePdfBytes);
      },
    });
    assert.equal(renderCalls, 2);
    assert.equal(svgFallbackRes.warnings.length, 1);
    assert.ok(svgFallbackRes.warnings[0].includes('SVG'));
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('MeetingService meeting_save_summary auto-generates real browserless Thai PDF and meeting_export_pdf supports transcript appendix', async () => {
  const projectDir = makeTempDir('meeting-pdf-real-');
  const dataDir = makeTempDir('meeting-pdf-data-');
  try {
    const service = new MeetingService(dataDir);
    const initialSnap = service.buildSnapshot({ projectPath: projectDir });
    assert.equal(initialSnap.environment.pdfReady, true);
    assert.equal(initialSnap.environment.pdfEngine, PDF_ENGINE_ID);
    assert.equal(initialSnap.config.pdfEngine, PDF_ENGINE_ID);

    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'ประชุมสรุปงาน Q4 — น้ำผึ้ง ผู้ใหญ่ ที่อยู่',
      template: 'general_mom',
    });
    saveTranscript(projectDir, session.id, {
      engine: 'antigravity_native',
      segments: [
        {
          startSec: 5,
          endSec: 15,
          speakerKey: 'Me',
          text: 'สรุปแผนงานไตรมาส 4 พร้อมออกรายงาน PDF ภาษาไทยโดยไม่ต้องใช้เบราว์เซอร์',
        },
      ],
    });

    const saveRes = await service.handleToolCall('meeting_save_summary', {
      projectPath: projectDir,
      meetingId: session.id,
      template: 'general_mom',
      markdown:
        '# สรุปการประชุม Q4\n\n## 1. Executive Summary ✅\n- [00:05] อนุมัติฟีเจอร์ออกรายงาน `report.pdf` และ `รายงานสรุป.pdf` หลังจบการประชุม',
      decisions: ['เปิดใช้งาน Auto-export PDF ด้วย Built-in pdfmake'],
      actionItems: [
        { title: 'ทดสอบการแสดงผลฟอนต์ภาษาไทยใน PDF (น้ำผึ้ง ปฏิเสธ)', owner: 'ทีม QA', dueDate: '2026-12-06', priority: 'High' },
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
    assert.equal(exportRes.structuredContent.pdfEngine, PDF_ENGINE_ID);
    assert.ok(exportRes.structuredContent.sizeBytes > 5000);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
