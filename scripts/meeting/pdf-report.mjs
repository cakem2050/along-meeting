import { execFile, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MEETING_TEMPLATES, REPO_ROOT } from './meeting-config.mjs';
import {
  ensureMeetingsGitignore,
  formatTimestamp,
  getMeeting,
  recordPdfReportState,
} from './meeting-store.mjs';

const PDF_RENDER_TIMEOUT_MS = 45_000;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_LOGO_MIMES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

function findExecutable(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (path.isAbsolute(candidate)) {
      if (fs.existsSync(candidate)) return candidate;
      continue;
    }
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const res = spawnSync(cmd, [candidate], { encoding: 'utf-8', timeout: 3000 });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.trim().split(/\r?\n/)[0]?.trim();
      if (first && fs.existsSync(first)) return first;
    }
  }
  return null;
}

export function detectPdfBrowser(customPath = '') {
  const candidates = [
    customPath || '',
    process.env.ALONG_MEETING_BROWSER_PATH || '',
    process.env.CHROME_PATH || '',
  ];

  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      path.join(os.homedir(), 'Applications/Brave Browser.app/Contents/MacOS/Brave Browser'),
      path.join(os.homedir(), 'Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
    );
  } else if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'
    );
  } else {
    candidates.push(
      'google-chrome',
      'google-chrome-stable',
      'chromium',
      'chromium-browser',
      'brave-browser',
      'microsoft-edge'
    );
  }

  return findExecutable(candidates);
}

export function getBrowserDisplayName(browserPath) {
  if (!browserPath) return null;
  const lower = browserPath.toLowerCase();
  if (lower.includes('google chrome canary')) return 'Google Chrome Canary';
  if (lower.includes('google chrome') || lower.includes('chrome')) return 'Google Chrome';
  if (lower.includes('brave')) return 'Brave Browser';
  if (lower.includes('edge') || lower.includes('msedge')) return 'Microsoft Edge';
  if (lower.includes('chromium')) return 'Chromium';
  return path.basename(browserPath);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(raw) {
  let text = escapeHtml(raw);
  // Inline code first (store placeholders so inner chars are untouched)
  const codeSpans = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Safe links [label](https://...)
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    return `<a href="${url}">${label}</a>`;
  });

  // Bold **text** or __text__
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');

  // Italic *text*
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  // Timestamp pills like [04:12] or [01:04:12]
  text = text.replace(
    /\[(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?)\]/g,
    '<span class="ts-pill">$1</span>'
  );

  // Restore inline code
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)] || '');
  return text;
}

function isTableDivider(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function parseTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

export function markdownToHtml(markdown, { stripFirstH1 = false } = {}) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let strippedH1 = false;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      out.push('<hr />');
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2].trim();
      if (stripFirstH1 && !strippedH1 && level === 1) {
        strippedH1 = true;
        i += 1;
        continue;
      }
      const tag = `h${Math.min(4, level + 1)}`;
      out.push(`<${tag}>${renderInlineMarkdown(content)}</${tag}>`);
      i += 1;
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = parseTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map(
          (row) =>
            `<tr>${headers.map((_, colIdx) => `<td>${renderInlineMarkdown(row[colIdx] || '')}</td>`).join('')}</tr>`
        )
        .join('')}</tbody>`;
      out.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${quoteLines.map((l) => renderInlineMarkdown(l)).join('<br />')}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*[-*+]\s+/, '');
        const checkMatch = rawItem.match(/^\[( |x|X)\]\s+(.*)$/);
        if (checkMatch) {
          const checked = checkMatch[1].toLowerCase() === 'x';
          items.push(
            `<li class="task-item"><span class="task-box ${checked ? 'checked' : ''}">${checked ? '✓' : ''}</span><span>${renderInlineMarkdown(checkMatch[2])}</span></li>`
          );
        } else {
          items.push(`<li>${renderInlineMarkdown(rawItem)}</li>`);
        }
        i += 1;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li>${renderInlineMarkdown(rawItem)}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s+|```|>\s?|[-*+]\s+|\d+\.\s+|([-*_])\2{2,}$)/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.map((l) => renderInlineMarkdown(l)).join('<br />')}</p>`);
    } else {
      i += 1;
    }
  }

  return out.join('\n');
}

function buildLocalFontFaceCss() {
  const fontDefs = [
    {
      family: 'IBM Plex Sans Thai',
      weight: 400,
      file: path.join(
        REPO_ROOT,
        'apps/meeting-studio/node_modules/@fontsource/ibm-plex-sans-thai/files/ibm-plex-sans-thai-thai-400-normal.woff2'
      ),
    },
    {
      family: 'IBM Plex Sans Thai',
      weight: 600,
      file: path.join(
        REPO_ROOT,
        'apps/meeting-studio/node_modules/@fontsource/ibm-plex-sans-thai/files/ibm-plex-sans-thai-thai-600-normal.woff2'
      ),
    },
    {
      family: 'IBM Plex Sans Thai',
      weight: 700,
      file: path.join(
        REPO_ROOT,
        'apps/meeting-studio/node_modules/@fontsource/ibm-plex-sans-thai/files/ibm-plex-sans-thai-thai-700-normal.woff2'
      ),
    },
    {
      family: 'Inter',
      weight: '100 900',
      file: path.join(
        REPO_ROOT,
        'apps/meeting-studio/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'
      ),
    },
  ];

  const rules = [];
  for (const def of fontDefs) {
    if (fs.existsSync(def.file)) {
      const url = pathToFileURL(def.file).href;
      rules.push(
        `@font-face { font-family: '${def.family}'; font-style: normal; font-weight: ${def.weight}; font-display: swap; src: url('${url}') format('woff2'); }`
      );
    }
  }
  return rules.join('\n');
}

function loadLogoDataUrl(logoPath) {
  if (typeof logoPath !== 'string' || !logoPath.trim()) return null;
  let resolved = logoPath.trim();
  if (resolved.startsWith('~/')) {
    resolved = path.join(os.homedir(), resolved.slice(2));
  }
  resolved = path.resolve(resolved);
  if (!fs.existsSync(resolved)) return null;
  const ext = path.extname(resolved).toLowerCase();
  const mime = ALLOWED_LOGO_MIMES[ext];
  if (!mime) return null;
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_LOGO_BYTES) return null;
    const base64 = fs.readFileSync(resolved).toString('base64');
    return `data:${mime};base64,${base64}`;
  } catch {
    return null;
  }
}

function formatThaiDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return d.toLocaleString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function formatDurationHuman(seconds) {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  if (safe === 0) return '—';
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs} ชม. ${mins} นาที`;
  if (mins > 0) return secs > 0 ? `${mins} นาที ${secs} วินาที` : `${mins} นาที`;
  return `${secs} วินาที`;
}

function priorityBadgeClass(priority) {
  const p = String(priority || '').trim().toLowerCase();
  if (p === 'high' || p === 'urgent' || p === 'p0' || p === 'p1' || p === 'สูง') return 'high';
  if (p === 'low' || p === 'p3' || p === 'ต่ำ') return 'low';
  return 'normal';
}

function tagLabel(tag) {
  const map = {
    decision: 'มติ',
    action: 'งาน',
    question: 'คำถาม',
    requirement: 'Requirement',
    note: 'โน้ต',
  };
  return map[tag] || tag || 'โน้ต';
}

function escapeCssString(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
}

export function buildReportHtml({
  meeting,
  branding = {},
  includeTranscript = false,
} = {}) {
  const templateInfo =
    MEETING_TEMPLATES.find((t) => t.id === meeting.template) || MEETING_TEMPLATES[0];
  const templateShortLabel = templateInfo ? templateInfo.label.split(' (')[0] : meeting.template;
  const orgName = String(branding?.pdfOrgName || '').trim();
  const footerText = String(branding?.pdfFooterText || '').trim();
  const logoDataUrl = loadLogoDataUrl(branding?.pdfLogoPath || '');

  const speakersMap = meeting.speakers || {};
  const segmentsForSpeakers = Array.isArray(meeting.transcriptSegments) ? meeting.transcriptSegments : [];
  const usedSpeakerKeys = new Set(segmentsForSpeakers.map((s) => s.speakerKey).filter(Boolean));
  const speakerKeysToShow = usedSpeakerKeys.size > 0 ? [...usedSpeakerKeys] : Object.keys(speakersMap);
  const participantLabels = [
    ...new Set(
      speakerKeysToShow
        .map((key) => speakersMap[key] || key)
        .filter((v) => typeof v === 'string' && v.trim())
    ),
  ];
  const participantsText = participantLabels.length > 0 ? participantLabels.join(', ') : '—';

  const summaryHtml = markdownToHtml(meeting.summaryMarkdown || '', { stripFirstH1: true });
  const decisions = Array.isArray(meeting.decisions) ? meeting.decisions.filter(Boolean) : [];
  const actionItems = Array.isArray(meeting.actionItems) ? meeting.actionItems : [];
  const bookmarks = Array.isArray(meeting.bookmarks) ? meeting.bookmarks : [];
  const segments = Array.isArray(meeting.transcriptSegments) ? meeting.transcriptSegments : [];

  const headerLeftCss = escapeCssString(orgName || 'Along Meeting');
  const headerRightCss = escapeCssString(meeting.title || 'Meeting Report');
  const footerLeftCss = escapeCssString(
    footerText || `สร้างเมื่อ ${formatThaiDateTime(new Date().toISOString())}`
  );

  const fontFaceCss = buildLocalFontFaceCss();

  const decisionsSectionHtml =
    decisions.length > 0
      ? `
      <section class="report-section">
        <div class="section-head">
          <span class="section-eyebrow">KEY DECISIONS</span>
          <h2>มติที่ประชุม (${decisions.length})</h2>
        </div>
        <div class="decisions-list">
          ${decisions
            .map(
              (d, idx) => `
            <div class="decision-card">
              <span class="decision-num">${idx + 1}</span>
              <div class="decision-body">${renderInlineMarkdown(d)}</div>
            </div>`
            )
            .join('')}
        </div>
      </section>`
      : '';

  const actionItemsSectionHtml =
    actionItems.length > 0
      ? `
      <section class="report-section">
        <div class="section-head">
          <span class="section-eyebrow">ACTION ITEMS</span>
          <h2>รายการงานติดตาม (${actionItems.length})</h2>
        </div>
        <div class="table-wrap">
          <table class="actions-table">
            <thead>
              <tr>
                <th style="width: 34px">#</th>
                <th>งานที่ต้องดำเนินการ (Task)</th>
                <th style="width: 130px">ผู้รับผิดชอบ</th>
                <th style="width: 100px">กำหนดส่ง</th>
                <th style="width: 82px">ความสำคัญ</th>
              </tr>
            </thead>
            <tbody>
              ${actionItems
                .map((item, idx) => {
                  const pClass = priorityBadgeClass(item.priority);
                  const priorityHtml = item.priority
                    ? `<span class="badge badge-${pClass}">${escapeHtml(item.priority)}</span>`
                    : '<span class="muted">—</span>';
                  return `
                <tr>
                  <td class="num-col">${idx + 1}</td>
                  <td class="task-col">${renderInlineMarkdown(item.title)}</td>
                  <td>${escapeHtml(item.owner || 'TBD')}</td>
                  <td class="mono">${escapeHtml(item.dueDate || 'TBD')}</td>
                  <td>${priorityHtml}</td>
                </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </section>`
      : '';

  const bookmarksSectionHtml =
    bookmarks.length > 0
      ? `
      <section class="report-section">
        <div class="section-head">
          <span class="section-eyebrow">BOOKMARKS & LIVE NOTES</span>
          <h2>โน้ตสำคัญระหว่างประชุม (${bookmarks.length})</h2>
        </div>
        <div class="bookmarks-list">
          ${bookmarks
            .map(
              (bm) => `
            <div class="bookmark-row">
              <span class="ts-pill">${escapeHtml(bm.timestamp || formatTimestamp(bm.timeSec))}</span>
              <span class="tag-pill tag-${escapeHtml(bm.tag || 'note')}">${escapeHtml(tagLabel(bm.tag))}</span>
              <span class="bookmark-text">${renderInlineMarkdown(bm.text)}</span>
            </div>`
            )
            .join('')}
        </div>
      </section>`
      : '';

  let transcriptSectionHtml = '';
  if (includeTranscript && (segments.length > 0 || (meeting.transcriptMarkdown && meeting.transcriptMarkdown.trim()))) {
    if (segments.length > 0) {
      transcriptSectionHtml = `
      <section class="report-section appendix-section">
        <div class="section-head">
          <span class="section-eyebrow">APPENDIX · FULL TRANSCRIPT</span>
          <h2>บทสนทนาฉบับเต็ม (${segments.length} ช่วง)</h2>
        </div>
        <div class="transcript-list">
          ${segments
            .map((seg) => {
              const speakerLabel = speakersMap[seg.speakerKey] || seg.speakerKey || 'Speaker';
              const ts = `${formatTimestamp(seg.startSec)} – ${formatTimestamp(seg.endSec)}`;
              return `
            <div class="transcript-row">
              <div class="transcript-meta">
                <span class="ts-pill">${escapeHtml(ts)}</span>
                <span class="speaker-name">${escapeHtml(speakerLabel)}</span>
              </div>
              <div class="transcript-text">${escapeHtml(seg.text || '')}</div>
            </div>`;
            })
            .join('')}
        </div>
      </section>`;
    } else {
      transcriptSectionHtml = `
      <section class="report-section appendix-section">
        <div class="section-head">
          <span class="section-eyebrow">APPENDIX · FULL TRANSCRIPT</span>
          <h2>บทสนทนาฉบับเต็ม</h2>
        </div>
        <div class="prose">${markdownToHtml(meeting.transcriptMarkdown, { stripFirstH1: true })}</div>
      </section>`;
    }
  }

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(meeting.title)} — Meeting Report</title>
<style>
${fontFaceCss}

@page {
  size: A4 portrait;
  margin: 18mm 16mm 20mm 16mm;
  @top-left {
    content: "${headerLeftCss}";
    font-family: 'Inter', 'IBM Plex Sans Thai', -apple-system, sans-serif;
    font-size: 8pt;
    color: #64748b;
  }
  @top-right {
    content: "${headerRightCss}";
    font-family: 'IBM Plex Sans Thai', 'Inter', -apple-system, sans-serif;
    font-size: 8pt;
    color: #64748b;
  }
  @bottom-left {
    content: "${footerLeftCss}";
    font-family: 'IBM Plex Sans Thai', 'Inter', -apple-system, sans-serif;
    font-size: 8pt;
    color: #64748b;
  }
  @bottom-right {
    content: "หน้า " counter(page) " / " counter(pages);
    font-family: 'IBM Plex Sans Thai', 'Inter', -apple-system, sans-serif;
    font-size: 8pt;
    font-weight: 600;
    color: #475569;
  }
}

@page :first {
  margin-top: 14mm;
  @top-left { content: none; }
  @top-right { content: none; }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 0;
  color: #0f172a;
  background: #ffffff;
  font-family: 'IBM Plex Sans Thai', 'Inter', 'Sukhumvit Set', 'Thonburi', -apple-system, BlinkMacSystemFont, sans-serif;
  font-size: 10pt;
  line-height: 1.62;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

.doc-header {
  border: 1px solid #e2e8f0;
  border-top: 4px solid #0f172a;
  border-radius: 10px;
  padding: 16px 20px 14px;
  background: linear-gradient(180deg, #f8fafc 0%, #ffffff 100%);
  margin-bottom: 18px;
}

.doc-brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.doc-brand-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.doc-logo {
  max-height: 28px;
  max-width: 130px;
  object-fit: contain;
}

.doc-org-name {
  font-size: 9pt;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #334155;
}

.doc-template-pill {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 999px;
  background: #0f172a;
  color: #ffffff;
  font-size: 8pt;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.doc-title {
  margin: 0 0 12px;
  font-size: 18pt;
  font-weight: 700;
  line-height: 1.28;
  color: #0f172a;
  letter-spacing: -0.01em;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px 14px;
  padding-top: 10px;
  border-top: 1px solid #e2e8f0;
}

.meta-item {
  min-width: 0;
}

.meta-item.span-3 {
  grid-column: span 3;
}

.meta-label {
  display: block;
  font-size: 7.5pt;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #64748b;
  margin-bottom: 1px;
}

.meta-value {
  font-size: 9pt;
  font-weight: 500;
  color: #1e293b;
  word-break: break-word;
}

.report-section {
  margin-bottom: 18px;
}

.section-head {
  margin-bottom: 8px;
  padding-bottom: 5px;
  border-bottom: 1.5px solid #e2e8f0;
  break-after: avoid;
  page-break-after: avoid;
}

.section-eyebrow {
  display: block;
  font-family: 'Inter', sans-serif;
  font-size: 7pt;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: #64748b;
  margin-bottom: 2px;
}

.section-head h2 {
  margin: 0;
  font-size: 12.5pt;
  font-weight: 700;
  color: #0f172a;
}

.prose h2 {
  margin: 14px 0 6px;
  font-size: 12pt;
  font-weight: 700;
  color: #0f172a;
  padding-bottom: 3px;
  border-bottom: 1px solid #e2e8f0;
  break-after: avoid;
  page-break-after: avoid;
}

.prose h3 {
  margin: 12px 0 4px;
  font-size: 10.5pt;
  font-weight: 700;
  color: #1e293b;
  break-after: avoid;
  page-break-after: avoid;
}

.prose h4 {
  margin: 10px 0 4px;
  font-size: 9.5pt;
  font-weight: 700;
  color: #334155;
  break-after: avoid;
}

.prose p {
  margin: 0 0 8px;
  color: #1e293b;
}

.prose ul, .prose ol {
  margin: 0 0 10px;
  padding-left: 18px;
}

.prose li {
  margin-bottom: 4px;
  color: #1e293b;
}

.prose li.task-item {
  list-style: none;
  margin-left: -18px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.task-box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  margin-top: 3px;
  border: 1.2px solid #94a3b8;
  border-radius: 3px;
  font-size: 8pt;
  flex-shrink: 0;
}

.task-box.checked {
  background: #0f172a;
  border-color: #0f172a;
  color: #ffffff;
}

.prose blockquote {
  margin: 8px 0 10px;
  padding: 8px 12px;
  border-left: 3px solid #0f172a;
  background: #f8fafc;
  color: #334155;
  border-radius: 0 6px 6px 0;
}

.prose code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 8.5pt;
  background: #f1f5f9;
  color: #0f172a;
  padding: 1px 4px;
  border-radius: 4px;
}

.prose pre {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 10px 12px;
  overflow-x: auto;
  font-size: 8.5pt;
  line-height: 1.45;
  break-inside: avoid;
}

.prose pre code {
  background: transparent;
  padding: 0;
}

.prose hr {
  border: 0;
  border-top: 1px solid #e2e8f0;
  margin: 12px 0;
}

.prose a {
  color: #1d4ed8;
  text-decoration: underline;
}

.ts-pill {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 8pt;
  font-weight: 600;
  color: #334155;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  padding: 0 5px;
  line-height: 1.5;
  white-space: nowrap;
}

.table-wrap {
  margin: 8px 0 12px;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 9pt;
}

thead {
  display: table-header-group;
}

tr {
  break-inside: avoid;
  page-break-inside: avoid;
}

th {
  text-align: left;
  background: #f1f5f9;
  color: #0f172a;
  font-weight: 700;
  font-size: 8.5pt;
  padding: 7px 9px;
  border: 1px solid #cbd5e1;
}

td {
  padding: 7px 9px;
  border: 1px solid #e2e8f0;
  vertical-align: top;
  color: #1e293b;
}

tbody tr:nth-child(even) td {
  background: #f8fafc;
}

.num-col {
  text-align: center;
  color: #64748b;
  font-weight: 600;
}

.task-col {
  font-weight: 500;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 8.5pt;
}

.muted {
  color: #94a3b8;
}

.badge {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 7.5pt;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.badge-high {
  background: #fee2e2;
  color: #991b1b;
  border: 1px solid #fecaca;
}

.badge-normal {
  background: #e0f2fe;
  color: #075985;
  border: 1px solid #bae6fd;
}

.badge-low {
  background: #f1f5f9;
  color: #475569;
  border: 1px solid #cbd5e1;
}

.decisions-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.decision-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 11px;
  border: 1px solid #e2e8f0;
  border-left: 3px solid #0f172a;
  border-radius: 6px;
  background: #f8fafc;
  break-inside: avoid;
}

.decision-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: #0f172a;
  color: #ffffff;
  font-size: 8pt;
  font-weight: 700;
  flex-shrink: 0;
  margin-top: 1px;
}

.decision-body {
  font-size: 9.5pt;
  color: #0f172a;
}

.bookmarks-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bookmark-row {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding: 5px 8px;
  border-bottom: 1px solid #f1f5f9;
  break-inside: avoid;
}

.tag-pill {
  display: inline-block;
  font-size: 7.5pt;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #334155;
  white-space: nowrap;
}

.tag-decision { background: #dcfce7; color: #166534; }
.tag-action { background: #fef3c7; color: #92400e; }
.tag-question { background: #ede9fe; color: #5b21b6; }
.tag-requirement { background: #dbeafe; color: #1e40af; }

.bookmark-text {
  font-size: 9.2pt;
  color: #1e293b;
}

.appendix-section {
  break-before: page;
  page-break-before: always;
}

.transcript-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.transcript-row {
  padding: 5px 0;
  border-bottom: 1px solid #f1f5f9;
  break-inside: avoid;
}

.transcript-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 2px;
}

.speaker-name {
  font-size: 8.5pt;
  font-weight: 700;
  color: #0f172a;
}

.transcript-text {
  font-size: 9pt;
  color: #334155;
  padding-left: 2px;
}
</style>
</head>
<body>
  <header class="doc-header">
    <div class="doc-brand-row">
      <div class="doc-brand-left">
        ${logoDataUrl ? `<img class="doc-logo" src="${logoDataUrl}" alt="Organization Logo" />` : ''}
        <span class="doc-org-name">${escapeHtml(orgName || 'Along Meeting · Meeting Report')}</span>
      </div>
      <span class="doc-template-pill">${escapeHtml(templateShortLabel)}</span>
    </div>
    <h1 class="doc-title">${escapeHtml(meeting.title || 'Untitled Meeting')}</h1>
    <div class="meta-grid">
      <div class="meta-item">
        <span class="meta-label">วันที่ประชุม</span>
        <span class="meta-value">${escapeHtml(formatThaiDateTime(meeting.createdAt))}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">ระยะเวลา</span>
        <span class="meta-value">${escapeHtml(formatDurationHuman(meeting.durationSec))}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">อัปเดตสรุปล่าสุด</span>
        <span class="meta-value">${escapeHtml(formatThaiDateTime(meeting.summaryUpdatedAt || meeting.updatedAt))}</span>
      </div>
      <div class="meta-item span-3">
        <span class="meta-label">ผู้เข้าร่วม / Speaker Map</span>
        <span class="meta-value">${escapeHtml(participantsText)}</span>
      </div>
    </div>
  </header>

  <main>
    <section class="report-section">
      <div class="section-head">
        <span class="section-eyebrow">MEETING SUMMARY</span>
        <h2>สรุปเนื้อหาการประชุม</h2>
      </div>
      <div class="prose">
        ${summaryHtml || '<p class="muted">ไม่มีเนื้อหาสรุป</p>'}
      </div>
    </section>

    ${decisionsSectionHtml}
    ${actionItemsSectionHtml}
    ${bookmarksSectionHtml}
    ${transcriptSectionHtml}
  </main>
</body>
</html>`;
}

function runExecFile(cmd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, options, (error, stdout, stderr) => {
      if (!error) {
        resolve({ ok: true, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
        return;
      }
      resolve({
        ok: false,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? error.message ?? ''),
        code: error.code,
      });
    });
  });
}

export async function generateMeetingPdf({
  projectPath,
  meetingId,
  branding = {},
  includeTranscript = false,
  browserPath = '',
  execFileFn = runExecFile,
} = {}) {
  const meeting = getMeeting(projectPath, meetingId, { includeContent: true });
  if (!meeting) {
    throw new Error(`Meeting not found: ${meetingId}`);
  }
  if (!meeting.hasSummary || !String(meeting.summaryMarkdown || '').trim()) {
    throw new Error('ยังไม่มีเอกสารสรุปประชุม (summary.md) สำหรับสร้างไฟล์ PDF');
  }

  ensureMeetingsGitignore(projectPath);

  const detectedBrowser = detectPdfBrowser(browserPath);
  if (!detectedBrowser) {
    const errMsg =
      'ไม่พบเบราว์เซอร์ที่รองรับการสร้าง PDF (Google Chrome / Brave / Microsoft Edge / Chromium) ในเครื่อง';
    recordPdfReportState(projectPath, meetingId, { error: errMsg });
    throw new Error(errMsg);
  }

  const html = buildReportHtml({
    meeting,
    branding,
    includeTranscript: Boolean(includeTranscript),
  });

  const nonce = crypto.randomBytes(6).toString('hex');
  const tmpHtmlPath = path.join(os.tmpdir(), `along-meeting-report-${nonce}.html`);
  const tmpProfileDir = path.join(os.tmpdir(), `along-meeting-chrome-${nonce}`);
  const pdfPath = path.join(meeting.meetingDir, 'report.pdf');
  const tmpPdfPath = path.join(meeting.meetingDir, `report.${process.pid}.${nonce}.tmp.pdf`);

  try {
    fs.mkdirSync(tmpProfileDir, { recursive: true });
    fs.writeFileSync(tmpHtmlPath, html, 'utf-8');
    const fileUrl = pathToFileURL(tmpHtmlPath).href;
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-crash-reporter',
      '--no-pdf-header-footer',
      `--user-data-dir=${tmpProfileDir}`,
      `--print-to-pdf=${tmpPdfPath}`,
      fileUrl,
    ];

    const res = await execFileFn(detectedBrowser, args, {
      timeout: PDF_RENDER_TIMEOUT_MS,
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024,
    });

    if (!res.ok || !fs.existsSync(tmpPdfPath)) {
      const detail = res.stderr.trim() || 'Headless browser failed to render PDF.';
      throw new Error(`ไม่สามารถสร้างไฟล์ PDF ได้: ${detail}`);
    }

    const stat = fs.statSync(tmpPdfPath);
    if (!stat.isFile() || stat.size < 100) {
      throw new Error('ไฟล์ PDF ที่สร้างขึ้นว่างเปล่าหรือไม่สมบูรณ์');
    }

    fs.renameSync(tmpPdfPath, pdfPath);
    const updatedAt = new Date().toISOString();
    const updatedMeeting = recordPdfReportState(projectPath, meetingId, {
      updatedAt,
      includeTranscript: Boolean(includeTranscript),
      error: null,
    });

    return {
      pdfPath,
      sizeBytes: stat.size,
      updatedAt,
      includeTranscript: Boolean(includeTranscript),
      browserPath: detectedBrowser,
      browserName: getBrowserDisplayName(detectedBrowser),
      meeting: updatedMeeting,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      recordPdfReportState(projectPath, meetingId, { error: message });
    } catch {
      // ignore metadata write errors
    }
    throw err;
  } finally {
    try {
      if (fs.existsSync(tmpHtmlPath)) fs.unlinkSync(tmpHtmlPath);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(tmpPdfPath)) fs.unlinkSync(tmpPdfPath);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(tmpProfileDir)) fs.rmSync(tmpProfileDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
