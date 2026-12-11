import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MEETING_TEMPLATES, REPO_ROOT } from './meeting-config.mjs';
import {
  ensureMeetingsGitignore,
  formatTimestamp,
  getMeeting,
  recordPdfReportState,
} from './meeting-store.mjs';
import pdfmake from './vendor/pdf-engine.mjs';

export const PDF_ENGINE_ID = 'builtin-pdfmake';
export const PDF_ENGINE_DISPLAY_NAME = 'Built-in PDF Engine (pdfmake)';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_RASTER_LOGO_MIMES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

const FONTS_DIR = path.join(REPO_ROOT, 'assets', 'fonts');
const FONT_MAIN = 'IBMPlexSansThai';
const FONT_SEMI = 'IBMPlexSansThaiSemi';
const FONT_MONO = 'IBMPlexMono';

const COLOR_SLATE_900 = '#0f172a';
const COLOR_SLATE_800 = '#1e293b';
const COLOR_SLATE_700 = '#334155';
const COLOR_SLATE_600 = '#475569';
const COLOR_SLATE_500 = '#64748b';
const COLOR_SLATE_400 = '#94a3b8';
const COLOR_SLATE_300 = '#cbd5e1';
const COLOR_SLATE_200 = '#e2e8f0';
const COLOR_SLATE_100 = '#f1f5f9';
const COLOR_SLATE_50 = '#f8fafc';
const COLOR_LINK = '#1d4ed8';

const THAI_REGEX = /[\u0E00-\u0E7F]/;
const NON_ASCII_REGEX = /[^\u0020-\u007E\t\r\n]/;

let thaiSegmenter = null;
function getThaiSegmenter() {
  if (!thaiSegmenter && typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    thaiSegmenter = new Intl.Segmenter('th', { granularity: 'word' });
  }
  return thaiSegmenter;
}

const EMOJI_REPLACEMENTS = [
  [/✅/g, '[OK]'],
  [/❌/g, '[X]'],
  [/⚠️?/g, '[!]'],
  [/📌|📍/g, '•'],
  [/🔴|🟠|🟡|🟢|🔵|🟣|⚫|⚪/g, '•'],
  [/➡️?|➜|➔|→/g, '->'],
  [/⬅️?|←/g, '<-'],
  [/✓|✔/g, '[OK]'],
];

/**
 * Replace common meeting emojis with readable ASCII/symbol markers and strip
 * remaining color emojis / variation selectors so TTF fonts never render tofu boxes.
 */
export function sanitizePdfText(raw) {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n');
  for (const [pattern, replacement] of EMOJI_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  // Remove remaining pictographic emojis, regional indicators, skin-tone modifiers, and variation selectors
  text = text.replace(/[\uFE0E\uFE0F\u200D]/g, '');
  text = text.replace(/\p{Extended_Pictographic}/gu, '');
  text = text.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '');
  // Clean up accidental double spaces introduced by stripped emojis (preserve intentional newlines)
  text = text.replace(/ {2,}/g, ' ');
  return text;
}

/**
 * Insert Zero-Width Space (\u200B) at Thai word boundaries using Node 20+
 * built-in Intl.Segmenter so pdfmake wraps Thai paragraphs cleanly without mid-word breaks.
 */
export function segmentThaiText(raw, { preserveShort = false } = {}) {
  const text = sanitizePdfText(raw);
  if (!text || !THAI_REGEX.test(text)) return text;
  if (preserveShort && text.length <= 24 && !/\s/.test(text)) return text;

  const seg = getThaiSegmenter();
  if (!seg) return text;

  const out = [];
  for (const { segment } of seg.segment(text)) {
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const prevEndsBreak = /[\s\-\/(\[{]$/.test(prev);
      const currStartsBreak = /^[\s\.,;:!?)\]}\u0E46]/.test(segment);
      if (!prevEndsBreak && !currStartsBreak) {
        out.push('\u200B');
      }
    }
    out.push(segment);
  }
  return out.join('');
}

export function isAsciiOnly(str) {
  return !NON_ASCII_REGEX.test(String(str ?? ''));
}

let fontsConfigured = false;
function ensurePdfEngineConfigured() {
  if (fontsConfigured) return;

  const regular = path.join(FONTS_DIR, 'IBMPlexSansThai-Regular.ttf');
  const semiBold = path.join(FONTS_DIR, 'IBMPlexSansThai-SemiBold.ttf');
  const bold = path.join(FONTS_DIR, 'IBMPlexSansThai-Bold.ttf');
  const mono = path.join(FONTS_DIR, 'IBMPlexMono-Regular.ttf');

  for (const fontFile of [regular, semiBold, bold, mono]) {
    if (!fs.existsSync(fontFile)) {
      throw new Error(`ไม่พบไฟล์ฟอนต์สำหรับสร้าง PDF: ${fontFile}`);
    }
  }

  const resolvedFontsDir = path.resolve(FONTS_DIR);
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy((filePath) => {
    const resolved = path.resolve(filePath);
    return resolved === resolvedFontsDir || resolved.startsWith(`${resolvedFontsDir}${path.sep}`);
  });

  pdfmake.setFonts({
    [FONT_MAIN]: {
      normal: regular,
      bold,
      italics: regular,
      bolditalics: bold,
    },
    [FONT_SEMI]: {
      normal: semiBold,
      bold,
      italics: semiBold,
      bolditalics: bold,
    },
    [FONT_MONO]: {
      normal: mono,
      bold: mono,
      italics: mono,
      bolditalics: mono,
    },
  });

  fontsConfigured = true;
}

/**
 * Load an organization logo for pdfmake.
 * Supports PNG, JPG/JPEG, and SVG. Legacy .webp paths return a non-fatal warning.
 */
export function loadLogoAsset(logoPath) {
  if (typeof logoPath !== 'string' || !logoPath.trim()) {
    return { ok: false, warning: null };
  }
  let resolved = logoPath.trim();
  if (resolved.startsWith('~/')) {
    resolved = path.join(os.homedir(), resolved.slice(2));
  }
  resolved = path.resolve(resolved);
  if (!fs.existsSync(resolved)) {
    return { ok: false, warning: null };
  }

  const ext = path.extname(resolved).toLowerCase();
  if (ext === '.webp') {
    return {
      ok: false,
      warning: 'โลโก้ฟอร์แมต .webp ไม่รองรับใน PDF engine ปัจจุบัน (ข้ามโลโก้ — กรุณาใช้ .png, .jpg หรือ .svg)',
    };
  }

  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    return { ok: false, warning: null };
  }
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_LOGO_BYTES) {
    return { ok: false, warning: null };
  }

  if (ext === '.svg') {
    try {
      const svgRaw = fs.readFileSync(resolved, 'utf-8').trim();
      if (!/<svg[\s>]/i.test(svgRaw)) {
        return { ok: false, warning: 'ไฟล์โลโก้ SVG ไม่ถูกต้อง (ข้ามโลโก้)' };
      }
      // Strip script tags defensively before feeding into svg-to-pdfkit
      const safeSvg = svgRaw.replace(/<script[\s\S]*?<\/script>/gi, '');
      return { ok: true, kind: 'svg', svgText: safeSvg, warning: null };
    } catch {
      return { ok: false, warning: 'ไม่สามารถอ่านไฟล์โลโก้ SVG ได้ (ข้ามโลโก้)' };
    }
  }

  const mime = ALLOWED_RASTER_LOGO_MIMES[ext];
  if (!mime) {
    return { ok: false, warning: null };
  }

  try {
    const base64 = fs.readFileSync(resolved).toString('base64');
    return { ok: true, kind: 'image', dataUrl: `data:${mime};base64,${base64}`, warning: null };
  } catch {
    return { ok: false, warning: null };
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

function priorityStyle(priority) {
  const p = String(priority || '').trim().toLowerCase();
  if (p === 'high' || p === 'urgent' || p === 'p0' || p === 'p1' || p === 'สูง') {
    return { bg: '#fee2e2', color: '#991b1b', border: '#fecaca' };
  }
  if (p === 'low' || p === 'p3' || p === 'ต่ำ') {
    return { bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' };
  }
  return { bg: '#e0f2fe', color: '#075985', border: '#bae6fd' };
}

function tagStyle(tag) {
  const map = {
    decision: { label: 'มติ', bg: '#dcfce7', color: '#166534' },
    action: { label: 'งาน', bg: '#fef3c7', color: '#92400e' },
    question: { label: 'คำถาม', bg: '#ede9fe', color: '#5b21b6' },
    requirement: { label: 'Requirement', bg: '#dbeafe', color: '#1e40af' },
    note: { label: 'โน้ต', bg: '#f1f5f9', color: '#334155' },
  };
  return map[tag] || { label: tag || 'โน้ต', bg: '#f1f5f9', color: '#334155' };
}

function truncateText(text, maxLen = 68) {
  const s = String(text || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Parse inline Markdown syntax into an array of pdfmake styled text runs.
 * Supports: `code`, [label](https://...), **bold**, __bold__, *italic*, and [MM:SS] timestamp pills.
 */
export function parseInlineMarkdownRuns(raw, baseStyle = {}) {
  const text = sanitizePdfText(raw);
  if (!text) return [''];

  const tokenRegex =
    /`([^`\n]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|(?<!\*)\*([^*\n]+)\*(?!\*)|\[(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?)\]/g;

  const runs = [];
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const plain = text.slice(lastIndex, match.index);
      runs.push({ ...baseStyle, text: segmentThaiText(plain) });
    }

    if (match[1] !== undefined) {
      // Inline code
      const code = match[1];
      const ascii = isAsciiOnly(code);
      runs.push({
        ...baseStyle,
        text: ` ${ascii ? code : segmentThaiText(code, { preserveShort: true })} `,
        font: ascii ? FONT_MONO : FONT_MAIN,
        fontSize: Math.max(8, (baseStyle.fontSize || 9.5) - 1),
        color: COLOR_SLATE_900,
        background: COLOR_SLATE_100,
      });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      // Link
      runs.push({
        ...baseStyle,
        text: segmentThaiText(match[2]),
        link: match[3],
        color: COLOR_LINK,
        decoration: 'underline',
      });
    } else if (match[4] !== undefined || match[5] !== undefined) {
      // Bold
      const boldText = match[4] ?? match[5];
      runs.push({
        ...baseStyle,
        text: segmentThaiText(boldText),
        bold: true,
        color: baseStyle.color || COLOR_SLATE_900,
      });
    } else if (match[6] !== undefined) {
      // Italic (IBM Plex Sans Thai has no dedicated italic cut; render with subtle emphasis color)
      runs.push({
        ...baseStyle,
        text: segmentThaiText(match[6]),
        italics: true,
        color: COLOR_SLATE_700,
      });
    } else if (match[7] !== undefined) {
      // Timestamp pill [04:12]
      const ts = match[7].replace(/–/g, '-');
      runs.push({
        ...baseStyle,
        text: ` ${ts} `,
        font: FONT_MONO,
        fontSize: 8,
        color: COLOR_SLATE_700,
        background: COLOR_SLATE_100,
      });
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    runs.push({ ...baseStyle, text: segmentThaiText(text.slice(lastIndex)) });
  }

  return runs.length > 0 ? runs : [{ ...baseStyle, text: segmentThaiText(text) }];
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

function buildCheckboxCanvas(checked) {
  if (checked) {
    return {
      width: 11,
      margin: [0, 2, 0, 0],
      canvas: [
        { type: 'rect', x: 0, y: 0, w: 9.5, h: 9.5, r: 2, color: COLOR_SLATE_900 },
        {
          type: 'polyline',
          lineWidth: 1.35,
          lineColor: '#ffffff',
          lineCap: 'round',
          points: [
            { x: 2.2, y: 5.0 },
            { x: 4.1, y: 7.0 },
            { x: 7.5, y: 2.8 },
          ],
        },
      ],
    };
  }
  return {
    width: 11,
    margin: [0, 2, 0, 0],
    canvas: [
      {
        type: 'rect',
        x: 0.5,
        y: 0.5,
        w: 8.5,
        h: 8.5,
        r: 2,
        lineWidth: 1,
        lineColor: COLOR_SLATE_400,
      },
    ],
  };
}

function buildSectionHeading(eyebrow, title) {
  return {
    margin: [0, 12, 0, 8],
    unbreakable: true,
    stack: [
      {
        text: eyebrow,
        font: FONT_SEMI,
        fontSize: 7,
        characterSpacing: 0.8,
        color: COLOR_SLATE_500,
        margin: [0, 0, 0, 1],
      },
      {
        text: segmentThaiText(title),
        fontSize: 12,
        bold: true,
        color: COLOR_SLATE_900,
        margin: [0, 0, 0, 4],
      },
      {
        canvas: [
          {
            type: 'line',
            x1: 0,
            y1: 0,
            x2: 511,
            y2: 0,
            lineWidth: 1.2,
            lineColor: COLOR_SLATE_200,
          },
        ],
      },
    ],
  };
}

function buildPillBadge(text, { bg, color, border, font = FONT_SEMI, fontSize = 7.5 } = {}) {
  const safeText = isAsciiOnly(text) ? String(text) : segmentThaiText(text, { preserveShort: true });
  return {
    table: {
      widths: ['auto'],
      body: [
        [
          {
            text: safeText,
            font,
            fontSize,
            bold: font !== FONT_MONO,
            color: color || COLOR_SLATE_700,
            fillColor: bg || COLOR_SLATE_100,
            alignment: 'center',
            noWrap: true,
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => (border ? 0.6 : 0),
      vLineWidth: () => (border ? 0.6 : 0),
      hLineColor: () => border || bg || COLOR_SLATE_200,
      vLineColor: () => border || bg || COLOR_SLATE_200,
      paddingLeft: () => 5,
      paddingRight: () => 5,
      paddingTop: () => 1.5,
      paddingBottom: () => 1.5,
    },
  };
}

function buildGfmTableNode(headers, rows) {
  const colCount = Math.max(1, headers.length);
  const widths = Array.from({ length: colCount }, () => '*');

  const headerRow = headers.map((h) => ({
    text: parseInlineMarkdownRuns(h, { fontSize: 8.5, bold: true, color: COLOR_SLATE_900 }),
    fillColor: COLOR_SLATE_100,
  }));

  const bodyRows = rows.map((row, rowIdx) =>
    headers.map((_, colIdx) => ({
      text: parseInlineMarkdownRuns(row[colIdx] || '', { fontSize: 8.8, color: COLOR_SLATE_800 }),
      fillColor: rowIdx % 2 === 1 ? COLOR_SLATE_50 : '#ffffff',
    }))
  );

  return {
    margin: [0, 4, 0, 10],
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths,
      body: [headerRow, ...bodyRows],
    },
    layout: {
      hLineWidth: (i) => (i === 0 || i === 1 ? 0.8 : 0.5),
      vLineWidth: () => 0.5,
      hLineColor: (i) => (i <= 1 ? COLOR_SLATE_300 : COLOR_SLATE_200),
      vLineColor: () => COLOR_SLATE_200,
      paddingLeft: () => 6,
      paddingRight: () => 6,
      paddingTop: () => 5,
      paddingBottom: () => 5,
    },
  };
}

/**
 * Convert GFM Markdown content into an array of pdfmake content nodes.
 */
export function markdownToPdfNodes(markdown, { stripFirstH1 = false } = {}) {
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
        codeLines.push(sanitizePdfText(lines[i]));
        i += 1;
      }
      if (i < lines.length) i += 1;
      const codeBody = codeLines.join('\n') || ' ';
      const ascii = isAsciiOnly(codeBody);
      out.push({
        margin: [0, 4, 0, 8],
        unbreakable: codeLines.length <= 24,
        table: {
          widths: ['*'],
          body: [
            [
              {
                text: ascii ? codeBody : segmentThaiText(codeBody),
                font: ascii ? FONT_MONO : FONT_MAIN,
                fontSize: 8.2,
                lineHeight: 1.35,
                color: COLOR_SLATE_900,
                fillColor: COLOR_SLATE_50,
              },
            ],
          ],
        },
        layout: {
          hLineWidth: () => 0.6,
          vLineWidth: () => 0.6,
          hLineColor: () => COLOR_SLATE_200,
          vLineColor: () => COLOR_SLATE_200,
          paddingLeft: () => 9,
          paddingRight: () => 9,
          paddingTop: () => 7,
          paddingBottom: () => 7,
        },
      });
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      out.push({
        margin: [0, 8, 0, 8],
        canvas: [
          {
            type: 'line',
            x1: 0,
            y1: 0,
            x2: 511,
            y2: 0,
            lineWidth: 0.75,
            lineColor: COLOR_SLATE_200,
          },
        ],
      });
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
      const visualLevel = Math.min(4, level + 1);
      if (visualLevel === 2) {
        out.push({
          margin: [0, 10, 0, 5],
          unbreakable: true,
          stack: [
            {
              text: parseInlineMarkdownRuns(content, {
                fontSize: 11.2,
                bold: true,
                color: COLOR_SLATE_900,
              }),
              margin: [0, 0, 0, 3],
            },
            {
              canvas: [
                {
                  type: 'line',
                  x1: 0,
                  y1: 0,
                  x2: 511,
                  y2: 0,
                  lineWidth: 0.6,
                  lineColor: COLOR_SLATE_200,
                },
              ],
            },
          ],
        });
      } else if (visualLevel === 3) {
        out.push({
          text: parseInlineMarkdownRuns(content, {
            fontSize: 10.2,
            bold: true,
            color: COLOR_SLATE_800,
          }),
          margin: [0, 8, 0, 3],
        });
      } else {
        out.push({
          text: parseInlineMarkdownRuns(content, {
            fontSize: 9.5,
            bold: true,
            color: COLOR_SLATE_700,
          }),
          margin: [0, 6, 0, 2],
        });
      }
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
      out.push(buildGfmTableNode(headers, rows));
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const quoteStack = quoteLines.map((ql, idx) => ({
        text: parseInlineMarkdownRuns(ql, { fontSize: 9.2, color: COLOR_SLATE_700 }),
        margin: [0, 0, 0, idx === quoteLines.length - 1 ? 0 : 2],
      }));
      out.push({
        margin: [0, 4, 0, 8],
        table: {
          widths: ['*'],
          body: [[{ stack: quoteStack, fillColor: COLOR_SLATE_50 }]],
        },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: (idx) => (idx === 0 ? 2.5 : 0),
          vLineColor: () => COLOR_SLATE_900,
          paddingLeft: () => 10,
          paddingRight: () => 10,
          paddingTop: () => 6,
          paddingBottom: () => 6,
        },
      });
      continue;
    }

    // Unordered list (including task checkboxes)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*[-*+]\s+/, '');
        const checkMatch = rawItem.match(/^\[( |x|X)\]\s+(.*)$/);
        if (checkMatch) {
          const checked = checkMatch[1].toLowerCase() === 'x';
          items.push({
            margin: [4, 0, 0, 3],
            columns: [
              buildCheckboxCanvas(checked),
              {
                width: '*',
                text: parseInlineMarkdownRuns(checkMatch[2], { fontSize: 9.5, color: COLOR_SLATE_800 }),
              },
            ],
            columnGap: 5,
          });
        } else {
          items.push({
            margin: [4, 0, 0, 3],
            columns: [
              { width: 10, text: '•', bold: true, color: COLOR_SLATE_500, fontSize: 9.5 },
              {
                width: '*',
                text: parseInlineMarkdownRuns(rawItem, { fontSize: 9.5, color: COLOR_SLATE_800 }),
              },
            ],
            columnGap: 3,
          });
        }
        i += 1;
      }
      out.push({ stack: items, margin: [0, 2, 0, 6] });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      let itemNum = 1;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const numMatch = lines[i].match(/^\s*(\d+)\.\s+(.*)$/);
        const label = numMatch ? `${numMatch[1]}.` : `${itemNum}.`;
        const body = numMatch ? numMatch[2] : lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push({
          margin: [4, 0, 0, 3],
          columns: [
            { width: 18, text: label, font: FONT_SEMI, color: COLOR_SLATE_600, fontSize: 9.2 },
            {
              width: '*',
              text: parseInlineMarkdownRuns(body, { fontSize: 9.5, color: COLOR_SLATE_800 }),
            },
          ],
          columnGap: 3,
        });
        itemNum += 1;
        i += 1;
      }
      out.push({ stack: items, margin: [0, 2, 0, 6] });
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
      const paraRuns = [];
      paraLines.forEach((pLine, idx) => {
        if (idx > 0) paraRuns.push('\n');
        paraRuns.push(...parseInlineMarkdownRuns(pLine, { fontSize: 9.5, color: COLOR_SLATE_800 }));
      });
      out.push({ text: paraRuns, margin: [0, 0, 0, 6] });
    } else {
      i += 1;
    }
  }

  return out;
}

function buildDecisionCircleBadge(num) {
  return {
    width: 18,
    margin: [0, 1, 0, 0],
    stack: [
      {
        canvas: [{ type: 'ellipse', x: 8, y: 8, r1: 8, r2: 8, color: COLOR_SLATE_900 }],
      },
      {
        text: String(num),
        font: FONT_SEMI,
        fontSize: 7.5,
        bold: true,
        color: '#ffffff',
        alignment: 'center',
        margin: [0, -13.5, 2, 0],
      },
    ],
  };
}

function buildHeaderCard({ meeting, orgName, templateShortLabel, participantsText, logoAsset }) {
  const brandLeftCols = [];
  if (logoAsset?.ok && logoAsset.kind === 'image') {
    brandLeftCols.push({
      image: logoAsset.dataUrl,
      fit: [108, 22],
      width: 'auto',
      margin: [0, 0, 8, 0],
    });
  } else if (logoAsset?.ok && logoAsset.kind === 'svg') {
    brandLeftCols.push({
      svg: logoAsset.svgText,
      fit: [108, 22],
      width: 'auto',
      margin: [0, 0, 8, 0],
    });
  }
  brandLeftCols.push({
    text: segmentThaiText((orgName || 'Along Meeting · Meeting Report').toUpperCase()),
    font: FONT_SEMI,
    fontSize: 8.2,
    bold: true,
    characterSpacing: 0.4,
    color: COLOR_SLATE_700,
    margin: [0, logoAsset?.ok ? 4 : 1, 0, 0],
  });

  const metaCell = (label, value) => ({
    stack: [
      {
        text: segmentThaiText(label),
        font: FONT_SEMI,
        fontSize: 7,
        color: COLOR_SLATE_500,
        margin: [0, 0, 0, 1],
      },
      {
        text: segmentThaiText(value),
        fontSize: 8.6,
        color: COLOR_SLATE_800,
      },
    ],
  });

  return {
    margin: [0, 0, 0, 12],
    unbreakable: true,
    table: {
      widths: ['*'],
      body: [
        [
          {
            fillColor: COLOR_SLATE_50,
            stack: [
              {
                columns: [
                  { width: '*', columns: brandLeftCols },
                  {
                    width: 'auto',
                    ...buildPillBadge(templateShortLabel, {
                      bg: COLOR_SLATE_900,
                      color: '#ffffff',
                      fontSize: 7.5,
                    }),
                  },
                ],
                margin: [0, 0, 0, 8],
              },
              {
                text: segmentThaiText(meeting.title || 'Untitled Meeting'),
                fontSize: 16.5,
                bold: true,
                lineHeight: 1.24,
                color: COLOR_SLATE_900,
                margin: [0, 0, 0, 9],
              },
              {
                canvas: [
                  {
                    type: 'line',
                    x1: 0,
                    y1: 0,
                    x2: 481,
                    y2: 0,
                    lineWidth: 0.75,
                    lineColor: COLOR_SLATE_200,
                  },
                ],
                margin: [0, 0, 0, 8],
              },
              {
                columns: [
                  metaCell('วันที่ประชุม', formatThaiDateTime(meeting.createdAt)),
                  metaCell('ระยะเวลา', formatDurationHuman(meeting.durationSec)),
                  metaCell('อัปเดตสรุปล่าสุด', formatThaiDateTime(meeting.summaryUpdatedAt || meeting.updatedAt)),
                ],
                columnGap: 10,
                margin: [0, 0, 0, 7],
              },
              metaCell('ผู้เข้าร่วม / Speaker Map', participantsText),
            ],
          },
        ],
      ],
    },
    layout: {
      hLineWidth: (idx) => (idx === 0 ? 3.2 : 0.8),
      vLineWidth: () => 0.8,
      hLineColor: (idx) => (idx === 0 ? COLOR_SLATE_900 : COLOR_SLATE_200),
      vLineColor: () => COLOR_SLATE_200,
      paddingLeft: () => 15,
      paddingRight: () => 15,
      paddingTop: () => 12,
      paddingBottom: () => 12,
    },
  };
}

/**
 * Build a complete pdfmake Executive A4 document definition for a meeting report.
 */
export function buildReportDocDefinition({
  meeting,
  branding = {},
  includeTranscript = false,
  logoAsset = null,
} = {}) {
  const templateInfo =
    MEETING_TEMPLATES.find((t) => t.id === meeting.template) || MEETING_TEMPLATES[0];
  const templateShortLabel = templateInfo ? templateInfo.label.split(' (')[0] : meeting.template;
  const orgName = String(branding?.pdfOrgName || '').trim();
  const footerText = String(branding?.pdfFooterText || '').trim();

  const speakersMap = meeting.speakers || {};
  const segments = Array.isArray(meeting.transcriptSegments) ? meeting.transcriptSegments : [];
  const usedSpeakerKeys = new Set(segments.map((s) => s.speakerKey).filter(Boolean));
  const speakerKeysToShow = usedSpeakerKeys.size > 0 ? [...usedSpeakerKeys] : Object.keys(speakersMap);
  const participantLabels = [
    ...new Set(
      speakerKeysToShow
        .map((key) => speakersMap[key] || key)
        .filter((v) => typeof v === 'string' && v.trim())
    ),
  ];
  const participantsText = participantLabels.length > 0 ? participantLabels.join(', ') : '—';

  const summaryNodes = markdownToPdfNodes(meeting.summaryMarkdown || '', { stripFirstH1: true });
  const decisions = Array.isArray(meeting.decisions) ? meeting.decisions.filter(Boolean) : [];
  const actionItems = Array.isArray(meeting.actionItems) ? meeting.actionItems : [];
  const bookmarks = Array.isArray(meeting.bookmarks) ? meeting.bookmarks : [];

  const headerLeft = segmentThaiText(truncateText(orgName || 'Along Meeting', 42));
  const headerRight = segmentThaiText(truncateText(meeting.title || 'Meeting Report', 54));
  const footerLeft = segmentThaiText(
    truncateText(footerText || `สร้างเมื่อ ${formatThaiDateTime(new Date().toISOString())}`, 72)
  );

  const content = [];

  // Executive Header Card
  content.push(
    buildHeaderCard({
      meeting,
      orgName,
      templateShortLabel,
      participantsText,
      logoAsset,
    })
  );

  // Summary Section
  content.push(buildSectionHeading('MEETING SUMMARY', 'สรุปเนื้อหาการประชุม'));
  if (summaryNodes.length > 0) {
    content.push(...summaryNodes);
  } else {
    content.push({ text: segmentThaiText('ไม่มีเนื้อหาสรุป'), color: COLOR_SLATE_400, margin: [0, 0, 0, 8] });
  }

  // Key Decisions Section
  if (decisions.length > 0) {
    content.push(buildSectionHeading('KEY DECISIONS', `มติที่ประชุม (${decisions.length})`));
    decisions.forEach((decision, idx) => {
      content.push({
        margin: [0, 0, 0, 5],
        unbreakable: true,
        table: {
          widths: ['*'],
          body: [
            [
              {
                fillColor: COLOR_SLATE_50,
                columns: [
                  buildDecisionCircleBadge(idx + 1),
                  {
                    width: '*',
                    text: parseInlineMarkdownRuns(decision, { fontSize: 9.3, color: COLOR_SLATE_900 }),
                  },
                ],
                columnGap: 8,
              },
            ],
          ],
        },
        layout: {
          hLineWidth: () => 0.6,
          vLineWidth: (colIdx) => (colIdx === 0 ? 2.5 : 0.6),
          hLineColor: () => COLOR_SLATE_200,
          vLineColor: (colIdx) => (colIdx === 0 ? COLOR_SLATE_900 : COLOR_SLATE_200),
          paddingLeft: () => 9,
          paddingRight: () => 10,
          paddingTop: () => 7,
          paddingBottom: () => 7,
        },
      });
    });
  }

  // Action Items Section
  if (actionItems.length > 0) {
    content.push(buildSectionHeading('ACTION ITEMS', `รายการงานติดตาม (${actionItems.length})`));
    const actionBody = [
      [
        { text: '#', bold: true, fontSize: 8.2, alignment: 'center', fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
        { text: segmentThaiText('งานที่ต้องดำเนินการ (Task)'), bold: true, fontSize: 8.2, fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
        { text: segmentThaiText('ผู้รับผิดชอบ'), bold: true, fontSize: 8.2, fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
        { text: segmentThaiText('กำหนดส่ง'), bold: true, fontSize: 8.2, fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
        { text: segmentThaiText('ความสำคัญ'), bold: true, fontSize: 8.2, alignment: 'center', fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
      ],
      ...actionItems.map((item, idx) => {
        const rowBg = idx % 2 === 1 ? COLOR_SLATE_50 : '#ffffff';
        const dueRaw = sanitizePdfText(item.dueDate || 'TBD');
        const dueAscii = isAsciiOnly(dueRaw);
        let priorityCell;
        if (item.priority) {
          const ps = priorityStyle(item.priority);
          priorityCell = {
            fillColor: rowBg,
            columns: [
              { width: '*', text: '' },
              {
                width: 'auto',
                ...buildPillBadge(String(item.priority).toUpperCase(), {
                  bg: ps.bg,
                  color: ps.color,
                  border: ps.border,
                  fontSize: 7.2,
                }),
              },
              { width: '*', text: '' },
            ],
          };
        } else {
          priorityCell = { text: '—', alignment: 'center', color: COLOR_SLATE_400, fillColor: rowBg };
        }

        return [
          { text: String(idx + 1), alignment: 'center', font: FONT_SEMI, fontSize: 8.5, color: COLOR_SLATE_500, fillColor: rowBg },
          { text: parseInlineMarkdownRuns(item.title || '', { fontSize: 8.8, color: COLOR_SLATE_900 }), fillColor: rowBg },
          { text: segmentThaiText(item.owner || 'TBD'), fontSize: 8.6, color: COLOR_SLATE_800, fillColor: rowBg },
          {
            text: dueAscii ? dueRaw : segmentThaiText(dueRaw),
            font: dueAscii ? FONT_MONO : FONT_MAIN,
            fontSize: 8.2,
            color: COLOR_SLATE_700,
            fillColor: rowBg,
          },
          priorityCell,
        ];
      }),
    ];

    content.push({
      margin: [0, 2, 0, 10],
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [24, '*', 90, 66, 56],
        body: actionBody,
      },
      layout: {
        hLineWidth: (idx) => (idx === 0 || idx === 1 ? 0.8 : 0.5),
        vLineWidth: () => 0.5,
        hLineColor: (idx) => (idx <= 1 ? COLOR_SLATE_300 : COLOR_SLATE_200),
        vLineColor: () => COLOR_SLATE_200,
        paddingLeft: () => 6,
        paddingRight: () => 6,
        paddingTop: () => 5.5,
        paddingBottom: () => 5.5,
      },
    });
  }

  // Bookmarks Section
  if (bookmarks.length > 0) {
    content.push(buildSectionHeading('BOOKMARKS & LIVE NOTES', `โน้ตสำคัญระหว่างประชุม (${bookmarks.length})`));
    const bookmarkRows = bookmarks.map((bm) => {
      const ts = sanitizePdfText(bm.timestamp || formatTimestamp(bm.timeSec));
      const tsAscii = isAsciiOnly(ts);
      const tStyle = tagStyle(bm.tag);
      return [
        {
          stack: [
            buildPillBadge(ts, {
              bg: COLOR_SLATE_100,
              color: COLOR_SLATE_700,
              border: COLOR_SLATE_200,
              font: tsAscii ? FONT_MONO : FONT_MAIN,
              fontSize: 7.5,
            }),
          ],
        },
        {
          stack: [
            buildPillBadge(tStyle.label, {
              bg: tStyle.bg,
              color: tStyle.color,
              fontSize: 7.3,
            }),
          ],
        },
        {
          text: parseInlineMarkdownRuns(bm.text || '', { fontSize: 8.9, color: COLOR_SLATE_800 }),
          margin: [0, 1, 0, 0],
        },
      ];
    });

    content.push({
      margin: [0, 2, 0, 10],
      table: {
        dontBreakRows: true,
        widths: [54, 58, '*'],
        body: bookmarkRows,
      },
      layout: {
        hLineWidth: (idx, node) => (idx === 0 || idx === node.table.body.length ? 0 : 0.5),
        vLineWidth: () => 0,
        hLineColor: () => COLOR_SLATE_100,
        paddingLeft: () => 3,
        paddingRight: () => 4,
        paddingTop: () => 4.5,
        paddingBottom: () => 4.5,
      },
    });
  }

  // Optional Appendix: Full Transcript
  if (includeTranscript && (segments.length > 0 || (meeting.transcriptMarkdown && meeting.transcriptMarkdown.trim()))) {
    const appendixHeading = buildSectionHeading(
      'APPENDIX · FULL TRANSCRIPT',
      segments.length > 0 ? `บทสนทนาฉบับเต็ม (${segments.length} ช่วง)` : 'บทสนทนาฉบับเต็ม'
    );
    appendixHeading.pageBreak = 'before';
    appendixHeading.margin = [0, 0, 0, 8];
    content.push(appendixHeading);

    if (segments.length > 0) {
      segments.forEach((seg) => {
        const speakerLabel = speakersMap[seg.speakerKey] || seg.speakerKey || 'Speaker';
        const ts = `${formatTimestamp(seg.startSec)} - ${formatTimestamp(seg.endSec)}`;
        content.push({
          margin: [0, 0, 0, 5],
          unbreakable: true,
          stack: [
            {
              columns: [
                {
                  width: 'auto',
                  ...buildPillBadge(ts, {
                    bg: COLOR_SLATE_100,
                    color: COLOR_SLATE_700,
                    border: COLOR_SLATE_200,
                    font: FONT_MONO,
                    fontSize: 7.2,
                  }),
                },
                {
                  width: '*',
                  text: segmentThaiText(speakerLabel),
                  font: FONT_SEMI,
                  fontSize: 8.4,
                  bold: true,
                  color: COLOR_SLATE_900,
                  margin: [6, 1.5, 0, 0],
                },
              ],
              margin: [0, 0, 0, 2],
            },
            {
              text: segmentThaiText(seg.text || ''),
              fontSize: 8.8,
              color: COLOR_SLATE_700,
              margin: [2, 0, 0, 4],
            },
            {
              canvas: [
                {
                  type: 'line',
                  x1: 0,
                  y1: 0,
                  x2: 511,
                  y2: 0,
                  lineWidth: 0.45,
                  lineColor: COLOR_SLATE_100,
                },
              ],
            },
          ],
        });
      });
    } else {
      content.push(...markdownToPdfNodes(meeting.transcriptMarkdown, { stripFirstH1: true }));
    }
  }

  return {
    pageSize: 'A4',
    pageMargins: [42, 46, 42, 46],
    info: {
      title: sanitizePdfText(`${meeting.title || 'Meeting'} — Meeting Report`),
      author: sanitizePdfText(orgName || 'Along Meeting'),
      creator: 'Along Meeting',
      producer: PDF_ENGINE_DISPLAY_NAME,
    },
    defaultStyle: {
      font: FONT_MAIN,
      fontSize: 9.5,
      lineHeight: 1.32,
      color: COLOR_SLATE_900,
    },
    header: (currentPage) => {
      if (currentPage === 1) return null;
      return {
        margin: [42, 18, 42, 0],
        stack: [
          {
            columns: [
              { text: headerLeft, fontSize: 7.8, color: COLOR_SLATE_500 },
              { text: headerRight, fontSize: 7.8, color: COLOR_SLATE_500, alignment: 'right' },
            ],
            margin: [0, 0, 0, 4],
          },
          {
            canvas: [
              { type: 'line', x1: 0, y1: 0, x2: 511, y2: 0, lineWidth: 0.5, lineColor: COLOR_SLATE_200 },
            ],
          },
        ],
      };
    },
    footer: (currentPage, pageCount) => ({
      margin: [42, 10, 42, 0],
      stack: [
        {
          canvas: [
            { type: 'line', x1: 0, y1: 0, x2: 511, y2: 0, lineWidth: 0.5, lineColor: COLOR_SLATE_200 },
          ],
          margin: [0, 0, 0, 5],
        },
        {
          columns: [
            { text: footerLeft, fontSize: 7.8, color: COLOR_SLATE_500 },
            {
              text: `หน้า ${currentPage} / ${pageCount}`,
              font: FONT_SEMI,
              fontSize: 7.8,
              bold: true,
              color: COLOR_SLATE_600,
              alignment: 'right',
            },
          ],
        },
      ],
    }),
    content,
  };
}

async function defaultRenderPdf(docDefinition, outputPath) {
  ensurePdfEngineConfigured();
  await pdfmake.createPdf(docDefinition).write(outputPath);
}

export async function generateMeetingPdf({
  projectPath,
  meetingId,
  branding = {},
  includeTranscript = false,
  renderPdfFn = defaultRenderPdf,
} = {}) {
  const meeting = getMeeting(projectPath, meetingId, { includeContent: true });
  if (!meeting) {
    throw new Error(`Meeting not found: ${meetingId}`);
  }
  if (!meeting.hasSummary || !String(meeting.summaryMarkdown || '').trim()) {
    throw new Error('ยังไม่มีเอกสารสรุปประชุม (summary.md) สำหรับสร้างไฟล์ PDF');
  }

  ensureMeetingsGitignore(projectPath);

  const warnings = [];
  let logoAsset = loadLogoAsset(branding?.pdfLogoPath || '');
  if (logoAsset.warning) {
    warnings.push(logoAsset.warning);
  }

  const nonce = crypto.randomBytes(6).toString('hex');
  const pdfPath = path.join(meeting.meetingDir, 'report.pdf');
  const tmpPdfPath = path.join(meeting.meetingDir, `report.${process.pid}.${nonce}.tmp.pdf`);

  try {
    let docDefinition = buildReportDocDefinition({
      meeting,
      branding,
      includeTranscript: Boolean(includeTranscript),
      logoAsset,
    });

    try {
      await renderPdfFn(docDefinition, tmpPdfPath);
    } catch (renderErr) {
      // Defensive fallback: if an SVG logo fails in svg-to-pdfkit, retry cleanly without logo
      if (logoAsset?.ok && logoAsset.kind === 'svg') {
        try {
          if (fs.existsSync(tmpPdfPath)) fs.unlinkSync(tmpPdfPath);
        } catch {
          // ignore
        }
        warnings.push('ไม่สามารถเรนเดอร์โลโก้ SVG นี้ใน PDF ได้ (ข้ามโลโก้เพื่อสร้างรายงานต่อ)');
        logoAsset = { ok: false, warning: null };
        docDefinition = buildReportDocDefinition({
          meeting,
          branding,
          includeTranscript: Boolean(includeTranscript),
          logoAsset,
        });
        await renderPdfFn(docDefinition, tmpPdfPath);
      } else {
        throw renderErr;
      }
    }

    if (!fs.existsSync(tmpPdfPath)) {
      throw new Error('ไม่สามารถสร้างไฟล์ PDF ได้');
    }

    const stat = fs.statSync(tmpPdfPath);
    if (!stat.isFile() || stat.size < 100) {
      throw new Error('ไฟล์ PDF ที่สร้างขึ้นว่างเปล่าหรือไม่สมบูรณ์');
    }

    try {
      fs.renameSync(tmpPdfPath, pdfPath);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
        throw new Error(
          'ไม่สามารถเขียนทับ report.pdf ได้เนื่องจากไฟล์กำลังถูกเปิดอยู่ในโปรแกรมอื่น กรุณาปิดไฟล์ PDF เดิมแล้วลองใหม่อีกครั้ง'
        );
      }
      throw renameErr;
    }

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
      pdfEngine: PDF_ENGINE_ID,
      engineName: PDF_ENGINE_DISPLAY_NAME,
      warnings,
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
      if (fs.existsSync(tmpPdfPath)) fs.unlinkSync(tmpPdfPath);
    } catch {
      // ignore
    }
  }
}
