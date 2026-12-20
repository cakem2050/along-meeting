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
  updateMeetingMeta,
} from './meeting-store.mjs';
import {
  PDF_ENGINE_DISPLAY_NAME,
  PDF_ENGINE_ID,
  buildReportDocDefinition,
  buildTranscriptDocDefinition,
  generateMeetingPdf,
  generateTranscriptPdf,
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

test('segmentThaiText keeps hyphenated, slashed, and colon tokens intact without awkward breaks', () => {
  const sample = 'ขึ้น Pop-up ขั้นตอน 1-2-3 ทำ Single Sign-On เวลา 22:00 น. และ Search/Sort';
  const segmented = segmentThaiText(sample);
  assert.ok(!segmented.includes('\u200B-'), `should not insert ZWSP before hyphen: ${JSON.stringify(segmented)}`);
  assert.ok(!segmented.includes('\u200B/'), `should not insert ZWSP before slash: ${JSON.stringify(segmented)}`);
  assert.ok(!segmented.includes(':\u200B'), `should not insert ZWSP after colon: ${JSON.stringify(segmented)}`);
  assert.ok(segmented.includes('Pop-up'));
  assert.ok(segmented.includes('1-2-3'));
  assert.ok(segmented.includes('Sign-On'));
  assert.ok(segmented.includes('22:00'));
  assert.ok(segmented.includes('Search/Sort'));
  assert.equal(segmented.replace(/\u200B/g, ''), sample);
});

test('parseInlineMarkdownRuns parses nested inline code inside bold and uses NBSP inside pills', () => {
  const runs = parseInlineMarkdownRuns(
    '**กำหนดส่ง (Due Date) ที่ยังเป็น `TBD`:** อ้างอิง [41:55], [54:30]'
  );
  const flatText = runs.map((r) => (typeof r === 'string' ? r : r.text)).join('').replace(/\u200B/g, '');
  assert.ok(!flatText.includes('`TBD`'), `literal backticks should not remain: ${flatText}`);
  const tbdRun = runs.find((r) => typeof r === 'object' && r.text?.includes('TBD'));
  assert.equal(tbdRun?.font, 'IBMPlexMono');
  assert.equal(tbdRun?.bold, true);
  assert.ok(tbdRun?.text?.startsWith('\u00A0') && tbdRun?.text?.endsWith('\u00A0'));

  const tsRun = runs.find((r) => typeof r === 'object' && r.text?.includes('41:55'));
  assert.equal(tsRun?.font, 'IBMPlexMono');
  assert.ok(tsRun?.text?.startsWith('\u00A0') && tsRun?.text?.endsWith('\u00A0'));
});

test('markdownToPdfNodes allocates wider columns to long text cells in GFM tables', () => {
  const md = [
    '| # | รายละเอียดงานที่ต้องดำเนินการ | ผู้รับผิดชอบ | สถานะ |',
    '| :--- | :--- | :--- | :--- |',
    '| 1 | ปรับปรุงระบบเชื่อมต่อ ThaID และทางรัฐบนหน้า Login พร้อมทำหน้า Consent ให้ผู้ใช้ผูกบัญชีครั้งแรกได้ทันที | พี่แป้ง | High |',
    '| 2 | ทดสอบ Export CSV และตรวจสอบฟอนต์ TH Sarabun บน OnlyOffice | พี่โอ๋ | Low |',
  ].join('\n');

  const nodes = markdownToPdfNodes(md);
  const tableNode = nodes.find((n) => n?.table?.headerRows === 1);
  assert.ok(tableNode);
  const widths = tableNode.table.widths;
  assert.equal(widths.length, 4);
  // Long description column should be flex '*' while short columns use fixed numeric widths
  assert.equal(widths[1], '*');
  assert.ok(typeof widths[0] === 'number' && widths[0] <= 32);
  assert.ok(typeof widths[3] === 'number' && widths[3] <= 70);
});

test('buildReportDocDefinition upgrades Key Decisions and Action Items in-place without duplication, enriches timestamps and participants', () => {
  const meeting = {
    id: '2026-12-11-dga-weekly',
    title: 'Meeting-DGA-Weekly-11-12-2026',
    template: 'general_mom',
    createdAt: '2026-12-11T08:02:00.000Z',
    summaryUpdatedAt: '2026-12-11T09:30:00.000Z',
    durationSec: 4353,
    speakers: { Participant: 'Participant(s)' },
    summaryMarkdown: [
      '# สรุปการประชุม: Meeting-DGA-Weekly-11-12-2026',
      '- **วันที่:** 2026-12-11 | **ระยะเวลา:** 72:33 | **ผู้เข้าร่วม:** Participant(s) — พี่โอ๋, ป๊อป (ศรุต), ไวท์, อ๋อง',
      '',
      '## 1. Executive Summary',
      '- ภาพรวมการใช้งาน WorkD เติบโตต่อเนื่อง',
      '',
      '## 2. Key Decisions (มติที่ประชุม)',
      '- **[27:30]** ปรับ Flow การผูกบัญชี ThaID / ทางรัฐ ครั้งแรกจากหน้า Login',
      '- **[36:30]** กำหนดขึ้น Production ฟีเจอร์ Sticker วันที่ 18',
      '',
      '## 3. Action Items',
      '| งาน (Task) | ผู้รับผิดชอบ (Owner) | กำหนดส่ง (Due) | ความสำคัญ | อ้างอิงเวลา |',
      '| :--- | :--- | :--- | :--- | :--- |',
      '| ตรวจสอบสถานะเคสหน่วยงานย่อยของกระทรวงศึกษาธิการ | ป๊อป (ศรุต), อ๋อง | TBD | Medium | [01:08], [04:15] |',
      '| จัดทำ Mockup ขั้นตอน 1-2-3 ของ Flow การผูกบัญชี | เค้ก | TBD | High | [30:40] |',
      '',
      '## 4. Bookmarks & Key Highlights',
      '- **[00:00–09:50]** รายงานสถิติการใช้งาน WorkD',
      '',
      '## 5. Open Questions / Risks',
      '- **กำหนดส่งที่ยังเป็น `TBD`:** ควรกำหนดวันส่งมอบให้ชัดเจน',
    ].join('\n'),
    decisions: [
      '[27:30] ปรับ Flow การผูกบัญชี ThaID / ทางรัฐ ครั้งแรกจากหน้า Login',
      '[36:30] กำหนดขึ้น Production ฟีเจอร์ Sticker วันที่ 18',
    ],
    actionItems: [
      {
        title: 'ตรวจสอบสถานะเคสหน่วยงานย่อยของกระทรวงศึกษาธิการ',
        owner: 'ป๊อป (ศรุต), อ๋อง',
        dueDate: 'TBD',
        priority: 'Medium',
      },
      {
        title: 'จัดทำ Mockup ขั้นตอน 1-2-3 ของ Flow การผูกบัญชี',
        owner: 'เค้ก',
        dueDate: 'TBD',
        priority: 'High',
      },
    ],
    bookmarks: [],
    transcriptSegments: [{ startSec: 10, endSec: 20, speakerKey: 'Participant', text: 'สวัสดีครับ' }],
  };

  const doc = buildReportDocDefinition({ meeting });
  const flatText = collectText(doc.content).join('\n').replace(/\u200B/g, '');

  // Header card should be enriched with real participant names from the leading meta bullet
  const headerText = collectText(doc.content[0]).join(' ').replace(/\u200B/g, '');
  assert.ok(headerText.includes('พี่โอ๋, ป๊อป (ศรุต), ไวท์, อ๋อง'), `Header should include real participants: ${headerText}`);

  // Leading meta bullet should not be repeated inside MEETING SUMMARY
  assert.ok(!flatText.includes('ระยะเวลา: 72:33'), 'Duplicate leading metadata bullet should be stripped');

  // Key Decisions & Action Items must appear only ONCE (no duplicate bottom sections)
  const decisionMatches = flatText.match(/ปรับ Flow การผูกบัญชี ThaID \/ ทางรัฐ ครั้งแรกจากหน้า Login/g) || [];
  assert.equal(decisionMatches.length, 1, `Decision should appear once, got ${decisionMatches.length}`);

  const taskMatches = flatText.match(/ตรวจสอบสถานะเคสหน่วยงานย่อยของกระทรวงศึกษาธิการ/g) || [];
  assert.equal(taskMatches.length, 1, `Action item should appear once, got ${taskMatches.length}`);

  assert.ok(!flatText.includes('KEY DECISIONS'), 'Should not append fallback KEY DECISIONS eyebrow section');
  assert.ok(!flatText.includes('ACTION ITEMS'), 'Should not append fallback ACTION ITEMS eyebrow section');

  // Harmonized headings with count & original section order preserved
  const idxExec = flatText.indexOf('1. Executive Summary');
  const idxDec = flatText.indexOf('2. Key Decisions');
  const idxAct = flatText.indexOf('3. Action Items');
  const idxBm = flatText.indexOf('4. Bookmarks & Key Highlights');
  const idxRisk = flatText.indexOf('5. Open Questions / Risks');
  assert.ok(idxExec >= 0 && idxExec < idxDec && idxDec < idxAct && idxAct < idxBm && idxBm < idxRisk);

  // Action Items styled table should preserve timestamps extracted from Markdown AND priority badges
  assert.ok(flatText.includes('อ้างอิงเวลา'), 'Styled Action Items table should keep timestamp column');
  assert.ok(flatText.includes('01:08') && flatText.includes('04:15'));
  assert.ok(flatText.includes('30:40'));
  assert.ok(flatText.includes('MEDIUM') && flatText.includes('HIGH'));
});

test('buildReportDocDefinition preserves non-duplicate Risks content inside mixed Action Items & Risks sections', () => {
  const meeting = {
    id: '2026-12-11-tech-review',
    title: 'API Gateway Review',
    template: 'tech_review',
    createdAt: '2026-12-11T09:00:00.000Z',
    durationSec: 1800,
    speakers: { Me: 'Bank' },
    summaryMarkdown: [
      '# API Gateway Review',
      '',
      '## Architectural Decisions (ADR Summary)',
      '- ใช้ Envoy เป็น Edge Proxy',
      '',
      '## Follow-up Engineering Action Items & Risks',
      '| Task | Owner | Due | Priority |',
      '| :--- | :--- | :--- | :--- |',
      '| ตั้งค่า Rate Limit ใหม่ | Bank | 2026-12-15 | High |',
      '',
      '### Key Risks',
      '- Latency อาจเพิ่มขึ้น 5ms ช่วง cutover',
    ].join('\n'),
    decisions: ['ใช้ Envoy เป็น Edge Proxy'],
    actionItems: [{ title: 'ตั้งค่า Rate Limit ใหม่', owner: 'Bank', dueDate: '2026-12-15', priority: 'High' }],
    bookmarks: [],
  };

  const doc = buildReportDocDefinition({ meeting });
  const flatText = collectText(doc.content).join('\n').replace(/\u200B/g, '');
  assert.equal((flatText.match(/ใช้ Envoy เป็น Edge Proxy/g) || []).length, 1);
  assert.equal((flatText.match(/ตั้งค่า Rate Limit ใหม่/g) || []).length, 1);
  assert.ok(flatText.includes('Key Risks'));
  assert.ok(flatText.includes('Latency อาจเพิ่มขึ้น 5ms ช่วง cutover'));
});

test('buildReportDocDefinition merges live bookmarks into Bookmarks & Key Highlights without bottom duplication', () => {
  const meeting = {
    id: '2026-12-11-bm-merge',
    title: 'Product Sync',
    template: 'general_mom',
    createdAt: '2026-12-11T09:00:00.000Z',
    durationSec: 1200,
    speakers: { Me: 'Bank' },
    summaryMarkdown: [
      '# Product Sync',
      '',
      '## 1. Executive Summary',
      '- สรุปภาพรวม',
      '',
      '## 4. Bookmarks & Key Highlights',
      '- **[02:15]** ยืนยันปล่อยฟีเจอร์วันศุกร์',
      '- **[08:40]** ไฮไลต์เพิ่มเติมที่ AI สรุปจากบทสนทนา',
    ].join('\n'),
    decisions: [],
    actionItems: [],
    bookmarks: [
      { id: 'bm-1', timeSec: 135, timestamp: '02:15', tag: 'decision', text: 'ยืนยันปล่อยฟีเจอร์วันศุกร์' },
    ],
  };

  const doc = buildReportDocDefinition({ meeting });
  const flatText = collectText(doc.content).join('\n').replace(/\u200B/g, '');
  assert.ok(!flatText.includes('BOOKMARKS & LIVE NOTES'), 'Should merge live bookmarks in-place instead of appending duplicate bottom section');
  assert.equal((flatText.match(/ยืนยันปล่อยฟีเจอร์วันศุกร์/g) || []).length, 1, 'Duplicate bookmark text should appear once');
  assert.ok(flatText.includes('มติ'), 'Live bookmark tag badge should render');
  assert.ok(flatText.includes('ไฮไลต์เพิ่มเติมที่ AI สรุปจากบทสนทนา'), 'Unique AI highlight should be preserved');
});

test('buildReportDocDefinition renders optional actionItems timestamp field directly when no Markdown table exists', () => {
  const meeting = {
    id: '2026-12-11-ts-field',
    title: 'Quick Sync',
    template: 'general_mom',
    createdAt: '2026-12-11T09:00:00.000Z',
    durationSec: 600,
    speakers: { Me: 'Bank' },
    summaryMarkdown: '# Quick Sync\n\n## 1. Executive Summary\n- ทดสอบ timestamp field',
    decisions: [],
    actionItems: [
      { title: 'ส่งสเปก API', owner: 'Bank', dueDate: '2026-12-12', priority: 'High', timestamp: '04:20' },
    ],
    bookmarks: [],
  };

  const doc = buildReportDocDefinition({ meeting });
  const flatText = collectText(doc.content).join('\n').replace(/\u200B/g, '');
  assert.ok(flatText.includes('อ้างอิงเวลา'));
  assert.ok(flatText.includes('04:20'));
});

test('ensureMeetingsGitignore migrates legacy .gitignore to include transcript.pdf', () => {
  const projectDir = makeTempDir('meeting-gi-tx-');
  try {
    fs.writeFileSync(
      path.join(projectDir, '.gitignore'),
      '# Along Meeting audio artifacts (auto-managed by along-meeting)\ndocs/meetings/**/audio/\ndocs/meetings/**/report.pdf\n',
      'utf-8'
    );
    const res = ensureMeetingsGitignore(projectDir);
    assert.equal(res.updated, true);
    const content = fs.readFileSync(path.join(projectDir, '.gitignore'), 'utf-8');
    assert.ok(content.includes('docs/meetings/**/transcript.pdf'));
    const second = ensureMeetingsGitignore(projectDir);
    assert.equal(second.updated, false);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('buildTranscriptDocDefinition renders header, bookmarks, multi-round dividers, and full dialogue without summary', () => {
  const meeting = {
    id: '2026-12-17-tx-only',
    title: 'Client Discovery — ระบบแผนที่',
    template: 'client_discovery',
    createdAt: '2026-12-17T09:00:00.000Z',
    transcriptUpdatedAt: '2026-12-17T09:30:00.000Z',
    durationSec: 1240,
    speakers: { Me: 'แบงค์ (Tech Lead)', Participant: 'คุณสมชาย (ลูกค้า)', Speaker: 'Speaker' },
    sessions: [
      { sessionIndex: 1, source: 'both', recordedAt: '2026-12-17T09:00:00.000Z', durationSec: 600 },
      { sessionIndex: 2, source: 'both', recordedAt: '2026-12-17T09:15:00.000Z', durationSec: 640 },
    ],
    bookmarks: [
      { id: 'bm-1', timeSec: 42, timestamp: '00:42', tag: 'requirement', text: 'ต้องกรองข้อมูลตามจังหวัดได้' },
    ],
    transcriptSegments: [
      { sessionIndex: 1, startSec: 10, endSec: 25, speakerKey: 'Me', text: 'เริ่มรอบแรกครับ' },
      { sessionIndex: 2, startSec: 5, endSec: 20, speakerKey: 'Participant', text: 'ต่อรอบสองเรื่องรายงาน' },
    ],
  };

  const doc = buildTranscriptDocDefinition({
    meeting,
    branding: { pdfOrgName: 'One Geo Survey', pdfFooterText: 'Confidential' },
  });
  const flatText = collectText(doc.content).join('\n').replace(/\u200B/g, '');
  assert.equal(doc.pageSize, 'A4');
  assert.ok(flatText.includes('ONE GEO SURVEY'));
  assert.ok(flatText.includes('บทสนทนาฉบับเต็ม'));
  assert.ok(flatText.includes('แบงค์ (Tech Lead)'));
  assert.ok(flatText.includes('คุณสมชาย (ลูกค้า)'));
  assert.ok(!flatText.includes('Speaker,'), 'Unused default speaker key should not appear in participants list');
  assert.ok(flatText.includes('ต้องกรองข้อมูลตามจังหวัดได้'));
  assert.ok(flatText.includes('รอบที่ 1'));
  assert.ok(flatText.includes('รอบที่ 2'));
  assert.ok(flatText.includes('เริ่มรอบแรกครับ'));
  assert.ok(flatText.includes('ต่อรอบสองเรื่องรายงาน'));
});

test('generateTranscriptPdf works without summary and speaker rename marks both PDFs stale with reason speakers', async () => {
  const projectDir = makeTempDir('meeting-tx-pdf-');
  const dataDir = makeTempDir('meeting-tx-data-');
  try {
    const service = new MeetingService(dataDir);
    const session = createMeetingSession({
      projectPath: projectDir,
      title: 'Transcript Standalone Export Test',
      template: 'general_mom',
    });
    saveTranscript(projectDir, session.id, {
      engine: 'local_whisper',
      segments: [
        { startSec: 0, endSec: 15, speakerKey: 'Me', text: 'ทดสอบส่งออกเฉพาะบทสนทนา' },
        { startSec: 16, endSec: 30, speakerKey: 'Participant', text: 'ยังไม่ต้องมีสรุปประชุมก็ออก PDF ได้' },
      ],
    });

    // Export standalone transcript.pdf via MeetingService (no summary exists yet)
    const txRes = await service.handleToolCall('app_meeting_export_pdf', {
      projectPath: projectDir,
      meetingId: session.id,
      kind: 'transcript',
    });
    assert.equal(txRes.structuredContent.kind, 'transcript');
    assert.equal(path.basename(txRes.structuredContent.pdfPath), 'transcript.pdf');
    assert.ok(fs.existsSync(txRes.structuredContent.pdfPath));
    const header = fs.readFileSync(txRes.structuredContent.pdfPath).subarray(0, 5).toString('utf-8');
    assert.equal(header, '%PDF-');
    assert.equal(txRes.structuredContent.snapshot.selectedMeeting.hasTranscriptPdf, true);
    assert.equal(txRes.structuredContent.snapshot.selectedMeeting.transcriptPdfStale, false);

    // Save summary & export report.pdf
    saveSummary(projectDir, session.id, {
      template: 'general_mom',
      markdown: '# สรุป\n\n## Executive Summary\n- สรุปสั้นๆ',
    });
    await generateMeetingPdf({
      projectPath: projectDir,
      meetingId: session.id,
      includeTranscript: true,
    });

    // Wait 15ms so ISO timestamp strictly advances, then rename speaker
    await new Promise((r) => setTimeout(r, 15));
    const updated = updateMeetingMeta(projectDir, session.id, {
      speakers: { Me: 'สุกภัทร (Lead)', Participant: 'คุณสมชาย (PO)' },
    });

    assert.ok(updated.speakersUpdatedAt);
    assert.equal(updated.transcriptPdfStale, true);
    assert.equal(updated.transcriptPdfStaleReason, 'speakers');
    assert.equal(updated.pdfReportStale, true);
    assert.equal(updated.pdfReportStaleReason, 'speakers');

    // Re-exporting transcript.pdf clears transcriptPdfStale
    const reExport = await generateTranscriptPdf({
      projectPath: projectDir,
      meetingId: session.id,
    });
    assert.equal(reExport.meeting.transcriptPdfStale, false);
    assert.equal(reExport.meeting.transcriptPdfStaleReason, null);
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
